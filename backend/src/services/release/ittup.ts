/**
 * ITTUP in its own container (issue #285, ittup/ in the repository): the release on this machine
 * without SSH. ITTUP is the published program, unchanged: it makes the .torrent, uploads it and adds it
 * to qBittorrent by itself. Here are the two things Wayfinderr does for it:
 *
 *  - its configuration, ittup.json, in a volume of its own mounted at the same path in both
 *    containers (ITTUP_CONFIG_DIR). The keys are only there: never in the database, in /data, in an
 *    answer of the API or in the logs. What Wayfinderr does not know of is left as it is;
 *  - its jobs, files in <work folder>/ittup: the protocol is at the top of ittup/runner.py.
 */
import { randomBytes } from 'crypto';
import { existsSync } from 'fs';
import { readdir, readFile, stat } from 'fs/promises';
import path from 'path';
import { TorrentClient } from '@prisma/client';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { mkdir, rename, rm, writeFile } from '../localFiles.js';
import { describeError, getQbitClient } from '../qbittorrent.js';

export class IttupError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

// Its configuration

type Section = 'tracker_config' | 'torrent_client_config' | 'user_preferences';
type IttupConfig = Record<string, Record<string, unknown>>;

interface Option {
  key: string;
  section: Section;
  kind: 'secret' | 'text' | 'flag' | 'number';
  required?: boolean;
}

/** What the Settings page sets; the rest of ittup.json comes from an imported one, or is ITTUP's default. */
export const OPTIONS: Option[] = [
  { key: 'ITT_APIKEY', section: 'tracker_config', kind: 'secret', required: true },
  { key: 'ITT_PID', section: 'tracker_config', kind: 'secret', required: true },
  { key: 'TMDB_APIKEY', section: 'tracker_config', kind: 'secret', required: true },
  // It signs in to TheTVDB for every film, and stops when it cannot
  { key: 'TVDB_APIKEY', section: 'tracker_config', kind: 'secret', required: true },
  ...['PTSCREENS_KEY', 'LENSDUMP_KEY', 'FREE_IMAGE_KEY', 'IMGBB_KEY', 'ONLYIMAGE_KEY', 'PASSIMA_KEY', 'IMARIDE_KEY'].map(
    (key): Option => ({ key, section: 'tracker_config', kind: 'secret' })
  ),
  { key: 'TAG', section: 'torrent_client_config', kind: 'text' },
  { key: 'CATEGORY_MOVIE', section: 'torrent_client_config', kind: 'text' },
  { key: 'CATEGORY_TV', section: 'torrent_client_config', kind: 'text' },
  { key: 'NUMBER_OF_SCREENSHOTS', section: 'user_preferences', kind: 'number' },
  { key: 'ANON', section: 'user_preferences', kind: 'flag' },
];
const IMAGE_HOSTS = OPTIONS.filter((o) => o.kind === 'secret' && !o.required).map((o) => o.key);

// ITTUP's own defaults (Load.default_config), shown until something is set
const DEFAULTS: Record<string, unknown> = { TAG: 'ADDED TORRENTS', CATEGORY_MOVIE: 'movie', CATEGORY_TV: 'tv', NUMBER_OF_SCREENSHOTS: 4, ANON: false };
const SECTIONS = ['tracker_config', 'torrent_client_config', 'user_preferences', 'options', 'console_options'];

const home = () => config.ITTUP.CONFIG_DIR;
const configFile = () => path.join(home(), 'ittup_config', 'ittup.json');

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** "no_key" is how ITTUP writes a key that is not set. */
const isSet = (value: unknown) => typeof value === 'string' && value.trim() !== '' && !/^no_(key|pid|pass)$/i.test(value.trim());
const isTrue = (value: unknown) => value === true || /^(true|1|yes)$/i.test(String(value));

