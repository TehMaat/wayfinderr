/**
 * The Dolby Vision of a WEB-DL into the UHD in HDR10 of a disc (issue #272): Dyadrr keeps the video and
 * the tracks of the disc's file and puts in it the Dolby Vision of the other one, without re-encoding.
 *
 * It is asked for in two ways, since nothing tells beforehand whether a disc and a WEB-DL match:
 * - on the Merge page, choosing the two files;
 * - on a film of the release plan: the file of the disc is held until a WEB-DL with Dolby Vision is here,
 *   and the two are joined by themselves. With a merge for the Italian audio, its merged file is the one.
 *
 * The two files stay where they are, as they were, also while Dyadrr works and when it refuses them. The
 * joined file goes in the folder of the merged ones, and on as one of them. The job alone is in doviJoins.ts.
 */
import { EventEmitter } from 'node:events';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Prisma, PrismaClient, PublishDoviJoin, Upload } from '@prisma/client';
import logger from '../../config/logger.js';
import type { MediaInfo } from '../../types/index.js';
import { DoviJoins, givesDv, hdrOf, joinFell, JoinOwner, JoinView, joinView, videoKind } from './doviJoins.js';
import { isOpen, PlanError } from './plan.js';

/** Why a file waits (Upload.holdMessage). */
export const WAITS_WEB_DL = 'It waits for a WEB-DL of the film with Dolby Vision, to take it from there';
export const WAITS_DISC = 'Its Dolby Vision goes into the UHD of the film: it waits for the file of the disc';

/** The uploads that can be joined: their file is here, and nothing is using it. */
const JOINABLE = ['HELD', 'PAUSED', 'COMPLETED', 'SKIPPED', 'FAILED', 'CANCELLED'];

export interface DiscDvDeps {
  /** Where the file of an upload is read: its own path, or where it seeds; null when it is not here. */
  fileOf(upload: Upload): string | null;
  /** Its media info, as for any file. */
  read(filepath: string): Promise<MediaInfo>;
  /** The TMDB id of the film of an upload, null when not known. */
  filmOf(upload: Upload): Promise<number | null>;
  /** The film's usual name, from the disc's file. */
  nameOf(upload: Upload, file: string): Promise<string>;
  /** The folder of the joined file. */
  outputDir(): string;
  /** Whether a file must have its Italian audio merged first. */
  needsMerge(upload: Upload): boolean;
  /** Whether an upload is in a pair of the Merge page, planned or not merged yet. */
  inMerge(uploadId: string): Promise<boolean>;
  /** Deletes the files the joined one was made of, when the merge settings say so; those deleted. */
  cleanUp(uploads: Upload[], files: string[], output: string): Promise<string[]>;
  /** A joined file goes on, as a merged one. */
  ready(uploadId: string, filepath: string): Promise<void>;
}

const withJoin = { join: true } satisfies Prisma.PublishDvPairInclude;
type Pair = Prisma.PublishDvPairGetPayload<{ include: typeof withJoin }>;

export interface DvFile {
  uploadId: string;
  filename: string;
  /** Null: its upload was removed. */
  status: string | null;
}

/** A pair as the Merge page shows it. */
export interface DvPairView {
  id: string;
  title: string;
  tmdbId: number | null;
  base: DvFile;
  dv: DvFile;
  join: JoinView;
  output: { id: string; filename: string; status: string } | null;
  createdAt: string;
}

/** A film of the plan: what is here already, and its join. */
export interface DiscDvView {
  /** The file of the disc that waits. */
  base: { id: string; filename: string } | null;
  /** The WEB-DL that waits. */
  dv: { id: string; filename: string } | null;
  pairId: string | null;
  join: JoinView | null;
  output: { id: string; filename: string; status: string; progress: number; server: string | null } | null;
}

