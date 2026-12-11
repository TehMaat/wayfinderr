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

const SIGNALS: readonly CreditsSignal[] = ['subtitles', 'chapters', 'audio', 'video'];

export interface FilmEnding {
  credits: CreditsMeasure;
  /** null when the credits are not recognized: the reason is in credits.reason */
  creditsStartMs: number | null;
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
  const points = [credits.windowStartMs, ...signals.map((s) => s.atMs), ...(italianEndMs === null ? [] : [italianEndMs])];
  const fromMs = Math.max(credits.filmStartMs, Math.min(...points) - BAR_MARGIN_MS);
  const toMs = credits.filmEndMs;
  const creditsFrames =
    creditsStartMs === null
      ? []
      : CREDITS_FRAME_OFFSETS_MS.map((offset) => ({ offsetMs: offset, atMs: creditsStartMs + offset })).filter(
          (f) => f.atMs >= credits.filmStartMs && f.atMs < credits.filmEndMs,
        );
  return { credits, creditsStartMs, italianEndMs, italianToTheEnd, missingMs, ending, offsetMs, fromMs, toMs, signals, creditsFrames };
}

/** Where a time falls on the bar, 0–100 */
export const barPercent = (e: Pick<FilmEnding, 'fromMs' | 'toMs'>, ms: number): number =>
  e.toMs <= e.fromMs ? 0 : Math.min(100, Math.max(0, ((ms - e.fromMs) / (e.toMs - e.fromMs)) * 100));
