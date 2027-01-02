import { existsSync } from 'fs';
import path from 'path';
import express, { Router, Request, Response } from 'express';
import { db } from '../services/database.js';
import { jobQueue } from '../services/jobQueue.js';
import { torrentCleanup, TorrentFileError } from '../services/torrentCleanup.js';
import { describeError } from '../services/qbittorrent.js';
import { mediaInfoParser } from '../services/mediaInfo.js';
import { releaseManager, ReleaseError } from '../services/release/index.js';
import { mergePairs } from '../services/merge/pairs.js';
import { HoldError, MANUAL_MESSAGE, manualHolds } from '../services/merge/manual.js';
import { mergePlans } from '../services/merge/plans.js';
import { authOf } from '../middleware/security.js';
import { PlanError } from '../modules/publish/plan.js';
import { seriesService } from '../modules/publish/series.js';
import { discDv } from '../modules/publish/discDv.js';
import { webFilms } from '../modules/publish/webFilms.js';
import type { WebFilmView } from '../modules/publish/webFilmService.js';
import { packOf } from '../services/pack.js';
import { filmReady, waitsForName } from '../services/release/destination.js';
import { parseVersion } from '../services/release/version.js';
import { withReleaseVersion } from '../services/release/versionSources.js';
import { attachmentHeader } from '../services/merge/reportName.js';
import {
  canDownload,
  clipFileName,
  clipWindow,
  DownloadError,
  parseClipQuery,
  resolveDownload,
  startClip,
} from '../services/fileDownload.js';
import { FrameCache, FrameQueue, parseFrameQuery, readFrame } from '../services/frames.js';
import { parseRemoteTwin } from '../services/merge/remoteTwin.js';
import { FetchError, twinFetcher } from '../services/merge/twinFetch.js';
import { ripper } from '../services/ripper/index.js';
import logger from '../config/logger.js';
import { config } from '../config/index.js';
import { ownFolderOf, rm } from '../services/localFiles.js';

const router = Router();

// The folders an upload's file is downloaded from (issue #142): the ones the files arrive in, and the archives
// unpacked next to the downloads; never the release folder of a local release (it has its .torrent)
const downloadRoots = () => [
  config.WATCH_DIR,
  path.join(config.RIP.SOURCE_DIR, '.wayfinderr', 'unpack'),
  ...[config.SERIES.WATCH_DIR, config.MERGE.OUTPUT_DIR].filter(Boolean),
];
const downloadExcluded = () => [config.MERGE.SEEDING_DIR];

/**
 * A held file ripped again (issue #184): where its rip is (its status and why it stopped, null
 * when the rip is gone) and whether its disc is still in the downloads, so Retry can work.
 */
const ripAgainOf = async (ripId: string | null) => {
  if (!ripId) return null;
  const rip = await db.getRipById(ripId);
  return {
    ripId,
    ripStatus: rip?.status ?? null,
    reason: rip?.reason ?? null,
    discPresent: rip ? await ripper.sourcePresent(rip) : false,
  };
};

/**
 * An upload as the API returns it: its version, whether its file can be downloaded from here,
 * its twin on another machine with the copy of it, if any (issue #85), and its rip when it is
 * held and ripped again (issue #184)
 */
const asApi = async <T extends Parameters<typeof withReleaseVersion>[0]>(upload: T, episodes: Set<string>, web: Map<string, WebFilmView>) => ({
  ...(await withReleaseVersion(upload)),
  // A season pack (issue #244): its files, without what was read of each
  packFiles: undefined,
  pack: packOf(upload)?.map(({ name, size, code, italian }) => ({ name, size, code, italian })) ?? null,
  // An episode or a pack: no source torrent, and its TMDB id is the one of a series
  series: episodes.has(upload.id),
  // A film that arrived as a WEB-DL (issue #237): what its name says
  web: web.get(upload.id) ?? null,
  localFile: !packOf(upload) && (await canDownload(upload.filepath, downloadRoots(), downloadExcluded())),
  holdTwin: parseRemoteTwin(upload.holdTwin),
  twinFetch: twinFetcher.state(upload.id),
  ripAgain: await ripAgainOf(upload.ripAgainId),
});

