import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/security.js';
import { composeSettings } from '../services/composeSettings.js';
import { getLocalDisks } from '../services/diskUsage.js';
import { folders, FoldersError } from '../services/folders.js';
import logger from '../config/logger.js';

const router = Router();

// GET disk space of the folders on this machine (watch folder, downloads, database)
router.get('/disks', async (req: Request, res: Response) => {
  try {
    res.json(await getLocalDisks());
  } catch (error) {
    logger.error(error, 'Failed to read local disk space');
    res.status(500).json({ error: 'Failed to read local disk space' });
  }
});

// The variables set only in the compose, read only (issue #224): administrators
router.get('/compose', requireAdmin, (req: Request, res: Response) => {
  res.json(composeSettings());
});

// Where the folders are in DATA_DIR (issue #284): administrators
router.get('/folders', requireAdmin, async (req: Request, res: Response) => {
  try {
    res.json(await folders.view());
  } catch (error) {
    logger.error(error, 'Failed to read the folders');
    res.status(500).json({ error: 'Failed to read the folders' });
  }
});

// What stops and starts again around a change, and what starts once the folders are confirmed (index.ts)
let swap: (change: () => Promise<void>) => Promise<void> = (change) => change();
let startWork: () => Promise<void> = async () => undefined;
export const setFolderSwap = (around: typeof swap, start: typeof startWork) => {
  swap = around;
  startWork = start;
};
// One change at a time
let changing = false;

router.put('/folders', requireAdmin, async (req: Request, res: Response) => {
  if (changing) return res.status(409).json({ error: 'The folders are already being changed' });
  changing = true;
  try {
    const first = folders.pending;
    const { moved, left, unknownCount } = await folders.change(req.body ?? {}, swap);
    if (first) startWork().catch((error) => logger.error(error, 'Failed to start after the folders were confirmed'));
    res.json({ ...(await folders.view()), moved, left, unknown: unknownCount });
  } catch (error) {
    if (error instanceof FoldersError) return res.status(error.status).json({ error: error.message, folder: error.folder });
    logger.error(error, 'Failed to change the folders');
    res.status(500).json({ error: 'Failed to change the folders' });
  } finally {
    changing = false;
  }
});

export default router;
