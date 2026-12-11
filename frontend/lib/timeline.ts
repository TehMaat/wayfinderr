// The timeline of a pair's report (issue #163): frames of the better video at a regular step,
// from the start to the end of the film, with the points of the report on them. Only type
// imports here: `npm test` runs this file as it is, with Node (lib/timeline.test.mjs).

import type { DyadrrReport } from './dyadrr';

/** The steps the timeline offers, in ms: 30 s, 1 minute (the default), 5 minutes */
export const TIMELINE_STEPS_MS = [30_000, 60_000, 300_000] as const;
export type TimelineStep = (typeof TIMELINE_STEPS_MS)[number];
export const DEFAULT_TIMELINE_STEP: TimelineStep = 60_000;

/** A point of the report on the timeline */
export type TimelineMarkKind = 'common-start' | 'italian-start' | 'italian-end' | 'common-end' | 'credits';

export interface TimelineMark {
  kind: TimelineMarkKind;
  atMs: number;
}

export interface TimelineFrame {
  /** The frame, on the better video's timeline */
  atMs: number;
  /** The points of the report from this frame to the next one */
  marks: TimelineMark[];
}

export interface Timeline {
  filmStartMs: number;
  filmEndMs: number;
  /** S: the Italian file's time is the better video's minus S; null when not measured */
  offsetMs: number | null;
  frames: TimelineFrame[];
}

const MARK_ORDER: readonly TimelineMarkKind[] = ['common-start', 'italian-start', 'italian-end', 'common-end', 'credits'];

/** The film of the report: from the measured end credits, the plan or the better video's length */
function film(report: DyadrrReport): { startMs: number; endMs: number } | null {
  const credits = report.measurement?.credits;
  if (credits) return { startMs: credits.filmStartMs, endMs: credits.filmEndMs };
  if (report.plan?.film) return report.plan.film;
  const reference = report.roles ? report.inputs?.[report.roles.reference] : undefined;
  return reference?.durationMs ? { startMs: 0, endMs: reference.durationMs } : null;
}

/** The points of the report on the better video's timeline, in film order */
export function timelineMarks(report: DyadrrReport): TimelineMark[] {
  const common = report.plan?.commonMaterial ?? report.measurement?.commonMaterial ?? null;
  const italian = report.plan?.italian ?? null;
  const points: [TimelineMarkKind, number | null | undefined][] = [
    ['common-start', common?.startMs],
    ['italian-start', italian?.startMs],
    ['italian-end', italian?.endMs],
    ['common-end', common?.endMs],
    ['credits', report.measurement?.credits?.startMs],
  ];
  return points
    .filter((p): p is [TimelineMarkKind, number] => typeof p[1] === 'number' && Number.isFinite(p[1]))
    .map(([kind, atMs]) => ({ kind, atMs }))
    .sort((a, b) => a.atMs - b.atMs || MARK_ORDER.indexOf(a.kind) - MARK_ORDER.indexOf(b.kind));
}

/**
 * The frames of the timeline: one every `stepMs` from the start of the film, the last before its
 * end; each with the points of the report up to the next one. null when the report does not say
 * how long the film is.
 */
export function timeline(report: DyadrrReport, stepMs: number = DEFAULT_TIMELINE_STEP): Timeline | null {
  const f = film(report);
  if (!f || !(f.endMs > f.startMs) || !(stepMs > 0)) return null;
  const marks = timelineMarks(report).filter((m) => m.atMs >= f.startMs && m.atMs < f.endMs);
  const frames: TimelineFrame[] = [];
  for (let atMs = f.startMs; atMs < f.endMs; atMs += stepMs) {
    frames.push({ atMs, marks: marks.filter((m) => m.atMs >= atMs && m.atMs < atMs + stepMs) });
  }
  return {
    filmStartMs: f.startMs,
    filmEndMs: f.endMs,
    offsetMs: report.measurement?.offset?.offsetMs ?? report.plan?.offsetMs ?? null,
    frames,
  };
}

/** The frames to choose the start of the end credits from (#164): every 5 s, 30 s either side */
export const REFINE_STEP_MS = 5000;
const REFINE_SPAN_MS = 30_000;

/** The times around a frame, every REFINE_STEP_MS, inside the film; the frame itself among them */
export function refineFrames(atMs: number, filmStartMs: number, filmEndMs: number): number[] {
  const times: number[] = [];
  for (let ms = atMs - REFINE_SPAN_MS; ms <= atMs + REFINE_SPAN_MS; ms += REFINE_STEP_MS) {
    if (ms > filmStartMs && ms < filmEndMs) times.push(ms);
  }
  return times;
}
