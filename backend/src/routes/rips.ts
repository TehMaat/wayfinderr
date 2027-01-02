import { Request, Response, Router } from 'express';
import { Rip } from '@prisma/client';
import { db } from '../services/database.js';
import { ripper } from '../services/ripper/index.js';
import { KeyError, ripKeys, setRipKeys } from '../services/ripper/keys.js';
import { publish } from '../modules/publish/service.js';
import { requireAdmin } from '../middleware/security.js';
import { normalizeExclusions, normalizeFolder, normalizeFolders } from '../services/ripper/exclusions.js';
import { parseReleaseName } from '../services/ripper/releaseName.js';
import { searchMovies } from '../services/ripper/tmdb.js';
import { parseVersion } from '../services/release/version.js';
import { mergeActive } from '../services/merge/index.js';
import logger from '../config/logger.js';
import { changed, changesOf } from '../services/logs/changes.js';

const router = Router();

// Titles as objects, the upload of the ripped file, what to search on TMDB, whether
// a done rip can be ripped again (its disc still in the downloads), and why not now
// (its upload running, its held file in a pair being analyzed or merged, #184)
const toPublic = async (rip: Rip) => {
  const upload = rip.outputFile ? await db.getUploadByPath(rip.outputFile) : null;
  const canRipAgain = await ripper.canRipAgain(rip);
  return {
    ...rip,
    titles: rip.titles ? JSON.parse(rip.titles) : null,
    upload: upload ? { id: upload.id, status: upload.status, progress: upload.progress } : null,
    suggestion: parseReleaseName(rip.downloadName),
    canRipAgain,
    ripAgainBlocked: canRipAgain ? await ripper.ripAgainBlocked(upload) : null,
  };
};

const fail = (res: Response, error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : fallback;
  const status = /not found/i.test(message) ? 404 : 409;
  res.status(status).json({ error: message });
};

// GET rips and the state of the ripping setup
router.get('/', async (req: Request, res: Response) => {
  try {
    const rips = await db.getVisibleRips();
    res.json({ status: await ripper.status(), rips: await Promise.all(rips.map(toPublic)) });
  } catch (error) {
    logger.error(error, 'Failed to fetch rips');
    res.status(500).json({ error: 'Failed to fetch rips' });
  }
});

// GET TMDB search, for choosing the film by hand
router.get('/tmdb/search', async (req: Request, res: Response) => {
  const query = String(req.query.query ?? '').trim();
  const year = parseInt(String(req.query.year ?? ''), 10);
  if (!query) {
    res.status(400).json({ error: 'Missing query' });
    return;
  }
  try {
    res.json(await searchMovies(query, Number.isNaN(year) ? null : year));
  } catch (error) {
    logger.error(error, 'TMDB search failed');
    res.status(502).json({ error: error instanceof Error ? error.message : 'TMDB search failed' });
  }
});

// POST remove every skipped rip from the list
router.post('/clear-skipped', async (req: Request, res: Response) => {
  try {
    res.json(await ripper.removeSkipped());
  } catch (error) {
    logger.error(error, 'Failed to remove the skipped rips');
    res.status(500).json({ error: 'Failed to remove the skipped rips' });
  }
});

// POST join discs of one download into one film ({ ripIds, tmdbId? }, in order): each is ripped, then mkvmerge appends them
router.post('/join', async (req: Request, res: Response) => {
  const ripIds = req.body?.ripIds;
  const tmdbId = req.body?.tmdbId;
  if (!Array.isArray(ripIds) || ripIds.length > 20 || !ripIds.every((id) => typeof id === 'string')) {
    res.status(400).json({ error: 'ripIds must be a list of rip ids' });
    return;
  }
  if (tmdbId !== undefined && tmdbId !== null && !Number.isInteger(tmdbId)) {
    res.status(400).json({ error: 'tmdbId must be an integer' });
    return;
  }
  try {
    res.json(await Promise.all((await ripper.join(ripIds, tmdbId ?? undefined)).map(toPublic)));
  } catch (error) {
    fail(res, error, 'Failed to join the discs');
  }
});

