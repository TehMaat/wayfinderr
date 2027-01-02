import { EventEmitter } from 'events';
import { readdir, stat } from 'fs/promises';
import path from 'path';
import { TorrentClient, Upload } from '@prisma/client';
import logger from '../config/logger.js';
import { config } from '../config/index.js';
import { ownFolderOf } from './localFiles.js';
import { db } from './database.js';
import { describeError, getQbitClient, QbitTorrent } from './qbittorrent.js';
import { parseTorrent, TorrentFile, torrentTrackers, trackerHost } from './release/torrentFile.js';
import { isMeaningfulTitle, MatchName, parseName, titleSimilarity } from './nameMatch.js';
import { parseReleaseName } from './ripper/releaseName.js';
import { tmdbConfigured } from './ripper/tmdb.js';
import { filmByName } from './filmLookup.js';
import { sourceTorrents, torrentFileName } from './sourceTorrents.js';
import { releasedUploads, releaseOfTorrent } from './seeding.js';
import { isWithin } from './paths.js';

/**
 * Removes from qBittorrent the torrent an uploaded MKV was ripped from.
 *
 * The torrent is found exactly when the MKV comes from a rip of the downloads
 * folder (the torrent's top-level folder or file is the rip's download), else by
 * name: the MKV file and folder names against each finished torrent's name and,
 * with TMDB, every title of its film. A torrent is removed automatically only when
 * it is 100% the one: the rip's download, or a name match on the very same title
 * and year with no other torrent in sight; anything else is left to the user.
 *
 * The torrent of a release made by Wayfinderr (on a server, or locally on the machine of
 * a client: see seeding.ts) seeds for good: it is never a source torrent, and is never
 * removed, automatically or by hand.
 */

// Score needed to suggest a torrent in the UI (automatic removal needs a certain match)
export const SUGGEST_SCORE = 60;
// The runner-up must be this far behind, or the match is ambiguous
const MIN_LEAD = 15;
// Wait after the upload before removing: MakeMKV may still be ripping other titles
const REMOVE_DELAY_MS = 5 * 60 * 1000;
const RECHECK_MS = 2 * 60 * 1000;
// An MKV modified this recently means a rip is still running
const ACTIVITY_WINDOW_MS = 2 * 60 * 1000;
const TMDB_CONCURRENCY = 4;

// Rips of a download still to finish: its torrent must stay
const RIP_UNFINISHED = new Set(['WAITING', 'QUEUED', 'UNPACKING', 'SCANNING', 'RIPPING', 'JOINING', 'NEEDS_ATTENTION']);
// HELD: kept for a merge (services/merge), its torrent may still be needed
const UPLOAD_UNFINISHED = ['PENDING', 'QUEUED', 'UPLOADING', 'HELD', 'PAUSED'];
// A source .torrent given by hand: once the upload is on a server, or kept for (or done by) a merge
const TORRENT_FILE_STATUSES = ['COMPLETED', 'HELD', 'MERGED'];

export type TorrentStatus = 'NO_MATCH' | 'REVIEW' | 'WAITING' | 'REMOVED' | 'ERROR';

/** A .torrent given by hand that cannot be used, with the HTTP status to answer */
export class TorrentFileError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

interface TorrentTitles {
  titles: string[];
  year?: number;
  tmdbLabel?: string;
}

interface Candidate {
  client: TorrentClient;
  torrent: QbitTorrent;
  score: number;
  matched: string;
  // Both the MKV name and the torrent have a year, and they agree
  dated?: boolean;
  tmdbLabel?: string;
}

const splitPath = (value: string) => value.split(/[\\/]+/).filter(Boolean);

/** The torrent's entry in its save folder: its root folder, or its file for a single-file torrent */
export const topLevelName = (torrent: QbitTorrent): string => {
  const save = splitPath(torrent.save_path ?? '');
  const content = splitPath(torrent.content_path ?? '');
  const inSave = save.length > 0 && content.length > save.length && save.every((part, i) => part === content[i]);
  return (inSave ? content[save.length] : content.at(-1)) ?? torrent.name;
};

