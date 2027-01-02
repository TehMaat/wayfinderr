import compression from 'compression';
import express from 'express';
import { createServer, IncomingMessage } from 'http';
import { Duplex } from 'stream';
import { WebSocketServer } from 'ws';
import { existsSync, statSync } from 'fs';
import path from 'path';
import { Upload } from '@prisma/client';
import { config } from './config/index.js';
import logger from './config/logger.js';
import { db } from './services/database.js';
import { FileDetectedEvent, fileWatcher, mergeWatcher } from './services/fileWatcher.js';
import { mediaInfoParser } from './services/mediaInfo.js';
import { jobQueue } from './services/jobQueue.js';
import { uploadManager } from './services/uploadManager.js';
import { authEvents, authenticate, ensureSetupCode, isConfigured, passwordChangeRequired } from './services/auth.js';
import { isCrossSite, requireAuth, securityMiddleware } from './middleware/security.js';
import { torrentCleanup } from './services/torrentCleanup.js';
import { spaceGuard } from './services/spaceGuard.js';
import { serverManager } from './services/serverManager.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import accessRoutes from './routes/access.js';
import serverRoutes from './routes/servers.js';
import uploadRoutes from './routes/uploads.js';
import spaceRoutes from './routes/space.js';
import ripRoutes from './routes/rips.js';
import { ripper } from './services/ripper/index.js';
import { loadRipKeys, makemkvKey } from './services/ripper/keys.js';
import { LocalRunner } from './services/ripper/localRunner.js';
import systemRoutes, { setFolderSwap } from './routes/system.js';
import localReleaseRoutes from './routes/localRelease.js';
import clientRoutes from './routes/clients.js';
import releaseRoutes from './routes/release.js';
import mergeRoutes from './routes/merge.js';
import publishRoutes, { IMPORT_PATHS } from './routes/publish.js';
import { publish } from './modules/publish/service.js';
import { listo } from './modules/publish/listo.js';
import { planService } from './modules/publish/planService.js';
import { discDv } from './modules/publish/discDv.js';
import { doviJoins } from './modules/publish/dovi.js';
import { onFilm, seriesProblem, seriesService, seriesWatcher } from './modules/publish/series.js';
import { webFilms } from './modules/publish/webFilms.js';
import sourceTorrentRoutes from './routes/sourceTorrents.js';
import logRoutes from './routes/logs.js';
import { logs } from './services/logs/index.js';
import { sourceTorrents } from './services/sourceTorrents.js';
import { releaseManager } from './services/release/index.js';
import { filmReady } from './services/release/destination.js';
import { releaseVersionOf } from './services/release/versionSources.js';
import type { MediaInfo } from './types/index.js';
import { mergeActive } from './services/merge/index.js';
import { checkHold, HoldDecision } from './services/merge/hold.js';
import { twinFetcher } from './services/merge/twinFetch.js';
import { mergePairs } from './services/merge/pairs.js';
import { HOLD_ALL_MESSAGE, manualHolds, RIP_MESSAGE } from './services/merge/manual.js';
import { mergePlans } from './services/merge/plans.js';
import { fileLabel } from './services/merge/inputNames.js';
import { logSeedingState } from './services/seeding.js';
import { folders, FoldersError } from './services/folders.js';

// Prisma returns BigInt for sizes: serialize them as strings in JSON responses
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function () {
  return this.toString();
};

/** A request that takes longer is written to the log, at debug, with its time (issue #213). */
const SLOW_REQUEST_MS = 500;

const app = express();
const httpServer = createServer(app);
const wss = new WebSocketServer({ noServer: true });

// The browser reaches the backend only through the frontend proxy (and maybe a
// reverse proxy before it): trust the client address and protocol it forwards
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Every request, at debug: the pages poll, and the Logs page would fill the history with its own requests
app.use((req, res, next) => {
  const { method, path } = req;
  logger.debug({ method, path }, 'Request received');
  const start = performance.now();
  res.on('finish', () => {
    const ms = Math.round(performance.now() - start);
    if (ms >= SLOW_REQUEST_MS) logger.debug({ method, path, ms, status: res.statusCode }, 'Slow request');
  });
  next();
});

// The answers go compressed to the browser: the frontend passes them on as they are (issue #213)
app.use(compression());

// Middleware: cross-site requests are refused before their body is even read
app.use(securityMiddleware);
// The imports of bookrr's missing films and plan (issues #205, #206) read a larger body, after the login
const jsonBody = express.json();
app.use((req, res, next) => (IMPORT_PATHS.includes(req.path) ? next() : jsonBody(req, res, next)));

