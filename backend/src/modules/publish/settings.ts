/**
 * The settings of the publishing module (issue #205): each one is read from its environment
 * variable when set, and then it is locked in the GUI; otherwise from the value saved in the GUI
 * (the Setting table, "publish_setting_" keys), else its default. The keys never go back to the
 * browser: only whether they are set.
 */
import { PrismaClient } from '@prisma/client';
import { DEFAULT_FILM_WEB_NAME, DEFAULT_WEB_NAME, checkWebName, WebNameError } from '../../services/release/webName.js';
import { checkEpisodeTemplate, DEFAULT_EPISODE_TEMPLATE, DEFAULT_SERVICES, NameTemplateError, parseServices, servicesText } from './episodeName.js';
import { checkFilmTemplate, DEFAULT_FILM_TEMPLATE } from './filmName.js';
import { DEFAULT_MOVIE_LADDER, DEFAULT_SERIES_LADDER, LadderError, ladderText, parseLadder } from './ladder.js';
import { checkBody, checkHeaders, checkPlaceholders, WEBHOOK_METHODS, WebhookTemplateError } from './webhookTemplate.js';

export const PUBLISH_SETTINGS = [
  { key: 'UNIT3D_URL', secret: false, default: '' },
  { key: 'UNIT3D_API_KEY', secret: true, default: '' },
  { key: 'MDBLIST_API_KEY', secret: true, default: '' },
  // Read by the plan (issue #206)
  { key: 'PROWLARR_URL', secret: false, default: '' },
  { key: 'PROWLARR_API_KEY', secret: true, default: '' },
  { key: 'PROWLARR_RECHECK', secret: false, default: '7d' },
  { key: 'PUBLISH_CHECK_AT', secret: false, default: '04:00' },
  // The ladders of the qualities (issue #219): what counts, best first
  { key: 'QUALITY_LADDER_MOVIES', secret: false, default: DEFAULT_MOVIE_LADDER },
  { key: 'QUALITY_LADDER_SERIES', secret: false, default: DEFAULT_SERIES_LADDER },
  // The call made when a film is added to the plan (issue #218): off while the address is empty
  { key: 'PLAN_WEBHOOK_URL', secret: false, default: '' },
  { key: 'PLAN_WEBHOOK_METHOD', secret: false, default: 'POST' },
  { key: 'PLAN_WEBHOOK_HEADERS', secret: true, default: '' },
  { key: 'PLAN_WEBHOOK_BODY', secret: false, default: '' },
  // ListO (issue #234): its address; each user connects their own list with a token (listo.ts)
  { key: 'LISTO_URL', secret: false, default: '' },
  // The episodes of the series (issue #236): how their files are named, their release name and what
  // happens when one is ready
  { key: 'SERIES_FILE_NAME', secret: false, default: DEFAULT_EPISODE_TEMPLATE },
  { key: 'SERIES_SERVICES', secret: false, default: DEFAULT_SERVICES },
  { key: 'SERIES_RELEASE_NAME', secret: false, default: DEFAULT_WEB_NAME },
  { key: 'SERIES_AFTER', secret: false, default: 'upload' },
  { key: 'SERIES_METHOD', secret: false, default: 'single' },
  // The films that arrive as a WEB-DL (issue #237): the same, with the services of the series
  { key: 'FILM_WEB_FILE_NAME', secret: false, default: DEFAULT_FILM_TEMPLATE },
  { key: 'FILM_WEB_RELEASE_NAME', secret: false, default: DEFAULT_FILM_WEB_NAME },
  { key: 'FILM_WEB_AFTER', secret: false, default: 'upload' },
] as const;

/**
 * What a save of the settings shows in the log (issue #235): the keys, the webhook's headers and its
 * body (a template that may hold one) only as changed, its address by the host.
 */
export const LOGGED_SETTINGS = {
  secrets: [...PUBLISH_SETTINGS.filter((s) => s.secret).map((s) => s.key), 'PLAN_WEBHOOK_BODY'],
  urls: ['PLAN_WEBHOOK_URL', 'LISTO_URL'],
};

export type PublishSettingKey = (typeof PUBLISH_SETTINGS)[number]['key'];
export type PublishSettings = Record<PublishSettingKey, string>;

/** A setting as the GUI sees it. */
export interface SettingView {
  key: PublishSettingKey;
  /** The value, "" for a key (secret). */
  value: string;
  secret: boolean;
  /** Whether it has a value (for keys: whether one is saved or in the environment). */
  set: boolean;
  /** Set by its environment variable: the GUI cannot change it. */
  locked: boolean;
}

const storeKey = (key: string) => `publish_setting_${key}`;
const envValue = (key: string, env: NodeJS.ProcessEnv) => (env[key] ?? '').trim();

/** The settings in effect. */
export const readSettings = async (prisma: PrismaClient, env: NodeJS.ProcessEnv = process.env): Promise<PublishSettings> => {
  const rows = await prisma.setting.findMany({ where: { key: { startsWith: storeKey('') } } });
  const saved = new Map(rows.map((r) => [r.key, r.value]));
  const out = {} as PublishSettings;
  for (const s of PUBLISH_SETTINGS) out[s.key] = envValue(s.key, env) || saved.get(storeKey(s.key)) || s.default;
  return out;
};