// GET the subfolders of a folder of the downloads (?path=, relative; none for the downloads folder)
router.get('/folders', async (req: Request, res: Response) => {
  const raw = String(req.query.path ?? '');
  let relative = '';
  try {
    relative = raw.trim() ? normalizeFolder(raw) : '';
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  try {
    res.json({ path: relative, folders: await ripper.folders(relative) });
  } catch (error) {
    fail(res, error, 'Failed to list the folder');
  }
});

// The keys of TMDB and of MakeMKV (issue #198): only whether they are set. Administrators
router.get('/keys', requireAdmin, async (req: Request, res: Response) => {
  try {
    res.json(await ripKeys());
  } catch (error) {
    logger.error(error, 'Failed to read the keys of the rips');
    res.status(500).json({ error: 'Failed to read the keys of the rips' });
  }
});

router.put('/keys', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { tmdb, makemkv } = req.body ?? {};
    const keys = await setRipKeys({ tmdb, makemkv });
    logger.info({ tmdb: tmdb !== undefined, makemkv: makemkv !== undefined }, 'Keys of the rips changed');
    if (tmdb !== undefined) {
      if (tmdb) ripper.tmdbKeyGiven();
      // The checks of the missing films use it too
      publish.reload().catch((error) => logger.error(error, 'Publishing module failed to start again'));
    }
    res.json(keys);
  } catch (error) {
    if (error instanceof KeyError) return res.status(400).json({ error: error.message });
    logger.error(error, 'Failed to save the keys of the rips');
    res.status(500).json({ error: 'Failed to save the keys of the rips' });
  }
});

