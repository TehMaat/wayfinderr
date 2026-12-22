// What Wayfinderr has of the films of the plan, read together (issue #213), on a real database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { Unit } from './gaps.js';
import { linkedTo, othersOf } from './planLinks.js';

const backend = path.resolve(__dirname, '../../..');
const hash = (n: number) => `a${n.toString(16).padStart(39, '0')}`;

describe('what is linked to the films of the plan', () => {
  it('the last upload and the last visible rip of each .torrent, and the merges, for more films than a query takes', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-plan-links-'));
    const url = `file:${path.join(dir, 'test.db')}`;
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: backend, env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
    const prisma = new PrismaClient({ datasources: { db: { url } } });
    try {
      const N = 900;
      const n = Array.from({ length: N }, (_, i) => i);
      await prisma.sourceTorrent.createMany({
        data: n.map((i) => ({ infoHash: hash(i), name: `disc.${i}`, fileName: 'x.torrent', data: Buffer.from('x'), size: 5n, tracker: 'tracker.example.invalid' })),
      });
      const upload = (id: string, torrentHash: string | null, day: number) => ({ id, filename: `${id}.mkv`, filepath: `/watch/${id}.mkv`, size: 1n, torrentHash, createdAt: new Date(2026, 0, day) });
      await prisma.upload.createMany({
        data: [
          ...n.map((i) => upload(`u${i}`, hash(i), 2)),
          upload('older', hash(1), 1),
          upload('newer', hash(2).toUpperCase(), 3),
          upload('merged', null, 4),
        ],
      });
      const rip = (id: string, downloadName: string, hidden = false) => ({ id, downloadName, hidden, sourcePath: `${id}/BDMV`, sourceType: 'BDMV' });
      await prisma.rip.createMany({ data: [rip('r0', 'disc.0'), rip('r1', 'disc.1', true), rip('r899', 'disc.899')] });
      const pair = await prisma.mergePair.create({ data: { uploadAId: 'u0', uploadBId: 'u1', fileA: 'a', fileB: 'b', status: 'MERGED', outputUploadId: 'merged' } });
      const plan = await prisma.mergePlan.create({ data: { hashA: hash(0), hashB: hash(1), pairId: pair.id } });

      const torrent = (i: number) => ({ planId: '', position: 1, infoHash: hash(i), sentClientId: null, sentAt: null, createdAt: new Date() });
      const got = await linkedTo(prisma, [
        ...n.map((i) => ({ torrents: [torrent(i)], mergePlanId: i === 0 ? plan.id : null })),
        { torrents: [torrent(5000)], mergePlanId: 'gone' },
      ]);
      assert.equal(got.sources.size, N);
      assert.ok(!('data' in got.sources.get(hash(0))!), 'the files are not read');
      assert.deepEqual([1, 2, 899, 5000].map((i) => got.uploads.get(hash(i))?.id), ['u1', 'newer', 'u899', undefined]);
      assert.deepEqual([...got.rips].map(([k, r]) => [k, r.id]).sort(), [['disc.0', 'r0'], ['disc.899', 'r899']]);
      assert.equal(got.mergePlans.get(plan.id)?.pairId, pair.id);
      assert.equal(got.pairs.get(pair.id)?.status, 'MERGED');
      assert.equal(got.outputs.get('merged')?.filename, 'merged.mkv');

      const none = await linkedTo(prisma, []);
      assert.equal(none.sources.size + none.uploads.size + none.rips.size, 0);
    } finally {
      await prisma.$disconnect();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the qualities of the others on the tracker, each once, never yours', () => {
    const unit = (tmdbId: number | undefined, ...v: [string, boolean][]) =>
      ({ number: 1, name: '', airDate: '', episodes: 0, id: 0, tmdbId, versions: v.map(([quality, mine], id) => ({ id, name: '', url: '', quality, mine })) }) as unknown as Unit;
    const got = othersOf([
      { units: [unit(1, ['2160p Remux', false], ['1080p Remux', true]), unit(2, ['1080p Remux', true]), unit(undefined, ['720p', false])] },
      { units: [unit(1, ['2160p Remux', false], ['1080p WEB-DL', false], ['', false])] },
    ]);
    assert.deepEqual([...got], [[1, ['2160p Remux', '1080p WEB-DL', '']]]);
  });
});