// Routes: everything under /api needs a login, except /api/auth itself
app.use('/api/auth', authRoutes);
app.use('/api', requireAuth);
// The folders still to be confirmed (issue #284): nothing that reads or writes a film starts from the pages
const WITHOUT_FOLDERS = /^\/(users|access|system|servers|clients|logs)(\/|$)/;
app.use('/api', (req, res, next) => {
  if (!folders.pending || req.method === 'GET' || WITHOUT_FOLDERS.test(req.path)) return next();
  res.status(409).json({ error: 'Choose the folders first (Settings, Folders)' });
});
app.use('/api/users', userRoutes);
app.use('/api/access', accessRoutes);
app.use('/api/servers', serverRoutes);
// A file being joined for Dolby Vision 8.1 (issue #272) stays as it is until Dyadrr is done; one already published is only read
app.use('/api/uploads/:id', (req, res, next) => {
  if (req.method === 'GET') return next();
  discDv
    .holds(req.params.id)
    .then((held) => (held ? void res.status(409).json({ error: 'The file is being joined for Dolby Vision 8.1: wait for it to end, or stop it on the Merge page' }) : next()))
    .catch(next);
});
app.use('/api/uploads/:id/release', releaseRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/space', spaceRoutes);
app.use('/api/rips', ripRoutes);
app.use('/api/system/release', localReleaseRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/merge', mergeRoutes);
app.use('/api/source-torrents', sourceTorrentRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/publish', publishRoutes);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', queue: jobQueue.getQueueSize() });
});

// Errors not handled by the routes (e.g. malformed JSON): a fixed message, never
// the error's own text or a stack trace
const ERROR_MESSAGES: Record<string, string> = {
  'entity.parse.failed': 'Invalid JSON',
  'entity.too.large': 'Request too large',
};
app.use(
  (error: Error & { status?: number; type?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(error);
    const status = error.status && error.status < 500 ? error.status : 500;
    if (status === 500) logger.error(error, 'Request failed');
    const message = status === 500 ? 'Internal server error' : ERROR_MESSAGES[error.type ?? ''] ?? 'Bad request';
    res.status(status).json({ error: message });
  }
);

// WebSocket on /ws, for logged-in pages of this site only
const rejectUpgrade = (socket: Duplex, status: string) => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};

httpServer.on('upgrade', async (req, socket, head) => {
  // A client that drops the connection mid-check must not crash the process
  socket.on('error', () => socket.destroy());
  try {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/ws') {
      rejectUpgrade(socket, '404 Not Found');
      return;
    }
    if (isCrossSite(req.headers)) {
      rejectUpgrade(socket, '403 Forbidden');
      return;
    }
    const auth = await authenticate(req.headers);
    if (!auth || passwordChangeRequired(auth)) {
      rejectUpgrade(socket, '401 Unauthorized');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      socketUsers.set(ws, auth.user.id);
      wss.emit('connection', ws, req);
    });
  } catch (error) {
    logger.error(error, 'WebSocket upgrade failed');
    rejectUpgrade(socket, '500 Internal Server Error');
  }
});

// The user of each open socket
const socketUsers = new WeakMap<object, string>();

// Password changed, "sign out everywhere", a user disabled or deleted: their open sockets end
// too (the page then checks its session and shows the login); every socket after a reset
authEvents.on('revoked', (userId?: string) => {
  wss.clients.forEach((client) => {
    if (userId === undefined || socketUsers.get(client) === userId) client.close(4401, 'Session revoked');
  });
});

wss.on('connection', (ws, req: IncomingMessage) => {
  logger.debug({ clients: wss.clients.size }, 'WebSocket client connected');

  // Every 30s: ping, since reverse proxies and tunnels drop idle connections
  // (a client that missed the previous pong is gone), and check the session
  // again, since it may have expired or been revoked by `reset-auth`
  let alive = true;
  ws.on('pong', () => (alive = true));
  const heartbeat = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
    authenticate(req.headers)
      .then((auth) => {
        if (!auth) ws.close(4401, 'Session ended');
      })
      .catch(() => undefined);
  }, 30_000);

  ws.on('close', () => {
    clearInterval(heartbeat);
    logger.debug({ clients: wss.clients.size }, 'WebSocket client disconnected');
  });

  ws.on('error', (error) => {
    logger.error(error, 'WebSocket error');
  });
});

// Broadcast helper
export const broadcast = (message: Record<string, unknown>) => {
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      // WebSocket.OPEN
      client.send(JSON.stringify(message));
    }
  });
};

// JobQueue event listeners
jobQueue.on('progress', ({ uploadId, progress, bytes }) => {
  broadcast({
    type: 'progress',
    uploadId,
    progress,
    bytes: bytes.toString(),
  });
});