// Runs fn over items with at most `limit` calls in flight
export const mapLimit = async <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/** The MKV name and the folders it sits in (inside the one it arrived in) */
export const mkvNames = (filepath: string): MatchName[] => {
  const relativeDir = path.relative(ownFolderOf(filepath) ?? config.WATCH_DIR, path.dirname(filepath));
  const folders = relativeDir && !relativeDir.startsWith('..') && !path.isAbsolute(relativeDir) ? splitPath(relativeDir) : [];
  return [path.basename(filepath), ...folders.reverse()]
    .map(parseName)
    .filter((p) => isMeaningfulTitle(p.title));
};

export const scoreAgainst = (
  names: MatchName[],
  torrent: TorrentTitles
): { score: number; matched: string; dated: boolean } => {
  let best = { score: 0, matched: '', dated: false };
  for (const name of names) {
    if (name.year && torrent.year && Math.abs(name.year - torrent.year) > 1) continue;
    const dated = Boolean(name.year && torrent.year);
    for (const title of torrent.titles) {
      const score = titleSimilarity(name.title, title);
      // Same score: the name whose year confirms the film wins
      if (score > best.score || (score === best.score && dated && !best.dated)) best = { score, matched: title, dated };
    }
  }
  return best;
};

/** First .mkv in the watch folder, in the merge one or in the work folder, written in the last ACTIVITY_WINDOW_MS (a rip still running) */
const recentMkvActivity = async (): Promise<string | null> => {
  // The rips in progress are written in the work folder: in the watch folder, or next to it (DATA_DIR)
  const dirs = [config.WATCH_DIR, ...[config.MERGE.OUTPUT_DIR, config.RIP.WORK_DIR].filter((dir) => dir && !isWithin(config.WATCH_DIR, dir))];
  const now = Date.now();
  for (const dir of dirs) {
    try {
      const entries = await readdir(dir, { recursive: true });
      for (const entry of entries) {
        if (path.extname(entry).toLowerCase() !== '.mkv') continue;
        const info = await stat(path.join(dir, entry)).catch(() => null);
        if (info && now - info.mtimeMs < ACTIVITY_WINDOW_MS) return entry;
      }
    } catch (error) {
      logger.warn({ dir, error: (error as Error).message }, 'Cannot scan the watch folder for running rips');
    }
  }
  return null;
};

/** Whether the upload is the merged file of a pair (its sources are the pair's two inputs), or a disc's joined with a WEB-DL (issue #272) */
const isMergeOutput = async (uploadId: string): Promise<boolean> =>
  (await db.isDvOutput(uploadId)) ||
  (await db.getMergePairsByStatus(['MERGING', 'MERGED'])).some((p) => p.outputUploadId === uploadId);

/**
 * The inputs of a merged file, once it is done (on a server, or released locally): the
 * ones counted as done through the merge (MERGED). An input already on a server had its
 * torrent cleaned up after its own upload. Of a disc's joined with a WEB-DL (issue #272), the
 * disc's one, which may be a merged file itself: a WEB-DL has no source torrent.
 */
const mergedInputsOf = async (uploadId: string): Promise<Upload[]> => {
  const base = await db.getDvBaseOf(uploadId);
  if (base) {
    if (base.status !== 'MERGED') return [];
    return (await isMergeOutput(base.id)) ? mergedInputsOf(base.id) : [base];
  }
  const pair = (await db.getMergePairsByStatus(['MERGED'])).find((p) => p.outputUploadId === uploadId);
  if (!pair) return [];
  const inputs: Upload[] = [];
  for (const id of [pair.uploadAId, pair.uploadBId]) {
    const input = await db.getUploadById(id);
    if (input?.status === 'MERGED') inputs.push(input);
  }
  return inputs;
};

export class TorrentCleanup extends EventEmitter {
  // One pending removal per torrent hash
  private timers = new Map<string, NodeJS.Timeout>();

