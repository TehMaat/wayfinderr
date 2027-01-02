import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { MergePair, Rip, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import { db } from '../database.js';
import { dyadrr } from './index.js';
import { mergePairs, RIPPED_AGAIN } from './pairs.js';
import { HeldRipAgain, RIPPED_AS_ANOTHER_FILM, ripper } from '../ripper/index.js';

// A film whose file is held for a merge, ripped again (#184): the held upload waits for the new
// file, its pairs stop without their analysis and marks, and are analyzed again once it is back

const watch = config.WATCH_DIR;
const rip_ = { ...config.RIP };
const merge = { ...config.MERGE };

/** Temporary watch and downloads folders, merging on, a done rip and its held file */
const setUp = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wayfinderr-rip-again-'));
  const watchDir = path.join(dir, 'watch');
  const downloads = path.join(dir, 'downloads');
  mkdirSync(watchDir);
  mkdirSync(path.join(downloads, 'Faro.Delta.1987.BluRay', 'BDMV'), { recursive: true });
  (config as { WATCH_DIR: string }).WATCH_DIR = watchDir;
  (config.RIP as { SOURCE_DIR: string }).SOURCE_DIR = downloads;
  (config.RIP as { LANGUAGE: string }).LANGUAGE = 'it';
  (config.MERGE as { ENABLED: boolean }).ENABLED = true;
  // The name it got when it was paired (#112)
  const heldFile = path.join(watchDir, 'Il Faro sul Delta (1987) ITA.mkv');
  writeFileSync(heldFile, 'old');
  const rip = {
    id: 'r',
    status: 'DONE',
    hidden: false,
    sourcePath: 'Faro.Delta.1987.BluRay',
    sourceType: 'BLURAY',
    downloadName: 'Faro.Delta.1987.BluRay',
    title: 'Il Faro sul Delta',
    originalTitle: 'The Delta Lighthouse',
    year: 1987,
    joinId: null,
    joinPart: null,
    contentType: null,
    unpackedTo: null,
    outputFile: heldFile,
  } as unknown as Rip;
  const upload = {
    id: 'u',
    status: 'HELD',
    filename: path.basename(heldFile),
    filepath: heldFile,
    holdKind: 'TWIN',
    holdMessage: 'Twin of the held file "Delta.Lighthouse.1987.2160p.mkv"',
    ripAgainId: null,
  } as unknown as Upload;
  const ripUpdates: Partial<Rip>[] = [];
  const uploadUpdates: Partial<Upload>[] = [];
  mock.method(db, 'getRipById', async () => rip);
  mock.method(db, 'getUploadByPath', async () => upload);
  mock.method(db, 'updateRip', async (_id: string, data: Partial<Rip>) => {
    ripUpdates.push(data);
    return Object.assign(rip, data);
  });
  mock.method(db, 'updateUpload', async (_id: string, data: Partial<Upload>) => {
    uploadUpdates.push(data);
    return Object.assign(upload, data);
  });
  const previous = (ripper as unknown as { heldRipAgain: HeldRipAgain | null }).heldRipAgain;
  const done = () => {
    mock.restoreAll();
    (ripper as unknown as { heldRipAgain: HeldRipAgain | null }).heldRipAgain = previous;
    (config as { WATCH_DIR: string }).WATCH_DIR = watch;
    Object.assign(config.RIP, rip_);
    Object.assign(config.MERGE, merge);
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, watchDir, heldFile, rip, upload, ripUpdates, uploadUpdates, done };
};

test('a held film ripped again: its pairs wait, the upload waits for the rip, the old file goes (#184)', async () => {
  const t = setUp();
  try {
    const started: string[] = [];
    ripper.setHeldRipAgain({ blocked: async () => null, start: async (upload) => void started.push(upload.id) });
    assert.equal(await ripper.ripAgainBlocked(t.upload), null);
    const queued = await ripper.ripAgain('r');
    assert.deepEqual(started, ['u']);
    assert.equal(t.upload.ripAgainId, 'r');
    // Still held, with its reason: only its file is gone until the rip is done
    assert.equal(t.upload.status, 'HELD');
    assert.equal(t.upload.holdKind, 'TWIN');
    assert.equal(existsSync(t.heldFile), false);
    assert.equal(queued.status, 'QUEUED');
  } finally {
    t.done();
  }
});