jobQueue.on('upload-started', ({ uploadId, serverId }) => {
  broadcast({
    type: 'upload-started',
    uploadId,
    serverId,
  });
});

jobQueue.on('upload-completed', ({ uploadId }) => {
  broadcast({
    type: 'upload-completed',
    uploadId,
  });
  void uploadCompleted(uploadId);
});

const uploadCompleted = async (uploadId: string) => {
  // Its name comes from a template: an episode, or a WEB-DL film (issue #237)
  const episode = await isWebDl(uploadId);
  // Uploaded: the source torrent can go; for a merged file, the ones of both its inputs. An
  // episode and a WEB-DL film have none (issue #236)
  if (!episode) {
    torrentCleanup
      .handleUploadCompleted(uploadId)
      .catch((error) => logger.error({ uploadId, error }, 'Torrent cleanup failed'));
  }
  // A joined file (issue #238): the two it was made of follow it
  else if (config.DELETE_AFTER_UPLOAD) {
    await deleteJoinedSources(uploadId).catch((error) => logger.error({ uploadId, error: (error as Error).message }, 'Failed to delete the joined versions'));
  }
  // On the server: the name to confirm (releaseAuto), then the tracker
  releaseManager
    .handleUploadCompleted(uploadId, episode)
    .catch((error) => logger.error({ uploadId, error }, 'Release setup failed'));
};

const deleteJoinedSources = async (uploadId: string) => {
  for (const id of [...(await seriesService.joinsOf(uploadId)), ...(await webFilms.joinsOf(uploadId))]) await doviJoins.deleteSources(id);
};

const isWebDl = async (uploadId: string) => {
  try {
    return (await seriesService.isEpisode(uploadId)) || (await webFilms.isWebFilm(uploadId));
  } catch (error) {
    logger.error({ uploadId, error: (error as Error).message }, 'Cannot tell whether an upload is a WEB-DL');
    return false;
  }
};

// The episodes of the series (issue #236) and the WEB-DL films (issue #237): their name comes from its template
releaseManager.setEpisodeName(
  async (upload, analysis, tag) =>
    (await seriesService.releaseName(upload.id, analysis, tag)) ??
    (await webFilms.releaseName(upload.id, analysis, tag, (await releaseVersionOf(upload)).version ?? ''))
);
releaseManager.setWebFilmId((uploadId) => webFilms.tmdbIdOf(uploadId));
webFilms.on('plan', () => broadcast({ type: 'publish-plan' }));
webFilms.on('paused', ({ uploadId }) => broadcast({ type: 'upload-paused', uploadId }));
webFilms.on('detected', (event) => broadcast({ type: 'upload-detected', ...event }));
webFilms.on('skipped', ({ uploadId }) => broadcast({ type: 'upload-skipped', uploadId }));
planService.on('dv', ({ tmdbId, disc }) =>
  (disc ? discDv.planChanged(tmdbId) : Promise.resolve())
    .then(() => webFilms.dvChanged(tmdbId))
    .catch((error) => logger.error({ tmdbId, error: (error as Error).message }, 'Failed to change how a film is joined'))
);
// The Dolby Vision of a WEB-DL into the UHD of a disc (issue #272)
webFilms.on('for-disc', ({ tmdbId }) =>
  discDv.match(tmdbId).catch((error) => logger.error({ tmdbId, error: (error as Error).message }, 'Failed to join a disc and a WEB-DL'))
);
discDv.on('changed', () => {
  broadcast({ type: 'dv-pairs' });
  broadcast({ type: 'publish-plan' });
});
discDv.on('held', ({ uploadId }) => broadcast({ type: 'upload-held', uploadId, kind: 'DV' }));
discDv.on('detected', (event) => broadcast({ type: 'upload-detected', ...event }));
discDv.on('go-on', ({ uploadId, filepath }) => void goOn(uploadId, filepath));
webFilms.on('rip', ({ uploadId, filepath }) => void goOn(uploadId, filepath));
seriesService.on('changed', () => broadcast({ type: 'publish-series' }));
seriesService.on('detected', (event) => broadcast({ type: 'upload-detected', ...event }));
seriesService.on('paused', ({ uploadId }) => broadcast({ type: 'upload-paused', uploadId }));
seriesService.on('failed', ({ uploadId }) => broadcast({ type: 'upload-failed', uploadId }));

