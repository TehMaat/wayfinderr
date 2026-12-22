import { IncomingHttpHeaders } from 'http';
import { CookieOptions, NextFunction, Request, Response } from 'express';
import {
  API_KEY_HEADER,
  Auth,
  authenticate,
  ensureSetupCode,
  isAdmin,
  isConfigured,
  issueSessionToken,
  passwordChangeRequired,
  SESSION_COOKIE,
  shouldRenew,
  SignInMethod,
} from '../services/auth.js';
import { getSessionPolicy } from '../services/accessSettings.js';
import { runAsUser } from '../config/requestContext.js';
import logger from '../config/logger.js';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** The path of a request without its query, for the log (a query may hold a secret). */
export const pathOf = (req: Request) => req.originalUrl.split('?')[0];

/**
 * True for a browser request sent by another site (CSRF, cross-site WebSocket).
 * The UI is always same-origin; scripts and curl send no Origin and pass.
 * Behind the frontend proxy the Host header is the backend's own, so the
 * page's host comes from X-Forwarded-Host (set by the Next.js proxy).
 */
export const isCrossSite = (headers: IncomingHttpHeaders): boolean => {
  const site = headers['sec-fetch-site'];
  if (typeof site === 'string') return site !== 'same-origin' && site !== 'none';
  const origin = headers.origin;
  if (!origin) return false;
  const forwardedHost = headers['x-forwarded-host'];
  const host = (typeof forwardedHost === 'string' ? forwardedHost.split(',')[0] : headers.host)?.trim();
  try {
    return !host || new URL(origin).host.toLowerCase() !== host.toLowerCase();
  } catch {
    return true; // "null" or malformed
  }
};

export const securityMiddleware = (req: Request, res: Response, next: NextFunction) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  if (UNSAFE_METHODS.has(req.method) && isCrossSite(req.headers)) {
    logger.warn({ ip: req.ip, method: req.method, path: pathOf(req) }, 'Cross-site request refused');
    res.status(403).json({ error: 'Cross-site request refused', code: 'cross_site_request' });
    return;
  }
  next();
};

/** The session cookie's options: Secure when the page is on HTTPS (X-Forwarded-Proto from the reverse proxy). */
export const cookieOptions = (req: Request): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: req.secure,
  path: '/',
});

/** Sets a new session cookie for the user. */
export const startSession = async (req: Request, res: Response, user: Auth['user'], method: SignInMethod = 'password') => {
  const { token, maxAgeMs } = await issueSessionToken(user, undefined, Date.now(), method);
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: maxAgeMs });
};

/** A sliding session used again: a new cookie, so it lasts a whole duration from now. */
export const renewSession = async (req: Request, res: Response, auth: Auth) => {
  const policy = await getSessionPolicy();
  if (!shouldRenew(auth, policy)) return;
  const { token, maxAgeMs } = await issueSessionToken(auth.user, policy, Date.now(), auth.method);
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: maxAgeMs });
};

/** The request's login, set by requireAuth. */
export const authOf = (res: Response): Auth => res.locals.auth as Auth;

/**
 * Applied to every /api route except /api/auth. A user who must pick a new password (set by
 * an admin) gets only /api/auth until they do; their API key works as usual.
 */
export const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!(await isConfigured())) {
      ensureSetupCode();
      res.status(401).json({ error: 'No account yet: create it first', code: 'auth_setup_required' });
      return;
    }
    const auth = await authenticate(req.headers);
    if (!auth) {
      // A wrong API key is worth a line (issue #233); a browser without a session is not
      if (req.headers[API_KEY_HEADER]) logger.warn({ ip: req.ip, method: req.method, path: pathOf(req) }, 'API key refused');
      res.status(401).json({ error: 'Login required', code: 'auth_required' });
      return;
    }
    if (passwordChangeRequired(auth) && !req.originalUrl.startsWith('/api/auth/')) {
      res.status(403).json({ error: 'Choose a new password first', code: 'auth_password_change_required' });
      return;
    }
    res.locals.auth = auth;
    await renewSession(req, res, auth);
    runAsUser(auth.user.username, next);
  } catch (error) {
    next(error);
  }
};

/** After requireAuth: only an ADMIN (the users and the access settings). */
export const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
  if (!isAdmin(authOf(res).user)) {
    res.status(403).json({ error: 'Only an administrator can do this', code: 'auth_admin_required' });
    return;
  }
  next();
};
