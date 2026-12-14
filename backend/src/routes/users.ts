import { NextFunction, Request, Response, Router } from 'express';
import { User } from '@prisma/client';
import { db } from '../services/database.js';
import {
  createUser,
  publicUser,
  regenerateApiKey,
  resetPassword,
  revokeSessions,
  unlinkOidc,
  ROLES,
  Role,
  UserExistsError,
  validatePassword,
  validateUsername,
} from '../services/auth.js';
import { authOf, requireAdmin } from '../middleware/security.js';
import logger from '../config/logger.js';

/**
 * The users (issue #183), for an ADMIN only. The last active admin can never be deleted,
 * disabled or made a plain user, and an admin cannot delete or disable themselves.
 */
const router = Router();
router.use(requireAdmin);

type Handler = (req: Request, res: Response) => Promise<void>;
const handle = (handler: Handler) => (req: Request, res: Response, next: NextFunction) =>
  handler(req, res).catch(next);

const LAST_ADMIN = { error: 'At least one active administrator must remain', code: 'user_last_admin' };

/** The user of :id, or a 404 sent and null. */
const target = async (req: Request, res: Response): Promise<User | null> => {
  const user = await db.getUserById(req.params.id);
  if (!user) res.status(404).json({ error: 'User not found', code: 'user_not_found' });
  return user;
};

const isSelf = (res: Response, user: User) => authOf(res).user.id === user.id;

router.get(
  '/',
  handle(async (req, res) => {
    res.json((await db.getUsers()).map(publicUser));
  })
);

router.post(
  '/',
  handle(async (req, res) => {
    const { username, password, role } = req.body ?? {};
    const invalid = validateUsername(username) ?? validatePassword(password);
    if (invalid || (role !== undefined && !ROLES.includes(role))) {
      res.status(400).json({ error: invalid ?? 'Invalid role', code: 'user_invalid_input' });
      return;
    }
    try {
      const user = await createUser(username.trim(), password, { role: (role as Role) ?? 'USER', mustChangePassword: true });
      logger.info({ username: user.username, role: user.role }, 'User created');
      res.status(201).json(publicUser(user));
    } catch (error) {
      if (error instanceof UserExistsError) {
        res.status(409).json({ error: error.message, code: 'user_exists' });
        return;
      }
      throw error;
    }
  })
);

// Role and enabled state
router.patch(
  '/:id',
  handle(async (req, res) => {
    const user = await target(req, res);
    if (!user) return;
    const { role, disabled } = req.body ?? {};
    if ((role !== undefined && !ROLES.includes(role)) || (disabled !== undefined && typeof disabled !== 'boolean')) {
      res.status(400).json({ error: 'Invalid role or state', code: 'user_invalid_input' });
      return;
    }
    if (disabled === true && isSelf(res, user)) {
      res.status(409).json({ error: 'You cannot disable yourself', code: 'user_self' });
      return;
    }
    const updated = await db.updateUserKeepingAdmin(user.id, {
      ...(role !== undefined ? { role } : {}),
      ...(disabled !== undefined ? { disabled } : {}),
    });
    if (!updated) {
      res.status(409).json(LAST_ADMIN);
      return;
    }
    // Disabling ends every session at once (a disabled user is refused anyway)
    if (disabled === true) await revokeSessions(user.id);
    logger.info({ username: user.username, role: updated.role, disabled: updated.disabled }, 'User changed');
    res.json(publicUser(updated));
  })
);

router.delete(
  '/:id',
  handle(async (req, res) => {
    const user = await target(req, res);
    if (!user) return;
    if (isSelf(res, user)) {
      res.status(409).json({ error: 'You cannot delete yourself', code: 'user_self' });
      return;
    }
    if (!(await db.deleteUserKeepingAdmin(user.id))) {
      res.status(409).json(LAST_ADMIN);
      return;
    }
    await revokeSessions(user.id).catch(() => undefined); // gone: only its WebSockets to close
    logger.info({ username: user.username }, 'User deleted');
    res.status(204).end();
  })
);

// A new password, to be changed at the next login; every session of the user ends
router.post(
  '/:id/password',
  handle(async (req, res) => {
    const user = await target(req, res);
    if (!user) return;
    const invalid = validatePassword(req.body?.password);
    if (invalid) {
      res.status(400).json({ error: invalid, code: 'user_invalid_input' });
      return;
    }
    const updated = await resetPassword(user.id, req.body.password);
    logger.info({ username: user.username }, 'Password reset by an administrator');
    res.json(publicUser(updated));
  })
);

router.post(
  '/:id/sign-out',
  handle(async (req, res) => {
    const user = await target(req, res);
    if (!user) return;
    await revokeSessions(user.id);
    logger.info({ username: user.username }, 'User signed out everywhere by an administrator');
    res.status(204).end();
  })
);

// A new API key for the user, never shown to the admin: the old one stops working
router.post(
  '/:id/api-key',
  handle(async (req, res) => {
    const user = await target(req, res);
    if (!user) return;
    await regenerateApiKey(user.id);
    logger.info({ username: user.username }, 'API key regenerated by an administrator');
    res.status(204).end();
  })
);

// Unlinks the user's OIDC identity (issue #185): they sign in with the password only
router.delete(
  '/:id/oidc',
  handle(async (req, res) => {
    const user = await target(req, res);
    if (!user) return;
    const updated = await unlinkOidc(user.id);
    logger.info({ username: user.username }, 'OIDC identity unlinked by an administrator');
    res.json(publicUser(updated));
  })
);

export default router;
