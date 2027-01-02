/**
 * The keys of the rips given in the Settings page (issue #198), for who has no compose file to write
 * them in: TMDB's, unless TMDB_API_KEY is set, and MakeMKV's, when MakeMKV runs on this machine.
 */
import { config } from '../../config/index.js';
import { db } from '../database.js';
import { findMakemkvcon } from './localRunner.js';

const TMDB = 'tmdb_api_key';
const MAKEMKV = 'makemkv_key';

export class KeyError extends Error {}

export interface RipKeys {
  /** fromEnv: set with TMDB_API_KEY, and then not changed here. */
  tmdb: { isSet: boolean; fromEnv: boolean };
  /** null when MakeMKV runs in its container, with a page of its own. */
  makemkv: { isSet: boolean; installed: boolean } | null;
}

let tmdbFromEnv = Boolean(config.RIP.TMDB_API_KEY);

const saved = async (key: string): Promise<string | null> => (await db.getSettings([key]))[key] || null;

export const makemkvKey = () => saved(MAKEMKV);

/** At the start: the saved TMDB key, when the environment has none. */
export const loadRipKeys = async (): Promise<void> => {
  tmdbFromEnv = Boolean(config.RIP.TMDB_API_KEY);
  if (!tmdbFromEnv) config.RIP.TMDB_API_KEY = (await saved(TMDB)) ?? undefined;
};

export const ripKeys = async (): Promise<RipKeys> => ({
  tmdb: { isSet: Boolean(config.RIP.TMDB_API_KEY), fromEnv: tmdbFromEnv },
  makemkv: config.RIP.MAKEMKVCON_PATH ? { isSet: Boolean(await makemkvKey()), installed: findMakemkvcon() !== null } : null,
});

/** Saves the ones given; an empty one is removed. */
export const setRipKeys = async (values: { tmdb?: unknown; makemkv?: unknown }): Promise<RipKeys> => {
  const save: Record<string, string> = {};
  if (values.tmdb !== undefined) {
    const key = typeof values.tmdb === 'string' ? values.tmdb.trim() : null;
    if (tmdbFromEnv) throw new KeyError('The TMDB key is set with TMDB_API_KEY');
    if (key === null || !/^([\w.-]{20,})?$/.test(key)) throw new KeyError('This is not a TMDB key');
    save[TMDB] = key;
  }
  if (values.makemkv !== undefined) {
    const key = typeof values.makemkv === 'string' ? values.makemkv.trim() : null;
    if (key === null || !/^([A-Z]-[\w@]{20,})?$/.test(key)) throw new KeyError('This is not a MakeMKV key: it starts with T- or M-');
    save[MAKEMKV] = key;
  }
  await db.setSettings(save);
  if (TMDB in save) config.RIP.TMDB_API_KEY = save[TMDB] || undefined;
  return ripKeys();
};
