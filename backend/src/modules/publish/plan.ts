/**
 * The release plan (issue #206): the films the user wants to release, moved from bookrr. A film is
 * to do, in progress (its sources are downloading), downloaded (they are complete on a client),
 * done (an upload of the user on the tracker, or by hand) or dropped. Its .torrent files are
 * SourceTorrent rows linked by PublishPlanTorrent (two for a merge, whose pair is a MergePlan).
 * Ported from bookrr's internal/store/plan.go and plantorrents.go.
 */
import { Prisma, PrismaClient, PublishPlanEntry, PublishPlanTorrent } from '@prisma/client';
import type { TrackerUpload } from './unit3d.js';
import { editionOf } from './edition.js';
import { isMovie } from './release.js';

export const PLAN_TODO = 'todo';
export const PLAN_DOING = 'doing';
/** Its .torrent files are complete on a client: to be released. */
export const PLAN_DOWNLOADED = 'downloaded';
export const PLAN_DONE = 'done';
export const PLAN_DROPPED = 'dropped';
export const PLAN_STATUSES = [PLAN_TODO, PLAN_DOING, PLAN_DOWNLOADED, PLAN_DONE, PLAN_DROPPED] as const;
const OPEN = [PLAN_TODO, PLAN_DOING, PLAN_DOWNLOADED];

/** How many .torrent files a film takes: two when the release is a merge of two sources. */
export const MAX_PLAN_TORRENTS = 2;
/** How many films can be added at once. */
export const MAX_PLAN_BULK = 200;
export const MAX_NOTE = 1000;

/** A film made from a WEB-DL (issue #237) takes no .torrent. */
export const FROM_WEB_DL = 'The film is made from a WEB-DL: it needs no .torrent';

export class PlanError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

export const validStatus = (s: unknown): s is (typeof PLAN_STATUSES)[number] =>
  typeof s === 'string' && (PLAN_STATUSES as readonly string[]).includes(s);

/** Still to be released (to do, in progress or downloaded). */
export const isOpen = (e: Pick<PublishPlanEntry, 'status'>) => OPEN.includes(e.status);
/** Its source is still to find: once downloaded, there is no need to search it. */
export const isSourcing = (e: Pick<PublishPlanEntry, 'status'>) => e.status === PLAN_TODO || e.status === PLAN_DOING;

export type PlanEntryWithTorrents = PublishPlanEntry & { torrents: PublishPlanTorrent[] };

/** A film read from TMDB, to add. */
export interface PlanMovie {
  tmdbId: number;
  imdbId: number;
  title: string;
  originalTitle: string;
  releaseDate: string;
  posterPath: string;
}

/** The pair of torrents of a merge film, "a,b" sorted; "" when the film does not have two. */
export const mergeHashes = (torrents: Pick<PublishPlanTorrent, 'infoHash'>[]): string =>
  torrents.length === MAX_PLAN_TORRENTS ? torrents.map((t) => t.infoHash).sort().join(',') : '';

/** The first version the names of the film's torrents, then of its best release, say after its title: only offered, never chosen. */
export const suggestedVersion = (e: Pick<PublishPlanEntry, 'title' | 'originalTitle'>, names: string[]): string => {
  for (const n of names) {
    const v = editionOf(n, e.title, e.originalTitle);
    if (v) return v;
  }
  return '';
};

const TMDB_LINK = /themoviedb\.org\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(movie|tv)\/(\d+)/;
const IMDB_ID = /\btt(\d{5,10})\b/i;

/** What the user typed for a film: its TMDB id, its link on TMDB, or its IMDb id ("tt0133093", or the link). */
export type FilmQuery = { tmdbId: number } | { imdbId: number };

export const parseFilmQuery = (q: string): FilmQuery => {
  const s = q.trim();
  const link = TMDB_LINK.exec(s);
  if (link) {
    if (link[1] === 'tv') throw new PlanError("It's a TV series: the plan only takes films for now", 400);
    return { tmdbId: Number(link[2]) };
  }
  if (/^\d+$/.test(s) && Number(s) > 0) return { tmdbId: Number(s) };
  const imdb = IMDB_ID.exec(s);
  if (imdb) return { imdbId: Number(imdb[1]) };
  throw new PlanError("Enter the film's TMDB id, its themoviedb.org link or its IMDb id (tt…)", 400);
};

/**
 * The open films of the plan the user uploaded after adding them (an upload from before is the
 * version the plan is meant to replace), each with the first such upload: they become done.
 */
