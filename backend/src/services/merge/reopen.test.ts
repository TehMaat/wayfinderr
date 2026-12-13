import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { MergePair, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import { db } from '../database.js';
import { dyadrr } from './index.js';
import { MERGED_FILE_MESSAGE, mergePairs } from './pairs.js';

// The merged file uploaded by hand (#172), and a merged pair analyzed again (#173)

const watch = config.WATCH_DIR;
const merge = { ...config.MERGE };
const language = config.RIP.LANGUAGE;

/** A merged pair in memory, its watch folder a temporary one, merging on */
const setUp = (over: { pair?: Partial<MergePair>; uploads?: (fileA: string, fileB: string) => Partial<Upload>[]; settings?: Record<string, string> } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wayfinderr-reopen-'));
  (config as { WATCH_DIR: string }).WATCH_DIR = dir;
  (config.MERGE as { ENABLED: boolean }).ENABLED = true;
  (config.RIP as { LANGUAGE: string }).LANGUAGE = 'it';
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
  mock.method(db, 'updateMergePair', async (_id: string, data: Partial<MergePair>) => (pair = { ...pair, ...data }));
  mock.method(db, 'getUploadById', async (id: string) => uploads.find((u) => u.id === id) ?? null);
  mock.method(db, 'updateUpload', async (id: string, data: Partial<Upload>) => {
    updates.push({ id, data });
    const upload = uploads.find((u) => u.id === id);
    if (upload) Object.assign(upload, data);
    return upload;
  });
  mock.method(db, 'getSettings', async () => over.settings ?? {});
  mock.method(dyadrr, 'submit', async () => 'job-1');
  mock.method(dyadrr, 'toJobPath', (file: string) => file);
  const done = () => {
    mock.restoreAll();
    mergePairs.off('upload-held', onHeld);
    (config as { WATCH_DIR: string }).WATCH_DIR = watch;
    Object.assign(config.MERGE, merge);
    (config.RIP as { LANGUAGE: string }).LANGUAGE = language;
    rmSync(dir, { recursive: true, force: true });
  };
  return { fileA, fileB, outputPath, pair: () => pair, uploads, updates, held, done };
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
    await assert.rejects(mergePairs.analyze('p'), /cannot be analyzed again: already gone from the watch folder/);
    assert.equal(u.pair().status, 'MERGED');
  } finally {
    u.done();
  }
});
