import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DyadrrReport } from './jobs.js';
import { COMMON_BOUNDS_SINCE, confirmedVideoCheck, EXPECT_SCOPE_SINCE, expectsInputsOnly, CREDITS_START_SINCE, markOptions, DEFAULT_CHOICES, fixedChoices, versionAtLeast, pairOfUploads, pairToForget, parseChoiceSettings, parseVideoCheck, progressPercent, reportSummary, SETTING_CHOICE_NAMES } from './pairs.js';

test('choice settings: "ask" by default, invalid stored values dropped', () => {
  assert.deepEqual(parseChoiceSettings(undefined), DEFAULT_CHOICES);
  assert.deepEqual(parseChoiceSettings('not json'), DEFAULT_CHOICES);
  assert.deepEqual(parseChoiceSettings(JSON.stringify({ tail: 'trim', italian: 'some', edgeMismatch: 'keep', other: 'x' })), {
    tail: 'trim',
    italian: 'ask',
    referenceItalianSubs: 'ask',
    edgeMismatch: 'keep',
  });
});

test('only the fixed choices are passed to Dyadrr: the others stay pending', () => {
  assert.deepEqual(fixedChoices(DEFAULT_CHOICES), {});
  assert.deepEqual(fixedChoices({ tail: 'trim', italian: 'ask', referenceItalianSubs: 'drop', edgeMismatch: 'ask' }), {
    tail: 'trim',
    referenceItalianSubs: 'drop',
  });
});

test('the video offset is never a setting: always confirmed before the merge (#138)', () => {
  assert.ok(!SETTING_CHOICE_NAMES.includes('videoOffset' as never));
  assert.equal(parseChoiceSettings(JSON.stringify({ videoOffset: 'accept' })).hasOwnProperty('videoOffset'), false);
  assert.deepEqual(fixedChoices({ ...DEFAULT_CHOICES }), {});
});

test('the video check: the saved value, else MERGE_VIDEO_CHECK (off when unset)', () => {
  assert.equal(parseVideoCheck('merge'), 'merge');
  assert.equal(parseVideoCheck('diagnose'), 'diagnose');
  assert.equal(parseVideoCheck('always'), 'off');
  assert.equal(parseVideoCheck(undefined), 'off');
});

test('the merge reads the video as the confirmed analysis did, whatever the setting now (#167)', () => {
  const report = (videoCheck?: unknown) => ({ format: 1, dyadrr: '0.35.0', mode: 'analyze', decision: 'eligible', reasons: [], arguments: { videoCheck } }) as DyadrrReport;
  assert.equal(confirmedVideoCheck(report({ value: 'merge', origin: 'option' })), 'merge');
  assert.equal(confirmedVideoCheck(report({ value: 'diagnose', origin: 'env' })), 'diagnose');
  assert.equal(confirmedVideoCheck(report({ value: 'off', origin: 'default' })), 'off');
  // An older report without it, or a value Wayfinderr does not know: nothing passed
  assert.equal(confirmedVideoCheck(report()), 'off');
  assert.equal(confirmedVideoCheck(report({ value: 'always' })), 'off');
  assert.equal(confirmedVideoCheck({ format: 1, dyadrr: null, mode: 'analyze', decision: 'eligible', reasons: [] }), 'off');
  assert.equal(confirmedVideoCheck(null), 'off');
});

test('progress within a phase: percent, done of total, or step of steps', () => {
  assert.equal(progressPercent(null), null);
  assert.equal(progressPercent({ event: 'progress', phase: 'checkpoints', done: 6, total: 30 }), 20);
  assert.equal(progressPercent({ event: 'progress', phase: 'anchors', done: 1, total: null }), null);
  assert.equal(progressPercent({ event: 'progress', phase: 'merge', step: 1, steps: 1, percent: 42.4 }), 42);
  assert.equal(progressPercent({ event: 'progress', phase: 'intermediate', step: 2, steps: 4, percent: null }), 25);
});

