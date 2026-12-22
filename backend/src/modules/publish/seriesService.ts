/**
 * The series published as WEB-DL (issue #236), one episode at a time.
 *
 * A file that arrives in the folder of the series is read from its name (episodeName.ts) and its
 * series is looked for on TMDB. When the series is in the plan the episode goes on: uploaded,
 * released on this machine, or paused, as the series says or the setting for all. When it is not,
 * nothing is done to the file: the series is among the found ones, to add or to ignore.
 *
 * An episode has its own road: it is an Upload like the films, but it never goes through the merges,
 * the search of a twin or the clean-up of the torrents (index.ts asks isEpisode()).
 */
import { EventEmitter } from 'events';
import { existsSync } from 'fs';
import { stat } from 'fs/promises';
import { PrismaClient, PublishSeries, PublishSeriesFile, PublishSeriesName, Upload } from '@prisma/client';
import logger from '../../config/logger.js';
import type { FileDetectedEvent } from '../../services/fileWatcher.js';
import { changed, changesOf } from '../../services/logs/changes.js';
import type { ReleaseAnalysis } from '../../services/release/name.js';
import { buildWebName, WebName } from '../../services/release/webName.js';
import { normalizeTitle } from '../../services/ripper/tmdb.js';
import { episodeCode, parseEpisodeName, parseServices, readable, seriesQueries, serviceTag } from './episodeName.js';
import { PlanError } from './plan.js';
import { PublishSettings, readSettings, SERIES_AFTER, SeriesAfter } from './settings.js';
import { Episode, FoundShow, outOn, TmdbNotFoundError, yearOf } from './tmdb.js';

const HOUR = 3_600_000;
/** How often what could not be asked to TMDB, or is old, is asked again. */
const REFRESH_EVERY_MS = HOUR;
/** A season on air gets its new episodes and dates. */
const SEASON_AGE_MS = 12 * HOUR;
const MAX_CANDIDATES = 8;

export const PAUSED_MESSAGE = 'The episode is ready: it waits for you';

/** What the service asks of TMDB (tmdb.ts). */
export interface SeriesTmdb {
  tv(id: number): Promise<Pick<FoundShow, 'id' | 'name' | 'original_name' | 'first_air_date' | 'poster_path'>>;
  searchTv(query: string, year?: number | null): Promise<FoundShow[]>;
  season(id: number, season: number): Promise<Episode[]>;
}

/** What the service does with an upload (index.ts). */
export interface SeriesUploads {
  /** Reads its media info into the upload and says to the browser that it is there. */
  read(uploadId: string, event: FileDetectedEvent): Promise<void>;
  enqueue(uploadId: string, filepath: string): Promise<void>;
  /** Moves it into the release folder of the client on this machine, with the name of the template. */
  releaseLocally(uploadId: string): Promise<void>;
}

/** A series as the dialogs show it. */
export interface ShowView {
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: string;
  posterPath: string;
}

export type EpisodeState = 'missing' | 'upcoming' | 'waiting' | 'paused' | 'working' | 'uploaded' | 'released' | 'skipped' | 'failed' | 'gone';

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
  upload: { id: string; status: string; progress: number; releaseStatus: string | null; releaseName: string | null } | null;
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

type UploadRow = Pick<Upload, 'id' | 'status' | 'progress' | 'error' | 'holdMessage' | 'releaseStatus' | 'releaseName' | 'releaseMessage'>;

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

/** Its upload came to nothing: another file of the same episode can take its place. */
const FALLEN: EpisodeState[] = ['skipped', 'failed'];

const covers = (f: Pick<PublishSeriesFile, 'episode' | 'episodeEnd'>, episode: number) => f.episode <= episode && episode <= (f.episodeEnd ?? f.episode);
const overlap = (a: Pick<PublishSeriesFile, 'episode' | 'episodeEnd'>, b: Pick<PublishSeriesFile, 'episode' | 'episodeEnd'>) =>
  a.episode <= (b.episodeEnd ?? b.episode) && b.episode <= (a.episodeEnd ?? a.episode);

/** What a series logs when it changes (issue #235). */
const LOGGED = { ignore: ['id', 'createdAt', 'updatedAt'] };

const afterOf = (value: unknown): SeriesAfter | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && (SERIES_AFTER as readonly string[]).includes(value)) return value as SeriesAfter;
  throw new PlanError(`after must be one of ${SERIES_AFTER.join(', ')}, or null for the setting`, 400);
};

