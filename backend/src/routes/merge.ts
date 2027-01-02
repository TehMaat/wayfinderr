import { Router, Request, Response } from 'express';
import logger from '../config/logger.js';
import { changed, changesOf } from '../services/logs/changes.js';
import { mergeStatus } from '../services/merge/index.js';
import { JOB_COMMANDS, type JobCommand } from '../services/merge/jobReports.js';
import { jobReports, MergeError, mergePairs, OutputExistsError } from '../services/merge/pairs.js';
import { HoldError, manualHolds } from '../services/merge/manual.js';
import { mergePlans } from '../services/merge/plans.js';
import type { DyadrrReport } from '../services/merge/jobs.js';
import { discDv } from '../modules/publish/discDv.js';
import { PlanError } from '../modules/publish/plan.js';
import { attachmentHeader, reportFileName, type ReportStep } from '../services/merge/reportName.js';

const router = Router();

// A known refusal (MergeError) with its status; anything else is logged, with a fixed message
const fail = (res: Response, error: unknown, what: string) => {
  // A file with the merged file's name is there: the GUI asks whether to replace it
  if (error instanceof OutputExistsError) {
    res.status(409).json({
      error: error.message,
      code: 'OUTPUT_EXISTS',
      fileName: error.fileName,
      existsLocally: error.existsLocally,
      existsOnServer: error.existsOnServer,
    });
    return;
  }
  if (error instanceof MergeError || error instanceof HoldError || error instanceof PlanError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  logger.error(error, `Failed to ${what}`);
  res.status(500).json({ error: `Failed to ${what}` });
};

// GET whether merging is on, and whether the Dyadrr container is running
router.get('/', async (req: Request, res: Response) => {
  try {
    res.json({ status: await mergeStatus() });
  } catch (error) {
    fail(res, error, 'read the merge status');
  }
});

const settings = async () => ({
  choices: await mergePairs.getChoiceSettings(),
  inputs: await mergePairs.getInputsAfter(),
  mergedUpload: await mergePairs.getMergedUpload(),
  videoCheck: await mergePairs.getVideoCheck(),
  holdAll: await manualHolds.getHoldAll(),
});

// GET the settings: the choices (a fixed value, or "ask" each time), the inputs after a merge,
// the merged file's upload (by hand or at once, #172),
// Dyadrr's video check (off, diagnose, merge) and "Hold every new file"
router.get('/settings', async (req: Request, res: Response) => {
  try {
    res.json(await settings());
  } catch (error) {
    fail(res, error, 'read the merge settings');
  }
});

router.put('/settings', async (req: Request, res: Response) => {
  try {
    const { choices, inputs, mergedUpload, videoCheck, holdAll } = req.body ?? {};
    if (choices !== undefined && (!choices || typeof choices !== 'object' || Array.isArray(choices))) {
      res.status(400).json({ error: 'choices must be an object' });
      return;
    }
    const before = await settings();
    if (inputs !== undefined) await mergePairs.setInputsAfter(inputs);
    if (mergedUpload !== undefined) await mergePairs.setMergedUpload(mergedUpload);
    if (videoCheck !== undefined) await mergePairs.setVideoCheck(videoCheck);
    if (holdAll !== undefined) await manualHolds.setHoldAll(holdAll);
    if (choices !== undefined) await mergePairs.setChoiceSettings(choices);
    const after = await settings();
    // What changed, for the log (issue #235)
    const changes = changesOf(before, after);
    if (changed(changes)) logger.info({ changes }, 'Merge settings changed');
    res.json(after);
  } catch (error) {
    fail(res, error, 'save the merge settings');
  }
});

// GET the files that can be paired: on the disk, not uploading, not in a pair being analyzed
router.get('/candidates', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.candidates());
  } catch (error) {
    fail(res, error, 'list the files to pair');
  }
});

router.get('/pairs', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.list());
  } catch (error) {
    fail(res, error, 'list the merge pairs');
  }
});

// GET what pairing two files renames: ?uploadIds=a,b
router.get('/input-names', async (req: Request, res: Response) => {
  try {
    const ids = typeof req.query.uploadIds === 'string' ? req.query.uploadIds.split(',') : req.query.uploadIds;
    res.json(await mergePairs.inputNames(ids));
  } catch (error) {
    fail(res, error, 'propose the names of the files');
  }
});

// POST pair two files and analyze them: { uploadIds: [a, b], originalLanguage?, inputNames?: [a, b] }
router.post('/pairs', async (req: Request, res: Response) => {
  try {
    res.status(201).json(await mergePairs.create(req.body?.uploadIds, req.body?.originalLanguage, req.body?.inputNames));
  } catch (error) {
    fail(res, error, 'pair the files');
  }
});