// A held file ripped again has no file until its rip is done (issue #184)
const RIPPING_AGAIN = 'The file is being ripped again: wait for its rip to end';
const rippingAgain = (upload: { ripAgainId: string | null }, res: Response): boolean => {
  if (!upload.ripAgainId) return false;
  res.status(409).json({ error: RIPPING_AGAIN });
  return true;
};

// GET all uploads with pagination
router.get('/', async (req: Request, res: Response) => {
  try {
    const limit = Math.min(req.query.limit ? parseInt(req.query.limit as string) : 50, 1000);
    const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;

    const { uploads, total } = await db.getUploads(limit, offset);
    const ids = uploads.map((u) => u.id);
    const [episodes, web] = [await seriesService.episodesOf(ids), await webFilms.viewsOf(ids)];
    res.json({ uploads: await Promise.all(uploads.map((u) => asApi(u, episodes, web))), total, limit, offset });
  } catch (error) {
    logger.error(error, 'Failed to fetch uploads');
    res.status(500).json({ error: 'Failed to fetch uploads' });
  }
});

// GET counters for the dashboard and the filters
router.get('/stats', async (req: Request, res: Response) => {
  try {
    res.json({ ...(await db.getUploadStats()), queueSize: jobQueue.getQueueSize() });
  } catch (error) {
    logger.error(error, 'Failed to fetch upload stats');
    res.status(500).json({ error: 'Failed to fetch upload stats' });
  }
});

// GET upload by ID
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    res.json(await asApi(upload, await seriesService.episodesOf([upload.id]), await webFilms.viewsOf([upload.id])));
  } catch (error) {
    logger.error(error, 'Failed to fetch upload');
    res.status(500).json({ error: 'Failed to fetch upload' });
  }
});

// GET the file itself, while it is still on this machine (Range requests: a download resumes, a player seeks)
router.get('/:id/file', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (rippingAgain(upload, res)) return;
    const file = await resolveDownload(upload.filepath, downloadRoots(), downloadExcluded());
    if (!req.headers.range) logger.info({ uploadId: upload.id, filepath: file.path, size: file.size }, 'File download started');
    res.sendFile(
      file.path,
      { dotfiles: 'allow', headers: { 'Content-Disposition': attachmentHeader(upload.filename) } },
      (error?: NodeJS.ErrnoException) => {
        // The browser stopped the download, or asked for a range already sent: nothing to answer
        if (!error || res.headersSent || error.code === 'ECONNABORTED' || error.code === 'ECONNRESET') return;
        logger.warn({ uploadId: upload.id, error: error.message }, 'File download failed');
        res.status(404).json({ error: 'The file is no longer on this machine' });
      },
    );
  } catch (error) {
    if (error instanceof DownloadError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ uploadId: req.params.id, error }, 'Failed to send the file');
    res.status(500).json({ error: 'Failed to send the file' });
  }
});

// Clips being cut now: a few at a time (the start and the end of both files of a pair), so the
// disk keeps up with the uploads and Dyadrr
const MAX_CLIPS = 4;
let clipsRunning = 0;

