import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { User } from '@prisma/client';
import { db } from './database.js';
import {
  authenticate,
  authEvents,
  changePassword,
  createFirstAdmin,
  createUser,
  issueSessionToken,
  regenerateApiKey,
  resetAccount,
  resetPassword,
  revokeSessions,
  SESSION_COOKIE,
  shouldRenew,
  UserExistsError,
  verifyLogin,
} from './auth.js';
import { getAccessSettings, getSessionPolicy, parseDuration, saveAccessSettings } from './accessSettings.js';

// Local users, sessions and API keys (issue #183), on a database in memory

const DAY = 24 * 60 * 60 * 1000;

// Kept across the tests like the secret the auth module caches for the life of the process
const settings = new Map<string, string>();

const fakeDb = () => {
  const users: User[] = [];
  for (const key of [...settings.keys()]) if (key !== 'auth_session_secret') settings.delete(key);
  let next = 1;
  const apply = (user: User, data: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(data)) {
      const v = value as { increment?: number };
      (user as unknown as Record<string, unknown>)[key] =
        v && typeof v === 'object' && 'increment' in v ? (user as unknown as Record<string, number>)[key] + (v.increment ?? 0) : value;
    }
    return { ...user };
  };
  const create = (data: Record<string, unknown>): User => {
    const user = {
      id: `u${next++}`,
      role: 'USER',
      tokenVersion: 1,
      disabled: false,
      mustChangePassword: false,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...data,
    } as User;
    users.push(user);
    return { ...user };
  };
  mock.method(db, 'getUsers', async () => users.map((u) => ({ ...u })));
  mock.method(db, 'countUsers', async () => users.length);
  mock.method(db, 'getUserById', async (id: string) => (users.find((u) => u.id === id) ? { ...users.find((u) => u.id === id)! } : null));
  mock.method(db, 'getUserByApiKey', async (key: string) => (users.find((u) => u.apiKey === key) ? { ...users.find((u) => u.apiKey === key)! } : null));
  mock.method(db, 'getUserByName', async (name: string) => {
    const user = users.find((u) => u.username.toLowerCase() === name.toLowerCase());
    return user ? { ...user } : null;
  });
  mock.method(db, 'createUser', async (data: Record<string, unknown>) => create(data));
  mock.method(db, 'createFirstUser', async (data: Record<string, unknown>) => (users.length ? null : create(data)));
  mock.method(db, 'updateUser', async (id: string, data: Record<string, unknown>) => apply(users.find((u) => u.id === id)!, data));
  mock.method(db, 'deleteAllUsers', async () => {
    users.length = 0;
  });
  mock.method(db, 'getSettings', async (keys: string[]) =>
    Object.fromEntries(keys.filter((k) => settings.has(k)).map((k) => [k, settings.get(k)!]))
  );
  mock.method(db, 'setSettings', async (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) settings.set(k, v);
  });
  mock.method(db, 'deleteSettings', async (keys: string[]) => keys.forEach((k) => settings.delete(k)));
  mock.method(db, 'getOrCreateSetting', async (key: string, make: () => string) => {
    if (!settings.has(key)) settings.set(key, make());
    return settings.get(key)!;
  });
  return { users, settings };
};

const cookieOf = (token: string) => ({ cookie: `other=1; ${SESSION_COOKIE}=${token}` });

test.afterEach(() => mock.restoreAll());

test('the first user is an administrator; a second setup creates nothing', async () => {
  const { users } = fakeDb();
  const admin = await createFirstAdmin('alice', 'password-1');
  assert.equal(admin?.role, 'ADMIN');
  assert.equal(admin?.mustChangePassword, false);
  assert.equal(await createFirstAdmin('bob', 'password-2'), null);
  assert.equal(users.length, 1);
});

test('a user created by an admin must change the password and has an API key of their own', async () => {
  fakeDb();
  const admin = (await createFirstAdmin('alice', 'password-1'))!;
  const user = await createUser('bob', 'password-2');
  assert.equal(user.role, 'USER');
  assert.equal(user.mustChangePassword, true);
  assert.match(user.apiKey, /^[0-9a-f]{48}$/);
  assert.notEqual(user.apiKey, admin.apiKey);
  // Names are unique whatever the letter case
  await assert.rejects(createUser('BOB', 'password-3'), UserExistsError);
});