  /** All the names a torrent is known by: its own name, its folder/file name, and its TMDB titles */
  private async torrentTitles(torrent: QbitTorrent): Promise<TorrentTitles> {
    const parsed = [torrent.name, topLevelName(torrent)].map(parseName).filter((p) => isMeaningfulTitle(p.title));
    if (parsed.length === 0) return { titles: [] };

    const titles = new Set(parsed.map((p) => p.title));
    const year = parsed.find((p) => p.year)?.year;
    const film = await this.lookupFilm(torrent.name);
    film?.titles.forEach((t) => titles.add(t));

    return { titles: [...titles], year: year ?? film?.year, tmdbLabel: film?.label };
  }

  // The ripper's conservative TMDB match: a film only when exactly one has this title and year
  private lookupFilm(torrentName: string) {
    return filmByName(parseReleaseName(torrentName));
  }

  /** The torrent's tracker host: the working one, else the first real one of its list (null when unknown) */
  private async trackerOf(client: TorrentClient, torrent: QbitTorrent): Promise<string | null> {
    const working = trackerHost(torrent.tracker);
    if (working) return working;
    try {
      return (await getQbitClient(client).getTrackerUrls(torrent.hash)).map(trackerHost).find(Boolean) ?? null;
    } catch (error) {
      logger.warn({ hash: torrent.hash, error: describeError(error) }, 'Cannot read the torrent trackers');
      return null;
    }
  }

  private async setStatus(uploadId: string, data: {
    torrentStatus: TorrentStatus;
    torrentMessage: string;
    torrentClientId?: string | null;
    torrentHash?: string | null;
    torrentName?: string | null;
    torrentScore?: number | null;
    torrentTracker?: string | null;
    torrentFileName?: string | null;
    torrentFileData?: Buffer | null;
  }, byHand = false): Promise<void> {
    const hash = (h: string | null | undefined) => h?.toLowerCase() ?? null;
    let update: typeof data = data;
    let otherTorrent = false;
    const current = !byHand && data.torrentHash !== undefined ? await db.getUploadById(uploadId) : null;
    // With a .torrent kept, the upload's hash is the one of that file
    if (current?.torrentFileName) {
      if (data.torrentHash === null) {
        // No source torrent found in the clients: the .torrent still tells which one it is
        const { torrentHash: _hash, torrentName: _name, torrentTracker: _tracker, ...rest } = data;
        update = rest;
      } else if (hash(current.torrentHash) !== hash(data.torrentHash)) {
        // Matched to another torrent: the .torrent kept was not its own
        otherTorrent = true;
        update = { ...data, torrentFileName: null, torrentFileData: null };
      }
    }
    await db.updateUpload(uploadId, update);
    // That other torrent's .torrent, when it was sent beforehand
    if (otherTorrent) await sourceTorrents.attachByHash(uploadId, data.torrentHash);
    this.emit('torrent-updated', { uploadId, torrentStatus: data.torrentStatus, byHand });
  }

  private async setStatusForHash(
    hash: string,
    from: TorrentStatus[],
    torrentStatus: TorrentStatus,
    torrentMessage: string,
    extra: { torrentTracker?: string } = {}
  ) {
    const ids = await db.updateUploadsByTorrentHash(hash, from, { torrentStatus, torrentMessage, ...extra });
    ids.forEach((uploadId) => this.emit('torrent-updated', { uploadId, torrentStatus }));
  }

  /**
   * Called once an upload is done, on a server or released locally (COMPLETED): find
   * its torrent and schedule the removal. A merged file has no source torrent of its
   * own: the ones of its two inputs go instead (issue #141).
   */
  async handleUploadCompleted(uploadId: string): Promise<void> {
    const upload = await db.getUploadById(uploadId);
    if (!upload || upload.status !== 'COMPLETED') return;
    if (await isMergeOutput(uploadId)) {
      for (const input of await mergedInputsOf(uploadId)) await this.findTorrent(input);
      return;
    }
    await this.findTorrent(upload);
  }