export class SeriesService extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  /** One file at a time: two that arrive together never start the same episode twice. */
  private chain: Promise<unknown> = Promise.resolve();
  private refreshing: Promise<void> | null = null;

  constructor(
    private prisma: PrismaClient,
    /** Throws a PlanError without a key of TMDB. */
    private tmdb: () => SeriesTmdb,
    private uploads: SeriesUploads,
    private env: NodeJS.ProcessEnv = process.env
  ) {
    super();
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
    if (file.uploadId || !file.nameKey) return;
    const name = await this.prisma.publishSeriesName.findUnique({ where: { key: file.nameKey } });
    const series = name?.tmdbId && !name.ignored ? await this.prisma.publishSeries.findUnique({ where: { tmdbId: name.tmdbId } }) : null;
    if (!name || !series) {
      if (name && !name.ignored) logger.info({ filename: file.filename, series: name.tmdbTitle || name.title }, 'Series not in the plan: its file is left alone');
      this.changed();
      return;
    }
    await this.begin(file, series);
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
    const { file, series } = found;
    try {
      await this.uploads.read(uploadId, { filepath: file.path, filename: file.filename });
      const twin = await this.sameEpisode(file, series);
      if (twin) {
        await this.pause(uploadId, `Another file of ${episodeCode(file)} is already here: ${twin}`);
        return;
      }
      const after = afterOf(series?.after) ?? ((await this.settings()).SERIES_AFTER as SeriesAfter);
      if (after === 'upload') await this.uploads.enqueue(uploadId, file.path);
      else if (after === 'pause') await this.pause(uploadId, PAUSED_MESSAGE);
      else await this.releaseLocally(uploadId);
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
    logger.info({ uploadId, reason: message }, 'Episode paused');
    this.emit('paused', { uploadId });
  }

  /** Released on this machine; when it cannot be, it stays paused with the reason. */
  private async releaseLocally(uploadId: string) {
    // Not in the upload queue meanwhile, also if Wayfinderr stops now
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'PAUSED', holdMessage: PAUSED_MESSAGE }, select: { id: true } });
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

  private async ofUpload(uploadId: string) {
    const file = await this.prisma.publishSeriesFile.findUnique({ where: { uploadId }, include: { name: true } });
    if (!file) return null;
    const { name, ...rest } = file;
    const series = name?.tmdbId ? await this.prisma.publishSeries.findUnique({ where: { tmdbId: name.tmdbId } }) : null;
    return { file: rest, name, series };
  }

  /** Uploads a paused episode. */
  async upload(uploadId: string): Promise<void> {
    const upload = await this.prisma.upload.findUnique({ where: { id: uploadId }, select: { status: true, filepath: true } });
    if (!upload) throw new PlanError('Upload not found', 404);
    if (upload.status !== 'PAUSED') throw new PlanError(`Upload is ${upload.status}, not paused`);
    if (!existsSync(upload.filepath)) throw new PlanError(`The file is no longer here: ${upload.filepath}`);
    await this.prisma.upload.update({ where: { id: uploadId }, data: { holdMessage: null }, select: { id: true } });
    logger.info({ uploadId }, 'Paused episode sent by hand');
    await this.uploads.enqueue(uploadId, upload.filepath);
    this.changed();
  }

  /** The release name of an episode; null when the upload is not one. */
  async releaseName(uploadId: string, analysis: ReleaseAnalysis, tag: string): Promise<WebName | null> {
    const found = await this.ofUpload(uploadId);
    if (!found) return null;
    const { file, name, series } = found;
    const s = await this.settings();
    return buildWebName(
      s.SERIES_RELEASE_NAME,
      {
        series: series?.title || name?.tmdbTitle || name?.title || '',
        code: episodeCode(file),
        episode: file.title,
        year: series?.year || name?.tmdbYear || '',
        service: serviceTag(file.service, parseServices(s.SERIES_SERVICES)),
        tag,
      },
      analysis
    );
  }

  /** Reads again the names that did not follow the template, once it changed. */
  readAgain(): Promise<void> {
    return this.inTurn(async () => {
      for (const file of await this.prisma.publishSeriesFile.findMany({ where: { nameKey: null, uploadId: null } })) {
        if (existsSync(file.path)) await this.read(file);
        else await this.prisma.publishSeriesFile.delete({ where: { id: file.id } });
      }
    });
  }

  /** Starts again an episode whose upload was removed from the history. */
  async startFile(fileId: string): Promise<void> {
    await this.inTurn(async () => {
      const file = await this.prisma.publishSeriesFile.findUnique({ where: { id: fileId } });
      if (!file) throw new PlanError('Episode not found', 404);
      if (!existsSync(file.path)) throw new PlanError(`The file is no longer here: ${file.path}`);
      if (file.uploadId && (await this.prisma.upload.count({ where: { id: file.uploadId } })) > 0) throw new PlanError('The episode has its upload already');
      await this.advance(await this.prisma.publishSeriesFile.update({ where: { id: fileId }, data: { uploadId: null, startedAt: null } }));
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
  async add(tmdbId: unknown, after: unknown, nameKey: unknown): Promise<PublishSeries> {
    if (!Number.isInteger(tmdbId) || (tmdbId as number) <= 0) throw new PlanError('tmdbId must be the TMDB id of the series', 400);
    const chosen = afterOf(after);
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
    const series = before ?? (await this.prisma.publishSeries.create({ data: { ...show, after: chosen } }));
    const tied = { tmdbId: show.tmdbId, tmdbTitle: show.title, tmdbYear: show.year, posterPath: show.posterPath, ignored: false };
    if (name) await this.prisma.publishSeriesName.update({ where: { key: name.key }, data: tied });
    await this.prisma.publishSeriesName.updateMany({ where: { tmdbId: show.tmdbId }, data: { ignored: false } });
    if (before) logger.info({ series: show.title, tmdbId: show.tmdbId, name: name!.title }, 'Title tied to a series of the plan');
    else logger.info({ series: show.title, tmdbId: show.tmdbId, after: chosen ?? 'default' }, 'Series added to the plan');
    this.changed();
    void this.goOn(show.tmdbId);
    return series;
  }

  /** Starts the episodes of a series that wait in the folder, in order. */
  private goOn(tmdbId: number): Promise<void> {
    return this.inTurn(async () => {
      const files = await this.prisma.publishSeriesFile.findMany({
        where: { uploadId: null, name: { tmdbId } },
        orderBy: [{ season: 'asc' }, { episode: 'asc' }, { filename: 'asc' }],
      });
      for (const file of files) if (existsSync(file.path)) await this.advance(file);
    }).catch((error) => logger.error({ tmdbId, error: (error as Error).message }, 'Failed to start the episodes of a series'));
  }

  async update(id: string, body: { after?: unknown }): Promise<PublishSeries> {
    const before = await this.prisma.publishSeries.findUnique({ where: { id } });
    if (!before) throw new PlanError('Series not found', 404);
    if (body.after === undefined) return before;
    const series = await this.prisma.publishSeries.update({ where: { id }, data: { after: afterOf(body.after) } });
    const changes = changesOf(before, series, LOGGED);
    if (changed(changes)) logger.info({ series: series.title, changes }, 'Series of the plan changed');
    this.changed();
    return series;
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
  private async season(series: PublishSeries, season: number): Promise<void> {
    const where = { seriesId_season: { seriesId: series.id, season } };
    const known = await this.prisma.publishSeriesSeason.findUnique({ where });
    if (known && Date.now() - known.checkedAt.getTime() < SEASON_AGE_MS) return;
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
        for (const season of await this.seasonsOf(series.tmdbId)) await this.season(series, season);
      }
      this.changed();
    })()
      .catch((error) => logger.error({ error: (error as Error).message }, 'Failed to refresh the series'))
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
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
      select: { id: true, status: true, progress: true, error: true, holdMessage: true, releaseStatus: true, releaseName: true, releaseMessage: true },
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
    const services = parseServices(settings.SERIES_SERVICES);
    const planned = new Set(series.map((s) => s.tmdbId));
    const byKey = new Map(names.map((n) => [n.key, n]));
    // A file that waits and is no longer there is not shown
    const here = files.filter((f) => f.uploadId || existsSync(f.path));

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
          createdAt: s.createdAt,
          seasons: [...new Set(own.map((f) => f.season))].map((season) => {
            const inSeason = own.filter((f) => f.season === season);
            const onTmdb = episodesOf(s.seasons.find((x) => x.season === season)?.episodes ?? '[]');
            const numbers = new Set([...onTmdb.map((e) => e.episode), ...inSeason.flatMap((f) => Array.from({ length: (f.episodeEnd ?? f.episode) - f.episode + 1 }, (_, i) => f.episode + i))]);
            return {
              season,
              services: [...new Set(inSeason.map((f) => serviceTag(f.service, services) || f.service).filter(Boolean))],
              episodes: [...numbers]
                .sort((a, b) => a - b)
                .map((episode) => this.episode(episode, onTmdb.find((e) => e.episode === episode), inSeason, uploads, services, today)),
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
    };
  }

  private episode(
    episode: number,
    onTmdb: SeasonEpisode | undefined,
    files: PublishSeriesFile[],
    uploads: Map<string, UploadRow>,
    services: ReturnType<typeof parseServices>,
    today: string
  ): EpisodeView {
    const own = files
      .filter((f) => covers(f, episode))
      .map((file) => ({ file, upload: file.uploadId ? uploads.get(file.uploadId) : undefined }))
      .map((x) => ({ ...x, ...episodeState(x.file, x.upload) }));
    // More files of an episode: the one that went on counts, not the one that failed
    const best = own.find((x) => !FALLEN.includes(x.state) && x.state !== 'paused') ?? own.find((x) => !FALLEN.includes(x.state)) ?? own[own.length - 1];
    const base = { episode, title: onTmdb?.title || best?.file.title || '', airDate: onTmdb?.airDate ?? '' };
    if (!best) {
      return { ...base, state: outOn(base.airDate, today) ? 'missing' : 'upcoming', message: '', fileId: null, filename: '', service: '', upload: null };
    }
    const { file, upload, state, message } = best;
    return {
      ...base,
      state,
      message,
      fileId: file.id,
      filename: file.filename,
      service: serviceTag(file.service, services) || file.service,
      upload: upload ? { id: upload.id, status: upload.status, progress: upload.progress, releaseStatus: upload.releaseStatus, releaseName: upload.releaseName } : null,
    };
  }
}