export class DiscDvService extends EventEmitter implements JoinOwner {
  // One at a time: the two files of a film arriving together
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private prisma: PrismaClient,
    private joins: DoviJoins,
    private deps: DiscDvDeps
  ) {
    super();
    joins.addOwner(this);
    joins.on('progress', ({ joinId }: { joinId: string }) => {
      this.pairOf(joinId)
        .then((pair) => pair && this.emit('changed'))
        .catch((error: Error) => logger.error({ joinId, error: error.message }, 'Cannot read how a join goes'));
    });
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private upload(id: string) {
    return this.prisma.upload.findUnique({ where: { id } });
  }

  // The two files chosen by hand

  /** The files that can be chosen, newest first: those with the video to keep, those that give the Dolby Vision. */
  async candidates() {
    const uploads = await this.prisma.upload.findMany({ where: { status: { in: JOINABLE }, packFiles: null }, orderBy: { createdAt: 'desc' } });
    const seen = new Set<string>();
    const out: { video: object[]; dv: object[] } = { video: [], dv: [] };
    for (const u of uploads) {
      const hdr = hdrOf(u.mediaInfo);
      const role = givesDv(hdr) ? 'dv' : videoKind(hdr) === 'hdr' ? 'video' : null;
      const file = role && this.deps.fileOf(u);
      if (!role || !file || seen.has(file) || (await this.refusal(u))) continue;
      seen.add(file);
      out[role].push({ id: u.id, filename: u.filename, status: u.status, hdr, size: u.size.toString(), hasItalianAudio: u.hasItalianAudio });
    }
    return { ...out, problem: this.joins.problem() };
  }

  /** Why an upload cannot be joined now, "" when it can. */
  private async refusal(u: Upload): Promise<string> {
    if (u.packFiles || (await this.prisma.publishSeriesFile.count({ where: { uploadId: u.id } }))) return `${u.filename} is not a film`;
    if (!JOINABLE.includes(u.status)) return `${u.filename} is ${u.status}: it cannot be joined now`;
    if (u.ripAgainId) return `${u.filename} is being ripped again: wait for its new file`;
    const web = await this.prisma.publishWebFilm.findUnique({ where: { uploadId: u.id }, select: { joinId: true } });
    if (web?.joinId && (await this.joins.get(web.joinId))?.status === 'JOINING') return `${u.filename} is already being joined`;
    if (await this.busy(u.id)) return `${u.filename} is already being joined`;
    return '';
  }

  /** Whether the file of an upload is being joined: it must stay as it is. */
  async busy(uploadId: string): Promise<boolean> {
    return (await this.prisma.publishDvPair.count({ where: { OR: [{ baseUploadId: uploadId }, { dvUploadId: uploadId }], join: { status: 'JOINING' } } })) > 0;
  }

  /** Whether nothing can be done with an upload while its file is joined; one on a server, or released here, goes its way. */
  async holds(uploadId: string): Promise<boolean> {
    return (await this.busy(uploadId)) && (await this.upload(uploadId))?.status !== 'COMPLETED';
  }

  /** Joins two files chosen by hand. The same two again are sent again. */
  async create(videoId: unknown, dvId: unknown): Promise<DvPairView> {
    if (typeof videoId !== 'string' || typeof dvId !== 'string' || !videoId || !dvId) throw new PlanError('Choose the two files', 400);
    if (videoId === dvId) throw new PlanError('Pick two different files', 400);
    return this.view(await this.exclusive(() => this.begin(videoId, dvId)));
  }

  private async begin(videoId: string, dvId: string): Promise<Pair> {
    const problem = this.joins.problem();
    if (problem) throw new PlanError(problem);
    const files: string[] = [];
    const uploads: Upload[] = [];
    for (const id of [videoId, dvId]) {
      const u = await this.upload(id);
      if (!u) throw new PlanError('Upload not found', 404);
      const why = await this.refusal(u);
      if (why) throw new PlanError(why);
      const file = this.deps.fileOf(u);
      if (!file) throw new PlanError(`${u.filename} is no longer on the disk`);
      uploads.push(u);
      files.push(file);
    }
    const [base, dv] = uploads;
    if (videoKind(hdrOf(base.mediaInfo)) !== 'hdr') throw new PlanError(`${base.filename} is not in HDR10: the Dolby Vision goes into an HDR10 or HDR10+ video`, 400);
    if (!givesDv(hdrOf(dv.mediaInfo))) throw new PlanError(`${dv.filename} has no Dolby Vision in profile 5 or 8 to take`, 400);

    const title = await this.deps.nameOf(base, files[0]);
    const tmdbId = (await this.deps.filmOf(base)) ?? (await this.prisma.publishWebFilm.findUnique({ where: { uploadId: dv.id }, select: { tmdbId: true } }))?.tmdbId ?? null;
    const pair = { title, tmdbId, outputUploadId: null };
    const join = await this.joins.begin(files[0], files[1], title, this.deps.outputDir(), ({ id: joinId }) =>
      this.prisma.publishDvPair.upsert({
        where: { baseUploadId_dvUploadId: { baseUploadId: base.id, dvUploadId: dv.id } },
        create: { baseUploadId: base.id, dvUploadId: dv.id, joinId, ...pair },
        update: { joinId, createdAt: new Date(), ...pair },
      })
    );
    await this.say(uploads, (other) => `Being joined for Dolby Vision 8.1 with ${other.filename}`);
    if (join.status !== 'JOINING') await this.ended(join);
    this.emit('changed');
    return this.prisma.publishDvPair.findUniqueOrThrow({ where: { joinId: join.id }, include: withJoin });
  }

  /** What two files that wait for each other say; those held or paused for something else keep their reason. */
  private async say(uploads: Upload[], text: (other: Upload) => string): Promise<void> {
    for (const [i, { id }] of uploads.entries()) {
      const u = await this.upload(id);
      const waits = u?.status === 'HELD' ? u.holdKind === 'DV' : u?.status === 'PAUSED' && (await this.forDisc(u.id));
      if (u && waits) await this.prisma.upload.update({ where: { id }, data: { holdMessage: text(uploads[1 - i]) }, select: { id: true } });
    }
  }

  /** Whether a paused WEB-DL is there for the film of a disc. */
  private async forDisc(uploadId: string): Promise<boolean> {
    const web = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, select: { tmdbId: true } });
    return Boolean(web?.tmdbId && (await this.wanted(web.tmdbId)));
  }

  private async find(id: string): Promise<Pair> {
    const pair = await this.prisma.publishDvPair.findUnique({ where: { id }, include: withJoin });
    if (!pair) throw new PlanError('Pair not found', 404);
    return pair;
  }

  /** Sends again two files that were not joined. */
  async retry(id: string): Promise<DvPairView> {
    const pair = await this.find(id);
    if (!joinFell(pair.join)) throw new PlanError('There is nothing to try again');
    // Stopped a moment ago: its job is still closing
    if (pair.join.jobId) throw new PlanError('Dyadrr is still stopping: try again in a moment');
    return this.create(pair.baseUploadId, pair.dvUploadId);
  }

  async stop(id: string): Promise<DvPairView> {
    const { joinId } = await this.find(id);
    await this.joins.stopJoin(joinId);
    const pair = await this.find(id);
    if (pair.join.status === 'STOPPED') await this.fell(pair, 'stopped by hand');
    this.emit('changed');
    return this.view(pair);
  }

  /** Forgets a pair: its files stay as they are. */
  async remove(id: string): Promise<void> {
    const pair = await this.find(id);
    if (pair.join.status === 'JOINING') throw new PlanError('Dyadrr is joining the two files: stop it first');
    if (pair.outputUploadId && (await this.upload(pair.outputUploadId))) throw new PlanError('The joined file is still here: its two files are known from this pair');
    await this.prisma.publishDvPair.delete({ where: { id } });
    this.emit('changed');
  }

  /** A file is gone, or will be another one: the pairs of it that were not joined go too. */
  async forgetUpload(uploadId: string): Promise<void> {
    const { count } = await this.prisma.publishDvPair.deleteMany({
      where: { OR: [{ baseUploadId: uploadId }, { dvUploadId: uploadId }], join: { status: { notIn: ['JOINING', 'JOINED'] } } },
    });
    if (count) this.emit('changed');
  }

  // The film of the plan

  /** Whether a film of the plan takes the Dolby Vision of a WEB-DL, and has not got it yet. */
  private async wanted(tmdbId: number): Promise<boolean> {
    const entry = await this.prisma.publishPlanEntry.findUnique({ where: { tmdbId }, select: { status: true, discDv: true } });
    if (!entry?.discDv || !isOpen(entry)) return false;
    return (await this.prisma.publishDvPair.count({ where: { tmdbId, join: { status: 'JOINED' } } })) === 0;
  }

  /**
   * A new file, ripped or merged: held when its film waits for the Dolby Vision of a WEB-DL. One without
   * the Italian audio has its merge first. True when it is held.
   */
  async arrived(uploadId: string): Promise<boolean> {
    if (!(await this.prisma.publishPlanEntry.count({ where: { discDv: true } }))) return false;
    const upload = await this.upload(uploadId);
    if (!upload || this.deps.needsMerge(upload)) return false;
    const tmdbId = await this.deps.filmOf(upload);
    if (!tmdbId || !(await this.wanted(tmdbId))) return false;
    const hdr = hdrOf(upload.mediaInfo);
    if (videoKind(hdr) !== 'hdr') {
      logger.warn({ uploadId, filename: upload.filename, hdr }, 'The film is to take the Dolby Vision of a WEB-DL, but this file is not in HDR10: it goes on as it is');
      return false;
    }
    await this.hold(upload);
    await this.match(tmdbId);
    return true;
  }

  private async hold(upload: Upload): Promise<void> {
    await this.prisma.upload.update({
      where: { id: upload.id },
      data: { status: 'HELD', holdKind: 'DV', holdMessage: this.joins.problem() || WAITS_WEB_DL, holdTwin: null, releaseStatus: null, error: null },
      select: { id: true },
    });
    logger.info({ uploadId: upload.id, filename: upload.filename }, 'Held until a WEB-DL with Dolby Vision is here');
    this.emit('held', { uploadId: upload.id });
  }

  /** The files of a disc that wait, for this film. */
  private async waiting(tmdbId: number): Promise<Upload[]> {
    const held = await this.prisma.upload.findMany({ where: { status: 'HELD', holdKind: 'DV', ripAgainId: null }, orderBy: { createdAt: 'desc' } });
    const out: Upload[] = [];
    for (const u of held) if ((await this.deps.filmOf(u)) === tmdbId) out.push(u);
    return out;
  }

  /** The WEB-DL of a film that wait with a Dolby Vision to give. */
  private async givers(tmdbId: number): Promise<Upload[]> {
    const films = await this.prisma.publishWebFilm.findMany({
      where: { tmdbId, signs: '', joinedId: null, dvAlone: false, upload: { status: 'PAUSED' } },
      include: { upload: true },
      orderBy: { createdAt: 'desc' },
    });
    return films.map((f) => f.upload).filter((u) => givesDv(hdrOf(u.mediaInfo)));
  }

  /** With both files of a film here they are sent to Dyadrr: each two once, the newest first. */
  match(tmdbId: number): Promise<void> {
    return this.exclusive(async () => {
      if (!(await this.wanted(tmdbId)) || this.joins.problem()) return;
      const tried = await this.prisma.publishDvPair.findMany({ where: { tmdbId }, include: withJoin });
      if (tried.some((p) => p.join.status === 'JOINING')) return;
      for (const dv of await this.givers(tmdbId)) {
        for (const base of await this.waiting(tmdbId)) {
          if (tried.some((p) => p.baseUploadId === base.id && p.dvUploadId === dv.id)) continue;
          if ((await this.refusal(base)) || (await this.refusal(dv)) || !this.deps.fileOf(base) || !this.deps.fileOf(dv)) continue;
          await this.begin(base.id, dv.id).catch((error: Error) => logger.error({ tmdbId, base: base.filename, dv: dv.filename, error: error.message }, 'The Dolby Vision of a WEB-DL could not be put into a disc'));
          return;
        }
      }
    });
  }

  /** A file of a disc that waits has come back, ripped again. */
  async backAgain(uploadId: string): Promise<void> {
    const upload = await this.upload(uploadId);
    if (upload?.status !== 'HELD' || upload.holdKind !== 'DV') return;
    await this.prisma.upload.update({ where: { id: uploadId }, data: { holdMessage: WAITS_WEB_DL }, select: { id: true } });
    const tmdbId = await this.deps.filmOf(upload);
    if (tmdbId) await this.match(tmdbId);
  }

  /** It was turned on or off for a film of the plan: the file of its disc, when it is here, follows it. */
  async planChanged(tmdbId: number): Promise<void> {
    if (await this.wanted(tmdbId)) {
      const here = await this.prisma.upload.findMany({
        where: { OR: [{ status: 'HELD', holdKind: { not: 'DV' }, ripAgainId: null }, { status: 'PAUSED', releaseStatus: 'CONFIRM' }], packFiles: null, webFilm: null },
      });
      for (const u of here) {
        if (videoKind(hdrOf(u.mediaInfo)) !== 'hdr' || this.deps.needsMerge(u) || (await this.deps.filmOf(u)) !== tmdbId) continue;
        if ((await this.refusal(u)) || (await this.deps.inMerge(u.id))) continue;
        await this.hold(u);
      }
      await this.match(tmdbId);
    } else {
      for (const u of await this.waiting(tmdbId)) {
        if (await this.busy(u.id)) continue;
        await this.prisma.upload.update({ where: { id: u.id }, data: { status: 'PENDING', holdKind: null, holdMessage: null }, select: { id: true } });
        logger.info({ uploadId: u.id, filename: u.filename }, 'The film no longer takes the Dolby Vision of a WEB-DL: its file goes on');
        this.emit('go-on', { uploadId: u.id, filepath: u.filepath });
      }
    }
    this.emit('changed');
  }

  // The end of a join

  private pairOf(joinId: string): Promise<Pair | null> {
    return this.prisma.publishDvPair.findUnique({ where: { joinId }, include: withJoin });
  }

  private async sourcesOf(pair: Pair): Promise<Upload[]> {
    return (await Promise.all([this.upload(pair.baseUploadId), this.upload(pair.dvUploadId)])).filter((u) => u !== null);
  }

  /** JoinOwner: the joined file becomes an upload, in the place of the two. */
  async take(join: PublishDoviJoin): Promise<void> {
    const pair = await this.pairOf(join.id);
    if (!pair || pair.outputUploadId) return;
    const media = await this.deps.read(join.outputPath);
    const size = BigInt((await stat(join.outputPath)).size);
    const filename = path.basename(join.outputPath);
    const upload = await this.prisma.$transaction(async (tx) => {
      const made = await tx.upload.create({
        data: { filename, filepath: join.outputPath, size, status: 'PENDING', mediaInfo: JSON.stringify(media), hasItalianAudio: media.hasItalianAudio, hasItalianSubtitles: media.hasItalianSubtitles },
      });
      await tx.publishDvPair.update({ where: { id: pair.id }, data: { outputUploadId: made.id } });
      // One already on a server, or released here, stays as it is
      await tx.upload.updateMany({
        where: { id: { in: [pair.baseUploadId, pair.dvUploadId] }, status: { not: 'COMPLETED' } },
        data: { status: 'MERGED', holdKind: null, holdMessage: `Merged into ${filename}`, holdTwin: null, releaseStatus: null, error: null },
      });
      return made;
    });
    this.emit('detected', { uploadId: upload.id, filename, mediaInfo: media, size: size.toString() });
  }

  /** JoinOwner: the joined file goes on as a merged one; two that were not joined are as they were. */
  async ended(join: PublishDoviJoin): Promise<void> {
    const pair = await this.pairOf(join.id);
    if (!pair) return;
    if (join.status === 'JOINED') {
      if (pair.outputUploadId) await this.goOn(pair.outputUploadId);
    } else await this.fell(pair, join.status === 'STOPPED' ? 'stopped by hand' : join.message);
    this.emit('changed');
  }

  private async fell(pair: Pair, why: string): Promise<void> {
    const sources = await this.sourcesOf(pair);
    if (sources.length === 2) await this.say(sources, () => `Not joined for Dolby Vision 8.1: ${why}`);
  }

  /** A joined file just made, also when Wayfinderr stopped in the middle. False when the upload is not one. */
  async goOn(uploadId: string): Promise<boolean> {
    const pair = await this.prisma.publishDvPair.findFirst({ where: { outputUploadId: uploadId }, include: withJoin });
    if (!pair) return false;
    const output = await this.upload(uploadId);
    if (output?.status !== 'PENDING') return true;
    const { basePath, dvPath, outputPath } = pair.join;
    const sources = await this.sourcesOf(pair);
    for (const id of await this.deps.cleanUp(sources, sources.map((u) => (u.id === pair.baseUploadId ? basePath : dvPath)), outputPath)) {
      await this.prisma.upload.updateMany({ where: { id, status: 'MERGED' }, data: { holdMessage: `Merged into ${path.basename(outputPath)} (file deleted)` } });
    }
    await this.deps.ready(output.id, output.filepath);
    return true;
  }

  // What the pages read

  private async view(pair: Pair): Promise<DvPairView> {
    const [base, dv, output] = await Promise.all([pair.baseUploadId, pair.dvUploadId, pair.outputUploadId].map((id) => (id ? this.upload(id) : null)));
    return {
      id: pair.id,
      title: pair.title,
      tmdbId: pair.tmdbId,
      base: { uploadId: pair.baseUploadId, filename: path.basename(pair.join.basePath), status: base?.status ?? null },
      dv: { uploadId: pair.dvUploadId, filename: path.basename(pair.join.dvPath), status: dv?.status ?? null },
      join: joinView(pair.join),
      output: output ? { id: output.id, filename: output.releaseName ?? output.filename, status: output.status } : null,
      createdAt: pair.createdAt.toISOString(),
    };
  }

  /** The pairs, newest first. */
  async list(): Promise<DvPairView[]> {
    return Promise.all((await this.prisma.publishDvPair.findMany({ include: withJoin, orderBy: { createdAt: 'desc' } })).map((p) => this.view(p)));
  }

  /** The films of the plan that take the Dolby Vision of a WEB-DL, by TMDB id. */
  async viewsOf(tmdbIds: number[]): Promise<Map<number, DiscDvView>> {
    const views = new Map<number, DiscDvView>();
    const short = (u: Upload | undefined) => (u ? { id: u.id, filename: u.filename } : null);
    for (const tmdbId of tmdbIds) {
      const pair = await this.prisma.publishDvPair.findFirst({ where: { tmdbId }, include: withJoin, orderBy: { createdAt: 'desc' } });
      const output = pair?.outputUploadId
        ? await this.prisma.upload.findUnique({ where: { id: pair.outputUploadId }, include: { server: { select: { name: true } }, localClient: { select: { name: true } } } })
        : null;
      views.set(tmdbId, {
        base: short((await this.waiting(tmdbId))[0]),
        dv: short((await this.givers(tmdbId))[0]),
        pairId: pair?.id ?? null,
        join: pair ? joinView(pair.join) : null,
        output: output ? { id: output.id, filename: output.releaseName ?? output.filename, status: output.status, progress: output.progress, server: (output.server ?? output.localClient)?.name ?? null } : null,
      });
    }
    return views;
  }
}