test('a held film is not ripped again while a pair of it is at work: nothing is deleted (#184)', async () => {
  const t = setUp();
  try {
    const started: string[] = [];
    const why = 'The held file is in a pair being analyzed: wait for the analysis to end, or stop it';
    ripper.setHeldRipAgain({ blocked: async () => why, start: async (upload) => void started.push(upload.id) });
    assert.equal(await ripper.ripAgainBlocked(t.upload), why);
    await assert.rejects(ripper.ripAgain('r'), { message: why });
    assert.deepEqual(started, []);
    assert.equal(existsSync(t.heldFile), true);
    assert.deepEqual(t.ripUpdates, []);
    assert.deepEqual(t.uploadUpdates, []);
    // A running upload is refused as before
    assert.match((await ripper.ripAgainBlocked({ ...t.upload, status: 'UPLOADING' })) ?? '', /still being uploaded/);
    assert.equal(await ripper.ripAgainBlocked({ ...t.upload, status: 'COMPLETED' }), null);
  } finally {
    t.done();
  }
});

test('the new rip of a held file keeps its name and goes back to its upload (#184)', async () => {
  const t = setUp();
  try {
    rmSync(t.heldFile);
    t.upload.ripAgainId = 'r';
    mock.method(db, 'getUploadWaitingRip', async (ripId: string) => (ripId === 'r' ? t.upload : null));
    const moved: [string, string][] = [];
    mock.method(db, 'moveFileReferences', async (from: string, to: string) => void moved.push([from, to]));
    mock.method(db, 'isUploadFileNameUsed', async () => true);
    const ripped = path.join(t.dir, 'title_t00.mkv');
    writeFileSync(ripped, 'new');
    const handOver = (ripper as unknown as { handOver: (rip: Rip, file: string) => Promise<string> }).handOver.bind(ripper);
    // "Il Faro sul Delta (1987) ITA.mkv", not "Il Faro sul Delta (1987).mkv": the name it had
    assert.equal(await handOver(t.rip, ripped), t.heldFile);
    assert.equal(readFileSync(t.heldFile, 'utf8'), 'new');
    assert.equal(t.rip.outputFile, t.heldFile);
    assert.deepEqual(moved, []);

    // Something else took that path meanwhile: a free name, and the upload follows it
    t.rip.outputFile = t.heldFile;
    mock.method(db, 'isUploadFileNameUsed', async () => false);
    const again = path.join(t.dir, 'title_t01.mkv');
    writeFileSync(again, 'newer');
    const target = await handOver(t.rip, again);
    assert.equal(target, path.join(t.watchDir, 'Il Faro sul Delta (1987).mkv'));
    assert.equal(t.upload.filepath, target);
    assert.equal(t.upload.filename, 'Il Faro sul Delta (1987).mkv');
    assert.deepEqual(moved, [[t.heldFile, target]]);
  } finally {
    t.done();
  }
});

