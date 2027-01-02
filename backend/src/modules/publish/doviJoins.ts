/**
 * The two versions of an episode, or of a WEB-DL film, joined into one with Dolby Vision 8.1
 * (issue #238): the video, HDR10 or HDR10+, and the tracks of the first with the Dolby Vision of the
 * second, without re-encoding. Dyadrr does it (`dyadrr dovi`, 0.42.0 or later), one job at a time.
 *
 * Here is the job alone, from its start to its end. Which files go together, what waits and what the
 * joined file does then is of the series (seriesService.ts) and of the films (webFilmService.ts).
 */
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient, PublishDoviJoin } from '@prisma/client';
import logger from '../../config/logger.js';
import { currentProgress, DyadrrJobs, DyadrrReport, jobOutcome, progressPercent, versionAtLeast } from '../../services/merge/jobs.js';
import type { MediaInfo } from '../../types/index.js';
import { PlanError } from './plan.js';
import { unlink } from '../../services/localFiles.js';

const POLL_MS = 2000;
/** A file Dyadrr finds just changed (INPUT_BUSY) is sent again after this long, so many times. */
const BUSY_MS = 30_000;
const BUSY_TRIES = 10;
/** The first Dyadrr with the command. */
export const DOVI_SINCE = '0.42.0';
/** At the end of the name of the joined file, which is next to the HDR10 one: two names never meet. */
const JOINED_NAME = ' - DV 8.1';

export type JoinStatus = 'JOINING' | 'JOINED' | 'REFUSED' | 'FAILED' | 'STOPPED';

export interface JoinWarning {
  code: string;
  message: string;
}

/** A join as the pages show it. */
export interface JoinView {
  status: JoinStatus;
  /** While it runs; null: it waits for its turn, or it is not known. */
  phase: string | null;
  progress: number | null;
  /** When Dyadrr started on it; null: it waits for its turn, or never did. */
  since: string | null;
  /** Its last job: its lines in the Logs page, and its report once it ended (issue #271). */
  job: string | null;
  /** Dyadrr's code and words when it did not go. */
  code: string;
  message: string;
  warnings: JoinWarning[];
}

/** Of a video, what a join can take from it. */
export type VideoKind = 'dv' | 'hdr' | 'both' | 'other';

/**
 * "Dolby Vision P5": it gives the Dolby Vision; "HDR10+": the video; "Dolby Vision P8 + HDR10": it is
 * an 8.1 already; an SDR or an HLG: nothing to join.
 */
export const videoKind = (hdr: string): VideoKind => {
  const dv = /Dolby Vision(?: P(\d+))?/.exec(hdr);
  const hdr10 = /HDR10/.test(hdr);
  if (dv) return dv[1] === '8' && hdr10 ? 'both' : 'dv';
  return hdr10 ? 'hdr' : 'other';
};

/** Whether Dyadrr can take the Dolby Vision of a file: in profile 5 or 8 only. */
export const givesDv = (hdr: string): boolean => /Dolby Vision P[58]\b/.test(hdr);

/**
 * A Dolby Vision with nothing else under it (issue #286): where it is not supported the colours are
 * wrong. Until the joins are turned on or refused, it is asked what to do with it.
 */
export const isDv5 = (hdr: string): boolean => /Dolby Vision P5\b/.test(hdr);

/** Why a film in Dolby Vision profile 5 waits (Upload.holdMessage): to know it again. */
export const DV5_MESSAGE = 'It is in Dolby Vision profile 5: where there is no Dolby Vision its colours are wrong. Wait for its HDR10 version, to join the two, or publish it as it is?';

/** The question on a film in Dolby Vision profile 5; problem: why its HDR10 version cannot be waited for, "" when it can. */
export interface Dv5Question {
  problem: string;
}

export const dv5Question = (upload: { status: string; holdMessage: string | null }, tmdbId: number | null, problem: string): Dv5Question | null =>
  upload.status === 'PAUSED' && upload.holdMessage === DV5_MESSAGE ? { problem: problem || (tmdbId ? '' : 'The film was not found on TMDB: it cannot be put in the plan') } : null;

/** The HDR of the video of an upload, from what was read of it. */
export const hdrOf = (mediaInfo: string | null): string => {
  try {
    return (JSON.parse(mediaInfo ?? '{}') as Partial<MediaInfo>).videoTracks?.[0]?.hdr ?? '';
  } catch {
    return '';
  }
};

/** Whether a WEB-DL film waits to be joined, or could not be; dv: its film of the plan wants it. */
export const isToJoin = (film: { joinId: string | null; joinedId: string | null; dvAlone: boolean }, mediaInfo: string | null, dv: boolean): boolean =>
  !film.joinedId && !film.dvAlone && (Boolean(film.joinId) || (dv && videoKind(hdrOf(mediaInfo)) !== 'both'));

