import { db } from './database.js';
import logger from '../config/logger.js';

/**
 * The access settings (issue #183): set in compose (.env) or in the Access page of the GUI.
 * A variable set in compose always wins, and the GUI shows that field as read only; without
 * it the value saved from the GUI (Setting table) applies, else the default. A variable with
 * an invalid value is ignored, with a warning in the log.
 */

export type SettingSource = 'env' | 'gui' | 'default';

interface Field<T> {
  env: string; // the compose variable
  key: string; // the Setting row
  fallback: string;
  parse: (raw: string) => T | null; // null: invalid
}

const MINUTE = 60 * 1000;
const UNITS: Record<string, number> = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE };
export const MIN_SESSION_TTL_MS = 5 * MINUTE;
export const MAX_SESSION_TTL_MS = 365 * UNITS.d;

/** A duration such as 30m, 12h or 7d in milliseconds; null when invalid or out of range. */
export const parseDuration = (raw: string): number | null => {
  const match = /^(\d{1,6})\s*([mhd])$/i.exec(raw.trim());
  if (!match) return null;
  const ms = Number(match[1]) * UNITS[match[2].toLowerCase()];
  return ms >= MIN_SESSION_TTL_MS && ms <= MAX_SESSION_TTL_MS ? ms : null;
};

export const parseBoolean = (raw: string): boolean | null => {
  const v = raw.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(v)) return true;
  if (['false', '0', 'no', 'off'].includes(v)) return false;
  return null;
};

export const FIELDS = {
  sessionTtl: { env: 'SESSION_TTL', key: 'access_session_ttl', fallback: '7d', parse: parseDuration } as Field<number>,
  sessionSliding: { env: 'SESSION_SLIDING', key: 'access_session_sliding', fallback: 'true', parse: parseBoolean } as Field<boolean>,
};

export type AccessField = keyof typeof FIELDS;
export const ACCESS_FIELDS = Object.keys(FIELDS) as AccessField[];

// The settings the GUI saves: `reset-auth` deletes them
export const ACCESS_SETTING_KEYS = ACCESS_FIELDS.map((name) => FIELDS[name].key);

export interface AccessSetting {
  value: string; // as written: "7d", "true"
  source: SettingSource;
  env: string; // the compose variable that would win
}

const warned = new Set<string>();

/** The variable of a field, when set in compose with a valid value. */
const fromEnv = (name: AccessField, env: NodeJS.ProcessEnv): string | null => {
  const field = FIELDS[name];
  const raw = env[field.env];
  if (raw === undefined || raw.trim() === '') return null;
  if ((field.parse as (raw: string) => unknown)(raw) === null) {
    if (!warned.has(field.env)) {
      warned.add(field.env);
      logger.warn({ variable: field.env, value: raw }, 'Invalid value in compose: ignored');
    }
    return null;
  }
  return raw.trim();
};

/** Every access setting, with where its value comes from. */
export const getAccessSettings = async (env: NodeJS.ProcessEnv = process.env): Promise<Record<AccessField, AccessSetting>> => {
  const saved = await db.getSettings(ACCESS_SETTING_KEYS);
  const out = {} as Record<AccessField, AccessSetting>;
  for (const name of ACCESS_FIELDS) {
    const field = FIELDS[name];
    const envValue = fromEnv(name, env);
    const guiValue = saved[field.key];
    const guiValid = guiValue !== undefined && (field.parse as (raw: string) => unknown)(guiValue) !== null;
    out[name] =
      envValue !== null
        ? { value: envValue, source: 'env', env: field.env }
        : guiValid
          ? { value: guiValue, source: 'gui', env: field.env }
          : { value: field.fallback, source: 'default', env: field.env };
  }
  return out;
};

export interface SessionPolicy {
  ttlMs: number;
  sliding: boolean;
}

export const getSessionPolicy = async (env: NodeJS.ProcessEnv = process.env): Promise<SessionPolicy> => {
  const settings = await getAccessSettings(env);
  return {
    ttlMs: parseDuration(settings.sessionTtl.value) ?? (parseDuration(FIELDS.sessionTtl.fallback) as number),
    sliding: parseBoolean(settings.sessionSliding.value) ?? true,
  };
};

export class AccessSettingError extends Error {
  constructor(
    message: string,
    readonly code: 'access_invalid_value' | 'access_set_in_compose',
    readonly field: AccessField
  ) {
    super(message);
  }
}

/**
 * Saves the values sent from the GUI. A field set in compose cannot be changed here; an
 * empty value goes back to the default. Nothing is saved when one value is wrong.
 */
export const saveAccessSettings = async (
  values: Partial<Record<AccessField, unknown>>,
  env: NodeJS.ProcessEnv = process.env
): Promise<void> => {
  const toSave: Record<string, string> = {};
  const toDelete: string[] = [];
  for (const name of ACCESS_FIELDS) {
    if (!(name in values) || values[name] === undefined) continue;
    const field = FIELDS[name];
    if (fromEnv(name, env) !== null) {
      throw new AccessSettingError(`Set in compose (${field.env}): change it there`, 'access_set_in_compose', name);
    }
    const raw = values[name];
    const text = typeof raw === 'boolean' ? String(raw) : typeof raw === 'string' ? raw.trim() : null;
    if (text === '') {
      toDelete.push(field.key);
      continue;
    }
    if (text === null || (field.parse as (raw: string) => unknown)(text) === null) {
      throw new AccessSettingError(
        name === 'sessionTtl' ? 'Invalid session duration: a number and m, h or d, from 5m to 365d (e.g. 7d)' : 'Invalid value',
        'access_invalid_value',
        name
      );
    }
    toSave[field.key] = text;
  }
  if (Object.keys(toSave).length) await db.setSettings(toSave);
  if (toDelete.length) await db.deleteSettings(toDelete);
};
