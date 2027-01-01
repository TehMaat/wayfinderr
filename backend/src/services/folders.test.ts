// The folders in DATA_DIR (issue #284): checks, the saved paths that follow, and an installation that goes over
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { config, loadConfig } from '../config/index.js';
import { cleanNames, currentPaths, Folders, FoldersError, rebasePath, type FolderPaths } from './folders.js';
import { packOf, packText } from './pack.js';

const NAMES = { downloads: 'downloads', rip: 'rip', webdl: 'webdl', merge: 'merge', seeding: 'seeding' };
const BEFORE: FolderPaths = { downloads: '/downloads', rip: '/makemkv-output', webdl: '/series', merge: '', seeding: '/seeding' };

test('DATA_DIR gives every folder, whatever the variables of the single ones say', () => {
  const c = loadConfig({ DATA_DIR: '/data', WATCH_DIR: '/makemkv-output', RIP_SOURCE_DIR: '/downloads', SERIES_WATCH_DIR: '/series' });
  assert.deepEqual(currentPaths(c), { downloads: '/data/downloads', rip: '/data/rip', webdl: '/data/webdl', merge: '/data/merge', seeding: '/data/seeding' });
  assert.equal(c.RIP.WORK_DIR, '/data/.wayfinderr');
  assert.equal(c.MERGE.JOBS_DIR, '/data/.wayfinderr/dyadrr/jobs');
  assert.deepEqual(c.MERGE.FOLDERS, [{ name: '', dir: '/data' }]);
  // Without, as before
  const apart = loadConfig({ SERIES_WATCH_DIR: '/series' });
  assert.equal(apart.DATA_DIR, '');
  assert.deepEqual(currentPaths(apart), { downloads: '/downloads', rip: '/makemkv-output', webdl: '/series', merge: '', seeding: '' });
  assert.equal(apart.MERGE.JOBS_DIR, '/makemkv-output/.wayfinderr/dyadrr/jobs');
});

test('the names: in DATA_DIR, apart from each other, not hidden', () => {
  assert.deepEqual(cleanNames({ ...NAMES, rip: ' /data/media/rip/ ', webdl: 'media\\webdl' }, '/data'), { ...NAMES, rip: 'media/rip', webdl: 'media/webdl' });
  const refused = (values: object, message: RegExp, folder: string) =>
    assert.throws(() => cleanNames({ ...NAMES, ...values }, '/data'), (e: FoldersError) => message.test(e.message) && e.folder === folder && e.status === 400);
  refused({ rip: '/mnt/rip' }, /must be inside \/data/, 'rip');
  refused({ rip: '../rip' }, /must be inside \/data/, 'rip');
  refused({ rip: '' }, /Choose a folder/, 'rip');
  refused({ rip: '/data' }, /Choose a folder/, 'rip');
  refused({ rip: 7 }, /Choose a folder/, 'rip');
  refused({ rip: '.wayfinderr' }, /cannot start with a dot/, 'rip');
  refused({ webdl: 'rip/webdl' }, /must be apart/, 'webdl');
  refused({ webdl: 'rip' }, /must be apart/, 'rip');
  // A name that only begins like another one
  assert.equal(cleanNames({ ...NAMES, webdl: 'rip-webdl' }, '/data').webdl, 'rip-webdl');
});

test('a saved path: to the new folder, left where its file still is, unknown in none', () => {
  const to = { downloads: '/data/downloads', rip: '/data/rip', webdl: '/data/webdl', merge: '/data/merge', seeding: '/data/seeding' };
  const gone = () => false;
  assert.deepEqual(rebasePath('/makemkv-output/A/A.mkv', BEFORE, to, gone), { to: '/data/rip/A/A.mkv', known: true, left: false });
  assert.deepEqual(rebasePath('/makemkv-output/A.mkv', BEFORE, to, () => true), { to: null, known: true, left: true });
  assert.deepEqual(rebasePath('/makemkv-output-2/A.mkv', BEFORE, to, gone), { to: null, known: false, left: false });
  assert.deepEqual(rebasePath('/data/rip/A.mkv', BEFORE, to, gone), { to: null, known: true, left: false });
  // A folder inside another: the innermost
  assert.equal(rebasePath('/makemkv-output/series/E.mkv', { ...BEFORE, webdl: '/makemkv-output/series' }, to, gone).to, '/data/webdl/E.mkv');
  // Not mounted after the change
  assert.equal(rebasePath('/series/E.mkv', BEFORE, { ...to, webdl: '' }, gone).to, null);
  // Back to the folders mounted apart: the merged films are with the rips
  assert.equal(rebasePath('/data/merge/M.mkv', to, BEFORE, gone).to, '/makemkv-output/M.mkv');
});