const parse = (text: string): IttupConfig => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Never the parser's message: it quotes the text, where the keys are
    throw new IttupError('ittup.json is not valid JSON', 400);
  }
  if (!isObject(data)) throw new IttupError('ittup.json is not a configuration of ITTUP', 400);
  const out: IttupConfig = {};
  for (const [section, values] of Object.entries(data)) {
    // ITTUP reads the names whatever their case, and writes them in capitals
    if (isObject(values)) out[section] = Object.fromEntries(Object.entries(values).map(([key, value]) => [key.toUpperCase(), value]));
  }
  return out;
};

/** ittup.json as it is; empty when there is none yet: ITTUP completes it with its defaults. */
const readConfig = async (): Promise<IttupConfig> => {
  const text = await readFile(configFile(), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw new IttupError(`ittup.json cannot be read (${error.code})`, 500);
  });
  return text === null ? {} : parse(text);
};

const writeConfig = async (data: IttupConfig): Promise<void> => {
  const file = configFile();
  await mkdir(path.dirname(file), { recursive: true });
  // Written apart, then renamed: ITTUP never reads half of it. For its owner only, the keys are there
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 4), { mode: 0o600 });
  await rename(temp, file);
};

const set = (data: IttupConfig, section: string, values: Record<string, unknown>) => {
  data[section] = { ...data[section], ...values };
};

/** Wayfinderr's own TMDB key, when ITTUP has none: only a v3 one, the other kind is not for it. */
const sharedTmdbKey = () => (/^[0-9a-f]{32}$/i.test(config.RIP.TMDB_API_KEY ?? '') ? config.RIP.TMDB_API_KEY! : null);

/** Whether the volume of the keys is mounted in this container. */
const mounted = () => existsSync(home());

const missingOf = (data: IttupConfig): string[] => {
  const missing = OPTIONS.filter((o) => o.required && !isSet(data[o.section]?.[o.key]) && !(o.key === 'TMDB_APIKEY' && sharedTmdbKey())).map((o) => o.key);
  if (!IMAGE_HOSTS.some((key) => isSet(data.tracker_config?.[key]))) missing.push('IMAGE_HOST');
  return missing;
};

export interface IttupView {
  /** The volume of its configuration is mounted, and the folders are in DATA_DIR: it can be used. */
  available: boolean;
  /** Seconds since its container last checked in, null when it never did. */
  seen: number | null;
  alive: boolean;
  version: string;
  /** What is set, for the keys; the value, for the others. */
  options: Record<string, boolean | string | number>;
  /** The TMDB key is Wayfinderr's own. */
  sharedTmdb: boolean;
  /** The keys still to set: IMAGE_HOST stands for any of the image hosts. */
  missing: string[];
  /** Why ittup.json cannot be used. */
  error?: string;
}

export const ittupView = async (): Promise<IttupView> => {
  const { seen, alive, version } = await runnerState();
  let error: string | undefined;
  const data = await readConfig().catch((failed: Error): IttupConfig => {
    error = failed.message;
    return {};
  });
  return {
    available: mounted() && Boolean(config.DATA_DIR),
    seen,
    alive,
    version,
    options: Object.fromEntries(
      OPTIONS.map(({ key, section, kind }) => {
        const value = data[section]?.[key];
        if (kind === 'secret') return [key, isSet(value)];
        if (value === undefined || value === '') return [key, DEFAULTS[key] as string | number | boolean];
        return [key, kind === 'flag' ? isTrue(value) : kind === 'number' ? Number(value) : String(value)];
      })
    ),
    sharedTmdb: !isSet(data.tracker_config?.TMDB_APIKEY) && sharedTmdbKey() !== null,
    missing: missingOf(data),
    ...(error ? { error } : {}),
  };
};

const requireVolume = () => {
  if (!mounted()) throw new IttupError(`The volume of ITTUP is not mounted at ${home()}: update the compose`);
};