/** The settings for the GUI. */
export const settingsView = async (prisma: PrismaClient, env: NodeJS.ProcessEnv = process.env): Promise<SettingView[]> => {
  const values = await readSettings(prisma, env);
  return PUBLISH_SETTINGS.map((s) => ({
    key: s.key,
    value: s.secret ? '' : values[s.key],
    secret: s.secret,
    set: values[s.key] !== '',
    locked: envValue(s.key, env) !== '',
  }));
};

export class SettingsError extends Error {}

/** What happens to an episode, or to a WEB-DL film, that is ready: uploaded, released on this machine, or it waits. */
export const SERIES_AFTER = ['upload', 'local', 'pause'] as const;
export type SeriesAfter = (typeof SERIES_AFTER)[number];

/** How the episodes of a season go: one by one, or all together in a pack (issue #244). */
export const SERIES_METHOD = ['single', 'pack'] as const;
export type SeriesMethod = (typeof SERIES_METHOD)[number];

/** The minutes after midnight of a time of day ("04:00"), or null if it is not one. */
export const minutesOf = (at: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

const validUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
};

/** Checks a value and writes it the usual way; throws SettingsError with the reason. */
const normalize = (key: PublishSettingKey, raw: string): string => {
  try {
    return normalizeValue(key, raw);
  } catch (err) {
    if ([WebhookTemplateError, LadderError, NameTemplateError, WebNameError].some((known) => err instanceof known)) throw new SettingsError(`${key}: ${(err as Error).message}`);
    throw err;
  }
};

const normalizeValue = (key: PublishSettingKey, raw: string): string => {
  const v = raw.trim();
  if (v === '') return '';
  switch (key) {
    case 'UNIT3D_URL':
    case 'PROWLARR_URL':
    case 'LISTO_URL':
      if (!validUrl(v)) throw new SettingsError(`${key}: not an http(s) address`);
      return v.replace(/\/+$/, '');
    case 'PROWLARR_RECHECK':
      if (!/^\d+\s*[dh]$/i.test(v) || Number.parseInt(v, 10) <= 0) throw new SettingsError(`${key}: not a duration (e.g. 7d or 36h)`);
      return v.replace(/\s+/g, '').toLowerCase();
    case 'PUBLISH_CHECK_AT':
      if (minutesOf(v) === null) throw new SettingsError(`${key}: not a time of day (e.g. 04:00)`);
      return v.padStart(5, '0');
    case 'QUALITY_LADDER_MOVIES':
    case 'QUALITY_LADDER_SERIES':
      return ladderText(parseLadder(v));
    case 'PLAN_WEBHOOK_URL':
      if (!validUrl(v)) throw new SettingsError(`${key}: not an http(s) address`);
      checkPlaceholders(v);
      return v;
    case 'PLAN_WEBHOOK_METHOD': {
      const m = v.toUpperCase();
      if (!(WEBHOOK_METHODS as readonly string[]).includes(m)) throw new SettingsError(`${key}: one of ${WEBHOOK_METHODS.join(', ')}`);
      return m;
    }
    case 'PLAN_WEBHOOK_HEADERS':
      checkHeaders(v);
      return v;
    case 'PLAN_WEBHOOK_BODY':
      checkBody(v);
      return v;
    case 'SERIES_FILE_NAME':
      checkEpisodeTemplate(v);
      return v;
    case 'SERIES_SERVICES':
      return servicesText(parseServices(v));
    case 'SERIES_RELEASE_NAME':
      checkWebName(v);
      return v;
    case 'FILM_WEB_FILE_NAME':
      checkFilmTemplate(v);
      return v;
    case 'FILM_WEB_RELEASE_NAME':
      checkWebName(v, 'film');
      return v;
    case 'SERIES_AFTER':
    case 'FILM_WEB_AFTER':
      if (!(SERIES_AFTER as readonly string[]).includes(v)) throw new SettingsError(`${key}: one of ${SERIES_AFTER.join(', ')}`);
      return v;
    case 'SERIES_METHOD':
      if (!(SERIES_METHOD as readonly string[]).includes(v)) throw new SettingsError(`${key}: one of ${SERIES_METHOD.join(', ')}`);
      return v;
    default:
      return v;
  }
};

/**
 * Saves the values the GUI sent: a key left out stays as it is, "" removes the saved value. A
 * setting locked by its environment variable is refused.
 */
export const saveSettings = async (prisma: PrismaClient, changes: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env) => {
  const ops = [];
  for (const [key, raw] of Object.entries(changes)) {
    const s = PUBLISH_SETTINGS.find((x) => x.key === key);
    if (!s) throw new SettingsError(`unknown setting: ${key}`);
    if (typeof raw !== 'string') throw new SettingsError(`${key}: not a text`);
    if (envValue(key, env) !== '') throw new SettingsError(`${key} is set in the environment: change it there`);
    const value = normalize(s.key, raw);
    ops.push(
      value === ''
        ? prisma.setting.deleteMany({ where: { key: storeKey(key) } })
        : prisma.setting.upsert({ where: { key: storeKey(key) }, create: { key: storeKey(key), value }, update: { value } })
    );
  }
  await prisma.$transaction(ops);
};
