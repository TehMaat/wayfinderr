/**
 * The folders Wayfinderr works in (issue #284). With DATA_DIR one folder of the host is mounted for
 * everything, and the Settings page says where the others are in it; without, each one has its own
 * mount and variable, as before.
 *
 * The database keeps whole paths, so it also keeps the folders they were written with
 * (`folders_in_use`): when those change, by hand or because DATA_DIR was set, the saved paths
 * follow. An installation that goes over to DATA_DIR waits for its folders to be confirmed before it
 * does anything: until then its files would all look gone.
 */
import { constants, existsSync } from 'fs';
import { access, readdir, stat } from 'fs/promises';
import path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { config, DEFAULT_FOLDERS } from '../config/index.js';
import logger from '../config/logger.js';
import type { Config } from '../types/index.js';
import { db } from './database.js';
import { makeFolder, mkdir, rename } from './localFiles.js';
import { packOf, packText } from './pack.js';
import { isWithin } from './paths.js';

export const FOLDER_KEYS = ['downloads', 'rip', 'webdl', 'merge', 'seeding'] as const;
export type FolderKey = (typeof FOLDER_KEYS)[number];
/** Relative to DATA_DIR, with /. */
export type FolderNames = Record<FolderKey, string>;
/** Whole paths; '' for one that is not mounted (merge: mounted apart, the merged films are with the rips). */
export type FolderPaths = Record<FolderKey, string>;

const USED_KEY = 'folders_in_use';
const storeKey = (key: FolderKey) => `folder_${key}`;

export class FoldersError extends Error {
  constructor(message: string, readonly status: number, readonly folder?: FolderKey) {
    super(message);
  }
}

/** What happened to the saved paths when the folders changed. */
export interface Rebased {
  moved: number; // now in the new folder
  left: number; // their file is still in the old one: they stay
  unknown: string[]; // in none of the folders known: left as they are, a few of them as an example
  unknownCount: number;
}

const EXAMPLES = 5;

/** A folder as it is typed, relative to DATA_DIR: "/data/rip/" and "rip" are the same. */
export const cleanName = (value: unknown, root: string, folder: FolderKey): string => {
  let text = typeof value === 'string' ? value.trim().replace(/\\/g, '/') : '';
  const posixRoot = root.replace(/\\/g, '/');
  if (text === posixRoot || text.startsWith(`${posixRoot}/`)) text = text.slice(posixRoot.length + 1);
  else if (path.isAbsolute(text)) throw new FoldersError(`The folder must be inside ${root}`, 400, folder);
  const parts = text.split('/').filter(Boolean);
  if (parts.length === 0) throw new FoldersError('Choose a folder', 400, folder);
  if (parts.some((p) => p === '.' || p === '..')) throw new FoldersError(`The folder must be inside ${root}`, 400, folder);
  // The watchers skip them, and .wayfinderr is its own
  if (parts.some((p) => p.startsWith('.'))) throw new FoldersError('A name cannot start with a dot', 400, folder);
  if (/[\x00-\x1f]/.test(text)) throw new FoldersError('The name holds characters that are not allowed', 400, folder);
  return parts.join('/');
};

/** The merge folder of an installation from before it was one of its own (0.93.0): a name none of the others has. */
const freeMergeName = (names: Omit<FolderNames, 'merge'>, root: string): string => {
  for (let n = 1; ; n++) {
    const name = n === 1 ? DEFAULT_FOLDERS.merge : `${DEFAULT_FOLDERS.merge}-${n}`;
    const dir = path.join(root, name);
    if (Object.values(names).every((other) => !isWithin(dir, path.join(root, other)) && !isWithin(path.join(root, other), dir))) return name;
  }
};

/** The names, each one apart from the others. */
export const cleanNames = (values: Partial<Record<FolderKey, unknown>>, root: string): FolderNames => {
  const names = {} as FolderNames;
  for (const key of FOLDER_KEYS) names[key] = cleanName(values[key], root, key);
  for (const key of FOLDER_KEYS) {
    const other = FOLDER_KEYS.find((k) => k !== key && isWithin(path.join(root, names[k]), path.join(root, names[key])));
    if (other) throw new FoldersError(`${names[key]} is the same folder as ${names[other]}, or inside it: they must be apart`, 400, key);
  }
  return names;
};

