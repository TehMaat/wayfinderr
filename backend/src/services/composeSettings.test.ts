import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeSettings } from './composeSettings.js';

const read = (env: NodeJS.ProcessEnv) => Object.fromEntries(composeSettings(env).map((s) => [s.key, s]));

test('nothing set: every variable is the default', () => {
  const all = composeSettings({});
  assert.ok(all.every((s) => s.source === 'default' && s.ignored === undefined));
  const s = read({});
  assert.equal(s.WATCH_DIR.value, '/makemkv-output');
  assert.equal(s.MAX_CONCURRENT_UPLOADS.value, '2');
  assert.equal(s.RIP_ENABLED.value, 'false');
  assert.equal(s.LOCAL_RELEASE_DIR.value, '');
});

test('a value of the compose is told from the default, even one the compose repeats', () => {
  const s = read({ MAX_CONCURRENT_UPLOADS: '4', RIP_ENABLED: 'true', LOG_LEVEL: 'info', WATCH_DIR: '/watch' });
  assert.deepEqual([s.MAX_CONCURRENT_UPLOADS.value, s.MAX_CONCURRENT_UPLOADS.source], ['4', 'compose']);
  assert.equal(s.RIP_ENABLED.source, 'compose');
  assert.equal(s.LOG_LEVEL.source, 'default');
  // It follows WATCH_DIR, but nobody set it
  assert.deepEqual([s.RIP_WORK_DIR.value, s.RIP_WORK_DIR.source], ['/watch/.wayfinderr', 'default']);
});

test('a value not understood is said, with the one in use', () => {
  const s = read({ RIP_ENABLED: 'True', MERGE_ENABLED: 'no', LOG_RETENTION_DAYS: 'a month', RIP_QUIET_MINUTES: '5m', RIP_MIN_LENGTH: 'x' });
  assert.deepEqual([s.RIP_ENABLED.value, s.RIP_ENABLED.ignored, s.RIP_ENABLED.source], ['false', 'True', 'default']);
  assert.equal(s.MERGE_ENABLED.ignored, undefined);
  assert.deepEqual([s.LOG_RETENTION_DAYS.value, s.LOG_RETENTION_DAYS.ignored], ['30', 'a month']);
  assert.equal(s.RIP_QUIET_MINUTES.ignored, '5m');
  assert.equal(s.RIP_MIN_LENGTH.value, '');
});

test('keys, codes and passwords in an address never come out', () => {
  const env = { TMDB_API_KEY: 'key-one', WAYFINDERR_SETUP_CODE: 'code-two', TMDB_API_URL: 'https://user:pass-three@tmdb.example.org/3?api_key=key-four' };
  const s = read(env);
  assert.equal(s.TMDB_API_KEY.isSet, true);
  assert.equal(s.WAYFINDERR_SETUP_CODE.isSet, true);
  assert.equal(s.TMDB_API_URL.value, 'https://tmdb.example.org/3');
  assert.doesNotMatch(JSON.stringify(composeSettings(env)), /key-one|code-two|pass-three|key-four/);
  assert.equal(read({}).TMDB_API_KEY.isSet, false);
});

test('with DATA_DIR the folders chosen in the Settings page are not listed as variables', () => {
  const s = read({ DATA_DIR: '/data', WATCH_DIR: '/makemkv-output' });
  assert.deepEqual([s.DATA_DIR.value, s.DATA_DIR.source], ['/data', 'compose']);
  assert.equal(s.WATCH_DIR, undefined);
  assert.equal(s.RIP_SOURCE_DIR, undefined);
  assert.equal(read({}).DATA_DIR.value, '');
});