/** Saves what the Settings page sends: a key left blank stays, null removes it. */
export const saveIttup = async (values: Record<string, unknown>): Promise<void> => {
  requireVolume();
  const data = await readConfig();
  const changed: string[] = [];
  for (const { key, section, kind } of OPTIONS) {
    const value = values[key];
    if (value === undefined || (kind === 'secret' && value === '')) continue;
    let next: unknown;
    if (kind === 'secret') {
      if (value !== null && (typeof value !== 'string' || /[\s\x00-\x1f]/.test(value.trim()))) throw new IttupError(`${key}: not a valid key`, 400);
      next = value === null ? 'no_key' : (value as string).trim();
    } else if (kind === 'flag') {
      if (typeof value !== 'boolean') throw new IttupError(`${key} must be true or false`, 400);
      next = value ? 'True' : 'False';
    } else if (kind === 'number') {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 2 || number > 10) throw new IttupError('The screenshots must be a number from 2 to 10', 400);
      next = number;
    } else {
      // ITTUP refuses an empty one
      const text = typeof value === 'string' ? value.trim() : '';
      if (!text || text.length > 100 || /[\x00-\x1f,]/.test(text)) throw new IttupError(`${key}: a name without commas is needed`, 400);
      next = text;
    }
    if (data[section]?.[key] === next) continue;
    set(data, section, { [key]: next });
    changed.push(key);
  }
  if (!changed.length) return;
  await writeConfig(data);
  logger.info({ changed }, 'ITTUP settings changed');
};

/** An ittup.json from elsewhere takes the place of the one here; the one of Unit3Dup has the same form. */
export const importIttup = async (text: string): Promise<void> => {
  requireVolume();
  const data = parse(text);
  if (!isObject(data.tracker_config) || !Object.keys(data).some((section) => section !== 'tracker_config' && SECTIONS.includes(section))) {
    throw new IttupError('ittup.json is not a configuration of ITTUP', 400);
  }
  await writeConfig(Object.fromEntries(Object.entries(data).filter(([section]) => SECTIONS.includes(section))));
  logger.info('ITTUP configuration imported');
};

/** Before every upload: the client to add the torrent to, and what makes sense only in its container. */
export const prepareIttup = async (client: Pick<TorrentClient, 'url' | 'username' | 'password'>): Promise<void> => {
  requireVolume();
  const data = await readConfig();
  const before = JSON.stringify(data);
  const tmdb = sharedTmdbKey();
  if (!isSet(data.tracker_config?.TMDB_APIKEY) && tmdb) set(data, 'tracker_config', { TMDB_APIKEY: tmdb });
  set(data, 'torrent_client_config', {
    TORRENT_CLIENT: 'qbittorrent',
    QBIT_ENABLED: 'True',
    // The whole address: with no port of its own, the one in it counts
    QBIT_HOST: client.url.replace(/\/+$/, ''),
    QBIT_PORT: '',
    // No login: qBittorrent lets this network in, and ITTUP wants something there
    QBIT_USER: client.username || 'admin',
    QBIT_PASS: client.password || 'no_pass',
    // qBittorrent sees the films at the path ITTUP does
    SHARED_QBIT_PATH: 'no_path',
  });
  set(data, 'user_preferences', {
    // The name was confirmed here: ITTUP does not change it
    RENAME_FILES: 'False',
    // The folders of the machine an imported configuration comes from
    TORRENT_ARCHIVE_PATH: 'no_path',
    CACHE_PATH: 'no_path',
    WATCHER_PATH: 'no_path',
    WATCHER_DESTINATION_PATH: 'no_path',
    WATCHER_QUARANTINE_PATH: 'no_path',
  });
  if (JSON.stringify(data) !== before) await writeConfig(data);
};

