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
  secret?: boolean; // write only from the GUI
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

/** A URL with http or https, without the trailing slash; null otherwise. */
export const parseUrl = (raw: string): string | null => {
  try {
    const url = new URL(raw.trim());
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.search || url.hash) return null;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
};

/**
 * The issuer of an OIDC provider: an http(s) URL kept exactly as written (the provider's
 * discovery document must give the same, trailing slash included).
 */
export const parseIssuer = (raw: string): string | null => {
  const text = raw.trim();
  return parseUrl(text) !== null ? text : null;
};

/** A short text on one line (names, ids); null when too long or multi-line. */
const parseText = (max: number) => (raw: string): string | null => {
  const text = raw.trim();
  return text && text.length <= max && !/[\r\n]/.test(text) ? text : null;
};

/** The OIDC scopes, separated by spaces; openid must be one of them. */
export const parseScopes = (raw: string): string | null => {
  const scopes = raw.trim().split(/\s+/).filter(Boolean);
  return scopes.includes('openid') && scopes.every((s) => /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(s)) ? scopes.join(' ') : null;
};

export const FIELDS = {
  sessionTtl: { env: 'SESSION_TTL', key: 'access_session_ttl', fallback: '7d', parse: parseDuration } as Field<number>,
  sessionSliding: { env: 'SESSION_SLIDING', key: 'access_session_sliding', fallback: 'true', parse: parseBoolean } as Field<boolean>,
  // Sign-in with OIDC (issue #185)
  oidcEnabled: { env: 'OIDC_ENABLED', key: 'access_oidc_enabled', fallback: 'false', parse: parseBoolean } as Field<boolean>,
  oidcProviderName: { env: 'OIDC_PROVIDER_NAME', key: 'access_oidc_provider_name', fallback: 'OIDC', parse: parseText(64) } as Field<string>,
  oidcIssuer: { env: 'OIDC_ISSUER', key: 'access_oidc_issuer', fallback: '', parse: parseIssuer } as Field<string>,
  oidcClientId: { env: 'OIDC_CLIENT_ID', key: 'access_oidc_client_id', fallback: '', parse: parseText(256) } as Field<string>,
  // Never sent to the GUI: only whether one is set
  oidcClientSecret: { env: 'OIDC_CLIENT_SECRET', key: 'access_oidc_client_secret', fallback: '', parse: parseText(1024), secret: true } as Field<string>,
  oidcScopes: { env: 'OIDC_SCOPES', key: 'access_oidc_scopes', fallback: 'openid profile', parse: parseScopes } as Field<string>,
  // The address of Wayfinderr in the browser: the provider sends the user back to <PUBLIC_URL>/api/auth/oidc/callback
  publicUrl: { env: 'PUBLIC_URL', key: 'access_public_url', fallback: '', parse: parseUrl } as Field<string>,
};

export type AccessField = keyof typeof FIELDS;
export const ACCESS_FIELDS = Object.keys(FIELDS) as AccessField[];

// The settings the GUI saves: `reset-auth` deletes them
export const ACCESS_SETTING_KEYS = ACCESS_FIELDS.map((name) => FIELDS[name].key);

export interface AccessSetting {
  value: string; // as written: "7d", "true"; "" for a secret (see isSet)
  source: SettingSource;
  env: string; // the compose variable that would win
  isSet?: boolean; // a secret: whether one is set
}

const warned = new Set<string>();

const parseWith = (name: AccessField, raw: string): unknown => (FIELDS[name].parse as (raw: string) => unknown)(raw);

/** The variable of a field, when set in compose with a valid value. */
const fromEnv = (name: AccessField, env: NodeJS.ProcessEnv): string | null => {
  const field = FIELDS[name];
  const raw = env[field.env];
  if (raw === undefined || raw.trim() === '') return null;
  const parsed = parseWith(name, raw);
  if (parsed === null) {
    if (!warned.has(field.env)) {
      warned.add(field.env);
      logger.warn({ variable: field.env, value: field.secret ? '[redacted]' : raw }, 'Invalid value in compose: ignored');
    }
    return null;
  }
  return typeof parsed === 'string' ? parsed : raw.trim();
};