const pathsOf = (names: FolderNames, root: string): FolderPaths =>
  Object.fromEntries(FOLDER_KEYS.map((key) => [key, path.join(root, ...names[key].split('/'))])) as FolderPaths;

export const currentPaths = (from: Config = config): FolderPaths => ({
  downloads: from.RIP.SOURCE_DIR,
  rip: from.WATCH_DIR,
  webdl: from.SERIES.WATCH_DIR,
  merge: from.MERGE.OUTPUT_DIR,
  seeding: from.MERGE.SEEDING_DIR,
});

const applyPaths = (paths: FolderPaths) => {
  config.RIP.SOURCE_DIR = paths.downloads;
  config.WATCH_DIR = paths.rip;
  config.SERIES.WATCH_DIR = paths.webdl;
  config.MERGE.OUTPUT_DIR = paths.merge;
  config.MERGE.SEEDING_DIR = paths.seeding;
};

/** Whether nothing saved has to follow: one that was not there had nothing in it. */
const samePaths = (before: FolderPaths, after: FolderPaths) => FOLDER_KEYS.every((key) => !before[key] || before[key] === after[key]);

/**
 * Where a saved path is now: the same place in the new folder, or null when it stays as it is.
 * `known`: whether it is in one of the folders at all.
 */
export const rebasePath = (
  file: string,
  before: FolderPaths,
  after: FolderPaths,
  exists: (file: string) => boolean = existsSync
): { to: string | null; known: boolean; left: boolean } => {
  const inside = (paths: FolderPaths) =>
    FOLDER_KEYS.filter((key) => paths[key] && isWithin(paths[key], file)).sort((a, b) => paths[b].length - paths[a].length)[0];
  const key = inside(before);
  if (!key) return { to: null, known: inside(after) !== undefined, left: false };
  // Back to the folders mounted apart: the merged films are with the rips again
  const folder = after[key] || (key === 'merge' ? after.rip : '');
  if (!folder || folder === before[key]) return { to: null, known: true, left: false };
  // Never guessed: a file that is still where it was is read from there
  if (exists(file)) return { to: null, known: true, left: true };
  return { to: path.join(folder, path.relative(before[key], file)), known: true, left: false };
};

