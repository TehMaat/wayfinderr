/**
 * The films that arrive ready as a WEB-DL (issue #237), in the folder of the episodes (#284) or in the
 * one of the ripped ones: told by their name, checked on the file, tied to their film of the plan, then uploaded, released on this
 * machine or paused as the setting says. No twin is looked for and no source torrent is removed.
 *
 * A film of the plan can be joined for Dolby Vision 8.1 (issue #238): it waits, paused, for its two
 * versions, that Dyadrr makes into one (doviJoins.ts). The joined file is then an upload of its own.
 * One in Dolby Vision profile 5 that is not to be joined waits too: it is asked what to do (issue #286).
 */
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient, PublishDoviJoin, PublishWebFilm } from '@prisma/client';
import logger from '../../config/logger.js';
import type { ReleaseAnalysis } from '../../services/release/name.js';
import { buildWebName, WebName } from '../../services/release/webName.js';
import { normalizeTitle } from '../../services/ripper/tmdb.js';
import type { MediaInfo } from '../../types/index.js';
import { WAITS_DISC } from './discDvService.js';
import { DV5_MESSAGE, Dv5Question, dv5Question, givesDv, hdrOf, isDv5, isToJoin, DoviJoins, joinFell, JoinOwner, JoinView, joinView, videoKind, waitMessage } from './doviJoins.js';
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
  /** Its media info, as for any file. */
  read(filepath: string): Promise<MediaInfo>;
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
  /** It waits to be joined for Dolby Vision 8.1, or could not be: uploaded now, it goes without. */
  toJoin: boolean;
  /** Its join: under way, not gone, or the one its file comes from. */
  join: JoinView | null;
  /** In Dolby Vision profile 5, it is asked whether to wait for its HDR10 version (issue #286). */
  dv5: Dv5Question | null;
}

/** S01E02 in a name, also when the rest does not follow the template of the episodes. */
const EPISODE_CODE = /(?<![\p{L}\p{N}])S\d{1,3}[ ._]?E\d{1,4}/iu;

/** Why an upload of a film to be joined is paused: to know it again. */
const JOINING_MESSAGE = 'Being joined for Dolby Vision 8.1 with ';

export class WebFilmService extends EventEmitter implements JoinOwner {
  constructor(
    private prisma: PrismaClient,
    /** The film of a name on TMDB, only when there is no doubt. */
    private identify: (name: { title: string; year: number | null }) => Promise<KnownFilm | null>,
    private uploads: WebFilmUploads,
    private joins: DoviJoins,
    /** Its film of the plan, put there when it is not, is to be joined for Dolby Vision 8.1. */
    private planJoin: (tmdbId: number, userId?: string) => Promise<void>,
    private env: NodeJS.ProcessEnv = process.env
  ) {
    super();
    joins.addOwner(this);
    joins.on('progress', () => this.emit('plan'));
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

  /** Whether a file of the WEB-DL folder is a film by its name alone: one with SxxExx is an episode written otherwise. */
  async namesFilm(filename: string): Promise<boolean> {
    if (EPISODE_CODE.test(filename)) return false;
    const s = await this.settings();
    return parseFilmName(filename, s.FILM_WEB_FILE_NAME, this.servicesOf(s.SERIES_SERVICES)) !== null;
  }

  /** Whether a new file is a WEB-DL film: then it is kept as one. */
  async recognize(uploadId: string, filename: string, media: MediaInfo): Promise<boolean> {
    // The joined file: its name is not the one of the template (a restart in the middle)
    if ((await this.prisma.publishWebFilm.count({ where: { uploadId, joinedId: { not: null } } })) > 0) return true;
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
    const webDl = entry.webDl || (entry.torrents.length === 0 && !entry.discDv);
    await this.prisma.publishPlanEntry.update({
      where: { id: entry.id },
      data: { webDl, ...(entry.status === PLAN_TODO && (webDl || entry.discDv) ? { status: PLAN_DOING } : {}) },
    });
    if (webDl && !entry.webDl) logger.info({ film: entry.title, tmdbId }, 'Film of the plan made from a WEB-DL: its file arrived');
    this.emit('plan');
  }

  /** Sends a WEB-DL film where the setting says; one in doubt waits for the user. next: files of it still to be looked at. */
  async decide(uploadId: string, next: string[] = []): Promise<void> {
    const film = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, include: { upload: { select: { filepath: true, filename: true, mediaInfo: true } } } });
    if (!film) return;
    if (film.signs) {
      await this.pause(uploadId, `The name says WEB-DL, but the file has the signs of a disc: ${film.signs}`);
      return;
    }
    if (await this.givesToDisc(film)) return;
    if (await this.waitsToJoin(film)) return;
    if (await this.asksDv5(film, next)) {
      await this.pause(uploadId, DV5_MESSAGE);
      return;
    }
    const twin = await this.sameFilm(film, next);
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