// GET a clip of the file, cut without re-encoding (?from=start|end|<seconds>&minutes=<1-30>)
router.get('/:id/clip', async (req: Request, res: Response) => {
  const clip = parseClipQuery(req.query);
  if (typeof clip === 'string') {
    res.status(400).json({ error: clip });
    return;
  }
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (rippingAgain(upload, res)) return;
    const file = await resolveDownload(upload.filepath, downloadRoots(), downloadExcluded());
    if (clipsRunning >= MAX_CLIPS) {
      res.status(429).json({ error: `${MAX_CLIPS} clips are being cut already: try again when one has finished` });
      return;
    }
    // The film's length: from its media info, else read now
    let duration: number | null = null;
    try {
      duration = upload.mediaInfo ? (JSON.parse(upload.mediaInfo).container?.duration ?? null) : null;
    } catch {
      duration = null;
    }
    if (duration === null) duration = (await mediaInfoParser.parseFile(file.path).catch(() => null))?.container?.duration ?? null;
    const { start, length } = clipWindow(clip, duration);

    clipsRunning++;
    const cut = startClip(config.RIP.FFMPEG_PATH, file.path, start, length);
    const name = clipFileName(upload.filename, start, length);
    logger.info({ uploadId: upload.id, filepath: file.path, start, length }, 'Clip download started');
    let sent = 0;
    // The browser went away before the end: ffmpeg stops
    res.on('close', () => {
      if (!res.writableEnded) cut.stop();
    });
    // The headers go with the first bytes: an ffmpeg that fails at once still gets an error answer
    cut.stdout.once('data', () => {
      res.status(200).set({ 'Content-Type': 'video/x-matroska', 'Content-Disposition': attachmentHeader(name) });
    });
    cut.stdout.on('data', (chunk: Buffer) => {
      sent += chunk.length;
    });
    cut.stdout.pipe(res, { end: false });
    const failure = await cut.done;
    clipsRunning--;
    if (!res.headersSent) {
      // Nothing written: ffmpeg failed, or found nothing there (a file shorter than its media info says)
      logger.warn({ uploadId: upload.id, failure }, 'Clip failed');
      res.status(500).json({ error: failure ? `The clip could not be cut: ${failure}` : 'The clip came out empty' });
      return;
    }
    if (failure) logger.warn({ uploadId: upload.id, failure, sent }, 'Clip stopped');
    else logger.info({ uploadId: upload.id, sent }, 'Clip sent');
    res.end();
  } catch (error) {
    if (error instanceof DownloadError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ uploadId: req.params.id, error }, 'Failed to cut the clip');
    if (!res.headersSent) res.status(500).json({ error: 'Failed to cut the clip' });
  }
});

// Frames read now, a few at a time, and those already read (issue #152)
const frameQueue = new FrameQueue();
const frameCache = new FrameCache();

// GET one frame of the film as a JPEG (?at=<seconds>&width=<64-640>&key=1), read without touching the file
// The twin of a held file on another machine (issue #85): GET what fetching it would do, looked
// at again now; POST fetch starts the copy into the watch folder; DELETE fetch stops it
const fetchFail = (res: Response, error: unknown, what: string) => {
  if (error instanceof FetchError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  logger.error({ error }, `Failed to ${what}`);
  res.status(500).json({ error: `Failed to ${what}` });
};

router.get('/:id/twin', async (req: Request, res: Response) => {
  try {
    res.json(await twinFetcher.plan(req.params.id));
  } catch (error) {
    fetchFail(res, error, 'look at the twin');
  }
});

router.post('/:id/twin/fetch', async (req: Request, res: Response) => {
  try {
    res.status(202).json(await twinFetcher.start(req.params.id));
  } catch (error) {
    fetchFail(res, error, 'fetch the twin');
  }
});

router.delete('/:id/twin/fetch', async (req: Request, res: Response) => {
  try {
    const state = await twinFetcher.cancel(req.params.id);
    if (!state) {
      res.status(404).json({ error: 'The twin is not being fetched' });
      return;
    }
    res.json(state);
  } catch (error) {
    fetchFail(res, error, 'stop fetching the twin');
  }
});

router.get('/:id/frame', async (req: Request, res: Response) => {
  const frame = parseFrameQuery(req.query);
  if (typeof frame === 'string') {
    res.status(400).json({ error: frame });
    return;
  }
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (rippingAgain(upload, res)) return;
    const file = await resolveDownload(upload.filepath, downloadRoots(), downloadExcluded());
    let media: { container?: { duration?: number | null }; videoTracks?: { hdr?: string | null }[] } | null = null;
    try {
      media = upload.mediaInfo ? JSON.parse(upload.mediaInfo) : null;
    } catch {
      media = null;
    }
    const duration = media?.container?.duration ?? null;
    if (duration !== null && frame.at >= duration) {
      res.status(400).json({ error: 'The frame is after the end of the film' });
      return;
    }
    const send = (jpeg: Buffer) =>
      res.status(200).set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }).send(jpeg);
    const key = await frameCache.key(file.path, frame);
    const cached = await frameCache.get(key);
    if (cached) {
      send(cached);
      return;
    }
    const hdr = Boolean(media?.videoTracks?.[0]?.hdr);
    const jpeg = await frameQueue.run(() => readFrame(config.RIP.FFMPEG_PATH, file.path, frame, hdr));
    if (jpeg === null) {
      res.status(429).json({ error: 'Too many frames are being read: try again in a moment' });
      return;
    }
    await frameCache.put(key, jpeg).catch((error) => logger.warn({ uploadId: upload.id, error }, 'Frame not cached'));
    send(jpeg);
  } catch (error) {
    if (error instanceof DownloadError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.warn({ uploadId: req.params.id, error: error instanceof Error ? error.message : error }, 'Failed to read the frame');
    if (!res.headersSent) res.status(500).json({ error: `The frame could not be read: ${error instanceof Error ? error.message : 'unknown error'}` });
  }
});