/** Every path in the database follows the folders, all or none. */
export const rebaseDatabase = async (
  tx: Prisma.TransactionClient,
  before: FolderPaths,
  after: FolderPaths,
  exists: (file: string) => boolean = existsSync
): Promise<Rebased> => {
  const result: Rebased = { moved: 0, left: 0, unknown: [], unknownCount: 0 };
  // The same path is in more than one table: counted once
  const seen = new Map<string, string | null>();
  const follow = (file: string): string | null => {
    const known = seen.get(file);
    if (known !== undefined) return known;
    const { to, known: recognized, left } = rebasePath(file, before, after, exists);
    if (to) result.moved++;
    else if (left) result.left++;
    else if (!recognized) {
      result.unknownCount++;
      if (result.unknown.length < EXAMPLES) result.unknown.push(file);
    }
    seen.set(file, to);
    return to;
  };
  /** The fields that change, null when none does. */
  const changes = <T extends Record<string, string | null>>(row: T): Partial<T> | null => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(row)) {
      const to = value && follow(value);
      if (to) out[key] = to;
    }
    return Object.keys(out).length ? (out as Partial<T>) : null;
  };

  for (const { id, filepath, packFiles, localClientId, remotePath } of await tx.upload.findMany({
    select: { id: true, filepath: true, packFiles: true, localClientId: true, remotePath: true },
  })) {
    const data: Prisma.UploadUpdateInput = { ...changes({ filepath }) };
    // Released here with ITTUP (issue #285), it seeds in our folder; over SSH, it is a path of that machine
    if (localClientId && remotePath && before.seeding && isWithin(before.seeding, remotePath)) Object.assign(data, changes({ remotePath }));
    const pack = packOf({ packFiles });
    if (pack) {
      const files = pack.map((file) => ({ ...file, path: follow(file.path) ?? file.path }));
      if (files.some((file, i) => file.path !== pack[i].path)) data.packFiles = packText(files);
    }
    if (Object.keys(data).length) await tx.upload.update({ where: { id }, data });
  }
  for (const { id, ...row } of await tx.rip.findMany({ select: { id: true, outputFile: true } })) {
    const data = changes(row);
    if (data) await tx.rip.update({ where: { id }, data });
  }
  for (const { id, ...row } of await tx.mergePair.findMany({ select: { id: true, fileA: true, fileB: true, outputPath: true } })) {
    const data = changes(row);
    if (data) await tx.mergePair.update({ where: { id }, data: data as Prisma.MergePairUpdateInput });
  }
  for (const { id, ...row } of await tx.publishDoviJoin.findMany({ select: { id: true, basePath: true, dvPath: true, outputPath: true } })) {
    const data = changes(row);
    if (data) await tx.publishDoviJoin.update({ where: { id }, data: data as Prisma.PublishDoviJoinUpdateInput });
  }
  // One row a path: one already read in the new folder keeps it
  const episodes = await tx.publishSeriesFile.findMany({ select: { id: true, path: true } });
  const taken = new Set(episodes.map((e) => e.path));
  for (const { id, path: file } of episodes) {
    const to = follow(file);
    if (!to || taken.has(to)) continue;
    taken.add(to);
    await tx.publishSeriesFile.update({ where: { id }, data: { path: to } });
  }
  return result;
};

const parsePaths = (text: string | undefined): FolderPaths | null => {
  if (!text) return null;
  try {
    const saved = JSON.parse(text) as Partial<FolderPaths>;
    return Object.fromEntries(FOLDER_KEYS.map((key) => [key, typeof saved[key] === 'string' ? saved[key] : ''])) as FolderPaths;
  } catch {
    return null;
  }
};

/** The folders of an installation from before they were written down: its variables, or the ones of the compose. */
export const pathsBefore = (env: NodeJS.ProcessEnv = process.env): FolderPaths => ({
  downloads: env.RIP_SOURCE_DIR || '/downloads',
  rip: env.WATCH_DIR || '/makemkv-output',
  webdl: (env.SERIES_WATCH_DIR || '').trim() || '/series',
  merge: '',
  seeding: (env.LOCAL_RELEASE_DIR || '').trim() || '/seeding',
});

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code ?? (error as Error).message;

export class Folders {
  private waiting = false;

  constructor(private prisma: PrismaClient, private env: NodeJS.ProcessEnv = process.env) {}

  /** An installation gone over to DATA_DIR whose folders are still to be confirmed: nothing runs. */
  get pending(): boolean {
    return this.waiting;
  }

  private async saved(): Promise<{ names: Partial<FolderNames>; used: FolderPaths | null }> {
    const rows = await this.prisma.setting.findMany({ where: { key: { in: [USED_KEY, ...FOLDER_KEYS.map(storeKey)] } } });
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const names: Partial<FolderNames> = {};
    for (const key of FOLDER_KEYS) {
      const value = values.get(storeKey(key));
      if (value) names[key] = value;
    }
    return { names, used: parsePaths(values.get(USED_KEY)) };
  }

  /** Whether the database has any path to keep. */
  private async hasPaths(): Promise<boolean> {
    const counts = await Promise.all([this.prisma.upload.count(), this.prisma.rip.count(), this.prisma.publishSeriesFile.count()]);
    return counts.some((n) => n > 0);
  }

