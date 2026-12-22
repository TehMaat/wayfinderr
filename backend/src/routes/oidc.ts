import { NextFunction, Request, Response, Router } from 'express';
import { db } from '../services/database.js';
import { authenticate, linkOidc, OidcLinkedElsewhereError, readCookie, recordLogin } from '../services/auth.js';
import { beginOidc, finishOidc, FLOW_TTL_MS, OIDC_COOKIE, OidcError, OidcMode } from '../services/oidc.js';
import { cookieOptions, startSession } from '../middleware/security.js';
import { runAsUser } from '../config/requestContext.js';
import logger from '../config/logger.js';

/**
 * Sign-in and link with OIDC (issue #185), under /api/auth/oidc: pages the browser opens
 * (links, the provider's redirect), so every answer is a redirect. The outcome reaches the
 * page in ?oidc=<code>: "signed-in", "linked", or the code of the error.
 */
const router = Router();

type Handler = (req: Request, res: Response) => Promise<void>;
const handle = (handler: Handler) => (req: Request, res: Response, next: NextFunction) =>
  handler(req, res).catch(next);

const backTo = (res: Response, outcome: string) => res.redirect(302, `/?oidc=${encodeURIComponent(outcome)}`);

const begin = async (req: Request, res: Response, mode: OidcMode, uid?: string) => {
  try {
    const { url, cookie } = await beginOidc(mode, uid);
    res.cookie(OIDC_COOKIE, cookie, { ...cookieOptions(req), maxAge: FLOW_TTL_MS, path: '/api/auth/oidc' });
    res.redirect(302, url);
  } catch (error) {
    if (!(error instanceof OidcError)) throw error;
    backTo(res, error.code);
  }
};

// "Sign in with <provider>"
router.get(
  '/start',
  handle(async (req, res) => {
    await begin(req, res, 'login');
  })
);

// "Link to <provider>": a signed-in user (with a session, not an API key), from a page of this site
router.get(
  '/link',
  handle(async (req, res) => {
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      backTo(res, 'cross_site_request');
      return;
    }
    const auth = await authenticate(req.headers);
    if (!auth || auth.via !== 'session') {
      backTo(res, 'auth_required');
      return;
    }
    await begin(req, res, 'link', auth.user.id);
  })
);

// The provider sends the browser back here
router.get(
  '/callback',
  handle(async (req, res) => {
    const cookie = readCookie(req.headers.cookie, OIDC_COOKIE);
    res.clearCookie(OIDC_COOKIE, { ...cookieOptions(req), path: '/api/auth/oidc' });
    let result: Awaited<ReturnType<typeof finishOidc>>;
    try {
      result = await finishOidc(cookie, new URL(req.originalUrl, 'http://localhost'));
    } catch (error) {
      if (!(error instanceof OidcError)) throw error;
      // e.g. a sign-in that took too long, or started in another browser (issue #233)
      logger.info({ ip: req.ip, code: error.code }, 'OIDC sign-in not completed');
      backTo(res, error.code);
      return;
    }
    const { identity } = result;

    if (result.mode === 'link') {
      // Still the same user signed in here as when the link started
      const auth = await authenticate(req.headers);
      if (!auth || auth.via !== 'session' || auth.user.id !== result.uid) {
        backTo(res, 'auth_required');
        return;
      }
      try {
        await runAsUser(auth.user.username, async () => {
          await linkOidc(auth.user.id, identity);
          logger.info({ oidcName: identity.name, issuer: identity.issuer }, 'OIDC identity linked');
        });
      } catch (error) {
        if (!(error instanceof OidcLinkedElsewhereError)) throw error;
        logger.warn({ username: auth.user.username, oidcName: identity.name }, 'OIDC identity already linked to another user');
        backTo(res, 'auth_oidc_already_linked');
        return;
      }
      backTo(res, 'linked');
      return;
    }

    const user = await db.getUserByOidc(identity.issuer, identity.subject);
    if (!user) {
      logger.warn({ oidcName: identity.name, issuer: identity.issuer }, 'OIDC sign-in of an identity linked to no user');
      backTo(res, 'auth_oidc_not_linked');
      return;
    }
    if (user.disabled) {
      logger.warn({ username: user.username }, 'OIDC sign-in of a disabled user refused');
      backTo(res, 'auth_user_disabled');
      return;
    }
    await startSession(req, res, user, 'oidc');
    await recordLogin(user);
    runAsUser(user.username, () => logger.info({ oidcName: identity.name }, 'Signed in with OIDC'));
    backTo(res, 'signed-in');
  })
);

export default router;