  /** Whether its Dolby Vision goes into the UHD of its film (issue #272): it waits, and discDvService.ts joins the two. */
  private async givesToDisc(film: PublishWebFilm & { upload: { mediaInfo: string | null } }): Promise<boolean> {
    if (!film.tmdbId || film.joinedId || film.dvAlone || !givesDv(hdrOf(film.upload.mediaInfo))) return false;
    const entry = await this.prisma.publishPlanEntry.findUnique({ where: { tmdbId: film.tmdbId }, select: { status: true, discDv: true } });
    if (!entry?.discDv || !isOpen(entry)) return false;
    // Done already with another one
    if ((await this.prisma.publishDvPair.count({ where: { tmdbId: film.tmdbId, join: { status: { in: ['JOINING', 'JOINED'] } } } })) > 0) return false;
    await this.pause(film.uploadId, this.joins.problem() || WAITS_DISC);
    this.emit('for-disc', { tmdbId: film.tmdbId });
    return true;
  }

  /** The other files of a film, but those that came to nothing. */
  private othersOf(film: PublishWebFilm, next: string[] = []) {
    const same = film.tmdbId ? { tmdbId: film.tmdbId } : { tmdbId: null, title: film.title, year: film.year };
    return this.prisma.publishWebFilm.findMany({
      where: { ...same, uploadId: { notIn: [film.uploadId, ...next] }, upload: { status: { notIn: [...FALLEN, 'MERGED'] } } },
      include: { upload: { select: { filename: true, status: true, mediaInfo: true } } },
    });
  }

  private async sameFilm(film: PublishWebFilm, next: string[]): Promise<string> {
    return (await this.othersOf(film, next))[0]?.upload.filename ?? '';
  }

  // In Dolby Vision profile 5, without the join (issue #286)

  /** Whether it is asked what to do with a film: not when another file of it goes already, but for an HDR10 one that waits. */
  private async asksDv5(film: PublishWebFilm & { upload: { mediaInfo: string | null } }, next: string[]): Promise<boolean> {
    if (film.joinedId || film.dvAlone || !isDv5(hdrOf(film.upload.mediaInfo)) || (await this.wantsDv(film))) return false;
    return (await this.othersOf(film, next)).every((o) => o.upload.status === 'PAUSED' && !o.joinedId && videoKind(hdrOf(o.upload.mediaInfo)) === 'hdr');
  }

  /**
   * The answer: wait turns on the join of its film of the plan, put there when it is not, and with the
   * HDR10 version already here the two are sent to Dyadrr; otherwise the film goes where the setting says.
   */
  async answerDv5(uploadId: string, wait: unknown, userId?: string): Promise<void> {
    if (typeof wait !== 'boolean') throw new PlanError('wait must be true or false', 400);
    const film = await this.pausedFilm(uploadId);
    const question = dv5Question(film.upload, film.tmdbId, this.joins.problem());
    if (!question) throw new PlanError('The film does not wait for this answer any more');
    if (wait) {
      if (question.problem) throw new PlanError(question.problem);
      await this.planJoin(film.tmdbId!, userId);
      logger.info({ uploadId, title: film.title }, 'WEB-DL film in Dolby Vision profile 5: it waits for its HDR10 version');
      await this.toPlan(film.tmdbId!);
      await this.dvChanged(film.tmdbId!);
      return;
    }
    await this.prisma.publishWebFilm.update({ where: { uploadId }, data: { dvAlone: true } });
    await this.prisma.upload.update({ where: { id: uploadId }, data: { holdMessage: null }, select: { id: true } });
    logger.info({ uploadId, title: film.title }, 'WEB-DL film in Dolby Vision profile 5 published as it is, by hand');
    // An HDR10 version that waits stays paused
    await this.decide(uploadId, (await this.othersOf(film)).filter((o) => o.upload.status === 'PAUSED').map((o) => o.uploadId));
    this.emit('plan');
  }