  /** Matches the upload to its torrent; removal is scheduled only for a completed upload */
  private async findTorrent(upload: Upload): Promise<void> {
    const uploadId = upload.id;
    // Already handled (e.g. "check again" on a removed one)
    if (upload.torrentStatus === 'REMOVED') return;

    const clients = (await db.getActiveLocalClients());
    if (clients.length === 0) return;

    try {
      await this.matchAndSchedule(upload, clients);
    } catch (error) {
      logger.error({ uploadId, error: describeError(error) }, 'Torrent matching failed');
      await this.setStatus(uploadId, { torrentStatus: 'ERROR', torrentMessage: describeError(error) });
    }
  }

  private async matchAndSchedule(upload: Upload, clients: TorrentClient[]): Promise<void> {
    // Its .torrent was sent beforehand (the plan, a script, by hand): the source is that very torrent
    const sent = upload.torrentFileName ? await sourceTorrents.has(upload.torrentHash) : null;
    if (sent) {
      await this.matchSentTorrent(upload, clients, sent.infoHash, sent.origin);
      return;
    }

    const torrentsByClient: { client: TorrentClient; torrents: QbitTorrent[] }[] = [];
    const errors: string[] = [];
    // Releases seed for good (this file's own one, released locally, too): never a source
    const releases = await releasedUploads();
    for (const client of clients) {
      try {
        const torrents = await getQbitClient(client).getCompletedTorrents(client.category);
        torrentsByClient.push({ client, torrents: torrents.filter((t) => !this.releaseOf(t, client, releases)) });
      } catch (error) {
        errors.push(`${client.name}: ${describeError(error)}`);
      }
    }
    if (torrentsByClient.length === 0) {
      await this.setStatus(upload.id, { torrentStatus: 'ERROR', torrentMessage: `Client unreachable: ${errors.join('; ')}` });
      return;
    }

    // Ripped from the downloads folder: the torrent is the one holding that download
    const rip = await db.getRipByOutputFile(upload.filepath);
    if (rip) {
      const holders = torrentsByClient.flatMap(({ client, torrents }) =>
        torrents.filter((t) => topLevelName(t) === rip.downloadName).map((torrent) => ({ client, torrent }))
      );
      if (holders.length === 1) {
        const [{ client, torrent }] = holders;
        await this.matched(upload, { client, torrent, score: 100, matched: '' }, `Ripped from the download "${rip.downloadName}"`);
        return;
      }
      if (holders.length > 1) {
        await this.setStatus(upload.id, {
          torrentStatus: 'REVIEW',
          torrentMessage: `${holders.length} torrents hold the download "${rip.downloadName}". Check and remove it by hand.`,
          torrentClientId: holders[0].client.id,
          torrentHash: holders[0].torrent.hash,
          torrentName: holders[0].torrent.name,
          torrentScore: 100,
          torrentTracker: await this.trackerOf(holders[0].client, holders[0].torrent),
        });
        return;
      }
      // Not from a torrent in scope (other category, another client): try by name
    }

    const names = mkvNames(upload.filepath);
    if (names.length === 0) {
      await this.setStatus(upload.id, {
        torrentStatus: 'NO_MATCH',
        torrentMessage:
          'The file name does not say which movie it is (e.g. title_t00.mkv). Rename it, or rip into a folder named after the movie.',
      });
      return;
    }

    const candidates: Candidate[] = [];
    for (const { client, torrents } of torrentsByClient) {
      const scored = await mapLimit(torrents, TMDB_CONCURRENCY, async (torrent) => {
        const titles = await this.torrentTitles(torrent);
        return { client, torrent, tmdbLabel: titles.tmdbLabel, ...scoreAgainst(names, titles) };
      });
      candidates.push(...scored.filter((c) => c.score > 0));
    }

    candidates.sort((a, b) => b.score - a.score);
    const [best, second] = candidates;
    logger.info(
      {
        uploadId: upload.id,
        names: names.map((n) => n.title),
        top: candidates.slice(0, 3).map((c) => ({ name: c.torrent.name, score: c.score, matched: c.matched })),
      },
      'Torrent match computed'
    );

    if (!best || best.score < SUGGEST_SCORE) {
      await this.setStatus(upload.id, {
        torrentStatus: 'NO_MATCH',
        torrentMessage: `No finished torrent matches "${names[0].title}".${
          tmdbConfigured() ? '' : ' TMDB_API_KEY is not set, so only names in the same language can match.'
        }`,
        torrentClientId: null,
        torrentHash: null,
        torrentName: null,
        torrentScore: best?.score ?? null,
        torrentTracker: null,
      });
      return;
    }

    const via = best.tmdbLabel ? ` (TMDB: ${best.tmdbLabel})` : '';
    const suggestion = {
      torrentClientId: best.client.id,
      torrentHash: best.torrent.hash,
      torrentName: best.torrent.name,
      torrentScore: best.score,
      torrentTracker: await this.trackerOf(best.client, best.torrent),
    };

    if (second && second.score >= SUGGEST_SCORE && best.score - second.score < MIN_LEAD) {
      await this.setStatus(upload.id, {
        ...suggestion,
        torrentStatus: 'REVIEW',
        torrentMessage: `More than one torrent matches: "${best.torrent.name}" and "${second.torrent.name}". Check and remove it by hand.`,
      });
      return;
    }

    // Removed without asking only when 100% the one; else suggested
    const doubt =
      best.score < 100
        ? `Probable match on "${best.matched}"${via}: not the very same title, so not certain enough to remove it automatically.`
        : !best.dated
          ? `Same title as "${best.matched}"${via}, but the MKV or the torrent name has no year to rule out another film with that title, so it is not removed automatically.`
          : second && second.score >= SUGGEST_SCORE
            ? `Matched on "${best.matched}"${via}, but "${second.torrent.name}" matches too, so it is not removed automatically.`
            : null;
    if (doubt) {
      await this.setStatus(upload.id, { ...suggestion, torrentStatus: 'REVIEW', torrentMessage: `${doubt} Check and remove it by hand.` });
      return;
    }

    await this.matched(upload, best, `Matched on "${best.matched}"${via}`);
  }

