// What a save of the settings writes to the log (issue #235): only what changed, never a secret
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed, changesOf, hostOf, LOGGED_CLIENT, LOGGED_SERVER } from './changes.js';
import { LOGGED_SETTINGS, PUBLISH_SETTINGS } from '../../modules/publish/settings.js';

test('changes: only the fields that changed, with their new value', () => {
  const before = { name: 'Box', port: 22, enabled: true, note: null, at: new Date('2026-01-01T00:00:00Z') };
  const after = { name: 'Box 2', port: 22, enabled: false, note: '', at: new Date('2026-01-02T00:00:00Z') };
  assert.deepEqual(changesOf(before, after), { name: 'Box 2', enabled: false, at: '2026-01-02T00:00:00.000Z' });
  assert.deepEqual(changesOf(before, { ...before }), {});
  assert.equal(changed(changesOf(before, { ...before })), false);
  // null, undefined and "" are the same: empty
  assert.deepEqual(changesOf({ a: null }, { a: '' }), {});
  assert.deepEqual(changesOf({ a: 'x' }, { a: null }), { a: null });
});

test('changes: a new item shows its fields that are set', () => {
  assert.deepEqual(changesOf(null, { name: 'Box', category: null, port: 22 }), { name: 'Box', port: 22 });
});

test('changes: objects field by field, lists as added and removed', () => {
  const before = { choices: { audio: 'ask', subs: 'keep' }, patterns: ['*.sample.*', 'Extras'], holdAll: false };
  const after = { choices: { audio: 'ita', subs: 'keep' }, patterns: ['Extras', 'Trailer*'], holdAll: false };
  assert.deepEqual(changesOf(before, after), {
    'choices.audio': 'ita',
    patterns: { added: ['Trailer*'], removed: ['*.sample.*'] },
  });
});

test('changes: a secret shows set, changed or removed, never its value', () => {
  const opts = { secrets: ['password'] };
  assert.deepEqual(changesOf({ password: '' }, { password: 'hunter2-test' }, opts), { password: 'set' });
  assert.deepEqual(changesOf({ password: 'old-test' }, { password: 'new-test' }, opts), { password: 'changed' });
  assert.deepEqual(changesOf({ password: 'old-test' }, { password: null }, opts), { password: 'removed' });
  assert.deepEqual(changesOf({ password: 'same-test' }, { password: 'same-test' }, opts), {});
});

test('changes: an address by its host only', () => {
  const opts = { urls: ['url'] };
  assert.equal(hostOf('https://hooks.example.org:8443/in?token=s3cret'), 'hooks.example.org:8443');
  assert.equal(hostOf('not an address'), '?');
  assert.deepEqual(changesOf({ url: 'https://a.example.org/x?k=1' }, { url: 'https://a.example.org/x?k=2' }, opts), { url: 'a.example.org' });
  assert.deepEqual(changesOf({ url: 'https://a.example.org/' }, { url: '' }, opts), { url: 'removed' });
});

test('changes: the secrets of a client, a server and the publishing settings never reach the log', () => {
  const secret = 'SECRET-VALUE-test-0001';
  const client = {
    id: 'c1',
    name: 'Seedbox',
    url: `http://192.0.2.10:8080/?key=${secret}`,
    username: 'admin',
    password: '',
    apiKey: null,
    sshPassword: null,
    trackerCommand: 'unit3dup -u',
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };
  const savedClient = {
    ...client,
    url: `http://192.0.2.11:8080/?key=${secret}2`,
    password: secret,
    apiKey: secret,
    sshPassword: secret,
    trackerCommand: `unit3dup -k ${secret}`,
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  };
  const c = changesOf(client, savedClient, LOGGED_CLIENT);
  assert.deepEqual(c, { url: '192.0.2.11:8080', password: 'set', apiKey: 'set', sshPassword: 'set', trackerCommand: 'changed' });

  const server = { id: 's1', name: 'Store', sshHost: 'store.example.org', apiToken: secret, sshPassword: null, apiEndpoint: null, cachedFreeSpaceBytes: 10n };
  const s = changesOf(
    server,
    { ...server, sshHost: 'store2.example.org', apiToken: `${secret}2`, sshPassword: secret, apiEndpoint: `https://api.example.org/q?t=${secret}`, cachedFreeSpaceBytes: 20n },
    LOGGED_SERVER
  );
  assert.deepEqual(s, { sshHost: 'store2.example.org', apiToken: 'changed', sshPassword: 'set', apiEndpoint: 'api.example.org' });

  const empty = Object.fromEntries(PUBLISH_SETTINGS.map((p) => [p.key, p.default]));
  const filled = {
    ...empty,
    UNIT3D_URL: 'https://tracker.example.invalid',
    UNIT3D_API_KEY: secret,
    MDBLIST_API_KEY: secret,
    PROWLARR_API_KEY: secret,
    PLAN_WEBHOOK_URL: `https://hooks.example.org/in?token=${secret}`,
    PLAN_WEBHOOK_HEADERS: `Authorization: Bearer ${secret}`,
    PLAN_WEBHOOK_BODY: `{"key":"${secret}"}`,
  };
  const p = changesOf(empty, filled, LOGGED_SETTINGS);
  assert.deepEqual(p, {
    UNIT3D_URL: 'https://tracker.example.invalid',
    UNIT3D_API_KEY: 'set',
    MDBLIST_API_KEY: 'set',
    PROWLARR_API_KEY: 'set',
    PLAN_WEBHOOK_URL: 'hooks.example.org',
    PLAN_WEBHOOK_HEADERS: 'set',
    PLAN_WEBHOOK_BODY: 'set',
  });

  for (const out of [c, s, p]) assert.ok(!JSON.stringify(out).includes(secret), JSON.stringify(out));
});