  /** At the start, before anything reads a folder. */
  async load(): Promise<void> {
    const root = config.DATA_DIR;
    const { names, used } = await this.saved();
    const chosen = Object.keys(names).length > 0;
    const before = used ?? ((await this.hasPaths()) ? (root ? pathsBefore(this.env) : currentPaths()) : null);
    const added: Partial<FolderNames> = {};
    if (root) {
      const all: FolderNames = { ...DEFAULT_FOLDERS, ...names };
      if (chosen && !names.merge) {
        const { merge: _merge, ...others } = all;
        all.merge = added.merge = freeMergeName(others, root);
      }
      applyPaths(pathsOf(all, root));
      if (!existsSync(root)) {
        logger.error({ root }, `DATA_DIR ${root} is not there: mount the folder that holds all the others`);
      } else if (!chosen && before && !samePaths(before, currentPaths())) {
        this.waiting = true;
        logger.warn({ root }, 'DATA_DIR is set: choose where the folders are (Settings, Folders). Nothing runs until then');
        return;
      } else if (!chosen || added.merge) {
        // A new installation: the default ones, made if missing; one of 0.93.0: the one of the merges
        for (const dir of chosen ? [config.MERGE.OUTPUT_DIR] : Object.values(currentPaths())) await this.make(dir).catch((error) => logger.error({ dir, error: errorCode(error) }, `Folder ${dir} cannot be created`));
      }
    }
    await this.use(before, added);
  }

  /** Writes down the folders in use, and takes the saved paths along when they are not the ones of before. */
  private async use(before: FolderPaths | null, names: Partial<FolderNames>, after = currentPaths()): Promise<Rebased | null> {
    const values = { [USED_KEY]: JSON.stringify(after), ...Object.fromEntries(Object.entries(names).map(([key, value]) => [storeKey(key as FolderKey), value])) };
    const rebased = await this.prisma.$transaction(
      async (tx) => {
        const done = before && !samePaths(before, after) ? await rebaseDatabase(tx, before, after) : null;
        for (const [key, value] of Object.entries(values)) await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
        return done;
      },
      { maxWait: 10_000, timeout: 120_000 }
    );
    if (rebased) {
      const { unknown, unknownCount, ...counts } = rebased;
      logger.info({ before, after, ...counts }, 'Folders changed: the saved paths follow');
      if (unknownCount > 0) logger.warn({ examples: unknown }, `${unknownCount} saved paths are in none of the folders: left as they are`);
    }
    return rebased;
  }

  /** A folder made by Wayfinderr belongs to whoever owns DATA_DIR, like the ones made by hand. */
  private async make(dir: string): Promise<void> {
    const root = config.DATA_DIR;
    await makeFolder(root, dir, await stat(root));
  }

  /** There (made if missing), a folder, on the disk of DATA_DIR and writable where Wayfinderr writes. */
  private async check(key: FolderKey, dir: string): Promise<void> {
    const root = config.DATA_DIR;
    const name = path.relative(root, dir);
    await this.make(dir).catch((error) => {
      throw new FoldersError(`${name} cannot be created (${errorCode(error)})`, 400, key);
    });
    const info = await stat(dir);
    if (!info.isDirectory()) throw new FoldersError(`${name} is not a folder`, 400, key);
    if (info.dev !== (await stat(root)).dev) throw new FoldersError(`${name} is on another disk: every folder must be on the one of ${root}`, 400, key);
    const writes = key === 'rip' || key === 'webdl' || key === 'merge';
    await access(dir, constants.R_OK).catch((error) => {
      throw new FoldersError(`${name} cannot be read (${errorCode(error)})`, 400, key);
    });
    if (!writes) return;
    await access(dir, constants.W_OK).catch((error) => {
      throw new FoldersError(`${name} cannot be written (${errorCode(error)})`, 400, key);
    });
  }

