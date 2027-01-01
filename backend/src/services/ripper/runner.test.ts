// The jobs of the MakeMKV runner with one folder for everything (issue #284)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { config } from '../../config/index.js';
import { ensureWorkDirs, submitJob } from './runner.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-runner-'));
const saved = { data: config.DATA_DIR, source: config.RIP.SOURCE_DIR, work: config.RIP.WORK_DIR };
config.RIP.WORK_DIR = path.join(dir, '.wayfinderr');
after(() => {
  config.DATA_DIR = saved.data;
  config.RIP.SOURCE_DIR = saved.source;
  config.RIP.WORK_DIR = saved.work;
  fs.rmSync(dir, { recursive: true, force: true });
});
const sourceOf = async (job: Parameters<typeof submitJob>[0]) =>
  /^source=(.*)$/m.exec(fs.readFileSync(path.join(config.RIP.WORK_DIR, 'jobs', `${await submitJob(job)}.job`), 'utf8'))?.[1];

test('the source: relative to the downloads, or to DATA_DIR when it holds them', async () => {
  config.RIP.SOURCE_DIR = path.join(dir, 'media', 'torrents');
  config.DATA_DIR = '';
  assert.equal(await sourceOf({ action: 'info', source: 'file:Il.Faro: Parte 2', minLength: 1 }), 'file:Il.Faro: Parte 2');
  config.DATA_DIR = dir;
  assert.equal(await sourceOf({ action: 'info', source: 'file:Il.Faro: Parte 2', minLength: 1 }), 'file:media/torrents/Il.Faro: Parte 2');
  assert.equal(await sourceOf({ action: 'mkv', source: 'iso:A/a.iso', title: 0, minLength: 1 }), 'iso:media/torrents/A/a.iso');
  // Unpacked in the work folder: relative to that
  assert.equal(await sourceOf({ action: 'info', source: 'iso:unpack/r/a.iso', root: 'work', minLength: 1 }), 'iso:unpack/r/a.iso');
});

test('a work folder made by the Dyadrr container can still be written by the runner', async () => {
  fs.chmodSync(config.RIP.WORK_DIR, 0o755);
  await ensureWorkDirs();
  assert.equal(fs.statSync(config.RIP.WORK_DIR).mode & 0o777, 0o777);
});