const WAITS: Record<VideoKind, string> = {
  dv: 'Only its Dolby Vision version is here: it waits for the HDR10 one',
  hdr: 'Only its HDR10 version is here: it waits for the Dolby Vision one',
  other: 'Its video is neither Dolby Vision nor HDR10: there is nothing to join',
  both: '',
};
export const waitMessage = (hdr: string): string => WAITS[videoKind(hdr)];

const warningsOf = (text: string): JoinWarning[] => {
  try {
    return JSON.parse(text) as JoinWarning[];
  } catch {
    return [];
  }
};

export const joinView = (j: PublishDoviJoin): JoinView => ({
  status: j.status as JoinStatus,
  phase: j.phase,
  progress: j.progress,
  since: j.workingAt?.toISOString() ?? null,
  job: j.lastJob,
  code: j.code,
  message: j.message,
  warnings: warningsOf(j.warnings),
});

/** Whether it ended without a joined file. */
export const joinFell = (j: Pick<PublishDoviJoin, 'status'> | undefined): boolean => Boolean(j) && !['JOINING', 'JOINED'].includes(j!.status);

/** Who has the files of a join: the series or the films. */
export interface JoinOwner {
  /** The joined file is there: it takes the place of the two. Called again after a crash: the second time does nothing. */
  take(join: PublishDoviJoin): Promise<void>;
  /** It ended, one way or the other: what waited for it goes on. */
  ended(join: PublishDoviJoin): Promise<void>;
}

type Jobs = Pick<DyadrrJobs, 'submit' | 'state' | 'report' | 'log' | 'cancel' | 'withdraw' | 'remove'>;
/** A join that ended: its log and its report are kept, then the job's files go. */
export interface EndedJoin {
  job: string;
  joinId: string;
  files: string[];
  exitCode: number | null;
  decision: string;
  code: string | null;
}
type Keep = (ended: EndedJoin, report: DyadrrReport | null) => Promise<void>;