  /**
   * The Settings page: new folders, checked, and the saved paths with them. `swap` stops and starts
   * again what watches them, around the change.
   */
  async change(values: Partial<Record<FolderKey, unknown>>, swap: (change: () => Promise<void>) => Promise<void> = (change) => change()): Promise<Rebased> {
    const root = config.DATA_DIR;
    if (!root) throw new FoldersError('The folders are set in the compose: set DATA_DIR there to choose them here', 409);
    if (!existsSync(root)) throw new FoldersError(`${root} is not there: mount it in the compose`, 409);
    const names = cleanNames(values, root);
    const after = pathsOf(names, root);
    for (const key of FOLDER_KEYS) await this.check(key, after[key]);
    const busy = await this.busy();
    if (busy) throw new FoldersError(busy, 409);

    const { used } = await this.saved();
    const before = this.waiting ? (used ?? pathsBefore(this.env)) : currentPaths();
    let rebased: Rebased | null = null;
    await swap(async () => {
      // Again, now that nothing new can start
      const started = await this.busy();
      if (started) throw new FoldersError(started, 409);
      rebased = await this.use(before, names, after);
      applyPaths(after);
      if (this.waiting) await this.bringWork(before, after);
    });
    this.waiting = false;
    return rebased ?? { moved: 0, left: 0, unknown: [], unknownCount: 0 };
  }

  /** Why the folders cannot change now, null when they can: a file being written or read would be lost. */
  private async busy(): Promise<string | null> {
    // Nothing runs yet: what was left unfinished resumes in the new folders
    if (this.waiting) return null;
    const [uploads, rips, merges, joins] = await Promise.all([
      this.prisma.upload.count({ where: { OR: [{ status: { in: ['PENDING', 'QUEUED', 'UPLOADING'] } }, { releaseStatus: { in: ['QUEUED', 'RUNNING', 'NEEDS_INPUT'] } }] } }),
      this.prisma.rip.count({ where: { status: { in: ['QUEUED', 'UNPACKING', 'SCANNING', 'RIPPING', 'JOINING'] } } }),
      this.prisma.mergePair.count({ where: { status: { in: ['ANALYZING', 'MERGING'] } } }),
      this.prisma.publishDoviJoin.count({ where: { status: 'JOINING' } }),
    ]);
    if (uploads > 0) return 'An upload or a release is running: change the folders once it is done';
    if (rips > 0) return 'A rip is running or in line: change the folders once it is done';
    if (merges + joins > 0) return 'Dyadrr is working on a file: change the folders once it is done';
    return null;
  }

  /**
   * The discs unpacked and the parts already ripped were in the watch folder's .wayfinderr: they
   * come along to the one of DATA_DIR, on the same disk.
   */
  private async bringWork(before: FolderPaths, after: FolderPaths): Promise<void> {
    const old = path.join(after.rip, '.wayfinderr');
    if (!existsSync(old) || before.rip === after.rip) return;
    for (const kind of ['unpack', 'join']) {
      for (const name of await readdir(path.join(old, kind)).catch(() => [] as string[])) {
        const to = path.join(config.RIP.WORK_DIR, kind, name);
        if (existsSync(to)) continue;
        await mkdir(path.dirname(to), { recursive: true });
        await rename(path.join(old, kind, name), to).catch((error) => logger.warn({ from: path.join(old, kind, name), to, error: errorCode(error) }, 'Work of a rip not brought along'));
      }
    }
  }

  /** What the Settings page shows. */
  async view() {
    const root = config.DATA_DIR;
    const paths = currentPaths();
    // Mounted apart, the merged films are with the rips
    if (!root) paths.merge ||= paths.rip;
    const nameOf = (dir: string) => (root ? path.relative(root, dir).split(path.sep).join('/') : dir);
    return {
      root,
      pending: this.waiting,
      folders: FOLDER_KEYS.map((key) => ({ key, value: nameOf(paths[key]), default: root ? DEFAULT_FOLDERS[key] : '', exists: Boolean(paths[key]) && existsSync(paths[key]) })),
      available: root ? await listFolders(root) : [],
    };
  }
}

/** The folders to choose from: two levels, without the hidden ones. */
const listFolders = async (root: string): Promise<string[]> => {
  const inside = async (dir: string) =>
    (await readdir(dir, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  const out: string[] = [];
  for (const name of await inside(root)) {
    out.push(name);
    for (const sub of await inside(path.join(root, name))) out.push(`${name}/${sub}`);
    if (out.length > 500) break;
  }
  return out;
};

export const folders = new Folders(db.client);
