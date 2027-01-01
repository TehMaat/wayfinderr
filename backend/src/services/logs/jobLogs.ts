import { readFile, stat } from 'fs/promises';
import path from 'path';
import { DyadrrEvent, parseLog } from '../merge/jobs.js';
import { dayOf, LevelName, LogEntry, SOURCE_DIRS } from './store.js';
import { copyFile, mkdir, writeFile } from '../localFiles.js';

/**
 * The log of a Dyadrr job (`<id>.log`: its `--progress json` events), kept in the
 * history before Wayfinderr removes the job's files, with what it was for.
 */
export interface JobLogMeta {
  job: string;
  pairId: string | null;
  command: 'analyze' | 'merge' | 'dovi';
  files: string[];
  exitCode: number | null;
  decision: string | null;
  code: string | null; // the report's reason, if any
  startedAt: string; // the log's last write, less the last event's elapsedMs
  finishedAt: string;
}

const jobsDayDir = (logsDir: string, day: string) => path.join(logsDir, SOURCE_DIRS['dyadrr-job'], day);

/** Copies the job's log into today's folder, with its meta. Null when there is no log. */
export const keepJobLog = async (
  logsDir: string,
  logFile: string,
  meta: Omit<JobLogMeta, 'startedAt' | 'finishedAt'>,
  now = new Date()
): Promise<JobLogMeta | null> => {
  const info = await stat(logFile).catch(() => null);
  if (!info) return null;
  const { events } = parseLog(await readFile(logFile, 'utf8'));
  const elapsed = Math.max(0, ...events.map((e) => (typeof e.elapsedMs === 'number' ? e.elapsedMs : 0)));
  const full: JobLogMeta = {
    ...meta,
    startedAt: new Date(info.mtimeMs - elapsed).toISOString(),
    finishedAt: now.toISOString(),
  };
  const dir = jobsDayDir(logsDir, dayOf(now));
  await mkdir(dir, { recursive: true });
  await copyFile(logFile, path.join(dir, `${meta.job}.log`));
  await writeFile(path.join(dir, `${meta.job}.meta.json`), JSON.stringify(full, null, 2) + '\n');
  return full;
};

/** A job at work, whose log is still where Dyadrr writes it. */
export type LiveJob = Pick<JobLogMeta, 'job' | 'pairId' | 'command' | 'files'>;

/** "6m 12s": how long a phase took. */
const took = (ms: number): string => {
  const s = Math.round(ms / 1000);
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};

const plural = (n: number, word: string) => `${n} ${word}`;

/** A progress event in words: the phase, how far, the checkpoints by outcome. */
export const describeEvent = (event: DyadrrEvent): string => {
  if (event.event === 'phase') return `phase ${event.phase ?? '?'}`;
  if (event.event === 'end') return `end: ${event.decision ?? '?'}, exit code ${event.exitCode ?? '?'}`;
  if (event.event === 'progress') {
    const parts = [event.phase ?? 'progress'];
    if (typeof event.step === 'number') {
      parts.push(`step ${event.step}/${event.steps ?? '?'}`);
      if (typeof event.percent === 'number') parts.push(`${Math.round(event.percent)}%`);
    } else if (typeof event.done === 'number') {
      parts.push(event.total ? `${event.done}/${event.total}` : `${event.done}`);
    } else if (typeof event.percent === 'number') parts.push(`${Math.round(event.percent)}%`);
    const outcomes = event.outcomes as Record<string, number> | undefined;
    if (outcomes && typeof outcomes === 'object') {
      const counts = Object.entries(outcomes).filter(([, n]) => typeof n === 'number' && n > 0);
      if (counts.length) parts.push(`· ${counts.map(([k, n]) => plural(n, k)).join(', ')}`);
    }
    return parts.join(' ');
  }
  return event.event;
};

const eventLevel = (event: DyadrrEvent): LevelName => {
  if (event.event === 'progress') return 'debug';
  if (event.event === 'end') {
    if (event.decision === 'error') return 'error';
    if (event.decision === 'refused' || event.decision === 'cancelled') return 'warn';
  }
  return 'info';
};

