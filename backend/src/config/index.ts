import path from 'path';
import { Config } from '../types/index.js';

// Load backend/.env when present (local run). In Docker the variables come from compose.
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the process environment
}

// Prisma resolves a relative SQLite path against the folder of schema.prisma
const PRISMA_DIR = path.resolve(__dirname, '../../prisma');

/** The folder of the SQLite database: the data volume (/app/data in Docker). */
export const dataDir = (databaseUrl: string): string => {
  const file = databaseUrl.startsWith('file:') ? databaseUrl.slice('file:'.length).split('?')[0] : './data/wayfinderr.db';
  return path.dirname(path.resolve(PRISMA_DIR, file));
};

/** A whole number from the environment, or the default when unset or invalid (never negative). */
const wholeNumber = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return value !== undefined && value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
};

/** Dyadrr's video check from the environment: off when unset or not one of its values. */
export const videoCheck = (value: string | undefined): 'off' | 'diagnose' | 'merge' => {
  const v = (value ?? '').trim().toLowerCase();
  return v === 'diagnose' || v === 'merge' ? v : 'off';
};

/** The folders in DATA_DIR until the Settings page changes them (issue #284, services/folders.ts). */
export const DEFAULT_FOLDERS = { downloads: 'downloads', rip: 'rip', webdl: 'webdl', merge: 'merge', seeding: 'seeding' } as const;

/** The configuration of an environment: with an empty one, the defaults. */
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const databaseUrl = env.DATABASE_URL || 'file:./data/wayfinderr.db';
  // One folder mounted for everything (issue #284): the variables of the single folders do not count
  const root = (env.DATA_DIR || '').trim() ? path.resolve((env.DATA_DIR || '').trim()) : '';
  const watchDir = root ? path.join(root, DEFAULT_FOLDERS.rip) : env.WATCH_DIR || '/makemkv-output';
  const sourceDir = root ? path.join(root, DEFAULT_FOLDERS.downloads) : env.RIP_SOURCE_DIR || '/downloads';
  // The folder the WEB-DL episodes and films arrive in (issues #236, #284), apart from the rips' one
  const seriesDir = root ? path.join(root, DEFAULT_FOLDERS.webdl) : (env.SERIES_WATCH_DIR || '').trim();
  // The release folder of a local release, mounted read only (empty: not mounted)
  const seedingDir = root ? path.join(root, DEFAULT_FOLDERS.seeding) : (env.LOCAL_RELEASE_DIR || '').trim();
  // Fixed in DATA_DIR, so that the runners of MakeMKV and Dyadrr find it whatever the folders are called
  const workDir = root ? path.join(root, '.wayfinderr') : env.RIP_WORK_DIR || path.join(watchDir, '.wayfinderr');
  return {
    NODE_ENV: (env.NODE_ENV as 'development' | 'production') || 'development',
    PORT: parseInt(env.PORT || '3001', 10),
    LISTEN_HOST: (env.LISTEN_HOST || '').trim() || undefined,
    DATABASE_URL: databaseUrl,
    DATA_DIR: root,
    WATCH_DIR: watchDir,
    WATCH_USE_POLLING: env.WATCH_USE_POLLING === 'true',
    LOG_LEVEL: env.LOG_LEVEL || 'info',
    MAX_CONCURRENT_UPLOADS: parseInt(env.MAX_CONCURRENT_UPLOADS || '2', 10),
    SSH_PRIVATE_KEY_PATH: env.SSH_PRIVATE_KEY_PATH || undefined,
    DELETE_AFTER_UPLOAD: env.DELETE_AFTER_UPLOAD === 'true',
    RIP: {
      ENABLED: env.RIP_ENABLED === 'true',
      SOURCE_DIR: sourceDir,
      WORK_DIR: workDir,
      QUIET_MINUTES: parseInt(env.RIP_QUIET_MINUTES || '10', 10),
      MIN_LENGTH: parseInt(env.RIP_MIN_LENGTH || '2700', 10),
      RIP_EXISTING: env.RIP_EXISTING === 'true',
      LANGUAGE: env.RIP_LANGUAGE || 'it',
      TMDB_API_KEY: env.TMDB_API_KEY || undefined,
      TMDB_LANGUAGE: env.TMDB_LANGUAGE || 'it-IT',
      TMDB_API_URL: env.TMDB_API_URL || 'https://api.themoviedb.org/3',
      UNRAR_PATH: env.UNRAR_PATH || 'unrar',
      // MakeMKV on this machine, without its container (issue #198): makemkvcon, or auto. Only the Windows
      // service sets it: the jobs change MakeMKV's settings in the registry of the account it runs as
      MAKEMKVCON_PATH: (env.MAKEMKVCON_PATH || '').trim() || undefined,
      // Rip without MakeMKV (remux): Blu-ray with mkvmerge (ISOs extracted with 7-Zip), DVD with ffmpeg
      MKVMERGE_PATH: env.MKVMERGE_PATH || 'mkvmerge',
      SEVENZIP_PATH: env.SEVENZIP_PATH || '7zz',
      FFMPEG_PATH: env.FFMPEG_PATH || 'ffmpeg',
      FFPROBE_PATH: env.FFPROBE_PATH || 'ffprobe',
    },
    MERGE: {
      ENABLED: env.MERGE_ENABLED === 'true',
      // Dyadrr's video check (--video-check, issue #138): the starting value, the GUI changes it
      VIDEO_CHECK: videoCheck(env.MERGE_VIDEO_CHECK),
      // Fixed by Dyadrr's file job protocol: /data/watch/.wayfinderr/dyadrr/jobs in its container,
      // or DYADRR_JOBS_DIR (/data/.wayfinderr/dyadrr/jobs) with one folder for everything
      JOBS_DIR: path.join(root || watchDir, '.wayfinderr', 'dyadrr', 'jobs'),
      OUTPUT_DIR: root ? path.join(root, DEFAULT_FOLDERS.merge) : '',
      // The folders the dyadrr service mounts as /data/<name> (docker-compose.yml)
      // Files released locally, still seeding: read where they are, never written
      SEEDING_DIR: seedingDir,
      FOLDERS: root
        ? [{ name: '', dir: root }]
        : [
            { name: 'watch', dir: watchDir },
            { name: 'downloads', dir: sourceDir },
            ...(seedingDir ? [{ name: 'seeding', dir: seedingDir }] : []),
            // Its two versions of an episode, joined for Dolby Vision 8.1 (issue #238)
            ...(seriesDir ? [{ name: 'series', dir: seriesDir }] : []),
          ],
    },
    // The publishing module (issue #205): off by default; its settings are in modules/publish/settings.ts
    PUBLISH: {
      ENABLED: env.PUBLISH_ENABLED === 'true',
    },
    SERIES: {
      WATCH_DIR: seriesDir,
    },
    // Its configuration and its .torrent archive: a volume of its own, for the keys (issue #285)
    ITTUP: {
      CONFIG_DIR: path.resolve((env.ITTUP_CONFIG_DIR || '').trim() || '/ittup'),
    },
    LOGS: {
      DIR: path.resolve(env.LOG_DIR || path.join(dataDir(databaseUrl), 'logs')),
      RETENTION_DAYS: wholeNumber(env.LOG_RETENTION_DAYS, 30),
      MAX_SIZE_MB: wholeNumber(env.LOG_MAX_SIZE_MB, 500),
    },
  };
};

export const config = loadConfig();
