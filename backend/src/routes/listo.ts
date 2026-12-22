/**
 * The list on ListO of the signed-in user (issue #234), mounted on /api/publish/listo behind the
 * switch of the publishing module. The token never goes back to the browser.
 */
import { Router, Request, Response } from 'express';
import logger from '../config/logger.js';
import { authOf } from '../middleware/security.js';
import { listo } from '../modules/publish/listo.js';
import { PlanError } from '../modules/publish/plan.js';

const router = Router();

const handle = (work: (userId: string, req: Request) => Promise<unknown>, what: string) => async (req: Request, res: Response) => {
  try {
    res.json((await work(authOf(res).user.id, req)) ?? { ok: true });
  } catch (error) {
    if (error instanceof PlanError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ err: error instanceof Error ? error.message : error }, `Failed to ${what}`);
    res.status(500).json({ error: `Failed to ${what}` });
  }
};

// GET whether the user's list is connected, and how the last sending went
router.get('/', handle((userId) => listo.view(userId), 'read ListO'));

// PUT connect it: { token }, saved once ListO says whose it is
router.put('/', handle((userId, req) => listo.connect(userId, req.body?.token), 'connect ListO'));

// DELETE disconnect it: the entries stay on ListO
router.delete('/', handle((userId) => listo.disconnect(userId), 'disconnect ListO'));

// POST ask ListO whose the saved token is
router.post('/test', handle((userId) => listo.test(userId), 'try ListO'));

// POST the whole plan, with the films and the series nobody is known to have added
router.post('/send-all', handle((userId) => listo.sendAll(userId), 'send the plan to ListO'));

export default router;
