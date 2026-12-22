/**
 * What a save changed, for the log (issue #235): the names of the fields that changed, each with its
 * new value. A secret never shows its value: "set" when it was empty, "removed" when it is emptied,
 * "changed" otherwise. An address in `urls` shows only its host (its query may hold a key). A plain
 * object is compared field by field (`choices.audio`); a list of plain values shows what was added
 * and removed. Nothing changed: an empty object, and the caller writes nothing.
 */

export interface ChangesOptions {
  /** Fields whose value never reaches the log. */
  secrets?: readonly string[];
  /** Addresses shown by their host only. */
  urls?: readonly string[];
  /** Fields left out: ids, dates, what the app keeps by itself. */
  ignore?: readonly string[];
}

export type Changes = Record<string, unknown>;

type Fields = Record<string, unknown> | null | undefined;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date) && Object.getPrototypeOf(v) === Object.prototype;

const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

/** A value as it is compared and logged: dates as ISO text, big integers as numbers. */
const plain = (v: unknown): unknown => {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return Number(v);
  return v;
};

const same = (a: unknown, b: unknown) => (isEmpty(a) && isEmpty(b)) || JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** The host of an address, "?" when it is not one. */
export const hostOf = (url: unknown): string => {
  if (isEmpty(url)) return '';
  try {
    return new URL(String(url)).host;
  } catch {
    return '?';
  }
};

const secretChange = (before: unknown, after: unknown) => (isEmpty(after) ? 'removed' : isEmpty(before) ? 'set' : 'changed');

const listChange = (before: unknown[], after: unknown[]) => {
  const key = (v: unknown) => JSON.stringify(plain(v));
  const had = new Set(before.map(key));
  const has = new Set(after.map(key));
  return { added: after.filter((v) => !had.has(key(v))), removed: before.filter((v) => !has.has(key(v))) };
};

export const changesOf = (before: Fields, after: Fields, opts: ChangesOptions = {}, prefix = ''): Changes => {
  const secrets = new Set(opts.secrets ?? []);
  const urls = new Set(opts.urls ?? []);
  const ignore = new Set(opts.ignore ?? []);
  const b = before ?? {};
  const a = after ?? {};
  const out: Changes = {};
  for (const field of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (ignore.has(field)) continue;
    const name = `${prefix}${field}`;
    const was = b[field];
    const is = a[field];
    if (secrets.has(field)) {
      if (!same(was, is)) out[name] = secretChange(was, is);
      continue;
    }
    if (urls.has(field)) {
      const host = hostOf(is);
      // the same host with another path or query is still a change, shown by the host
      if (!same(was, is)) out[name] = host || 'removed';
      continue;
    }
    if (isPlainObject(was) || isPlainObject(is)) {
      Object.assign(out, changesOf(isPlainObject(was) ? was : {}, isPlainObject(is) ? is : {}, opts, `${name}.`));
      continue;
    }
    if (same(was, is)) continue;
    if (Array.isArray(was) && Array.isArray(is) && [...was, ...is].every((v) => !isPlainObject(v) && !Array.isArray(v))) {
      out[name] = listChange(was, is);
      continue;
    }
    out[name] = plain(is) ?? null;
  }
  return out;
};

/** What a save of a download client shows (issue #235): never a password, a key or the tracker command. */
export const LOGGED_CLIENT: ChangesOptions = {
  secrets: ['password', 'apiKey', 'sshPassword', 'trackerCommand', 'packCommand'],
  urls: ['url'],
  ignore: ['id', 'createdAt', 'updatedAt', 'sshHostKey', 'spacePausedAt', 'spaceMessage'],
};

/** What a save of a server shows (issue #235): never a password, a token or the tracker command. */
export const LOGGED_SERVER: ChangesOptions = {
  secrets: ['sshPassword', 'apiToken', 'trackerCommand', 'packCommand'],
  urls: ['apiEndpoint'],
  ignore: ['id', 'createdAt', 'updatedAt', 'sshHostKey', 'apiRestartAt', 'apiRestartError', 'lastSpaceCheckAt', 'cachedFreeSpaceBytes'],
};

/** True when a save changed something. */
export const changed = (changes: Changes) => Object.keys(changes).length > 0;
