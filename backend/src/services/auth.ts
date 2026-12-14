import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { EventEmitter } from 'events';
import { IncomingHttpHeaders } from 'http';
import { User } from '@prisma/client';
import { db } from './database.js';
import { ACCESS_SETTING_KEYS, getSessionPolicy, SessionPolicy } from './accessSettings.js';
import logger from '../config/logger.js';

/**
 * Local users (issue #183), in the User table. Login is mandatory: until the first user
 * exists everything is closed except /api/auth/*, and creating it (an ADMIN) takes the
 * one-time setup code printed in the log. Everyone sees everything; an ADMIN also manages
 * the users and the access settings.
 *
 * Sessions are HMAC-signed tokens in an HttpOnly cookie. The token carries the user's id
 * and token version: changing the password, "sign out everywhere", disabling the user bump
 * it, so every token of that user issued before stops working at once. Each user also has
 * an API key of their own (X-Api-Key), for other services and scripts.
 */

const KEYS = {
  sessionSecret: 'auth_session_secret',
};

export const ROLES = ['ADMIN', 'USER'] as const;
export type Role = (typeof ROLES)[number];

// Header other services (bookrr, scripts) send the API key in
export const API_KEY_HEADER = 'x-api-key';

export const SESSION_COOKIE = 'wayfinderr_session';
export const MIN_PASSWORD_LENGTH = 8;
const MAX_FIELD_LENGTH = 256;

// Emitted with the user's id when their sessions are revoked, without one when every
// user's are (reset): their open WebSockets must be closed too
export const authEvents = new EventEmitter();

// --- Passwords (scrypt) ---

const SCRYPT = { N: 32768, r: 8, p: 1, keyLength: 64, maxmem: 64 * 1024 * 1024 };

const scryptAsync = (password: string, salt: Buffer, N: number, r: number, p: number, keyLength: number) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, { N, r, p, maxmem: SCRYPT.maxmem }, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keyLength);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('hex'), key.toString('hex')].join('$');
};

export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  try {
    const [algorithm, N, r, p, salt, hash] = stored.split('$');
    if (algorithm !== 'scrypt') return false;
    const expected = Buffer.from(hash, 'hex');
    const key = await scryptAsync(password, Buffer.from(salt, 'hex'), Number(N), Number(r), Number(p), expected.length);
    return timingSafeEqual(key, expected);
  } catch {
    return false;
  }
};

// Compares strings in constant time, whatever their lengths
export const safeEqual = (a: string, b: string): boolean =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

// Verified anyway when there is no account, so the response takes the same time
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword('wayfinderr-no-account'));

// --- Users ---

/** What the API shows of a user: never the password hash or the API key. */
export interface PublicUser {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  // The OIDC identity linked (issue #185): its name at the provider, when it was linked
  oidc: { name: string; linkedAt: Date | null } | null;
}

export const publicUser = (user: User): PublicUser => ({
  id: user.id,
  username: user.username,
  role: user.role === 'ADMIN' ? 'ADMIN' : 'USER',
  disabled: user.disabled,
  mustChangePassword: user.mustChangePassword,
  lastLoginAt: user.lastLoginAt,
  createdAt: user.createdAt,
  oidc: user.oidcSubject ? { name: user.oidcName ?? user.oidcSubject, linkedAt: user.oidcLinkedAt } : null,
});

/**
 * The user as the signed-in page sees them: signed in with OIDC they are never asked for the
 * password an admin set (they do not know it); it is asked at their next password sign-in.
 */
export const sessionUser = (auth: Auth): PublicUser => ({
  ...publicUser(auth.user),
  mustChangePassword: passwordChangeRequired(auth),
});

/** A session signed in with the password while the user must choose a new one. */
export const passwordChangeRequired = (auth: Auth): boolean =>
  auth.via === 'session' && auth.method !== 'oidc' && auth.user.mustChangePassword;

export const isAdmin = (user: Pick<User, 'role'>): boolean => user.role === 'ADMIN';

/** True once the first user exists. */
export const isConfigured = async (): Promise<boolean> => (await db.countUsers()) > 0;

export const validateUsername = (username: unknown): string | null => {
  if (typeof username !== 'string' || !username.trim()) return 'Username is required';
  if (username.trim().length > MAX_FIELD_LENGTH) return 'Username is too long';
  return null;
};

export const validatePassword = (password: unknown): string | null => {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > MAX_FIELD_LENGTH) return 'Password is too long';
  return null;
};

export const validateCredentials = (username: unknown, password: unknown): string | null =>
  validateUsername(username) ?? validatePassword(password);

export class UserExistsError extends Error {
  constructor() {
    super('A user with this name already exists');
  }
}

const newApiKey = () => randomBytes(24).toString('hex');

