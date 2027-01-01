/**
 * The series published as WEB-DL (issue #236), one episode at a time or in season packs (issue #244).
 *
 * A file that arrives in the folder of the series is read from its name (episodeName.ts) and its
 * series is looked for on TMDB. When the series is in the plan the episode goes on: uploaded,
 * released on this machine, or paused, as the series says or the setting for all. When it is not,
 * nothing is done to the file: the series is among the found ones, to add or to ignore.
 *
 * A pack waits until every episode TMDB lists for the season is in the folder, then it is a single
 * Upload with all of them (services/pack.ts). While it waits its files have no upload.
 *
 * A series, or a season, can be joined for Dolby Vision 8.1 (issue #238): each episode then waits for
 * two files, one with Dolby Vision and one HDR10 or HDR10+, that Dyadrr makes into one (doviJoins.ts).
 * The two are then only the sources (joinId), and the joined file (joinedId) is the episode.
 * While neither the series nor the season says so, an episode in Dolby Vision profile 5 waits for an
 * answer (issue #286): it is asked once a season, and the answer is the choice of the season (dv).
 *
 * An episode has its own road: it is an Upload like the films, but it never goes through the merges,
 * the search of a twin or the clean-up of the torrents (index.ts asks isEpisode()).
 */
import { EventEmitter } from 'events';
import { existsSync } from 'fs';
import { stat } from 'fs/promises';
import path from 'path';
import { PrismaClient, PublishDoviJoin, PublishSeries, PublishSeriesFile, PublishSeriesName, Upload } from '@prisma/client';
import logger from '../../config/logger.js';
import type { FileDetectedEvent } from '../../services/fileWatcher.js';
import { changed, changesOf } from '../../services/logs/changes.js';
import type { ReleaseAnalysis } from '../../services/release/name.js';
import { buildPackName, buildWebName, WebName } from '../../services/release/webName.js';
import { missingFileOf, newPackFile, packOf, packText } from '../../services/pack.js';
import { normalizeTitle } from '../../services/ripper/tmdb.js';
import { DoviJoins, isDv5, joinFell, JoinOwner, JoinView, joinView, videoKind, waitMessage } from './doviJoins.js';
import { episodeCode, parseEpisodeName, parseServices, readable, seriesQueries, serviceTag } from './episodeName.js';
import { PlanError } from './plan.js';
import { PublishSettings, readSettings, SERIES_AFTER, SERIES_METHOD, SeriesAfter, SeriesMethod } from './settings.js';
import { Episode, FoundShow, outOn, TmdbNotFoundError, yearOf } from './tmdb.js';

const HOUR = 3_600_000;
/** How often what could not be asked to TMDB, or is old, is asked again. */
const REFRESH_EVERY_MS = HOUR;
/** A season on air gets its new episodes and dates. */
const SEASON_AGE_MS = 12 * HOUR;
const MAX_CANDIDATES = 8;

/** Before a pack is made its season is asked again when older than this: an episode may have been added. */
const PACK_SEASON_AGE_MS = HOUR;

export const PAUSED_MESSAGE = 'The episode is ready: it waits for you';
export const PACK_PAUSED_MESSAGE = 'The pack is ready: it waits for you';

/** What the service asks of TMDB (tmdb.ts). */
export interface SeriesTmdb {
  tv(id: number): Promise<Pick<FoundShow, 'id' | 'name' | 'original_name' | 'first_air_date' | 'poster_path'>>;
  searchTv(query: string, year?: number | null): Promise<FoundShow[]>;
  season(id: number, season: number): Promise<Episode[]>;
}

/** What the service does with an upload (index.ts). */
export interface SeriesUploads {
  /** Reads its media info into the upload (of a pack, of each file) and says to the browser that it is there. */
  read(uploadId: string, event: FileDetectedEvent): Promise<void>;
  enqueue(uploadId: string, filepath: string): Promise<void>;
  /** Moves it into the release folder of the client on this machine, with the name of the template. */
  releaseLocally(uploadId: string): Promise<void>;
  /** Takes a file that is no episode when it is a WEB-DL film (issue #284); false when it is not one either. */
  film(event: FileDetectedEvent): Promise<boolean>;
  /** The HDR of the video of a file: "Dolby Vision P5", "HDR10+", "" none. */
  hdrOf(filepath: string): Promise<string>;
}

/** A series as the dialogs show it. */
export interface ShowView {
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: string;
  posterPath: string;
}

/** half: one of its two versions is here; joining: Dyadrr is at work on them; unjoined: it could not join them (issue #238); asked: in Dolby Vision profile 5, its season waits for an answer (issue #286). */
export type EpisodeState = 'missing' | 'upcoming' | 'waiting' | 'asked' | 'half' | 'joining' | 'unjoined' | 'paused' | 'working' | 'uploaded' | 'released' | 'skipped' | 'failed' | 'gone';

export interface UploadView {
  id: string;
  status: string;
  progress: number;
  releaseStatus: string | null;
  releaseName: string | null;
}

/** The pack of a season once it is made: its episodes are all in its state. */
export interface PackView {
  state: EpisodeState;
  message: string;
  files: number;
  upload: UploadView;
}

export interface EpisodeView {
  episode: number;
  title: string;
  airDate: string;
  state: EpisodeState;
  /** Why it is skipped, paused or failed. */
  message: string;
  fileId: string | null;
  filename: string;
  service: string;
  upload: UploadView | null;
  /** Its join for Dolby Vision 8.1: under way, not gone, or the one its file comes from. */
  join: JoinView | null;
}

const showOf = (s: FoundShow): ShowView => ({
  tmdbId: s.id,
  title: s.name || s.original_name || '',
  originalTitle: s.original_name ?? '',
  year: yearOf(s.first_air_date),
  posterPath: s.poster_path ?? '',
});

type SeasonEpisode = { episode: number; title: string; airDate: string };

const episodesOf = (text: string): SeasonEpisode[] => {
  try {
    return JSON.parse(text) as SeasonEpisode[];
  } catch {
    return [];
  }
};

type UploadRow = Pick<Upload, 'id' | 'status' | 'progress' | 'error' | 'holdMessage' | 'releaseStatus' | 'releaseName' | 'releaseMessage' | 'packFiles'>;

const uploadView = ({ id, status, progress, releaseStatus, releaseName }: UploadRow): UploadView => ({ id, status, progress, releaseStatus, releaseName });

/** Where an episode with a file stands. */
export const episodeState = (file: Pick<PublishSeriesFile, 'startedAt' | 'uploadId'>, upload: UploadRow | undefined): { state: EpisodeState; message: string } => {
  if (!file.uploadId) return { state: 'waiting', message: '' };
  if (!upload) return { state: 'gone', message: 'Its upload was removed from the history' };
  switch (upload.status) {
    case 'COMPLETED':
      return upload.releaseStatus === 'DONE'
        ? { state: 'released', message: '' }
        : { state: 'uploaded', message: ['FAILED', 'CONFIRM'].includes(upload.releaseStatus ?? '') ? (upload.releaseMessage ?? '') : '' };
    case 'PAUSED':
      return { state: 'paused', message: upload.holdMessage ?? '' };
    case 'SKIPPED':
      return { state: 'skipped', message: upload.error ?? '' };
    case 'FAILED':
    case 'CANCELLED':
      return { state: 'failed', message: upload.error ?? '' };
    default:
      return { state: 'working', message: '' };
  }
};

const isFallen = (file: PublishSeriesFile, upload: UploadRow | undefined) => FALLEN.includes(episodeState(file, upload).state);
/** Its upload is there and goes, went or waits for the user. */
const isLive = (file: PublishSeriesFile, upload: UploadRow | undefined) => Boolean(upload) && !isFallen(file, upload);

/** Its upload came to nothing: another file of the same episode can take its place. */
const FALLEN: EpisodeState[] = ['skipped', 'failed'];