/** The job's lines: each event at its start plus its elapsedMs, a phase with how long the one before took. */
const eventEntries = (text: string, meta: LiveJob, start: number, end: number): (LogEntry & { id: string })[] => {
  const entries: (LogEntry & { id: string })[] = [];
  let phase: { name: string; at: number } | null = null;
  text.split('\n').forEach((raw, lineNo) => {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) return;
    const id = `dyadrr-job:${meta.job}:${String(lineNo).padStart(7, '0')}`;
    const base = { job: meta.job, pairId: meta.pairId, command: meta.command };
    const [event] = parseLog(line).events;
    if (event) {
      const at = typeof event.elapsedMs === 'number' && Number.isFinite(start) ? start + event.elapsedMs : end;
      const elapsed = typeof event.elapsedMs === 'number' ? event.elapsedMs : null;
      const closes = event.event === 'phase' || event.event === 'end';
      const before = closes && phase && elapsed !== null ? ` (${phase.name} took ${took(elapsed - phase.at)})` : '';
      if (closes) phase = event.event === 'phase' && event.phase && elapsed !== null ? { name: event.phase, at: elapsed } : null;
      entries.push({
        id,
        time: new Date(at).toISOString(),
        source: 'dyadrr-job',
        level: eventLevel(event),
        msg: `${meta.command}: ${describeEvent(event)}${before}`,
        ...base,
        event,
      });
    } else {
      entries.push({ id, time: new Date(end).toISOString(), source: 'dyadrr-job', level: 'error', msg: `${meta.command}: ${line}`, ...base });
    }
  });
  return entries;
};

/**
 * The job's log as entries of the history: its events (progress at debug), and a line that is not an
 * event (Dyadrr could not write a report) as an error at the end.
 */
export const jobEntries = (text: string, meta: JobLogMeta): (LogEntry & { id: string })[] => {
  const entries = eventEntries(text, meta, Date.parse(meta.startedAt), Date.parse(meta.finishedAt));
  // The outcome as Wayfinderr read it: one line, with the reason's code
  entries.push({
    id: `dyadrr-job:${meta.job}:9999999`,
    time: meta.finishedAt,
    source: 'dyadrr-job',
    level: meta.decision === 'error' ? 'error' : meta.decision === 'eligible' ? 'info' : 'warn',
    msg: `${meta.command} ended: ${meta.decision ?? 'no report'}${meta.code ? ` ${meta.code}` : ''}${meta.exitCode !== null ? `, exit code ${meta.exitCode}` : ''}`,
    job: meta.job,
    pairId: meta.pairId,
    command: meta.command,
    files: meta.files,
    code: meta.code,
  });
  return entries;
};

/** When the jobs at work started: found once, so that their lines do not move from one look to the next. */
const starts = new Map<string, number>();

/** The lines of the jobs at work, as far as Dyadrr wrote them (issue #271). */
export const liveEntries = async (jobsDir: string, jobs: LiveJob[]): Promise<(LogEntry & { id: string })[]> => {
  for (const job of starts.keys()) if (!jobs.some((j) => j.job === job)) starts.delete(job);
  const rows: (LogEntry & { id: string })[] = [];
  for (const job of jobs) {
    const file = path.join(jobsDir, `${job.job}.log`);
    const info = await stat(file).catch(() => null);
    if (!info) continue; // it waits for its turn
    const text = await readFile(file, 'utf8').catch(() => '');
    // Dyadrr may be writing the last line now
    const whole = text.slice(0, text.lastIndexOf('\n') + 1);
    const last = parseLog(whole).events.at(-1);
    if (!starts.has(job.job)) starts.set(job.job, info.mtimeMs - (typeof last?.elapsedMs === 'number' ? last.elapsedMs : 0));
    rows.push(...eventEntries(whole, job, starts.get(job.job)!, info.mtimeMs));
  }
  return rows;
};
