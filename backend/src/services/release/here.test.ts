// A release on this machine from beginning to end (issue #285): the service, a database, the runner of
// ITTUP with a stand-in for it, and a stand-in for qBittorrent. No SSH and no tmux anywhere
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Upload } from '@prisma/client';
import { ittupStand, KEY, PID } from './ittupStand.fixture.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-here-'));
const stand = ittupStand(dir);
const at = (...parts: string[]) => path.join(stand.data, ...parts);
// Read when the configuration is loaded, below
Object.assign(process.env, { DATA_DIR: stand.data, ITTUP_CONFIG_DIR: stand.home, DATABASE_URL: `file:${path.join(dir, 'test.db')}`, TMDB_API_KEY: '', LOG_LEVEL: 'silent' });

const MEDIA = JSON.stringify({
  container: { format: 'Matroska / WebM', title: null, duration: 7200, bitrate: null, chapters: 10 },
  videoTracks: [{ index: 0, codec: 'hevc', profile: null, width: 1920, height: 1080, hdr: null, language: 'und' }],
  audioTracks: [{ index: 1, language: 'ita', codec: 'ac3', profile: null, bitrate: 640_000 }],
  subtitles: [],
  hasItalianAudio: true,
  hasItalianSubtitles: false,
});

describe('a release on this machine', { timeout: 120_000 }, () => {
  let release: typeof import('./index.js')['releaseManager'];
  let destination: typeof import('./destination.js');
  let db: typeof import('../database.js')['db'];
  let client: string;
  let qbit: http.Server;
  let seesData = true;
  const requests: string[] = [];

  before(async () => {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '../../..'), env: process.env, stdio: 'ignore' });
    for (const folder of ['rip', 'seeding', 'downloads', 'webdl', 'merge']) fs.mkdirSync(at(folder));
    qbit = http.createServer((req, res) => {
      const url = new URL(req.url!, 'http://qbit');
      requests.push(url.pathname);
      if (url.pathname.endsWith('/auth/login')) return res.setHeader('set-cookie', 'SID=abc; path=/').end('Ok.');
      if (url.pathname.endsWith('/app/version')) return res.end('v5.1.0');
      if (url.pathname.endsWith('/getDirectoryContent')) {
        if (!seesData) res.statusCode = 404;
        return res.end(seesData ? '[]' : 'Directory does not exist');
      }
      const hash = url.searchParams.get('hashes')!;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(stand.hashes().includes(hash) ? [{ hash, name: 'x', state: 'stalledUP', progress: 1 }] : []));
    });
    await new Promise<void>((resolve) => qbit.listen(0, '127.0.0.1', resolve));

    ({ db } = await import('../database.js'));
    ({ releaseManager: release } = await import('./index.js'));
    destination = await import('./destination.js');
    (await import('./seedingCheck.js')).SEEDING_WAIT.ms = 50;
    const { saveIttup } = await import('./ittup.js');
    client = (
      await db.createTorrentClient({
        name: 'qBittorrent', url: `http://127.0.0.1:${(qbit.address() as AddressInfo).port}`, username: 'user', password: 'client-password', localRelease: true, localVia: 'ITTUP', releaseTag: 'TAG',
      } as never)
    ).id;
    await saveIttup({ ITT_APIKEY: KEY, ITT_PID: PID, TMDB_APIKEY: 'tmdb-key', TVDB_APIKEY: 'tvdb-key' });
  });
  after(async () => {
    release.shutdown();
    await stand.stop();
    qbit.close();
    await db.disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const film = async (name: string, data: object = {}) => {
    const file = at('rip', `${name}.mkv`);
    fs.writeFileSync(file, `film ${name}`);
    const { id } = await db.createUpload({ filename: `${name}.mkv`, filepath: file, size: BigInt(fs.statSync(file).size), status: 'FAILED' });
    await db.updateUpload(id, { mediaInfo: MEDIA, ...data });
    return id;
  };
  const flags = (title: string) => ({ title, year: '2001', version: '', remux: false });
  const until = async (id: string, check: (u: Upload) => boolean) => {
    for (let i = 0; i < 800; i++) {
      const upload = (await db.getUploadById(id))!;
      if (check(upload)) return upload;
      await sleep(25);
    }
    const { releaseStatus, releaseMessage, releaseLog } = (await db.getUploadById(id))!;
    throw new Error(`Too long: ${releaseStatus} ${releaseMessage}\n${releaseLog}`);
  };
  const over = (u: Upload) => !['QUEUED', 'RUNNING', 'NEEDS_INPUT'].includes(u.releaseStatus ?? '');
  const NAME = (title: string) => `${title}.2001.1080P.AC3.ITA-TAG`;

  it('moves nothing until everything it needs is there', async () => {
    const id = await film('Early');
    const waits = (message: RegExp) => assert.rejects(release.confirm(id, flags('Early'), false, true), message);
    await waits(/lacks some of its keys/);
    const { saveIttup } = await import('./ittup.js');
    await saveIttup({ IMGBB_KEY: 'image-key' });
    await waits(/container is not running/);
    await stand.start();
    seesData = false;
    await waits(/does not see .*seeding/);
    seesData = true;
    await db.updateTorrentClient(client, { username: null, password: null, apiKey: 'api-key' });
    await waits(/only an API key/);
    await db.updateTorrentClient(client, { username: 'user', password: 'client-password', apiKey: null });
    assert.equal(fs.existsSync(at('rip', 'Early.mkv')), true);
    assert.deepEqual(fs.readdirSync(at('seeding')), []);
  });

  it('a film: moved into the seeding folder, uploaded, and found seeding in the client', async () => {
    const id = await film('Twice');
    const proposal = await release.proposal(id, true);
    assert.deepEqual([proposal.target, proposal.hasTrackerCommand, proposal.releaseDir], [{ name: 'qBittorrent', local: true }, true, at('seeding')]);
    await release.confirm(id, flags('Twice'), false, true);
    const target = at('seeding', NAME('Twice'), `${NAME('Twice')}.mkv`);
    assert.equal(fs.readFileSync(target, 'utf8'), 'film Twice');
    assert.equal(fs.existsSync(at('rip', 'Twice.mkv')), false);

    // A duplicate, settled from the page
    const asked = await until(id, (u) => u.releaseStatus === 'NEEDS_INPUT');
    assert.equal(JSON.parse(asked.releasePrompt!).kind, 'duplicate');
    await release.answer(id, 'C');
    const done = await until(id, over);
    assert.deepEqual([done.status, done.releaseStatus, done.releaseSeeding, done.localClientId, done.remotePath, done.remoteFound], ['COMPLETED', 'DONE', 'OK', client, target, true]);
    assert.equal(done.releaseTracker, 'ITT');
    assert.equal(stand.hashes().includes(done.releaseTorrentHash!), true);
    assert.deepEqual(stand.seen().args, ['-u', target]);
    assert.equal(stand.seen().client.QBIT_USER, 'user');
    // Nothing of the job stays, and no key was written in the data folder or kept
    assert.deepEqual(fs.readdirSync(at('.wayfinderr', 'ittup')), ['runner.alive']);
    for (const secret of [KEY, PID, 'client-password', 'image-key']) assert.equal(JSON.stringify({ ...done, size: '', progressBytes: '' }).includes(secret), false);
  });

  it('the id of the film answers the question about it', async () => {
    const id = await film('Unknown');
    await db.client.rip.create({ data: { downloadName: 'Unknown', sourcePath: 'Unknown', outputFile: at('rip', 'Unknown.mkv'), tmdbId: 238, status: 'DONE', contentType: 'BDMV', sourceType: 'FOLDER' } as never });
    await release.confirm(id, flags('Unknown'), false, true);
    const done = await until(id, over);
    assert.deepEqual([done.releaseStatus, done.tmdbId], ['DONE', 238]);
  });

  it('uploaded, but not in the client: it is said, and looked for again', async () => {
    const id = await film('Leaky.Alone');
    await release.confirm(id, flags('Leaky Alone'), false, true);
    const done = await until(id, over);
    assert.deepEqual([done.releaseStatus, done.releaseSeeding], ['DONE', 'MISSING']);
    for (const secret of [KEY, PID, 'client-password']) assert.equal(done.releaseLog!.includes(secret), false);
    fs.appendFileSync(path.join(stand.home, 'client.txt'), `${done.releaseTorrentHash}\n`);
    assert.equal((await release.checkSeeding(id)).releaseSeeding, 'OK');
  });

  it('a season pack: its episodes moved into one folder, uploaded and seeded together', async () => {
    const { packText, readPackFile, newPackFile } = await import('../pack.js');
    const files = ['S01E01', 'S01E02'].map((code) => {
      const file = at('webdl', `Serie ${code}.mkv`);
      fs.writeFileSync(file, `episode ${code}`);
      return readPackFile(newPackFile({ path: file, size: fs.statSync(file).size, code }), JSON.parse(MEDIA));
    });
    const { id } = await db.createUpload({ filename: 'Serie S01', filepath: files[0].path, size: BigInt(files.reduce((n, f) => n + f.size, 0)), status: 'PAUSED' });
    await db.updateUpload(id, { mediaInfo: MEDIA, packFiles: packText(files) });
    const name = 'Serie.S01.1080P.AC3.ITA-TAG';
    // As the series module does, from the template of the series
    release.setEpisodeName(async (upload) => (upload.id === id ? ({ name, missing: [] } as never) : null));
    await release.confirmEpisode(id, true);
    const done = await until(id, over);
    assert.deepEqual([done.status, done.releaseStatus, done.releaseSeeding, done.remotePath], ['COMPLETED', 'DONE', 'OK', at('seeding', name)]);
    assert.equal(fs.readdirSync(at('seeding', name)).length, 2);
    assert.deepEqual(fs.readdirSync(at('webdl')), []);
    assert.deepEqual(stand.seen().args, ['-f', at('seeding', name)]);
  });

  it('refused by the tracker: failed, and run again on the file where it is', async () => {
    const id = await film('Refused');
    await release.confirm(id, flags('Refused'), false, true);
    const done = await until(id, over);
    assert.deepEqual([done.releaseStatus, done.releaseSeeding], ['FAILED', null]);
    assert.match(done.releaseMessage!, /already been taken/);
    await release.rerun(id);
    assert.equal((await until(id, over)).releaseStatus, 'FAILED');
  });

  it('stopped while it runs', async () => {
    const id = await film('Slow');
    await release.confirm(id, flags('Slow'), false, true);
    await until(id, (u) => u.releaseStatus === 'RUNNING' && Boolean(u.releaseLog?.includes('Archive')));
    await release.stop(id);
    assert.equal((await until(id, over)).releaseStatus, 'CANCELLED');
    assert.deepEqual(fs.readdirSync(at('.wayfinderr', 'ittup')), ['runner.alive']);
  });

  it('a film of the same name is replaced only when it is said', async () => {
    fs.mkdirSync(at('seeding', NAME('Taken')));
    const there = at('seeding', NAME('Taken'), `${NAME('Taken')}.mkv`);
    fs.writeFileSync(there, 'another');
    const id = await film('Taken');
    await assert.rejects(release.confirm(id, flags('Taken'), false, true), { code: 'exists' });
    assert.equal(fs.readFileSync(there, 'utf8'), 'another');
    await release.confirm(id, flags('Taken'), true, true);
    assert.equal(fs.readFileSync(there, 'utf8'), 'film Taken');
    assert.equal((await until(id, over)).releaseStatus, 'DONE');
  });

  it('a file of the downloads is never moved', async () => {
    fs.writeFileSync(at('downloads', 'Kept.mkv'), 'kept');
    const { id } = await db.createUpload({ filename: 'Kept.mkv', filepath: at('downloads', 'Kept.mkv'), size: 4n, status: 'FAILED' });
    await db.updateUpload(id, { mediaInfo: MEDIA });
    await assert.rejects(release.confirm(id, flags('Kept'), false, true), /downloads folder/);
    assert.equal(fs.existsSync(at('downloads', 'Kept.mkv')), true);
  });

  it('where the films go: on a server until it is changed; here, each waits for its name', async () => {
    assert.equal(await destination.getDestination(), 'server');
    await destination.setDestination('local');
    const id = await film('Waits');
    await destination.filmReady.send(id, at('rip', 'Waits.mkv'));
    const waits = (await db.getUploadById(id))!;
    assert.deepEqual([waits.status, waits.releaseStatus, destination.waitsForName(waits)], ['PAUSED', 'CONFIRM', true]);
    assert.equal(fs.existsSync(at('rip', 'Waits.mkv')), true);
    await release.confirm(id, flags('Waits'), false, true);
    const done = await until(id, over);
    assert.deepEqual([done.status, done.releaseStatus, done.holdMessage], ['COMPLETED', 'DONE', null]);
    await destination.setDestination('server');
  });

  it('released over SSH before its client went over to ITTUP: found in the seeding folder by its path there', async () => {
    const folder = at('seeding', 'Before');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'Before.mkv'), 'film before');
    const { id } = await db.createUpload({ filename: 'Before.mkv', filepath: at('rip', 'Before.mkv'), size: 11n, status: 'COMPLETED' });
    await db.updateUpload(id, { localClientId: client, remotePath: '/mnt/host/seeding/Before/Before.mkv', releaseName: 'Before.mkv', releaseStatus: 'FAILED' });
    await release.rerun(id);
    const done = await until(id, over);
    assert.deepEqual([done.releaseStatus, done.remotePath], ['DONE', path.join(folder, 'Before.mkv')]);
  });
});