// PUT the version its release name starts from ({ version }: a string, "" none, null back to its rip,
// source .torrent or merge plan)
router.put('/:id/version', async (req: Request, res: Response) => {
  const version = parseVersion(req.body?.version);
  if (version === undefined) {
    res.status(400).json({ error: 'version must be a string ("" none) or null' });
    return;
  }
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    await db.updateUpload(upload.id, { version });
    logger.info({ uploadId: upload.id, version }, 'Upload version set');
    res.json(await withReleaseVersion((await db.getUploadById(upload.id))!));
  } catch (error) {
    logger.error(error, 'Failed to set the version');
    res.status(500).json({ error: 'Failed to set the version' });
  }
});

// POST retry upload
router.post('/:id/retry', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }

    if (upload.status !== 'FAILED' && upload.status !== 'SKIPPED' && upload.status !== 'CANCELLED') {
      res.status(409).json({ error: `Upload is ${upload.status}, cannot retry` });
      return;
    }

    if (await mergePairs.uploadBusy(upload.id)) {
      res.status(409).json({ error: 'Dyadrr is analyzing this file in a pair: stop it first' });
      return;
    }

    // The files of a pack that came to nothing may be in a new one by now (issue #244)
    if (await seriesService.replaced(upload.id)) {
      res.status(409).json({ error: 'Another upload took the place of this pack' });
      return;
    }

    // Reset upload state and put it back in the queue
    await db.updateUpload(req.params.id, {
      progress: 0,
      progressBytes: 0n,
      currentRetryCount: 0,
      error: null,
    });
    await jobQueue.enqueueUpload({ uploadId: upload.id, filepath: upload.filepath });

    res.json(await db.getUploadById(upload.id));
  } catch (error) {
    logger.error(error, 'Failed to retry upload');
    res.status(500).json({ error: 'Failed to retry upload' });
  }
});

// POST stop a queued or running upload (the partial remote file is removed)
router.post('/:id/cancel', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }

    if (upload.status !== 'QUEUED' && upload.status !== 'UPLOADING') {
      res.status(409).json({ error: `Upload is ${upload.status}, cannot stop` });
      return;
    }

    await jobQueue.cancelUpload(upload.id);

    // CANCELLED, or COMPLETED if the transfer finished before it could be stopped
    res.json(await db.getUploadById(upload.id));
  } catch (error) {
    logger.error(error, 'Failed to stop upload');
    res.status(500).json({ error: 'Failed to stop upload' });
  }
});

// POST read the file's media info again (uploads probed before the video and
// container details were stored): from the local file, else from its copy on the server
router.post('/:id/media', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (rippingAgain(upload, res)) return;
    if (packOf(upload)) {
      res.status(409).json({ error: 'The media info of a pack is read once, before it goes' });
      return;
    }
    if (!existsSync(upload.filepath)) {
      if (upload.status !== 'COMPLETED') {
        res.status(409).json({ error: 'The local file is no longer there' });
        return;
      }
      res.json(await releaseManager.reprobe(upload.id));
      return;
    }

    const mediaInfo = await mediaInfoParser.parseFile(upload.filepath);
    await db.updateUpload(upload.id, {
      mediaInfo: JSON.stringify(mediaInfo),
      hasItalianAudio: mediaInfo.hasItalianAudio,
      hasItalianSubtitles: mediaInfo.hasItalianSubtitles,
    });
    res.json(await db.getUploadById(upload.id));
  } catch (error) {
    if (error instanceof ReleaseError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.warn({ uploadId: req.params.id, error }, 'Failed to read media info again');
    res.status(500).json({ error: 'Failed to read the media info' });
  }
});