// Rename and tracker command (see services/release): status changes refetch the
// upload, the output replaces the shown log
releaseManager.on('release-updated', ({ uploadId, releaseStatus, prompt, linked }) =>
  broadcast({ type: 'release-updated', uploadId, releaseStatus, prompt, linked })
);
// Released on a client's machine instead of uploaded: done, as after an upload, but the
// release goes on there (no new name asked)
releaseManager.on('released-locally', async ({ uploadId }) => {
  broadcast({ type: 'released-locally', uploadId });
  if (await isWebDl(uploadId)) return;
  torrentCleanup
    .handleUploadCompleted(uploadId)
    .catch((error) => logger.error({ uploadId, error }, 'Torrent cleanup failed'));
});
releaseManager.on('release-output', ({ uploadId, log }) => broadcast({ type: 'release-output', uploadId, log }));

torrentCleanup.on('torrent-updated', ({ uploadId, torrentStatus, byHand }) => {
  broadcast({
    type: 'torrent-updated',
    uploadId,
    torrentStatus,
    byHand,
  });
});
// A .torrent sent beforehand (the plan, a script, by hand) copied into its upload: nothing removed
sourceTorrents.on('torrent-updated', ({ uploadId, torrentStatus }) => {
  broadcast({ type: 'torrent-updated', uploadId, torrentStatus, byHand: true });
});

// Torrents paused or resumed for low disk space: the Clients page refetches
spaceGuard.on('client-updated', ({ clientId, paused, message, first }) => {
  broadcast({ type: 'client-updated', clientId, paused, message, first });
});

// Ultra-API restarts (by hand or automatic): the Servers page refetches
serverManager.on('api-restarting', ({ serverId, auto }) => broadcast({ type: 'server-api-restart', serverId, auto, running: true }));
serverManager.on('api-restarted', ({ serverId, ok, message, auto }) =>
  broadcast({ type: 'server-api-restart', serverId, auto, running: false, ok, message })
);

jobQueue.on('upload-failed', ({ uploadId }) => {
  broadcast({
    type: 'upload-failed',
    uploadId,
  });
});

jobQueue.on('upload-skipped', ({ uploadId }) => {
  broadcast({
    type: 'upload-skipped',
    uploadId,
  });
});

jobQueue.on('upload-cancelled', ({ uploadId }) => {
  broadcast({
    type: 'upload-cancelled',
    uploadId,
  });
});

// Merge pairs: the page refetches the pair, progress updates it in place
// ended: an analysis or a merge has just ended, and the browser says how (#200); every other
// change (a point saved, a file deleted, the merged file picked up) only refreshes the pair
mergePairs.on('pair-updated', ({ pairId, status, ended }) => broadcast({ type: 'merge-pair-updated', pairId, status, ended: ended === true }));
mergePairs.on('pair-removed', ({ pairId }) => broadcast({ type: 'merge-pair-removed', pairId }));
mergePairs.on('pair-progress', (event) => broadcast({ type: 'merge-pair-progress', ...event }));
mergePairs.on('upload-merged', ({ uploadId }) => broadcast({ type: 'upload-merged', uploadId }));
mergePairs.on('upload-renamed', ({ uploadId }) => broadcast({ type: 'upload-renamed', uploadId }));
// Held by hand: a merged file until uploaded (#172), the files of a merged pair analyzed again (#173)
mergePairs.on('upload-held', ({ uploadId }) => broadcast({ type: 'upload-held', uploadId, kind: 'MANUAL' }));
// Held by hand (an upload, or a file of a planned pair already there)
manualHolds.on('upload-held', ({ uploadId, kind }) => broadcast({ type: 'upload-held', uploadId, kind }));
// Planned pairs: the Merge page refetches them
twinFetcher.on('twin-fetch', (state) => broadcast({ type: 'twin-fetch', ...state }));
mergePlans.on('plan-updated', ({ planId, status }) => broadcast({ type: 'merge-plan-updated', planId, status }));
// The publishing module: whether its check runs, and how far it is (issue #205)
publish.on('status', (status) => broadcast({ type: 'publish-status', status }));
// The release plan changed (issue #206): the page reads it again
planService.on('changed', () => broadcast({ type: 'publish-plan' }));
mergePlans.on('plan-removed', ({ planId }) => broadcast({ type: 'merge-plan-removed', planId }));

// Ripper events: the page refetches the rip, progress updates it in place
// (status: UNPACKING or RIPPING, the step the progress is of)
ripper.on('rip-updated', ({ ripId, status }) => broadcast({ type: 'rip-updated', ripId, status }));
ripper.on('rip-progress', ({ ripId, progress, status }) => broadcast({ type: 'rip-progress', ripId, progress, status }));
// A held file ripped again (issue #184): it stays held, without its file until the rip is done
ripper.on('upload-ripped-again', ({ uploadId }) => broadcast({ type: 'upload-ripped-again', uploadId }));
ripper.setHeldRipAgain({
  blocked: async (upload) =>
    (await discDv.busy(upload.id)) ? 'The held file is being joined for Dolby Vision 8.1: wait for it to end, or stop it' : mergePairs.ripAgainBlocked(upload.id),
  start: async (upload, filmChanged) => {
    await discDv.forgetUpload(upload.id);
    await mergePairs.ripAgain(upload, filmChanged);
    // Another film (issue #189): its side of a planned pair waits for a file again
    if (filmChanged) await mergePlans.forgetUpload(upload.id);
  },
});