// PUT the exclusion rules (discs whose path contains one are not ripped), the
// ignored folders (never searched) and whether downloads arrive complete;
// each one left out is kept as it is
router.put('/exclusions', async (req: Request, res: Response) => {
  const body = req.body ?? {};
  const changes: Parameters<typeof ripper.setExclusions>[0] = {};
  try {
    if (body.patterns !== undefined) changes.patterns = normalizeExclusions(body.patterns);
    if (body.folders !== undefined) changes.folders = normalizeFolders(body.folders);
    if (body.arriveComplete !== undefined) {
      if (typeof body.arriveComplete !== 'boolean') throw new Error('arriveComplete must be a boolean');
      changes.arriveComplete = body.arriveComplete;
    }
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  try {
    const before = await ripper.exclusions();
    const saved = await ripper.setExclusions(changes);
    // What changed, for the log (issue #235)
    const logged = changesOf({ ...before }, { ...(await ripper.exclusions()) });
    if (changed(logged)) logger.info({ changes: logged }, 'Rip exclusions changed');
    res.json(saved);
  } catch (error) {
    logger.error(error, 'Failed to save the rip exclusions');
    res.status(500).json({ error: 'Failed to save the rip exclusions' });
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  const rip = await db.getRipById(req.params.id).catch(() => null);
  if (!rip || rip.hidden) {
    res.status(404).json({ error: 'Rip not found' });
    return;
  }
  res.json(await toPublic(rip));
});

// POST choose the title and/or the film, then rip (queue: false only saves the choice)
router.post('/:id/choose', async (req: Request, res: Response) => {
  const titleIndex = req.body?.titleIndex;
  const tmdbId = req.body?.tmdbId;
  const secondLanguage = req.body?.secondLanguage;
  const queue = req.body?.queue;
  if (queue !== undefined && typeof queue !== 'boolean') {
    res.status(400).json({ error: 'queue must be true or false' });
    return;
  }
  if ((titleIndex !== undefined && !Number.isInteger(titleIndex)) || (tmdbId !== undefined && !Number.isInteger(tmdbId))) {
    res.status(400).json({ error: 'titleIndex and tmdbId must be integers' });
    return;
  }
  if (secondLanguage !== undefined && secondLanguage !== null && !/^[a-z]{3}$/.test(secondLanguage)) {
    res.status(400).json({ error: 'secondLanguage must be an ISO 639-2 code or null' });
    return;
  }
  try {
    res.json(await toPublic(await ripper.choose(req.params.id, { titleIndex, tmdbId, secondLanguage, queue })));
  } catch (error) {
    fail(res, error, queue === false ? 'Failed to save the choice' : 'Failed to start the rip');
  }
});

// PUT "Hold for merge" ({ hold }): the rip's file is held for a merge as it arrives (every part of a join)
router.put('/:id/hold', async (req: Request, res: Response) => {
  const hold = req.body?.hold;
  if (typeof hold !== 'boolean') {
    res.status(400).json({ error: 'hold must be true or false' });
    return;
  }
  if (hold && !mergeActive()) {
    res.status(409).json({ error: 'Merging is off (MERGE_ENABLED, RIP_LANGUAGE=it)' });
    return;
  }
  try {
    res.json(await toPublic(await ripper.setHoldForMerge(req.params.id, hold)));
  } catch (error) {
    fail(res, error, 'Failed to set hold for merge');
  }
});

// PUT the film's version for the release name ({ version }: a string, "" none, null not chosen)
router.put('/:id/version', async (req: Request, res: Response) => {
  const version = parseVersion(req.body?.version);
  if (version === undefined) {
    res.status(400).json({ error: 'version must be a string ("" none) or null' });
    return;
  }
  try {
    res.json(await toPublic(await ripper.setVersion(req.params.id, version)));
  } catch (error) {
    fail(res, error, 'Failed to set the version');
  }
});

router.post('/:id/retry', async (req: Request, res: Response) => {
  try {
    res.json(await toPublic(await ripper.retry(req.params.id)));
  } catch (error) {
    fail(res, error, 'Failed to retry the rip');
  }
});

// POST rip a done film again from its disc, with the current settings: the same film and title,
// or those chosen (issue #189: titleIndex, tmdbId, secondLanguage, version, rescan; all optional)
router.post('/:id/rip-again', async (req: Request, res: Response) => {
  const body = req.body ?? {};
  const { titleIndex, tmdbId, secondLanguage, rescan } = body;
  if ((titleIndex !== undefined && !Number.isInteger(titleIndex)) || (tmdbId !== undefined && !Number.isInteger(tmdbId))) {
    res.status(400).json({ error: 'titleIndex and tmdbId must be integers' });
    return;
  }
  if (secondLanguage !== undefined && secondLanguage !== null && !/^[a-z]{3}$/.test(secondLanguage)) {
    res.status(400).json({ error: 'secondLanguage must be an ISO 639-2 code or null' });
    return;
  }
  if (rescan !== undefined && typeof rescan !== 'boolean') {
    res.status(400).json({ error: 'rescan must be true or false' });
    return;
  }
  const version = body.version === undefined ? undefined : parseVersion(body.version);
  if (body.version !== undefined && version === undefined) {
    res.status(400).json({ error: 'version must be a string ("" none) or null' });
    return;
  }
  try {
    res.json(await toPublic(await ripper.ripAgain(req.params.id, { titleIndex, tmdbId, secondLanguage, version, rescan })));
  } catch (error) {
    fail(res, error, 'Failed to rip the film again');
  }
});

// POST rip with mkvmerge/ffmpeg instead of MakeMKV (after MakeMKV failed)
router.post('/:id/remux', async (req: Request, res: Response) => {
  try {
    res.json(await toPublic(await ripper.ripWithoutMakemkv(req.params.id)));
  } catch (error) {
    fail(res, error, 'Failed to start the rip without MakeMKV');
  }
});

router.post('/:id/skip', async (req: Request, res: Response) => {
  try {
    res.json(await toPublic(await ripper.skip(req.params.id)));
  } catch (error) {
    fail(res, error, 'Failed to skip the rip');
  }
});

// DELETE a skipped rip from the list
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    await ripper.remove(req.params.id);
    res.status(204).end();
  } catch (error) {
    fail(res, error, 'Failed to remove the rip');
  }
});

export default router;
