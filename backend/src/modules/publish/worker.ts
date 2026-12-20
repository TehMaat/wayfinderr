/**
 * The worker thread of the publishing module (issues #205, #206): the check of the missing films,
 * the reading of the user's uploads from the tracker (issue #211), and the searches on Prowlarr run
 * here, with a database client of their own, so the web server never waits on the tracker, TMDB,
 * MDBList or Prowlarr. Started and stopped by service.ts.
 */
import { parentPort, workerData } from 'worker_threads';
import { PrismaClient } from '@prisma/client';
import { filmKey } from './best.js';
import { Checker, Log } from './checker.js';
import { Finder } from './finder.js';
import { laddersOf } from './ladder.js';
import { MdbListClient } from './mdblist.js';
import { PlanStore } from './plan.js';
import { PrismaFinderStore, readTracker, resetDiscSearches, saveDiscSearch, saveTracker, saveTrackerError } from './planData.js';
import { FromWorker, ToWorker, WorkerData } from './protocol.js';
import { ProwlarrClient } from './prowlarr.js';
import { PrismaGapStore } from './store.js';
import { TmdbClient } from './tmdb.js';
import { TrackerUpload, Unit3dClient } from './unit3d.js';

const data = workerData as WorkerData;
const post = (m: FromWorker) => parentPort!.postMessage(m);
const logAt =
  (level: 'debug' | 'info' | 'warn') =>
  (obj: Record<string, unknown>, msg: string) =>
    post({ type: 'log', level, obj, msg });
const log: Log = { debug: logAt('debug'), info: logAt('info'), warn: logAt('warn') };

/**
 * How often the plan reads the user's uploads from the tracker (a film uploaded becomes done): one
 * request every 100 uploads, so not too often; "Refresh" of the plan and every check read them now.
 */
const TRACKER_EVERY_MS = 60 * 60_000;
/** The first round of Prowlarr after start (the uploads are read first), then one a day. */
const FINDER_START_DELAY_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const s = data.settings;
const prisma = new PrismaClient();
// One client for the checks and the uploads: they share its pace, the tracker's limit is per user
const tracker = new Unit3dClient(s.UNIT3D_URL, s.UNIT3D_API_KEY);
const plan = new PlanStore(prisma);
const tmdb = new TmdbClient(data.tmdb.key, data.tmdb.url, data.tmdb.language);

/** The user's uploads now, kept for the plan, whose films uploaded become done. */
const fetchUploads = async (signal: AbortSignal): Promise<TrackerUpload[]> => {
  const uploads = await tracker.uploads(signal);
  await saveTracker(prisma, uploads);
  const done = await plan.completeUploaded(uploads);
  if (done > 0) log.info({ done }, 'Films of the plan done: uploaded on the tracker');
  post({ type: 'plan-changed' });
  return uploads;
};

const checker = new Checker({
  store: new PrismaGapStore(prisma),
  uploads: (signal) => fetchUploads(signal ?? stop.signal),
  tracker,
  tmdb,
  mdblist: s.MDBLIST_API_KEY ? new MdbListClient(s.MDBLIST_API_KEY) : null,
  site: s.UNIT3D_URL,
  at: data.at,
  onState: (state) => post({ type: 'state', state }),
  log,
});
const finder = data.prowlarr
  ? new Finder(
      new PrismaFinderStore(prisma),
      new ProwlarrClient(data.prowlarr.url, data.prowlarr.key),
      data.prowlarr.recheckMs,
      (state) => post({ type: 'prowlarr', state }),
      // The title to show in "To improve" (issue #221), asked to TMDB once per film
      data.tmdb.key ? async (id, signal) => (await tmdb.movie(id, signal)).title : null
    )
  : null;
if (finder) finder.ladder = laddersOf(s).movies;

const stop = new AbortController();