/** Why a file cannot be released with ITTUP now, null when it can. */
export const describeIttupProblem = async (client: TorrentClient): Promise<string | null> => {
  if (!config.DATA_DIR) return 'Releasing with ITTUP needs one folder for everything (DATA_DIR in the compose)';
  if (!mounted()) return `The volume of ITTUP is not mounted at ${home()}: update the compose`;
  if (!client.username && client.apiKey) return `ITTUP signs in to qBittorrent with a username and a password: ${client.name} has only an API key (Clients page)`;
  const view = await ittupView();
  if (view.error) return view.error;
  if (view.missing.length) return 'ITTUP lacks some of its keys (Settings, Local release)';
  if (!view.alive) return 'The ITTUP container is not running: docker compose --profile ittup up -d';
  const qbit = getQbitClient(client);
  try {
    await qbit.getVersion();
  } catch (error) {
    return `${client.name}: ${describeError(error)}`;
  }
  // Found only after the upload, otherwise: on the tracker with nobody seeding it
  if ((await qbit.hasDirectory(config.MERGE.SEEDING_DIR).catch(() => null)) === false) {
    return `${client.name} does not see ${config.MERGE.SEEDING_DIR}: mount the folder of everything in qBittorrent at ${config.DATA_DIR} too`;
  }
  return null;
};

// Its jobs

const ALIVE_MS = 60_000;
const jobsDir = () => path.join(config.RIP.WORK_DIR, 'ittup');
const jobFile = (id: string, ext: string) => path.join(jobsDir(), `${id}.${ext}`);
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false
  );

const NEVER_SEEN = { seen: null, alive: false, version: '' };
const runnerState = async (): Promise<{ seen: number | null; alive: boolean; version: string }> => {
  try {
    const { at, ittup } = JSON.parse(await readFile(path.join(jobsDir(), 'runner.alive'), 'utf8')) as { at: number; ittup?: string };
    if (!Number.isFinite(at)) return NEVER_SEEN;
    const seen = Math.max(0, Math.round(Date.now() / 1000 - at));
    return { seen, alive: seen * 1000 < ALIVE_MS, version: typeof ittup === 'string' ? ittup : '' };
  } catch {
    return NEVER_SEEN;
  }
};

export const jobLog = (id: string) => jobFile(id, 'log');

const filesOf = async (id: string) => (await readdir(jobsDir()).catch(() => [] as string[])).filter((name) => name.startsWith(`${id}.`));

/** Whether a job of this file is there, waiting, running or over but not read yet. */
export const hasJob = async (id: string) => (await filesOf(id)).some((name) => /\.(job|run|done)$/.test(name));

/** Waiting or running, with its container there to end it. */
export const jobAlive = async (id: string) => ((await exists(jobFile(id, 'run'))) || (await exists(jobFile(id, 'job')))) && (await runnerState()).alive;

/** The file of a release, or the folder of a pack, for ITTUP: its id is the one of the upload. */
export const submitJob = async (id: string, target: string, pack: boolean): Promise<void> => {
  const relative = path.relative(config.DATA_DIR, target).split(path.sep).join('/');
  await mkdir(jobsDir(), { recursive: true });
  await clearJob(id);
  const temp = jobFile(id, 'new');
  await writeFile(temp, JSON.stringify({ action: pack ? 'pack' : 'file', path: relative }));
  await rename(temp, jobFile(id, 'job'));
};

let answers = 0;
/** A line for ITTUP's question. The names are in the order they were given. */
export const answerJob = async (id: string, text: string): Promise<void> => {
  const name = `${String(Date.now()).padStart(15, '0')}-${String(answers++ % 1_000_000).padStart(6, '0')}`;
  const temp = jobFile(id, 'reply');
  await writeFile(temp, text);
  await rename(temp, jobFile(id, `answer.${name}`));
};

/** Ctrl-C to ITTUP; the runner ends it if it does not stop. One not started yet is taken back. */
export const cancelJob = async (id: string): Promise<void> => {
  await writeFile(jobFile(id, 'cancel'), '');
  await rm(jobFile(id, 'job'), { force: true });
};

/** The job's files, its log too; the one waiting first, so that it does not start. */
export const clearJob = async (id: string): Promise<void> => {
  await rm(jobFile(id, 'job'), { force: true });
  for (const name of await filesOf(id)) await rm(path.join(jobsDir(), name), { force: true });
};
