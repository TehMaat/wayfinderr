import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  canDownload,
  clipArgs,
  clipFileName,
  clipTime,
  clipWindow,
  DownloadError,
  parseClipQuery,
  resolveDownload,
} from './fileDownload.js';

const tree = async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'wf-download-'));
  const watch = path.join(base, 'watch');
  const seeding = path.join(watch, 'seeding');
  const other = path.join(base, 'other');
  for (const dir of [watch, seeding, other]) await mkdir(dir, { recursive: true });
  await writeFile(path.join(watch, 'Film di Prova (2001).mkv'), 'video');
  await writeFile(path.join(seeding, 'Released.mkv'), 'video');
  await writeFile(path.join(other, 'secret.mkv'), 'video');
  await symlink(path.join(other, 'secret.mkv'), path.join(watch, 'link.mkv'));
  return { base, watch, seeding, other };
};

test('serves a file of the watch folder, with its size', async () => {
  const { base, watch } = await tree();
  try {
    const file = await resolveDownload(path.join(watch, 'Film di Prova (2001).mkv'), [watch]);
    assert.equal(file.size, 5);
    assert.equal(path.basename(file.path), 'Film di Prova (2001).mkv');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('never a file outside the roots, through ".." or a link, nor in an excluded folder', async () => {
  const { base, watch, seeding, other } = await tree();
  try {
    for (const filepath of [
      path.join(other, 'secret.mkv'),
      path.join(watch, '..', 'other', 'secret.mkv'),
      path.join(watch, 'link.mkv'),
      path.join(seeding, 'Released.mkv'),
      path.join(watch, 'missing.mkv'),
      watch,
    ]) {
      await assert.rejects(resolveDownload(filepath, [watch], [seeding]), (e: unknown) => e instanceof DownloadError && e.status === 404, filepath);
      assert.equal(await canDownload(filepath, [watch], [seeding]), false, filepath);
    }
    // A root that does not exist is skipped
    assert.equal(await canDownload(path.join(watch, 'Film di Prova (2001).mkv'), ['/nonexistent', watch]), true);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('the clip asked for in the query', () => {
  assert.deepEqual(parseClipQuery({}), { from: 'start', minutes: 5 });
  assert.deepEqual(parseClipQuery({ from: 'end', minutes: '10' }), { from: 'end', minutes: 10 });
  assert.deepEqual(parseClipQuery({ from: '3600.7', minutes: '2' }), { from: 3600, minutes: 2 });
  assert.match(parseClipQuery({ minutes: '0' }) as string, /minutes/);
  assert.match(parseClipQuery({ minutes: '31' }) as string, /minutes/);
  assert.match(parseClipQuery({ minutes: 'x' }) as string, /minutes/);
  assert.match(parseClipQuery({ from: 'middle' }) as string, /from/);
  assert.match(parseClipQuery({ from: '-5' }) as string, /from/);
});

test('the first minutes, the last ones, or from a point', () => {
  const film = 2 * 3600 + 10 * 60; // 2:10:00
  assert.deepEqual(clipWindow({ from: 'start', minutes: 5 }, film), { start: 0, length: 300 });
  assert.deepEqual(clipWindow({ from: 'end', minutes: 5 }, film + 0.6), { start: film - 300, length: 300 });
  assert.deepEqual(clipWindow({ from: 3600, minutes: 5 }, film), { start: 3600, length: 300 });
  // Too close to the end: moved back to last as asked
  assert.deepEqual(clipWindow({ from: film - 60, minutes: 5 }, film), { start: film - 300, length: 300 });
  // Longer than the film: the whole film
  assert.deepEqual(clipWindow({ from: 'end', minutes: 30 }, 600), { start: 0, length: 600 });
  assert.throws(() => clipWindow({ from: film, minutes: 5 }, film), (e: unknown) => e instanceof DownloadError && e.status === 400);
  // No duration known: the end cannot be found
  assert.deepEqual(clipWindow({ from: 120, minutes: 5 }, null), { start: 120, length: 300 });
  assert.throws(() => clipWindow({ from: 'end', minutes: 5 }, null), (e: unknown) => e instanceof DownloadError && e.status === 409);
});

test('the clip is named after the file and the times it covers', () => {
  assert.equal(clipTime(0), '00.00.00');
  assert.equal(clipTime(6750), '01.52.30');
  assert.equal(clipFileName('Film di Prova (2001) 2160p.mkv', 6750, 300), 'Film di Prova (2001) 2160p - 01.52.30-01.57.30.mkv');
  assert.equal(clipFileName('Film.MKV', 0, 300), 'Film - 00.00.00-00.05.00.mkv');
});

test('ffmpeg seeks before reading and copies every track', () => {
  const args = clipArgs('/watch/Film.mkv', 6750, 300);
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
  assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 6), ['-ss', '6750', '-i', '/watch/Film.mkv', '-t', '300']);
  assert.deepEqual(args.slice(args.indexOf('-c'), args.indexOf('-c') + 2), ['-c', 'copy']);
  assert.equal(args.at(-1), 'pipe:1');
});