/** A pair of the held file 'u' and another, in memory */
const pairSetUp = (status: string, over: Partial<MergePair> = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wayfinderr-rip-again-pair-'));
  (config as { WATCH_DIR: string }).WATCH_DIR = dir;
  (config.MERGE as { ENABLED: boolean }).ENABLED = true;
  (config.RIP as { LANGUAGE: string }).LANGUAGE = 'it';
  const fileA = path.join(dir, 'Il Faro sul Delta (1987) 2160p.mkv');
  const fileB = path.join(dir, 'Il Faro sul Delta (1987) ITA.mkv');
  writeFileSync(fileA, 'a');
  writeFileSync(fileB, 'b');
  let pair = {
    id: 'p',
    status,
    uploadAId: 'a',
    uploadBId: 'u',
    fileA,
    fileB,
    jobId: 'job-0',
    originalLanguage: 'en',
    report: '{"status":"eligible"}',
    dyadrrVersion: '0.38.0',
    creditsStartMs: 6_000_000,
    commonStartMs: 12_000,
    commonEndMs: 6_100_000,
    reasonCode: null,
    reasonMessage: null,
    ...over,
  } as unknown as MergePair;
  const uploads = [
    { id: 'a', status: 'HELD', filepath: fileA, filename: path.basename(fileA), ripAgainId: null },
    { id: 'u', status: 'HELD', filepath: fileB, filename: path.basename(fileB), ripAgainId: null },
  ] as unknown as Upload[];
  const merged = { ...pair, id: 'm', status: 'MERGED' } as MergePair;
  mock.method(db, 'getMergePairById', async (id: string) => (id === 'p' ? pair : merged));
  mock.method(db, 'getMergePairsOfUpload', async () => [pair, merged]);
  mock.method(db, 'uploadInDvJoin', async () => false);
  mock.method(db, 'updateMergePair', async (id: string, data: Partial<MergePair>) => {
    assert.equal(id, 'p', 'a merged pair stays as it is');
    return (pair = { ...pair, ...data });
  });
  mock.method(db, 'getUploadById', async (id: string) => uploads.find((u) => u.id === id) ?? null);
  mock.method(db, 'getSettings', async () => ({}));
  const jobs: Record<string, unknown>[] = [];
  mock.method(dyadrr, 'submit', async (job: Record<string, unknown>) => {
    jobs.push(job);
    return 'job-1';
  });
  mock.method(dyadrr, 'toJobPath', (file: string) => file);
  const done = () => {
    mock.restoreAll();
    (config as { WATCH_DIR: string }).WATCH_DIR = watch;
    Object.assign(config.MERGE, merge);
    Object.assign(config.RIP, rip_);
    rmSync(dir, { recursive: true, force: true });
  };
  return { pair: () => pair, uploads, jobs, done };
};

test('a pair at work blocks ripping its held file again (#184)', async () => {
  for (const [status, what] of [
    ['ANALYZING', /being analyzed/],
    ['MERGING', /being merged/],
  ] as const) {
    const t = pairSetUp(status);
    try {
      assert.match((await mergePairs.ripAgainBlocked('u')) ?? '', what);
      await assert.rejects(mergePairs.ripAgain(t.uploads[1]), what);
      assert.equal(t.pair().status, status);
    } finally {
      t.done();
    }
  }
});

test('ripped again, its pairs stop without the analysis and the marks, then are analyzed again (#184)', async () => {
  const t = pairSetUp('ELIGIBLE');
  try {
    assert.equal(await mergePairs.ripAgainBlocked('u'), null);
    await mergePairs.ripAgain(t.uploads[1]);
    const stopped = t.pair();
    assert.equal(stopped.status, 'CANCELLED');
    assert.equal(stopped.reasonCode, RIPPED_AGAIN);
    assert.match(stopped.reasonMessage ?? '', /is being ripped again/);
    assert.equal(stopped.report, null);
    assert.equal(stopped.creditsStartMs, null);
    assert.equal(stopped.commonStartMs, null);
    assert.equal(stopped.commonEndMs, null);
    // Kept: the pair itself and what was typed in
    assert.equal(stopped.originalLanguage, 'en');

    // Analyze again before the new file is here: refused, with why
    t.uploads[1].ripAgainId = 'r';
    await assert.rejects(mergePairs.analyze('p'), /is being ripped again: wait for its new file/);
    assert.deepEqual(t.jobs, []);

    // The new file is here: analyzed again, with the same two files
    t.uploads[1].ripAgainId = null;
    assert.equal(await mergePairs.fileRippedAgain('u'), 1);
    assert.equal(t.pair().status, 'ANALYZING');
    assert.equal(t.jobs.length, 1);
    assert.deepEqual(t.jobs[0].inputs, [t.uploads[0].filepath, t.uploads[1].filepath]);
    assert.equal(t.jobs[0].originalLanguage, 'en');
    // Not a pair waiting for it any more: nothing to do
    assert.equal(await mergePairs.fileRippedAgain('u'), 0);
  } finally {
    t.done();
  }
});

