import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { FrameCache, FrameQueue, frameArgs, parseFrameQuery, readFrame } from './frames.js';

// One frame of a film as a JPEG (issue #152)

test('the frame asked for in the query', () => {
  assert.deepEqual(parseFrameQuery({ at: '7110.5' }), { at: 7110.5, width: 320 });
  assert.deepEqual(parseFrameQuery({ at: '12.34567', width: '481' }), { at: 12.346, width: 482 });
  assert.equal(typeof parseFrameQuery({}), 'string');
  assert.equal(typeof parseFrameQuery({ at: '-1' }), 'string');
  assert.equal(typeof parseFrameQuery({ at: 'end' }), 'string');
  assert.equal(typeof parseFrameQuery({ at: '10', width: '1920' }), 'string');
  assert.equal(typeof parseFrameQuery({ at: '10', width: '16' }), 'string');
});

test('ffmpeg seeks before reading, decodes one frame of the video and scales it', () => {
  const args = frameArgs('/watch/Film.mkv', 7110.5, 320, false);
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
  assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 4), ['-ss', '7110.5', '-i', '/watch/Film.mkv']);
  assert.deepEqual(args.slice(args.indexOf('-frames:v'), args.indexOf('-frames:v') + 2), ['-frames:v', '1']);
  assert.equal(args[args.indexOf('-vf') + 1], 'scale=320:-2');
  assert.match(frameArgs('/watch/Film.mkv', 0, 320, true)[frameArgs('/watch/Film.mkv', 0, 320, true).indexOf('-vf') + 1], /tonemap.*scale=320:-2$/);
  assert.equal(args.at(-1), 'pipe:1');
});

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

test('a frame of a real file: a JPEG of the width asked for; a time past the end fails', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wf-frames-'));
  try {
    const film = path.join(dir, 'Film di Prova.mkv');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', film]);
    const jpeg = await readFrame('ffmpeg', film, { at: 4.5, width: 160 }, false);
    assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
    const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-i', 'pipe:0'], { input: jpeg }).toString().trim();
    assert.equal(size, '160,90');
    // HDR asked on an SDR film: with or without the conversion, a frame all the same
    assert.deepEqual([...(await readFrame('ffmpeg', film, { at: 4.5, width: 160 }, true)).subarray(0, 2)], [0xff, 0xd8]);
    await assert.rejects(readFrame('ffmpeg', film, { at: 60, width: 160 }, false));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the cache: by file, time and width; another file under the same name is another key; the oldest go', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wf-frames-'));
  try {
    const film = path.join(dir, 'Film.mkv');
    await writeFile(film, 'uno');
    const cache = new FrameCache(path.join(dir, 'cache'), 2);
    const k1 = await cache.key(film, { at: 10, width: 320 });
    assert.notEqual(k1, await cache.key(film, { at: 10, width: 640 }));
    assert.notEqual(k1, await cache.key(film, { at: 11, width: 320 }));
    assert.equal(await cache.get(k1), null);
    await cache.put(k1, Buffer.from('jpeg-1'));
    assert.equal((await cache.get(k1))?.toString(), 'jpeg-1');
    await writeFile(film, 'un altro file');
    assert.notEqual(await cache.key(film, { at: 10, width: 320 }), k1);

    await utimes(path.join(dir, 'cache', `${k1}.jpg`), new Date(1000), new Date(1000));
    await cache.put('b', Buffer.from('jpeg-2'));
    await cache.put('c', Buffer.from('jpeg-3'));
    assert.deepEqual((await readdir(path.join(dir, 'cache'))).sort(), ['b.jpg', 'c.jpg']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a few frames at a time, the others in line, beyond the line none', async () => {
  const queue = new FrameQueue(2, 1);
  let running = 0;
  let most = 0;
  const releases: (() => void)[] = [];
  const work = () =>
    queue.run(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise<void>((resolve) => releases.push(resolve));
      running--;
      return 'ok';
    });
  const a = work();
  const b = work();
  const c = work();
  assert.equal(await work(), null);
  await new Promise((r) => setImmediate(r));
  assert.equal(releases.length, 2);
  releases.shift()!();
  await a;
  await new Promise((r) => setImmediate(r));
  assert.equal(releases.length, 2);
  releases.forEach((r) => r());
  await new Promise((r) => setImmediate(r));
  releases.splice(0).forEach((r) => r());
  assert.deepEqual(await Promise.all([b, c]), ['ok', 'ok']);
  assert.equal(most, 2);
});
