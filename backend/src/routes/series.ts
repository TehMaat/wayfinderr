/**
 * The series of the plan (issue #236), mounted on /api/publish/series behind the switch of the
 * publishing module.
 */
import { existsSync } from 'fs';
import { Router, Request, Response } from 'express';
import { config } from '../config/index.js';
import logger from '../config/logger.js';
import { authOf, requireAdmin } from '../middleware/security.js';
import { checkEpisodeTemplate, episodeCode, NameTemplateError, parseEpisodeName, parseServices, serviceTag } from '../modules/publish/episodeName.js';
import { PlanError } from '../modules/publish/plan.js';
import { seriesDisabled, seriesProblem, seriesService } from '../modules/publish/series.js';

const router = Router();

const handle = (work: (req: Request, res: Response) => Promise<unknown>, what: string) => async (req: Request, res: Response) => {
  try {
    res.json((await work(req, res)) ?? { ok: true });
  } catch (error) {
    if (error instanceof PlanError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ err: error instanceof Error ? error.message : error }, `Failed to ${what}`);
    res.status(500).json({ error: `Failed to ${what}` });
  }
};

const folder = () => {
  const problem = seriesProblem();
  const path = config.SERIES.WATCH_DIR;
  return { path, error: problem || (existsSync(path) ? '' : `the folder ${path} is not there`) };
};

// GET the series of the plan with their episodes, the found, the ignored ones and the files not understood
router.get('/', handle(async () => ({ ...(await seriesService.view()), folder: folder(), disabled: seriesDisabled() }), 'read the series'));

// GET series on TMDB (?q=)
router.get('/search', handle((req) => seriesService.search(typeof req.query.q === 'string' ? req.query.q : ''), 'search the series'));

// POST a series to the plan: { tmdbId, after, method, dv, nameKey } (nameKey: the found title it is)
router.post('/', handle((req, res) => seriesService.add(req.body?.tmdbId, req.body?.after, req.body?.nameKey, req.body?.method, req.body?.dv, authOf(res).user.id), 'add the series'));

// POST leave a found series alone, or not any more: { key, ignored }
router.post('/ignore', handle((req) => seriesService.ignore(req.body?.key, req.body?.ignored), 'ignore the series'));

// POST read a file name with the settings being typed, nothing saved: { template, services, name }
router.post(
  '/try',
  requireAdmin,
  handle(async (req) => {
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    try {
      const services = parseServices(text(req.body?.services));
      checkEpisodeTemplate(text(req.body?.template));
      const e = parseEpisodeName(text(req.body?.name).trim(), text(req.body?.template), services);
      return e ? { episode: { ...e, code: episodeCode(e), tag: serviceTag(e.service, services) }, error: '' } : { episode: null, error: 'The name does not follow the template' };
    } catch (error) {
      if (error instanceof NameTemplateError) return { episode: null, error: error.message };
      throw error;
    }
  }, 'try the template')
);

// POST start again an episode whose upload was removed from the history
router.post('/files/:id/start', handle((req) => seriesService.startFile(req.params.id), 'start the episode'));

// POST an episode that waits to be joined for Dolby Vision 8.1 (issue #238) goes on without
router.post('/files/:id/alone', handle((req) => seriesService.goAlone(req.params.id), 'go on without joining'));

// POST its two versions are sent to Dyadrr again
router.post('/files/:id/join', handle((req) => seriesService.retryJoin(req.params.id), 'join the episode again'));

// PUT how one of its seasons goes: { method: single | pack | null, dv: true | false | null }
router.put('/:id/seasons/:season', handle((req) => seriesService.updateSeason(req.params.id, Number(req.params.season), req.body ?? {}), 'change the season'));

// PUT what happens to its episodes and how they go: { after: upload | local | pause | null, method: single | pack | null, dv: true | false }
router.put('/:id', handle((req) => seriesService.update(req.params.id, req.body ?? {}), 'change the series'));

// DELETE out of the plan: the files stay
router.delete('/:id', handle((req) => seriesService.remove(req.params.id), 'remove the series'));

export default router;