test('the new file is here but the other one is gone: the pair says why (#184)', async () => {
  const t = pairSetUp('CANCELLED', { reasonCode: RIPPED_AGAIN, report: null });
  try {
    rmSync(t.uploads[0].filepath);
    assert.equal(await mergePairs.fileRippedAgain('u'), 0);
    assert.equal(t.pair().status, 'CANCELLED');
    assert.match(t.pair().reasonMessage ?? '', /^Its file was ripped again, but the analysis did not start: .*no longer on the disk/);
  } finally {
    t.done();
  }
});

// Ripped again with a choice (#189): another title, film, version, or the disc read again

/** A title of the disc, with its audio languages */
const discTitle = (index: number, langs: string[]) => ({
  index,
  durationSec: 6000,
  sizeBytes: 30_000_000_000,
  chapters: 20,
  streams: langs.map((lang) => ({ type: 'audio', lang })),
});

/** TMDB answering with one film by id */
const fakeTmdb = (id: number, title: string, original: string, year: number) => {
  (config.RIP as { TMDB_API_KEY: string }).TMDB_API_KEY = 'test-key';
  mock.method(globalThis, 'fetch', async (input: string | URL) => {
    assert.match(String(input), new RegExp(`/movie/${id}\\?`));
    const body = { id, title, original_title: original, original_language: 'en', release_date: `${year}-03-01` };
    return new Response(JSON.stringify(body), { status: 200 });
  });
};

test('ripped again with another title and version: saved on the rip, queued (#189)', async () => {
  const t = setUp();
  try {
    Object.assign(t.rip, { tmdbId: 7, titleIndex: 0, titles: JSON.stringify([discTitle(0, ['ita', 'eng']), discTitle(3, ['ita', 'eng'])]) });
    const films: boolean[] = [];
    ripper.setHeldRipAgain({ blocked: async () => null, start: async (_upload, filmChanged) => void films.push(filmChanged) });
    mock.method(db, 'getUploadByPath', async () => null);
    const queued = await ripper.ripAgain('r', { titleIndex: 3, secondLanguage: 'eng', version: '2160p' });
    assert.equal(queued.status, 'QUEUED');
    assert.equal(t.rip.titleIndex, 3);
    assert.equal(t.rip.secondLanguage, 'eng');
    assert.equal(t.rip.version, '2160p');
    // Same film: its name and fields as they were
    assert.equal(t.rip.tmdbId, 7);
    assert.equal(t.rip.title, 'Il Faro sul Delta');
    assert.deepEqual(films, []);
    assert.equal(existsSync(t.heldFile), false);
  } finally {
    t.done();
  }
});

test('a choice that does not fit the disc is refused, and nothing is deleted (#189)', async () => {
  const t = setUp();
  try {
    Object.assign(t.rip, { tmdbId: 7, titleIndex: 0, titles: JSON.stringify([discTitle(0, ['ita'])]) });
    ripper.setHeldRipAgain({ blocked: async () => null, start: async () => undefined });
    await assert.rejects(ripper.ripAgain('r', { titleIndex: 9 }), { message: 'No such title on the disc' });
    await assert.rejects(ripper.ripAgain('r', { secondLanguage: 'eng' }), { message: 'No eng audio on the title' });
    await assert.rejects(ripper.ripAgain('r', { rescan: true, titleIndex: 0 }), {
      message: 'The title is chosen once the disc is read again',
    });
    // A film joined from several discs: ripped again as it is, without a choice
    Object.assign(t.rip, { joinId: 'j', joinPart: 1 });
    await assert.rejects(ripper.ripAgain('r', { titleIndex: 0 }), {
      message: 'A film joined from several discs is ripped again as it is, without a choice',
    });
    assert.equal(existsSync(t.heldFile), true);
    assert.deepEqual(t.ripUpdates, []);
    assert.deepEqual(t.uploadUpdates, []);
  } finally {
    t.done();
  }
});

