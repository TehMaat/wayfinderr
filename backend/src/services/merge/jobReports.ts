/**
 * The history of Dyadrr's reports (issue #271): one for every job that ended with a report, an analysis,
 * a merge or a join for Dolby Vision 8.1. A pair keeps only its last two, and a join keeps none: here
 * they all stay, also once the pair or the file is gone.
 */
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import logger from '../../config/logger.js';
import { jobOutcome, type DyadrrReport } from './jobs.js';

export const JOB_COMMANDS = ['analyze', 'merge', 'dovi'] as const;
export type JobCommand = (typeof JOB_COMMANDS)[number];

export interface EndedJob {
  job: string;
  command: JobCommand;
  files: string[];
  pairId?: string | null;
  joinId?: string | null;
}

/** A report in the list, without its body. */
export interface JobReportRow {
  job: string;
  command: JobCommand;
  decision: string;
  code: string;
  files: string[]; // their names
  pairId: string | null;
  dyadrr: string | null;
  createdAt: string;
}

export interface JobReportQuery {
  command?: JobCommand | null;
  q?: string | null; // in the names of the files, any case
  before?: string | null; // the `next` of the page before
  limit: number;
}

const LISTED = { job: true, command: true, decision: true, code: true, files: true, pairId: true, dyadrr: true, createdAt: true } as const;

const filesOf = (text: string): string[] => {
  try {
    return (JSON.parse(text) as string[]).map((f) => path.basename(f));
  } catch {
    return [];
  }
};

export class JobReports {
  constructor(private prisma: PrismaClient) {}

  /** Keeps the report of a job, before its files go. The job has ended either way: it never throws. */
  async keep(ended: EndedJob, report: DyadrrReport | null): Promise<void> {
    if (!report) return;
    const { job, command, files, pairId = null, joinId = null } = ended;
    const data = {
      command,
      decision: jobOutcome(report),
      code: report.reasons?.[0]?.code ?? '',
      files: JSON.stringify(files),
      pairId,
      joinId,
      dyadrr: report.dyadrr ?? null,
      report: JSON.stringify(report),
    };
    try {
      await this.prisma.jobReport.upsert({ where: { job }, create: { job, ...data }, update: data });
    } catch (error) {
      logger.warn({ error: (error as Error).message, job, command }, 'The Dyadrr report could not be kept');
    }
  }

  /** Newest first, a page at a time. */
  async list({ command, q, before, limit }: JobReportQuery): Promise<{ reports: JobReportRow[]; next: string | null }> {
    // The names only, not their folders: read here, SQLite would look in the whole path
    const needle = q?.trim().toLowerCase();
    const rows = await this.prisma.jobReport.findMany({
      where: { ...(command ? { command } : {}) },
      select: LISTED,
      orderBy: [{ createdAt: 'desc' }, { job: 'desc' }],
    });
    const all = rows
      .map((r): JobReportRow => ({ ...r, command: r.command as JobCommand, files: filesOf(r.files), createdAt: r.createdAt.toISOString() }))
      .filter((r) => !needle || r.files.some((f) => f.toLowerCase().includes(needle)));
    const from = before ? all.findIndex((r) => r.job === before) + 1 : 0;
    const reports = all.slice(from, from + limit);
    return { reports, next: from + limit < all.length ? reports[reports.length - 1].job : null };
  }

  async get(job: string): Promise<{ row: JobReportRow; report: DyadrrReport } | null> {
    const found = await this.prisma.jobReport.findUnique({ where: { job } });
    if (!found) return null;
    const { report, joinId: _joinId, ...r } = found;
    return {
      row: { ...r, command: r.command as JobCommand, files: filesOf(r.files), createdAt: r.createdAt.toISOString() },
      report: JSON.parse(report) as DyadrrReport,
    };
  }
}
