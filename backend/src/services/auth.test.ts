import { mock, test } from 'node:test';
import { createServer, Server } from 'http';
import { createHash, generateKeyPairSync, sign as rsaSign } from 'crypto';
import { AddressInfo } from 'net';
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
  linkOidc,
  OidcLinkedElsewhereError,
  publicUser,
  regenerateApiKey,
  resetAccount,
  resetPassword,
  revokeSessions,
  SESSION_COOKIE,
  shouldRenew,
  unlinkOidc,
  UserExistsError,
  verifyLogin,
} from './auth.js';
import { beginOidc, finishOidc, testOidc } from './oidc.js';
import { getAccessSettings, getSessionPolicy, parseDuration, readAccessSettings, saveAccessSettings } from './accessSettings.js';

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
  const defaults = await getAccessSettings({});
  assert.deepEqual(defaults.sessionTtl, { value: '7d', source: 'default', env: 'SESSION_TTL' });
  assert.deepEqual(defaults.sessionSliding, { value: 'true', source: 'default', env: 'SESSION_SLIDING' });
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

// --- Sign-in with OIDC (issue #185), against a provider made up here ---


const b64 = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

/** A tiny OIDC provider: discovery, keys and a token endpoint for the codes handed out by `authorize`. */
const fakeProvider = async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { nonce: string; challenge: string; sub: string; name: string }>();
  const seen: { auth?: string }[] = [];
  let issuer = '';
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', issuer);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] });
    if (url.pathname === '/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ auth: req.headers.authorization });
        const form = new URLSearchParams(body);
        const grant = codes.get(form.get('code') ?? '');
        const verifier = form.get('code_verifier') ?? '';
        if (!grant || createHash('sha256').update(verifier).digest('base64url') !== grant.challenge) {
          return json(400, { error: 'invalid_grant' });
        }
        const now = Math.floor(Date.now() / 1000);
        const header = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
        const payload = b64({ iss: issuer, sub: grant.sub, aud: 'wayfinderr', iat: now, exp: now + 300, nonce: grant.nonce, preferred_username: grant.name });
        const signature = rsaSign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
        json(200, { access_token: 'at', token_type: 'Bearer', expires_in: 300, id_token: `${header}.${payload}.${signature}` });
      });
      return;
    }
    json(404, {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** What the provider does when the person signs in: a code for the callback. */
  const authorize = (authorizationUrl: string, sub = 'subject-1', name = 'nora') => {
    const params = new URL(authorizationUrl).searchParams;
    const code = `code-${codes.size + 1}`;
    codes.set(code, { nonce: params.get('nonce')!, challenge: params.get('code_challenge')!, sub, name });
    return new URL(`http://wayfinderr.example.org/api/auth/oidc/callback?code=${code}&state=${params.get('state')}`);
  };
  return { issuer, authorize, seen, close: () => new Promise((r) => server.close(r)) };
};

const oidcOn = async (issuer: string) =>
  saveAccessSettings(
    {
      oidcEnabled: true,
      oidcIssuer: issuer,
      oidcClientId: 'wayfinderr',
      oidcClientSecret: 'client-secret',
      publicUrl: 'https://wayfinderr.example.org/',
      oidcProviderName: 'Casa',
    },
    {}
  );

test('OIDC: the provider confirms who the person is; state, nonce and PKCE are checked', async () => {
  fakeDb();
  const provider = await fakeProvider();
  try {
    await oidcOn(provider.issuer);
    const { url, cookie } = await beginOidc('login');
    const params = new URL(url).searchParams;
    assert.equal(params.get('redirect_uri'), 'https://wayfinderr.example.org/api/auth/oidc/callback');
    assert.equal(params.get('scope'), 'openid profile');
    assert.equal(params.get('code_challenge_method'), 'S256');
    const result = await finishOidc(cookie, provider.authorize(url));
    assert.deepEqual(result, { mode: 'login', identity: { issuer: provider.issuer, subject: 'subject-1', name: 'nora' } });
    // The client secret goes with HTTP Basic
    assert.match(provider.seen[0].auth ?? '', /^Basic /);

    // Another browser's callback (no cookie), or a state changed: refused
    const second = await beginOidc('login');
    await assert.rejects(finishOidc(undefined, provider.authorize(second.url)), { code: 'auth_oidc_state' });
    const third = await beginOidc('login');
    const forged = provider.authorize(third.url);
    forged.searchParams.set('state', 'other');
    await assert.rejects(finishOidc(third.cookie, forged), { code: 'auth_oidc_failed' });
  } finally {
    await provider.close();
  }
});

test('OIDC: a link carries the user; off or incomplete settings refuse to start', async () => {
  fakeDb();
  const provider = await fakeProvider();
  try {
    await assert.rejects(beginOidc('login'), { code: 'auth_oidc_not_configured' });
    await oidcOn(provider.issuer);
    const { url, cookie } = await beginOidc('link', 'u7');
    const result = await finishOidc(cookie, provider.authorize(url, 'subject-9', 'tecla'));
    assert.equal(result.mode, 'link');
    assert.equal(result.uid, 'u7');
    assert.equal((await testOidc()).issuer, provider.issuer);
    await saveAccessSettings({ oidcEnabled: false }, {});
    await assert.rejects(beginOidc('login'), { code: 'auth_oidc_not_configured' });
    // The test works with OIDC off, to try the settings before turning it on
    assert.equal((await testOidc()).redirectUri, 'https://wayfinderr.example.org/api/auth/oidc/callback');
  } finally {
    await provider.close();
  }
});

test('OIDC: an identity is linked to one user only, and can be unlinked', async () => {
  const { users } = fakeDb();
  mock.method(db, 'getUserByOidc', async (issuer: string, subject: string) => {
    const user = users.find((u) => u.oidcIssuer === issuer && u.oidcSubject === subject);
    return user ? { ...user } : null;
  });
  const alice = (await createFirstAdmin('alice', 'password-1'))!;
  const bob = await createUser('bob', 'password-2');
  const identity = { issuer: 'https://id.example.org', subject: 's1', name: 'alice.id' };
  const linked = await linkOidc(alice.id, identity);
  assert.deepEqual(publicUser(linked).oidc?.name, 'alice.id');
  await assert.rejects(linkOidc(bob.id, identity), OidcLinkedElsewhereError);
  // Linking again the same identity to the same user is fine
  await linkOidc(alice.id, identity);
  assert.equal(publicUser(await unlinkOidc(alice.id)).oidc, null);
});

test('OIDC settings: the client secret never goes back to the GUI; empty keeps it, null deletes it', async () => {
  fakeDb();
  await oidcOn('https://id.example.org/application/o/wayfinderr/');
  let settings = await getAccessSettings({});
  assert.deepEqual(settings.oidcClientSecret, { value: '', source: 'gui', env: 'OIDC_CLIENT_SECRET', isSet: true });
  // The issuer is kept exactly, trailing slash included; the public address without it
  assert.equal(settings.oidcIssuer.value, 'https://id.example.org/application/o/wayfinderr/');
  assert.equal(settings.publicUrl.value, 'https://wayfinderr.example.org');
  await saveAccessSettings({ oidcClientSecret: '' }, {});
  assert.equal((await readAccessSettings({})).oidcClientSecret.value, 'client-secret');
  await saveAccessSettings({ oidcClientSecret: null }, {});
  settings = await getAccessSettings({});
  assert.equal(settings.oidcClientSecret.isSet, false);
  await assert.rejects(saveAccessSettings({ oidcScopes: 'profile email' }, {}), { code: 'access_invalid_value' });
  await assert.rejects(saveAccessSettings({ oidcIssuer: 'ftp://id.example.org' }, {}), { code: 'access_invalid_value' });
  // Compose wins
  assert.equal((await getAccessSettings({ OIDC_CLIENT_SECRET: 'from-compose' })).oidcClientSecret.source, 'env');
});
