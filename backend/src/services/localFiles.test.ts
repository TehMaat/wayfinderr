// Nothing is written, moved or deleted in the downloads and where the films seed (issue #284)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { config } from '../config/index.js';
import { chmod, copyFile, createWriteStream, mkdir, ownFolderOf, readOnlyFolderOf, rename, rm, unlink, writeFile } from './localFiles.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-files-'));
const at = (...parts: string[]) => path.join(dir, ...parts);
const saved = { watch: config.WATCH_DIR, series: config.SERIES.WATCH_DIR, source: config.RIP.SOURCE_DIR, work: config.RIP.WORK_DIR, merge: config.MERGE.OUTPUT_DIR, seeding: config.MERGE.SEEDING_DIR };

before(() => {
  for (const name of ['rip', 'webdl', 'merge', 'downloads/Film', 'seeding/Film', '.wayfinderr']) fs.mkdirSync(at(name), { recursive: true });
  config.WATCH_DIR = at('rip');
  config.SERIES.WATCH_DIR = at('webdl');
  config.RIP.SOURCE_DIR = at('downloads');
  config.RIP.WORK_DIR = at('.wayfinderr');
  config.MERGE.OUTPUT_DIR = at('merge');
  config.MERGE.SEEDING_DIR = at('seeding');
});
after(() => {
  config.WATCH_DIR = saved.watch;
  config.SERIES.WATCH_DIR = saved.series;
  config.RIP.SOURCE_DIR = saved.source;
  config.RIP.WORK_DIR = saved.work;
  config.MERGE.OUTPUT_DIR = saved.merge;
  config.MERGE.SEEDING_DIR = saved.seeding;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every change is refused in the downloads and in the seeding folder, and the file stays', async () => {
  for (const folder of ['downloads', 'seeding']) {
    const film = at(folder, 'Film', 'Film.mkv');
    fs.writeFileSync(film, 'film');
    const mine = at('rip', 'mine.mkv');
    fs.writeFileSync(mine, 'mine');
    const refused = new RegExp(`Nothing is changed in the ${folder} folder`);
    await assert.rejects(rm(film, { force: true }), refused);
    await assert.rejects(rm(at(folder, 'Film'), { recursive: true, force: true }), refused);
    await assert.rejects(rm(at(folder), { recursive: true, force: true }), refused);
    await assert.rejects(unlink(film), refused);
    await assert.rejects(rename(film, at('rip', 'Film.mkv')), refused);
    await assert.rejects(rename(mine, film), refused);
    await assert.rejects(copyFile(mine, film), refused);
    await assert.rejects(writeFile(film, 'x'), refused);
    await assert.rejects(mkdir(at(folder, 'New')), refused);
    await assert.rejects(chmod(film, 0o600), refused);
    assert.throws(() => createWriteStream(film), refused);
    // A way around by the path
    await assert.rejects(rm(at('rip', '..', folder, 'Film', 'Film.mkv')), refused);
    assert.equal(fs.readFileSync(film, 'utf8'), 'film');
    assert.equal(fs.existsSync(mine), true);
  }
});

test('the other folders, and where the archives are unpacked, can be changed', async () => {
  fs.writeFileSync(at('downloads', 'Film', 'source.mkv'), 'source');
  await copyFile(at('downloads', 'Film', 'source.mkv'), at('rip', 'copy.mkv'));
  await rename(at('rip', 'copy.mkv'), at('webdl', 'copy.mkv'));
  await unlink(at('webdl', 'copy.mkv'));
  await mkdir(at('downloads', '.wayfinderr', 'unpack', 'a'), { recursive: true });
  await rm(at('downloads', '.wayfinderr', 'unpack', 'a'), { recursive: true });
  await writeFile(at('.wayfinderr', 'job'), 'x');
  assert.equal(readOnlyFolderOf(at('downloads-2', 'x')), null);
});

test('the innermost folder decides: a watch folder inside the downloads is still its own', () => {
  config.WATCH_DIR = at('downloads', 'rips');
  assert.equal(readOnlyFolderOf(at('downloads', 'rips', 'Film.mkv')), null);
  assert.equal(readOnlyFolderOf(at('downloads', 'Film', 'Film.mkv')), 'downloads');
  config.WATCH_DIR = at('rip');
});

test('the folder a file arrived in or was made in', () => {
  assert.equal(ownFolderOf(at('rip', 'a', 'Film.mkv')), at('rip'));
  assert.equal(ownFolderOf(at('webdl', 'Film.mkv')), at('webdl'));
  assert.equal(ownFolderOf(at('merge', 'Film.mkv')), at('merge'));
  for (const file of [at('merge'), at('merge-2', 'Film.mkv'), at('downloads', 'Film.mkv'), at('seeding', 'Film.mkv')]) assert.equal(ownFolderOf(file), null);
  // With the rips, when the folders are mounted apart
  config.MERGE.OUTPUT_DIR = '';
  assert.equal(ownFolderOf(path.resolve('Film.mkv')), null);
  config.MERGE.OUTPUT_DIR = at('merge');
});

test('no other file of the backend changes files by itself', () => {
  const src = path.resolve(__dirname, '..');
  // The day files of the log history, in the data volume
  const allowed = ['services/localFiles.ts', 'services/logs/store.ts'];
  const changing = /\b(rm|rmdir|unlink|rename|copyFile|cp|writeFile|appendFile|mkdir|chmod|chown|lchown|truncate|link|symlink|utimes|createWriteStream|writeSync|ftruncate)(Sync)?\b/;
  const found: string[] = [];
  for (const entry of fs.readdirSync(src, { recursive: true }) as string[]) {
    const name = entry.split(path.sep).join('/');
    if (!name.endsWith('.ts') || /\.(test|fixture)\.ts$/.test(name) || allowed.includes(name)) continue;
    const text = fs.readFileSync(path.join(src, entry), 'utf8');
    for (const [line] of text.matchAll(/^import [^;]*from '(?:node:)?fs(?:\/promises)?';/gm)) {
      // The whole module under a name: what is called on it
      const whole = /import (?:\* as )?(\w+) from|promises as (\w+)/.exec(line);
      const alias = whole?.[1] ?? whole?.[2];
      if (changing.test(line) || (alias && [...text.matchAll(new RegExp(`\\b${alias}\\.(?:promises\\.)?(\\w+)`, 'g'))].some((m) => changing.test(m[1])))) found.push(name);
    }
    // A file opened by hand: only to read it
    for (const [, mode] of text.matchAll(/(?<![\w.])open\([^,()]+,\s*([^)]+)\)/g)) if (mode !== "'r'" && /from 'fs\/promises'/.test(text)) found.push(`${name}: open ${mode}`);
    if (/require\(['"](?:node:)?fs|import\(['"](?:node:)?fs/.test(text)) found.push(`${name}: fs not imported`);
  }
  assert.deepEqual(found, []);
});
