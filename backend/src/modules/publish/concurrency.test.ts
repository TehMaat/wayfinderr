// The worker thread and the main thread write the same SQLite file at the same time (issue #205):
// with WAL and Prisma's busy timeout no write fails with "database is locked" and none is lost.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Worker } from 'node:worker_threads';
import { PrismaClient } from '@prisma/client';
import { KIND_SAGA } from './gaps.js';
import { PrismaGapStore } from './store.js';

const backend = path.resolve(__dirname, '../../..');
const ROUNDS = 150;

/** What each thread writes: a choice per round and, every ten rounds, the results of a check. */
const writer = `
const { workerData, parentPort } = require('node:worker_threads');
const { PrismaClient } = require('@prisma/client');
(async () => {
  // The store is TypeScript: read through tsx
  require('tsx/cjs/api').register();
  const { PrismaGapStore } = require(workerData.store);
  const prisma = new PrismaClient({ datasources: { db: { url: workerData.url } } });
  const store = new PrismaGapStore(prisma);
  try {
    for (let i = 0; i < workerData.rounds; i++) {
      await store.setGapMark({ kind: 'saga', group: 'collection:' + workerData.who, action: 'ignore', quality: '', unit: i + 1, torrent: 0, value: '' });
      if (i % 10 === 0) {
        await store.saveGapGroups('series', [{ key: 'tmdb:' + i, title: 'Demo ' + i, missing: i, data: '{}', checkedAt: '2026-12-19T03:00:00Z' }], '2026-12-19T03:00:00Z');
      }
    }
    parentPort.postMessage({ ok: true });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String(err && err.message || err) });
  } finally {
    await prisma.$disconnect();
  }
})();
`;

describe('two threads on one database', () => {
  it('write at the same time without errors or losses', { timeout: 120_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-publish-concurrency-'));
    const url = `file:${path.join(dir, 'test.db')}`;
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: backend, env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });

    const prisma = new PrismaClient({ datasources: { db: { url } } });
    try {
      await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL');
      const worker = new Worker(writer, {
        eval: true,
        workerData: { url, rounds: ROUNDS, who: 'worker', store: path.join(__dirname, 'store.ts') },
      });
      const done = new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
      });

      const store = new PrismaGapStore(prisma);
      for (let i = 0; i < ROUNDS; i++) {
        await store.setGapMark({ kind: KIND_SAGA, group: 'collection:main', action: 'ignore', quality: '', unit: i + 1, torrent: 0, value: '' });
        if (i % 10 === 5) await store.saveBannedGroups([`GRP${i}`]);
      }
      const result = await done;
      assert.deepEqual(result, { ok: true });

      const marks = await store.gapMarks(KIND_SAGA);
      assert.equal(marks.filter((m) => m.group === 'collection:main').length, ROUNDS);
      assert.equal(marks.filter((m) => m.group === 'collection:worker').length, ROUNDS);
      assert.equal((await store.gapGroups('series')).length, 1); // each save replaces the results of the kind
    } finally {
      await prisma.$disconnect();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
