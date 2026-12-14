import { NextFunction, Request, Response, Router } from 'express';
import { AccessSettingError, getAccessSettings, saveAccessSettings } from '../services/accessSettings.js';
import { requireAdmin } from '../middleware/security.js';
import logger from '../config/logger.js';

/**
 * The access settings (issue #183), for an ADMIN only: each with its value and where it
 * comes from (env: compose, read only here; gui: saved here; default).
 */
const router = Router();
router.use(requireAdmin);

type Handler = (req: Request, res: Response) => Promise<void>;
const handle = (handler: Handler) => (req: Request, res: Response, next: NextFunction) =>
  handler(req, res).catch(next);

router.get(
  '/',
  handle(async (req, res) => {
    res.json(await getAccessSettings());
  })
);

router.put(
  '/',
  handle(async (req, res) => {
    try {
      await saveAccessSettings(req.body ?? {});
    } catch (error) {
      if (error instanceof AccessSettingError) {
        res.status(error.code === 'access_set_in_compose' ? 409 : 400).json({ error: error.message, code: error.code, field: error.field });
        return;
      }
      throw error;
    }
    const settings = await getAccessSettings();
    logger.info({ sessionTtl: settings.sessionTtl.value, sessionSliding: settings.sessionSliding.value }, 'Access settings changed');
    res.json(settings);
  })
);

export default router;
