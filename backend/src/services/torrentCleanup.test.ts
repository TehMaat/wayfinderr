import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { MergePair, Upload } from '@prisma/client';
import { db } from './database.js';
import { QbitTorrent } from './qbittorrent.js';
import { scoreAgainst, topLevelName, torrentCleanup } from './torrentCleanup.js';
import { parseName } from './nameMatch.js';

const torrent = (name: string, save_path: string, content_path: string) =>
  ({ hash: 'a'.repeat(40), name, save_path, content_path }) as QbitTorrent;

test('top-level entry of a torrent: its folder, or its file', () => {
  assert.equal(topLevelName(torrent('Dune.2021', '/downloads', '/downloads/Dune.2021')), 'Dune.2021');
  assert.equal(topLevelName(torrent('Dune.2021.iso', '/downloads/', '/downloads/Dune.2021.iso')), 'Dune.2021.iso');
  // Renamed in qBittorrent: the folder on disk wins over the torrent name
  assert.equal(topLevelName(torrent('Dune', 'D:\\Downloads', 'D:\\Downloads\\Dune.2021.BDMV\\BDMV')), 'Dune.2021.BDMV');
});

test('a year far from the torrent year is another film', () => {
  const names = [parseName('Dune (1984).mkv')];
  assert.equal(scoreAgainst(names, { titles: ['dune'], year: 2021 }).score, 0);
  assert.equal(scoreAgainst(names, { titles: ['dune'], year: 1984 }).score, 100);
});

test('a match is dated only when both names have a year', () => {
  assert.equal(scoreAgainst([parseName('Dune (1984).mkv')], { titles: ['dune'], year: 1984 }).dated, true);
  // No year on the MKV: it could be the 1984 or the 2021 film
  assert.equal(scoreAgainst([parseName('DUNE_t00.mkv')], { titles: ['dune'], year: 2021 }).dated, false);
  assert.equal(scoreAgainst([parseName('Dune (2021).mkv')], { titles: ['dune'] }).dated, false);
  // The folder's year confirms the film even when the file name has none
  const names = [parseName('DUNE_t00.mkv'), parseName('Dune (2021)')];
  assert.deepEqual(scoreAgainst(names, { titles: ['dune'], year: 2021 }), { score: 100, matched: 'dune', dated: true });
});

test('the best of the MKV names and torrent titles counts', () => {
  const names = [parseName('IL_PADRINO_t00.mkv')];
  const match = scoreAgainst(names, { titles: ['the godfather', 'il padrino', 'der pate'], year: 1972 });
  assert.deepEqual(match, { score: 100, matched: 'il padrino', dated: false });
});

// Uploads and merge pairs in memory; findTorrent records the uploads it is asked for
// discs: the disc's file each one joined with a WEB-DL was made from (issue #272)
const cleanupWith = (uploads: Partial<Upload>[], pairs: Partial<MergePair>[], discs: Record<string, string> = {}) => {
  mock.restoreAll();
  mock.method(db, 'isDvOutput', async (id: string) => id in discs);
  mock.method(db, 'getDvBaseOf', async (id: string) => (uploads.find((u) => u.id === discs[id]) as Upload) ?? null);
  mock.method(db, 'getUploadById', async (id: string) => (uploads.find((u) => u.id === id) as Upload) ?? null);
  mock.method(db, 'getMergePairsByStatus', async (statuses: string[]) =>
    pairs.filter((p) => statuses.includes(p.status!)) as MergePair[]
  );
  const looked: string[] = [];
  mock.method(torrentCleanup as unknown as { findTorrent: (u: Upload) => Promise<void> }, 'findTorrent', async (u: Upload) => {
    looked.push(u.id);
  });
  return looked;
};

test('a merged file done (uploaded or released locally): the torrents of its merged inputs, not its own', async () => {
  const looked = cleanupWith(
    [
      { id: 'out', status: 'COMPLETED' },
      { id: 'a', status: 'MERGED' },
      // Already on a server before the merge: its torrent went after its own upload
      { id: 'b', status: 'COMPLETED' },
    ],
    [{ id: 'p', status: 'MERGED', outputUploadId: 'out', uploadAId: 'a', uploadBId: 'b' }]
  );
  await torrentCleanup.handleUploadCompleted('out');
  assert.deepEqual(looked, ['a']);
  mock.restoreAll();
});

test("a disc's file joined with a WEB-DL (issue #272): the disc's torrent, or those of the two it was merged from", async () => {
  const done = { id: 'out', status: 'COMPLETED' };
  let looked = cleanupWith([done, { id: 'disc', status: 'MERGED' }], [], { out: 'disc' });
  await torrentCleanup.handleUploadCompleted('out');
  assert.deepEqual(looked, ['disc']);

  const pair = { id: 'p', status: 'MERGED', outputUploadId: 'disc', uploadAId: 'a', uploadBId: 'b' };
  looked = cleanupWith([done, { id: 'disc', status: 'MERGED' }, { id: 'a', status: 'MERGED' }, { id: 'b', status: 'MERGED' }], [pair], { out: 'disc' });
  await torrentCleanup.handleUploadCompleted('out');
  assert.deepEqual(looked, ['a', 'b']);

  // Already on a server by itself: its torrent went after its own upload
  looked = cleanupWith([done, { id: 'disc', status: 'COMPLETED' }], [], { out: 'disc' });
  await torrentCleanup.handleUploadCompleted('out');
  assert.deepEqual(looked, []);
  mock.restoreAll();
});

test('an upload done that is no merged file: its own torrent', async () => {
  const looked = cleanupWith([{ id: 'u', status: 'COMPLETED' }], []);
  await torrentCleanup.handleUploadCompleted('u');
  assert.deepEqual(looked, ['u']);
  mock.restoreAll();
});

test('an upload not done, or a file still being merged: nothing yet', async () => {
  const looked = cleanupWith(
    [
      { id: 'q', status: 'QUEUED' },
      { id: 'out', status: 'COMPLETED' },
      { id: 'a', status: 'MERGED' },
    ],
    [{ id: 'p', status: 'MERGING', outputUploadId: 'out', uploadAId: 'a', uploadBId: 'b' }]
  );
  await torrentCleanup.handleUploadCompleted('q');
  await torrentCleanup.handleUploadCompleted('out');
  assert.deepEqual(looked, []);
  mock.restoreAll();
});