/**
 * What was decided by hand for a new file (issue #53), before any twin search: a side
 * of a planned pair, a file whose rip was marked "Hold for merge", or any file while
 * "Hold every new file" is on.
 */
const handHold = async (upload: Upload): Promise<{ decision: HoldDecision; planId?: string } | null> => {
  const planned = await mergePlans.claim(upload);
  if (planned) return planned;
  const rips = await db.getRipsByOutputFile(upload.filepath);
  if (rips.some((rip) => rip.holdForMerge)) return { decision: { kind: 'MANUAL', message: RIP_MESSAGE } };
  if (await manualHolds.getHoldAll()) return { decision: { kind: 'MANUAL', message: HOLD_ALL_MESSAGE } };
  return null;
};

/** Whether a file waits for the Dolby Vision of a WEB-DL, as its film of the plan says (issue #272). */
const waitsForDv = (uploadId: string): Promise<boolean> =>
  discDv.arrived(uploadId).catch((error: Error) => {
    logger.error({ uploadId, error: error.message }, 'Cannot tell whether a film waits for a Dolby Vision');
    return false;
  });

/** A merged file: held until uploaded by hand, or for a Dolby Vision. */
const holdMerged = async (uploadId: string): Promise<boolean> => (await waitsForDv(uploadId)) || mergePairs.holdMergedFile(uploadId);

/**
 * With merging on, holds the upload instead of queueing it: when it was decided by hand
 * (handHold), else when it has no Italian audio or a twin of the same film is around
 * (services/merge/hold.ts). `byHandOnly`: only the first of the two. True when held.
 */
const holdForMerge = async (uploadId: string, byHandOnly = false): Promise<boolean> => {
  if (!mergeActive()) return byHandOnly ? false : waitsForDv(uploadId);
  const upload = await db.getUploadById(uploadId);
  if (!upload) return false;
  // Held by hand while its media info was read
  if (upload.status === 'HELD') return true;
  const byHand = await handHold(upload).catch((error: Error) => {
    logger.error({ uploadId, error }, 'Hold by hand check failed');
    return null;
  });
  // The film of a disc that takes the Dolby Vision of a WEB-DL (issue #272): that WEB-DL is no twin
  if (!byHand && !byHandOnly && (await waitsForDv(uploadId))) return true;
  const hold: HoldDecision | null =
    byHand?.decision ??
    (byHandOnly ? null : await checkHold(upload).catch((error: Error) => {
      // Never uploaded for a search that failed: held, with the reason
      logger.error({ uploadId, error }, 'Merge twin search failed');
      return { kind: 'POSSIBLE_TWIN' as const, message: `Could not look for a twin: ${error.message}` };
    }));
  if (!hold) return false;
  await db.updateUpload(uploadId, {
    status: 'HELD',
    holdKind: hold.kind,
    holdMessage: hold.message,
    holdTwin: hold.twin ? JSON.stringify(hold.twin) : null,
  });
  logger.info({ uploadId, kind: hold.kind, message: hold.message }, 'Held for a merge');
  broadcast({ type: 'upload-held', uploadId, kind: hold.kind });
  // Its planned pair: created once the other file is there too
  if (byHand?.planId) {
    await mergePlans
      .pairIfArrived(byHand.planId)
      .catch((error) => logger.error({ uploadId, planId: byHand.planId, error }, 'Planned pair failed'));
  }
  return true;
};

// A film ready to go (issue #285): in the upload queue, or waiting for its name to be released here
filmReady.on('queued', ({ uploadId }) => broadcast({ type: 'upload-queued', uploadId, queueSize: jobQueue.getQueueSize() }));
filmReady.on('paused', ({ uploadId }) => broadcast({ type: 'upload-paused', uploadId }));

/** A film that is not a WEB-DL after all (issue #237): where the file of a rip goes. */
const goOn = async (uploadId: string, filepath: string) => {
  try {
    const upload = await db.getUploadById(uploadId);
    const merged = upload && (await mergePairs.isMergeOutput(upload.filepath));
    if (!(await (merged ? holdMerged(uploadId) : holdForMerge(uploadId)))) await filmReady.send(uploadId, filepath);
  } catch (error) {
    logger.error({ uploadId, error }, 'Failed to go on with a file');
    await db.updateUpload(uploadId, { status: 'FAILED', error: (error as Error).message }).catch(() => undefined);
    broadcast({ type: 'upload-failed', uploadId });
  }
};