test('the report summary keeps what the page shows', () => {
  const report = {
    format: 1,
    dyadrr: '0.21.1',
    mode: 'analyze',
    decision: 'eligible',
    reasons: [],
    roles: { reference: 1, donor: 0, reason: 'Italian audio in file 1' },
    measurement: {
      language: 'eng',
      offset: { anchorMs: 667, medianMs: 667.2, offsetMs: 667, dispersionMs: 0.4 },
      commonMaterial: { startMs: 0, endMs: 5625000, coverage: 0.98 },
      checkpoints: [
        { requestedMs: 60000, positionMs: 60120, energyDbfs: -22.4, outcome: 'consistent', offsetMs: 667, deviationMs: 0, ncc: 0.91, ratio: 3.2, local: null, wide: null, alternates: [] },
        { requestedMs: 4700000, positionMs: 4704000, energyDbfs: -18.1, outcome: 'unmatched', offsetMs: null, deviationMs: null, ncc: null, ratio: null, local: null, wide: null, alternates: [] },
      ],
    },
    checks: [
      { name: 'checkpoints', result: 'pass', blocking: true },
      { name: 'transfer', result: 'fail', blocking: false, code: 'ITALIAN_TRANSFER_OFFSET', detail: '27 ms' },
    ],
    choices: [
      { name: 'tail', needed: false, status: 'not-needed' },
      {
        name: 'edgeMismatch',
        needed: true,
        status: 'pending',
        effects: [
          { value: 'drop', italianStartMs: 39000, italianEndMs: 5625000, audioTrackIds: [2], warnings: [] },
          { value: 'keep', italianStartMs: 0, italianEndMs: 5625000, audioTrackIds: [2], warnings: ['INTRO_MISMATCH'] },
        ],
      },
    ],
    plan: {
      offsetMs: 667,
      film: { startMs: 0, endMs: 5766000 },
      commonMaterial: { startMs: 0, endMs: 5625000 },
      italian: { startMs: null, endMs: 5625000 },
      audio: [{ id: 2, name: 'Italiano', role: 'main', reason: 'default', taken: true, startMs: 0, endMs: 5625000 }],
    },
    warnings: [
      {
        code: 'EDGE_CONTINUES_ELSEWHERE',
        message: 'The film goes on elsewhere',
        source: 'analysis',
        explanation: { kind: 'italian-cut-at-end', text: 'After 1:33:20 the two files differ.', facts: { side: 'end', boundaryMs: 5600000, outsideMs: 25000, what: 'film' }, advice: null },
      },
    ],
    summary: { kind: 'same-cut', text: 'Same cut.', facts: { offsetMs: 667 }, advice: null },
  } as unknown as DyadrrReport;

  const summary = reportSummary(report)!;
  assert.equal(summary.decision, 'eligible');
  assert.deepEqual(summary.roles, { reference: 1, donor: 0 });
  assert.equal(summary.offsetMs, 667);
  assert.equal(summary.coverage, 0.98);
  assert.deepEqual(summary.failedChecks, [{ name: 'transfer', code: 'ITALIAN_TRANSFER_OFFSET', blocking: false, detail: '27 ms' }]);
  assert.deepEqual(summary.warnings, [
    { code: 'EDGE_CONTINUES_ELSEWHERE', message: 'The film goes on elsewhere', explanation: { kind: 'italian-cut-at-end', text: 'After 1:33:20 the two files differ.', facts: { side: 'end', boundaryMs: 5600000, outsideMs: 25000, what: 'film' }, advice: null } },
  ]);
  assert.equal(summary.summary?.kind, 'same-cut');
  assert.deepEqual(summary.audio, [{ id: 2, name: 'Italiano', role: 'main', taken: true }]);
  const pending = summary.choices.find((c: { name: string }) => c.name === 'edgeMismatch');
  assert.equal(pending.status, 'pending');
  assert.deepEqual(pending.effects[1], { value: 'keep', italianStartMs: 0, italianEndMs: 5625000, warnings: ['INTRO_MISMATCH'] });
  // The checkpoints: only where and how, for the strip on the card (the page reads the full report)
  assert.deepEqual(summary.checkpoints, [
    { positionMs: 60120, outcome: 'consistent' },
    { positionMs: 4704000, outcome: 'unmatched' },
  ]);
});

test('a refused report, and one written by the runner with the outcome only', () => {
  const refused = reportSummary({
    format: 1,
    dyadrr: '0.21.1',
    mode: 'analyze',
    decision: 'refused',
    reasons: [{ code: 'CHECKPOINT_CONTRADICTION', message: 'The offset changes along the film' }],
  } as DyadrrReport)!;
  assert.deepEqual(refused.reasons, [{ code: 'CHECKPOINT_CONTRADICTION', message: 'The offset changes along the film' }]);
  assert.equal(refused.offsetMs, null);
  assert.deepEqual(refused.choices, []);
  assert.deepEqual(refused.checkpoints, []);
  assert.equal(refused.video, null);
  assert.equal(refused.offsetSource, 'audio');
  assert.equal(reportSummary(null), null);
});

test('the report summary says what the video check found, and where S comes from (#138)', () => {
  const windows = [
    ...Array.from({ length: 10 }, (_, i) => ({ positionMs: i * 600000, durationMs: 60000, referenceCuts: 14, donorCuts: 15, matched: 12, offsetMs: 3253.2 })),
    { positionMs: 6000000, durationMs: 60000, referenceCuts: 2, donorCuts: 2, matched: 1, offsetMs: null },
  ];
  const summary = reportSummary({
    format: 1,
    dyadrr: '0.28.0',
    mode: 'analyze',
    decision: 'eligible',
    reasons: [],
    measurement: {
      language: 'eng',
      offset: { anchorMs: 3290, medianMs: 3260, offsetMs: 3253, dispersionMs: 18, source: 'video' },
      video: { mode: 'merge', result: 'constant', offsetMs: 3253, frames: 78, medianMs: 3253.2, windows },
    },
    warnings: [{ code: 'VIDEO_OFFSET', message: 'the offset comes from the video, 3253 ms (78 frames)', source: 'analysis' }],
  } as unknown as DyadrrReport)!;
  assert.equal(summary.offsetSource, 'video');
  assert.deepEqual(summary.video, { mode: 'merge', result: 'constant', offsetMs: 3253, frames: 78, validWindows: 10, windows: 11 });
});