export const completions = (
  entries: Pick<PublishPlanEntry, 'id' | 'tmdbId' | 'status' | 'createdAt'>[],
  uploads: TrackerUpload[]
): { id: string; releaseId: number }[] => {
  const out: { id: string; releaseId: number }[] = [];
  for (const e of entries) {
    if (!isOpen(e)) continue;
    let first: TrackerUpload | null = null;
    for (const u of uploads) {
      if (u.tmdbId !== e.tmdbId || !isMovie(u.category, u.name, u.tvdbId)) continue;
      const at = Date.parse(u.createdAt);
      if (!Number.isFinite(at) || at < e.createdAt.getTime()) continue;
      if (!first || at < Date.parse(first.createdAt)) first = u;
    }
    if (first) out.push({ id: e.id, releaseId: first.id });
  }
  return out;
};

const withTorrents = { torrents: { orderBy: { position: 'asc' } } } satisfies Prisma.PublishPlanEntryInclude;

/** The films of the plan in the database: shared by the main thread and the worker. */
export class PlanStore {
  constructor(private prisma: PrismaClient) {}

  /** The films, the last added first. */
  list(): Promise<PlanEntryWithTorrents[]> {
    return this.prisma.publishPlanEntry.findMany({ include: withTorrents, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  }

  get(id: string): Promise<PlanEntryWithTorrents | null> {
    return this.prisma.publishPlanEntry.findUnique({ where: { id }, include: withTorrents });
  }

  async find(id: string): Promise<PlanEntryWithTorrents> {
    const e = await this.get(id);
    if (!e) throw new PlanError('Film not found in the plan', 404);
    return e;
  }

  /** The TMDB ids of every film of the plan, whatever its status: the Missing films page greys out "To the plan" on them (issue #215). */
  async tmdbIds(): Promise<number[]> {
    const rows = await this.prisma.publishPlanEntry.findMany({ select: { tmdbId: true }, orderBy: { tmdbId: 'asc' } });
    return rows.map((r) => r.tmdbId);
  }

  byTmdb(tmdbId: number) {
    return this.prisma.publishPlanEntry.findUnique({ where: { tmdbId } });
  }

  /** Adds a film, to do; PlanError if it is there already. */
  async add(movie: PlanMovie, extra: { source?: string; sourceTitle?: string; note?: string; addedById?: string } = {}): Promise<PlanEntryWithTorrents> {
    if (!(movie.tmdbId > 0)) throw new PlanError('Film without TMDB id', 400);
    try {
      return await this.prisma.publishPlanEntry.create({
        data: {
          ...movie,
          status: PLAN_TODO,
          source: extra.source?.trim().slice(0, 200) ?? '',
          sourceTitle: extra.sourceTitle?.trim().slice(0, 200) ?? '',
          note: extra.note?.trim().slice(0, MAX_NOTE) ?? '',
          addedById: extra.addedById ?? null,
        },
        include: withTorrents,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new PlanError('The film is already in the plan');
      throw err;
    }
  }

  /**
   * Changes status, note and version. Done by hand, it is linked to no upload; back to an open
   * status, it forgets the upload that completed it. Downloaded by hand or not, it keeps when it was
   * downloaded: put back to do, it is not made downloaded again by itself until its torrents are
   * sent again. Returns the film and whether its version changed.
   */
  async update(
    id: string,
    change: { status?: string; note?: string; version?: string | null; webDl?: boolean; dv?: boolean; discDv?: boolean }
  ): Promise<{ entry: PlanEntryWithTorrents; versionChanged: boolean; dvChanged: boolean; discDvChanged: boolean }> {
    const e = await this.find(id);
    const data: Prisma.PublishPlanEntryUpdateInput = {};
    if (change.note !== undefined) data.note = change.note.trim().slice(0, MAX_NOTE);
    if (change.status !== undefined && change.status !== e.status) {
      if (!validStatus(change.status)) throw new PlanError('Invalid status', 400);
      const now = new Date();
      data.status = change.status;
      data.releaseId = null;
      data.doneAt = change.status === PLAN_DONE ? now : null;
      if (change.status === PLAN_DOWNLOADED && !e.downloadedAt) data.downloadedAt = now;
    }
    const versionChanged = change.version !== undefined && change.version !== e.version;
    if (change.version !== undefined) data.version = change.version;
    // Joined for Dolby Vision 8.1 from its two WEB-DL versions (issue #238): it is made from a WEB-DL
    // From a disc, with the Dolby Vision of a WEB-DL (issue #272): one or the other
    const webDl = change.dv ? true : change.discDv ? false : change.webDl;
    const dv = webDl === false ? false : (change.dv ?? e.dv);
    if (webDl !== undefined && webDl !== e.webDl) {
      if (webDl && e.torrents.length > 0) throw new PlanError('Remove its .torrent files first: a WEB-DL arrives ready');
      data.webDl = webDl;
    }
    if (dv !== e.dv) data.dv = dv;
    const discDv = webDl ? false : (change.discDv ?? e.discDv);
    if (discDv !== e.discDv) data.discDv = discDv;
    await this.prisma.publishPlanEntry.update({ where: { id }, data });
    return { entry: await this.find(id), versionChanged, dvChanged: dv !== e.dv, discDvChanged: discDv !== e.discDv };
  }

  /** An open film done by an upload of the user on the tracker. */
  async complete(id: string, releaseId: number): Promise<boolean> {
    const { count } = await this.prisma.publishPlanEntry.updateMany({
      where: { id, status: { in: OPEN } },
      data: { status: PLAN_DONE, releaseId, doneAt: new Date() },
    });
    return count > 0;
  }

  /** The open films the user uploaded after adding them become done; how many. */
  async completeUploaded(uploads: TrackerUpload[]): Promise<number> {
    const entries = await this.prisma.publishPlanEntry.findMany({ where: { status: { in: OPEN } } });
    let done = 0;
    for (const c of completions(entries, uploads)) if (await this.complete(c.id, c.releaseId)) done++;
    return done;
  }

  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.publishPlanEntry.deleteMany({ where: { id } });
    if (count === 0) throw new PlanError('Film not found in the plan', 404);
  }

  /**
   * Links a .torrent (a SourceTorrent, by its info hash) to a film: at position 1 or 2 replacing
   * the one there, or with 0 at the first free one. A new file puts a downloaded film back in
   * progress: it is made downloaded again by itself once complete too.
   */
  async setTorrent(planId: string, position: number, infoHash: string): Promise<number> {
    const e = await this.find(planId);
    if (e.webDl) throw new PlanError(FROM_WEB_DL);
    if (!Number.isInteger(position) || position < 0 || position > MAX_PLAN_TORRENTS) throw new PlanError('Invalid position: 1 or 2', 400);
    const used = new Map(e.torrents.map((t) => [t.position, t.infoHash]));
    if (position === 0) {
      position = [1, 2].find((p) => !used.has(p)) ?? 0;
      if (position === 0) throw new PlanError('The film has two .torrent files already: replace or remove one');
    }
    for (const [p, h] of used) if (p !== position && h === infoHash) throw new PlanError('This .torrent is already loaded on the film');
    if (used.get(position) === infoHash) return position;
    await this.prisma.$transaction([
      this.prisma.publishPlanTorrent.upsert({
        where: { planId_position: { planId, position } },
        create: { planId, position, infoHash },
        update: { infoHash, sentClientId: null, sentAt: null, createdAt: new Date() },
      }),
      this.prisma.publishPlanEntry.update({
        where: { id: planId },
        data: { downloadedAt: null, ...(e.status === PLAN_DOWNLOADED ? { status: PLAN_DOING } : {}) },
      }),
    ]);
    return position;
  }

  /** Unlinks a .torrent from a film (the SourceTorrent and the clients keep it). */
  async removeTorrent(planId: string, position: number): Promise<void> {
    const { count } = await this.prisma.publishPlanTorrent.deleteMany({ where: { planId, position } });
    if (count === 0) throw new PlanError('No .torrent at this position', 404);
  }

  /** A .torrent was sent to a client: the film is in progress (if it was to do), and made downloaded again once complete. */
  async markSent(planId: string, position: number, clientId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.publishPlanTorrent.update({ where: { planId_position: { planId, position } }, data: { sentClientId: clientId, sentAt: new Date() } }),
      this.prisma.publishPlanEntry.updateMany({ where: { id: planId, status: PLAN_TODO }, data: { status: PLAN_DOING } }),
      this.prisma.publishPlanEntry.update({ where: { id: planId }, data: { downloadedAt: null } }),
    ]);
  }

  /**
   * Makes downloaded the films to do or in progress whose .torrent files are all complete on a
   * client (complete: the info hashes done somewhere), unless they were downloaded already since
   * they were last sent (the user put them back). Returns their ids.
   */
  async promoteDownloaded(complete: Set<string>): Promise<string[]> {
    const entries = await this.prisma.publishPlanEntry.findMany({
      where: { status: { in: [PLAN_TODO, PLAN_DOING] }, downloadedAt: null, torrents: { some: {} } },
      include: { torrents: true },
    });
    const ready = entries.filter((e) => e.torrents.every((t) => complete.has(t.infoHash)));
    if (ready.length === 0) return [];
    await this.prisma.publishPlanEntry.updateMany({
      where: { id: { in: ready.map((e) => e.id) } },
      data: { status: PLAN_DOWNLOADED, downloadedAt: new Date() },
    });
    return ready.map((e) => e.id);
  }

  setMergePlan(planId: string, mergePlanId: string | null) {
    return this.prisma.publishPlanEntry.update({ where: { id: planId }, data: { mergePlanId } });
  }
}
