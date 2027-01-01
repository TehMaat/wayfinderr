import { Router, Request, Response } from 'express';
import logger from '../config/logger.js';
import { requireAdmin } from '../middleware/security.js';
import { db } from '../services/database.js';
import { getDestination, isDestination, setDestination } from '../services/release/destination.js';
import { importIttup, IttupError, ittupView, saveIttup } from '../services/release/ittup.js';

// Mounted on /api/system/release (issue #285): where the films go once ready, and ITTUP's settings
const router = Router();
router.use(requireAdmin);

const view = async () => ({
  destination: await getDestination(),
  // The clients a film can be released with
  clients: (await db.getActiveLocalClients()).filter((c) => c.localRelease).map((c) => ({ id: c.id, name: c.name, via: c.localVia })),
  ittup: await ittupView(),
});

const handle = (work: (req: Request) => Promise<void>) => async (req: Request, res: Response) => {
  try {
    await work(req);
    res.json(await view());
  } catch (error) {
    if (error instanceof IttupError) return res.status(error.status).json({ error: error.message });
    logger.error({ error: (error as Error).message }, 'Local release settings failed');
    res.status(500).json({ error: 'Local release settings failed' });
  }
};

router.get('/', handle(async () => undefined));

// PUT { destination?, ittup?: { KEY: value } }: a key left out or blank stays, null removes it
router.put(
  '/',
  handle(async (req) => {
    const { destination, ittup } = (req.body ?? {}) as { destination?: unknown; ittup?: unknown };
    if (destination !== undefined) {
      if (!isDestination(destination)) throw new IttupError('destination must be server or local', 400);
      if (destination === 'local' && !(await view()).clients.length) throw new IttupError('No download client is set up for local release (Clients page)');
    }
    if (ittup !== undefined) {
      if (typeof ittup !== 'object' || ittup === null || Array.isArray(ittup)) throw new IttupError('ittup must be an object', 400);
      await saveIttup(ittup as Record<string, unknown>);
    }
    if (isDestination(destination)) await setDestination(destination);
  })
);

// PUT an ittup.json from elsewhere, as text: { config }
router.put(
  '/ittup.json',
  handle(async (req) => {
    const text = (req.body as { config?: unknown })?.config;
    if (typeof text !== 'string') throw new IttupError('config must be the text of ittup.json', 400);
    await importIttup(text);
  })
);

export default router;