test('read the disc again: its titles are forgotten and the rip stops for the title (#189)', async () => {
  const t = setUp();
  try {
    Object.assign(t.rip, { tmdbId: 7, titleIndex: 0, titles: JSON.stringify([discTitle(0, ['ita'])]), chooseAfterScan: false });
    mock.method(db, 'getUploadByPath', async () => null);
    await ripper.ripAgain('r', { rescan: true });
    assert.equal(t.rip.status, 'QUEUED');
    assert.equal(t.rip.titles, null);
    assert.equal(t.rip.titleIndex, null);
    assert.equal(t.rip.chooseAfterScan, true);
    assert.equal(t.rip.tmdbId, 7, 'its film is kept');

    // Once read, it waits in Rips for the title even if one would be picked by itself
    mock.method(db, 'getSettings', async () => ({}));
    mock.method(db, 'getRips', async () => [t.rip]);
    t.rip.originalLanguage = 'en';
    const decide = (ripper as unknown as { decide: (rip: Rip, titles: unknown[]) => Promise<void> }).decide.bind(ripper);
    await decide({ ...t.rip, status: 'SCANNING' } as Rip, [discTitle(0, ['ita', 'eng'])]);
    assert.equal(t.rip.status, 'NEEDS_ATTENTION');
    assert.match(t.rip.reason ?? '', /The disc was read again: choose the title to rip/);
  } finally {
    t.done();
  }
});

test('a held file ripped again as another film: renamed now, its pairs removed, held by hand (#189)', async () => {
  const t = setUp();
  try {
    Object.assign(t.rip, { tmdbId: 7, titleIndex: 0, titles: JSON.stringify([discTitle(0, ['ita', 'eng'])]) });
    fakeTmdb(8, 'La Torre sul Delta', 'The Delta Tower', 1991);
    const films: boolean[] = [];
    ripper.setHeldRipAgain({ blocked: async () => null, start: async (_upload, filmChanged) => void films.push(filmChanged) });
    mock.method(db, 'isUploadFileNameUsed', async () => false);
    const moved: [string, string][] = [];
    mock.method(db, 'moveFileReferences', async (from: string, to: string) => void moved.push([from, to]));
    const emitted: unknown[] = [];
    ripper.on('upload-ripped-again', (event) => emitted.push(event));

    await ripper.ripAgain('r', { tmdbId: 8 });
    assert.deepEqual(films, [true]);
    const target = path.join(t.watchDir, 'La Torre sul Delta (1991).mkv');
    assert.equal(t.upload.filepath, target);
    assert.equal(t.upload.filename, 'La Torre sul Delta (1991).mkv');
    assert.deepEqual(moved, [[t.heldFile, target]]);
    assert.equal(t.upload.status, 'HELD');
    assert.equal(t.upload.holdKind, 'MANUAL');
    assert.equal(t.upload.holdMessage, RIPPED_AS_ANOTHER_FILM);
    assert.equal(t.upload.ripAgainId, 'r');
    assert.deepEqual(emitted, [{ uploadId: 'u' }]);
    assert.equal(t.rip.tmdbId, 8);
    assert.equal(t.rip.title, 'La Torre sul Delta');
    assert.equal(t.rip.filmChosen, true);
    assert.equal(existsSync(t.heldFile), false);

    // The same film chosen again: not another film, the name stays
    films.length = 0;
    Object.assign(t.rip, { status: 'DONE', outputFile: target });
    writeFileSync(target, 'old');
    t.upload.ripAgainId = null;
    fakeTmdb(8, 'La Torre sul Delta', 'The Delta Tower', 1991);
    await ripper.ripAgain('r', { tmdbId: 8 });
    assert.deepEqual(films, [false]);
    assert.equal(t.upload.filepath, target);
    assert.equal(moved.length, 1);
  } finally {
    ripper.removeAllListeners('upload-ripped-again');
    (config.RIP as { TMDB_API_KEY: string }).TMDB_API_KEY = rip_.TMDB_API_KEY;
    t.done();
  }
});

test('ripped again as another film, its pairs are removed, a merged one stays (#189)', async () => {
  const t = pairSetUp('ELIGIBLE', { jobId: null });
  try {
    const removed: string[] = [];
    mock.method(db, 'deleteMergePair', async (id: string) => {
      assert.equal(id, 'p', 'a merged pair stays as it is');
      removed.push(id);
    });
    await mergePairs.ripAgain(t.uploads[1], true);
    assert.deepEqual(removed, ['p']);
    assert.equal(t.pair().status, 'ELIGIBLE', 'removed, not stopped');
    assert.equal(t.jobs.length, 0);
  } finally {
    t.done();
  }
});
