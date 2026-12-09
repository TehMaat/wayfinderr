import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { MergePair, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import { db } from '../database.js';
import { inputFileState, mergePairs } from './pairs.js';

// The files of a merged pair, deleted after the merge by hand (issue #144)

const watch = config.WATCH_DIR;
const seeding = '/srv/example/seeding';
const film = path.join(watch, 'Le Vele di Corallo (1994) ITA.mkv');
const state = (over: Partial<Parameters<typeof inputFileState>[0]>) =>
  inputFileState({ file: film, deletedAt: null, upload: { filepath: film }, outputPath: null, exists: true, seedingDir: seeding, ...over });

test('a file of a merged pair: deletable only in the watch folder, still its upload own file', () => {
  assert.equal(state({}), 'present');
  assert.equal(state({ exists: false }), 'missing');
  assert.equal(state({ deletedAt: new Date() }), 'deleted');
  // Released locally: read where it seeds, never deleted
  const seeds = path.join(seeding, 'Le Vele di Corallo (1994)', 'Le Vele di Corallo (1994).mkv');
  assert.equal(state({ file: seeds, upload: { filepath: seeds } }), 'seeding');
  // The downloads belong to the torrent client
  const download = '/downloads/Le.Vele.di.Corallo.1994/film.mkv';
  assert.equal(state({ file: download, upload: { filepath: download } }), 'downloads');
  assert.equal(state({ upload: null }), 'removed');
  // Its upload is another file now, or the path is the merged file's
  assert.equal(state({ upload: { filepath: path.join(watch, 'other.mkv') } }), 'moved');
  assert.equal(state({ outputPath: film }), 'moved');
});

// A merged pair in memory, its watch folder a temporary one
const setUp = (over: { pair?: Partial<MergePair>; uploads?: (fileA: string, fileB: string) => Partial<Upload>[] } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wayfinderr-merge-'));
  (config as { WATCH_DIR: string }).WATCH_DIR = dir;
  const fileA = path.join(dir, 'Le Vele di Corallo (1994) 2160p.mkv');
  const fileB = path.join(dir, 'Le Vele di Corallo (1994) ITA.mkv');
  writeFileSync(fileA, 'a');
  writeFileSync(fileB, 'b');
  let pair = {
    id: 'p',
    status: 'MERGED',
    uploadAId: 'a',
    uploadBId: 'b',
    fileA,
    fileB,
    outputPath: path.join(dir, 'Le Vele di Corallo (1994).mkv'),
    fileADeletedAt: null,
    fileBDeletedAt: null,
    ...over.pair,
  } as MergePair;
  const uploads = (over.uploads?.(fileA, fileB) ?? [
    { id: 'a', status: 'MERGED', filepath: fileA },
    // Already on a server before the merge: only its copy here goes
    { id: 'b', status: 'COMPLETED', filepath: fileB },
  ]) as Upload[];
  const updatedUploads: string[] = [];
  mock.method(db, 'getMergePairById', async () => pair);
  mock.method(db, 'updateMergePair', async (_id: string, data: Partial<MergePair>) => (pair = { ...pair, ...data }));
  mock.method(db, 'getUploadById', async (id: string) => uploads.find((u) => u.id === id) ?? null);
  mock.method(db, 'updateUpload', async (id: string) => updatedUploads.push(id));
  const done = () => {
    mock.restoreAll();
    (config as { WATCH_DIR: string }).WATCH_DIR = watch;
    rmSync(dir, { recursive: true, force: true });
  };
  return { fileA, fileB, pair: () => pair, updatedUploads, done };
};

test('delete one of the two files: only that one goes, and the pair records it', async () => {
  const t = setUp();
  try {
    const result = await mergePairs.deleteInputs('p', ['a']);
    assert.equal(existsSync(t.fileA), false);
    assert.equal(existsSync(t.fileB), true);
    assert.ok(result.fileADeletedAt);
    assert.equal(result.fileBDeletedAt, null);
    // The MERGED upload says its file is gone
    assert.deepEqual(t.updatedUploads, ['a']);
  } finally {
    t.done();
  }
});

test('delete both: an input already on a server loses its copy here, its upload is untouched', async () => {
  const t = setUp();
  try {
    await mergePairs.deleteInputs('p', ['a', 'b']);
    assert.equal(existsSync(t.fileA), false);
    assert.equal(existsSync(t.fileB), false);
    assert.ok(t.pair().fileADeletedAt && t.pair().fileBDeletedAt);
    assert.deepEqual(t.updatedUploads, ['a']);
  } finally {
    t.done();
  }
});

test('a file already gone is recorded as deleted, not an error', async () => {
  const t = setUp();
  try {
    rmSync(t.fileB);
    await mergePairs.deleteInputs('p', ['b']);
    assert.ok(t.pair().fileBDeletedAt);
  } finally {
    t.done();
  }
});

test('one that cannot be deleted: none is', async () => {
  // The first one's upload removed from the history
  const t = setUp({ uploads: (_a, fileB) => [{ id: 'b', status: 'MERGED', filepath: fileB }] });
  try {
    await assert.rejects(mergePairs.deleteInputs('p', ['a', 'b']), /cannot be deleted: its upload was removed/);
    assert.equal(existsSync(t.fileB), true);
    // Not one of its two files, nothing chosen, or a pair not merged
    await assert.rejects(mergePairs.deleteInputs('p', ['x']), /Choose which/);
    await assert.rejects(mergePairs.deleteInputs('p', []), /Choose which/);
  } finally {
    t.done();
  }
  const u = setUp({ pair: { status: 'ELIGIBLE' } });
  try {
    await assert.rejects(mergePairs.deleteInputs('p', ['a']), /Only the files of a merged pair/);
    assert.equal(existsSync(u.fileA), true);
  } finally {
    u.done();
  }
});