/** A new user; `mustChangePassword` for one created by an admin. */
export const createUser = async (
  username: string,
  password: string,
  options: { role?: Role; mustChangePassword?: boolean } = {}
): Promise<User> => {
  if (await db.getUserByName(username)) throw new UserExistsError();
  return db.createUser({
    username,
    passwordHash: await hashPassword(password),
    role: options.role ?? 'USER',
    mustChangePassword: options.mustChangePassword ?? true,
    apiKey: newApiKey(),
  });
};

/** The first user, an ADMIN, created with the setup code; null when one exists already. */
export const createFirstAdmin = async (username: string, password: string): Promise<User | null> => {
  const user = await db.createFirstUser({
    username,
    passwordHash: await hashPassword(password),
    role: 'ADMIN',
    apiKey: newApiKey(),
  });
  if (user) setupCode = null;
  return user;
};

/** The user if the credentials are right (disabled or not: the caller decides), otherwise null. */
export const verifyLogin = async (username: string, password: string): Promise<User | null> => {
  const user = await db.getUserByName(username);
  // Always check a password, even for a wrong username: same timing either way
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()));
  return user && passwordOk ? user : null;
};

export const recordLogin = (user: User): Promise<User> => db.updateUser(user.id, { lastLoginAt: new Date() });

/** Every session of the user issued so far stops working; returns the updated user. */
export const revokeSessions = async (userId: string): Promise<User> => {
  const user = await db.updateUser(userId, { tokenVersion: { increment: 1 } });
  authEvents.emit('revoked', userId);
  return user;
};

/** Sets the user's new password and ends their other sessions. */
export const changePassword = async (userId: string, newPassword: string): Promise<User> => {
  const user = await db.updateUser(userId, {
    passwordHash: await hashPassword(newPassword),
    mustChangePassword: false,
    tokenVersion: { increment: 1 },
  });
  authEvents.emit('revoked', userId);
  return user;
};

/** An admin sets a new password: the user must change it at their next login. */
export const resetPassword = async (userId: string, newPassword: string): Promise<User> => {
  const user = await db.updateUser(userId, {
    passwordHash: await hashPassword(newPassword),
    mustChangePassword: true,
    tokenVersion: { increment: 1 },
  });
  authEvents.emit('revoked', userId);
  return user;
};

/** A password to give to a user (CLI reset): to be changed at the first login. */
export const randomPassword = (): string => randomBytes(12).toString('base64url');

/**
 * Deletes every user (with their API keys) and the access settings saved from the GUI
 * (CLI recovery): the setup screen opens again.
 */
export const resetAccount = async (): Promise<void> => {
  await db.deleteAllUsers();
  await db.deleteSettings(ACCESS_SETTING_KEYS);
  authEvents.emit('revoked');
};

// --- OIDC identities (issue #185) ---

export interface OidcIdentity {
  issuer: string;
  subject: string;
  name: string;
}

export class OidcLinkedElsewhereError extends Error {
  constructor() {
    super('This identity is already linked to another user');
  }
}

/** Links the identity to the user, replacing theirs; refused when another user has it. */
export const linkOidc = async (userId: string, identity: OidcIdentity): Promise<User> => {
  const owner = await db.getUserByOidc(identity.issuer, identity.subject);
  if (owner && owner.id !== userId) throw new OidcLinkedElsewhereError();
  return db.updateUser(userId, {
    oidcIssuer: identity.issuer,
    oidcSubject: identity.subject,
    oidcName: identity.name,
    oidcLinkedAt: new Date(),
  });
};

export const unlinkOidc = (userId: string): Promise<User> =>
  db.updateUser(userId, { oidcIssuer: null, oidcSubject: null, oidcName: null, oidcLinkedAt: null });

// --- API keys ---

/**
 * A user's API key: sent in the X-Api-Key header it works like a login of that user on
 * every /api route and on the WebSocket. Read from the database each time (never cached),
 * so a key regenerated, or a user disabled or deleted, stops at once.
 */
export const regenerateApiKey = async (userId: string): Promise<string> =>
  (await db.updateUser(userId, { apiKey: newApiKey() })).apiKey;

/** The X-Api-Key header, when sent (the first one if repeated). */
export const apiKeyOf = (headers: IncomingHttpHeaders): string | null => {
  const value = headers[API_KEY_HEADER];
  const key = (Array.isArray(value) ? value[0] : value)?.trim();
  return key ? key : null;
};

// --- Session tokens ---

// Created on first use and never changed: cached for the life of the process
let sessionSecret: Promise<string> | null = null;
const getSessionSecret = () => {
  if (!sessionSecret) {
    sessionSecret = db.getOrCreateSetting(KEYS.sessionSecret, () => randomBytes(32).toString('hex'));
    sessionSecret.catch(() => {
      sessionSecret = null; // retry on the next request
    });
  }
  return sessionSecret;
};

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('base64url');

