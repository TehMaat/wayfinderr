/**
 * The publishing module in the main thread (issue #205): starts the worker thread of the checks
 * when PUBLISH_ENABLED is on and its settings are there, starts it again if it stops, and passes
 * on what it says: the state of the check (to the browsers) and its log.
 */
import { EventEmitter } from 'events';
import path from 'path';
import { Worker } from 'worker_threads';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { db } from '../../services/database.js';
import type { CheckState } from './checker.js';
import type { FromWorker, ToWorker, WorkerData } from './protocol.js';
import { minutesOf, readSettings } from './settings.js';

/** The settings a check cannot do without; the MDBList key only adds the lists. */
const REQUIRED = ['UNIT3D_URL', 'UNIT3D_API_KEY', 'BOOKRR_URL'] as const;

export interface PublishStatus {
  enabled: boolean;
  /** The settings still missing before the checks can run (TMDB_API_KEY is the ripper's). */
  missing: string[];
  /** Whether the lists of films are checked (an MDBList key is set). */
  lists: boolean;
  check: CheckState | null;
}

/** In development the worker is TypeScript, run by tsx like the backend. */
const workerFile = path.join(__dirname, `worker${path.extname(__filename)}`);
const execArgv = path.extname(__filename) === '.ts' ? ['--import', 'tsx'] : [];

class PublishService extends EventEmitter {
  private worker: Worker | null = null;
  private missing: string[] = [];
  private lists = false;
  private check: CheckState | null = null;
  private stopping = false;
  private restarts = 0;
  private restartTimer: NodeJS.Timeout | null = null;

  enabled() {
    return config.PUBLISH.ENABLED;
  }

  status(): PublishStatus {
    return { enabled: this.enabled(), missing: this.missing, lists: this.lists, check: this.check };
  }

  /** Whether the checks can run. */
  ready() {
    return this.worker !== null;
  }

  async start() {
    if (!this.enabled()) return;
    this.stopping = false;
    await db.enableWal().catch((err: Error) => logger.warn({ err: err.message }, 'Could not switch the database to WAL'));
    await this.spawn();
  }

  /** With the settings changed: the worker starts again with them. */
  async reload() {
    if (!this.enabled()) return;
    await this.stopWorker();
    this.stopping = false;
    await this.spawn();
  }

  /** Starts a check of these kinds now (every kind if none). False if the checks cannot run. */
  wake(kinds: string[] = []): boolean {
    if (!this.worker) return false;
    this.post({ type: 'wake', kinds });
    return true;
  }

  async stop() {
    this.stopping = true;
    await this.stopWorker();
  }

  private post(m: ToWorker) {
    this.worker?.postMessage(m);
  }

  private emitStatus() {
    this.emit('status', this.status());
  }

  private async spawn() {
    const settings = await readSettings(db.client);
    const tmdbKey = config.RIP.TMDB_API_KEY ?? '';
    this.missing = [...REQUIRED.filter((k) => !settings[k]), ...(tmdbKey ? [] : ['TMDB_API_KEY'])];
    this.lists = settings.MDBLIST_API_KEY !== '';
    if (this.missing.length > 0) {
      logger.warn({ missing: this.missing }, 'Publishing: the check of the missing films waits for its settings');
      this.emitStatus();
      return;
    }
    let at = minutesOf(settings.PUBLISH_CHECK_AT);
    if (at === null) {
      logger.warn({ value: settings.PUBLISH_CHECK_AT }, 'PUBLISH_CHECK_AT is not a time of day: the check runs at 04:00');
      at = 4 * 60;
    }
    const workerData: WorkerData = {
      settings,
      at,
      tmdb: { key: tmdbKey, url: config.RIP.TMDB_API_URL, language: config.RIP.TMDB_LANGUAGE },
    };
    const worker = new Worker(workerFile, { workerData, execArgv });
    this.worker = worker;
    worker.on('message', (m: FromWorker) => {
      if (m.type === 'state') {
        this.check = m.state;
        // Working again: the next stop starts it at once
        this.restarts = 0;
        this.emitStatus();
      } else if (m.type === 'log') {
        logger[m.level]({ module: 'publish', ...m.obj }, m.msg);
      }
    });
    worker.on('error', (err) => logger.error({ err: err.message }, 'Publishing: the worker thread failed'));
    worker.on('exit', (code) => {
      if (this.worker === worker) this.worker = null;
      if (this.stopping) return;
      // Started again, waiting longer each time it stops at once (at most 30 minutes)
      const delay = Math.min(30 * 60_000, 5_000 * 2 ** this.restarts++);
      logger.warn({ code, restartInMs: delay }, 'Publishing: the worker thread stopped, starting it again');
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (!this.stopping) void this.spawn().catch((err: Error) => logger.error({ err: err.message }, 'Publishing: restart failed'));
      }, delay);
    });
    this.emitStatus();
  }

  private async stopWorker() {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const worker = this.worker;
    if (!worker) return;
    const exited = new Promise<void>((resolve) => worker.once('exit', () => resolve()));
    worker.postMessage({ type: 'stop' } satisfies ToWorker);
    const timer = setTimeout(() => void worker.terminate(), 5_000);
    await exited;
    clearTimeout(timer);
    this.worker = null;
  }
}

export const publish = new PublishService();