/**
 * A WEB-DL film (issue #237) goes where its setting says: no Italian or twin is looked for, but
 * what was decided by hand (a planned pair, "Hold every new file") still holds it. True when the
 * file is one, and has gone its way.
 */
const webFilmArrived = async (uploadId: string, media: MediaInfo): Promise<boolean> => {
  const upload = await db.getUploadById(uploadId);
  if (!upload || !config.PUBLISH.ENABLED || (await db.getRipByOutputFile(upload.filepath))) return false;
  // Whatever goes wrong with its name, a file goes on as before
  const recognized = await webFilms.recognize(uploadId, upload.filename, media).catch((error: Error) => {
    logger.error({ uploadId, filename: upload.filename, error: error.message }, 'Cannot tell whether a file is a WEB-DL film');
    return false;
  });
  if (!recognized) return false;
  if (!(await holdForMerge(uploadId, true))) await webFilms.decide(uploadId);
  return true;
};

/**
 * A new .mkv to upload: one from the watch folder, or one unpacked from an
 * archive next to the downloads (its upload record is already created).
 */
const processFile = async (event: FileDetectedEvent, existingUploadId?: string) => {
  let uploadId: string | null = existingUploadId ?? null;
  try {
    logger.info(event, 'Processing detected file');

    // Joined by Dyadrr here (issue #238): it is taken once its join ended
    if (existingUploadId === undefined && (await doviJoins.isOutput(event.filepath))) return;

    // The new file of a held file ripped again (issue #184): back in the same upload, still held
    if (existingUploadId === undefined) {
      const held = await db.getUploadRippedAgain(event.filepath);
      if (held) {
        await fileRippedAgain(held.id, event);
        return;
      }
    }

    // Get file size
    const fileSize = BigInt(statSync(event.filepath).size);

    // Create upload record
    const upload =
      existingUploadId !== undefined
        ? { id: existingUploadId }
        : await db.createUpload({
            filename: event.filename,
            filepath: event.filepath,
            size: fileSize,
            status: 'PENDING',
          });
    uploadId = upload.id;

    // The rip is done (or the file is here): the source .torrent sent beforehand, if any
    await sourceTorrents
      .attachToNewUpload(upload.id)
      .catch((error) => logger.error({ uploadId: upload.id, error }, 'Failed to copy the source .torrent'));

    // Parse media info
    const mediaInfo = await mediaInfoParser.parseFile(event.filepath);

    // Update upload with media info
    await db.updateUpload(upload.id, {
      mediaInfo: JSON.stringify(mediaInfo),
      hasItalianAudio: mediaInfo.hasItalianAudio,
      hasItalianSubtitles: mediaInfo.hasItalianSubtitles,
    });

    logger.info(
      { uploadId: upload.id, mediaInfo, size: fileSize.toString() },
      'Upload created and media info stored'
    );

    // Broadcast to frontend via WebSocket
    broadcast({
      type: 'upload-detected',
      uploadId: upload.id,
      filename: event.filename,
      mediaInfo,
      size: fileSize.toString(),
    });

    // A merged file: held until uploaded by hand, or uploaded as it is (it would look like
    // the twin of its own inputs)
    const mergedFrom = await mergePairs.isMergeOutput(event.filepath);
    if (mergedFrom) {
      await mergePairs.setOutputUpload(mergedFrom.id, upload.id);
      if (await holdMerged(upload.id)) return;
    } else if (existingUploadId === undefined && (await webFilmArrived(upload.id, mediaInfo))) {
      return;
    } else if (await holdForMerge(upload.id)) {
      // Merging on: a file without Italian audio, or one with a twin around, waits for a merge
      return;
    }
    await filmReady.send(upload.id, event.filepath);
  } catch (error) {
    logger.error({ event, error }, 'Failed to process detected file');
    if (uploadId) {
      await db
        .updateUpload(uploadId, { status: 'FAILED', error: (error as Error).message })
        .catch(() => undefined);
      broadcast({ type: 'upload-failed', uploadId });
    }
  }
};

/**
 * The new file of a held file ripped again (issue #184): its media info read again, held as
 * before (no twin search: its twin is the one it was held for), its pairs analyzed again.
 */
