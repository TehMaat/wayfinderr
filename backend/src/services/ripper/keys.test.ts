// The keys of the rips from the Settings page (issue #198)
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { config } from '../../config/index.js';
import { db } from '../database.js';
import { KeyError, loadRipKeys, makemkvKey, ripKeys, setRipKeys } from './keys.js';

const TMDB = 'made-up-tmdb-key-0123456789';
const MAKEMKV = 'T-madeup0123456789madeup@_';

const stored = new Map<string, string>();
mock.method(db, 'getSettings', async (names: string[]) => Object.fromEntries(names.filter((n) => stored.has(n)).map((n) => [n, stored.get(n)!])));
mock.method(db, 'setSettings', async (values: Record<string, string>) => void Object.entries(values).forEach(([k, v]) => stored.set(k, v)));

beforeEach(async () => {
  stored.clear();
  config.RIP.TMDB_API_KEY = undefined;
  config.RIP.MAKEMKVCON_PATH = undefined;
  await loadRipKeys();
});

test('the TMDB key is used at once, found again at the next start, and removed when emptied', async () => {
  assert.deepEqual(await setRipKeys({ tmdb: ` ${TMDB} ` }), { tmdb: { isSet: true, fromEnv: false }, makemkv: null });
  assert.equal(config.RIP.TMDB_API_KEY, TMDB);
  config.RIP.TMDB_API_KEY = undefined;
  await loadRipKeys();
  assert.equal(config.RIP.TMDB_API_KEY, TMDB);
  assert.equal((await setRipKeys({ tmdb: '' })).tmdb.isSet, false);
  assert.equal(config.RIP.TMDB_API_KEY, undefined);
});

test('TMDB_API_KEY wins over the saved one, and is not changed here', async () => {
  await setRipKeys({ tmdb: TMDB });
  config.RIP.TMDB_API_KEY = 'from-the-environment';
  await loadRipKeys();
  assert.equal(config.RIP.TMDB_API_KEY, 'from-the-environment');
  assert.deepEqual((await ripKeys()).tmdb, { isSet: true, fromEnv: true });
  await assert.rejects(setRipKeys({ tmdb: TMDB }), KeyError);
});

test('the MakeMKV key: only with MakeMKV on this machine, and never given back', async () => {
  config.RIP.MAKEMKVCON_PATH = process.execPath;
  const keys = await setRipKeys({ makemkv: MAKEMKV });
  assert.deepEqual(keys.makemkv, { isSet: true, installed: true });
  assert.ok(!JSON.stringify(keys).includes(MAKEMKV));
  assert.equal(await makemkvKey(), MAKEMKV);
  config.RIP.MAKEMKVCON_PATH = '/nowhere/makemkvcon';
  assert.deepEqual((await ripKeys()).makemkv, { isSet: true, installed: false });
});

test('what is not a key is refused, and nothing is saved', async () => {
  for (const wrong of [{ tmdb: 'short' }, { tmdb: 7 }, { makemkv: 'BETA' }, { makemkv: 'T-with spaces in the middle of it' }, { tmdb: TMDB, makemkv: 'no' }]) {
    await assert.rejects(setRipKeys(wrong), KeyError);
  }
  assert.equal(stored.size, 0);
});
