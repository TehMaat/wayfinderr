// The points behind Dyadrr's codes (issue #148): run by `npm test`, with Node's type stripping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportSpots, spotClipStarts, spotFrames } from './report-spots.ts';

const match = (offsetMs, ncc = 0.8, ratio = 4) => ({ offsetMs, ncc, ratio });
const cp = (positionMs, outcome, offsetMs = null) => ({ positionMs, outcome, offsetMs, energyDbfs: -20, deviationMs: null, ncc: null, ratio: null });

// A made-up film at 24 fps (a frame is 41.7 ms), S = 1500 ms, tolerance 5 ms
const report = (measurement = {}) => ({
  roles: { reference: 1, donor: 0, reason: null },
  inputs: [{ path: 'b.mkv', durationMs: 7_200_000 }, { path: 'a.mkv', durationMs: 7_200_000, video: { fps: 24 } }],
  calibration: { version: 7, provisional: [], values: { toleranceMs: 5, nccMin: 0.5, peakRatioMin: 1.5, anchorWindowMs: 30_000, checkpointWindowMs: 10_000, videoAudioBandMs: 200 } },
  measurement: {
    anchors: [
      { positionMs: 600_000, outcome: 'accepted', ...match(1500) },
      { positionMs: 3_000_000, outcome: 'shifted', ...match(1520) },
    ],
    offset: { anchorMs: 1500, medianMs: 1500.4, offsetMs: 1500, dispersionMs: 0.5 },
    checkpoints: [
      cp(2_700_000, 'shifted', 1526.9),
      cp(900_000, 'inconclusive'),
      cp(1_200_000, 'consistent', 1501),
      cp(4_000_000, 'contradictory', 1625),
      cp(5_000_000, 'unmatched'),
    ],
    edgeProbes: [
      { side: 'start', positionMs: 20_000, match: match(1530) },
      { side: 'end', positionMs: 7_100_000, match: match(9000) },
      { side: 'end', positionMs: 7_150_000, match: match(9000, 0.1, 1) },
    ],
    ...measurement,
  },
});

test('SUBFRAME_JUMPS: shifted anchors, checkpoints and edge probes, in film order', () => {
  const spots = reportSpots(report(), 'SUBFRAME_JUMPS');
  assert.deepEqual(spots.map((s) => [s.kind, s.positionMs, s.deviationMs]), [
    ['probe', 20_000, 30],
    ['checkpoint', 2_700_000, 26.9],
    ['anchor', 3_000_000, 20],
  ]);
  assert.equal(spots[2].windowMs, 30_000);
});

test('MANY_INCONCLUSIVE and CHECKPOINT_UNMATCHED: no match of their own, the other file at S', () => {
  const [inconclusive] = reportSpots(report(), 'MANY_INCONCLUSIVE');
  assert.deepEqual([inconclusive.positionMs, inconclusive.offsetMs, inconclusive.deviationMs], [900_000, 1500, null]);
  assert.deepEqual(reportSpots(report(), 'CHECKPOINT_UNMATCHED').map((s) => s.positionMs), [5_000_000]);
});

test('CHECKPOINT_CONTRADICTION: the contradictory points at their own offset, else the edges', () => {
  const [spot] = reportSpots(report(), 'CHECKPOINT_CONTRADICTION');
  assert.deepEqual([spot.positionMs, spot.offsetMs, spot.deviationMs], [4_000_000, 1625, 125]);
  // Without contradictory points the refusal is the film continuing elsewhere past an edge;
  // the unsure probe does not count
  const edges = reportSpots(report({ checkpoints: [] }), 'CHECKPOINT_CONTRADICTION');
  assert.deepEqual(edges.map((s) => [s.kind, s.positionMs, s.offsetMs]), [['probe', 7_100_000, 9000]]);
});

test('VIDEO_OFFSET and EDGE_CONTINUES_ELSEWHERE', () => {
  assert.deepEqual(reportSpots(report(), 'VIDEO_OFFSET').map((s) => s.positionMs), [4_000_000, 5_000_000]);
  assert.deepEqual(reportSpots(report(), 'EDGE_CONTINUES_ELSEWHERE').map((s) => s.positionMs), [7_100_000]);
});

test('codes without points, and reports without a measurement', () => {
  assert.deepEqual(reportSpots(report(), 'DRIFT'), []);
  assert.deepEqual(reportSpots({ measurement: null }, 'SUBFRAME_JUMPS'), []);
  // Without the frame rate the edge probes cannot be told apart: only anchors and checkpoints
  const noFps = { ...report(), inputs: [] };
  assert.deepEqual(reportSpots(noFps, 'SUBFRAME_JUMPS').map((s) => s.kind), ['checkpoint', 'anchor']);
});

test('the clips are centred on the window, the other file moved by the offset', () => {
  const spot = { kind: 'checkpoint', positionMs: 2_700_000, windowMs: 10_000, offsetMs: 1526.9, deviationMs: 26.9 };
  // Centre 2705 s: one minute from 2675 s; in the other file 2703.47 s → from 2673 s
  assert.deepEqual(spotClipStarts(spot, 1), { reference: 2675, donor: 2673 });
  // Near the start the clip starts at 0
  assert.deepEqual(spotClipStarts({ ...spot, positionMs: 10_000 }, 5), { reference: 0, donor: 0 });
  // A negative offset: the other file is later
  assert.deepEqual(spotClipStarts({ ...spot, offsetMs: -3000 }, 1), { reference: 2675, donor: 2678 });
});

test('spotFrames: both files at the centre of the window, two seconds before and after (#153)', () => {
  // A checkpoint that matched 125 ms from S = 1500: three frames at 24 fps, so shown both ways
  const contradictory = reportSpots(report(), 'VIDEO_OFFSET').find((s) => s.positionMs === 4_000_000);
  const f = spotFrames(report(), contradictory);
  assert.equal(f.centreMs, 4_005_000);
  assert.equal(f.offsetMs, 1500);
  assert.equal(f.matchedMs, 1625);
  assert.deepEqual(f.frames, [
    { stepMs: -2000, videoMs: 4_003_000, atOffsetMs: 4_001_500, whereMatchedMs: 4_001_375 },
    { stepMs: 0, videoMs: 4_005_000, atOffsetMs: 4_003_500, whereMatchedMs: 4_003_375 },
    { stepMs: 2000, videoMs: 4_007_000, atOffsetMs: 4_005_500, whereMatchedMs: 4_005_375 },
  ]);
});

test('spotFrames: only at S when the point matched nowhere or within half a frame', () => {
  const unmatched = reportSpots(report(), 'CHECKPOINT_UNMATCHED')[0];
  const f = spotFrames(report(), unmatched);
  assert.equal(f.offsetMs, 1500);
  assert.equal(f.matchedMs, null);
  assert.deepEqual(f.frames.map((x) => x.whereMatchedMs), [null, null, null]);
  // 20 ms from S at 24 fps (a frame is 41.7 ms): the same frame
  const shifted = reportSpots(report(), 'SUBFRAME_JUMPS').find((s) => s.kind === 'anchor');
  assert.equal(shifted.deviationMs, 20);
  assert.equal(spotFrames(report(), shifted).matchedMs, null);
  assert.equal(spotFrames(report(), shifted).frames[1].atOffsetMs, 3_015_000 - 1500);
});