test('the merge summary: the delivered file, the --expect check, the warnings', async () => {
  const { mergeSummary } = await import('./pairs.js');
  const summary = mergeSummary({
    format: 1,
    dyadrr: '0.21.1',
    mode: 'merge',
    decision: 'eligible',
    reasons: [],
    expect: { path: '/data/watch/.wayfinderr/dyadrr/expect/p.json', result: 'pass', differences: [] },
    output: { path: '/data/watch/Up (2009).mkv', delivered: true, sizeBytes: 60000000000, durationMs: 5766000, build: { droppedSubtitles: [] } },
    warnings: [{ code: 'OUTPUT_TRANSFER_OFFSET', message: '−18.6 ms', source: 'verify' }],
  } as unknown as DyadrrReport)!;
  assert.equal(summary.delivered, true);
  assert.equal(summary.sizeBytes, 60000000000);
  assert.deepEqual(summary.expect, { result: 'pass', differences: [] });
  assert.deepEqual(summary.warnings, [{ code: 'OUTPUT_TRANSFER_OFFSET', message: '−18.6 ms', source: 'verify', explanation: null }]);
  assert.equal(mergeSummary(null), null);
});

test('the same two files paired again: the pair already there, in either order, unless merged', () => {
  const pairs = [
    { id: 'merged', uploadAId: 'a', uploadBId: 'b', status: 'MERGED' },
    { id: 'other', uploadAId: 'a', uploadBId: 'c', status: 'REFUSED' },
    { id: 'refused', uploadAId: 'b', uploadBId: 'a', status: 'REFUSED' },
  ];
  assert.equal(pairOfUploads(pairs, ['a', 'b'])?.id, 'refused');
  assert.equal(pairOfUploads(pairs, ['c', 'a'])?.id, 'other');
  assert.equal(pairOfUploads(pairs, ['a', 'd']), undefined);
  assert.equal(pairOfUploads(pairs.slice(0, 1), ['a', 'b']), undefined);
});

test('a held file deleted takes along its pairs still to act on, not a running or merged one', () => {
  for (const status of ['ELIGIBLE', 'REFUSED', 'ERROR', 'CANCELLED']) assert.equal(pairToForget(status), true, status);
  for (const status of ['ANALYZING', 'MERGING', 'MERGED']) assert.equal(pairToForget(status), false, status);
});

test('Dyadrr versions: --credits-start from 0.35.0 (#164)', () => {
  assert.equal(CREDITS_START_SINCE, '0.35.0');
  assert.ok(versionAtLeast('0.35.0', CREDITS_START_SINCE));
  assert.ok(versionAtLeast('0.36.2', CREDITS_START_SINCE));
  assert.ok(versionAtLeast('1.0.0', CREDITS_START_SINCE));
  assert.ok(versionAtLeast('v0.35.1-dev', CREDITS_START_SINCE));
  assert.ok(!versionAtLeast('0.34.9', CREDITS_START_SINCE));
  assert.ok(!versionAtLeast('0.9.0', CREDITS_START_SINCE));
  // One that cannot be read: Dyadrr says whether it takes the option
  assert.ok(versionAtLeast('unknown', CREDITS_START_SINCE));
});

test('Dyadrr versions: --common-start and --common-end from 0.36.0 (#168)', () => {
  assert.equal(COMMON_BOUNDS_SINCE, '0.36.0');
  assert.ok(versionAtLeast('0.36.0', COMMON_BOUNDS_SINCE));
  assert.ok(!versionAtLeast('0.35.4', COMMON_BOUNDS_SINCE));
});

test('Dyadrr versions: --expect-scope inputs from 0.38.0, never for a pair not analyzed (TehMaat/dyadrr#89)', () => {
  assert.equal(EXPECT_SCOPE_SINCE, '0.38.0');
  assert.ok(expectsInputsOnly({ dyadrrVersion: '0.38.0' }));
  assert.ok(expectsInputsOnly({ dyadrrVersion: '1.0.0' }));
  assert.ok(!expectsInputsOnly({ dyadrrVersion: '0.37.4' }));
  assert.ok(!expectsInputsOnly({ dyadrrVersion: null }));
});

test('the points marked by hand go to Dyadrr only when there are some (#164, #168)', () => {
  assert.deepEqual(markOptions({ creditsStartMs: null, commonStartMs: null, commonEndMs: null }), {});
  assert.deepEqual(markOptions({ creditsStartMs: 7_110_000, commonStartMs: 0, commonEndMs: null }), { creditsStartMs: 7_110_000, commonStartMs: 0 });
  assert.deepEqual(markOptions({ creditsStartMs: null, commonStartMs: null, commonEndMs: 6_900_000 }), { commonEndMs: 6_900_000 });
});
