import { NextFunction, Request, Response, Router } from 'express';
import {
  authenticate,
  changePassword,
  checkSetupCode,
  createFirstAdmin,
  ensureSetupCode,
  isConfigured,
  publicUser,
  recordLogin,
  regenerateApiKey,
  revokeSessions,
  SESSION_COOKIE,
  sessionUser,
  validateCredentials,
  validatePassword,
  verifyLogin,
  verifyPassword,
} from '../services/auth.js';
import * as loginLimiter from '../services/loginLimiter.js';
import { authOf, cookieOptions, renewSession, requireAuth, startSession } from '../middleware/security.js';
import logger from '../config/logger.js';
import oidcRoutes from './oidc.js';
import { getOidcSettings } from '../services/accessSettings.js';
import { unlinkOidc } from '../services/auth.js';

/**
 * Never behind requireAuth as a whole (nobody could ever log in): each endpoint
 * protects itself. Setup only works while there is no user and with the setup
 * code from the log; login checks the password hash.
 */
const router = Router();

// Sign-in and link with OIDC (issue #185)
router.use('/oidc', oidcRoutes);

type Handler = (req: Request, res: Response) => Promise<void>;
const handle = (handler: Handler) => (req: Request, res: Response, next: NextFunction) =>
  handler(req, res).catch(next);

const clientKey = (req: Request) => req.ip || 'unknown';

/** Sends 429 and returns true when the client made too many failed attempts. */
const limited = (req: Request, res: Response): boolean => {
  const wait = loginLimiter.retryAfter(clientKey(req));
  if (wait === null) return false;
  logger.warn({ ip: clientKey(req), path: req.originalUrl.split('?')[0], retryAfterSec: wait }, 'Too many sign-in attempts: refused');
  res.set('Retry-After', String(wait));
  res.status(429).json({ error: `Too many attempts: try again in ${Math.ceil(wait / 60)} min`, code: 'auth_too_many_attempts' });
  return true;
};

const fail = (req: Request, res: Response, status: number, error: string, code: string) => {
  loginLimiter.failed(clientKey(req));
  res.status(status).json({ error, code });
};

router.get(
  '/status',
  handle(async (req, res) => {
    const configured = await isConfigured();
    if (!configured) ensureSetupCode();
    const auth = configured ? await authenticate(req.headers) : null;
    if (auth) await renewSession(req, res, auth);
    const oidc = configured ? await getOidcSettings() : null;
    res.json({
      configured,
      username: auth?.user.username ?? null,
      user: auth ? sessionUser(auth) : null,
      // The "Sign in with <provider>" button, when OIDC is on and complete
      oidc: oidc ? { providerName: oidc.providerName } : null,
    });
  })
);

// Two setups at once: only one wins
let setupInProgress: Promise<void> = Promise.resolve();

router.post(
  '/setup',
  handle(async (req, res) => {
    if (limited(req, res)) return;
    const run = setupInProgress.then(async () => {
      if (await isConfigured()) {
        res.status(409).json({ error: 'The account already exists', code: 'auth_already_configured' });
        return;
      }
      ensureSetupCode(); // after `reset-auth` the running server has none yet
      if (!checkSetupCode(req.body?.setupCode)) {
        fail(req, res, 403, 'Wrong setup code: copy it from the backend log', 'auth_setup_code_invalid');
        return;
      }
      const invalid = validateCredentials(req.body?.username, req.body?.password);
      if (invalid) {
        res.status(400).json({ error: invalid, code: 'auth_invalid_input' });
        return;
      }
      const user = await createFirstAdmin(req.body.username.trim(), req.body.password);
      if (!user) {
        res.status(409).json({ error: 'The account already exists', code: 'auth_already_configured' });
        return;
      }
      loginLimiter.succeeded(clientKey(req));
      logger.info({ username: user.username }, 'Administrator created');
      await startSession(req, res, user);
      res.status(201).json({ username: user.username, user: publicUser(await recordLogin(user)) });
    });
    setupInProgress = run.catch(() => undefined);
    await run;
  })
);

router.post(
  '/login',
  handle(async (req, res) => {
    if (limited(req, res)) return;
    // Every user deleted with `reset-auth` while this login page was open
    if (!(await isConfigured())) {
      ensureSetupCode();
      res.status(401).json({ error: 'No account yet: create it first', code: 'auth_setup_required' });
      return;
    }
    const { username, password } = req.body ?? {};
    const user =
      typeof username === 'string' && typeof password === 'string' ? await verifyLogin(username.trim(), password) : null;
    if (!user) {
      logger.warn({ client: clientKey(req) }, 'Failed login');
      fail(req, res, 401, 'Wrong username or password', 'auth_invalid_credentials');
      return;
    }
    if (user.disabled) {
      logger.warn({ username: user.username }, 'Login of a disabled user refused');
      res.status(403).json({ error: 'This user is disabled: ask an administrator', code: 'auth_user_disabled' });
      return;
    }
    loginLimiter.succeeded(clientKey(req));
    await startSession(req, res, user);
    res.json({ username: user.username, user: publicUser(await recordLogin(user)) });
  })
);

router.post('/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, cookieOptions(req));
  res.status(204).end();
});

router.post(
  '/change-password',
  requireAuth,
  handle(async (req, res) => {
    if (limited(req, res)) return;
    const { user } = authOf(res);
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || !(await verifyPassword(currentPassword, user.passwordHash))) {
      fail(req, res, 400, 'The current password is wrong', 'auth_wrong_current_password');
      return;
    }
    const invalid = validatePassword(newPassword);
    if (invalid) {
      res.status(400).json({ error: invalid, code: 'auth_invalid_input' });
      return;
    }
    // Every other session ends; this one continues with a new token
    const updated = await changePassword(user.id, newPassword);
    loginLimiter.succeeded(clientKey(req));
    logger.info('Password changed, other sessions signed out');
    await startSession(req, res, updated);
    res.status(204).end();
  })
);

router.post(
  '/logout-everywhere',
  requireAuth,
  handle(async (req, res) => {
    await revokeSessions(authOf(res).user.id);
    logger.info('Signed out of every session');
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    res.status(204).end();
  })
);

// Unlinks the signed-in user's OIDC identity: they sign in with the password only
router.delete(
  '/oidc/link',
  requireAuth,
  handle(async (req, res) => {
    await unlinkOidc(authOf(res).user.id);
    logger.info('OIDC identity unlinked');
    res.status(204).end();
  })
);

// The user's own API key, for scripts and other services: sent as X-Api-Key it works like their login
router.get(
  '/api-key',
  requireAuth,
  handle(async (req, res) => {
    res.json({ apiKey: authOf(res).user.apiKey });
  })
);

router.post(
  '/api-key',
  requireAuth,
  handle(async (req, res) => {
    const apiKey = await regenerateApiKey(authOf(res).user.id);
    logger.info('API key regenerated');
    res.json({ apiKey });
  })
);

export default router;