const covers = (f: Pick<PublishSeriesFile, 'episode' | 'episodeEnd'>, episode: number) => f.episode <= episode && episode <= (f.episodeEnd ?? f.episode);
const overlap = (a: Pick<PublishSeriesFile, 'episode' | 'episodeEnd'>, b: Pick<PublishSeriesFile, 'episode' | 'episodeEnd'>) =>
  a.episode <= (b.episodeEnd ?? b.episode) && b.episode <= (a.episodeEnd ?? a.episode);

/** A file that is not one of the two versions of a join, waiting for or already in another file. */
const isSource = (f: Pick<PublishSeriesFile, 'joinId'>) => Boolean(f.joinId);

/** With the join for Dolby Vision 8.1, whether a file is the episode as it is: joined, 8.1 on its own, or sent on without by hand. */
const isWhole = (f: Pick<PublishSeriesFile, 'joinedId' | 'dvAlone' | 'hdr'>) => Boolean(f.joinedId) || f.dvAlone || (f.hdr !== null && videoKind(f.hdr) === 'both');

/** Whether a file waits in the folder in Dolby Vision profile 5 alone, for the answer of its season (issue #286). */
const isAsked = (f: PublishSeriesFile) => !f.uploadId && !isSource(f) && !isWhole(f) && isDv5(f.hdr ?? '');

/** What a series logs when it changes (issue #235). */
const LOGGED = { ignore: ['id', 'createdAt', 'updatedAt'] };

const afterOf = (value: unknown): SeriesAfter | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && (SERIES_AFTER as readonly string[]).includes(value)) return value as SeriesAfter;
  throw new PlanError(`after must be one of ${SERIES_AFTER.join(', ')}, or null for the setting`, 400);
};

const methodOf = (value: unknown): SeriesMethod | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && (SERIES_METHOD as readonly string[]).includes(value)) return value as SeriesMethod;
  throw new PlanError(`method must be one of ${SERIES_METHOD.join(', ')}, or null for the one above`, 400);
};

/** The method chosen for a season: its own, else its series', else the setting. The specials go one by one. */
const chosenMethod = (season: number, own: string | null | undefined, series: string | null, setting: string): SeriesMethod =>
  methodOf(own) ?? (season === 0 ? 'single' : (methodOf(series) ?? (setting as SeriesMethod)));

const dvOf = (value: unknown): boolean => {
  if (typeof value === 'boolean') return value;
  throw new PlanError('dv must be true or false', 400);
};

/** The name of a joined file: the one of its HDR10 version, without the suffix that kept the two apart. */
const joinedName = (f: Pick<PublishSeriesFile, 'filename' | 'suffix'>): string => {
  const stem = f.filename.replace(/\.[^.]+$/, '');
  return (f.suffix && stem.endsWith(f.suffix) ? stem.slice(0, -f.suffix.length) : stem).replace(/[\s._-]+$/, '') || stem;
};

const seasonCode = (season: number) => `S${String(season).padStart(2, '0')}`;

/** The folder of a pack on the server until its release: "Il Faro Spento S01". */
const packTitle = (title: string, season: number) => `${title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+/, '').trim()} ${seasonCode(season)}`;

const codesOf = (files: PublishSeriesFile[]) => files.map((f) => episodeCode(f)).join(', ');

export class SeriesService extends EventEmitter implements JoinOwner {
  private timer: NodeJS.Timeout | null = null;
  /** One file at a time: two that arrive together never start the same episode twice. */
  private chain: Promise<unknown> = Promise.resolve();
  private refreshing: Promise<void> | null = null;

  constructor(
    private prisma: PrismaClient,
    /** Throws a PlanError without a key of TMDB. */
    private tmdb: () => SeriesTmdb,
    private uploads: SeriesUploads,
    private joins: DoviJoins,
    private env: NodeJS.ProcessEnv = process.env
  ) {
    super();
    joins.addOwner(this);
    // Only the pages: a join of the films moves on too
    joins.on('progress', () => this.changed());
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.refresh(), REFRESH_EVERY_MS);
    this.timer.unref();
    void this.refresh();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private changed() {
    this.emit('changed');
  }

