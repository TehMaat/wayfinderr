/**
 * The films that arrive ready as a WEB-DL (issue #237), in the folder of the ripped ones: told by
 * their name, checked on the file, tied to their film of the plan, then uploaded, released on this
 * machine or paused as the setting says. No twin is looked for and no source torrent is removed.
 */
import { EventEmitter } from 'node:events';
import { PrismaClient, PublishWebFilm } from '@prisma/client';
import logger from '../../config/logger.js';
import type { ReleaseAnalysis } from '../../services/release/name.js';
import { buildWebName, WebName } from '../../services/release/webName.js';
import { normalizeTitle } from '../../services/ripper/tmdb.js';
import type { MediaInfo } from '../../types/index.js';
import { parseServices, Service, serviceTag } from './episodeName.js';
import { FilmName, parseFilmName, strayService } from './filmName.js';
import { isOpen, PLAN_DOING, PLAN_TODO, PlanError } from './plan.js';
import { readSettings, SeriesAfter } from './settings.js';
import { discSigns } from './webCheck.js';

/** Why a film waits for the user (Upload.holdMessage). */
export const WEB_PAUSED_MESSAGE = 'The film is ready: upload it or release it locally';

/** An upload that came to nothing does not stand in the way of another file of the same film. */
const FALLEN = ['FAILED', 'SKIPPED', 'CANCELLED'];

export interface WebFilmUploads {
  enqueue(uploadId: string, filepath: string): Promise<void>;
  releaseLocally(uploadId: string): Promise<void>;
}

export interface KnownFilm {
  id: number;
  title: string;
  year: number | null;
}

/** A WEB-DL film as the API returns it with its upload. */
export interface WebFilmView {
  title: string;
  year: number | null;
  tmdbId: number | null;
  service: string;
  /** The tag of the service, "" when it is not in the table. */
  tag: string;
  signs: string;
}

export class WebFilmService extends EventEmitter {
  constructor(
    private prisma: PrismaClient,
    /** The film of a name on TMDB, only when there is no doubt. */
    private identify: (name: { title: string; year: number | null }) => Promise<KnownFilm | null>,
    private uploads: WebFilmUploads,
    private env: NodeJS.ProcessEnv = process.env
  ) {
    super();
  }

  private settings() {
    return readSettings(this.prisma, this.env);
  }

  /** The table of the services; empty when the one of the environment cannot be read. */
  private servicesOf(text: string): Service[] {
    try {
      return parseServices(text);
    } catch {
      return [];
    }
  }

  /** Whether a new file of the watch folder is a WEB-DL film: then it is kept as one. */
  async recognize(uploadId: string, filename: string, media: MediaInfo): Promise<boolean> {
    const s = await this.settings();
    const services = parseServices(s.SERIES_SERVICES);
    const name = parseFilmName(filename, s.FILM_WEB_FILE_NAME, services);
    const signs = name ? discSigns(media) : '';
    if (!name || (!name.tag && signs)) {
      // With no service of the table, a disc is a disc. A service at the end is a WEB-DL written otherwise
      const service = name ? '' : strayService(filename, services);
      if (service) logger.warn({ uploadId, filename, service, template: s.FILM_WEB_FILE_NAME }, 'The name of a WEB-DL film does not follow the template: it goes on as the other files');
      return false;
    }
    const film = await this.filmOf(name);
    if (!film) logger.warn({ uploadId, filename, title: name.title, year: name.year }, 'A WEB-DL film was not found on TMDB: its title is the one of the file');
    const data = {
      title: film?.title || name.title,
      year: film?.year ?? name.year,
      tmdbId: film?.id ?? null,
      service: name.service,
      suffix: name.suffix,
      signs,
    };
    await this.prisma.publishWebFilm.upsert({ where: { uploadId }, create: { uploadId, ...data }, update: data });
    logger.info({ uploadId, filename, ...data }, 'WEB-DL film arrived');
    if (!name.tag) logger.warn({ uploadId, filename, service: name.service }, 'The service of a WEB-DL film is not in the table: it is asked with the release name');
    if (film) await this.toPlan(film.id);
    return true;
  }

  /** The film: the one of the plan with this title and year, else the one on TMDB. */
  private async filmOf(name: FilmName): Promise<KnownFilm | null> {
    const wanted = normalizeTitle(name.title);
    const planned = (await this.prisma.publishPlanEntry.findMany({ where: name.year ? { releaseDate: { startsWith: String(name.year) } } : {} })).filter((e) =>
      [e.title, e.originalTitle].some((t) => t && normalizeTitle(t) === wanted)
    );
    if (planned.length === 1) return { id: planned[0].tmdbId, title: planned[0].title, year: Number(planned[0].releaseDate.slice(0, 4)) || name.year };
    try {
      return await this.identify(name);
    } catch (error) {
      logger.warn({ title: name.title, error: (error as Error).message }, 'A WEB-DL film could not be looked for on TMDB');
      return null;
    }
  }

  /** Its film of the plan is in progress and made from a WEB-DL, unless it already has the .torrent of a disc. */
  private async toPlan(tmdbId: number): Promise<void> {
    const entry = await this.prisma.publishPlanEntry.findUnique({ where: { tmdbId }, include: { torrents: { select: { position: true } } } });
    if (!entry || !isOpen(entry)) return;
    const webDl = entry.webDl || entry.torrents.length === 0;
    await this.prisma.publishPlanEntry.update({
      where: { id: entry.id },
      data: { webDl, ...(entry.status === PLAN_TODO && webDl ? { status: PLAN_DOING } : {}) },
    });
    if (webDl && !entry.webDl) logger.info({ film: entry.title, tmdbId }, 'Film of the plan made from a WEB-DL: its file arrived');
    this.emit('plan');
  }

