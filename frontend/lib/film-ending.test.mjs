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
