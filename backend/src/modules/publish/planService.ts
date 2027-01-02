/**
 * The release plan in the main thread (issue #206): what the Plan page reads and does. A film's
 * phases come from the tables that already hold them, never copied: its .torrent files are
 * SourceTorrent rows, their downloads are read from the clients, the rips by download name, the
 * pair of a merge is a MergePlan, the uploads carry the info hash, and the tracker is the user's
 * uploads as the worker thread last read them from the tracker. The searches on Prowlarr run in the worker.
 */
import { EventEmitter } from 'events';
import { MergePlan, PublishPlanTorrent, TorrentClient, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { db } from '../../services/database.js';
import { mergeActive } from '../../services/merge/index.js';
import { MergeError } from '../../services/merge/pairs.js';
import { mergePlans } from '../../services/merge/plans.js';
import { describeError, getQbitClient } from '../../services/qbittorrent.js';
import { followSource } from '../../services/release/versionSources.js';
import { SourceTorrentError, sourceTorrents, torrentFileName } from '../../services/sourceTorrents.js';
import { annotatePlan, AnnotatedBest, annotateUploads, Disc, filmKey } from './best.js';
import { discDv } from './discDv.js';
import { doviJoins } from './dovi.js';
import { dv5Question, isToJoin, joinView } from './doviJoins.js';
import { Group, KIND_LIST, KIND_SAGA } from './gaps.js';
import {
  FROM_WEB_DL,
  MAX_PLAN_BULK,
  mergeHashes,
  parseFilmQuery,
  PLAN_DONE,
  PlanEntryWithTorrents,
  PlanError,
  PlanMovie,
  PlanStore,
  suggestedVersion,
} from './plan.js';
import { bestResolutions, discsOfRow, discSearchView, readTracker, startDiscSearch, TrackerSnapshot } from './planData.js';
import { type Linked, linkedTo, othersOf } from './planLinks.js';
import { importPlan, PlanImport } from './planImport.js';
import { laddersOf, ladderText } from './ladder.js';
import { ProwlarrClient } from './prowlarr.js';
import { isMovie, qualityOf, releaseShownTitle, releaseYear } from './release.js';
import { publish } from './service.js';
import { PrismaGapStore } from './store.js';
import { readSettings } from './settings.js';
import { movieImdb, TmdbClient, TmdbNotFoundError } from './tmdb.js';
import { planWebhook } from './webhook.js';

/** How often the downloads of the plan's .torrent files are read from the clients. */
const DOWNLOADS_EVERY_MS = 60_000;
/** The largest .torrent file taken. */
export const MAX_TORRENT_FILE = 10 * 2 ** 20;
const MAX_LABEL = 100;
const SEND_KEY = 'publish_plan_send';

export interface PlanDownload {
  clientId: string;
  clientName: string;
  state: string;
  /** 0 to 1. */
  progress: number;
  /** Bytes per second. */
  speed: number;
}

/** Where the .torrent files go by default ("Send always to … without asking"). */
export interface SendDefaults {
  clientId: string | null;
  category: string;
  tags: string[];
  savePath: string;
  /** Send to clientId at once, without the dialog. */
  always: boolean;
}

const NO_DEFAULTS: SendDefaults = { clientId: null, category: '', tags: [], savePath: '', always: false };

const tagsOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map((t) => String(t).trim())
    .filter((t) => t && !t.includes(','))
    .slice(0, 10);

/** The role of a .torrent in a merge, as the Merge page names the two files. */
export const labelOf = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, MAX_LABEL);
  return s || null;
};

const movieOf = (m: Awaited<ReturnType<TmdbClient['movie']>>): PlanMovie => ({
  tmdbId: m.id,
  imdbId: movieImdb(m),
  title: m.title,
  originalTitle: m.original_title ?? '',
  releaseDate: m.release_date ?? '',
  posterPath: m.poster_path ?? '',
});

const uploadView = (u: Pick<Upload, 'id' | 'filename' | 'releaseName' | 'status' | 'progress'>, server: string | undefined) => ({
  id: u.id,
  filename: u.releaseName ?? u.filename,
  status: u.status,
  progress: u.progress,
  server: server ?? null,
});

/** A WEB-DL joined into another file (issue #238), or left out for another one. */
const LEFT_OUT = ['MERGED', 'SKIPPED'];

class PlanService extends EventEmitter {
  readonly store = new PlanStore(db.client);
  private downloads = new Map<string, PlanDownload[]>();
  private downloadsAt: Date | null = null;
  private downloadProblems: string[] = [];
  /** The clients that did not answer at the last read, by id, and whether the whole read failed: logged once (issue #233). */
  private failingClients = new Map<string, string>();
  private readFailing = false;
  private timer: NodeJS.Timeout | null = null;
  private reading: Promise<void> | null = null;
  /** Why the pair of a film could not be planned in Merge, by film, until it is. */
  private mergeErrors = new Map<string, string>();
  /** What the others have on the tracker, with the results of the checks it was read from. */
  private othersRead: { of: string; films: Map<number, string[]> } | null = null;

  start() {
    if (this.timer) return;
    publish.on('plan', () => this.emit('changed'));
    this.timer = setInterval(() => this.readInBackground(), DOWNLOADS_EVERY_MS);
    this.timer.unref();
    this.readInBackground();
  }

