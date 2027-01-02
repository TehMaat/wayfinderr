import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { MergePair, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import { db } from '../database.js';
import { dyadrr } from './index.js';
import { fingerprint } from './marks.js';
import { MERGED_FILE_MESSAGE, mergePairs } from './pairs.js';
import { ripper } from '../ripper/index.js';

// The merged file uploaded by hand (#172), a merged pair analyzed again (#173), and the marks
// saved without an analysis (#175)

const watch = config.WATCH_DIR;
const merge = { ...config.MERGE };
const language = config.RIP.LANGUAGE;
const jobsDir = dyadrr.jobsDir;

/** A merged pair in memory, its watch folder a temporary one, merging on */
const setUp = (over: { pair?: Partial<MergePair>; uploads?: (fileA: string, fileB: string) => Partial<Upload>[]; settings?: Record<string, string> } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wayfinderr-reopen-'));
  (config as { WATCH_DIR: string }).WATCH_DIR = dir;
  (config.MERGE as { ENABLED: boolean }).ENABLED = true;
  (config.RIP as { LANGUAGE: string }).LANGUAGE = 'it';
  // The analysis a merge expects is written next to the jobs: here, not in the folder of the app
  (dyadrr as { jobsDir: string }).jobsDir = path.join(dir, '.wayfinderr', 'dyadrr', 'jobs');
  const fileA = path.join(dir, 'Il Faro sul Delta (1987) 2160p.mkv');
  const fileB = path.join(dir, 'Il Faro sul Delta (1987) ITA.mkv');
  const outputPath = path.join(dir, 'Il Faro sul Delta (1987).mkv');
  writeFileSync(fileA, 'a');
  writeFileSync(fileB, 'b');
  let pair = {
    id: 'p',
    status: 'MERGED',
    uploadAId: 'a',
    uploadBId: 'b',
    fileA,
    fileB,
    outputPath,
    outputUploadId: 'm',
    mergedAt: new Date(),
    fileADeletedAt: null,
    fileBDeletedAt: null,
    originalLanguage: 'en',
    creditsStartMs: null,
    commonStartMs: null,
    commonEndMs: null,
    dyadrrVersion: '0.37.0',
    report: '{}',
    mergeReport: '{}',
    ...over.pair,
  } as MergePair;
  const uploads = (over.uploads?.(fileA, fileB) ?? [
    { id: 'a', status: 'MERGED', filepath: fileA, filename: path.basename(fileA) },
    // Already on a server before the merge: it stays as it is
    { id: 'b', status: 'COMPLETED', filepath: fileB, filename: path.basename(fileB) },
    { id: 'm', status: 'PENDING', filepath: outputPath, filename: path.basename(outputPath) },
  ]) as Upload[];
  const updates: { id: string; data: Partial<Upload> }[] = [];
  const held: string[] = [];
  const onHeld = ({ uploadId }: { uploadId: string }) => held.push(uploadId);
  mergePairs.on('upload-held', onHeld);
  mock.method(db, 'getMergePairById', async () => pair);
  mock.method(db, 'getMergePairs', async () => [pair]);
  mock.method(db, 'getMergePairsOfUpload', async () => [pair]);
  mock.method(db, 'uploadInDvJoin', async () => false);
  mock.method(db, 'updateMergePair', async (_id: string, data: Partial<MergePair>) => (pair = { ...pair, ...data }));
  mock.method(db, 'getUploadById', async (id: string) => uploads.find((u) => u.id === id) ?? null);
  mock.method(db, 'updateUpload', async (id: string, data: Partial<Upload>) => {
    updates.push({ id, data });
    const upload = uploads.find((u) => u.id === id);
    if (upload) Object.assign(upload, data);
    return upload;
  });
  mock.method(db, 'getSettings', async () => over.settings ?? {});
  const jobs: Record<string, unknown>[] = [];
  mock.method(dyadrr, 'submit', async (job: Record<string, unknown>) => {
    jobs.push(job);
    return 'job-1';
  });
  mock.method(db, 'isUploadFileNameUsed', async () => false);
  mock.method(db, 'getUploadByPath', async () => null);
  mock.method(ripper, 'writing', async () => false);
  mock.method(dyadrr, 'toJobPath', (file: string) => file);
  const done = () => {
    mock.restoreAll();
    mergePairs.off('upload-held', onHeld);
    (config as { WATCH_DIR: string }).WATCH_DIR = watch;
    Object.assign(config.MERGE, merge);
    (config.RIP as { LANGUAGE: string }).LANGUAGE = language;
    (dyadrr as { jobsDir: string }).jobsDir = jobsDir;
    rmSync(dir, { recursive: true, force: true });
  };
  return { fileA, fileB, outputPath, pair: () => pair, uploads, updates, held, jobs, done };
};

test('the merged file: held until uploaded by hand by default, uploaded at once with "auto" (#172)', async () => {
  const t = setUp();
  try {
    assert.equal(await mergePairs.getMergedUpload(), 'manual');
    assert.equal(await mergePairs.holdMergedFile('m'), true);
    assert.deepEqual(t.updates, [{ id: 'm', data: { status: 'HELD', holdKind: 'MANUAL', holdMessage: MERGED_FILE_MESSAGE, holdTwin: null } }]);
    assert.deepEqual(t.held, ['m']);
    // Already held: nothing more
    assert.equal(await mergePairs.holdMergedFile('m'), true);
    assert.equal(t.updates.length, 1);
    // Recognized as the pair's merged file, by its path
    assert.equal((await mergePairs.isMergeOutput(t.outputPath))?.id, 'p');
    assert.equal(await mergePairs.isMergeOutput(t.fileA), null);
  } finally {
    t.done();
  }
  const auto = setUp({ settings: { 'merge.mergedUpload': 'auto' } });
  try {
    assert.equal(await mergePairs.getMergedUpload(), 'auto');
    assert.equal(await mergePairs.holdMergedFile('m'), false);
    assert.deepEqual(auto.updates, []);
    await assert.rejects(mergePairs.setMergedUpload('later'), /manual or auto/);
  } finally {
    auto.done();
  }
});

test('a merged pair analyzed again: its MERGED files held again, the merged file and its report kept (#173)', async () => {
  const t = setUp();
  try {
    const result = await mergePairs.analyze('p', undefined, { commonEndMs: 7_190_000 });
    assert.equal(result.status, 'ANALYZING');
    assert.equal(t.pair().commonEndMs, 7_190_000);
    // The file already on a server stays COMPLETED; the other is held by hand again
    assert.deepEqual(t.updates.map((u) => u.id), ['a']);
    assert.equal(t.uploads[0]!.status, 'HELD');
    assert.equal(t.uploads[0]!.holdKind, 'MANUAL');
    assert.match(t.uploads[0]!.holdMessage!, /analyzed again after the merge into Il Faro sul Delta \(1987\)\.mkv/);
    assert.deepEqual(t.held, ['a']);
    // Until a new merge: the merged file is still the pair's, with its report
    assert.equal(t.pair().outputPath, t.outputPath);
    assert.equal(t.pair().outputUploadId, 'm');
    assert.equal(t.pair().mergeReport, '{}');
    assert.equal((await mergePairs.isMergeOutput(t.outputPath))?.id, 'p');
  } finally {
    t.done();
  }
});

test('a merged pair whose file is gone is not analyzed again (#173)', async () => {
  const t = setUp({ pair: { fileADeletedAt: new Date() } });
  try {
    await assert.rejects(mergePairs.analyze('p'), /cannot be analyzed again: already deleted/);
    assert.equal(t.pair().status, 'MERGED');
    assert.deepEqual(t.updates, []);
  } finally {
    t.done();
  }
  const u = setUp();
  try {
    rmSync(u.fileB);
    await assert.rejects(mergePairs.analyze('p'), /cannot be analyzed again: already gone/);
    assert.equal(u.pair().status, 'MERGED');
  } finally {
    u.done();
  }
});

/** The report of an eligible analysis of the two files, with the marks it was run with */
const eligibleReport = async (fileA: string, fileB: string, args: Record<string, number | null> = {}) =>
  JSON.stringify({
    decision: 'eligible',
    arguments: { creditsStartMs: null, commonStartMs: null, commonEndMs: null, ...args },
    inputs: [{ fingerprint: await fingerprint(fileA) }, { fingerprint: await fingerprint(fileB) }],
    roles: { reference: 0, donor: 1 },
    choices: [],
  });

const heldUploads = (fileA: string, fileB: string) => [
  { id: 'a', status: 'HELD', filepath: fileA, filename: path.basename(fileA) },
  { id: 'b', status: 'HELD', filepath: fileB, filename: path.basename(fileB) },
] as Partial<Upload>[];

test('the marks on an eligible pair: saved, no analysis; the pair says they are not analyzed yet (#175)', async () => {
  const t = setUp({ pair: { status: 'ELIGIBLE', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null }, uploads: heldUploads });
  try {
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    const saved = await mergePairs.setMarks('p', { commonEndMs: 7_157_000 });
    assert.equal(saved.status, 'ELIGIBLE');
    assert.equal(t.pair().commonEndMs, 7_157_000);
    assert.equal(t.jobs.length, 0);
    assert.equal(saved.marksPending, true);
    assert.deepEqual(saved.analyzedMarks, { creditsStartMs: null, commonStartMs: null, commonEndMs: null });
    // Another one, and one taken back: still no analysis
    await mergePairs.setMarks('p', { creditsStartMs: 7_157_000 });
    const back = await mergePairs.setMarks('p', { commonEndMs: null });
    assert.deepEqual([t.pair().creditsStartMs, t.pair().commonEndMs], [7_157_000, null]);
    assert.equal(back.marksPending, true);
    assert.equal(t.jobs.length, 0);
    // The marks the analysis used: nothing pending
    const none = await mergePairs.setMarks('p', { creditsStartMs: null });
    assert.equal(none.marksPending, false);
    await assert.rejects(mergePairs.setMarks('p', { commonStartMs: 9_000, commonEndMs: 8_000 }), /start before it ends/);
  } finally {
    t.done();
  }
});

test('the marks on a merged pair: opened again, eligible, no analysis (#175, #173)', async () => {
  const t = setUp();
  try {
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    const saved = await mergePairs.setMarks('p', { commonEndMs: 7_157_000 });
    assert.equal(saved.status, 'ELIGIBLE');
    assert.equal(t.jobs.length, 0);
    assert.equal(t.uploads[0]!.status, 'HELD');
    assert.deepEqual(t.held, ['a']);
    assert.equal(t.pair().outputPath, t.outputPath);
  } finally {
    t.done();
  }
});

/** The report of a refused analysis of the two files, with the marks it was run with */
const refusedReport = async (fileA: string, fileB: string) =>
  JSON.stringify({ ...JSON.parse(await eligibleReport(fileA, fileB)), decision: 'refused' });

for (const status of ['REFUSED', 'ERROR', 'CANCELLED'] as const) {
  test(`the marks on a pair ${status}: saved, no analysis, analyzed only by hand (#194)`, async () => {
    const t = setUp({ pair: { status, outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null }, uploads: heldUploads });
    try {
      (t.pair() as { report: string }).report = await refusedReport(t.fileA, t.fileB);
      const events: { status: string; ended?: boolean }[] = [];
      const onUpdated = (event: { status: string; ended?: boolean }) => events.push(event);
      mergePairs.on('pair-updated', onUpdated);
      const saved = await mergePairs.setMarks('p', { creditsStartMs: 5_210_000 }).finally(() => mergePairs.off('pair-updated', onUpdated));
      // The pair changed, no analysis ended: the browser says nothing about its outcome (#200)
      assert.deepEqual(events.map((e) => [e.status, e.ended === true]), [[status, false]]);
      assert.equal(saved.status, status);
      assert.equal(t.pair().creditsStartMs, 5_210_000);
      assert.equal(t.jobs.length, 0);
      assert.equal(saved.marksPending, true);
      // Not merged: only an eligible pair is
      await assert.rejects(mergePairs.merge('p', {}), /only an eligible pair is merged/);
      // «Analyze with these points»: one analysis, with the marks saved
      const analyzing = await mergePairs.analyze('p');
      assert.equal(analyzing.status, 'ANALYZING');
      assert.equal(t.jobs.length, 1);
      assert.equal(t.jobs[0]!.command, 'analyze');
      assert.equal(t.jobs[0]!.creditsStartMs, 5_210_000);
    } finally {
      t.done();
    }
  });
}

test('an analysis that ends says so: the browser tells how (#200)', async () => {
  const t = setUp({ pair: { status: 'ANALYZING', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null }, uploads: heldUploads });
  try {
    const events: { status: string; ended?: boolean }[] = [];
    const onUpdated = (event: { status: string; ended?: boolean }) => events.push(event);
    mergePairs.on('pair-updated', onUpdated);
    try {
      const finish = (mergePairs as unknown as { finish: (...args: unknown[]) => Promise<void> }).finish.bind(mergePairs);
      await finish(t.pair(), null, 'refused', 'CHECKPOINT_CONTRADICTION', 'Made-up refusal');
    } finally {
      mergePairs.off('pair-updated', onUpdated);
    }
    assert.deepEqual(events.map((e) => [e.status, e.ended === true]), [['REFUSED', true]]);
  } finally {
    t.done();
  }
});

test('the marks on a pair without its report: refused, nothing saved (#194)', async () => {
  const t = setUp({ pair: { status: 'ERROR', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null, report: null }, uploads: heldUploads });
  try {
    await assert.rejects(mergePairs.setMarks('p', { commonEndMs: 7_157_000 }), /report is missing/);
    assert.equal(t.pair().commonEndMs, null);
    assert.equal(t.jobs.length, 0);
  } finally {
    t.done();
  }
});

test('a merge with marks not analyzed, Dyadrr older than 0.38.0: without --expect, with the marks, once the files are checked (#175)', async () => {
  const t = setUp({ pair: { status: 'ELIGIBLE', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null, commonEndMs: 7_157_000 }, uploads: heldUploads });
  try {
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    const merging = await mergePairs.merge('p', { outputName: 'Il Faro sul Delta (1987)' });
    assert.equal(merging.status, 'MERGING');
    assert.equal(t.jobs.length, 1);
    assert.equal(t.jobs[0]!.command, 'merge');
    assert.equal(t.jobs[0]!.expect, undefined);
    assert.equal(t.jobs[0]!.commonEndMs, 7_157_000);
  } finally {
    t.done();
  }
  // A file changed since the analysis: no merge
  const u = setUp({ pair: { status: 'ELIGIBLE', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null, commonEndMs: 7_157_000 }, uploads: heldUploads });
  try {
    (u.pair() as { report: string }).report = await eligibleReport(u.fileA, u.fileB);
    writeFileSync(u.fileB, 'un altro file');
    await assert.rejects(mergePairs.merge('p', { outputName: 'Il Faro sul Delta (1987)' }), /ITA\.mkv: not the file analyzed, analyze again/);
    assert.equal(u.jobs.length, 0);
    assert.equal(u.pair().status, 'ELIGIBLE');
  } finally {
    u.done();
  }
});

test('a merge with marks not analyzed, Dyadrr 0.38.0 or later: --expect with --expect-scope inputs, Dyadrr checks the files (TehMaat/dyadrr#89)', async () => {
  const t = setUp({ pair: { status: 'ELIGIBLE', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null, commonEndMs: 7_157_000, dyadrrVersion: '0.38.0' }, uploads: heldUploads });
  try {
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    // The file is not read here: Dyadrr compares it with the confirmed analysis
    writeFileSync(t.fileB, 'un altro file');
    const merging = await mergePairs.merge('p', { outputName: 'Il Faro sul Delta (1987)' });
    assert.equal(merging.status, 'MERGING');
    assert.equal(t.jobs.length, 1);
    assert.ok(t.jobs[0]!.expect?.endsWith('p.json'));
    assert.equal(t.jobs[0]!.expectScope, 'inputs');
    assert.equal(t.jobs[0]!.commonEndMs, 7_157_000);
  } finally {
    t.done();
  }
  // Marks as analyzed: the whole confirmed analysis, as before
  const u = setUp({ pair: { status: 'ELIGIBLE', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null, dyadrrVersion: '0.38.0' }, uploads: heldUploads });
  try {
    (u.pair() as { report: string }).report = await eligibleReport(u.fileA, u.fileB);
    await mergePairs.merge('p', { outputName: 'Il Faro sul Delta (1987)' });
    assert.ok(u.jobs[0]!.expect?.endsWith('p.json'));
    assert.equal(u.jobs[0]!.expectScope, undefined);
  } finally {
    u.done();
  }
});

test('a merge with the tracks chosen by hand (#253): checked, passed to Dyadrr, the choices about them not asked', async () => {
  const over = { pair: { status: 'ELIGIBLE', outputPath: null, outputUploadId: null, mergedAt: null, mergeReport: null, dyadrrVersion: '0.41.0' }, uploads: heldUploads };
  const withTracks = async (fileA: string, fileB: string) => {
    const report = JSON.parse(await eligibleReport(fileA, fileB));
    report.inputs[0].tracks = [{ id: 0, type: 'video' }, { id: 1, type: 'audio', codec: 'TrueHD', language: 'eng' }];
    report.inputs[1].tracks = [
      { id: 0, type: 'video' },
      { id: 1, type: 'audio', codec: 'DTS-HD Master Audio', language: 'ita' },
      { id: 2, type: 'audio', codec: 'AC-3', language: 'ita' },
      { id: 3, type: 'audio', codec: 'AC-3', language: 'eng', name: 'Commentary' },
    ];
    report.plan = { audio: [{ id: 1, role: 'main', taken: null }, { id: 2, role: 'other', taken: null }], subtitles: [], referenceItalianSubtitles: [] };
    report.choices = [{ name: 'italian', needed: true, status: 'pending' }];
    return JSON.stringify(report);
  };
  const t = setUp(over);
  try {
    (t.pair() as { report: string }).report = await withTracks(t.fileA, t.fileB);
    const outputName = 'Il Faro sul Delta (1987)';
    assert.deepEqual((await mergePairs.mergePreview('p', 'Il Faro sul Delta (1987)')).tracks?.donor.tracks.map((x) => x.id), [1, 2, 3]);
    await assert.rejects(mergePairs.merge('p', { outputName }), /Choose before the merge: italian/);
    await assert.rejects(mergePairs.merge('p', { outputName, tracks: { donor: [3] } }), /at least one Italian audio track/);
    // Only the better video's tracks: the Italian ones are still to choose
    await assert.rejects(mergePairs.merge('p', { outputName, tracks: { reference: [] } }), /Choose before the merge: italian/);
    assert.equal(t.jobs.length, 0);
    await mergePairs.merge('p', { outputName, choices: { italian: 'all' }, tracks: { donor: [3, 1], reference: [] } });
    assert.deepEqual(t.jobs[0]!.donorTracks, [1, 3]);
    assert.deepEqual(t.jobs[0]!.referenceTracks, []);
    assert.equal(t.jobs[0]!.italian, undefined);
    assert.ok(t.jobs[0]!.expect);
  } finally {
    t.done();
  }
  // Analyzed by an older Dyadrr: nothing to choose from, and a choice is refused
  const u = setUp({ ...over, pair: { ...over.pair, dyadrrVersion: '0.40.1' } });
  try {
    (u.pair() as { report: string }).report = await withTracks(u.fileA, u.fileB);
    assert.equal((await mergePairs.mergePreview('p', 'Il Faro sul Delta (1987)')).tracks, null);
    await assert.rejects(mergePairs.merge('p', { outputName: 'Il Faro sul Delta (1987)', tracks: { donor: [1] } }), /Dyadrr 0\.41\.0 or later/);
  } finally {
    u.done();
  }
});

test('the merged film goes in its own folder, and takes the place of one left with the rips (#284)', async () => {
  const outputName = 'Il Faro sul Delta (1987)';
  const t = setUp({ pair: { status: 'ELIGIBLE' }, uploads: heldUploads });
  try {
    const merged = path.join(path.dirname(t.fileA), '..', `${path.basename(path.dirname(t.fileA))}-merge`);
    mkdirSync(merged);
    (config.MERGE as { OUTPUT_DIR: string }).OUTPUT_DIR = merged;
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    try {
      // Merged when there was no folder for it: with the rips
      writeFileSync(t.outputPath, 'prima');
      await assert.rejects(mergePairs.merge('p', { outputName }), /is already on this machine/);
      assert.equal(existsSync(t.outputPath), true);
      await mergePairs.merge('p', { outputName, replaceExisting: true });
      assert.equal(existsSync(t.outputPath), false);
      assert.equal(t.pair().outputPath, path.join(merged, `${outputName}.mkv`));
      assert.equal(t.jobs[0]!.output, t.pair().outputPath);
      // The two files stay where they are
      assert.deepEqual([t.pair().fileA, t.pair().fileB, existsSync(t.fileA), existsSync(t.fileB)], [t.fileA, t.fileB, true, true]);
    } finally {
      rmSync(merged, { recursive: true, force: true });
    }
  } finally {
    t.done();
  }
});

test('the merged film never has the name of one of its files, in either folder (#284)', async () => {
  const t = setUp({ pair: { status: 'ELIGIBLE' }, uploads: heldUploads });
  try {
    (config.MERGE as { OUTPUT_DIR: string }).OUTPUT_DIR = path.join(path.dirname(t.fileA), 'altrove');
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    await assert.rejects(mergePairs.merge('p', { outputName: path.basename(t.fileA) }), /must not have the name of one of the two files/);
    assert.equal(t.jobs.length, 0);
  } finally {
    t.done();
  }
});

test('a merge done again waits while Dyadrr reads its merged file for a Dolby Vision (#272)', async () => {
  const t = setUp({ pair: { status: 'ELIGIBLE' }, uploads: heldUploads });
  try {
    (t.pair() as { report: string }).report = await eligibleReport(t.fileA, t.fileB);
    mock.method(db, 'uploadInDvJoin', async (id: string) => id === 'm');
    await assert.rejects(mergePairs.merge('p', { replaceExisting: true }), /merged file is being joined for Dolby Vision 8\.1/);
    assert.equal(t.jobs.length, 0);
  } finally {
    t.done();
  }
});
