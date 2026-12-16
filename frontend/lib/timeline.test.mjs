// The timeline of a pair's report (issue #163): run by `npm test`, with Node's type stripping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TIMELINE_STEP, handBounds, markMs, refineFrames, savedMarks, timeline, timelineMarks } from './timeline.ts';

// A made-up film of 10:30, S = 1500 ms, the Italian from 0:20 to 9:40, the credits from 9:00
const report = (overrides = {}) => ({
  measurement: {
    offset: { anchorMs: 1500, medianMs: 1500, offsetMs: 1500, dispersionMs: 0 },
    commonMaterial: { startMs: 15_000, endMs: 590_000, verifiedStartMs: null, verifiedEndMs: null, coverage: 1 },
    credits: { filmStartMs: 0, filmEndMs: 630_000, startMs: 540_000 },
  },
  plan: {
    offsetMs: 1500,
    film: { startMs: 0, endMs: 630_000 },
    commonMaterial: { startMs: 18_000, endMs: 585_000 },
    italian: { startMs: 20_000, endMs: 580_000 },
  },
  ...overrides,
});

test('timeline: a frame every minute by default, from the start of the film to before its end', () => {
  const t = timeline(report());
  assert.equal(DEFAULT_TIMELINE_STEP, 60_000);
  assert.deepEqual([t.filmStartMs, t.filmEndMs, t.offsetMs], [0, 630_000, 1500]);
  assert.deepEqual(t.frames.map((f) => f.atMs), [0, 60_000, 120_000, 180_000, 240_000, 300_000, 360_000, 420_000, 480_000, 540_000, 600_000]);
  assert.equal(timeline(report(), 30_000).frames.length, 21);
  assert.deepEqual(timeline(report(), 300_000).frames.map((f) => f.atMs), [0, 300_000, 600_000]);
});

test('timeline: the points of the report on the frame they fall after', () => {
  const t = timeline(report());
  const at = (ms) => t.frames.find((f) => f.atMs === ms).marks.map((m) => m.kind);
  // The plan's common material, not the measurement's
  assert.deepEqual(at(0), ['common-start', 'italian-start']);
  assert.deepEqual(at(540_000), ['credits', 'italian-end', 'common-end']);
  assert.deepEqual(at(60_000), []);
  assert.deepEqual(
    timelineMarks(report()).map((m) => [m.kind, m.atMs]),
    [['common-start', 18_000], ['italian-start', 20_000], ['credits', 540_000], ['italian-end', 580_000], ['common-end', 585_000]],
  );
});

test('timeline: without a plan or measured credits, from the better video; null without a length', () => {
  const refused = {
    roles: { reference: 1, donor: 0 },
    inputs: [{ durationMs: 500_000 }, { durationMs: 150_000 }],
    measurement: { offset: null, commonMaterial: { startMs: 5000, endMs: 140_000 }, credits: null },
    plan: null,
  };
  const t = timeline(refused);
  assert.deepEqual([t.filmEndMs, t.offsetMs, t.frames.length], [150_000, null, 3]);
  assert.deepEqual(t.frames[0].marks.map((m) => m.kind), ['common-start']);
  assert.deepEqual(t.frames[2].marks.map((m) => m.kind), ['common-end']);
  assert.equal(timeline({ measurement: null, plan: null }), null);
});

test('frames to choose the start of the end credits from: every 5 s, 30 s either side, inside the film (#164)', () => {
  assert.deepEqual(refineFrames(540_000, 0, 630_000), [510_000, 515_000, 520_000, 525_000, 530_000, 535_000, 540_000, 545_000, 550_000, 555_000, 560_000, 565_000, 570_000]);
  assert.deepEqual(refineFrames(620_000, 0, 630_000), [590_000, 595_000, 600_000, 605_000, 610_000, 615_000, 620_000, 625_000]);
  assert.deepEqual(refineFrames(10_000, 0, 630_000), [5000, 10_000, 15_000, 20_000, 25_000, 30_000, 35_000, 40_000]);
});

test('a film that starts with decimals: its frames keep them, the point marked is saved in whole ms (#179)', () => {
  const r = report({ measurement: { ...report().measurement, credits: { filmStartMs: 41.708, filmEndMs: 630_041.708, startMs: 540_041.708 } } });
  const t = timeline(r);
  assert.equal(t.frames[9].atMs, 540_041.708);
  const times = refineFrames(t.frames[9].atMs, t.filmStartMs, t.filmEndMs);
  assert.ok(times.every((ms) => !Number.isInteger(ms)));
  assert.ok(times.map(markMs).every((ms) => Number.isInteger(ms)));
  assert.deepEqual([markMs(540_041.708), markMs(7_157_041.5), markMs(540_000)], [540_042, 7_157_042, 540_000]);
});