  /** The source torrent known by its .torrent sent beforehand: looked for by hash in every client */
  private async matchSentTorrent(upload: Upload, clients: TorrentClient[], infoHash: string, origin: string | null): Promise<void> {
    const why = `Its .torrent was sent${origin ? ` by ${origin}` : ' beforehand'}`;
    const unreachable: string[] = [];
    for (const client of clients) {
      let torrent: QbitTorrent | null;
      try {
        torrent = await getQbitClient(client).getTorrent(infoHash);
      } catch (error) {
        unreachable.push(`${client.name} (${describeError(error)})`);
        continue;
      }
      if (torrent) {
        const release = this.releaseOf(torrent, client, await releasedUploads());
        if (release) {
          await this.setStatus(upload.id, {
            torrentStatus: 'NO_MATCH',
            torrentMessage: `${why}, but "${torrent.name}" in ${client.name} seeds the release of ${release.filename}: it is never removed.`,
            torrentClientId: null,
            torrentHash: null,
            torrentName: null,
            torrentScore: null,
          });
          return;
        }
        await this.matched(upload, { client, torrent, score: 100, matched: '' }, why);
        return;
      }
    }
    if (unreachable.length) {
      await this.setStatus(upload.id, {
        torrentStatus: 'ERROR',
        torrentMessage: `${why}: cannot tell whether it is still in a client, unreachable: ${unreachable.join('; ')}`,
      });
      return;
    }
    await this.setStatus(upload.id, {
      torrentStatus: 'REMOVED',
      torrentMessage: `${why}: in no download client.`,
      torrentClientId: null,
      torrentScore: 100,
    });
  }