const fileRippedAgain = async (uploadId: string, event: FileDetectedEvent) => {
  try {
    const mediaInfo = await mediaInfoParser.parseFile(event.filepath);
    await db.updateUpload(uploadId, {
      filename: event.filename,
      filepath: event.filepath,
      size: BigInt(statSync(event.filepath).size),
      mediaInfo: JSON.stringify(mediaInfo),
      hasItalianAudio: mediaInfo.hasItalianAudio,
      hasItalianSubtitles: mediaInfo.hasItalianSubtitles,
      ripAgainId: null,
      error: null,
    });
    logger.info({ uploadId, filepath: event.filepath }, 'Held file ripped again: its new file is here');
    broadcast({ type: 'upload-ripped-again', uploadId });
    const pairs = await mergePairs.fileRippedAgain(uploadId);
    if (pairs > 0) logger.info({ uploadId, pairs }, 'Pairs of a held file ripped again analyzed again');
    await discDv.backAgain(uploadId);
  } catch (error) {
    // Still held and waiting: the next start tries again (resumeRippedAgain)
    logger.error({ uploadId, event, error }, 'Failed to take back the file ripped again');
  }
};

/**
 * At the start: a held file ripped again whose new file was written while the backend was
 * down (the watcher takes the files already there for old ones) is taken back now.
 */
const resumeRippedAgain = async () => {
  for (const upload of await db.getUploadsRippedAgain()) {
    const rip = await db.getRipById(upload.ripAgainId!);
    if (rip?.status !== 'DONE' || !rip.outputFile || !existsSync(rip.outputFile)) continue;
    await fileRippedAgain(upload.id, { filepath: rip.outputFile, filename: path.basename(rip.outputFile) });
  }
};

fileWatcher.on('file-detected', (event: FileDetectedEvent) => processFile(event));
seriesWatcher?.on('file-detected', (event: FileDetectedEvent) => seriesService.arrived(event));
seriesWatcher?.on('error', (error) => logger.error(error, 'File watcher error'));
// A WEB-DL film in the same folder goes the way of the films (issue #284)
onFilm((event) => void processFile(event));
// The merge folder is Dyadrr's: whatever else is put there is left alone
mergeWatcher.on('file-detected', async (event: FileDetectedEvent) => {
  // Joined for Dolby Vision 8.1 (issue #272): it is taken once its join ended
  if (await doviJoins.isOutput(event.filepath).catch(() => false)) return;
  const pair = await mergePairs.isMergeOutput(event.filepath).catch((error) => logger.error({ ...event, error }, 'Failed to look for the pair of a merged file'));
  if (pair) await processFile(event);
  else if (pair === null) logger.info(event, 'A file in the merge folder is not a merged film: left alone');
});
mergeWatcher.on('error', (error) => logger.error(error, 'File watcher error'));
ripper.on('file-ready', ({ uploadId, filepath, filename }) => processFile({ filepath, filename }, uploadId));
// The rip of a planned merge is named after what it brings: "<film> ITA" or "<film> 2160p" (issue #112)
ripper.setFileLabel(async (rip, file) =>
  mergeActive() && (await mergePlans.plannedDownload(rip.downloadName)) ? fileLabel(await mediaInfoParser.parseFile(file)) : null
);

// Error handling
fileWatcher.on('error', (error) => {
  logger.error(error, 'File watcher error');
});

// MakeMKV on this machine (MAKEMKVCON_PATH, issue #198): its jobs run here instead of in the container
const localRunner = new LocalRunner({ key: makemkvKey });

