// The worker thread of the publishing module (issue #205): started again with a growing wait when
// it stops, the wait back to the shortest once it works, nothing started without its settings,
// stopped on request. The workers here are tiny scripts, not the real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it, mock } from 'node:test';
import logger from '../../config/logger.js';
import { PublishService, type PublishStatus, type ServiceOptions } from './service.js';
import type { PublishSettings } from './settings.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-publish-service-'));
const script = (name: string, code: string) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, code);
  return file;
};
// Stops at once, as a worker that fails to start
const crashing = script('crashing.mjs', 'process.exit(1);\n');
// Says it works, then stops
const workingThenCrashing = script(
  'working.mjs',
  `import { parentPort } from 'node:worker_threads';
parentPort.postMessage({ type: 'state', state: { running: false, lastRunAt: null, lastResult: 'started', lastError: '', nextRunAt: null, phase: '', done: 0, total: 0 } });
setTimeout(() => process.exit(1), 5);
`
);
// Works until asked to stop
const stoppable = script(
  'stoppable.mjs',
  `import { parentPort } from 'node:worker_threads';
parentPort.on('message', (m) => { if (m.type === 'stop') process.exit(0); });
`
);

const SETTINGS = {
  UNIT3D_URL: 'https://tracker.example.invalid',
  UNIT3D_API_KEY: 'example-key',
  MDBLIST_API_KEY: '',
  PROWLARR_URL: '',
  PROWLARR_API_KEY: '',
  PROWLARR_RECHECK: '7d',
  PUBLISH_CHECK_AT: '04:00',
} as PublishSettings;

const service = (opts: Partial<ServiceOptions>) =>
  new PublishService({
    execArgv: [],
    restartBaseMs: 40,
    enabled: () => true,
    settings: async () => SETTINGS,
    tmdb: () => ({ key: 'example-key', url: 'http://192.0.2.10/3', language: 'it-IT' }),
    enableWal: async () => undefined,
    ...opts,
  });

/**
 * The times of the first n starts of the worker: each status of a worker that never sends its
 * state, each new state of one that does (every start sends its own).
 */
const starts = (s: PublishService, n: number, sendsState = false) =>
  new Promise<number[]>((resolve) => {
    const times: number[] = [];
    let last: PublishStatus['check'] = null;
    const on = (status: PublishStatus) => {
      if (sendsState ? status.check === null || status.check === last : status.check !== null) return;
      last = status.check;
      times.push(Date.now());
      if (times.length === n) {
        s.off('status', on);
        resolve(times);
      }
    };
    s.on('status', on);
  });

/** The waits the service chooses before each restart: how long they really last depends on the machine. */
const waits = () => {
  const chosen: number[] = [];
  mock.method(logger, 'warn', (obj: { restartInMs?: number }) => {
    if (obj?.restartInMs !== undefined) chosen.push(obj.restartInMs);
  });
  return chosen;
};

const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('publish service', () => {
  afterEach(() => mock.restoreAll());

  it('starts a worker that stops again, waiting twice as long each time', async () => {
    const chosen = waits();
    const s = service({ workerFile: crashing });
    const seen = starts(s, 4);
    await s.start();
    const g = gaps(await seen);
    await s.stop();
    assert.deepEqual(chosen.slice(0, 3), [40, 80, 160]);
    // Each start comes after its wait, plus the time a worker takes to start and stop
    assert.equal(g.length, 3);
    for (const [i, gap] of g.entries()) assert.ok(gap >= 40 * 2 ** i, `wait ${i + 1}: ${gap} ms`);
    // Stopped: no other start
    let more = 0;
    s.on('status', () => more++);
    await sleep(400);
    assert.equal(more, 0);
    assert.equal(s.ready(), false);
  });

  it('waits the shortest time again once the worker worked', async () => {
    const chosen = waits();
    const s = service({ workerFile: workingThenCrashing });
    const seen = starts(s, 4, true);
    await s.start();
    await seen;
    await s.stop();
    assert.equal(s.status().check?.lastResult, 'started');
    // Each start said it worked, so each wait is the first one
    assert.deepEqual(chosen.slice(0, 3), [40, 40, 40]);
  });

  it('starts no worker while a setting is missing', async () => {
    const s = service({
      workerFile: stoppable,
      settings: async () => ({ ...SETTINGS, UNIT3D_API_KEY: '' }),
      tmdb: () => ({ key: '', url: 'http://192.0.2.10/3', language: 'it-IT' }),
    });
    await s.start();
    assert.equal(s.ready(), false);
    assert.deepEqual(s.status().missing, ['UNIT3D_API_KEY', 'TMDB_API_KEY']);
    assert.equal(s.wake(), false);
    await s.stop();
  });

  it('stops the worker when asked, and starts nothing while off', async () => {
    const s = service({ workerFile: stoppable });
    await s.start();
    assert.equal(s.ready(), true);
    assert.equal(s.wake(['saga']), true);
    await s.stop();
    assert.equal(s.ready(), false);

    const off = service({ workerFile: stoppable, enabled: () => false });
    await off.start();
    assert.equal(off.ready(), false);
  });
});
