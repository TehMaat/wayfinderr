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
  /** Marked by hand (#164, #168): the start of the end credits or a boundary of the film in common Dyadrr took */
  byHand: boolean;
  /** Marked by hand and saved on the pair, not analyzed yet (#175): the merge checks it */
  saved?: boolean;
  /**
   * Saved on the pair and given to the last analysis, which did not use it (#201): it stopped
   * before (a refusal before the end credits) or left the point out
   */
  unused?: boolean;
}

/** The points marked by hand saved on a pair (#175), as the pair gives them: in ms, null for none */
export interface SavedMarks {
  creditsStartMs: number | null;
  commonStartMs: number | null;
  commonEndMs: number | null;
}

/**
 * The points saved on the pair to show on the timeline (#175, #201), each one always visible:
 * one different from the one the last analysis was given is saved and not analyzed; one the
 * analysis was given is on the timeline as the report shows it, marked by hand, or else as
 * saved and not used (the analysis stopped before it, as on a pair refused before the end
 * credits, or left it out). A point taken back (null) is not on the timeline. Nothing without
 * a report.
 */
export function savedMarks(saved: SavedMarks, analyzed: SavedMarks | null, report: DyadrrReport | null): TimelineMark[] {
  if (!analyzed || !report) return [];
  const points: [TimelineMarkKind, keyof SavedMarks][] = [
    ['common-start', 'commonStartMs'],
    ['common-end', 'commonEndMs'],
    ['credits', 'creditsStartMs'],
  ];
  // The points marked by hand the report shows: the times of the report keep their decimals
  const shown = timelineMarks(report).filter((m) => m.byHand);
  const marks: TimelineMark[] = [];
  for (const [kind, name] of points) {
    const atMs = saved[name];
    if (atMs === null) continue;
    if (atMs !== analyzed[name]) marks.push({ kind, atMs, byHand: true, saved: true });
    else if (!shown.some((m) => m.kind === kind && markMs(m.atMs) === atMs)) marks.push({ kind, atMs, byHand: true, saved: true, unused: true });
  }
  return marks;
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
  const manual = report.measurement?.commonMaterial?.manual;
  const points: [TimelineMarkKind, number | null | undefined, boolean][] = [
    ['common-start', common?.startMs, manual?.start === true],
    ['italian-start', italian?.startMs, false],
    ['italian-end', italian?.endMs, false],
    ['common-end', common?.endMs, manual?.end === true],
    ['credits', report.measurement?.credits?.startMs, report.measurement?.credits?.origin === 'option'],
  ];
  return points
    .filter((p): p is [TimelineMarkKind, number, boolean] => typeof p[1] === 'number' && Number.isFinite(p[1]))
    .map(([kind, atMs, byHand]) => ({ kind, atMs, byHand }))
    .sort((a, b) => a.atMs - b.atMs || MARK_ORDER.indexOf(a.kind) - MARK_ORDER.indexOf(b.kind));
}

/**
 * The frames of the timeline: one every `stepMs` from the start of the film, the last before its
 * end; each with the points of the report up to the next one. null when the report does not say
 * how long the film is.
 */
export function timeline(report: DyadrrReport, stepMs: number = DEFAULT_TIMELINE_STEP, saved: TimelineMark[] = []): Timeline | null {
  const f = film(report);
  if (!f || !(f.endMs > f.startMs) || !(stepMs > 0)) return null;
  // The points saved and not analyzed (#175) after those of the report at the same time
  const marks = [...timelineMarks(report), ...saved]
    .filter((m) => m.atMs >= f.startMs && m.atMs < f.endMs)
    .sort((a, b) => a.atMs - b.atMs || MARK_ORDER.indexOf(a.kind) - MARK_ORDER.indexOf(b.kind) || Number(Boolean(a.saved)) - Number(Boolean(b.saved)));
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

/**
 * The point marked by hand as it is saved on the pair (#179): a whole number of ms, as the API
 * and Dyadrr's options take it. The report's times have three decimals (a video that starts at
 * 41.708 ms), and the frames to choose from keep them.
 */
export const markMs = (ms: number): number => Math.round(ms);

/** What became of a boundary of the film in common marked by hand (#168) */
export type HandBoundState = 'applied' | 'extended' | 'ignored' | 'unknown';

export interface HandBound {
  /** The boundary marked by hand, on the better video's timeline */
  atMs: number;
  /**
   * applied: Dyadrr took it; extended: beyond the film in common it measured, taken without a check
   * (Dyadrr 0.37.0); ignored: outside it, and not taken; unknown: the analysis stopped before
   */
  state: HandBoundState;
  /** The boundary Dyadrr measured without it; null when not known */
  measuredMs: number | null;
}

/**
 * The boundaries of the film in common marked by hand, as the report gives them (Dyadrr 0.36.0,
 * --common-start and --common-end): null when neither was given.
 */
export function handBounds(report: DyadrrReport): { start: HandBound | null; end: HandBound | null } | null {
  const common = report.measurement?.commonMaterial ?? null;
  const given = {
    start: report.arguments?.commonStartMs ?? common?.given?.startMs ?? null,
    end: report.arguments?.commonEndMs ?? common?.given?.endMs ?? null,
  };
  if (given.start === null && given.end === null) return null;
  const bound = (side: 'start' | 'end'): HandBound | null => {
    const atMs = given[side];
    if (atMs === null) return null;
    const measured = side === 'start' ? common?.measuredStartMs : common?.measuredEndMs;
    return {
      atMs,
      state: !common || !common.manual ? 'unknown' : common.extendedByHand?.[side] ? 'extended' : common.manual[side] ? 'applied' : 'ignored',
      measuredMs: typeof measured === 'number' ? measured : null,
    };
  };
  return { start: bound('start'), end: bound('end') };
}