  /** Sends a WEB-DL film where the setting says; one in doubt waits for the user. */
  async decide(uploadId: string): Promise<void> {
    const film = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, include: { upload: { select: { filepath: true } } } });
    if (!film) return;
    if (film.signs) {
      await this.pause(uploadId, `The name says WEB-DL, but the file has the signs of a disc: ${film.signs}`);
      return;
    }
    const twin = await this.sameFilm(film);
    if (twin) {
      await this.pause(uploadId, `Another WEB-DL of this film is already here: ${twin}`);
      return;
    }
    const after = (await this.settings()).FILM_WEB_AFTER as SeriesAfter;
    if (after === 'upload') {
      await this.uploads.enqueue(uploadId, film.upload.filepath);
      return;
    }
    // Not in the upload queue meanwhile, also if Wayfinderr stops now
    await this.pause(uploadId, WEB_PAUSED_MESSAGE, after === 'local');
    if (after !== 'local') return;
    try {
      await this.uploads.releaseLocally(uploadId);
    } catch (error) {
      await this.pause(uploadId, `Not released locally: ${(error as Error).message}`);
    }
  }

  private async sameFilm(film: PublishWebFilm): Promise<string> {
    const same = film.tmdbId ? { tmdbId: film.tmdbId } : { tmdbId: null, title: film.title, year: film.year };
    const other = await this.prisma.publishWebFilm.findFirst({
      where: { ...same, uploadId: { not: film.uploadId }, upload: { status: { notIn: FALLEN } } },
      include: { upload: { select: { filename: true } } },
    });
    return other?.upload.filename ?? '';
  }

  private async pause(uploadId: string, message: string, quiet = false) {
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'PAUSED', holdMessage: message, error: null }, select: { id: true } });
    if (quiet) return;
    logger.info({ uploadId, reason: message }, 'WEB-DL film paused');
    this.emit('paused', { uploadId });
  }

  private async pausedFilm(uploadId: string) {
    const film = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, include: { upload: { select: { status: true, filepath: true } } } });
    if (!film) throw new PlanError('Not a WEB-DL film', 404);
    if (film.upload.status !== 'PAUSED') throw new PlanError(`Upload is ${film.upload.status}, not paused`);
    return film;
  }

  /** Uploads a paused film, by hand: what was in doubt is settled. */
  async upload(uploadId: string): Promise<void> {
    const film = await this.pausedFilm(uploadId);
    await this.prisma.publishWebFilm.update({ where: { uploadId }, data: { signs: '' } });
    await this.prisma.upload.update({ where: { id: uploadId }, data: { holdMessage: null }, select: { id: true } });
    logger.info({ uploadId, title: film.title }, 'Paused WEB-DL film sent by hand');
    await this.uploads.enqueue(uploadId, film.upload.filepath);
  }

  /** A paused film that is not a WEB-DL after all: it goes on as the files of the rips. */
  async notWebDl(uploadId: string): Promise<void> {
    const film = await this.pausedFilm(uploadId);
    await this.prisma.publishWebFilm.delete({ where: { uploadId } });
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'PENDING', holdMessage: null }, select: { id: true } });
    logger.info({ uploadId, title: film.title }, 'Not a WEB-DL: the film goes on as a rip');
    this.emit('plan');
    this.emit('rip', { uploadId, filepath: film.upload.filepath });
  }

  /** The service the name did not give, chosen with the release name. */
  async setService(uploadId: string, service: unknown): Promise<void> {
    const services = parseServices((await this.settings()).SERIES_SERVICES);
    if (typeof service !== 'string' || !serviceTag(service, services)) throw new PlanError('The service is not in the table (Settings)', 400);
    const { count } = await this.prisma.publishWebFilm.updateMany({ where: { uploadId }, data: { service } });
    if (!count) throw new PlanError('Not a WEB-DL film', 404);
    logger.info({ uploadId, service }, 'Service of a WEB-DL film chosen');
  }

  async isWebFilm(uploadId: string): Promise<boolean> {
    return (await this.prisma.publishWebFilm.count({ where: { uploadId } })) > 0;
  }

  /** Those of these uploads that are WEB-DL films. */
  async viewsOf(uploadIds: string[]): Promise<Map<string, WebFilmView>> {
    const rows = await this.prisma.publishWebFilm.findMany({ where: { uploadId: { in: uploadIds } } });
    if (!rows.length) return new Map();
    const services = this.servicesOf((await this.settings()).SERIES_SERVICES);
    return new Map(rows.map(({ uploadId, title, year, tmdbId, service, signs }) => [uploadId, { title, year, tmdbId, service, tag: serviceTag(service, services), signs }]));
  }

  async tmdbIdOf(uploadId: string): Promise<number | null> {
    return (await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, select: { tmdbId: true } }))?.tmdbId ?? null;
  }

  /** The release name of a film from its template; null for an upload that is not a WEB-DL film. */
  async releaseName(uploadId: string, analysis: ReleaseAnalysis, tag: string, version: string): Promise<WebName | null> {
    const film = await this.prisma.publishWebFilm.findUnique({ where: { uploadId } });
    if (!film) return null;
    const s = await this.settings();
    const services = this.servicesOf(s.SERIES_SERVICES);
    const service = serviceTag(film.service, services);
    const name = buildWebName(s.FILM_WEB_RELEASE_NAME, { title: film.title, year: String(film.year ?? ''), version, service, tag }, analysis);
    return { ...name, film: { service, services } };
  }
}