router.get('/pairs/:id', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.get(req.params.id));
  } catch (error) {
    fail(res, error, 'read the merge pair');
  }
});

// A report as a file to save (?download=1), named after the film, the step, the outcome and the day, or as JSON to read
const sendReport = async (req: Request, res: Response, report: DyadrrReport, step: ReportStep) => {
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', attachmentHeader(await mergePairs.reportFileName(req.params.id, step, report)));
    res.type('application/json').send(JSON.stringify(report, null, 2) + '\n');
    return;
  }
  res.json(report);
};

const REPORTS_PAGE = 50;

// GET the history of the reports, newest first (issue #271): ?command=analyze|merge|dovi &q= (in the names
// of the files) &limit= &before= (the `next` of the last page)
router.get('/reports', async (req: Request, res: Response) => {
  try {
    const command = String(req.query.command ?? '') || null;
    if (command && !JOB_COMMANDS.includes(command as JobCommand)) {
      res.status(400).json({ error: `Unknown command: ${command}` });
      return;
    }
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? ''), 10) || REPORTS_PAGE, 1), 200);
    res.json(await jobReports.list({ command: command as JobCommand | null, q: String(req.query.q ?? ''), before: String(req.query.before ?? '') || null, limit }));
  } catch (error) {
    fail(res, error, 'read the reports');
  }
});

// GET one, as Dyadrr wrote it, with what it is of (?download=1: the report alone, as a file)
router.get('/reports/:job', async (req: Request, res: Response) => {
  try {
    const found = await jobReports.get(req.params.job);
    if (!found) {
      res.status(404).json({ error: 'No report of this job' });
      return;
    }
    if (req.query.download === '1') {
      const film = (found.row.files[0] ?? 'report').replace(/\.[^.]+$/, '');
      res.setHeader('Content-Disposition', attachmentHeader(reportFileName(film, found.row.command, found.report)));
      res.type('application/json').send(JSON.stringify(found.report, null, 2) + '\n');
      return;
    }
    res.json(found);
  } catch (error) {
    fail(res, error, 'read the report');
  }
});

// GET the full analyze report, as Dyadrr wrote it (?download=1: as a file)
router.get('/pairs/:id/report', async (req: Request, res: Response) => {
  try {
    const report = await mergePairs.report(req.params.id);
    if (!report) {
      res.status(404).json({ error: 'No report yet' });
      return;
    }
    await sendReport(req, res, report, 'analyze');
  } catch (error) {
    fail(res, error, 'read the analysis report');
  }
});

// POST analyze again: another original language with { originalLanguage }; the points marked by
// hand with { creditsStartMs } (#164), { commonStartMs, commonEndMs } (#168), null for the measured one
router.post('/pairs/:id/analyze', async (req: Request, res: Response) => {
  try {
    const { creditsStartMs, commonStartMs, commonEndMs } = req.body ?? {};
    res.json(await mergePairs.analyze(req.params.id, req.body?.originalLanguage, { creditsStartMs, commonStartMs, commonEndMs }));
  } catch (error) {
    fail(res, error, 'analyze the pair');
  }
});

// PUT the points marked by hand (#175): { creditsStartMs, commonStartMs, commonEndMs }, each a
// time in ms, null for the measured one, left out to keep the pair's. Saved without an analysis
// whatever the pair's status (#194): the merge of an eligible pair checks them, and a refused,
// failed or stopped one is analyzed again only by hand
router.put('/pairs/:id/marks', async (req: Request, res: Response) => {
  try {
    const { creditsStartMs, commonStartMs, commonEndMs } = req.body ?? {};
    res.json(await mergePairs.setMarks(req.params.id, { creditsStartMs, commonStartMs, commonEndMs }));
  } catch (error) {
    fail(res, error, 'save the marks');
  }
});

// GET the merged file's default name, whether a file with that name is already there (?name= to check another),
// and the tracks of the two files to choose from (#253)
router.get('/pairs/:id/merge-preview', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.mergePreview(req.params.id, req.query.name));
  } catch (error) {
    fail(res, error, 'prepare the merge');
  }
});

// POST merge an eligible pair: { choices: { edgeMismatch: "drop" }, tracks?: { donor?: [1, 4], reference?: [1] },
// outputName?, replaceExisting? }
router.post('/pairs/:id/merge', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.merge(req.params.id, req.body ?? {}));
  } catch (error) {
    fail(res, error, 'merge the pair');
  }
});