  // A certain match: removal scheduled, or left to the user when automatic removal is off
  private async matched(upload: Upload, match: Candidate, why: string): Promise<void> {
    const data = {
      torrentClientId: match.client.id,
      torrentHash: match.torrent.hash,
      torrentName: match.torrent.name,
      torrentScore: match.score,
      torrentTracker: await this.trackerOf(match.client, match.torrent),
    };
    if (!match.client.autoRemove) {
      await this.setStatus(upload.id, {
        ...data,
        torrentStatus: 'REVIEW',
        torrentMessage: `${why}. Automatic removal is off for ${match.client.name}.`,
      });
      return;
    }
    // Looked up by hand while the upload runs: never removed without asking until it completes
    const current = await db.getUploadById(upload.id);
    if (current?.status !== 'COMPLETED' && current?.status !== 'MERGED') {
      await this.setStatus(upload.id, {
        ...data,
        torrentStatus: 'REVIEW',
        torrentMessage: `${why}. The upload is still running: remove it by hand, or it is removed automatically once the upload completes.`,
      });
      return;
    }
    await this.setStatus(upload.id, {
      ...data,
      torrentStatus: 'WAITING',
      torrentMessage: `${why}. Removal in ${REMOVE_DELAY_MS / 60000} minutes, once nothing of this download is still being ripped or uploaded.`,
    });
    this.schedule(match.torrent.hash, match.client.id, REMOVE_DELAY_MS);
  }

  private schedule(hash: string, clientId: string, delayMs: number): void {
    if (this.timers.has(hash)) return;
    const timer = setTimeout(() => {
      this.timers.delete(hash);
      this.tryRemove(hash, clientId).catch((error) =>
        logger.error({ hash, error: describeError(error) }, 'Scheduled torrent removal crashed')
      );
    }, delayMs);
    this.timers.set(hash, timer);
  }

  /** Why the torrent must stay for now: a rip or an upload of the same download still running */
  private async blocker(torrent: QbitTorrent): Promise<string | null> {
    // Rips of this download (a film can span several discs)
    const rips = await db.getRipsByDownloadName(topLevelName(torrent));
    if (rips.length > 0) {
      const ripping = rips.filter((r) => RIP_UNFINISHED.has(r.status));
      if (ripping.length) return `${ripping.length} more rip(s) of this download not finished (${ripping[0].status})`;
      for (const rip of rips) {
        const upload = rip.outputFile ? await db.getUploadByPath(rip.outputFile) : null;
        if (upload && UPLOAD_UNFINISHED.includes(upload.status)) {
          return `${upload.filename} ${upload.status === 'HELD' ? 'held for a merge' : 'still uploading'}`;
        }
      }
      return null;
    }

    // Matched by name: other MKVs of the same movie still to upload, or a rip being written
    const titles = await this.torrentTitles(torrent);
    const unfinished = (await Promise.all(UPLOAD_UNFINISHED.map((status) => db.getUploadsByStatus(status))))
      .flat()
      .filter((u) => scoreAgainst(mkvNames(u.filepath), titles).score >= SUGGEST_SCORE);
    if (unfinished.length) {
      const held = unfinished.filter((u) => u.status === 'HELD').length;
      return held === unfinished.length
        ? `${held} file(s) of this film held for a merge`
        : `${unfinished.length} more file(s) of this disc still uploading`;
    }

    const activeRip = await recentMkvActivity();
    return activeRip ? `MakeMKV is still writing ${activeRip}` : null;
  }

  // The upload a torrent is the release of (see seeding.ts)
  private releaseOf(torrent: QbitTorrent, client: TorrentClient, releases: Upload[]): Upload | null {
    return releaseOfTorrent({ hash: torrent.hash, name: torrent.name, topLevel: topLevelName(torrent) }, client.id, releases);
  }

  /** Removes the torrent unless a rip or another upload of the same download is still in progress */
  private async tryRemove(hash: string, clientId: string): Promise<void> {
    const client = await db.getTorrentClientById(clientId);
    if (!client || !client.enabled) {
      await this.setStatusForHash(hash, ['WAITING'], 'ERROR', 'The download client was removed or disabled');
      return;
    }

    try {
      const torrent = await getQbitClient(client).getTorrent(hash);
      if (!torrent) {
        await this.setStatusForHash(hash, ['WAITING'], 'REMOVED', `Already gone from ${client.name}`);
        return;
      }

      const release = this.releaseOf(torrent, client, await releasedUploads());
      if (release) {
        await this.setStatusForHash(hash, ['WAITING'], 'NO_MATCH', `"${torrent.name}" seeds the release of ${release.filename}: it is never removed`);
        return;
      }

      const reason = await this.blocker(torrent);
      if (reason) {
        await this.setStatusForHash(hash, ['WAITING'], 'WAITING', `Waiting: ${reason}. Next check in ${RECHECK_MS / 60000} minutes.`);
        this.schedule(hash, clientId, RECHECK_MS);
        return;
      }

      await this.remove(client, hash);
    } catch (error) {
      // Client down: keep the removal pending and retry later
      logger.warn({ hash, error: describeError(error) }, 'Torrent removal postponed');
      await this.setStatusForHash(hash, ['WAITING'], 'WAITING', `Waiting: ${client.name} unreachable (${describeError(error)}). Retrying.`);
      this.schedule(hash, clientId, RECHECK_MS);
    }
  }