// POST match the upload to its torrent again (e.g. after adding a client or the TMDB key)
router.post('/:id/torrent/check', async (req: Request, res: Response) => {
  try {
    res.json(await torrentCleanup.recheck(req.params.id));
  } catch (error) {
    logger.warn({ uploadId: req.params.id, err: describeError(error) }, 'Matching the upload to its torrent again failed');
    res.status(409).json({ error: describeError(error) });
  }
});

// POST remove the matched torrent from the client now
router.post('/:id/torrent/remove', async (req: Request, res: Response) => {
  try {
    res.json(await torrentCleanup.removeNow(req.params.id));
  } catch (error) {
    logger.warn({ uploadId: req.params.id, error: describeError(error) }, 'Manual torrent removal failed');
    res.status(502).json({ error: describeError(error) });
  }
});

// The source torrent's .torrent given by hand (removed before its tracker was kept):
// the body is the file itself, its name in ?name=; with an upload id, for that upload,
// else for every removed source torrent with its info hash
const torrentBody = express.raw({ type: 'application/x-bittorrent', limit: '10mb' });
const addTorrentFile = async (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(415).json({ error: 'Send the .torrent file as application/x-bittorrent' });
    return;
  }
  try {
    const name = typeof req.query.name === 'string' ? req.query.name : undefined;
    const added = await torrentCleanup.addTorrentFile(req.body, req.params.id, name);
    res.json(req.params.id ? await db.getUploadById(req.params.id) : added);
  } catch (error) {
    if (error instanceof TorrentFileError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ uploadId: req.params.id, error }, 'Failed to add the source .torrent');
    res.status(500).json({ error: 'Failed to add the source .torrent' });
  }
};
router.post('/torrent-file', torrentBody, addTorrentFile);
router.post('/:id/torrent/file', torrentBody, addTorrentFile);

// GET the source torrent's .torrent added by hand
router.get('/:id/torrent/file', async (req: Request, res: Response) => {
  try {
    const torrent = await db.getSourceTorrentFile(req.params.id);
    if (!torrent) {
      res.status(404).json({ error: 'No source .torrent stored for this upload' });
      return;
    }
    res.attachment(torrent.name).type('application/x-bittorrent').send(torrent.data);
  } catch (error) {
    logger.error({ uploadId: req.params.id, error }, 'Failed to send the source .torrent');
    res.status(500).json({ error: 'Failed to send the source .torrent' });
  }
});

const webDl = (work: (req: Request, res: Response) => Promise<unknown>, what: string) => async (req: Request, res: Response) => {
  try {
    await work(req, res);
    res.json(await db.getUploadById(req.params.id));
  } catch (error) {
    if (error instanceof PlanError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ uploadId: req.params.id, error }, `Failed to ${what}`);
    res.status(500).json({ error: `Failed to ${what}` });
  }
};

// POST upload an episode of the plan (issue #236) or a WEB-DL film (issue #237) that is paused; released on this machine instead: /release?local=1
router.post(
  '/:id/paused/upload',
  webDl(async ({ params: { id } }) => {
    // A film that waits for its name to be released here (issue #285)
    const upload = await db.getUploadById(id);
    if (upload && waitsForName(upload) && !(await webFilms.isWebFilm(id)) && !(await seriesService.isEpisode(id))) return filmReady.uploadPaused(upload);
    return (await webFilms.isWebFilm(id)) ? webFilms.upload(id) : seriesService.upload(id);
  }, 'upload the paused file')
);

// PUT the service of a WEB-DL film: { service } (a name or a tag of the table)
router.put('/:id/web', webDl((req) => webFilms.setService(req.params.id, req.body?.service), 'set the service'));

// POST the two versions of a film are sent to Dyadrr again, to be joined for Dolby Vision 8.1 (issue #238)
router.post('/:id/web/join', webDl((req) => webFilms.retryJoin(req.params.id), 'join the film again'));

// POST the answer for a film in Dolby Vision profile 5 (issue #286): { wait } (true: its HDR10 version is waited for, to join the two; false: it goes on as it is)
router.post('/:id/web/dv5', webDl((req, res) => webFilms.answerDv5(req.params.id, req.body?.wait, authOf(res).user.id), 'answer for the film'));