  /** Reads the downloads without waiting: a failure goes to the log once, until a read works again. */
  private readInBackground() {
    void this.readDownloads().then(
      () => {
        if (this.readFailing) logger.info('Plan: the downloads on the clients can be read again');
        this.readFailing = false;
      },
      (err) => {
        if (!this.readFailing) logger.warn({ err: describeError(err) }, 'Plan: the downloads on the clients could not be read');
        this.readFailing = true;
      }
    );
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private changed() {
    this.emit('changed');
  }

  // TMDB

  private tmdb(): TmdbClient {
    if (!config.RIP.TMDB_API_KEY) throw new PlanError('A TMDB key is needed (TMDB_API_KEY) to add films', 400);
    return new TmdbClient(config.RIP.TMDB_API_KEY, config.RIP.TMDB_API_URL, config.RIP.TMDB_LANGUAGE);
  }

  /** Why films cannot be added, "" when they can. */
  disabledReason() {
    return config.RIP.TMDB_API_KEY ? '' : 'A TMDB key is needed (TMDB_API_KEY) to add films';
  }

  private async movie(id: number): Promise<PlanMovie> {
    try {
      return movieOf(await this.tmdb().movie(id));
    } catch (err) {
      if (err instanceof TmdbNotFoundError) throw new PlanError(`No film on TMDB with id ${id}`, 400);
      throw err;
    }
  }

  private async tmdbIdOf(q: string): Promise<number> {
    const query = parseFilmQuery(q);
    if ('tmdbId' in query) return query.tmdbId;
    try {
      return await this.tmdb().findMovieByImdb(query.imdbId);
    } catch (err) {
      if (err instanceof TmdbNotFoundError) throw new PlanError('No film on TMDB with this IMDb id', 400);
      throw err;
    }
  }

  /** A film before it is added: ?q= as for add, with whether it is in the plan already and the best found of it. */
  async lookup(q: string) {
    const movie = await this.movie(await this.tmdbIdOf(q));
    const inPlan = await this.store.byTmdb(movie.tmdbId);
    const tracker = await readTracker(db.client);
    const ladder = laddersOf(await readSettings(db.client)).movies;
    const best = annotatePlan([movie], tracker.uploads, await bestResolutions(db.client), ladder).get(movie.tmdbId) ?? null;
    return { movie, inPlan: inPlan?.id ?? null, best, uploads: this.mine(tracker, [movie.tmdbId]).get(movie.tmdbId) ?? [] };
  }

  /** Adds a film by TMDB id, link or IMDb id, for the user who asks (userId); searched on Prowlarr at once when it is out. */
  async add(input: { tmdb?: unknown; source?: unknown; sourceTitle?: unknown; note?: unknown }, userId?: string) {
    if (typeof input.tmdb !== 'string' && typeof input.tmdb !== 'number') throw new PlanError('Enter the film', 400);
    const movie = await this.movie(await this.tmdbIdOf(String(input.tmdb)));
    const entry = await this.store.add(movie, {
      source: typeof input.source === 'string' ? input.source : '',
      sourceTitle: typeof input.sourceTitle === 'string' ? input.sourceTitle : '',
      note: typeof input.note === 'string' ? input.note : '',
      addedById: userId,
    });
    this.searchIfOut([entry]);
    planWebhook.notify('plan.added', [entry]);
    this.changed();
    return entry;
  }

  /**
   * A film to be joined for Dolby Vision 8.1, put in the plan when it is not there (issue #286). Its
   * files are of who asks (webFilmService.ts), and with one of them here no torrent is searched.
   */
  async joinFilm(tmdbId: number, userId?: string): Promise<void> {
    const there = await this.store.byTmdb(tmdbId);
    const { id } = there ?? (await this.store.add(await this.movie(tmdbId), { addedById: userId }));
    const { entry, dvChanged } = await this.store.update(id, { dv: true });
    if (dvChanged) logger.info({ film: entry.title, dv: entry.dv }, 'Join for Dolby Vision 8.1 of a film of the plan changed');
    if (!there) planWebhook.notify('plan.added', [entry]);
    this.changed();
  }

  /** The TMDB ids of the films in the plan, without reading the rest (issue #215). */
  async films() {
    return { tmdbIds: await this.store.tmdbIds() };
  }

  /** Adds films by TMDB id (the missing films of a saga or of a list), leaving out those already there. */
  async addBulk(input: { tmdbIds?: unknown; source?: unknown; sourceTitle?: unknown }, userId?: string) {
    const ids = Array.isArray(input.tmdbIds) ? [...new Set(input.tmdbIds.filter((x): x is number => Number.isInteger(x) && x > 0))] : [];
    if (ids.length === 0 || ids.length > MAX_PLAN_BULK) throw new PlanError(`From 1 to ${MAX_PLAN_BULK} films at a time`, 400);
    const added: PlanEntryWithTorrents[] = [];
    const errors: string[] = [];
    let skipped = 0;
    for (const id of ids) {
      if (await this.store.byTmdb(id)) {
        skipped++;
        continue;
      }
      try {
        added.push(
          await this.store.add(await this.movie(id), {
            source: typeof input.source === 'string' ? input.source : '',
            sourceTitle: typeof input.sourceTitle === 'string' ? input.sourceTitle : '',
            addedById: userId,
          })
        );
      } catch (err) {
        if (err instanceof PlanError && err.status === 409) skipped++;
        else errors.push((err as Error).message);
      }
    }
    this.searchIfOut(added);
    planWebhook.notify('plan.added', added);
    if (added.length > 0) this.changed();
    return { added: added.length, skipped, errors };
  }

  private searchIfOut(entries: PlanEntryWithTorrents[]) {
    const day = new Date().toISOString().slice(0, 10);
    publish.searchPlan(entries.filter((e) => e.releaseDate && e.releaseDate <= day).map((e) => e.id));
  }

  /** Searches a film on Prowlarr now, even if it is not out yet. */
  async searchNow(id: string) {
    await this.store.find(id);
    if (!publish.searchPlan([id])) throw new PlanError(this.searchDisabledReason() || 'The searches are not running', 400);
  }

  searchDisabledReason() {
    const s = publish.status();
    if (!s.prowlarr) return 'Set Prowlarr (PROWLARR_URL, PROWLARR_API_KEY) for the best version of each film';
    if (!publish.ready()) return 'The searches start once the settings of publishing are complete';
    return '';
  }

  async update(id: string, input: { status?: unknown; note?: unknown; version?: unknown; webDl?: unknown; dv?: unknown; discDv?: unknown }) {
    const change: { status?: string; note?: string; version?: string | null; webDl?: boolean; dv?: boolean; discDv?: boolean } = {};
    if (input.status !== undefined) change.status = String(input.status);
    if (input.note !== undefined) change.note = typeof input.note === 'string' ? input.note : '';
    if (input.version !== undefined) {
      if (input.version !== null && typeof input.version !== 'string') throw new PlanError('version must be a string or null', 400);
      change.version = input.version === null ? null : input.version.trim().replace(/\s+/g, ' ').slice(0, 60);
    }
    if (input.webDl !== undefined) {
      if (typeof input.webDl !== 'boolean') throw new PlanError('webDl must be true or false', 400);
      change.webDl = input.webDl;
    }
    if (input.dv !== undefined) {
      if (typeof input.dv !== 'boolean') throw new PlanError('dv must be true or false', 400);
      if (input.dv && doviJoins.problem()) throw new PlanError(doviJoins.problem());
      change.dv = input.dv;
    }
    if (input.discDv !== undefined) {
      if (typeof input.discDv !== 'boolean') throw new PlanError('discDv must be true or false', 400);
      if (input.discDv && input.dv) throw new PlanError('Choose one: two WEB-DL, or a disc and a WEB-DL', 400);
      if (input.discDv && doviJoins.problem()) throw new PlanError(doviJoins.problem());
      change.discDv = input.discDv;
    }
    const { entry, versionChanged, dvChanged, discDvChanged } = await this.store.update(id, change);
    if (versionChanged) await this.followVersion(entry);
    // Its files that wait follow it (webFilmService.ts)
    if (dvChanged) {
      logger.info({ film: entry.title, dv: entry.dv }, 'Join for Dolby Vision 8.1 of a film of the plan changed');
    }
    if (discDvChanged) logger.info({ film: entry.title, discDv: entry.discDv }, 'Dolby Vision of a WEB-DL for the disc of a film of the plan changed');
    if (dvChanged || discDvChanged) this.emit('dv', { tmdbId: entry.tmdbId, disc: discDvChanged });
    this.changed();
    return entry;
  }

  /**
   * Another version: its .torrent files and its pair carry it, and the uploads they are the source
   * of follow it (the rename starts from it). Not chosen (null) leaves them as they are.
   */
  private async followVersion(entry: PlanEntryWithTorrents) {
    if (entry.version === null) return;
    const version = entry.version;
    const web = await db.client.publishWebFilm.findMany({ where: { tmdbId: entry.tmdbId }, select: { uploadId: true } });
    const joined = await db.client.publishDvPair.findMany({ where: { tmdbId: entry.tmdbId }, select: { outputUploadId: true } });
    await followSource([...web.map((w) => w.uploadId), ...joined.map((j) => j.outputUploadId)], version, `plan film ${entry.id}`);
    for (const t of entry.torrents) {
      const st = await db.getSourceTorrent(t.infoHash);
      if (!st || st.version === version) continue;
      await db.client.sourceTorrent.update({ where: { infoHash: t.infoHash }, data: { version } });
      const uploads = await db.getUploadsByTorrentHash(t.infoHash);
      await followSource(uploads.map((u) => u.id), version, `plan film ${entry.id}`);
    }
    const mp = entry.mergePlanId ? await db.getMergePlanById(entry.mergePlanId) : null;
    if (mp && mp.version !== version) {
      await db.updateMergePlan(mp.id, { version });
      const pair = mp.pairId ? await db.getMergePairById(mp.pairId) : null;
      await followSource([mp.uploadAId, mp.uploadBId, pair?.outputUploadId], version, `plan film ${entry.id}`);
    }
  }

  /** Removes a film: its pair still waiting in Merge goes too; its .torrent files stay in Wayfinderr. */
  async remove(id: string) {
    const entry = await this.store.find(id);
    await this.dropMergePlan(entry);
    await this.store.remove(id);
    this.mergeErrors.delete(id);
    // What waited for the Dolby Vision of a WEB-DL (issue #272) goes on
    if (entry.discDv) this.emit('dv', { tmdbId: entry.tmdbId, disc: true });
    this.changed();
  }

  // The .torrent files

  /** Loads a .torrent file on a film (position 0: the first free one); it is kept as a SourceTorrent. */
  async loadTorrent(planId: string, position: number, data: Buffer, fileName?: string, label?: unknown) {
    const entry = await this.store.find(planId);
    if (entry.webDl) throw new PlanError(FROM_WEB_DL);
    if (data.length === 0) throw new PlanError('No .torrent file sent', 400);
    if (data.length > MAX_TORRENT_FILE) throw new PlanError('The .torrent file is over 10 MB', 400);
    // The role it takes when none is given: the video first, the Italian second
    const free = position || ([1, 2].find((p) => !entry.torrents.some((t) => t.position === p)) ?? 0);
    const role = labelOf(label) ?? (entry.torrents.length > 0 || free === 2 ? 'ITA' : null);
    let infoHash: string;
    try {
      const { torrent } = await sourceTorrents.add(data, {
        fileName,
        tmdbId: entry.tmdbId,
        label: role ?? undefined,
        origin: 'plan',
        version: entry.version ?? undefined,
      });
      infoHash = torrent.infoHash;
    } catch (err) {
      if (err instanceof SourceTorrentError) throw new PlanError(err.message, 400);
      throw err;
    }
    const at = await this.store.setTorrent(planId, position, infoHash);
    await this.syncMerge(planId);
    this.changed();
    return { position: at, infoHash };
  }

  /** The role (label) of a .torrent of a film: "video", "ITA", or what the user writes. */
  async setLabel(planId: string, position: number, label: unknown) {
    const t = await this.torrentAt(planId, position);
    await db.client.sourceTorrent.updateMany({ where: { infoHash: t.infoHash }, data: { label: labelOf(label) } });
    await this.syncMerge(planId);
    this.changed();
  }

  /** Unlinks a .torrent from a film (it stays in Wayfinderr and on the clients). */
  async removeTorrent(planId: string, position: number) {
    await this.store.removeTorrent(planId, position);
    await this.syncMerge(planId);
    this.changed();
  }

  async torrentFile(planId: string, position: number) {
    const t = await this.torrentAt(planId, position);
    const file = await sourceTorrents.file(t.infoHash);
    if (!file) throw new PlanError('The .torrent file is no longer in Wayfinderr: load it again', 404);
    return file;
  }

  private async torrentAt(planId: string, position: number): Promise<PublishPlanTorrent> {
    const entry = await this.store.find(planId);
    const t = entry.torrents.find((x) => x.position === position);
    if (!t) throw new PlanError('No .torrent at this position', 404);
    return t;
  }

  // The pair of a merge film

  /**
   * A film with two .torrent files is a merge: its pair is planned in Merge at once, so each file
   * is held when it arrives until the other one has. Another .torrent replaces the pair still
   * waiting; with one file only, the pair waiting goes. A pair already created stays.
   */
  async syncMerge(planId: string): Promise<void> {
    const entry = await this.store.find(planId);
    const current = entry.mergePlanId ? await db.getMergePlanById(entry.mergePlanId) : null;
    const want = mergeHashes(entry.torrents);
    if (current && [current.hashA, current.hashB].filter(Boolean).sort().join(',') === want) {
      await this.followLabels(entry, current);
      this.mergeErrors.delete(planId);
      return;
    }
    if (current) await this.dropMergePlan(entry);
    else if (entry.mergePlanId) await this.store.setMergePlan(planId, null);
    if (!want) {
      this.mergeErrors.delete(planId);
      return;
    }
    if (!mergeActive()) {
      this.mergeErrors.set(planId, 'Merging is off (MERGE_ENABLED, RIP_LANGUAGE=it): the pair is not planned');
      return;
    }
    const files = await Promise.all(
      entry.torrents.map(async (t) => {
        const st = await db.getSourceTorrent(t.infoHash);
        return { infoHash: t.infoHash, name: st?.name ?? null, label: st?.label ?? null };
      })
    );
    try {
      const { plan } = await mergePlans.create({
        files,
        tmdbId: entry.tmdbId,
        ...(entry.version !== null ? { version: entry.version } : {}),
        origin: 'plan',
      });
      await this.store.setMergePlan(planId, plan.id);
      this.mergeErrors.delete(planId);
      logger.info({ planId, mergePlanId: plan.id }, 'Plan: the pair of the merge film planned in Merge');
    } catch (err) {
      const message = err instanceof MergeError ? err.message : describeError(err);
      this.mergeErrors.set(planId, message);
      logger.warn({ planId, err: message }, 'Plan: the pair of the merge film could not be planned');
    }
  }

  /** The labels of the two files follow those of their .torrent files. */
  private async followLabels(entry: PlanEntryWithTorrents, mp: MergePlan) {
    const labels = new Map<string, string | null>();
    for (const t of entry.torrents) labels.set(t.infoHash, (await db.getSourceTorrent(t.infoHash))?.label ?? null);
    const labelA = mp.hashA ? labels.get(mp.hashA) : undefined;
    const labelB = mp.hashB ? labels.get(mp.hashB) : undefined;
    if ((labelA !== undefined && labelA !== mp.labelA) || (labelB !== undefined && labelB !== mp.labelB)) {
      await db.updateMergePlan(mp.id, { ...(labelA !== undefined ? { labelA } : {}), ...(labelB !== undefined ? { labelB } : {}) });
    }
  }

  private async dropMergePlan(entry: PlanEntryWithTorrents) {
    if (!entry.mergePlanId) return;
    const mp = await db.getMergePlanById(entry.mergePlanId);
    if (mp && mp.status !== 'PAIRED') await mergePlans.remove(mp.id).catch(() => undefined);
    await this.store.setMergePlan(entry.id, null);
  }

  /** Plans the pair again after an error. */
  async planMerge(planId: string) {
    await this.syncMerge(planId);
    const error = this.mergeErrors.get(planId);
    if (error) throw new PlanError(error);
    this.changed();
  }

  // The clients

  async sendDefaults(): Promise<SendDefaults> {
    const row = await db.client.setting.findUnique({ where: { key: SEND_KEY } });
    if (!row) return NO_DEFAULTS;
    try {
      return { ...NO_DEFAULTS, ...(JSON.parse(row.value) as Partial<SendDefaults>) };
    } catch {
      return NO_DEFAULTS;
    }
  }

  async setSendDefaults(input: Record<string, unknown>): Promise<SendDefaults> {
    const clientId = typeof input.clientId === 'string' && input.clientId ? input.clientId : null;
    if (clientId && !(await db.getTorrentClientById(clientId))) throw new PlanError('The client no longer exists: choose another one', 400);
    const value: SendDefaults = {
      clientId,
      category: typeof input.category === 'string' ? input.category.trim().slice(0, 100) : '',
      tags: tagsOf(input.tags),
      savePath: typeof input.savePath === 'string' ? input.savePath.trim().slice(0, 500) : '',
      always: input.always === true && clientId !== null,
    };
    await db.client.setting.upsert({ where: { key: SEND_KEY }, create: { key: SEND_KEY, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
    this.changed();
    return value;
  }

  /** The clients the sources can be downloaded on, with their free space (null when it is not known). */
  async clients() {
    const clients = (await db.getTorrentClients()).filter((c) => c.enabled);
    return Promise.all(
      clients.map(async (c) => {
        let free: number | null = null;
        if (!c.searchOnly) {
          free = await Promise.race([
            getQbitClient(c).freeSpace().catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000).unref()),
          ]);
        }
        return { id: c.id, name: c.name, searchOnly: c.searchOnly, localRelease: c.localRelease, category: c.category, free };
      })
    );
  }

  /**
   * Sends the .torrent files of a film (all, or the positions given) to a client to download them;
   * the film is then in progress. A torrent the client has already is only marked as sent.
   */
  async send(planId: string, input: { clientId?: unknown; positions?: unknown; category?: unknown; tags?: unknown; savePath?: unknown }) {
    const entry = await this.store.find(planId);
    const defaults = await this.sendDefaults();
    const clientId = typeof input.clientId === 'string' && input.clientId ? input.clientId : defaults.clientId;
    if (!clientId) throw new PlanError('Choose the client to send it to', 400);
    const client = await db.getTorrentClientById(clientId);
    if (!client) throw new PlanError('The client no longer exists: choose another one', 400);
    if (!client.enabled) throw new PlanError(`The client ${client.name} is disabled`, 400);
    if (client.searchOnly) throw new PlanError(`The client ${client.name} is search only: Wayfinderr does not change it`, 400);
    const wanted = new Set(Array.isArray(input.positions) ? input.positions.filter((p): p is number => Number.isInteger(p)) : []);
    const send = entry.torrents.filter((t) => wanted.size === 0 || wanted.has(t.position));
    if (send.length === 0) throw new PlanError('Load a .torrent file on the film first', 400);

    const q = getQbitClient(client);
    const options = {
      category: typeof input.category === 'string' ? input.category.trim() : defaults.category,
      tags: input.tags !== undefined ? tagsOf(input.tags) : defaults.tags,
      savePath: typeof input.savePath === 'string' ? input.savePath.trim() : defaults.savePath,
    };
    const results: { position: number; name: string; ok: boolean; already: boolean; error: string }[] = [];
    for (const t of send) {
      const st = await db.getSourceTorrent(t.infoHash);
      const res = { position: t.position, name: st?.name ?? t.infoHash, ok: false, already: false, error: '' };
      try {
        res.already = (await q.getTorrent(t.infoHash)) !== null;
        if (!res.already) {
          if (!st) throw new Error('The .torrent file is no longer in Wayfinderr: load it again');
          await q.addTorrent(torrentFileName(st.fileName, st.name), Buffer.from(st.data), options);
        }
        await this.store.markSent(planId, t.position, client.id);
        res.ok = true;
        logger.info({ planId, position: t.position, infoHash: t.infoHash, client: client.name, already: res.already }, 'Plan: .torrent sent to the client');
      } catch (err) {
        res.error = err instanceof Error && !('isAxiosError' in err) ? err.message : describeError(err);
        logger.warn({ planId, position: t.position, client: client.name, err: res.error }, 'Plan: sending a .torrent failed');
      }
      results.push(res);
    }
    if (!results.some((r) => r.ok)) throw new PlanError(`Sending to ${client.name} failed: ${results.map((r) => r.error).join('; ')}`, 502);
    await this.syncMerge(planId);
    // Read the client soon, to show how the download goes: it needs a moment to list the torrent
    setTimeout(() => this.readInBackground(), 2_000).unref();
    this.changed();
    return { client: client.name, results };
  }

  /** Reads where the .torrent files of the plan are on the clients; makes downloaded the films complete. */
  readDownloads(): Promise<void> {
    if (!this.reading) {
      this.reading = this.readNow().finally(() => {
        this.reading = null;
      });
    }
    return this.reading;
  }

  private async readNow() {
    if (!publish.enabled()) return;
    const hashes = new Set((await db.client.publishPlanTorrent.findMany({ select: { infoHash: true } })).map((t) => t.infoHash));
    if (hashes.size === 0) {
      this.downloads = new Map();
      return;
    }
    const found = new Map<string, PlanDownload[]>();
    const problems: string[] = [];
    const failing = new Map<string, string>();
    const clients = (await db.getTorrentClients()).filter((c: TorrentClient) => c.enabled);
    for (const c of clients) {
      try {
        for (const t of await getQbitClient(c).getAllTorrents()) {
          const hash = t.hash.toLowerCase();
          if (!hashes.has(hash)) continue;
          const list = found.get(hash) ?? [];
          list.push({ clientId: c.id, clientName: c.name, state: t.state, progress: t.progress, speed: t.dlspeed ?? 0 });
          found.set(hash, list);
        }
      } catch (err) {
        problems.push(`${c.name}: ${describeError(err)}`);
        failing.set(c.id, c.name);
        if (!this.failingClients.has(c.id)) logger.warn({ clientId: c.id, client: c.name, err: describeError(err) }, 'Plan: a client does not answer, its downloads are not read');
      }
    }
    for (const [id, name] of this.failingClients) {
      if (!failing.has(id) && clients.some((c: TorrentClient) => c.id === id)) logger.info({ clientId: id, client: name }, 'Plan: the client answers again');
    }
    this.failingClients = failing;
    const before = JSON.stringify([...this.downloads]);
    this.downloads = found;
    this.downloadsAt = new Date();
    this.downloadProblems = problems;
    const complete = new Set([...found].filter(([, d]) => d.some((x) => x.progress >= 1)).map(([h]) => h));
    const promoted = await this.store.promoteDownloaded(complete);
    if (promoted.length > 0) logger.info({ films: promoted.length }, 'Plan: films downloaded, their sources are complete');
    if (promoted.length > 0 || JSON.stringify([...found]) !== before) this.changed();
  }

  // The full discs

  private async prowlarr(): Promise<ProwlarrClient> {
    const s = await readSettings(db.client);
    if (!s.PROWLARR_URL || !s.PROWLARR_API_KEY) throw new PlanError(this.searchDisabledReason(), 400);
    return new ProwlarrClient(s.PROWLARR_URL, s.PROWLARR_API_KEY);
  }

  async discs(planId: string) {
    const entry = await this.store.find(planId);
    return discSearchView(await db.client.publishDiscSearch.findUnique({ where: { film: filmKey(entry.tmdbId, entry.imdbId) } }));
  }

  async searchDiscs(planId: string) {
    const entry = await this.store.find(planId);
    const key = filmKey(entry.tmdbId, entry.imdbId);
    const row = await db.client.publishDiscSearch.findUnique({ where: { film: key } });
    if (!row?.searching) {
      if (!publish.ready() || !publish.status().prowlarr) throw new PlanError(this.searchDisabledReason() || 'The searches are not running', 400);
      await startDiscSearch(db.client, key);
      publish.searchDiscs(planId);
    }
    return this.discs(planId);
  }

  /** Loads the .torrent of a full disc found with Prowlarr on the film, as "Load .torrent", with its role. */
  async loadDisc(planId: string, discId: string, label?: unknown) {
    const entry = await this.store.find(planId);
    const row = await db.client.publishDiscSearch.findUnique({ where: { film: filmKey(entry.tmdbId, entry.imdbId) } });
    const disc: Disc | undefined = discsOfRow(row).find((d) => d.id === discId);
    if (!disc) throw new PlanError('This disc is not among those found: search the full discs again', 404);
    if (!disc.loadable) throw new PlanError('Prowlarr has only a magnet link of this release, not a .torrent file', 400);
    let data: Buffer;
    try {
      data = await (await this.prowlarr()).download(disc.download, MAX_TORRENT_FILE);
    } catch (err) {
      logger.warn({ planId, indexer: disc.indexer, title: disc.title, err: (err as Error).message }, 'Plan: the full disc could not be downloaded');
      if (err instanceof PlanError) throw err;
      throw new PlanError((err as Error).message, 502);
    }
    logger.info({ planId, indexer: disc.indexer, title: disc.title }, 'Plan: full disc loaded');
    return this.loadTorrent(planId, 0, data, `${disc.title}.torrent`, label ?? 'video');
  }

  // The import of bookrr's plan

  /**
   * Imports the plan of bookrr's export: films and links replaced, the .torrent files kept as
   * SourceTorrent rows, the pairs bookrr planned here linked again; the films with two files and
   * no pair found have it planned now. It can be done again until the move.
   */
  async importFromBookrr(data: PlanImport) {
    const counts = await importPlan(db.client, data, {
      addTorrent: async (file, o) => {
        try {
          return (await sourceTorrents.add(file, { ...o, origin: 'plan' })).torrent.infoHash;
        } catch (err) {
          if (err instanceof SourceTorrentError) throw new PlanError(`${o.fileName}: ${err.message}`, 400);
          throw err;
        }
      },
    });
    for (const id of counts.toPair) await this.syncMerge(id).catch(() => undefined);
    this.changed();
    this.readInBackground();
    return counts;
  }

  // What the page reads

  /** The user's uploads still on the tracker of these films, by TMDB id. */
  private mine(tracker: TrackerSnapshot, tmdbIds: Iterable<number>) {
    const out = new Map<number, { id: number; name: string; url: string; quality: string }[]>([...tmdbIds].map((id) => [id, []]));
    for (const u of tracker.uploads) {
      const list = out.get(u.tmdbId);
      if (list && isMovie(u.category, u.name, u.tvdbId)) list.push({ id: u.id, name: u.name, url: u.detailsLink, quality: qualityOf(u.name, u.type, u.resolution).label });
    }
    return out;
  }

  /**
   * The qualities the others have on the tracker, by TMDB id of a film, as the last checks of the
   * sagas and the lists found them. Read again only when those results change: they are the whole
   * lists of the torrents, and the page asks every few seconds (issue #213).
   */
  private async others(): Promise<Map<number, string[]>> {
    const kinds = [KIND_SAGA, KIND_LIST];
    const store = new PrismaGapStore(db.client);
    const [keys, ...checked] = await Promise.all([
      db.client.publishGapGroup.findMany({ where: { kind: { in: kinds } }, select: { kind: true, key: true }, orderBy: [{ kind: 'asc' }, { key: 'asc' }] }),
      ...kinds.map((k) => store.gapsCheckedAt(k)),
    ]);
    const of = JSON.stringify([checked, keys.map((k) => [k.kind, k.key])]);
    if (this.othersRead?.of === of) return this.othersRead.films;
    const groups: Group[] = [];
    for (const row of await db.client.publishGapGroup.findMany({ where: { kind: { in: kinds } }, select: { data: true } })) {
      try {
        groups.push(JSON.parse(row.data) as Group);
      } catch {
        // Said in the log by the page of the missing films
      }
    }
    const films = othersOf(groups);
    this.othersRead = { of, films };
    return films;
  }

  /** A .torrent of the plan with where it went in Wayfinderr: its rip and its upload, for the open and the finished films (issue #212). */
  private torrentView(t: PublishPlanTorrent, linked: Linked, clientNames: Map<string, string>) {
    const st = linked.sources.get(t.infoHash) ?? null;
    const rip = st ? linked.rips.get(st.name) : undefined;
    const upload = linked.uploads.get(t.infoHash);
    return {
      position: t.position,
      infoHash: t.infoHash,
      name: st?.name ?? '',
      fileName: st?.fileName ?? '',
      size: st ? Number(st.size) : 0,
      label: st?.label ?? null,
      /** The SourceTorrent was deleted: load the file again. */
      missing: st === null,
      sentClientId: t.sentClientId,
      sentClientName: t.sentClientId ? (clientNames.get(t.sentClientId) ?? '') : '',
      sentAt: t.sentAt?.toISOString() ?? null,
      downloads: this.downloads.get(t.infoHash) ?? [],
      rip: rip ? { id: rip.id, status: rip.status, progress: rip.progress, reason: rip.reason } : null,
      upload: upload ? uploadView(upload, upload.server?.name) : null,
    };
  }

  private mergeView(entry: PlanEntryWithTorrents, linked: Linked) {
    const error = this.mergeErrors.get(entry.id) ?? null;
    const mp = entry.mergePlanId ? linked.mergePlans.get(entry.mergePlanId) : undefined;
    if (!mp) return error ? { id: null, status: null, message: null, pair: null, output: null, error } : null;
    const pair = mp.pairId ? linked.pairs.get(mp.pairId) : undefined;
    const output = pair?.outputUploadId ? linked.outputs.get(pair.outputUploadId) : undefined;
    return {
      id: mp.id,
      status: mp.status,
      message: mp.message,
      arrived: [Boolean(mp.uploadAId), Boolean(mp.uploadBId)],
      pair: pair ? { id: pair.id, status: pair.status, progress: pair.progress } : null,
      output: output ? { id: output.id, filename: output.releaseName ?? output.filename, status: output.status, progress: output.progress } : null,
      error,
    };
  }

  /** The last upload of each film that arrived as a WEB-DL (issue #237), by TMDB id: one left out only when it is alone. */
  private async webUploads() {
    const wanted = new Set((await db.client.publishPlanEntry.findMany({ where: { dv: true }, select: { tmdbId: true } })).map((e) => e.tmdbId));
    const rows = await db.client.publishWebFilm.findMany({
      where: { tmdbId: { not: null } },
      include: { upload: { include: { server: { select: { name: true } }, localClient: { select: { name: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    const joins = new Map((await doviJoins.byIds(rows.map((r) => r.joinId ?? r.joinedId))).map((j) => [j.id, joinView(j)]));
    const last = [...rows.filter((r) => LEFT_OUT.includes(r.upload.status)), ...rows.filter((r) => !LEFT_OUT.includes(r.upload.status))];
    return new Map(last.map((r) => [r.tmdbId!, { ...uploadView(r.upload, (r.upload.server ?? r.upload.localClient)?.name), service: r.service, message: r.upload.status === 'PAUSED' ? r.upload.holdMessage : null, toJoin: r.upload.status === 'PAUSED' && isToJoin(r, r.upload.mediaInfo, wanted.has(r.tmdbId!)), join: joins.get(r.joinId ?? r.joinedId ?? '') ?? null, dv5: dv5Question(r.upload, r.tmdbId, doviJoins.problem()) }]));
  }

  /** The films of the plan with everything the page shows. */
  async list() {
    const settings = await readSettings(db.client);
    const [entries, tracker, found, others, clients, web] = await Promise.all([
      this.store.list(),
      readTracker(db.client),
      bestResolutions(db.client),
      this.others(),
      db.getTorrentClients(),
      this.webUploads(),
    ]);
    const clientNames = new Map(clients.map((c) => [c.id, c.name]));
    const best = annotatePlan(entries, tracker.uploads, found, laddersOf(settings).movies);
    const searching = new Set(publish.status().search?.searching ?? []);
    const today = new Date().toISOString().slice(0, 10);
    const site = settings.UNIT3D_URL.replace(/\/+$/, '');
    const linked = await linkedTo(db.client, entries);
    const mine = this.mine(tracker, entries.map((e) => e.tmdbId));
    const discs = await discDv.viewsOf(entries.filter((e) => e.discDv).map((e) => e.tmdbId));
    const items = [];
    for (const e of entries) {
      const torrents = e.torrents.map((t) => this.torrentView(t, linked, clientNames));
      const b: AnnotatedBest | null = best.get(e.tmdbId) ?? null;
      items.push({
        ...e,
        torrents,
        released: Boolean(e.releaseDate) && e.releaseDate <= today,
        best: b,
        searching: searching.has(filmKey(e.tmdbId, e.imdbId)),
        uploads: mine.get(e.tmdbId) ?? [],
        others: others.get(e.tmdbId) ?? [],
        trackerUrl: site ? `${site}/torrents?${new URLSearchParams({ tmdbId: String(e.tmdbId) })}` : '',
        web: web.get(e.tmdbId) ?? null,
        disc: discs.get(e.tmdbId) ?? null,
        merge: e.torrents.length === 2 || e.mergePlanId ? this.mergeView(e, linked) : null,
        suggestedVersion: suggestedVersion(e, [...torrents.map((t) => t.name), ...(b?.name ? [b.name] : [])].filter(Boolean)),
      });
    }
    return {
      enabled: this.disabledReason() === '',
      disabledReason: this.disabledReason(),
      searchEnabled: this.searchDisabledReason() === '',
      searchDisabledReason: this.searchDisabledReason(),
      mergeEnabled: mergeActive(),
      // Why no Dolby Vision can be joined, "" when it can
      joinDisabled: doviJoins.problem(),
      search: publish.status().search,
      tracker: { readAt: tracker.readAt, error: tracker.error, errorAt: tracker.errorAt, uploads: tracker.uploads.length },
      downloads: { readAt: this.downloadsAt?.toISOString() ?? null, problems: this.downloadProblems },
      send: await this.sendDefaults(),
      entries: items,
    };
  }

  /**
   * The user's films on the tracker that exist in a better version (the tab "To improve" of the
   * missing films), best found first, with how many films are fine as they are.
   */
  async improve() {
    const [tracker, found, plan, settings] = await Promise.all([readTracker(db.client), bestResolutions(db.client), this.store.list(), readSettings(db.client)]);
    const inPlan = new Map(plan.map((e) => [e.tmdbId, e]));
    const ladder = laddersOf(settings).movies;
    const all = annotateUploads(tracker.uploads, found, ladder);
    const films = all
      .filter((b) => b.better)
      .map((b) => {
        const p = b.tmdbId ? inPlan.get(b.tmdbId) : undefined;
        return {
          ...b,
          title: p?.title || b.title || releaseShownTitle(b.upload.name),
          year: p?.releaseDate.slice(0, 4) || releaseYear(b.upload.name),
          plan: p ? { id: p.id, status: p.status } : null,
          done: p?.status === PLAN_DONE,
        };
      });
    return {
      enabled: publish.status().prowlarr,
      search: publish.status().search,
      tracker: { readAt: tracker.readAt, error: tracker.error },
      // What counts, best first (issue #219)
      ladder: ladderText(ladder),
      films,
      counts: {
        best: all.filter((b) => !b.better && b.checkedAt !== '' && b.resolution !== '').length,
        notFound: all.filter((b) => b.checkedAt !== '' && b.resolution === '').length,
        top: all.filter((b) => b.checkedAt === '').length,
      },
    };
  }
}

export const planService = new PlanService();