describe('with a database', () => {
  let dir: string;
  let template: string;
  let root: string;
  let prisma: PrismaClient;
  const saved = { data: config.DATA_DIR, work: config.RIP.WORK_DIR, paths: currentPaths() };

  const settings = async () => Object.fromEntries((await prisma.setting.findMany()).map((s) => [s.key, s.value]));
  const set = (paths: FolderPaths) => {
    config.RIP.SOURCE_DIR = paths.downloads;
    config.WATCH_DIR = paths.rip;
    config.SERIES.WATCH_DIR = paths.webdl;
    config.MERGE.OUTPUT_DIR = paths.merge;
    config.MERGE.SEEDING_DIR = paths.seeding;
  };
  const inRoot = (names: Partial<typeof NAMES> = {}): FolderPaths =>
    Object.fromEntries(Object.entries({ ...NAMES, ...names }).map(([k, v]) => [k, path.join(root, v)])) as unknown as FolderPaths;
  const upload = (filepath: string, data: object = {}) =>
    prisma.upload.create({ data: { filename: path.basename(filepath), filepath, size: 1n, status: 'COMPLETED', ...data } });

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-folders-'));
    template = path.join(dir, 'template.db');
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '../..'), env: { ...process.env, DATABASE_URL: `file:${template}` }, stdio: 'ignore' });
  });
  let n = 0;
  beforeEach(async () => {
    await prisma?.$disconnect();
    n++;
    const file = path.join(dir, `${n}.db`);
    fs.copyFileSync(template, file);
    prisma = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
    root = path.join(dir, `data-${n}`);
    fs.mkdirSync(root);
    config.DATA_DIR = root;
    config.RIP.WORK_DIR = path.join(root, '.wayfinderr');
  });
  after(async () => {
    await prisma.$disconnect();
    config.DATA_DIR = saved.data;
    config.RIP.WORK_DIR = saved.work;
    set(saved.paths);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('a new installation: the default folders, made, and nothing to confirm, at the next start too', async () => {
    const folders = new Folders(prisma, {});
    await folders.load();
    assert.equal(folders.pending, false);
    assert.deepEqual(currentPaths(), inRoot());
    for (const name of Object.values(NAMES)) assert.equal(fs.statSync(path.join(root, name)).isDirectory(), true);
    await upload(path.join(root, 'rip', 'Film.mkv'));
    const again = new Folders(prisma, {});
    await again.load();
    assert.equal(again.pending, false);
  });

  it('an installation from before: it waits, then its paths follow the folders chosen', async () => {
    const film = await upload('/makemkv-output/Il Faro (1999)/Il Faro (1999).mkv', { status: 'HELD' });
    const other = await upload('/elsewhere/Altro.mkv');
    const pack = await upload('/series/S01E01.mkv', {
      packFiles: packText(['S01E01', 'S01E02'].map((code) => ({ path: `/series/${code}.mkv`, name: `${code}.mkv`, size: 1, code, italian: true, analysis: null }))),
    });
    await prisma.rip.create({ data: { sourcePath: 'Il.Faro', sourceType: 'BDMV', downloadName: 'Il.Faro', outputFile: '/makemkv-output/Il Faro (1999)/Il Faro (1999).mkv' } });
    await prisma.mergePair.create({ data: { uploadAId: 'a', uploadBId: 'b', fileA: '/seeding/Il Faro/Il Faro.mkv', fileB: '/downloads/.wayfinderr/unpack/x/b.mkv', outputPath: '/makemkv-output/out.mkv' } });
    await prisma.publishSeriesFile.create({ data: { path: '/series/S01E01.mkv', filename: 'S01E01.mkv', size: 1n } });
    await prisma.publishDoviJoin.create({ data: { basePath: '/series/a.mkv', dvPath: '/series/b.mkv', outputPath: '/series/c.mkv' } });
    // The folders as they are on the disk, and a disc already unpacked
    fs.mkdirSync(path.join(root, 'media/MakeMKV/.wayfinderr/unpack/rip1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'media/MakeMKV/.wayfinderr/unpack/rip1/film.iso'), 'iso');

    const folders = new Folders(prisma, {});
    await folders.load();
    assert.equal(folders.pending, true);
    // Nothing is touched while it waits, not even the default folders made
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: film.id } })).filepath, film.filepath);
    assert.equal(fs.existsSync(path.join(root, 'rip')), false);
    assert.equal((await folders.view()).pending, true);

    const names = { downloads: 'torrents', rip: 'media/MakeMKV', webdl: 'media/Serie', merge: 'media/merge', seeding: 'seeding' };
    const result = await folders.change(names);
    assert.equal(folders.pending, false);
    assert.deepEqual(result.unknown, ['/elsewhere/Altro.mkv']);
    assert.equal(result.left, 0);
    assert.deepEqual(currentPaths(), inRoot(names));

    const at = (...p: string[]) => path.join(root, ...p);
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: film.id } })).filepath, at('media/MakeMKV/Il Faro (1999)/Il Faro (1999).mkv'));
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: other.id } })).filepath, '/elsewhere/Altro.mkv');
    assert.deepEqual(packOf(await prisma.upload.findUniqueOrThrow({ where: { id: pack.id } }))?.map((f) => f.path), [at('media/Serie/S01E01.mkv'), at('media/Serie/S01E02.mkv')]);
    assert.equal((await prisma.rip.findFirstOrThrow()).outputFile, at('media/MakeMKV/Il Faro (1999)/Il Faro (1999).mkv'));
    const pair = await prisma.mergePair.findFirstOrThrow();
    assert.deepEqual([pair.fileA, pair.fileB, pair.outputPath], [at('seeding/Il Faro/Il Faro.mkv'), at('torrents/.wayfinderr/unpack/x/b.mkv'), at('media/MakeMKV/out.mkv')]);
    assert.equal((await prisma.publishSeriesFile.findFirstOrThrow()).path, at('media/Serie/S01E01.mkv'));
    const join = await prisma.publishDoviJoin.findFirstOrThrow();
    assert.deepEqual([join.basePath, join.dvPath, join.outputPath], ['a', 'b', 'c'].map((f) => at(`media/Serie/${f}.mkv`)));
    assert.equal(fs.readFileSync(at('.wayfinderr/unpack/rip1/film.iso'), 'utf8'), 'iso');

    // The next start finds them
    set(BEFORE);
    const next = new Folders(prisma, {});
    await next.load();
    assert.equal(next.pending, false);
    assert.deepEqual(currentPaths(), inRoot(names));

    // And back to the separate mounts: the paths go back too
    config.DATA_DIR = '';
    set(BEFORE);
    await new Folders(prisma, {}).load();
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: film.id } })).filepath, film.filepath);
  });

  it('an installation of 0.93.0, without the merge folder: it gets one and nothing stops', async () => {
    const old = { ...inRoot({ rip: 'merge', webdl: 'merge-2/webdl' }), merge: undefined };
    for (const [key, value] of Object.entries({ folder_downloads: 'downloads', folder_rip: 'merge', folder_webdl: 'merge-2/webdl', folder_seeding: 'seeding', folders_in_use: JSON.stringify(old) })) {
      await prisma.setting.create({ data: { key, value } });
    }
    const film = await upload(path.join(root, 'merge', 'Unito.mkv'), { status: 'HELD' });
    const folders = new Folders(prisma, {});
    await folders.load();
    assert.equal(folders.pending, false);
    // A name none of the others has, kept from now on
    assert.equal(config.MERGE.OUTPUT_DIR, path.join(root, 'merge-3'));
    assert.equal(fs.statSync(config.MERGE.OUTPUT_DIR).isDirectory(), true);
    assert.equal((await settings()).folder_merge, 'merge-3');
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: film.id } })).filepath, film.filepath);

    // And one whose folders were never changed: the default ones, with nothing to confirm
    await prisma.setting.deleteMany();
    await prisma.setting.create({ data: { key: 'folders_in_use', value: JSON.stringify({ ...inRoot(), merge: undefined }) } });
    const plain = new Folders(prisma, {});
    await plain.load();
    assert.equal(plain.pending, false);
    assert.deepEqual(currentPaths(), inRoot());
    assert.equal(fs.existsSync(path.join(root, 'merge')), true);
  });

  it('without DATA_DIR nothing changes: the folders are written down, not chosen here', async () => {
    config.DATA_DIR = '';
    set(BEFORE);
    const film = await upload('/makemkv-output/Film.mkv');
    const folders = new Folders(prisma, {});
    await folders.load();
    assert.equal(folders.pending, false);
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: film.id } })).filepath, film.filepath);
    assert.deepEqual(Object.keys(await settings()), ['folders_in_use']);
    // The merged films are with the rips, and the page says so
    assert.equal((await folders.view()).folders.find((f) => f.key === 'merge')?.value, '/makemkv-output');
    await assert.rejects(folders.change(NAMES), (e: FoldersError) => e.status === 409 && /set DATA_DIR/.test(e.message));
  });

  it('a folder changed later: a file still in the old one is left, and the work running stops the change', async () => {
    const folders = new Folders(prisma, {});
    await folders.load();
    const here = path.join(root, 'rip', 'Qui.mkv');
    fs.writeFileSync(here, 'x');
    const stays = await upload(here, { status: 'HELD' });
    const gone = await upload(path.join(root, 'rip', 'Via.mkv'));
    let swapped = 0;
    const swap = async (change: () => Promise<void>) => {
      swapped++;
      await change();
    };
    const running = await upload(path.join(root, 'rip', 'Altro.mkv'), { status: 'UPLOADING' });
    await assert.rejects(folders.change({ ...NAMES, rip: 'rip2' }, swap), /An upload or a release is running/);
    assert.equal(swapped, 0);
    await prisma.upload.delete({ where: { id: running.id } });
    // Started between the check and the stop: nothing changes
    await assert.rejects(
      folders.change({ ...NAMES, rip: 'rip2' }, async (change) => {
        await prisma.mergePair.create({ data: { id: 'p', uploadAId: 'a', uploadBId: 'b', fileA: 'a', fileB: 'b', status: 'MERGING' } });
        await change();
      }),
      /Dyadrr is working/
    );
    assert.deepEqual(currentPaths(), inRoot());
    await prisma.mergePair.delete({ where: { id: 'p' } });

    const result = await folders.change({ ...NAMES, rip: 'rip2' }, swap);
    assert.deepEqual([result.moved, result.left, swapped], [1, 1, 1]);
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: stays.id } })).filepath, here);
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: gone.id } })).filepath, path.join(root, 'rip2', 'Via.mkv'));
    assert.equal(config.WATCH_DIR, path.join(root, 'rip2'));
    assert.equal((await settings()).folder_rip, 'rip2');
  });

  it('a film released here follows the seeding folder, one released over SSH keeps the path of its machine (issue #285)', async () => {
    const folders = new Folders(prisma, {});
    await folders.load();
    const client = await prisma.torrentClient.create({ data: { name: 'qBittorrent', url: 'http://192.0.2.1:8080' } });
    const released = (remotePath: string) => upload(path.join(root, 'rip/A.mkv'), { localClientId: client.id, remotePath });
    const here = await released(path.join(root, 'seeding/A/A.mkv'));
    const far = await released('/mnt/host/seeding/B/B.mkv');
    await folders.change({ ...NAMES, seeding: 'media/seeding' });
    const pathOf = async (id: string) => (await prisma.upload.findUniqueOrThrow({ where: { id } })).remotePath;
    assert.equal(await pathOf(here.id), path.join(root, 'media/seeding/A/A.mkv'));
    assert.equal(await pathOf(far.id), '/mnt/host/seeding/B/B.mkv');
  });

  it('a file where a folder should be, or a root not mounted, is refused and nothing is saved', async () => {
    const folders = new Folders(prisma, {});
    await folders.load();
    fs.writeFileSync(path.join(root, 'file'), '');
    await assert.rejects(folders.change({ ...NAMES, rip: 'file' }), /file is not a folder/);
    await assert.rejects(folders.change({ ...NAMES, rip: 'file/rip' }), /cannot be created \(ENOTDIR\)/);
    config.DATA_DIR = path.join(dir, 'nowhere');
    await assert.rejects(folders.change(NAMES), (e: FoldersError) => e.status === 409 && /is not there/.test(e.message));
    assert.deepEqual(Object.keys(await settings()), ['folders_in_use']);
  });
});
