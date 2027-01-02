/**
 * MakeMKV installed on this machine, without the container (issue #198): runs the jobs of runner.ts
 * as makemkv/rootfs/opt/wayfinderr/runner does in the container, with the same files. For the Windows
 * service, which MAKEMKVCON_PATH turns on.
 *
 * On Windows MakeMKV keeps its settings in the registry of the user it runs as. The service has an
 * account of its own, so what is written here (the track selection of each job, the registration key)
 * does not touch the settings of the MakeMKV opened by who uses the PC.
 */
import { execFile, spawn } from 'child_process';
import { existsSync } from 'fs';
import { open, readdir, readFile } from 'fs/promises';
import path from 'path';
import { promisify } from 'util';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { mkdir, rename, writeFile } from '../localFiles.js';
import { ensureWorkDirs, ripDir } from './runner.js';

const POLL_MS = 3000;
/** MakeMKV's read cache: its default is "a huge amount of memory". */
const CACHE_MB = 1024;
// Exit codes of the container's runner: a wrong job, cancelled before it started, interrupted
const WRONG_JOB = 2;
const CANCELLED = 130;
const INTERRUPTED = 143;

const REGISTRY = 'HKCU\\Software\\MakeMKV';

/** MAKEMKVCON_PATH=auto: where MakeMKV installs itself. Looked for each time, it may come later. */
export const findMakemkvcon = (setting = config.RIP.MAKEMKVCON_PATH, env: NodeJS.ProcessEnv = process.env): string | null => {
  if (!setting) return null;
  if (setting !== 'auto') return existsSync(setting) ? setting : null;
  const folders = [env['ProgramFiles(x86)'], env.ProgramFiles].filter((dir): dir is string => Boolean(dir));
  return folders.flatMap((dir) => ['makemkvcon64.exe', 'makemkvcon.exe'].map((name) => path.join(dir, 'MakeMKV', name))).find((file) => existsSync(file)) ?? null;
};

/** A setting of MakeMKV in the registry of this account; null removes it. */
const toRegistry = async (name: string, value: string | null): Promise<void> => {
  const run = promisify(execFile);
  if (value !== null) await run('reg.exe', ['add', REGISTRY, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true });
  // Already missing: reg.exe says so with an error
  else await run('reg.exe', ['delete', REGISTRY, '/v', name, '/f'], { windowsHide: true }).catch(() => undefined);
};

interface Options {
  find?: () => string | null;
  setting?: (name: string, value: string | null) => Promise<void>;
  key?: () => Promise<string | null>;
  pollMs?: number;
}

export class WrongJob extends Error {}

