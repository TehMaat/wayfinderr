// The end of the film in a pair's report (issue #152): where the Italian stops and where the end
// credits start, as Dyadrr measured them (measurement.credits, since 0.33.0, TehMaat/dyadrr#69),
// with the times of the frames to look at. Only type imports here: `npm test` runs this file as
// it is, with Node (lib/film-ending.test.mjs).

import type { CreditsMeasure, CreditsSignal, DyadrrReport, EndingCheck } from './dyadrr';

/** The frames around the start of the credits, from it: before the film, after the text on black */
export const CREDITS_FRAME_OFFSETS_MS = [-60_000, -20_000, 0, 20_000, 60_000] as const;
/** What the bar shows before the earlier of the two points */
const BAR_MARGIN_MS = 60_000;
/** The Italian that stops this close to the end of the film goes to the end */
const AT_THE_END_MS = 1000;
/** Two frames to look at closer than this are one (#161) */
const LOOK_MIN_GAP_MS = 5000;

const SIGNALS: readonly CreditsSignal[] = ['subtitles', 'chapters', 'audio', 'video'];

export interface FilmEnding {
  credits: CreditsMeasure;
  /** null when the credits are not recognized: the reason is in credits.reason */
  creditsStartMs: number | null;
  /** The start was marked by hand (--credits-start, #164), not recognized from the signals */
  byHand: boolean;
  /** With the start marked by hand: the one the signals agree on, null when they do not */
  measuredStartMs: number | null;
  /** Where the Italian stops on the better video's timeline; null when not known (a pending choice) */
  italianEndMs: number | null;
  /** True when the Italian goes on to the end of the film */
  italianToTheEnd: boolean;
  /** Film without Italian before the credits, in ms; 0 when nothing is missing, null when not known */
  missingMs: number | null;
  ending: EndingCheck | null;
  /** S: the Italian file's time is the better video's minus S */
  offsetMs: number | null;
  /** The stretch the bar shows */
  fromMs: number;
  toMs: number;
  signals: { name: CreditsSignal; atMs: number; agreeing: boolean }[];
  /** The times of the frames around the start of the credits, inside the film */
  creditsFrames: { offsetMs: number; atMs: number }[];
  /**
   * With the credits not recognized (#161): the better video at each signal Dyadrr found and where it
   * started reading the video, in film order, to see where the credits start. Empty when recognized.
   */
  lookFrames: LookFrame[];
}

/** A frame to look at: a signal, or the start of a stretch of video Dyadrr read */
export interface LookFrame {
  kind: CreditsSignal | 'read';
  atMs: number;
}

/** The end of the film, or null when the report has no end credits measured (Dyadrr before 0.33.0) */
export function filmEnding(report: DyadrrReport): FilmEnding | null {
  const credits = report.measurement?.credits;
  if (!credits) return null;
  const ending = credits.ending ?? null;
  const creditsStartMs = credits.startMs;
  const italianEndMs = ending?.italianEndMs ?? report.plan?.italian?.endMs ?? null;
  const italianToTheEnd = italianEndMs !== null && italianEndMs >= credits.filmEndMs - AT_THE_END_MS;
  const missingMs =
    ending?.missingMs ?? (creditsStartMs !== null && italianEndMs !== null ? Math.max(0, creditsStartMs - italianEndMs) : null);
  const offsetMs = report.plan?.offsetMs ?? report.measurement?.offset?.offsetMs ?? null;
  const signals = SIGNALS.flatMap((name) => {
    const atMs = credits.signals?.[name];
    return atMs === null || atMs === undefined ? [] : [{ name, atMs, agreeing: credits.agreeing.includes(name) }];
  });
  const byHand = credits.origin === 'option';
  const measuredStartMs = byHand ? (credits.measuredStartMs ?? null) : creditsStartMs;
  const points = [
    credits.windowStartMs,
    ...signals.map((s) => s.atMs),
    ...(italianEndMs === null ? [] : [italianEndMs]),
    ...(creditsStartMs === null ? [] : [creditsStartMs]),
  ];
  const fromMs = Math.max(credits.filmStartMs, Math.min(...points) - BAR_MARGIN_MS);
  const toMs = credits.filmEndMs;
  const creditsFrames =
    creditsStartMs === null
      ? []
      : CREDITS_FRAME_OFFSETS_MS.map((offset) => ({ offsetMs: offset, atMs: creditsStartMs + offset })).filter(
          (f) => f.atMs >= credits.filmStartMs && f.atMs < credits.filmEndMs,
        );
  const lookFrames = creditsStartMs !== null ? [] : looks(credits, signals);
  return { credits, creditsStartMs, byHand, measuredStartMs, italianEndMs, italianToTheEnd, missingMs, ending, offsetMs, fromMs, toMs, signals, creditsFrames, lookFrames };
}

/** The signals and the starts of the stretches of video read, inside the film, in order, without near repeats */
function looks(credits: CreditsMeasure, signals: FilmEnding['signals']): LookFrame[] {
  const all: LookFrame[] = [
    ...signals.map((s) => ({ kind: s.name, atMs: s.atMs })),
    ...(credits.video ?? []).filter((v) => v.kind === 'stretch').map((v) => ({ kind: 'read' as const, atMs: v.startMs })),
  ]
    .filter((f) => f.atMs >= credits.filmStartMs && f.atMs < credits.filmEndMs)
    .sort((a, b) => a.atMs - b.atMs);
  const kept: LookFrame[] = [];
  for (const f of all) if (!kept.some((k) => Math.abs(k.atMs - f.atMs) < LOOK_MIN_GAP_MS)) kept.push(f);
  return kept;
}

/** Where a time falls on the bar, 0–100 */
export const barPercent = (e: Pick<FilmEnding, 'fromMs' | 'toMs'>, ms: number): number =>
  e.toMs <= e.fromMs ? 0 : Math.min(100, Math.max(0, ((ms - e.fromMs) / (e.toMs - e.fromMs)) * 100));