  // Joined for Dolby Vision 8.1 (issue #238)

  private async wantsDv(film: Pick<PublishWebFilm, 'tmdbId'>): Promise<boolean> {
    if (!film.tmdbId) return false;
    return Boolean((await this.prisma.publishPlanEntry.findUnique({ where: { tmdbId: film.tmdbId }, select: { dv: true } }))?.dv);
  }

  /** Whether a film waits for its other version, whatever happens; with both here they are sent to Dyadrr. */
  private async waitsToJoin(film: PublishWebFilm & { upload: { mediaInfo: string | null; filename: string } }): Promise<boolean> {
    if (film.joinedId || film.dvAlone || !(await this.wantsDv(film))) return false;
    const hdr = hdrOf(film.upload.mediaInfo);
    const kind = videoKind(hdr);
    if (kind === 'both') return false;
    const others = await this.prisma.publishWebFilm.findMany({
      where: { tmdbId: film.tmdbId, uploadId: { not: film.uploadId }, upload: { status: { notIn: [...FALLEN, 'MERGED'] } } },
      include: { upload: { select: { filename: true, filepath: true, status: true, mediaInfo: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const joins = new Map((await this.joins.byIds(others.map((o) => o.joinId))).map((j) => [j.id, j]));
    // One of them goes on already, or is being joined: this one is told as another file of the film
    if (others.some((o) => o.upload.status !== 'PAUSED' || o.joinedId || o.dvAlone || (o.joinId && !joinFell(joins.get(o.joinId))))) return false;
    const wanted = kind === 'dv' ? 'hdr' : kind === 'hdr' ? 'dv' : null;
    const other = others
      .filter((o) => !o.signs && existsSync(o.upload.filepath))
      .sort((a, b) => Number(Boolean(a.joinId)) - Number(Boolean(b.joinId)))
      .find((o) => videoKind(hdrOf(o.upload.mediaInfo)) === wanted);
    const problem = this.joins.problem();
    if (!other || problem) {
      await this.pause(film.uploadId, problem || waitMessage(hdr));
      return true;
    }
    const mine = await this.prisma.publishWebFilm.findUniqueOrThrow({ where: { id: film.id }, include: { upload: { select: { filename: true, filepath: true } } } });
    const [base, dv] = kind === 'hdr' ? [mine, other] : [other, mine];
    // One of a join that did not go leaves it: its companion there is left out
    for (const o of others) if (o !== other && o.joinId && o.joinId === other.joinId) await this.leaveOut(o.uploadId, mine.upload.filename);
    const name = [base.title, base.year && `(${base.year})`].filter(Boolean).join(' ').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
    const join = await this.joins.begin(base.upload.filepath, dv.upload.filepath, name);
    await this.prisma.publishWebFilm.updateMany({ where: { id: { in: [base.id, dv.id] } }, data: { joinId: join.id } });
    await this.pause(base.uploadId, `${JOINING_MESSAGE}${dv.upload.filename}`, true);
    await this.pause(dv.uploadId, `${JOINING_MESSAGE}${base.upload.filename}`, true);
    if (join.status !== 'JOINING') await this.ended(join);
    this.emit('plan');
    return true;
  }

  private sourcesOf(joinId: string) {
    return this.prisma.publishWebFilm.findMany({ where: { joinId }, include: { upload: { select: { filename: true, filepath: true, status: true, mediaInfo: true } } } });
  }

  /** JoinOwner: the joined file becomes an upload of the film, in the place of the two. */
  async take(join: PublishDoviJoin): Promise<void> {
    const sources = await this.sourcesOf(join.id);
    const base = sources.find((s) => s.upload.filepath === join.basePath);
    if (!base || (await this.prisma.publishWebFilm.count({ where: { joinedId: join.id } })) > 0) return;
    const media = await this.uploads.read(join.outputPath);
    const { title, year, tmdbId, service } = base;
    const upload = await this.prisma.upload.create({
      data: {
        filename: path.basename(join.outputPath),
        filepath: join.outputPath,
        size: BigInt((await stat(join.outputPath)).size),
        status: 'PENDING',
        mediaInfo: JSON.stringify(media),
        hasItalianAudio: media.hasItalianAudio,
        hasItalianSubtitles: media.hasItalianSubtitles,
        webFilm: { create: { title, year, tmdbId, service, joinedId: join.id } },
      },
    });
    // Its two versions are done with; one sent on its own meanwhile is left alone
    await this.prisma.upload.updateMany({ where: { id: { in: sources.map((s) => s.uploadId) }, status: 'PAUSED' }, data: { status: 'MERGED', holdMessage: null } });
    this.emit('detected', { uploadId: upload.id, filename: upload.filename, mediaInfo: media, size: upload.size.toString() });
  }

  /** JoinOwner: the joined film goes where the setting says; one that could not be joined waits, with the reason. */
  async ended(join: PublishDoviJoin): Promise<void> {
    const sources = await this.sourcesOf(join.id);
    if (!sources.length) return;
    if (join.status === 'JOINED') {
      const joined = await this.prisma.publishWebFilm.findFirst({ where: { joinedId: join.id, upload: { status: 'PENDING' } } });
      if (joined) await this.decide(joined.uploadId);
    } else if (join.status !== 'STOPPED') {
      for (const s of sources) if (s.upload.status === 'PAUSED') await this.pause(s.uploadId, `Not joined for Dolby Vision 8.1: ${join.message}`);
    }
    this.emit('plan');
  }

  /** Whether a paused film waits to be joined, or could not be. */
  private async toJoin(film: PublishWebFilm & { upload: { mediaInfo: string | null } }): Promise<boolean> {
    return isToJoin(film, film.upload.mediaInfo, await this.wantsDv(film));
  }

  /** A film to be joined goes on without, by hand; its other version is left out. */
  private async goAlone(film: PublishWebFilm & { upload: { filename: string; mediaInfo: string | null } }): Promise<void> {
    if (!(await this.toJoin(film))) return;
    if (film.joinId) await this.joins.stopJoin(film.joinId);
    const others = await this.prisma.publishWebFilm.findMany({ where: { tmdbId: film.tmdbId, uploadId: { not: film.uploadId }, joinedId: null, dvAlone: false, signs: '', upload: { status: 'PAUSED' } } });
    await this.prisma.publishWebFilm.update({ where: { id: film.id }, data: { dvAlone: true, joinId: null } });
    for (const o of others) await this.leaveOut(o.uploadId, film.upload.filename);
    logger.info({ uploadId: film.uploadId, title: film.title }, 'WEB-DL film sent on without Dolby Vision 8.1 by hand');
  }

  private async leaveOut(uploadId: string, other: string): Promise<void> {
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'SKIPPED', holdMessage: null, error: `Left out: the film goes on with ${other}` }, select: { id: true } });
    this.emit('skipped', { uploadId });
  }

  /** The two versions of a film are sent to Dyadrr again. */
  async retryJoin(uploadId: string): Promise<void> {
    const film = await this.pausedFilm(uploadId);
    if (!film.joinId) throw new PlanError('There is nothing to try again');
    const join = await this.joins.retry(film.joinId);
    const sources = await this.sourcesOf(join.id);
    for (const s of sources) {
      const other = sources.find((o) => o !== s);
      if (s.upload.status === 'PAUSED' && other) await this.pause(s.uploadId, `${JOINING_MESSAGE}${other.upload.filename}`, true);
    }
    if (join.status !== 'JOINING') await this.ended(join);
    this.emit('plan');
  }

  /** The join of a film of the plan turned on or off by hand: its paused files follow it. */
  async dvChanged(tmdbId: number): Promise<void> {
    const films = await this.prisma.publishWebFilm.findMany({ where: { tmdbId, signs: '', joinedId: null, dvAlone: false, upload: { status: 'PAUSED' } }, include: { upload: { select: { mediaInfo: true } } }, orderBy: { createdAt: 'asc' } });
    const joins = new Map((await this.joins.byIds(films.map((f) => f.joinId))).map((j) => [j.id, j]));
    // One whose Dolby Vision goes into a disc's file now stays as it is (issue #272)
    const busy = new Set((await this.prisma.publishDvPair.findMany({ where: { dvUploadId: { in: films.map((f) => f.uploadId) }, join: { status: 'JOINING' } }, select: { dvUploadId: true } })).map((p) => p.dvUploadId));
    const free = films.filter((f) => !busy.has(f.uploadId) && (!f.joinId || joinFell(joins.get(f.joinId))));
    await this.prisma.publishWebFilm.updateMany({ where: { id: { in: free.map((f) => f.id) } }, data: { joinId: null } });
    // One at a time: the first starts, or finds the other. Without the join the HDR10 one is the first
    const kindOf = (f: (typeof free)[number]) => Number(videoKind(hdrOf(f.upload.mediaInfo)) !== 'hdr');
    free.sort((a, b) => kindOf(a) - kindOf(b));
    for (const [i, { id, uploadId }] of free.entries()) {
      const now = await this.prisma.publishWebFilm.findUnique({ where: { id }, select: { joinId: true, upload: { select: { status: true } } } });
      if (now && !now.joinId && now.upload.status === 'PAUSED') await this.decide(uploadId, free.slice(i + 1).map((f) => f.uploadId));
    }
    this.emit('plan');
  }

  private async pause(uploadId: string, message: string, quiet = false) {
    await this.prisma.upload.update({ where: { id: uploadId }, data: { status: 'PAUSED', holdMessage: message, error: null }, select: { id: true } });
    if (quiet) return;
    logger.info({ uploadId, reason: message }, 'WEB-DL film paused');
    this.emit('paused', { uploadId });
  }

  private async pausedFilm(uploadId: string) {
    const film = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, include: { upload: { select: { status: true, filepath: true, filename: true, mediaInfo: true, holdMessage: true } } } });
    if (!film) throw new PlanError('Not a WEB-DL film', 404);
    if (film.upload.status !== 'PAUSED') throw new PlanError(`Upload is ${film.upload.status}, not paused`);
    return film;
  }

