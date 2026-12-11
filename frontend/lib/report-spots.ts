// The points of the film behind a refusal or a warning of Dyadrr (issue #148), to download the
// same stretch from both files of the pair. The report has no positions in its warnings: they
// come from the outcomes of the anchors, the checkpoints and the searches past the edges, as
// Dyadrr counts them (src/decision.ts). Only type imports here: `npm test` runs this file as it
// is, with Node (lib/report-spots.test.mjs).

import type { DyadrrReport, Match } from './dyadrr';

// ending: where the Italian stops or the end credits start (#152)
export type SpotKind = 'anchor' | 'checkpoint' | 'probe' | 'ending';

/** A point of the film: a window of the better video, and where the same stretch is in the other file */
export interface Spot {
  kind: SpotKind;
  /** Start of the window, on the better video's timeline */
  positionMs: number;
  /** Length of the window measured there */
  windowMs: number;
  /** The offset used for the other file: its own when it matched, else S (reference − donor) */
  offsetMs: number;
  /** How far its match is from S; null when it matched nowhere */
  deviationMs: number | null;
}

/** The codes whose points can be listed */
export const SPOT_CODES = [
  'SUBFRAME_JUMPS',
  'MANY_INCONCLUSIVE',
  'CHECKPOINT_CONTRADICTION',
  'CHECKPOINT_UNMATCHED',
  'VIDEO_OFFSET',
  'EDGE_CONTINUES_ELSEWHERE',
] as const;

// Dyadrr's defaults, when the report has no calibration (older reports)
const DEFAULT_ANCHOR_MS = 30_000;
const DEFAULT_CHECKPOINT_MS = 10_000;

const round1 = (x: number) => Math.round(x * 10) / 10;

/** The points behind a code, in film order; empty when the code has none or the report lacks them */
export function reportSpots(report: DyadrrReport, code: string): Spot[] {
  const m = report.measurement;
  if (!m || !(SPOT_CODES as readonly string[]).includes(code)) return [];
  const anchorS = m.offset?.anchorMs ?? m.anchors?.find((a) => a.outcome === 'accepted')?.offsetMs ?? null;
  const finalS = m.offset?.offsetMs ?? anchorS;
  if (finalS === null || finalS === undefined) return [];
  const values = report.calibration?.values ?? {};
  const anchorMs = values.anchorWindowMs ?? DEFAULT_ANCHOR_MS;
  const checkpointMs = values.checkpointWindowMs ?? DEFAULT_CHECKPOINT_MS;

  const spot = (kind: SpotKind, positionMs: number, windowMs: number, offsetMs: number | null): Spot => ({
    kind,
    positionMs,
    windowMs,
    offsetMs: offsetMs ?? finalS,
    deviationMs: offsetMs === null ? null : round1(offsetMs - finalS),
  });
  const anchors = (outcome: string) =>
    (m.anchors ?? []).filter((a) => a.outcome === outcome).map((a) => spot('anchor', a.positionMs, anchorMs, a.offsetMs));
  const checkpoints = (...outcomes: string[]) =>
    (m.checkpoints ?? []).filter((c) => outcomes.includes(c.outcome)).map((c) => spot('checkpoint', c.positionMs, checkpointMs, c.offsetMs));
  const tol = values.toleranceMs;
  const frameMs = frameOf(report);
  const beyondFrame = (d: number) => frameMs !== null && Math.abs(d) >= frameMs;
  const probes = (gapOf: (deviation: number) => boolean) => {
    if (values.nccMin === undefined || values.peakRatioMin === undefined) return [];
    // The edges are checked against the median of the consistent points, or the video's offset
    const S = m.offset?.source === 'video' ? m.offset.offsetMs : (m.offset?.medianMs ?? anchorS);
    if (S === null || S === undefined) return [];
    const confident = (match: Match | null): match is Match => !!match && match.ncc >= values.nccMin && match.ratio >= values.peakRatioMin;
    return (m.edgeProbes ?? [])
      .filter((p) => confident(p.match) && gapOf(p.match.offsetMs - S))
      .map((p) => spot('probe', p.positionMs, checkpointMs, p.match!.offsetMs));
  };

  let spots: Spot[];
  switch (code) {
    case 'SUBFRAME_JUMPS':
      spots = [
        ...anchors('shifted'),
        ...checkpoints('shifted'),
        ...(tol === undefined || frameMs === null ? [] : probes((d) => Math.abs(d) > tol && Math.abs(d) < frameMs)),
      ];
      break;
    case 'MANY_INCONCLUSIVE':
      spots = checkpoints('inconclusive');
      break;
    case 'CHECKPOINT_CONTRADICTION': {
      spots = [...anchors('disagrees'), ...checkpoints('contradictory')];
      // Otherwise the film continues at another offset past an edge
      if (spots.length === 0) spots = probes(beyondFrame);
      break;
    }
    case 'CHECKPOINT_UNMATCHED':
      spots = checkpoints('unmatched');
      break;
    case 'VIDEO_OFFSET':
      spots = checkpoints('contradictory', 'unmatched');
      break;
    case 'EDGE_CONTINUES_ELSEWHERE': {
      const band = values.videoAudioBandMs;
      spots = probes(m.offset?.source === 'video' && band !== undefined ? (d) => Math.abs(d) > band : beyondFrame);
      break;
    }
    default:
      spots = [];
  }
  return spots.sort((a, b) => a.positionMs - b.positionMs);
}

/** One frame of the better video, in ms; null when its frame rate is not in the report */
function frameOf(report: DyadrrReport): number | null {
  const reference = report.roles?.reference;
  const fps = reference === undefined ? undefined : report.inputs?.[reference]?.video?.fps;
  return fps ? 1000 / fps : null;
}

/**
 * Where the two clips start, in whole seconds, for clips of this many minutes centred on the
 * window: in the better video at the point, in the other file at the point minus the offset.
 * The backend moves a clip back when it would end after the film.
 */
export function spotClipStarts(spot: Spot, minutes: number): { reference: number; donor: number } {
  const half = (minutes * 60_000) / 2;
  const centre = spot.positionMs + spot.windowMs / 2;
  const start = (ms: number) => Math.max(0, Math.floor((ms - half) / 1000));
  return { reference: start(centre), donor: start(centre - spot.offsetMs) };
}