  private settings(): Promise<PublishSettings> {
    return readSettings(this.prisma, this.env);
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work);
    this.chain = next.catch(() => undefined);
    return next;
  }

  // The files

  /** A file in the folder of the series: a new one, or one already there when Wayfinderr starts. */
  arrived(event: FileDetectedEvent): Promise<void> {
    return this.inTurn(() => this.arrive(event)).catch((error) =>
      logger.error({ filepath: event.filepath, error: (error as Error).message }, 'Failed to read an episode')
    );
  }

  private async arrive(event: FileDetectedEvent) {
    const size = BigInt((await stat(event.filepath)).size);
    const known = await this.prisma.publishSeriesFile.findUnique({ where: { path: event.filepath } });
    // Made by Dyadrr here, not arrived: it is taken once its join ended (take)
    if (!known && (await this.joins.isOutput(event.filepath))) return;
    if (!known && !(await this.reads(event.filename)) && (await this.uploads.film(event))) return;
    if (known && known.size === size) {
      // Read before: only one that still waits goes on (its series was added with Wayfinderr stopped)
      if (!known.uploadId) await this.advance(known);
      return;
    }
    // Another file with the name of one already handled: an episode that comes again
    if (known) await this.prisma.publishSeriesFile.delete({ where: { id: known.id } });
    const file = await this.prisma.publishSeriesFile.create({ data: { path: event.filepath, filename: event.filename, size } });
    await this.read(file);
  }

  /** Whether a name follows the template of the episodes. */
  private async reads(filename: string): Promise<boolean> {
    const s = await this.settings();
    return parseEpisodeName(filename, s.SERIES_FILE_NAME, parseServices(s.SERIES_SERVICES)) !== null;
  }

  /** Reads the name of a file with the template, finds its series, and lets it go on. */
  private async read(file: PublishSeriesFile): Promise<void> {
    const s = await this.settings();
    const parsed = parseEpisodeName(file.filename, s.SERIES_FILE_NAME, parseServices(s.SERIES_SERVICES));
    const key = parsed ? normalizeTitle(parsed.series) : '';
    if (!parsed || !key) {
      logger.warn({ filename: file.filename, template: s.SERIES_FILE_NAME }, 'The name of an episode does not follow the template: the file is left alone');
      this.changed();
      return;
    }
    let name = await this.prisma.publishSeriesName.findUnique({ where: { key } });
    if (!name) name = await this.prisma.publishSeriesName.create({ data: { key, title: readable(parsed.series) } });
    if (!name.checkedAt && !name.tmdbId) name = await this.identify(name, parsed.year);
    const updated = await this.prisma.publishSeriesFile.update({
      where: { id: file.id },
      data: {
        nameKey: key,
        season: parsed.season,
        episode: parsed.episode,
        episodeEnd: parsed.episodeEnd,
        title: parsed.title,
        service: parsed.service,
        suffix: parsed.suffix,
      },
    });
    logger.info({ filename: file.filename, series: name.tmdbTitle || name.title, tmdbId: name.tmdbId, episode: episodeCode(parsed), service: parsed.service }, 'Episode arrived');
    await this.advance(updated);
  }

  /**
   * The series of a title on TMDB: only when a single one has that very title (in the language of
   * TMDB_LANGUAGE or the original one). Otherwise the user says which one it is.
   */
  private async identify(name: PublishSeriesName, year: number | null): Promise<PublishSeriesName> {
    try {
      const tmdb = this.tmdb();
      let same: FoundShow[] = [];
      for (const query of seriesQueries(name.title)) {
        const found = await tmdb.searchTv(query, year);
        same = found.filter((s) => [s.name, s.original_name].some((t) => normalizeTitle(t ?? '') === name.key));
        if (same.length) break;
      }
      const show = same.length === 1 ? showOf(same[0]) : null;
      return await this.prisma.publishSeriesName.update({
        where: { key: name.key },
        data: { checkedAt: new Date(), ...(show ? { tmdbId: show.tmdbId, tmdbTitle: show.title, tmdbYear: show.year, posterPath: show.posterPath } : {}) },
      });
    } catch (error) {
      // Asked again later (refresh)
      logger.warn({ series: name.title, error: (error as Error).message }, 'A series could not be looked for on TMDB');
      return name;
    }
  }

  /** Lets a file that waits go on: when its series is in the plan. Otherwise nothing is done to it. */
  private async advance(file: PublishSeriesFile): Promise<void> {
    if (file.uploadId || isSource(file) || !file.nameKey) return;
    const name = await this.prisma.publishSeriesName.findUnique({ where: { key: file.nameKey } });
    const series = name?.tmdbId && !name.ignored ? await this.prisma.publishSeries.findUnique({ where: { tmdbId: name.tmdbId } }) : null;
    if (!name || !series) {
      if (name && !name.ignored) logger.info({ filename: file.filename, series: name.tmdbTitle || name.title }, 'Series not in the plan: its file is left alone');
      this.changed();
      return;
    }
    if ((await this.wantsDv(series, file.season)) && !(await this.isReady(file, series))) {
      await this.season(series, file.season);
      this.changed();
      return;
    }
    if (await this.waitsForAnswer(file, series)) {
      logger.info({ filename: file.filename, series: series.title, episode: episodeCode(file) }, 'Episode in Dolby Vision profile 5: it waits for the answer of its season');
      await this.season(series, file.season);
      this.changed();
      return;
    }
    if ((await this.goesAs(series, file.season)) === 'pack') {
      await this.season(series, file.season);
      if (!(await this.tryPack(series, file.season))) {
        logger.info({ filename: file.filename, series: series.title, season: seasonCode(file.season) }, 'Episode in the folder: it waits for the pack of its season');
      }
      this.changed();
      return;
    }
    await this.begin(file, series);
  }

  // Joined for Dolby Vision 8.1 (issue #238)

  private async wantsDv(series: PublishSeries, season: number): Promise<boolean> {
    const own = await this.prisma.publishSeriesSeason.findUnique({ where: { seriesId_season: { seriesId: series.id, season } }, select: { dv: true } });
    return own?.dv ?? series.dv;
  }

  /** The HDR of its video, read once; null when the file cannot be read: then it waits. */
  private async hdrOf(file: PublishSeriesFile): Promise<string | null> {
    if (file.hdr !== null) return file.hdr;
    try {
      const hdr = await this.uploads.hdrOf(file.path);
      await this.prisma.publishSeriesFile.update({ where: { id: file.id }, data: { hdr }, select: { id: true } });
      file.hdr = hdr;
      return hdr;
    } catch (error) {
      logger.error({ filename: file.filename, error: (error as Error).message }, 'The video of an episode could not be read: it is not known which version it is');
      return null;
    }
  }

  // In Dolby Vision profile 5, without the join (issue #286)

  /** Whether nobody said if a season is to be joined: then an episode in Dolby Vision profile 5 is asked about. */
  private async unanswered(series: PublishSeries, season: number): Promise<boolean> {
    if (series.dv) return false;
    const own = await this.prisma.publishSeriesSeason.findUnique({ where: { seriesId_season: { seriesId: series.id, season } }, select: { dv: true } });
    return (own?.dv ?? null) === null;
  }

  /** Whether a file waits for the answer of its season: in profile 5, or the other version of one that is. */
  private async waitsForAnswer(file: PublishSeriesFile, series: PublishSeries): Promise<boolean> {
    if (isWhole(file) || !(await this.unanswered(series, file.season))) return false;
    await this.hdrOf(file);
    // One of the episode went or goes already: this one is told as its twin
    if (await this.sameEpisode(file, series)) return false;
    if (isAsked(file)) return true;
    const { files } = await this.ofSeason(series.tmdbId, file.season);
    return this.anyAsked(files.filter((o) => o.id !== file.id && overlap(o, file)));
  }

  /** Whether one of these files waits for the answer of its season; those not read yet are read. */
  private async anyAsked(files: PublishSeriesFile[]): Promise<boolean> {
    for (const f of files) {
      if (f.uploadId || isSource(f) || isWhole(f) || !existsSync(f.path)) continue;
      await this.hdrOf(f);
      if (isAsked(f)) return true;
    }
    return false;
  }

  /**
   * Whether an episode to be joined can go on with this file. With one of its two versions it waits
   * for the other, whatever happens; with both they are sent to Dyadrr.
   */
  private async isReady(file: PublishSeriesFile, series: PublishSeries): Promise<boolean> {
    if (isWhole(file)) return true;
    const hdr = await this.hdrOf(file);
    if (hdr === null) return false;
    if (isWhole(file)) return true;
    // One of the episode went or goes already: this one is told as its twin
    if (await this.sameEpisode(file, series)) return true;

    const what = { filename: file.filename, series: series.title, episode: episodeCode(file) };
    const { files } = await this.ofSeason(series.tmdbId, file.season);
    const others = files.filter((o) => o.id !== file.id && overlap(o, file) && existsSync(o.path));
    const joins = new Map((await this.joins.byIds(others.map((o) => o.joinId))).map((j) => [j.id, j]));
    const busy = (o: PublishSeriesFile) => Boolean(o.joinId) && !joinFell(joins.get(o.joinId!));
    if (others.some((o) => (!o.uploadId && !isSource(o) && isWhole(o)) || busy(o))) {
      logger.info(what, 'Another file of an episode that is already joined, or being joined: it is left alone');
      return false;
    }
    const kind = videoKind(hdr);
    const wanted = kind === 'dv' ? 'hdr' : kind === 'hdr' ? 'dv' : null;
    // One never tried before one Dyadrr could not join, then the last that arrived
    const candidates = others
      .filter((o) => !o.uploadId && o.episode === file.episode && (o.episodeEnd ?? o.episode) === (file.episodeEnd ?? file.episode))
      .sort((a, b) => Number(isSource(a)) - Number(isSource(b)) || Number(b.createdAt) - Number(a.createdAt));
    let other: PublishSeriesFile | undefined;
    for (const o of candidates) {
      const its = wanted && (await this.hdrOf(o));
      if (its && videoKind(its) === wanted) {
        other = o;
        break;
      }
    }
    const problem = this.joins.problem();
    if (!other || problem) {
      logger.info({ ...what, hdr: hdr || 'none', reason: problem || waitMessage(hdr) }, 'Episode in the folder: it waits to be joined for Dolby Vision 8.1');
      return false;
    }
    const [base, dv] = kind === 'hdr' ? [file, other] : [other, file];
    // One of a join that did not go leaves it: its companion there stays out
    const join = await this.joins.begin(base.path, dv.path, joinedName(base));
    await this.prisma.publishSeriesFile.updateMany({ where: { id: { in: [base.id, dv.id] } }, data: { joinId: join.id } });
    return false;
  }

  /** JoinOwner: the joined file is the episode from now on, and its two versions only its sources. */
  take(join: PublishDoviJoin): Promise<void> {
    return this.inTurn(async () => {
      const base = await this.prisma.publishSeriesFile.findFirst({ where: { joinId: join.id, path: join.basePath } });
      if (!base) return;
      const { nameKey, season, episode, episodeEnd, title, service } = base;
      const data = { filename: path.basename(join.outputPath), size: BigInt((await stat(join.outputPath)).size), nameKey, season, episode, episodeEnd, title, service, joinedId: join.id };
      await this.prisma.publishSeriesFile.upsert({ where: { path: join.outputPath }, create: { path: join.outputPath, ...data }, update: data });
    });
  }

  /** JoinOwner: the joined file goes on, or a file that arrived meanwhile is looked at again. */
  async ended(join: PublishDoviJoin): Promise<void> {
    const file = await this.prisma.publishSeriesFile.findFirst({ where: { joinId: join.id }, include: { name: true } });
    if (!file) return;
    this.changed();
    if (file.name?.tmdbId) void this.goOn(file.name.tmdbId);
  }

  /** The file of an episode to be joined, with its join; only while nothing of it went. */
  private async toJoin(fileId: string) {
    const file = await this.prisma.publishSeriesFile.findUnique({ where: { id: fileId } });
    if (!file) throw new PlanError('Episode not found', 404);
    const join = await this.joins.get(file.joinId);
    const name = file.nameKey ? await this.prisma.publishSeriesName.findUnique({ where: { key: file.nameKey } }) : null;
    const others = name?.tmdbId ? (await this.ofSeason(name.tmdbId, file.season)).files.filter((o) => o.id !== file.id && overlap(o, file)) : [];
    if (file.uploadId || isWhole(file) || others.some((o) => o.uploadId || (!isSource(o) && isWhole(o)))) throw new PlanError('The episode does not wait to be joined any more');
    return { file, join };
  }

  /**
   * «Go on without DV 8.1»: the file that is here goes on as it is. Of two that could not be joined,
   * the HDR10 one, that every player shows right; the other stays in the folder.
   */
  async goAlone(fileId: string): Promise<void> {
    await this.inTurn(async () => {
      const { file, join } = await this.toJoin(fileId);
      if (join?.status === 'JOINING') await this.joins.stopJoin(join.id);
      const base = join ? await this.prisma.publishSeriesFile.findFirst({ where: { joinId: join.id, path: join.basePath } }) : null;
      const chosen = [base, file].find((f) => f && existsSync(f.path));
      if (!chosen) throw new PlanError(`The file is no longer here: ${file.path}`);
      const alone = await this.prisma.publishSeriesFile.update({ where: { id: chosen.id }, data: { dvAlone: true, joinId: null } });
      logger.info({ filename: alone.filename, episode: episodeCode(alone), hdr: alone.hdr || 'none' }, 'Episode sent on without Dolby Vision 8.1 by hand');
      await this.advance(alone);
      this.changed();
    });
  }

  /** The two versions are sent to Dyadrr again. */
  async retryJoin(fileId: string): Promise<void> {
    await this.inTurn(async () => {
      const { join } = await this.toJoin(fileId);
      if (!join) throw new PlanError('There is nothing to try again');
      await this.joins.retry(join.id);
      this.changed();
    });
  }

  /**
   * The join turned on or off by hand for some seasons: what only waits for the user follows it. On,
   * the paused episodes go back to wait for their other version; off, the files not joined are free.
   */
  private async followDv(series: PublishSeries, seasons: number[]): Promise<void> {
    await this.inTurn(async () => {
      for (const season of seasons) {
        const on = await this.wantsDv(series, season);
        const { files, uploads } = await this.ofSeason(series.tmdbId, season);
        if (on) {
          const paused = files.filter((f) => f.uploadId && uploads.get(f.uploadId)?.status === 'PAUSED');
          // A paused pack is undone whole, when some of its files are to be joined
          const ids = [...new Set(paused.filter((f) => !isWhole(f)).map((f) => f.uploadId!))];
          if (await this.undo(ids)) logger.info({ series: series.title, season: seasonCode(season), episodes: codesOf(paused.filter((f) => ids.includes(f.uploadId!))) }, 'Paused episodes back to wait, to be joined for Dolby Vision 8.1');
        } else {
          const fell = (await this.joins.byIds(files.map((f) => f.joinId))).filter(joinFell).map((j) => j.id);
          await this.prisma.publishSeriesFile.updateMany({ where: { joinId: { in: fell }, uploadId: null }, data: { joinId: null } });
        }
      }
    }).catch((error) => logger.error({ series: series.title, error: (error as Error).message }, 'Failed to change how the episodes are joined'));
    await this.goOn(series.tmdbId);
    this.changed();
  }

  /** Paused uploads undone: their files wait again. Only while still paused, one sent meanwhile is left alone. */
  private async undo(uploadIds: string[]): Promise<number> {
    let undone = 0;
    for (const id of uploadIds) {
      const { count } = await this.prisma.upload.deleteMany({ where: { id, status: 'PAUSED' } });
      if (count) await this.prisma.publishSeriesFile.updateMany({ where: { uploadId: id }, data: { uploadId: null, startedAt: null } });
      undone += count;
    }
    return undone;
  }

  // The packs (issue #244)

  /** The files of a season of a series, with their uploads. */
  private async ofSeason(tmdbId: number, season: number) {
    const files = await this.prisma.publishSeriesFile.findMany({ where: { season, name: { tmdbId } }, orderBy: [{ episode: 'asc' }, { createdAt: 'asc' }] });
    return { files, uploads: await this.uploadsOf(files) };
  }

  /** How a season goes now: one that already went one by one goes on that way, whatever is chosen. */
  private async goesAs(series: PublishSeries, season: number): Promise<SeriesMethod> {
    const own = await this.prisma.publishSeriesSeason.findUnique({ where: { seriesId_season: { seriesId: series.id, season } }, select: { method: true } });
    const chosen = chosenMethod(season, own?.method, series.method, (await this.settings()).SERIES_METHOD);
    if (chosen === 'single') return chosen;
    const { files, uploads } = await this.ofSeason(series.tmdbId, season);
    return this.wentAlone(files, uploads).length ? 'single' : 'pack';
  }

  /** The files of a season that went, go or are paused on their own. */
  private wentAlone(files: PublishSeriesFile[], uploads: Map<string, UploadRow>) {
    return files.filter((f) => {
      const upload = f.uploadId ? uploads.get(f.uploadId) : undefined;
      return isLive(f, upload) && !upload!.packFiles;
    });
  }

  /**
   * Makes the pack of a season and lets it go, once each of its episodes on TMDB has a file: also
   * those not out yet are waited for. True when it went.
   * again: a pack that came to nothing is made again, with a new file in it (never on a timer).
   */
  private async tryPack(series: PublishSeries, season: number, again = true): Promise<boolean> {
    const { files, uploads } = await this.ofSeason(series.tmdbId, season);
    const uploadOf = (f: PublishSeriesFile) => (f.uploadId ? uploads.get(f.uploadId) : undefined);
    if (files.some((f) => isLive(f, uploadOf(f)))) return false;
    const dv = await this.wantsDv(series, season);
    if (!dv && (await this.unanswered(series, season)) && (await this.anyAsked(files))) return false;
    const waiting = files.filter((f) => !f.uploadId && !isSource(f) && (!dv || isWhole(f)) && existsSync(f.path));
    const fallen = again ? files.filter((f) => f.uploadId && isFallen(f, uploadOf(f)) && existsSync(f.path)) : [];
    if (!waiting.length) return false;

    // One file an episode: the first that arrived, a new one before one that came to nothing
    const chosen: PublishSeriesFile[] = [];
    for (const f of [...waiting, ...fallen.reverse()]) if (!chosen.some((c) => overlap(c, f))) chosen.push(f);
    const complete = async () => {
      const row = await this.prisma.publishSeriesSeason.findUnique({ where: { seriesId_season: { seriesId: series.id, season } } });
      const listed = episodesOf(row?.episodes ?? '[]');
      return listed.length > 0 && listed.every((e) => chosen.some((f) => covers(f, e.episode)));
    };
    if (!(await complete())) return false;
    await this.season(series, season, PACK_SEASON_AGE_MS);
    if (!(await complete())) return false;
    await this.beginPack(series, season, chosen.sort((a, b) => a.episode - b.episode));
    return true;
  }

  private async beginPack(series: PublishSeries, season: number, files: PublishSeriesFile[]): Promise<void> {
    const pack = await Promise.all(files.map(async (f) => newPackFile({ path: f.path, size: (await stat(f.path)).size, code: episodeCode(f) })));
    const upload = await this.prisma.upload.create({
      data: {
        filename: packTitle(series.title, season),
        filepath: pack[0].path,
        size: BigInt(pack.reduce((sum, f) => sum + f.size, 0)),
        packFiles: packText(pack),
        status: 'PENDING',
      },
      select: { id: true },
    });
    await this.prisma.publishSeriesFile.updateMany({ where: { id: { in: files.map((f) => f.id) } }, data: { uploadId: upload.id, startedAt: new Date() } });
    logger.info({ uploadId: upload.id, series: series.title, season: seasonCode(season), episodes: files.length }, 'Season pack of the plan started');
    await this.decide(upload.id);
  }

  /**
   * The method of a season changed by hand: what only waits for the user follows it. A paused pack
   * is undone, and so are the paused episodes that can join a pack; then the files go on.
   */
  private async regroup(series: PublishSeries, season: number): Promise<void> {
    const own = await this.prisma.publishSeriesSeason.findUnique({ where: { seriesId_season: { seriesId: series.id, season } }, select: { method: true } });
    const method = chosenMethod(season, own?.method, series.method, (await this.settings()).SERIES_METHOD);
    const { files, uploads } = await this.ofSeason(series.tmdbId, season);
    const paused = files.filter((f) => f.uploadId && uploads.get(f.uploadId)?.status === 'PAUSED' && Boolean(uploads.get(f.uploadId)!.packFiles) === (method === 'single'));
    if (method === 'pack' && this.wentAlone(files, uploads).length > paused.length) return;
    if (!paused.length) return;
    await this.undo([...new Set(paused.map((f) => f.uploadId!))]);
    logger.info({ series: series.title, season: seasonCode(season), episodes: codesOf(paused) }, method === 'pack' ? 'Paused episodes back to wait for their pack' : 'Paused pack undone: its episodes go one by one');
  }

  /** The setting for all changed: the files that wait may go now. */
  async methodChanged(): Promise<void> {
    for (const series of await this.prisma.publishSeries.findMany()) await this.goOn(series.tmdbId);
    this.changed();
  }

  private async begin(file: PublishSeriesFile, series: PublishSeries): Promise<void> {
    const upload = await this.prisma.upload.create({
      data: { filename: file.filename, filepath: file.path, size: file.size, status: 'PENDING' },
      select: { id: true },
    });
    await this.prisma.publishSeriesFile.update({ where: { id: file.id }, data: { uploadId: upload.id, startedAt: new Date() } });
    logger.info({ uploadId: upload.id, series: series.title, episode: episodeCode(file) }, 'Episode of the plan started');
    await this.season(series, file.season);
    await this.decide(upload.id);
  }

  /** Reads the file of a new upload and sends it where the series says. */
  private async decide(uploadId: string): Promise<void> {
    const found = await this.ofUpload(uploadId);
    if (!found) return;
    const { file, series, pack } = found;
    try {
      await this.uploads.read(uploadId, { filepath: file.path, filename: file.filename });
      // The one of each episode is chosen when the pack is made
      const twin = pack ? '' : await this.sameEpisode(file, series);
      if (twin) {
        await this.pause(uploadId, `Another file of ${episodeCode(file)} is already here: ${twin}`);
        return;
      }
      const after = afterOf(series?.after) ?? ((await this.settings()).SERIES_AFTER as SeriesAfter);
      if (after === 'upload') await this.uploads.enqueue(uploadId, file.path);
      else if (after === 'pause') await this.pause(uploadId, pack ? PACK_PAUSED_MESSAGE : PAUSED_MESSAGE);
      else await this.releaseLocally(uploadId, pack);
    } catch (error) {
      logger.error({ uploadId, error: (error as Error).message }, 'Failed to go on with an episode');
      await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'FAILED', error: (error as Error).message }, select: { id: true } }).catch(() => undefined);
      this.emit('failed', { uploadId });
    } finally {
      this.changed();
    }
  }

  /** The file of the same episode already on its way, "" when there is none. */
  private async sameEpisode(file: PublishSeriesFile, series: PublishSeries | null): Promise<string> {
    const names = series ? await this.prisma.publishSeriesName.findMany({ where: { tmdbId: series.tmdbId }, select: { key: true } }) : [];
    const keys = [...new Set([file.nameKey!, ...names.map((n) => n.key)])];
    const others = (await this.prisma.publishSeriesFile.findMany({ where: { nameKey: { in: keys }, season: file.season, uploadId: { not: null }, id: { not: file.id } } })).filter((o) => overlap(o, file));
    const uploads = await this.uploadsOf(others);
    return others.find((o) => !FALLEN.includes(episodeState(o, uploads.get(o.uploadId!)).state))?.filename ?? '';
  }

  private async pause(uploadId: string, message: string) {
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'PAUSED', holdMessage: message, error: null }, select: { id: true } });
    logger.info({ uploadId, reason: message }, 'Upload of the plan paused');
    this.emit('paused', { uploadId });
  }

  /** Released on this machine; when it cannot be, it stays paused with the reason. */
  private async releaseLocally(uploadId: string, pack: boolean) {
    // Not in the upload queue meanwhile, also if Wayfinderr stops now
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'PAUSED', holdMessage: pack ? PACK_PAUSED_MESSAGE : PAUSED_MESSAGE }, select: { id: true } });
    try {
      await this.uploads.releaseLocally(uploadId);
    } catch (error) {
      await this.pause(uploadId, `Not released locally: ${(error as Error).message}`);
    }
  }

  /** At the start: an episode still being read when Wayfinderr stopped is read again. */
  async resumePending(): Promise<void> {
    const pending = await this.prisma.upload.findMany({ where: { status: 'PENDING' }, select: { id: true } });
    for (const { id } of pending) if (await this.isEpisode(id)) await this.inTurn(() => this.decide(id));
  }

  async isEpisode(uploadId: string): Promise<boolean> {
    return (await this.prisma.publishSeriesFile.count({ where: { uploadId } })) > 0;
  }

  /** The joins its files come from (issue #238). */
  async joinsOf(uploadId: string): Promise<string[]> {
    const rows = await this.prisma.publishSeriesFile.findMany({ where: { uploadId, joinedId: { not: null } }, select: { joinedId: true } });
    return rows.map((r) => r.joinedId as string);
  }

  /** Which of these uploads are episodes, or packs, of the series. */
  async episodesOf(uploadIds: string[]): Promise<Set<string>> {
    const rows = await this.prisma.publishSeriesFile.findMany({ where: { uploadId: { in: uploadIds } }, select: { uploadId: true } });
    return new Set(rows.map((r) => r.uploadId as string));
  }

  /** A pack that came to nothing, with files that are in another one by now. */
  async replaced(uploadId: string): Promise<boolean> {
    const pack = packOf((await this.prisma.upload.findUnique({ where: { id: uploadId }, select: { packFiles: true } })) ?? {});
    return Boolean(pack) && (await this.prisma.publishSeriesFile.count({ where: { uploadId } })) < pack!.length;
  }

  /** What an upload holds: its episode, or (pack) the first of them with all the files. */
  private async ofUpload(uploadId: string) {
    const files = await this.prisma.publishSeriesFile.findMany({ where: { uploadId }, include: { name: true }, orderBy: { episode: 'asc' } });
    if (!files.length) return null;
    const { name, ...file } = files[0];
    const series = name?.tmdbId ? await this.prisma.publishSeries.findUnique({ where: { tmdbId: name.tmdbId } }) : null;
    const upload = await this.prisma.upload.findUnique({ where: { id: uploadId }, select: { packFiles: true } });
    return { file, files, name, series, pack: Boolean(upload?.packFiles) };
  }

  /** Uploads a paused episode or pack. */
  async upload(uploadId: string): Promise<void> {
    const upload = await this.prisma.upload.findUnique({ where: { id: uploadId }, select: { status: true, filepath: true, packFiles: true } });
    if (!upload) throw new PlanError('Upload not found', 404);
    if (upload.status !== 'PAUSED') throw new PlanError(`Upload is ${upload.status}, not paused`);
    const gone = missingFileOf(upload);
    if (gone) throw new PlanError(`The file is no longer here: ${gone}`);
    await this.prisma.upload.update({ where: { id: uploadId }, data: { holdMessage: null }, select: { id: true } });
    logger.info({ uploadId }, 'Paused upload of the plan sent by hand');
    await this.uploads.enqueue(uploadId, upload.filepath);
    this.changed();
  }

  /** The release name of an episode, or of a pack and its files; null when the upload is neither. */
  async releaseName(uploadId: string, analysis: ReleaseAnalysis, tag: string): Promise<WebName | null> {
    const found = await this.ofUpload(uploadId);
    if (!found) return null;
    const { file, files, name, series } = found;
    const s = await this.settings();
    const of = (f: Pick<PublishSeriesFile, 'season' | 'episode' | 'episodeEnd' | 'title' | 'service'>) => ({
      series: series?.title || name?.tmdbTitle || name?.title || '',
      code: episodeCode(f),
      episode: f.title,
      year: series?.year || name?.tmdbYear || '',
      service: serviceTag(f.service, parseServices(s.SERIES_SERVICES)),
      tag,
    });
    const pack = packOf((await this.prisma.upload.findUnique({ where: { id: uploadId }, select: { packFiles: true } })) ?? {});
    if (!pack) return buildWebName(s.SERIES_RELEASE_NAME, of(file), analysis);
    const byPath = new Map(files.map((f) => [f.path, f]));
    return buildPackName(
      s.SERIES_RELEASE_NAME,
      seasonCode(file.season),
      pack.map((p) => ({ of: of(byPath.get(p.path) ?? file), analysis: p.analysis ?? analysis }))
    );
  }

  /** Reads again the names that did not follow the template, once it or the one of the films changed. */
  readAgain(): Promise<void> {
    return this.inTurn(async () => {
      for (const file of await this.prisma.publishSeriesFile.findMany({ where: { nameKey: null, uploadId: null } })) {
        const gone = !existsSync(file.path);
        // A film, now that the template of the films reads it
        if (gone || (!(await this.reads(file.filename)) && (await this.uploads.film({ filepath: file.path, filename: file.filename })))) {
          await this.prisma.publishSeriesFile.delete({ where: { id: file.id } });
          this.changed();
        } else await this.read(file);
      }
    });
  }

  /** Starts again an episode whose upload was removed from the history. */
  async startFile(fileId: string): Promise<void> {
    await this.inTurn(async () => {
      const file = await this.prisma.publishSeriesFile.findUnique({ where: { id: fileId } });
      if (!file) throw new PlanError('Episode not found', 404);
      if (!existsSync(file.path)) throw new PlanError(`The file is no longer here: ${file.path}`);
      // Of a pack, all its files start again
      const same = file.uploadId ? (await this.prisma.publishSeriesFile.findMany({ where: { uploadId: file.uploadId } })).filter((f) => existsSync(f.path)) : [file];
      if (file.uploadId && (await this.prisma.upload.count({ where: { id: file.uploadId } })) > 0) throw new PlanError('The episode has its upload already');
      const ids = same.map((f) => f.id);
      await this.prisma.publishSeriesFile.updateMany({ where: { id: { in: ids } }, data: { uploadId: null, startedAt: null } });
      for (const id of ids) {
        const again = await this.prisma.publishSeriesFile.findUnique({ where: { id } });
        if (again) await this.advance(again);
      }
    });
  }

  // The plan

  /** Series on TMDB for the dialogs. */
  async search(query: string): Promise<ShowView[]> {
    const q = query.trim();
    if (!q) return [];
    return (await this.tmdb().searchTv(q)).slice(0, MAX_CANDIDATES).map(showOf);
  }

  /**
   * Adds a series to the plan; nameKey: the found title it is added from, tied to it from now on.
   * Its episodes already in the folder start now.
   */
  async add(tmdbId: unknown, after: unknown, nameKey: unknown, method?: unknown, dv?: unknown, userId?: string): Promise<PublishSeries> {
    if (!Number.isInteger(tmdbId) || (tmdbId as number) <= 0) throw new PlanError('tmdbId must be the TMDB id of the series', 400);
    const chosen = afterOf(after);
    const way = methodOf(method);
    const joined = dv === undefined ? false : this.checkDv(dv);
    let show: ShowView;
    try {
      show = showOf(await this.tmdb().tv(tmdbId as number));
    } catch (error) {
      if (error instanceof TmdbNotFoundError) throw new PlanError(`No series on TMDB with id ${tmdbId}`, 400);
      throw error;
    }
    const name = typeof nameKey === 'string' && nameKey ? await this.prisma.publishSeriesName.findUnique({ where: { key: nameKey } }) : null;
    if (nameKey && !name) throw new PlanError('That series is no longer among the found ones', 404);

    const before = await this.prisma.publishSeries.findUnique({ where: { tmdbId: show.tmdbId } });
    if (before && !name) throw new PlanError(`${show.title} is already in the plan`);
    const series = before ?? (await this.prisma.publishSeries.create({ data: { ...show, after: chosen, method: way, dv: joined, addedById: userId ?? null } }));
    const tied = { tmdbId: show.tmdbId, tmdbTitle: show.title, tmdbYear: show.year, posterPath: show.posterPath, ignored: false };
    if (name) await this.prisma.publishSeriesName.update({ where: { key: name.key }, data: tied });
    await this.prisma.publishSeriesName.updateMany({ where: { tmdbId: show.tmdbId }, data: { ignored: false } });
    if (before) logger.info({ series: show.title, tmdbId: show.tmdbId, name: name!.title }, 'Title tied to a series of the plan');
    else logger.info({ series: show.title, tmdbId: show.tmdbId, after: chosen ?? 'default', method: way ?? 'default', dv: joined }, 'Series added to the plan');
    this.changed();
    void this.goOn(show.tmdbId);
    return series;
  }

  /** The join asked for by hand: not without Dyadrr. */
  private checkDv(value: unknown): boolean {
    const dv = dvOf(value);
    if (dv && this.joins.problem()) throw new PlanError(this.joins.problem());
    return dv;
  }

  /** Starts the episodes of a series that wait in the folder, in order. */
  private goOn(tmdbId: number): Promise<void> {
    return this.inTurn(async () => {
      const files = await this.prisma.publishSeriesFile.findMany({
        where: { uploadId: null, name: { tmdbId } },
        orderBy: [{ season: 'asc' }, { episode: 'asc' }, { filename: 'asc' }],
      });
      // Of two versions of an episode not joined the HDR10 one goes, that every player shows right
      const second = (f: PublishSeriesFile) => Number(isDv5(f.hdr ?? ''));
      files.sort((a, b) => a.season - b.season || a.episode - b.episode || second(a) - second(b));
      for (const { id, path } of files) {
        // Read again: a pack takes more of them at once
        const file = existsSync(path) ? await this.prisma.publishSeriesFile.findUnique({ where: { id } }) : null;
        if (file) await this.advance(file);
      }
    }).catch((error) => logger.error({ tmdbId, error: (error as Error).message }, 'Failed to start the episodes of a series'));
  }

  /** What happens to its episodes once ready, how they go (null: as the settings say) and whether they are joined for Dolby Vision 8.1. */
  async update(id: string, body: { after?: unknown; method?: unknown; dv?: unknown }): Promise<PublishSeries> {
    const before = await this.prisma.publishSeries.findUnique({ where: { id } });
    if (!before) throw new PlanError('Series not found', 404);
    const data = {
      ...(body.after === undefined ? {} : { after: afterOf(body.after) }),
      ...(body.method === undefined ? {} : { method: methodOf(body.method) }),
      ...(body.dv === undefined ? {} : { dv: this.checkDv(body.dv) }),
    };
    if (!Object.keys(data).length) return before;
    const series = await this.prisma.publishSeries.update({ where: { id }, data });
    const changes = changesOf(before, series, LOGGED);
    if (changed(changes)) logger.info({ series: series.title, changes }, 'Series of the plan changed');
    this.changed();
    if (before.method !== series.method) {
      const own = await this.prisma.publishSeriesSeason.findMany({ where: { seriesId: id, method: { not: null } }, select: { season: true } });
      const follow = (await this.seasonsOf(series.tmdbId)).filter((n) => !own.some((o) => o.season === n));
      void this.follow(series, follow);
    }
    if (before.dv !== series.dv) {
      const own = await this.prisma.publishSeriesSeason.findMany({ where: { seriesId: id, dv: { not: null } }, select: { season: true } });
      void this.followDv(series, (await this.seasonsOf(series.tmdbId)).filter((n) => !own.some((o) => o.season === n)));
    }
    return series;
  }

  /** The method of one season and whether it is joined for Dolby Vision 8.1, null for those of its series. */
  async updateSeason(id: string, season: number, body: { method?: unknown; dv?: unknown }): Promise<void> {
    const series = await this.prisma.publishSeries.findUnique({ where: { id } });
    if (!series) throw new PlanError('Series not found', 404);
    if (!Number.isInteger(season) || season < 0) throw new PlanError('season must be its number', 400);
    if (body.method === undefined && body.dv === undefined) throw new PlanError('method or dv is needed', 400);
    const change: { method?: SeriesMethod | null; dv?: boolean | null } = {};
    if (body.method !== undefined) change.method = methodOf(body.method);
    if (body.dv !== undefined) change.dv = body.dv === null ? null : this.checkDv(body.dv);
    if (change.method === 'pack') {
      const { files, uploads } = await this.ofSeason(series.tmdbId, season);
      const gone = this.wentAlone(files, uploads).filter((f) => uploads.get(f.uploadId!)!.status !== 'PAUSED');
      if (gone.length) throw new PlanError(`Already on their own, no pack can be made: ${codesOf(gone)}`);
    }
    const where = { seriesId_season: { seriesId: id, season } };
    const before = await this.prisma.publishSeriesSeason.findUnique({ where });
    // Its episodes are still to be read from TMDB when there was nothing of it
    const after = await this.prisma.publishSeriesSeason.upsert({ where, create: { seriesId: id, season, ...change, checkedAt: new Date(0) }, update: change });
    const was = { method: before?.method ?? null, dv: before?.dv ?? null };
    const changes = changesOf(was, { method: after.method, dv: after.dv }, LOGGED);
    if (changed(changes)) logger.info({ series: series.title, season: seasonCode(season), changes }, 'Season of the plan changed');
    this.changed();
    if (change.method !== undefined) void this.follow(series, [season]);
    if (change.dv !== undefined && was.dv !== after.dv) void this.followDv(series, [season]);
  }

  /** After a change of the method: what waits goes the new way. */
  private async follow(series: PublishSeries, seasons: number[]): Promise<void> {
    await this.inTurn(async () => {
      for (const season of seasons) await this.regroup(series, season);
    }).catch((error) => logger.error({ series: series.title, error: (error as Error).message }, 'Failed to change how the episodes go'));
    await this.goOn(series.tmdbId);
    this.changed();
  }

  /** Out of the plan: its files and what already started stay as they are. */
  async remove(id: string): Promise<void> {
    const series = await this.prisma.publishSeries.findUnique({ where: { id } });
    if (!series) throw new PlanError('Series not found', 404);
    await this.prisma.publishSeries.delete({ where: { id } });
    logger.info({ series: series.title, tmdbId: series.tmdbId }, 'Series removed from the plan');
    this.changed();
  }

  /** Leaves a found series alone until it is taken off the list of the ignored ones. */
  async ignore(key: unknown, ignored: unknown): Promise<void> {
    if (typeof key !== 'string' || typeof ignored !== 'boolean') throw new PlanError('key and ignored are needed', 400);
    const name = await this.prisma.publishSeriesName.findUnique({ where: { key } });
    if (!name) throw new PlanError('Series not found', 404);
    await this.prisma.publishSeriesName.update({ where: { key }, data: { ignored } });
    logger.info({ series: name.tmdbTitle || name.title }, ignored ? 'Series ignored' : 'Series no longer ignored');
    this.changed();
    if (!ignored && name.tmdbId) void this.goOn(name.tmdbId);
  }

  // TMDB

  /** The episodes of a season, asked again when they are old; what is known stays when TMDB does not answer. */
  private async season(series: PublishSeries, season: number, age = SEASON_AGE_MS): Promise<void> {
    const where = { seriesId_season: { seriesId: series.id, season } };
    const known = await this.prisma.publishSeriesSeason.findUnique({ where });
    if (known && Date.now() - known.checkedAt.getTime() < age) return;
    try {
      const episodes: SeasonEpisode[] = (await this.tmdb().season(series.tmdbId, season)).map((e) => ({ episode: e.episode_number, title: e.name ?? '', airDate: e.air_date ?? '' }));
      const data = { episodes: JSON.stringify(episodes), checkedAt: new Date() };
      await this.prisma.publishSeriesSeason.upsert({ where, create: { seriesId: series.id, season, ...data }, update: data });
    } catch (error) {
      logger.warn({ series: series.title, season, error: (error as Error).message }, 'The episodes of a season could not be read from TMDB');
    }
  }

  /** The titles TMDB was never asked about, and the seasons with a file here that are old. */
  refresh(): Promise<void> {
    this.refreshing ??= (async () => {
      for (const name of await this.prisma.publishSeriesName.findMany({ where: { checkedAt: null, tmdbId: null, ignored: false } })) {
        const found = await this.identify(name, null);
        if (found.tmdbId) await this.goOn(found.tmdbId);
      }
      for (const series of await this.prisma.publishSeries.findMany()) {
        for (const season of await this.seasonsOf(series.tmdbId)) {
          await this.season(series, season);
          // TMDB can drop an episode the pack was waiting for
          if ((await this.goesAs(series, season)) === 'pack') await this.inTurn(() => this.tryPack(series, season, false));
          // A video that could not be read, or Dyadrr that was off
          if (await this.wantsDv(series, season)) await this.inTurn(() => this.lookAgain(series, season));
        }
      }
      this.changed();
    })()
      .catch((error) => logger.error({ error: (error as Error).message }, 'Failed to refresh the series'))
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  /** The episodes of a season that wait to be joined, looked at again. */
  private async lookAgain(series: PublishSeries, season: number): Promise<void> {
    if (this.joins.problem()) return;
    const { files } = await this.ofSeason(series.tmdbId, season);
    const waiting = files.filter((f) => !f.uploadId && !isSource(f) && !isWhole(f) && existsSync(f.path));
    for (const f of waiting) {
      const other = waiting.some((o) => o.id !== f.id && overlap(o, f));
      const now = f.hdr === null || other ? await this.prisma.publishSeriesFile.findUnique({ where: { id: f.id } }) : null;
      if (now) await this.advance(now);
    }
  }

  private async seasonsOf(tmdbId: number): Promise<number[]> {
    const files = await this.prisma.publishSeriesFile.findMany({ where: { name: { tmdbId } }, select: { season: true }, distinct: ['season'] });
    return files.map((f) => f.season).sort((a, b) => a - b);
  }

  // What the Plan page shows

  private async uploadsOf(files: Pick<PublishSeriesFile, 'uploadId'>[]): Promise<Map<string, UploadRow>> {
    const ids = files.map((f) => f.uploadId).filter((id): id is string => Boolean(id));
    const rows = await this.prisma.upload.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, progress: true, error: true, holdMessage: true, releaseStatus: true, releaseName: true, releaseMessage: true, packFiles: true },
    });
    return new Map(rows.map((r) => [r.id, r]));
  }

  async view(today = new Date().toISOString().slice(0, 10)) {
    const [series, names, files, settings] = await Promise.all([
      this.prisma.publishSeries.findMany({ include: { seasons: true }, orderBy: { title: 'asc' } }),
      this.prisma.publishSeriesName.findMany(),
      this.prisma.publishSeriesFile.findMany({ orderBy: [{ season: 'asc' }, { episode: 'asc' }, { createdAt: 'asc' }] }),
      this.settings(),
    ]);
    const uploads = await this.uploadsOf(files);
    const joins = new Map((await this.joins.byIds(files.flatMap((f) => [f.joinId, f.joinedId]))).map((j) => [j.id, j]));
    const problem = this.joins.problem();
    const services = parseServices(settings.SERIES_SERVICES);
    const planned = new Set(series.map((s) => s.tmdbId));
    const byKey = new Map(names.map((n) => [n.key, n]));
    // A file that waits and is no longer there is not shown
    // nor are the two versions of a joined one, that took their place
    const here = files.filter((f) => (f.uploadId || existsSync(f.path)) && !(f.joinId && joins.get(f.joinId)?.status === 'JOINED'));

    const group = (n: PublishSeriesName) => {
      const waiting = here.filter((f) => f.nameKey === n.key && !f.uploadId);
      return {
        key: n.key,
        title: n.title,
        tmdb: n.tmdbId ? { tmdbId: n.tmdbId, title: n.tmdbTitle, originalTitle: '', year: n.tmdbYear, posterPath: n.posterPath } : null,
        files: waiting.map((f) => ({ id: f.id, filename: f.filename, code: episodeCode(f), service: serviceTag(f.service, services) || f.service, createdAt: f.createdAt })),
      };
    };

    return {
      series: series.map((s) => {
        const own = here.filter((f) => f.nameKey && byKey.get(f.nameKey)?.tmdbId === s.tmdbId);
        return {
          id: s.id,
          tmdbId: s.tmdbId,
          title: s.title,
          originalTitle: s.originalTitle,
          year: s.year,
          posterPath: s.posterPath,
          after: s.after,
          method: s.method,
          dv: s.dv,
          createdAt: s.createdAt,
          seasons: [...new Set(own.map((f) => f.season))].map((season) => {
            const inSeason = own.filter((f) => f.season === season);
            const row = s.seasons.find((x) => x.season === season);
            const onTmdb = episodesOf(row?.episodes ?? '[]');
            const chosen = chosenMethod(season, row?.method, s.method, settings.SERIES_METHOD);
            const method = chosen === 'pack' && this.wentAlone(inSeason, uploads).length ? 'single' : chosen;
            const dv = row?.dv ?? s.dv;
            const asked = !dv && (row?.dv ?? null) === null ? inSeason.filter(isAsked) : [];
            const numbers = new Set([...onTmdb.map((e) => e.episode), ...inSeason.flatMap((f) => Array.from({ length: (f.episodeEnd ?? f.episode) - f.episode + 1 }, (_, i) => f.episode + i))]);
            const episodes = [...numbers]
              .sort((a, b) => a - b)
              .map((episode) => this.episode(episode, onTmdb.find((e) => e.episode === episode), inSeason, { uploads, joins, services, today, method, dv, asked, problem }));
            return {
              season,
              /** Its own choice, null when it follows its series. */
              ownMethod: row?.method ?? null,
              /** The choice, and how it goes: one that already went one by one goes on that way. */
              chosen,
              method,
              /** Joined for Dolby Vision 8.1: its own choice, null when it follows its series, and what it is. */
              ownDv: row?.dv ?? null,
              dv,
              /** Whether TMDB said its episodes: no pack is made without. */
              listed: onTmdb.length > 0,
              ...this.pack(method, inSeason, episodes, uploads),
              services: [...new Set(inSeason.map((f) => serviceTag(f.service, services) || f.service).filter(Boolean))],
              episodes,
            };
          }),
        };
      }),
      found: names
        .filter((n) => !n.ignored && !(n.tmdbId && planned.has(n.tmdbId)))
        .map(group)
        .filter((g) => g.files.length > 0),
      ignored: names.filter((n) => n.ignored).map(group),
      unread: here.filter((f) => !f.nameKey).map((f) => ({ id: f.id, filename: f.filename, createdAt: f.createdAt })),
      template: settings.SERIES_FILE_NAME,
      after: settings.SERIES_AFTER as SeriesAfter,
      method: settings.SERIES_METHOD as SeriesMethod,
      /** Why nothing can be joined for Dolby Vision 8.1, "" when it can. */
      joinDisabled: problem,
    };
  }

  /** The pack of a season as the page shows it: its upload, or the episodes it still waits for. */
  private pack(method: SeriesMethod, files: PublishSeriesFile[], episodes: EpisodeView[], uploads: Map<string, UploadRow>): { pack: PackView | null; waitsFor: number[] } {
    const packs = files.filter((f) => f.uploadId && uploads.get(f.uploadId)?.packFiles);
    const file = packs.find((f) => isLive(f, uploads.get(f.uploadId!))) ?? packs.sort((a, b) => Number(b.startedAt) - Number(a.startedAt))[0];
    const upload = file && uploads.get(file.uploadId!);
    if (upload) return { pack: { ...episodeState(file, upload), files: packOf(upload)?.length ?? 0, upload: uploadView(upload) }, waitsFor: [] };
    if (method !== 'pack') return { pack: null, waitsFor: [] };
    return { pack: null, waitsFor: episodes.filter((e) => ['missing', 'upcoming', 'gone', 'asked', 'half', 'joining', 'unjoined'].includes(e.state)).map((e) => e.episode) };
  }

  private episode(
    episode: number,
    onTmdb: SeasonEpisode | undefined,
    files: PublishSeriesFile[],
    around: {
      uploads: Map<string, UploadRow>;
      joins: Map<string, PublishDoviJoin>;
      services: ReturnType<typeof parseServices>;
      today: string;
      method: SeriesMethod;
      dv: boolean;
      /** The files in Dolby Vision profile 5 that wait for the answer of the season. */
      asked: PublishSeriesFile[];
      problem: string;
    }
  ): EpisodeView {
    const { uploads, joins, services, today, method, dv, asked, problem } = around;
    const own = files
      .filter((f) => covers(f, episode))
      .map((file) => ({ file, upload: file.uploadId ? uploads.get(file.uploadId) : undefined, join: joins.get(file.joinId ?? file.joinedId ?? '') }))
      .map((x) => ({ ...x, ...(this.joinState(x.file, x.join, dv, problem) ?? this.askedState(x.file, asked) ?? episodeState(x.file, x.upload)) }));
    // More files of an episode: the one that went on counts, not the one that failed
    const ranks: ((state: EpisodeState) => boolean)[] = [
      (x) => ![...FALLEN, 'paused', 'asked', 'half', 'unjoined'].includes(x),
      (x) => x === 'paused',
      (x) => x === 'unjoined',
      (x) => x === 'asked',
      (x) => x === 'half',
    ];
    const best = ranks.map((rank) => own.find((x) => rank(x.state))).find(Boolean) ?? own[own.length - 1];
    const base = { episode, title: onTmdb?.title || best?.file.title || '', airDate: onTmdb?.airDate ?? '' };
    if (!best) {
      return { ...base, state: outOn(base.airDate, today) ? 'missing' : 'upcoming', message: '', fileId: null, filename: '', service: '', upload: null, join: null };
    }
    const { file, upload, state } = best;
    // While a pack is waited for, a second file of an episode is only told: the first one goes in it
    const twin = method === 'pack' && state === 'waiting' ? own.find((x) => x !== best && x.state === 'waiting') : undefined;
    const message = twin ? `Another file of ${episodeCode(file)} is here too, the first one goes in the pack: ${twin.file.filename}` : best.message;
    return {
      ...base,
      state,
      message,
      fileId: file.id,
      filename: file.filename,
      service: serviceTag(file.service, services) || file.service,
      upload: upload ? uploadView(upload) : null,
      join: best.join ? joinView(best.join) : null,
    };
  }

  /** The state of a file that waits for the answer of its season, or is the other version of one that does. */
  private askedState(file: PublishSeriesFile, asked: PublishSeriesFile[]): { state: EpisodeState; message: string } | null {
    return !file.uploadId && asked.some((a) => overlap(a, file)) ? { state: 'asked', message: '' } : null;
  }

  /** Where a file to be joined for Dolby Vision 8.1 stands; null when it goes on as the others. */
  private joinState(file: PublishSeriesFile, join: PublishDoviJoin | undefined, dv: boolean, problem: string): { state: EpisodeState; message: string } | null {
    if (file.uploadId) return null;
    if (isSource(file)) return joinFell(join) ? { state: 'unjoined', message: join!.message } : { state: 'joining', message: '' };
    if (!dv || isWhole(file)) return null;
    return { state: 'half', message: problem || (file.hdr === null ? 'Its video could not be read: it is tried again within the hour' : waitMessage(file.hdr)) };
  }
}