// Graceful shutdown
const shutdown = async (signal: string) => {
  logger.info({ signal }, 'Received shutdown signal');

  try {
    // Stop accepting new jobs
    jobQueue.pause();

    // Close file watcher and the rip loop (a running rip goes on in the MakeMKV container)
    await fileWatcher.stop();
    await seriesWatcher?.stop();
    await mergeWatcher.stop();
    seriesService.stop();
    doviJoins.stop();
    ripper.stop();
    await localRunner.stop();
    // A running analysis goes on in the Dyadrr container, followed again at the next start
    mergePairs.stop();

    // Close SSH connections
    uploadManager.close();

    // Drop pending torrent removals (resumed at the next start)
    torrentCleanup.stop();
    // Tracker commands go on in tmux on the servers, followed again at the next start
    releaseManager.shutdown();
    spaceGuard.stop();
    // The check of the missing films stops; it catches up at the next start
    planService.stop();
    listo.stop();
    await publish.stop();
    logs.stop();
    // Close the browsers' WebSockets, or the HTTP server would wait for them
    wss.clients.forEach((client) => client.close(1001, 'Server shutting down'));

    // Close database
    await db.disconnect();

    // Close HTTP server
    httpServer.close(() => {
      logger.info('HTTP server closed');
      process.exit(0);
    });

    // Force exit after 30 seconds
    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 30000);
  } catch (error) {
    logger.error(error, 'Error during shutdown');
    process.exit(1);
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

/** Everything that reads or writes the films: at the start, or once the folders are confirmed (issue #284). */
const startWork = async () => {
  // Files still being read when the backend stopped: checked for a merge before they resume
  // (an episode goes where its series says, never through a merge)
  await seriesService.resumePending();
  for (const upload of await db.getUploadsByStatus('PENDING')) {
    if (!upload.mediaInfo) continue;
    if (await discDv.goOn(upload.id)) continue;
    if (await mergePairs.isMergeOutput(upload.filepath)) await holdMerged(upload.id);
    else if (!(await webFilmArrived(upload.id, JSON.parse(upload.mediaInfo) as MediaInfo))) await holdForMerge(upload.id);
  }

  // Held files ripped again whose new file came while the backend was down (issue #184)
  await resumeRippedAgain().catch((error) => logger.error({ error }, 'Failed to take back the files ripped again'));

  // Resume uploads left unfinished by a previous run
  await jobQueue.resumePending();
  await torrentCleanup.resumePending();
  await releaseManager.resumePending();

  // Start file watcher
  fileWatcher.start();
  if (config.MERGE.OUTPUT_DIR) mergeWatcher.start();

  // Rip film discs from the downloads folder (RIP_ENABLED)
  ripper.start();
  if (config.RIP.ENABLED && config.RIP.MAKEMKVCON_PATH) localRunner.start();

  // Follow the Dyadrr jobs of the merge pairs (also when merging was turned off since)
  mergePairs.start();
  doviJoins.start();
  // Merging on: whether the films released locally are found where they seed
  if (mergeActive()) await logSeedingState().catch((error) => logger.error({ error }, 'Release folder check failed'));

  // The publishing module (PUBLISH_ENABLED): the check of the missing films, in its worker thread
  await publish.start().catch((error) => logger.error({ error }, 'Publishing module failed to start'));
  // and the release plan, whose downloads are read from the clients
  if (publish.enabled()) {
    planService.start();
    // The lists on ListO follow the plan (issue #234)
    for (const [from, event] of [[planService, 'changed'], [seriesService, 'changed'], [webFilms, 'plan'], [jobQueue, 'upload-completed'], [releaseManager, 'release-updated'], [mergePairs, 'pair-updated']] as const) {
      from.on(event, () => listo.touch());
    }
    listo.start();
  }
  // and the series: the folder their episodes arrive in
  if (seriesWatcher) {
    seriesWatcher.start();
    seriesService.start();
  } else if (publish.enabled() && seriesProblem()) logger.warn(`Series: ${seriesProblem()}`);
};

/** The folders change from the Settings page (issue #284): what watches them stops and starts again. */
setFolderSwap(async (change) => {
  if (folders.pending) {
    await change();
    return;
  }
  if (twinFetcher.active) throw new FoldersError('A file is being copied into the watch folder: change the folders once it is done', 409);
  // Each one stops, the folders change once, and all start again
  const watchers = [fileWatcher, mergeWatcher, ...(seriesWatcher ? [seriesWatcher] : [])];
  await ripper.whileStill(() => watchers.reduce((swap, watcher) => () => watcher.restart(swap), change)());
}, startWork);

// Start server
const startServer = async () => {
  try {
    // The log history: the Dyadrr runner's log copied in, old days deleted
    logs.start();

    // Without an account everything is closed until it is created with this code
    if (!(await isConfigured())) ensureSetupCode();

    // Where the folders are, and the saved paths with them (issue #284)
    await folders.load();
    // The keys given in the Settings page (issue #198)
    await loadRipKeys();
    if (!folders.pending) await startWork();

    // Fetching the HTTPS certificate from Pangolin's host was removed (issue #105)
    if ((process.env.HTTPS_CERT_SSH_HOST || '').trim()) {
      logger.warn(
        'HTTPS_CERT_SSH_HOST is no longer supported: copy the certificate by hand (docs/en/deployment.md, "Built-in HTTPS"). The certificate already there is served until it expires'
      );
    }

    // Pause the torrents while a disk of this machine is low on space
    spaceGuard.start();

    // Start HTTP server
    httpServer.listen({ port: config.PORT, host: config.LISTEN_HOST }, () => {
      logger.info(
        { port: config.PORT, host: config.LISTEN_HOST, env: config.NODE_ENV },
        'Server started successfully'
      );
    });
  } catch (error) {
    logger.error(error, 'Failed to start server');
    process.exit(1);
  }
};

startServer();
