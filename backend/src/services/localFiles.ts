/**
 * The only place Wayfinderr changes files on this machine from (issue #284). With one folder
 * mounted for everything, Docker no longer keeps the downloads and the films being seeded read
 * only: here nothing in them is written, moved or deleted, whoever asks. The exceptions are two:
 * <downloads>/.wayfinderr, where archives are unpacked when the folders are mounted apart, and
 * `releaseFiles`, with which a release moves its own film into the seeding folder (issue #285).
 *
 * localFiles.test.ts checks that no other file takes these functions from `fs`.
 */
import { createWriteStream as fsCreateWriteStream, existsSync } from 'fs';
import * as fs from 'fs/promises';
import path from 'path';
import { config } from '../config/index.js';
import { isWithin } from './paths.js';

export type ReadOnlyFolder = 'downloads' | 'seeding';

/** The read-only folder a path is in, null when it can be changed: the innermost folder decides. */
export const readOnlyFolderOf = (file: string): ReadOnlyFolder | null => {
  const folders: { dir: string; readOnly: ReadOnlyFolder | null }[] = [
    { dir: config.WATCH_DIR, readOnly: null },
    { dir: config.SERIES.WATCH_DIR, readOnly: null },
    { dir: config.MERGE.OUTPUT_DIR, readOnly: null },
    { dir: config.RIP.WORK_DIR, readOnly: null },
    { dir: path.join(config.RIP.SOURCE_DIR, '.wayfinderr'), readOnly: null },
    { dir: config.RIP.SOURCE_DIR, readOnly: 'downloads' },
    { dir: config.MERGE.SEEDING_DIR, readOnly: 'seeding' },
  ];
  let best: (typeof folders)[number] | null = null;
  for (const folder of folders) {
    if (!folder.dir || !isWithin(folder.dir, file)) continue;
    if (!best || path.resolve(folder.dir).length > path.resolve(best.dir).length) best = folder;
  }
  return best?.readOnly ?? null;
};

/**
 * The folder the films and the episodes arrive or are made in that a file is in (the rips, the
 * WEB-DL ones, the merged ones), null when it is in none of them: in the downloads, or seeding.
 */
export const ownFolderOf = (file: string): string | null => {
  const inside = [config.WATCH_DIR, config.SERIES.WATCH_DIR, config.MERGE.OUTPUT_DIR].filter(
    (dir) => dir && isWithin(dir, file) && path.resolve(dir) !== path.resolve(file)
  );
  return inside.sort((a, b) => path.resolve(b).length - path.resolve(a).length)[0] ?? null;
};

export class ReadOnlyFolderError extends Error {}

const check = (...files: string[]) => {
  for (const file of files) {
    const folder = readOnlyFolderOf(file);
    if (folder) throw new ReadOnlyFolderError(`Nothing is changed in the ${folder} folder: ${file}`);
  }
};

export const rm = async (file: string, options?: Parameters<typeof fs.rm>[1]): Promise<void> => {
  check(file);
  await fs.rm(file, options);
};
export const unlink = async (file: string): Promise<void> => {
  check(file);
  await fs.unlink(file);
};
export const rename = async (from: string, to: string): Promise<void> => {
  check(from, to);
  await fs.rename(from, to);
};
/** Reads `from`, wherever it is. */
export const copyFile = async (from: string, to: string): Promise<void> => {
  check(to);
  await fs.copyFile(from, to);
};
export const writeFile = async (file: string, data: string | Uint8Array, options?: { mode?: number }): Promise<void> => {
  check(file);
  await fs.writeFile(file, data, options);
};
export const mkdir = async (dir: string, options?: { recursive?: boolean }): Promise<void> => {
  check(dir);
  await fs.mkdir(dir, options);
};
/**
 * A folder chosen in the Settings page that is not there yet (services/folders.ts), and the ones
 * above it: empty, it may be the downloads one or the seeding one. Of the given owner.
 */
export const makeFolder = async (root: string, dir: string, owner: { uid: number; gid: number }): Promise<void> => {
  let current = root;
  for (const part of path.relative(root, dir).split(path.sep)) {
    current = path.join(current, part);
    if (existsSync(current)) continue;
    await fs.mkdir(current);
    await fs.chown(current, owner.uid, owner.gid).catch(() => undefined);
  }
};
/**
 * For a release on this machine only (release/thisMachine.ts, issue #285): a film goes into the
 * seeding folder, and there it may be renamed again or take the place of another one the user said
 * to replace. Nowhere else is anything allowed that is not above: the downloads stay as they are.
 */
const checkRelease = (...files: string[]) => {
  for (const file of files) if (readOnlyFolderOf(file) !== 'seeding') check(file);
};
export const releaseFiles = {
  rename: async (from: string, to: string): Promise<void> => {
    checkRelease(from, to);
    await fs.rename(from, to);
  },
  unlink: async (file: string): Promise<void> => {
    checkRelease(file);
    await fs.unlink(file);
  },
  /** Only an empty one. */
  rmdir: async (dir: string): Promise<void> => {
    checkRelease(dir);
    await fs.rmdir(dir);
  },
  /** Of whoever owns the folder it is made in. */
  mkdir: async (dir: string): Promise<void> => {
    checkRelease(dir);
    await fs.mkdir(dir);
    const { uid, gid } = await fs.stat(path.dirname(dir));
    await fs.chown(dir, uid, gid).catch(() => undefined);
  },
};
export const chmod = async (file: string, mode: number): Promise<void> => {
  check(file);
  await fs.chmod(file, mode);
};
export const createWriteStream = (file: string, options?: { flags?: string }) => {
  check(file);
  return fsCreateWriteStream(file, options);
};