// DELETE a paused film is not a WEB-DL: it goes on as the file of a rip
router.delete('/:id/web', webDl((req) => webFilms.notWebDl(req.params.id), 'go on with the file'));

// POST hold for a merge by hand a file not on a server yet (PENDING, QUEUED, FAILED, SKIPPED,
// CANCELLED): out of the upload queue, then HELD with holdKind MANUAL
router.post('/:id/hold', async (req: Request, res: Response) => {
  try {
    res.json(await manualHolds.hold(req.params.id, { kind: 'MANUAL', message: MANUAL_MESSAGE }));
  } catch (error) {
    if (error instanceof HoldError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ uploadId: req.params.id, error }, 'Failed to hold a file for a merge');
    res.status(500).json({ error: 'Failed to hold the file' });
  }
});

// POST upload a file held for a merge as it is (the server's media policy still applies)
router.post('/:id/hold/upload', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (rippingAgain(upload, res)) return;
    if (upload.status !== 'HELD') {
      res.status(409).json({ error: `Upload is ${upload.status}, not held for a merge` });
      return;
    }
    if (await mergePairs.uploadBusy(upload.id)) {
      res.status(409).json({ error: 'Dyadrr is analyzing this file in a pair: stop it first' });
      return;
    }
    // Its twin on another machine is no longer needed: a copy running stops (issue #85)
    await twinFetcher.cancel(upload.id);
    await db.updateUpload(upload.id, { holdKind: null, holdMessage: null, holdTwin: null });
    // Where the films go (issue #285): on a server, or released here once its name is confirmed
    await filmReady.send(upload.id, upload.filepath);
    res.json(await db.getUploadById(upload.id));
  } catch (error) {
    logger.error(error, 'Failed to upload a held file');
    res.status(500).json({ error: 'Failed to upload the held file' });
  }
});

// POST delete a file held for a merge: the file in the watch folder, and its record
router.post('/:id/hold/delete', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (upload.status !== 'HELD') {
      res.status(409).json({ error: `Upload is ${upload.status}, not held for a merge` });
      return;
    }
    if (await mergePairs.uploadBusy(upload.id)) {
      res.status(409).json({ error: 'Dyadrr is analyzing this file in a pair: stop it first' });
      return;
    }
    // Only a file of the folders they arrive in: one unpacked next to the downloads is
    // deleted by the ripper once its record is gone
    // A copy of its twin running stops, what it wrote goes (issue #85)
    await twinFetcher.cancel(upload.id);
    if (ownFolderOf(upload.filepath)) {
      await rm(upload.filepath, { force: true });
    }
    await db.deleteUpload(upload.id);
    // A file of a planned pair: its side waits for a file again
    await mergePlans.forgetUpload(upload.id);
    await discDv.forgetUpload(upload.id);
    // Its pairs still to act on (refused, failed, stopped, ready) go with it
    const pairsRemoved = await mergePairs.forgetUpload(upload.id);
    logger.info({ uploadId: upload.id, filepath: upload.filepath, pairsRemoved }, 'Held file deleted');
    res.json({ ok: true });
  } catch (error) {
    logger.error(error, 'Failed to delete a held file');
    res.status(500).json({ error: 'Failed to delete the held file' });
  }
});

// DELETE upload record (history only, the file is not touched)
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const upload = await db.getUploadById(req.params.id);
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (upload.status === 'QUEUED' || upload.status === 'UPLOADING') {
      res.status(409).json({ error: `Upload is ${upload.status}, cannot delete` });
      return;
    }
    // Its file would stay in the watch folder, never picked up again
    if (upload.status === 'HELD') {
      res.status(409).json({ error: 'The file is held for a merge: upload it as it is, or delete the file' });
      return;
    }
    if (releaseManager.isActive(upload)) {
      res.status(409).json({ error: 'The tracker upload is still running, stop it first' });
      return;
    }
    await db.deleteUpload(upload.id);
    await discDv.forgetUpload(upload.id);
    res.json({ ok: true });
  } catch (error) {
    logger.error(error, 'Failed to delete upload');
    res.status(500).json({ error: 'Failed to delete upload' });
  }
});

export default router;