  private async remove(client: TorrentClient, hash: string): Promise<void> {
    const qbit = getQbitClient(client);
    // Its tracker is kept with the hash: once removed, the client can no longer tell
    const torrent = await qbit.getTorrent(hash);
    // The last check before anything goes: a release's torrent and files stay, always
    const release = torrent ? this.releaseOf(torrent, client, await releasedUploads()) : null;
    if (torrent && release) throw new Error(`"${torrent.name}" seeds the release of ${release.filename}: it is never removed`);
    const tracker = torrent ? await this.trackerOf(client, torrent) : null;
    await qbit.deleteTorrent(hash, client.deleteFiles);
    if (await qbit.getTorrent(hash)) {
      throw new Error('qBittorrent did not remove the torrent');
    }
    const what = client.deleteFiles ? 'torrent and downloaded files' : 'torrent only, files kept';
    await this.setStatusForHash(
      hash,
      ['WAITING', 'REVIEW', 'ERROR'],
      'REMOVED',
      `Removed from ${client.name} (${what})`,
      tracker ? { torrentTracker: tracker } : {}
    );
  }

  /** "Remove now" from the UI: the user has checked the match */
  async removeNow(uploadId: string): Promise<Upload | null> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new Error('Upload not found');
    if (!upload.torrentHash || !upload.torrentClientId) throw new Error('No torrent matched to this upload');
    if (upload.torrentStatus === 'REMOVED') return upload;

    const client = await db.getTorrentClientById(upload.torrentClientId);
    if (!client) throw new Error('The download client was removed');