  /** Uploads a paused film, by hand: what was in doubt is settled. */
  async upload(uploadId: string): Promise<void> {
    const film = await this.pausedFilm(uploadId);
    await this.goAlone(film);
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

  /** The join its file comes from (issue #238). */
  async joinsOf(uploadId: string): Promise<string[]> {
    const film = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, select: { joinedId: true } });
    return film?.joinedId ? [film.joinedId] : [];
  }

  async isWebFilm(uploadId: string): Promise<boolean> {
    return (await this.prisma.publishWebFilm.count({ where: { uploadId } })) > 0;
  }

  /** Those of these uploads that are WEB-DL films. */
  async viewsOf(uploadIds: string[]): Promise<Map<string, WebFilmView>> {
    const rows = await this.prisma.publishWebFilm.findMany({ where: { uploadId: { in: uploadIds } }, include: { upload: { select: { status: true, mediaInfo: true, holdMessage: true } } } });
    if (!rows.length) return new Map();
    const services = this.servicesOf((await this.settings()).SERIES_SERVICES);
    const joins = new Map((await this.joins.byIds(rows.flatMap((r) => [r.joinId, r.joinedId]))).map((j) => [j.id, j]));
    const views = new Map<string, WebFilmView>();
    for (const film of rows) {
      const { uploadId, title, year, tmdbId, service, signs } = film;
      const join = joins.get(film.joinId ?? film.joinedId ?? '');
      views.set(uploadId, { title, year, tmdbId, service, tag: serviceTag(service, services), signs, toJoin: !signs && (await this.toJoin(film)), join: join ? joinView(join) : null, dv5: dv5Question(film.upload, tmdbId, this.joins.problem()) });
    }
    return views;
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
