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
import { parseRecheck, type FinderState } from './finder.js';
import { DEFAULT_MOVIE_LADDER, DEFAULT_SERIES_LADDER, parseLadder } from './ladder.js';
import type { FromWorker, ToWorker, WorkerData } from './protocol.js';
import { minutesOf, readSettings, type PublishSettings } from './settings.js';

/** The settings a check cannot do without; the MDBList key only adds the lists. */
const REQUIRED = ['UNIT3D_URL', 'UNIT3D_API_KEY'] as const;

/** Settings no longer used: the uploads come from the tracker (issue #211). */
export const REMOVED_SETTINGS = ['BOOKRR_URL', 'BOOKRR_USER', 'BOOKRR_PASSWORD'] as const;

export interface PublishStatus {
  enabled: boolean;
  /** The settings still missing before the checks can run (TMDB_API_KEY is the ripper's). */
  missing: string[];
  /** Whether the lists of films are checked (an MDBList key is set). */
  lists: boolean;
  check: CheckState | null;
  /** Whether Prowlarr is set: the plan searches the best versions and the full discs (issue #206). */
  prowlarr: boolean;
  /** The searches on Prowlarr, null until the worker tells them. */
  search: FinderState | null;
  /** Whether ListO's address is set: each user can connect their list (issue #234). */
  listo: boolean;
}

/** What the service runs and reads; the tests give their own (service.test.ts). */
export interface ServiceOptions {
  workerFile: string;
  execArgv: string[];
  /** The wait before the first restart of a worker that stopped, doubled at each one after. */
  restartBaseMs: number;
  enabled: () => boolean;
  settings: () => Promise<PublishSettings>;
  tmdb: () => WorkerData['tmdb'];
  enableWal: () => Promise<void>;
}

/** In development the worker is TypeScript, run by tsx like the backend. */
const defaults = (): ServiceOptions => ({
  workerFile: path.join(__dirname, `worker${path.extname(__filename)}`),
  execArgv: path.extname(__filename) === '.ts' ? ['--import', 'tsx'] : [],
  restartBaseMs: 5_000,
  enabled: () => config.PUBLISH.ENABLED,
  settings: () => readSettings(db.client),
  tmdb: () => ({ key: config.RIP.TMDB_API_KEY ?? '', url: config.RIP.TMDB_API_URL, language: config.RIP.TMDB_LANGUAGE }),
  enableWal: () => db.enableWal(),
});

export class PublishService extends EventEmitter {
  private readonly opts: ServiceOptions;
  private worker: Worker | null = null;
  private missing: string[] = [];
  private lists = false;
  private check: CheckState | null = null;
  private prowlarr = false;
  private search: FinderState | null = null;
  private listo = false;
  private stopping = false;
  private restarts = 0;
  private restartTimer: NodeJS.Timeout | null = null;

  constructor(opts: Partial<ServiceOptions> = {}) {
    super();
    this.opts = { ...defaults(), ...opts };
  }

  enabled() {
    return this.opts.enabled();
  }

  status(): PublishStatus {
    return { enabled: this.enabled(), missing: this.missing, lists: this.lists, check: this.check, prowlarr: this.prowlarr, search: this.search, listo: this.listo };
  }

  /** Whether the checks can run. */
  ready() {
    return this.worker !== null;
  }

  async start() {
    for (const key of REMOVED_SETTINGS) {
      if ((process.env[key] ?? '').trim()) logger.warn({ var: key }, 'Variable no longer used: your uploads are read from the tracker, remove it');
    }
    if (!this.enabled()) return;
    this.stopping = false;
    await this.opts.enableWal().catch((err: Error) => logger.warn({ err: err.message }, 'Could not switch the database to WAL'));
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

  /** The plan (issue #206): reads the user's uploads from the tracker now. */
  readTracker(): boolean {
    if (!this.worker) return false;
    this.post({ type: 'plan-tracker' });
    return true;
  }

  /** Searches films of the plan on Prowlarr now. False if the searches cannot run. */
  searchPlan(planIds: string[]): boolean {
    if (!this.worker || !this.prowlarr || planIds.length === 0) return false;
    this.post({ type: 'plan-search', planIds });
    return true;
  }

  /** Searches the full discs of a film of the plan on Prowlarr. */
  searchDiscs(planId: string): boolean {
    if (!this.worker || !this.prowlarr) return false;
    this.post({ type: 'plan-discs', planId });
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
    const settings = await this.opts.settings();
    const tmdb = this.opts.tmdb();
    this.missing = [...REQUIRED.filter((k) => !settings[k]), ...(tmdb.key ? [] : ['TMDB_API_KEY'])];
    this.lists = settings.MDBLIST_API_KEY !== '';
    this.listo = Boolean(settings.LISTO_URL);
    const recheckMs = parseRecheck(settings.PROWLARR_RECHECK ?? '');
    if (recheckMs === null && settings.PROWLARR_URL) logger.warn({ value: settings.PROWLARR_RECHECK }, 'PROWLARR_RECHECK is not a duration: films are searched again every 7 days');
    for (const [key, fallback] of [['QUALITY_LADDER_MOVIES', DEFAULT_MOVIE_LADDER], ['QUALITY_LADDER_SERIES', DEFAULT_SERIES_LADDER]] as const) {
      try {
        parseLadder(settings[key]);
      } catch (err) {
        logger.warn({ value: settings[key], err: (err as Error).message }, `${key} is not a ladder of qualities: ${fallback} is used`);
      }
    }
    this.prowlarr = settings.PROWLARR_URL !== '' && settings.PROWLARR_API_KEY !== '';
    if (!this.prowlarr) this.search = null;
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
    const prowlarr = this.prowlarr
      ? { url: settings.PROWLARR_URL, key: settings.PROWLARR_API_KEY, recheckMs: recheckMs ?? 7 * 24 * 60 * 60_000 }
      : null;
    const workerData: WorkerData = { settings, at, tmdb, prowlarr };
    const worker = new Worker(this.opts.workerFile, { workerData, execArgv: this.opts.execArgv });
    this.worker = worker;
    worker.on('message', (m: FromWorker) => {
      if (m.type === 'state') {
        this.check = m.state;
        // Working again: the next stop starts it at once
        this.restarts = 0;
        this.emitStatus();
      } else if (m.type === 'prowlarr') {
        this.search = m.state;
        this.emitStatus();
      } else if (m.type === 'plan-changed') {
        this.emit('plan');
      } else if (m.type === 'log') {
        logger[m.level]({ module: 'publish', ...m.obj }, m.msg);
      }
    });
    worker.on('error', (err) => logger.error({ err: err.message }, 'Publishing: the worker thread failed'));
    worker.on('exit', (code) => {
      if (this.worker === worker) this.worker = null;
      if (this.stopping) return;
      // Started again, waiting longer each time it stops at once (at most 30 minutes)
      const delay = Math.min(30 * 60_000, this.opts.restartBaseMs * 2 ** this.restarts++);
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
