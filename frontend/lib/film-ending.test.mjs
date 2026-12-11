// The end of the film in a pair's report (issue #152): run by `npm test`, with Node's type stripping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barPercent, filmEnding } from './film-ending.ts';

// A made-up film of 2:05:00, the end credits from 1:58:35, S = 1500 ms
const credits = (overrides = {}) => ({
  filmStartMs: 0,
  filmEndMs: 7_500_000,
  windowStartMs: 6_600_000,
  signals: { subtitles: 7_105_000, chapters: 7_100_000, audio: 7_115_000, video: 7_110_000 },
  subtitles: [],
  lastChapterMs: 7_100_000,
  audio: null,
  video: [],
  agreeing: ['subtitles', 'chapters', 'audio', 'video'],
  startMs: 7_115_000,
  reason: null,
  ending: { creditsStartMs: 7_115_000, italianEndMs: 6_815_000, missingMs: 300_000, result: 'fail', refusedValues: [] },
  ...overrides,
});
const report = (c, plan = { offsetMs: 1500, italian: { startMs: 0, endMs: 6_815_000 } }) => ({ measurement: { credits: c }, plan });

test('no end credits in the report: no section', () => {
  assert.equal(filmEnding({ measurement: { checkpoints: [] } }), null);
  assert.equal(filmEnding({}), null);
});

test('the Italian stops 5 minutes before the credits: the two points, the signals, the frames around the start', () => {
  const e = filmEnding(report(credits()));
  assert.equal(e.creditsStartMs, 7_115_000);
  assert.equal(e.italianEndMs, 6_815_000);
  assert.equal(e.missingMs, 300_000);
  assert.equal(e.italianToTheEnd, false);
  assert.equal(e.offsetMs, 1500);
  // From a minute before the Italian stops (the earliest point) to the end of the film
  assert.deepEqual([e.fromMs, e.toMs], [6_540_000, 7_500_000]);
  assert.deepEqual(e.signals.map((s) => s.name), ['subtitles', 'chapters', 'audio', 'video']);
  assert.deepEqual(e.creditsFrames.map((f) => f.atMs), [7_055_000, 7_095_000, 7_115_000, 7_135_000, 7_175_000]);
  assert.equal(barPercent(e, e.toMs), 100);
  assert.equal(barPercent(e, 0), 0);
});

test('credits not recognized: the signals there are, no frames, the Italian from the plan', () => {
  const c = credits({
    signals: { subtitles: 7_105_000, chapters: null, audio: 7_115_000, video: null },
    agreeing: [],
    startMs: null,
    reason: 'no video signal (dark frames with few cuts until the end)',
    ending: { creditsStartMs: null, italianEndMs: 7_500_000, missingMs: null, result: 'not-recognized', refusedValues: [] },
  });
  const e = filmEnding(report(c, { offsetMs: 1500, italian: { startMs: 0, endMs: 7_500_000 } }));
  assert.equal(e.creditsStartMs, null);
  assert.equal(e.missingMs, null);
  assert.equal(e.italianToTheEnd, true);
  assert.deepEqual(e.signals.map((s) => [s.name, s.agreeing]), [['subtitles', false], ['audio', false]]);
  assert.deepEqual(e.creditsFrames, []);
});

test('credits near the end of a short film: only the frames inside the film', () => {
  const c = credits({ filmEndMs: 7_150_000, ending: null });
  const e = filmEnding(report(c, { offsetMs: 1500, italian: { startMs: 0, endMs: 7_150_000 } }));
  assert.deepEqual(e.creditsFrames.map((f) => f.offsetMs), [-60_000, -20_000, 0, 20_000]);
  assert.equal(e.missingMs, 0);
});

test('end credits not recognized: frames at the signals and where Dyadrr started reading the video (#161)', () => {
  // Like a MakeMKV rip with Dyadrr 0.33.0: only the audio, 15 s before the end, and the video read from 2 min before it
  const c = credits({
    signals: { subtitles: null, chapters: null, audio: 7_485_000, video: null },
    video: [
      { startMs: 7_365_000, endMs: 7_500_000, kind: 'stretch', frames: 135, darkFraction: 1, cuts: 0 },
      { startMs: 7_490_000, endMs: 7_500_000, kind: 'probe', frames: 10, darkFraction: 1, cuts: 0 },
    ],
    agreeing: [],
    startMs: null,
    reason: 'no video signal (dark frames with few cuts until the end)',
    ending: { creditsStartMs: null, italianEndMs: null, missingMs: null, result: 'not-recognized', refusedValues: [] },
  });
  const e = filmEnding(report(c));
  assert.equal(e.creditsStartMs, null);
  assert.deepEqual(e.creditsFrames, []);
  // The probes are not frames to look at; in film order
  assert.deepEqual(e.lookFrames, [
    { kind: 'read', atMs: 7_365_000 },
    { kind: 'audio', atMs: 7_485_000 },
  ]);
  // Two points a few seconds apart are one frame; nothing beyond the end of the film
  const near = filmEnding(report(credits({ ...c, signals: { subtitles: 7_363_000, chapters: null, audio: 7_500_000, video: null } })));
  assert.deepEqual(near.lookFrames, [{ kind: 'subtitles', atMs: 7_363_000 }]);
  // Recognized: none
  assert.deepEqual(filmEnding(report(credits())).lookFrames, []);
});

test('the start of the end credits marked by hand: used for the ending, with the start the signals agree on (#164)', () => {
  // Marked at 1:58:00, the signals agree on 1:58:35
  const e = filmEnding(report(credits({ startMs: 7_080_000, origin: 'option', measuredStartMs: 7_115_000 })));
  assert.equal(e.creditsStartMs, 7_080_000);
  assert.deepEqual([e.byHand, e.measuredStartMs], [true, 7_115_000]);
  assert.deepEqual(e.creditsFrames.map((f) => f.atMs), [7_020_000, 7_060_000, 7_080_000, 7_100_000, 7_140_000]);
  assert.deepEqual(e.lookFrames, []);
  // Not recognized by the signals: marked by hand, nothing measured
  const alone = filmEnding(report(credits({ startMs: 7_080_000, origin: 'option', measuredStartMs: null, agreeing: [], reason: 'no video signal' })));
  assert.deepEqual([alone.byHand, alone.measuredStartMs, alone.creditsStartMs], [true, null, 7_080_000]);
  // Measured (or a Dyadrr before 0.35.0): the measured start is the one used
  const measured = filmEnding(report(credits()));
  assert.deepEqual([measured.byHand, measured.measuredStartMs], [false, 7_115_000]);
  // A start marked before the credits window is on the bar too
  const early = filmEnding(report(credits({ startMs: 6_000_000, origin: 'option', measuredStartMs: null })));
  assert.equal(early.fromMs, 5_940_000);
});