test('login: right password, any letter case of the name; wrong password refused', async () => {
  fakeDb();
  await createFirstAdmin('Alice', 'password-1');
  assert.equal((await verifyLogin('alice', 'password-1'))?.username, 'Alice');
  assert.equal(await verifyLogin('alice', 'wrong-password'), null);
  assert.equal(await verifyLogin('nobody', 'password-1'), null);
});

test('a session token works for its user until revoked, and only for them', async () => {
  fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const bob = await createUser('bob', 'password-2');
  const aliceToken = (await issueSessionToken(alice)).token;
  const bobToken = (await issueSessionToken(bob)).token;
  assert.equal((await authenticate(cookieOf(aliceToken)))?.user.username, 'alice');

  const revoked: unknown[] = [];
  const listener = (id?: string) => revoked.push(id);
  authEvents.on('revoked', listener);
  await revokeSessions(alice.id);
  authEvents.off('revoked', listener);
  assert.deepEqual(revoked, [alice.id]);
  assert.equal(await authenticate(cookieOf(aliceToken)), null);
  // Bob's session is untouched
  assert.equal((await authenticate(cookieOf(bobToken)))?.user.username, 'bob');
});

test('a tampered or unknown token is refused', async () => {
  fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const { token } = await issueSessionToken(alice);
  const [payload, signature] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ uid: alice.id, ver: 1, iat: Date.now(), exp: Date.now() + 100 * DAY })).toString('base64url');
  assert.equal(await authenticate(cookieOf(`${forged}.${signature}`)), null);
  assert.equal(await authenticate(cookieOf(`${payload}.x`)), null);
  assert.equal(await authenticate(cookieOf('nonsense')), null);
});

test('a disabled user is refused, with their session and their API key', async () => {
  const { users } = fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const { token } = await issueSessionToken(alice);
  users[0].disabled = true;
  assert.equal(await authenticate(cookieOf(token)), null);
  assert.equal(await authenticate({ 'x-api-key': alice.apiKey }), null);
});

test('the API key logs in as its user; a wrong key is refused even with a valid cookie', async () => {
  fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const bob = await createUser('bob', 'password-2');
  const { token } = await issueSessionToken(alice);
  const auth = await authenticate({ 'x-api-key': bob.apiKey });
  assert.equal(auth?.user.username, 'bob');
  assert.equal(auth?.via, 'apiKey');
  assert.equal(await authenticate({ 'x-api-key': 'wrong', ...cookieOf(token) }), null);
  // Regenerated: the old key stops
  const fresh = await regenerateApiKey(bob.id);
  assert.equal(await authenticate({ 'x-api-key': bob.apiKey }), null);
  assert.equal((await authenticate({ 'x-api-key': fresh }))?.user.username, 'bob');
});

test('changing the password ends the other sessions; a reset by an admin asks for a new one', async () => {
  fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const { token } = await issueSessionToken(alice);
  const changed = await changePassword(alice.id, 'password-new');
  assert.equal(await authenticate(cookieOf(token)), null);
  assert.equal(changed.mustChangePassword, false);
  assert.ok(await verifyLogin('alice', 'password-new'));
  const reset = await resetPassword(alice.id, 'password-tmp');
  assert.equal(reset.mustChangePassword, true);
  assert.ok(await verifyLogin('alice', 'password-tmp'));
});

test('the session lasts the duration set; a shorter duration applies to the sessions already open', async () => {
  fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const now = Date.now();
  const { token, maxAgeMs } = await issueSessionToken(alice, undefined, now);
  assert.equal(maxAgeMs, 7 * DAY); // the default
  assert.ok(await authenticate(cookieOf(token), now + 6 * DAY));
  assert.equal(await authenticate(cookieOf(token), now + 8 * DAY), null);
  await saveAccessSettings({ sessionTtl: '1d' }, {});
  assert.equal(await authenticate(cookieOf(token), now + 2 * DAY), null);
});