// GET the merge's full report, as Dyadrr wrote it (?download=1: as a file)
router.get('/pairs/:id/merge-report', async (req: Request, res: Response) => {
  try {
    const report = await mergePairs.mergeReport(req.params.id);
    if (!report) {
      res.status(404).json({ error: 'No merge report yet' });
      return;
    }
    await sendReport(req, res, report, 'merge');
  } catch (error) {
    fail(res, error, 'read the merge report');
  }
});

// GET the two files of a merged pair, each with where it stands: what can be deleted (issue #144)
router.get('/pairs/:id/inputs', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.inputs(req.params.id));
  } catch (error) {
    fail(res, error, 'read the files of the pair');
  }
});

// POST delete some of the two files of a merged pair, kept after the merge: { uploadIds: [...] }
router.post('/pairs/:id/inputs/delete', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.deleteInputs(req.params.id, req.body?.uploadIds));
  } catch (error) {
    fail(res, error, 'delete the files of the pair');
  }
});

router.post('/pairs/:id/cancel', async (req: Request, res: Response) => {
  try {
    res.json(await mergePairs.cancel(req.params.id));
  } catch (error) {
    fail(res, error, 'stop the analysis');
  }
});

router.delete('/pairs/:id', async (req: Request, res: Response) => {
  try {
    await mergePairs.remove(req.params.id);
    res.status(204).end();
  } catch (error) {
    fail(res, error, 'remove the pair');
  }
});

// Pairs planned before their files arrive (services/merge/plans.ts): by hand, by the release
// plan when it sends the two torrents, or by a script

// GET what a pair can be planned with: rips not finished, torrents of the clients, files not uploaded
router.get('/plans/candidates', async (req: Request, res: Response) => {
  try {
    res.json(await mergePlans.candidates());
  } catch (error) {
    fail(res, error, 'list what a pair can be planned with');
  }
});

router.get('/plans', async (req: Request, res: Response) => {
  try {
    res.json(await mergePlans.list());
  } catch (error) {
    fail(res, error, 'list the planned pairs');
  }
});

// POST plan a pair: { files: [{ infoHash?, name?, ripId?, uploadId?, label? }, {...}], tmdbId?, originalLanguage?, version?, origin? }
router.post('/plans', async (req: Request, res: Response) => {
  try {
    const { created, plan } = await mergePlans.create(req.body ?? {});
    res.status(created ? 201 : 200).json(plan);
  } catch (error) {
    fail(res, error, 'plan the pair');
  }
});

router.get('/plans/:id', async (req: Request, res: Response) => {
  try {
    res.json(await mergePlans.get(req.params.id));
  } catch (error) {
    fail(res, error, 'read the planned pair');
  }
});

// POST create the pair again, after an error, once both files are there
router.post('/plans/:id/pair', async (req: Request, res: Response) => {
  try {
    res.json(await mergePlans.pair(req.params.id));
  } catch (error) {
    fail(res, error, 'create the planned pair');
  }
});

// DELETE forget a planned pair: its files already held stay held
router.delete('/plans/:id', async (req: Request, res: Response) => {
  try {
    await mergePlans.remove(req.params.id);
    res.status(204).end();
  } catch (error) {
    fail(res, error, 'remove the planned pair');
  }
});

// The Dolby Vision of a WEB-DL into the UHD in HDR10 of a disc (issue #272)

const dvRoute = (work: (req: Request) => Promise<unknown>, what: string, status = 200) => async (req: Request, res: Response) => {
  try {
    res.status(status).json(await work(req));
  } catch (error) {
    fail(res, error, what);
  }
};

// GET the pairs, and the files that can be chosen: { video, dv, problem }
router.get('/dv', dvRoute(() => discDv.list(), 'list the discs with a Dolby Vision'));
router.get('/dv/candidates', dvRoute(() => discDv.candidates(), 'list the files to join'));
// POST joins two files: { videoId, dvId }
router.post('/dv', dvRoute((req) => discDv.create(req.body?.videoId, req.body?.dvId), 'join the two files', 201));
// POST sends again two that were not joined; stops the join
router.post('/dv/:id/retry', dvRoute((req) => discDv.retry(req.params.id), 'join the two files again'));
router.post('/dv/:id/stop', dvRoute((req) => discDv.stop(req.params.id), 'stop the join'));
// DELETE forgets the pair: its files stay as they are
router.delete('/dv/:id', dvRoute(async (req) => {
  await discDv.remove(req.params.id);
  return { ok: true };
}, 'remove the pair'));

export default router;
