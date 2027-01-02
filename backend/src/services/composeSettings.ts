/**
 * The variables set only in the compose (issue #224), for the Settings page: the value in use, and
 * whether it comes from the compose or is the default. Read only. The ones that can also be set in
 * the GUI are shown there (Publishing and Access). Keys and codes: only whether they are set.
 */
import { loadConfig } from '../config/index.js';
import { Config } from '../types/index.js';

export type ComposeGroup = 'modules' | 'folders' | 'uploads' | 'rips' | 'tmdb' | 'logs' | 'other';

export interface ComposeSetting {
  key: string;
  group: ComposeGroup;
  /** The value in use; '' when there is none, and for a secret. */
  value: string;
  /** Only for a secret: whether it is set. */
  isSet?: boolean;
  /** "compose" when the environment gives a value other than the default. */
  source: 'compose' | 'default';
  /** What the environment says, when it was not understood: the value in use is another. */
  ignored?: string;
}

type Value = string | number | boolean | undefined;
interface Variable {
  key: string;
  group: ComposeGroup;
  read: (config: Config, env: NodeJS.ProcessEnv) => Value;
  secret?: boolean;
}

/** An address without what may hold a password or a key. */
const plainUrl = (value: string): string => {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '';
  }
};

const VARIABLES: Variable[] = [
  { key: 'RIP_ENABLED', group: 'modules', read: (c) => c.RIP.ENABLED },
  { key: 'MERGE_ENABLED', group: 'modules', read: (c) => c.MERGE.ENABLED },
  { key: 'PUBLISH_ENABLED', group: 'modules', read: (c) => c.PUBLISH.ENABLED },
  { key: 'DATA_DIR', group: 'folders', read: (c) => c.DATA_DIR },
  { key: 'WATCH_DIR', group: 'folders', read: (c) => c.WATCH_DIR },
  { key: 'WATCH_USE_POLLING', group: 'folders', read: (c) => c.WATCH_USE_POLLING },
  { key: 'SERIES_WATCH_DIR', group: 'folders', read: (c) => c.SERIES.WATCH_DIR },
  { key: 'RIP_SOURCE_DIR', group: 'folders', read: (c) => c.RIP.SOURCE_DIR },
  { key: 'RIP_WORK_DIR', group: 'folders', read: (c) => c.RIP.WORK_DIR },
  { key: 'LOCAL_RELEASE_DIR', group: 'folders', read: (c) => c.MERGE.SEEDING_DIR },
  { key: 'ITTUP_CONFIG_DIR', group: 'folders', read: (c) => c.ITTUP.CONFIG_DIR },
  { key: 'DATABASE_URL', group: 'folders', read: (c) => c.DATABASE_URL.split('?')[0] },
  { key: 'MAX_CONCURRENT_UPLOADS', group: 'uploads', read: (c) => c.MAX_CONCURRENT_UPLOADS },
  { key: 'DELETE_AFTER_UPLOAD', group: 'uploads', read: (c) => c.DELETE_AFTER_UPLOAD },
  { key: 'SSH_PRIVATE_KEY_PATH', group: 'uploads', read: (c) => c.SSH_PRIVATE_KEY_PATH },
  { key: 'RIP_EXISTING', group: 'rips', read: (c) => c.RIP.RIP_EXISTING },
  { key: 'RIP_QUIET_MINUTES', group: 'rips', read: (c) => c.RIP.QUIET_MINUTES },
  { key: 'RIP_MIN_LENGTH', group: 'rips', read: (c) => c.RIP.MIN_LENGTH },
  { key: 'RIP_LANGUAGE', group: 'rips', read: (c) => c.RIP.LANGUAGE },
  { key: 'TMDB_API_KEY', group: 'tmdb', secret: true, read: (c) => c.RIP.TMDB_API_KEY },
  { key: 'TMDB_LANGUAGE', group: 'tmdb', read: (c) => c.RIP.TMDB_LANGUAGE },
  { key: 'TMDB_API_URL', group: 'tmdb', read: (c) => plainUrl(c.RIP.TMDB_API_URL) },
  { key: 'LOG_LEVEL', group: 'logs', read: (c) => c.LOG_LEVEL },
  { key: 'LOG_RETENTION_DAYS', group: 'logs', read: (c) => c.LOGS.RETENTION_DAYS },
  { key: 'LOG_MAX_SIZE_MB', group: 'logs', read: (c) => c.LOGS.MAX_SIZE_MB },
  { key: 'LOG_DIR', group: 'logs', read: (c) => c.LOGS.DIR },
  { key: 'PORT', group: 'other', read: (c) => c.PORT },
  { key: 'WAYFINDERR_SETUP_CODE', group: 'other', secret: true, read: (_, env) => env.WAYFINDERR_SETUP_CODE },
  { key: 'MAKEMKVCON_PATH', group: 'other', read: (c) => c.RIP.MAKEMKVCON_PATH },
  { key: 'UNRAR_PATH', group: 'other', read: (c) => c.RIP.UNRAR_PATH },
  { key: 'MKVMERGE_PATH', group: 'other', read: (c) => c.RIP.MKVMERGE_PATH },
  { key: 'SEVENZIP_PATH', group: 'other', read: (c) => c.RIP.SEVENZIP_PATH },
  { key: 'FFMPEG_PATH', group: 'other', read: (c) => c.RIP.FFMPEG_PATH },
  { key: 'FFPROBE_PATH', group: 'other', read: (c) => c.RIP.FFPROBE_PATH },
];

/** With DATA_DIR the folders are chosen in the Settings page (issue #284): these are not read. */
const APART = ['WATCH_DIR', 'SERIES_WATCH_DIR', 'RIP_SOURCE_DIR', 'RIP_WORK_DIR', 'LOCAL_RELEASE_DIR'];

const OFF = ['false', '0', 'no', 'off'];

/** Whether a value of the environment was read as it is written (RIP_ENABLED=True is not: only "true" is). */
const understood = (raw: string, value: Value): boolean => {
  if (typeof value === 'boolean') return value || OFF.includes(raw.toLowerCase());
  if (typeof value === 'number') return Number(raw) === value;
  return true;
};

const shown = (value: Value): string => (value === undefined || Number.isNaN(value) ? '' : String(value));

export const composeSettings = (env: NodeJS.ProcessEnv = process.env): ComposeSetting[] => {
  const config = loadConfig(env);
  const defaults = loadConfig({});
  return VARIABLES.filter(({ key }) => !(config.DATA_DIR && APART.includes(key))).map(({ key, group, read, secret }) => {
    const raw = (env[key] ?? '').trim();
    const value = read(config, env);
    if (secret) return { key, group, value: '', isSet: raw !== '', source: raw !== '' ? 'compose' : 'default' };
    const ignored = raw !== '' && !understood(raw, value);
    const given = raw !== '' && !ignored && shown(value) !== shown(read(defaults, {}));
    return { key, group, value: shown(value), source: given ? 'compose' : 'default', ...(ignored && { ignored: raw }) };
  });
};