/** The arguments of makemkvcon for a job file, and its track selection. */
export const jobCommand = (id: string, text: string): { args: string[]; selection: string | null } => {
  const values = new Map(text.split(/\r?\n/).filter((line) => line.includes('=')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  const source = values.get('source') ?? '';
  const [, kind, relative] = /^(iso|file):(.+)$/.exec(source) ?? [];
  if (!kind) throw new WrongJob(`Invalid source: ${source}`);
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw new WrongJob(`Invalid source path: ${relative}`);
  const root = values.get('root') ?? '';
  if (root !== '' && root !== 'work') throw new WrongJob(`Invalid source root: ${root}`);
  const base = root === 'work' ? config.RIP.WORK_DIR : config.DATA_DIR || config.RIP.SOURCE_DIR;
  const selection = values.get('selection') || null;
  if (selection && /["\\]/.test(selection)) throw new WrongJob('Invalid selection rule');
  const minLength = /^\d+$/.test(values.get('minLength') ?? '') ? values.get('minLength') : '0';
  const common = ['-r', '--noscan', '--progress=-same', `--minlength=${minLength}`];
  const disc = `${kind}:${path.join(base, relative)}`;
  const action = values.get('action');
  if (action === 'info') return { args: [...common, 'info', disc], selection };
  if (action !== 'mkv') throw new WrongJob(`Invalid action: ${action}`);
  const title = values.get('title') ?? '';
  if (!/^\d+$/.test(title)) throw new WrongJob(`Invalid title: ${title}`);
  return { args: [...common, `--cache=${CACHE_MB}`, 'mkv', disc, title, ripDir(id)], selection };
};

export class LocalRunner {
  private stopping = new AbortController();
  private loop: Promise<void> | null = null;
  private readonly find: () => string | null;
  private readonly setting: (name: string, value: string | null) => Promise<void>;
  private readonly key: () => Promise<string | null>;
  private readonly pollMs: number;

  constructor({ find = findMakemkvcon, setting = toRegistry, key = async () => null, pollMs = POLL_MS }: Options = {}) {
    this.find = () => find();
    this.setting = setting;
    this.key = key;
    this.pollMs = pollMs;
  }

  start() {
    this.stopping = new AbortController();
    this.loop = this.run(this.stopping.signal);
  }

  /** The job under way ends as interrupted: makemkvcon would go on writing after this process. */
  async stop() {
    this.stopping.abort();
    await this.loop;
    this.loop = null;
  }

  private file = (id: string, ext: string) => path.join(config.RIP.WORK_DIR, 'jobs', `${id}.${ext}`);

  private async jobs(ext: string): Promise<string[]> {
    const names = await readdir(path.join(config.RIP.WORK_DIR, 'jobs')).catch(() => []);
    return names.filter((name) => name.endsWith(`.${ext}`)).sort().map((name) => name.slice(0, -ext.length - 1));
  }

  /** Written under another name first: the backend never reads half of it. */
  private async write(file: string, text: string) {
    await writeFile(`${file}.tmp`, text);
    await rename(`${file}.tmp`, file);
  }

  private finish = (id: string, code: number) => this.write(this.file(id, 'exit'), `${code}\n`);

  private async run(signal: AbortSignal) {
    let found: string | null | undefined;
    let first = true;
    while (!signal.aborted) {
      try {
        if (first) {
          await ensureWorkDirs();
          // Claimed but never finished: this process was stopped in the middle
          for (const id of await this.jobs('run')) if (!existsSync(this.file(id, 'exit'))) await this.finish(id, INTERRUPTED);
          first = false;
        }
        const program = this.find();
        if (program !== found) {
          found = program;
          if (program) logger.info({ program }, 'MakeMKV found: the rips run on this machine');
          else logger.warn('MakeMKV is not installed: the rips wait for it');
        }
        if (program) {
          await this.alive();
          for (const id of await this.jobs('job')) {
            if (signal.aborted) break;
            await this.job(program, id, signal);
          }
        }
      } catch (error) {
        logger.error({ error }, 'The MakeMKV runner failed: it tries again');
      }
      await this.wait(signal);
    }
  }

  private wait = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, this.pollMs);
      signal.addEventListener('abort', done);
    });

  private alive = () => this.write(path.join(config.RIP.WORK_DIR, 'runner.alive'), `${Math.floor(Date.now() / 1000)}\n`);

  private async job(program: string, id: string, signal: AbortSignal) {
    // Claimed by renaming: withdrawn in the meantime, it is not there any more
    try {
      await rename(this.file(id, 'job'), this.file(id, 'run'));
    } catch {
      return;
    }
    if (existsSync(this.file(id, 'cancel'))) return this.finish(id, CANCELLED);
    let code = WRONG_JOB;
    try {
      const { args, selection } = jobCommand(id, await readFile(this.file(id, 'run'), 'utf8'));
      if (args.includes('mkv')) await mkdir(ripDir(id), { recursive: true });
      await this.setting('app_UpdateEnable', '0');
      await this.setting('app_DefaultSelectionString', selection);
      const key = await this.key();
      if (key) await this.setting('app_Key', key);
      logger.info({ job: id, args }, 'MakeMKV started');
      code = await this.makemkvcon(program, id, args, signal);
      logger.info({ job: id, code }, 'MakeMKV ended');
    } catch (error) {
      if (!(error instanceof WrongJob)) logger.error({ job: id, error }, 'MakeMKV could not be started');
      await writeFile(this.file(id, 'log'), `${error instanceof Error ? error.message : String(error)}\n`);
    }
    await this.finish(id, code);
  }

  private async makemkvcon(program: string, id: string, args: string[], signal: AbortSignal): Promise<number> {
    const log = await open(this.file(id, 'log'), 'w');
    try {
      const child = spawn(program, args, { stdio: ['ignore', log.fd, log.fd], windowsHide: true });
      let stopped: number | null = null;
      const watch = setInterval(() => {
        if (stopped === null && existsSync(this.file(id, 'cancel'))) stop(CANCELLED);
        this.alive().catch(() => undefined);
      }, Math.min(this.pollMs, 2000));
      const stop = (code: number) => {
        stopped = code;
        child.kill();
      };
      const interrupted = () => stop(INTERRUPTED);
      signal.addEventListener('abort', interrupted);
      if (signal.aborted) interrupted();
      try {
        return await new Promise<number>((resolve, reject) => {
          child.on('error', reject);
          child.on('exit', (code) => resolve(stopped ?? code ?? INTERRUPTED));
        });
      } finally {
        clearInterval(watch);
        signal.removeEventListener('abort', interrupted);
      }
    } finally {
      await log.close();
    }
  }
}