export class DoviJoins extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private polling: Promise<void> | null = null;
  private owners: JoinOwner[] = [];
  /** The joins being sent now, and those to send again: how many times, and from when. */
  private sending = new Set<string>();
  private busy = new Map<string, { tries: number; from: number }>();

  constructor(
    private prisma: PrismaClient,
    private jobs: Jobs,
    /** Why nothing can be joined, "" when it can. */
    readonly problem: () => string,
    private keep: Keep = async () => undefined
  ) {
    super();
  }

  addOwner(owner: JoinOwner) {
    this.owners.push(owner);
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  byIds(ids: (string | null)[]): Promise<PublishDoviJoin[]> {
    return this.prisma.publishDoviJoin.findMany({ where: { id: { in: ids.filter((id): id is string => Boolean(id)) } } });
  }

  async get(id: string | null): Promise<PublishDoviJoin | null> {
    return id ? this.prisma.publishDoviJoin.findUnique({ where: { id } }) : null;
  }

  /** The joins with a job, for the Logs page to read them while they go. */
  async atWork(): Promise<{ job: string; pairId: null; command: 'dovi'; files: string[] }[]> {
    const joins = await this.prisma.publishDoviJoin.findMany({ where: { jobId: { not: null } } });
    return joins.map((j) => ({ job: j.jobId!, pairId: null, command: 'dovi', files: [j.basePath, j.dvPath] }));
  }

  /** Whether a file is one Dyadrr joined, or is writing now: it is not one that arrived. */
  async isOutput(file: string): Promise<boolean> {
    return (await this.prisma.publishDoviJoin.count({ where: { outputPath: file } })) > 0;
  }

  /**
   * Sends two versions to Dyadrr. name: the one of the joined file, without the suffix that kept the
   * two apart; dir: its folder, else the one of the base. ready: done with the join before it is sent.
   * The files are only read.
   */
  async begin(base: string, dv: string, name: string, dir = path.dirname(base), ready?: (join: PublishDoviJoin) => Promise<unknown>): Promise<PublishDoviJoin> {
    const join = await this.prisma.publishDoviJoin.create({ data: { basePath: base, dvPath: dv, outputPath: await this.freeName(dir, name) } });
    this.sending.add(join.id);
    try {
      await ready?.(join);
    } catch (error) {
      await this.prisma.publishDoviJoin.delete({ where: { id: join.id } });
      throw error;
    } finally {
      this.sending.delete(join.id);
    }
    return this.submit(join);
  }

  private async freeName(dir: string, name: string): Promise<string> {
    for (let n = 1; ; n++) {
      const file = path.join(dir, `${name}${JOINED_NAME}${n > 1 ? ` (${n})` : ''}.mkv`);
      // One that did not go left no file: its name is free again
      if (!existsSync(file) && !(await this.prisma.publishDoviJoin.count({ where: { outputPath: file, status: 'JOINING' } }))) return file;
    }
  }

  private async submit(join: PublishDoviJoin): Promise<PublishDoviJoin> {
    this.sending.add(join.id);
    try {
      return await this.send(join);
    } finally {
      this.sending.delete(join.id);
    }
  }

  private async send(join: PublishDoviJoin): Promise<PublishDoviJoin> {
    const files = { base: path.basename(join.basePath), dv: path.basename(join.dvPath) };
    try {
      const jobId = await this.jobs.submit({ command: 'dovi', inputs: [join.basePath, join.dvPath], output: join.outputPath });
      logger.info({ join: join.id, job: jobId, ...files, output: path.basename(join.outputPath) }, 'Two versions sent to Dyadrr, to be joined for Dolby Vision 8.1');
      return await this.prisma.publishDoviJoin.update({
        where: { id: join.id },
        data: { status: 'JOINING', jobId, lastJob: jobId, workingAt: null, phase: null, progress: null, code: '', message: '', warnings: '[]', startedAt: new Date(), endedAt: null },
      });
    } catch (error) {
      const message = (error as Error).message;
      logger.error({ join: join.id, ...files, error: message }, 'Two versions could not be sent to Dyadrr');
      return this.prisma.publishDoviJoin.update({ where: { id: join.id }, data: { status: 'FAILED', jobId: null, code: '', message, endedAt: new Date() } });
    }
  }

  /** Tries again a join that did not go: the same two files. */
  async retry(id: string): Promise<PublishDoviJoin> {
    const join = await this.get(id);
    if (!join || !joinFell(join)) throw new PlanError('There is nothing to try again');
    const problem = this.problem();
    if (problem) throw new PlanError(problem);
    // Stopped a moment ago: its job is still closing
    if (join.jobId) throw new PlanError('Dyadrr is still stopping: try again in a moment');
    for (const file of [join.basePath, join.dvPath]) if (!existsSync(file)) throw new PlanError(`The file is no longer here: ${file}`);
    return this.submit(join);
  }

  /** Its episode or film goes on without: the job is taken back, or stopped (its files go once it ended). */
  async stopJoin(id: string): Promise<void> {
    const join = await this.get(id);
    if (!join || join.status !== 'JOINING') return;
    const back = join.jobId ? await this.jobs.withdraw(join.jobId) : true;
    if (!back) await this.jobs.cancel(join.jobId!);
    await this.prisma.publishDoviJoin.update({ where: { id }, data: { status: 'STOPPED', jobId: back ? null : join.jobId, phase: null, progress: null, code: 'CANCELLED', endedAt: new Date() } });
    logger.info({ join: id, base: path.basename(join.basePath) }, 'Join for Dolby Vision 8.1 stopped by hand');
  }

  /** Follows the jobs; one look at a time. */
  poll(): Promise<void> {
    this.polling ??= (async () => {
      for (const join of await this.prisma.publishDoviJoin.findMany({ where: { OR: [{ jobId: { not: null } }, { status: 'JOINING' }] } })) {
        try {
          if (join.jobId) await this.follow(join, join.jobId);
          // Its file was still busy, or Wayfinderr stopped before sending it
          else if (!this.sending.has(join.id) && Date.now() >= (this.busy.get(join.id)?.from ?? 0)) await this.sendAgain(join);
        } catch (error) {
          logger.error({ join: join.id, error: (error as Error).message }, 'Failed to follow a join');
        }
      }
    })().finally(() => {
      this.polling = null;
    });
    return this.polling;
  }

  private async sendAgain(join: PublishDoviJoin): Promise<void> {
    const busy = this.busy.get(join.id);
    if (busy) busy.from = 0;
    const now = await this.submit(join);
    if (now.status !== 'JOINING') for (const owner of this.owners) await owner.ended(now);
  }

  /** A file changed a moment ago: Dyadrr does not read it yet. True when it is to be sent again later. */
  private async waitsForFile(join: PublishDoviJoin, report: DyadrrReport | null, jobId: string): Promise<boolean> {
    const tries = this.busy.get(join.id)?.tries ?? 0;
    if (join.status !== 'JOINING' || report?.reasons?.[0]?.code !== 'INPUT_BUSY' || tries >= BUSY_TRIES) {
      this.busy.delete(join.id);
      return false;
    }
    this.busy.set(join.id, { tries: tries + 1, from: Date.now() + BUSY_MS });
    await this.jobs.remove(jobId);
    await this.prisma.publishDoviJoin.update({ where: { id: join.id }, data: { jobId: null, workingAt: null, phase: null, progress: null } });
    logger.info({ join: join.id, reason: report.reasons[0].message }, 'A version was changed a moment ago: sent to Dyadrr again shortly');
    return true;
  }

  private async follow(join: PublishDoviJoin, jobId: string): Promise<void> {
    const state = await this.jobs.state(jobId);
    if (state.state === 'queued') return;
    if (state.state === 'running') {
      if (join.status !== 'JOINING') return;
      const { phase, progress } = currentProgress((await this.jobs.log(jobId)).events);
      const percent = progressPercent(progress);
      if (join.workingAt && phase === join.phase && percent === join.progress) return;
      const workingAt = join.workingAt ?? new Date();
      await this.prisma.publishDoviJoin.updateMany({ where: { id: join.id, status: 'JOINING' }, data: { phase, progress: percent, workingAt } });
      this.emit('progress', { joinId: join.id });
      return;
    }
    const exitCode = state.state === 'done' ? state.exitCode : null;
    const report = state.state === 'done' ? await this.jobs.report(jobId) : null;
    if (await this.waitsForFile(join, report, jobId)) return;
    const end = await this.outcome(join, report, exitCode, jobId);
    if (join.status === 'JOINING') {
      if (end.status === 'JOINED') for (const owner of this.owners) await owner.take(join);
      // Unless it was stopped meanwhile
      const { count } = await this.prisma.publishDoviJoin.updateMany({ where: { id: join.id, status: 'JOINING' }, data: { ...end, phase: null, progress: null, endedAt: new Date() } });
      if (count) this.log(join, end);
    }
    if (exitCode !== null) {
      await this.keep({ job: jobId, joinId: join.id, files: [join.basePath, join.dvPath], exitCode, decision: jobOutcome(report), code: end.code || null }, report);
    }
    await this.jobs.remove(jobId);
    const now = await this.prisma.publishDoviJoin.update({ where: { id: join.id }, data: { jobId: null } });
    for (const owner of this.owners) await owner.ended(now);
  }

  private async outcome(join: PublishDoviJoin, report: DyadrrReport | null, exitCode: number | null, jobId: string) {
    if (exitCode === null) return { status: 'FAILED', code: 'JOB_LOST', message: 'The Dyadrr job files are gone (deleted by hand?)', warnings: '[]' };
    const decision = jobOutcome(report);
    const warnings = JSON.stringify((report?.warnings ?? []).map(({ code, message }) => ({ code, message })));
    if (decision === 'eligible' && existsSync(join.outputPath)) return { status: 'JOINED', code: '', message: '', warnings };
    const reason = report?.reasons?.[0];
    if (reason?.code === 'BAD_ARGUMENTS' && !versionAtLeast(report?.dyadrr ?? '', DOVI_SINCE)) {
      return { status: 'FAILED', code: '', message: `Dyadrr ${DOVI_SINCE} or later is needed, this one is ${report?.dyadrr ?? 'unknown'}: update its image`, warnings };
    }
    const said = report ? null : (await this.jobs.log(jobId)).messages.at(-1);
    return {
      status: decision === 'refused' ? 'REFUSED' : 'FAILED',
      code: reason?.code ?? '',
      message: reason?.message ?? (report ? 'Dyadrr did not deliver the joined file' : `Dyadrr ended with ${exitCode} and no report${said ? `: ${said}` : ''}`),
      warnings,
    };
  }

  private log(join: PublishDoviJoin, end: { status: string; code: string; message: string; warnings: string }) {
    const what = { join: join.id, job: join.jobId, base: path.basename(join.basePath), dv: path.basename(join.dvPath) };
    const warnings = warningsOf(end.warnings).map((w) => w.code);
    if (end.status === 'JOINED') logger.info({ ...what, output: path.basename(join.outputPath), ...(warnings.length ? { warnings } : {}) }, 'Two versions joined for Dolby Vision 8.1');
    else logger.warn({ ...what, code: end.code, reason: end.message }, end.status === 'REFUSED' ? 'Two versions refused by Dyadrr: not joined for Dolby Vision 8.1' : 'Two versions not joined for Dolby Vision 8.1');
  }

  /** The joined file is on a server and is deleted here: so are the two it was made of. */
  async deleteSources(joinId: string): Promise<void> {
    const join = await this.get(joinId);
    if (join?.status !== 'JOINED') return;
    for (const file of [join.basePath, join.dvPath]) {
      // Another file with that name, arrived since, is not the one that was joined
      const info = await stat(file).catch(() => null);
      if (!info || info.ctime > join.startedAt) continue;
      await unlink(file)
        .then(() => logger.info({ join: joinId, filepath: file }, 'Joined version deleted after the upload'))
        .catch((error) => logger.error({ join: joinId, filepath: file, error: (error as Error).message }, 'Failed to delete a joined version'));
    }
  }
}
