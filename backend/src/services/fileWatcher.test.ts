// The watched folder changes from the Settings page (issue #284): what is already in the new one is not taken for new
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { FileWatcher } from './fileWatcher.js';

test('restart: the files of the old folder are let go, the ones already in the new one are old', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-watcher-'));
  const [a, b] = ['a', 'b'].map((name) => path.join(root, name));
  for (const dir of [a, b]) {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, `${path.basename(dir)}.mkv`), 'x');
  }
  let folder = a;
  const found: string[] = [];
  const watcher = new FileWatcher(() => folder);
  watcher.on('file-detected', ({ filename }) => found.push(filename));
  const known = () => [...(watcher as unknown as { known: Map<string, string> }).known].map(([file, state]) => `${path.basename(file)}: ${state}`);
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await sleep(20);
    assert.ok(ok(), known().join(', '));
  };
  try {
    watcher.start();
    // At once, with the first scan maybe still going: it must not count for the new folder
    await watcher.restart(async () => void (folder = b));
    await until(() => known().length > 0);
    assert.deepEqual(known(), ['b.mkv: existing']);
    // A change that fails: back to watching the same folder, with what it knew
    await assert.rejects(watcher.restart(() => Promise.reject(new Error('no'))), /no/);
    assert.deepEqual(known(), ['b.mkv: existing']);
    await sleep(100);
    assert.deepEqual(found, []);
  } finally {
    await watcher.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