test('a token of an earlier version (the user by name) still works', async () => {
  const { settings } = fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  // Signed with the same secret, as the earlier versions did
  await issueSessionToken(alice);
  const { createHmac } = await import('crypto');
  const payload = Buffer.from(JSON.stringify({ sub: 'alice', ver: '1', exp: Date.now() + 29 * DAY })).toString('base64url');
  const sig = createHmac('sha256', settings.get('auth_session_secret')!).update(payload).digest('base64url');
  assert.equal((await authenticate(cookieOf(`${payload}.${sig}`)))?.user.id, alice.id);
});

test('sliding sessions are renewed after a tenth of their duration; fixed ones never', async () => {
  fakeDb();
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const now = Date.now();
  const auth = { user: alice, via: 'session' as const, issuedAt: now };
  const sliding = { ttlMs: 10 * DAY, sliding: true };
  assert.equal(shouldRenew(auth, sliding, now + DAY / 2), false);
  assert.equal(shouldRenew(auth, sliding, now + 2 * DAY), true);
  assert.equal(shouldRenew(auth, { ...sliding, sliding: false }, now + 2 * DAY), false);
  assert.equal(shouldRenew({ user: alice, via: 'apiKey' }, sliding, now + 2 * DAY), false);
});

test('reset deletes every user and the access settings saved in the GUI', async () => {
  const { users, settings } = fakeDb();
  await createFirstAdmin('alice', 'password-1');
  await createUser('bob', 'password-2');
  await saveAccessSettings({ sessionTtl: '12h', sessionSliding: false }, {});
  await resetAccount();
  assert.equal(users.length, 0);
  assert.equal(settings.has('access_session_ttl'), false);
  assert.equal(settings.has('access_session_sliding'), false);
});

test('durations: a number and m, h or d, from 5 minutes to a year', () => {
  assert.equal(parseDuration('7d'), 7 * DAY);
  assert.equal(parseDuration(' 12H '), DAY / 2);
  assert.equal(parseDuration('30m'), 30 * 60 * 1000);
  assert.equal(parseDuration('1m'), null);
  assert.equal(parseDuration('366d'), null);
  assert.equal(parseDuration('7'), null);
  assert.equal(parseDuration('7 days'), null);
});

test('access settings: compose wins over the GUI, which wins over the default', async () => {
  fakeDb();
  assert.deepEqual(await getAccessSettings({}), {
    sessionTtl: { value: '7d', source: 'default', env: 'SESSION_TTL' },
    sessionSliding: { value: 'true', source: 'default', env: 'SESSION_SLIDING' },
  });
  await saveAccessSettings({ sessionTtl: '12h', sessionSliding: false }, {});
  const env = { SESSION_TTL: '30d' };
  const settings = await getAccessSettings(env);
  assert.deepEqual(settings.sessionTtl, { value: '30d', source: 'env', env: 'SESSION_TTL' });
  assert.deepEqual(settings.sessionSliding, { value: 'false', source: 'gui', env: 'SESSION_SLIDING' });
  assert.deepEqual(await getSessionPolicy(env), { ttlMs: 30 * DAY, sliding: false });
  // A field set in compose cannot be changed from the GUI
  await assert.rejects(saveAccessSettings({ sessionTtl: '1d' }, env), { code: 'access_set_in_compose' });
  // An invalid value in compose is ignored
  assert.equal((await getAccessSettings({ SESSION_TTL: 'forever' })).sessionTtl.source, 'gui');
});

test('access settings: a wrong value saves nothing; an empty one goes back to the default', async () => {
  fakeDb();
  await assert.rejects(saveAccessSettings({ sessionSliding: true, sessionTtl: '2w' }, {}), { code: 'access_invalid_value' });
  assert.equal((await getAccessSettings({})).sessionSliding.source, 'default');
  await saveAccessSettings({ sessionTtl: '2d' }, {});
  await saveAccessSettings({ sessionTtl: '' }, {});
  assert.equal((await getAccessSettings({})).sessionTtl.source, 'default');
});