export interface IssuedSession {
  token: string;
  maxAgeMs: number;
}

/** A session token for the user, valid for the session duration of the access settings. */
// How the session was opened: with the password, or with the OIDC provider (issue #185)
export type SignInMethod = 'password' | 'oidc';

export const issueSessionToken = async (
  user: Pick<User, 'id' | 'tokenVersion'>,
  policy?: SessionPolicy,
  now = Date.now(),
  method: SignInMethod = 'password'
): Promise<IssuedSession> => {
  const { ttlMs } = policy ?? (await getSessionPolicy());
  const payload = Buffer.from(
    JSON.stringify({ uid: user.id, ver: user.tokenVersion, iat: now, exp: now + ttlMs, ...(method === 'oidc' ? { amr: 'oidc' } : {}) })
  ).toString('base64url');
  return { token: `${payload}.${sign(payload, await getSessionSecret())}`, maxAgeMs: ttlMs };
};

/** A value signed with the session secret, readable by the browser but not changeable (OIDC sign-in in progress). */
export const sealValue = async (value: unknown): Promise<string> => {
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${payload}.${sign(payload, await getSessionSecret())}`;
};

/** The value of sealValue, or null when missing, changed or not JSON. */
export const openValue = async <T>(sealed: string | undefined): Promise<T | null> => {
  const [payload, signature] = (sealed ?? '').split('.');
  if (!payload || !signature || !safeEqual(signature, sign(payload, await getSessionSecret()))) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
};

export const readCookie = (cookieHeader: string | undefined, name: string): string | undefined => {
  for (const part of cookieHeader?.split(';') ?? []) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
};

/** Who sent a request, and how. */
export interface Auth {
  user: User;
  via: 'session' | 'apiKey';
  issuedAt?: number; // of the session token
  method?: SignInMethod; // of the session
}

/**
 * The session's user, or null. A token is valid until its expiry, and never longer than
 * the session duration set now (a shorter duration applies at once). Tokens of earlier
 * versions name the user (`sub`) instead of the id and have no issue time.
 */
const userOfToken = async (token: string, policy: SessionPolicy, now: number): Promise<Auth | null> => {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  if (!safeEqual(signature, sign(payload, await getSessionSecret()))) return null;
  let claims: { uid?: unknown; sub?: unknown; ver?: unknown; iat?: unknown; exp?: unknown; amr?: unknown };
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof claims.exp !== 'number' || claims.exp < now) return null;
  const issuedAt = typeof claims.iat === 'number' ? claims.iat : claims.exp - 30 * 24 * 60 * 60 * 1000;
  if (issuedAt + policy.ttlMs < now) return null;
  const user =
    typeof claims.uid === 'string'
      ? await db.getUserById(claims.uid)
      : typeof claims.sub === 'string'
        ? await db.getUserByName(claims.sub)
        : null;
  if (!user || user.disabled || String(claims.ver) !== String(user.tokenVersion)) return null;
  return { user, via: 'session', issuedAt, method: claims.amr === 'oidc' ? 'oidc' : 'password' };
};

/** The user of a valid session cookie or API key, otherwise null. */
export const authenticate = async (headers: IncomingHttpHeaders, now = Date.now()): Promise<Auth | null> => {
  // An API key, when sent, decides alone: a wrong one is refused even with a cookie
  const key = apiKeyOf(headers);
  if (key !== null) {
    const user = await db.getUserByApiKey(key);
    return user && !user.disabled && safeEqual(key, user.apiKey) ? { user, via: 'apiKey' } : null;
  }
  const token = readCookie(headers.cookie, SESSION_COOKIE);
  if (!token) return null;
  return userOfToken(token, await getSessionPolicy(), now);
};

/**
 * With sliding sessions, a session used after a tenth of its duration gets a new token: it
 * then ends only after a whole duration without use.
 */
export const shouldRenew = (auth: Auth, policy: SessionPolicy, now = Date.now()): boolean =>
  policy.sliding && auth.via === 'session' && auth.issuedAt !== undefined && now - auth.issuedAt > policy.ttlMs / 10;

// --- Setup code ---

let setupCode: string | null = null;

/**
 * The one-time code for creating the account, printed in the log once. Called
 * whenever someone finds there is no account (startup, status, any /api call),
 * so a code exists again after `reset-auth`.
 */
export const ensureSetupCode = (): string => {
  if (!setupCode) {
    setupCode = process.env.WAYFINDERR_SETUP_CODE || randomBytes(9).toString('base64url');
    logger.warn({ setupCode }, `No account yet: open Wayfinderr and create it with the setup code ${setupCode}`);
  }
  return setupCode;
};

export const checkSetupCode = (code: unknown): boolean =>
  typeof code === 'string' && setupCode !== null && safeEqual(code.trim(), setupCode);