/** Waits ms, or less when woken; false once stopped. */
const wakers = new Map<string, () => void>();
const nap = (name: string, ms: number) =>
  new Promise<boolean>((resolve) => {
    const done = (go: boolean) => {
      clearTimeout(timer);
      wakers.delete(name);
      stop.signal.removeEventListener('abort', onStop);
      resolve(go);
    };
    const timer = setTimeout(() => done(true), ms);
    const onStop = () => done(false);
    wakers.set(name, () => done(true));
    stop.signal.addEventListener('abort', onStop, { once: true });
  });

/** The user's uploads now; when the tracker does not answer, the last ones read, with the error kept. */
const readUploads = async (): Promise<TrackerUpload[]> => {
  try {
    return await fetchUploads(stop.signal);
  } catch (err) {
    if (stop.signal.aborted) throw err;
    const message = (err as Error).message;
    await saveTrackerError(prisma, message);
    log.warn({ err: message }, 'Plan: the tracker did not answer, the last uploads read stay');
    post({ type: 'plan-changed' });
    return (await readTracker(prisma)).uploads;
  }
};

const trackerLoop = async () => {
  while (!stop.signal.aborted) {
    await readUploads().catch(() => undefined);
    if (!(await nap('tracker', TRACKER_EVERY_MS))) return;
  }
};

const finderLoop = async (f: Finder) => {
  let wait = FINDER_START_DELAY_MS;
  for (;;) {
    f.setNextRun(new Date(Date.now() + wait));
    if (!(await nap('finder', wait))) return;
    f.setNextRun(null);
    const uploads = await readUploads().catch(() => null);
    if (uploads) await f.check(uploads, stop.signal);
    log.info({ result: f.getState().lastResult, error: f.getState().lastError || undefined }, 'Best versions searched on Prowlarr');
    wait = DAY_MS;
  }
};

const plansOf = (ids: string[]) =>
  prisma.publishPlanEntry.findMany({ where: { id: { in: ids } }, select: { tmdbId: true, imdbId: true, title: true, originalTitle: true, releaseDate: true } });

const searchPlan = async (ids: string[]) => {
  if (!finder) return;
  try {
    await finder.searchPlan(await plansOf(ids), stop.signal);
  } catch (err) {
    if (!stop.signal.aborted) log.warn({ err: (err as Error).message }, 'Prowlarr search of films of the plan');
  }
  post({ type: 'plan-changed' });
};

const searchDiscs = async (planId: string) => {
  const [film] = await plansOf([planId]);
  if (!film || !finder) return;
  const key = filmKey(film.tmdbId, film.imdbId);
  try {
    const discs = await finder.searchDiscs(film, stop.signal);
    await saveDiscSearch(prisma, key, { discs });
    log.info({ film: film.title, found: discs.length }, 'Prowlarr search of the full discs');
  } catch (err) {
    if (stop.signal.aborted) return;
    await saveDiscSearch(prisma, key, { error: (err as Error).message });
    log.warn({ film: film.title, err: (err as Error).message }, 'Prowlarr search of the full discs');
  }
  post({ type: 'plan-changed' });
};

parentPort!.on('message', (m: ToWorker) => {
  if (m.type === 'wake') checker.wake(...m.kinds);
  else if (m.type === 'stop') stop.abort();
  else if (m.type === 'plan-tracker') wakers.get('tracker')?.();
  else if (m.type === 'plan-search') void searchPlan(m.planIds);
  else if (m.type === 'plan-discs') void searchDiscs(m.planId);
});

const fail = (what: string) => (err: Error) => post({ type: 'log', level: 'error', obj: { err: err.message }, msg: `${what} stopped` });

void resetDiscSearches(prisma).catch(() => undefined);
if (finder) post({ type: 'prowlarr', state: finder.getState() });
Promise.all([
  checker.run(stop.signal).catch(fail('Check of the missing films')),
  trackerLoop().catch(fail('Reading of the uploads for the plan')),
  finder ? finderLoop(finder).catch(fail('Search of the best versions')) : null,
]).finally(async () => {
  await prisma.$disconnect().catch(() => undefined);
  parentPort!.close();
});