/** Every access setting with its real value (secrets included), and where it comes from. */
export const readAccessSettings = async (env: NodeJS.ProcessEnv = process.env): Promise<Record<AccessField, AccessSetting>> => {
  const saved = await db.getSettings(ACCESS_SETTING_KEYS);
  const out = {} as Record<AccessField, AccessSetting>;
  for (const name of ACCESS_FIELDS) {
    const field = FIELDS[name];
    const envValue = fromEnv(name, env);
    const guiValue = saved[field.key];
    const guiValid = guiValue !== undefined && parseWith(name, guiValue) !== null;
    out[name] =
      envValue !== null
        ? { value: envValue, source: 'env', env: field.env }
        : guiValid
          ? { value: guiValue, source: 'gui', env: field.env }
          : { value: field.fallback, source: 'default', env: field.env };
  }
  return out;
};

/** The access settings as the GUI sees them: a secret only says whether it is set. */
export const getAccessSettings = async (env: NodeJS.ProcessEnv = process.env): Promise<Record<AccessField, AccessSetting>> => {
  const settings = await readAccessSettings(env);
  for (const name of ACCESS_FIELDS) {
    if (FIELDS[name].secret) settings[name] = { ...settings[name], value: '', isSet: settings[name].value !== '' };
  }
  return settings;
};

export interface SessionPolicy {
  ttlMs: number;
  sliding: boolean;
}

export const getSessionPolicy = async (env: NodeJS.ProcessEnv = process.env): Promise<SessionPolicy> => {
  const settings = await readAccessSettings(env);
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
 * empty value goes back to the default. For a secret, empty keeps the one saved and null
 * deletes it. Nothing is saved when one value is wrong.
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
    const raw = values[name];
    if (field.secret && (raw === '' || (typeof raw === 'string' && raw.trim() === ''))) continue;
    if (fromEnv(name, env) !== null) {
      throw new AccessSettingError(`Set in compose (${field.env}): change it there`, 'access_set_in_compose', name);
    }
    if (field.secret && raw === null) {
      toDelete.push(field.key);
      continue;
    }
    const text = typeof raw === 'boolean' ? String(raw) : typeof raw === 'string' ? raw.trim() : null;
    if (text === '') {
      toDelete.push(field.key);
      continue;
    }
    const parsed = text === null ? null : parseWith(name, text);
    if (parsed === null) throw new AccessSettingError(INVALID[name] ?? 'Invalid value', 'access_invalid_value', name);
    toSave[field.key] = typeof parsed === 'string' ? parsed : (text as string);
  }
  if (Object.keys(toSave).length) await db.setSettings(toSave);
  if (toDelete.length) await db.deleteSettings(toDelete);
};

const INVALID: Partial<Record<AccessField, string>> = {
  sessionTtl: 'Invalid session duration: a number and m, h or d, from 5m to 365d (e.g. 7d)',
  oidcIssuer: 'Invalid issuer: the http(s) address of the provider',
  publicUrl: 'Invalid address: the http(s) address of Wayfinderr in the browser',
  oidcScopes: 'Invalid scopes: separated by spaces, openid among them',
};

export interface OidcSettings {
  providerName: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  redirectUri: string;
}

/** The OIDC settings when OIDC is on and complete (issuer, client id, public address); else null. */
export const getOidcSettings = async (env: NodeJS.ProcessEnv = process.env): Promise<OidcSettings | null> => {
  const s = await readAccessSettings(env);
  if (parseBoolean(s.oidcEnabled.value) !== true || !s.oidcIssuer.value || !s.oidcClientId.value || !s.publicUrl.value) return null;
  return {
    providerName: s.oidcProviderName.value,
    issuer: s.oidcIssuer.value,
    clientId: s.oidcClientId.value,
    clientSecret: s.oidcClientSecret.value,
    scopes: s.oidcScopes.value,
    redirectUri: `${s.publicUrl.value}/api/auth/oidc/callback`,
  };
};