    const timer = this.timers.get(upload.torrentHash);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(upload.torrentHash);
    }
    await this.remove(client, upload.torrentHash);
    return db.getUploadById(uploadId);
  }

  /** "Check again" from the UI */
  async recheck(uploadId: string): Promise<Upload | null> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new Error('Upload not found');
    if (upload.status !== 'COMPLETED' && upload.status !== 'MERGED' && !UPLOAD_UNFINISHED.includes(upload.status)) {
      throw new Error('Only uploads in progress or completed are matched to a torrent');
    }
    if (await isMergeOutput(uploadId)) {
      throw new Error('A merged file has no source torrent of its own: its sources are the ones of its two inputs');
    }
    if ((await db.getActiveLocalClients()).length === 0) {
      throw new Error('No download client configured');
    }
    await this.findTorrent(upload);
    return db.getUploadById(uploadId);
  }

  /**
   * The source torrent's .torrent, given by hand: for torrents removed before their
   * tracker was kept. Its info hash tells which uploads it is for (with uploadId, that
   * upload, which may not know the hash yet). The file is kept with each upload, to
   * download again; the tracker host is read from it.
   */
  async addTorrentFile(
    data: Buffer,
    uploadId?: string,
    fileName?: string
  ): Promise<{ name: string; infoHash: string; tracker: string; uploadIds: string[] }> {
    let torrent: TorrentFile;
    try {
      torrent = parseTorrent(data);
    } catch {
      throw new TorrentFileError('Not a .torrent file', 400);
    }
    const { infoHash, name } = torrent;
    const tracker = torrentTrackers(data)[0];
    if (!tracker) throw new TorrentFileError(`"${name}" names no tracker`, 422);
    const file = { torrentFileName: torrentFileName(fileName, name), torrentFileData: data };

    if (uploadId) {
      const upload = await db.getUploadById(uploadId);
      if (!upload) throw new TorrentFileError('Upload not found', 404);
      if (await isMergeOutput(uploadId)) {
        throw new TorrentFileError('A merged file: add the .torrent on each of its two inputs', 409);
      }
      if (upload.torrentStatus !== 'REMOVED') return this.matchTorrentFile(upload, torrent, tracker, file);
      if (upload.torrentHash && upload.torrentHash.toLowerCase() !== infoHash) {
        throw new TorrentFileError(`Another torrent: "${name}" is ${infoHash}, the source torrent was ${upload.torrentHash}`, 409);
      }
      await db.updateUpload(uploadId, { torrentHash: infoHash, torrentName: upload.torrentName ?? name });
    }

    const uploadIds = await db.updateUploadsByTorrentHash(infoHash, ['REMOVED'], { torrentTracker: tracker, ...file });
    if (uploadIds.length === 0) throw new TorrentFileError(`No removed source torrent has the hash of "${name}" (${infoHash})`, 404);
    uploadIds.forEach((id) => this.emit('torrent-updated', { uploadId: id, torrentStatus: 'REMOVED', byHand: true }));
    logger.info({ infoHash, tracker, uploadIds }, 'Source torrent tracker added by hand');
    return { name, infoHash, tracker, uploadIds };
  }

  /**
   * The .torrent of a source torrent not removed yet (not found, or another match):
   * this upload's torrent from now on. Still in a client, it is left there to remove by
   * hand (never automatically); in none, it is gone already.
   */
  private async matchTorrentFile(
    upload: Upload,
    { infoHash, name }: TorrentFile,
    tracker: string,
    file: { torrentFileName: string; torrentFileData: Buffer }
  ): Promise<{ name: string; infoHash: string; tracker: string; uploadIds: string[] }> {
    if (!TORRENT_FILE_STATUSES.includes(upload.status)) {
      throw new TorrentFileError('Only once the upload has completed (or while held for a merge)', 409);
    }
    if (upload.torrentStatus === 'WAITING') {
      throw new TorrentFileError(`"${upload.torrentName}" is about to be removed: remove it now first, or wait`, 409);
    }

    const why = 'Added by hand from its .torrent';
    const fields = { torrentHash: infoHash, torrentName: name, torrentTracker: tracker, torrentScore: null, ...file };
    const unreachable: string[] = [];
    for (const client of (await db.getActiveLocalClients())) {
      try {
        if (!(await getQbitClient(client).getTorrent(infoHash))) continue;
      } catch (error) {
        unreachable.push(`${client.name} (${describeError(error)})`);
        continue;
      }
      await this.setStatus(upload.id, {
        ...fields,
        torrentClientId: client.id,
        torrentStatus: 'REVIEW',
        torrentMessage: `${why}: still in ${client.name}. Remove it by hand.`,
      }, true);
      logger.info({ uploadId: upload.id, infoHash, client: client.name }, 'Source torrent added by hand');
      return { name, infoHash, tracker, uploadIds: [upload.id] };
    }
    if (unreachable.length) {
      throw new TorrentFileError(`Cannot tell whether it is still in a client, unreachable: ${unreachable.join('; ')}`, 502);
    }

    await this.setStatus(upload.id, {
      ...fields,
      torrentClientId: null,
      torrentStatus: 'REMOVED',
      torrentMessage: `${why}: in no download client.`,
    }, true);
    logger.info({ uploadId: upload.id, infoHash }, 'Source torrent added by hand');
    return { name, infoHash, tracker, uploadIds: [upload.id] };
  }

  /** After a restart: pick up the removals that were waiting */
  async resumePending(): Promise<void> {
    for (const upload of await db.getUploadsByTorrentStatus('WAITING')) {
      if (upload.torrentHash && upload.torrentClientId) {
        this.schedule(upload.torrentHash, upload.torrentClientId, RECHECK_MS);
      }
    }
  }

  stop(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
  }
}

export const torrentCleanup = new TorrentCleanup();
