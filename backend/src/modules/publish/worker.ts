/**
 * The worker thread of the publishing module (issue #205): the check of the missing films runs
 * here, with a database client of its own, so the web server never waits on the tracker, TMDB or
 * MDBList. Started and stopped by service.ts.
 */
import { parentPort, workerData } from 'worker_threads';
import { PrismaClient } from '@prisma/client';
import { BookrrClient } from './bookrr.js';
import { Checker, Log } from './checker.js';
import { MdbListClient } from './mdblist.js';
import { FromWorker, ToWorker, WorkerData } from './protocol.js';
import { PrismaGapStore } from './store.js';
import { TmdbClient } from './tmdb.js';
import { Unit3dClient } from './unit3d.js';

const data = workerData as WorkerData;
const post = (m: FromWorker) => parentPort!.postMessage(m);
const logAt =
  (level: 'debug' | 'info' | 'warn') =>
  (obj: Record<string, unknown>, msg: string) =>
    post({ type: 'log', level, obj, msg });
const log: Log = { debug: logAt('debug'), info: logAt('info'), warn: logAt('warn') };

const s = data.settings;
const prisma = new PrismaClient();
const bookrr = new BookrrClient(s.BOOKRR_URL, s.BOOKRR_USER, s.BOOKRR_PASSWORD);
const checker = new Checker({
  store: new PrismaGapStore(prisma),
  uploads: (signal) => bookrr.activeUploads(signal),
  tracker: new Unit3dClient(s.UNIT3D_URL, s.UNIT3D_API_KEY),
  tmdb: new TmdbClient(data.tmdb.key, data.tmdb.url, data.tmdb.language),
  mdblist: s.MDBLIST_API_KEY ? new MdbListClient(s.MDBLIST_API_KEY) : null,
  site: s.UNIT3D_URL,
  at: data.at,
  onState: (state) => post({ type: 'state', state }),
  log,
});

const stop = new AbortController();
parentPort!.on('message', (m: ToWorker) => {
  if (m.type === 'wake') checker.wake(...m.kinds);
  else if (m.type === 'stop') stop.abort();
});

checker
  .run(stop.signal)
  .catch((err: Error) => post({ type: 'log', level: 'error', obj: { err: err.message }, msg: 'Check of the missing films stopped' }))
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    parentPort!.close();
  });