test('the boundaries of the film in common marked by hand: taken, ignored or not known (#168)', () => {
  // Measured from 0:15 to 9:50; the end marked at 9:00 is taken, the start at 0:05 is outside
  const marked = report({
    arguments: { commonStartMs: 5000, commonEndMs: 540_000 },
    measurement: {
      ...report().measurement,
      commonMaterial: {
        startMs: 15_000,
        endMs: 540_000,
        verifiedStartMs: null,
        verifiedEndMs: null,
        coverage: 0.9,
        given: { startMs: 5000, endMs: 540_000 },
        manual: { start: false, end: true },
        measuredStartMs: 15_000,
        measuredEndMs: 590_000,
      },
    },
    plan: { ...report().plan, commonMaterial: { startMs: 18_000, endMs: 540_000 } },
  });
  assert.deepEqual(handBounds(marked), {
    start: { atMs: 5000, state: 'ignored', measuredMs: 15_000 },
    end: { atMs: 540_000, state: 'applied', measuredMs: 590_000 },
  });
  // On the timeline only the one taken says so
  assert.deepEqual(
    timelineMarks(marked).filter((m) => m.kind.startsWith('common')).map((m) => [m.kind, m.byHand]),
    [['common-start', false], ['common-end', true]],
  );
  // Since Dyadrr 0.37.0 a boundary beyond the measured one widens it (TehMaat/dyadrr#87)
  const widened = structuredClone(marked);
  Object.assign(widened.measurement.commonMaterial, {
    startMs: 5000,
    manual: { start: true, end: true },
    extendedByHand: { start: true, end: false },
  });
  assert.deepEqual(handBounds(widened), {
    start: { atMs: 5000, state: 'extended', measuredMs: 15_000 },
    end: { atMs: 540_000, state: 'applied', measuredMs: 590_000 },
  });
  // None given, or a Dyadrr before 0.36.0
  assert.equal(handBounds(report()), null);
  // Given, but the analysis stopped before the film in common
  assert.deepEqual(handBounds({ arguments: { commonStartMs: null, commonEndMs: 540_000 }, measurement: null }), {
    start: null,
    end: { atMs: 540_000, state: 'unknown', measuredMs: null },
  });
});

test('the points saved and not analyzed yet (#175): on the timeline after those of the report', () => {
  const none = { creditsStartMs: null, commonStartMs: null, commonEndMs: null };
  assert.deepEqual(savedMarks(none, none, report()), []);
  assert.deepEqual(savedMarks({ ...none, commonEndMs: 600_000 }, null, report()), []);
  assert.deepEqual(savedMarks({ ...none, commonEndMs: 600_000 }, none, null), []);
  // One taken back (null): not on the timeline
  assert.deepEqual(savedMarks(none, { ...none, creditsStartMs: 540_000 }, report()), []);
  const saved = savedMarks({ ...none, commonEndMs: 585_000, creditsStartMs: 560_000 }, none, report());
  assert.deepEqual(saved, [
    { kind: 'common-end', atMs: 585_000, byHand: true, saved: true },
    { kind: 'credits', atMs: 560_000, byHand: true, saved: true },
  ]);
  const t = timeline(report(), DEFAULT_TIMELINE_STEP, saved);
  const at = (ms) => t.frames.find((f) => f.atMs <= ms && ms < f.atMs + DEFAULT_TIMELINE_STEP).marks;
  assert.deepEqual(at(560_000).map((m) => [m.kind, m.atMs, Boolean(m.saved)]), [
    ['credits', 540_000, false],
    ['credits', 560_000, true],
    ['italian-end', 580_000, false],
    ['common-end', 585_000, false],
    ['common-end', 585_000, true],
  ]);
});

test('a point saved and given to the last analysis: on the timeline as the report shows it, or as not used (#201)', () => {
  const none = { creditsStartMs: null, commonStartMs: null, commonEndMs: null };
  const given = { ...none, creditsStartMs: 540_000 };
  // The report shows it, marked by hand: not twice
  const used = report();
  used.measurement.credits.origin = 'option';
  assert.deepEqual(savedMarks(given, given, used), []);
  // Refused before the end credits (Dyadrr stops after the video check): the report has no credits
  const refused = report({ plan: null, arguments: { creditsStartMs: 540_000 } });
  refused.measurement.credits = null;
  refused.inputs = [{ durationMs: 630_000 }];
  refused.roles = { reference: 0, donor: 1 };
  const unused = savedMarks({ ...given, commonEndMs: 600_000 }, given, refused);
  assert.deepEqual(unused, [
    { kind: 'common-end', atMs: 600_000, byHand: true, saved: true },
    { kind: 'credits', atMs: 540_000, byHand: true, saved: true, unused: true },
  ]);
  const t = timeline(refused, DEFAULT_TIMELINE_STEP, unused);
  assert.deepEqual(t.frames.find((f) => f.atMs === 540_000).marks.map((m) => [m.kind, Boolean(m.unused)]), [['credits', true], ['common-end', false]]);
  // A boundary Dyadrr left out: the report shows the one it measured, the saved one as not used
  const ignored = report();
  ignored.measurement.commonMaterial.manual = { start: false, end: false };
  const end = { ...none, commonEndMs: 600_000 };
  assert.deepEqual(savedMarks(end, end, ignored), [{ kind: 'common-end', atMs: 600_000, byHand: true, saved: true, unused: true }]);
  // The report's times keep their decimals, the pair's are whole ms
  const decimals = report();
  Object.assign(decimals.measurement.credits, { startMs: 540_000.4, origin: 'option' });
  assert.deepEqual(savedMarks(given, given, decimals), []);
});
