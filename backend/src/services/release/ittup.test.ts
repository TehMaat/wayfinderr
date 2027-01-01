// ITTUP in its container (issue #285): its configuration, its jobs, and the runner that does them
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../../config/index.js';
import { answerJob, cancelJob, clearJob, hasJob, importIttup, IttupError, ittupView, jobAlive, jobLog, prepareIttup, saveIttup, submitJob } from './ittup.js';
import { ittupStand, KEY, PID, Stand } from './ittupStand.fixture.js';
import { exitCode } from './output.js';
import { seedingOf, stateOf } from './seedingCheck.js';
import { connectHere } from './thisMachine.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-ittup-'));
const stand: Stand = ittupStand(dir);
const saved = { data: config.DATA_DIR, work: config.RIP.WORK_DIR, seeding: config.MERGE.SEEDING_DIR, downloads: config.RIP.SOURCE_DIR, home: config.ITTUP.CONFIG_DIR, tmdb: config.RIP.TMDB_API_KEY };
const file = path.join(stand.home, 'ittup_config', 'ittup.json');
const stored = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const CLIENT = { url: 'http://host.docker.internal:8080/', username: 'user', password: 'client-password' };
const refused = (message: RegExp) => (error: Error) => error instanceof IttupError && message.test(error.message);

before(() => {
  config.DATA_DIR = stand.data;
  config.RIP.WORK_DIR = path.join(stand.data, '.wayfinderr');
  config.MERGE.SEEDING_DIR = path.join(stand.data, 'seeding');
  config.RIP.SOURCE_DIR = path.join(stand.data, 'downloads');
  config.ITTUP.CONFIG_DIR = stand.home;
  config.RIP.TMDB_API_KEY = undefined;
  for (const name of ['seeding', 'downloads', 'rip']) fs.mkdirSync(path.join(stand.data, name));
});
after(async () => {
  await stand.stop();
  config.DATA_DIR = saved.data;
  config.RIP.WORK_DIR = saved.work;
  config.MERGE.SEEDING_DIR = saved.seeding;
  config.RIP.SOURCE_DIR = saved.downloads;
  config.ITTUP.CONFIG_DIR = saved.home;
  config.RIP.TMDB_API_KEY = saved.tmdb;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the configuration', () => {
  beforeEach(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));

  it('starts with every key to set, and never gives one back', async () => {
    const empty = await ittupView();
    assert.equal(empty.available, true);
    assert.deepEqual(empty.missing, ['ITT_APIKEY', 'ITT_PID', 'TMDB_APIKEY', 'TVDB_APIKEY', 'IMAGE_HOST']);
    assert.deepEqual([empty.options.TAG, empty.options.NUMBER_OF_SCREENSHOTS, empty.options.ANON], ['ADDED TORRENTS', 4, false]);

    await saveIttup({ ITT_APIKEY: ` ${KEY} `, ITT_PID: PID, TMDB_APIKEY: 'tmdb-key', TVDB_APIKEY: 'tvdb-key', IMGBB_KEY: 'image-key', ANON: true, TAG: 'mine' });
    const view = await ittupView();
    assert.deepEqual(view.missing, []);
    assert.deepEqual([view.options.ITT_APIKEY, view.options.LENSDUMP_KEY, view.options.ANON, view.options.TAG], [true, false, true, 'mine']);
    for (const secret of [KEY, PID, 'tmdb-key', 'image-key']) assert.equal(JSON.stringify(view).includes(secret), false);
    assert.equal(stored().tracker_config.ITT_APIKEY, KEY);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });

  it('keeps a key left blank, removes one with null, and refuses what ITTUP would', async () => {
    await saveIttup({ ITT_APIKEY: KEY, ITT_PID: PID });
    await saveIttup({ ITT_APIKEY: '', ITT_PID: null });
    assert.deepEqual([stored().tracker_config.ITT_APIKEY, stored().tracker_config.ITT_PID], [KEY, 'no_key']);
    await assert.rejects(saveIttup({ ITT_PID: 'two words' }), refused(/not a valid key/));
    await assert.rejects(saveIttup({ NUMBER_OF_SCREENSHOTS: 40 }), refused(/2 to 10/));
    await assert.rejects(saveIttup({ TAG: ' ' }), refused(/TAG/));
  });

  it('takes an ittup.json from elsewhere, and leaves alone what it does not know', async () => {
    await importIttup(JSON.stringify({ tracker_config: { itt_apikey: KEY }, user_preferences: { MY_SIGN: 'hello', TORRENT_ARCHIVE_PATH: '/home/someone/archive', RENAME_FILES: 'True' }, other: {} }));
    await prepareIttup(CLIENT);
    const data = stored();
    assert.deepEqual([data.tracker_config.ITT_APIKEY, data.user_preferences.MY_SIGN, data.other], [KEY, 'hello', undefined]);
    // What only makes sense here
    assert.deepEqual([data.user_preferences.TORRENT_ARCHIVE_PATH, data.user_preferences.RENAME_FILES], ['no_path', 'False']);
    assert.deepEqual(
      [data.torrent_client_config.QBIT_HOST, data.torrent_client_config.QBIT_PORT, data.torrent_client_config.QBIT_USER, data.torrent_client_config.QBIT_PASS],
      ['http://host.docker.internal:8080', '', 'user', 'client-password']
    );
    for (const text of ['{"a": "my-secret"', '[]', '{"a": {}}']) {
      await assert.rejects(importIttup(text), (error: Error) => refused(/ittup\.json is not/)(error) && !error.message.includes('my-secret'));
    }
  });

  it("uses Wayfinderr's TMDB key when it is one ITTUP can use, until it has its own", async () => {
    config.RIP.TMDB_API_KEY = '0123456789abcdef0123456789abcdef';
    await saveIttup({ ITT_APIKEY: KEY });
    assert.equal((await ittupView()).sharedTmdb, true);
    await prepareIttup(CLIENT);
    assert.equal(stored().tracker_config.TMDB_APIKEY, config.RIP.TMDB_API_KEY);
    config.RIP.TMDB_API_KEY = 'eyJhbGciOi.read.access-token';
    await saveIttup({ TMDB_APIKEY: null });
    assert.deepEqual((await ittupView()).missing, ['ITT_PID', 'TMDB_APIKEY', 'TVDB_APIKEY', 'IMAGE_HOST']);
    config.RIP.TMDB_API_KEY = undefined;
  });

  it('says it when the volume is not mounted', async () => {
    config.ITTUP.CONFIG_DIR = path.join(dir, 'nowhere');
    assert.equal((await ittupView()).available, false);
    await assert.rejects(saveIttup({ ITT_PID: PID }), refused(/is not mounted/));
    config.ITTUP.CONFIG_DIR = stand.home;
  });
});

describe('the runner', { timeout: 60_000 }, () => {
  const film = (name: string, folder = 'seeding') => {
    const target = path.join(stand.data, folder, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `film ${name}`);
    return target;
  };
  const log = (id: string) => (fs.existsSync(jobLog(id)) ? fs.readFileSync(jobLog(id), 'utf8') : '');
  const until = async (check: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 400; i++) {
      if (await check()) return;
      await sleep(25);
    }
    throw new Error('Too long');
  };
  const ended = (id: string) => until(() => exitCode(log(id)) !== null);

  before(async () => {
    await saveIttup({ ITT_APIKEY: KEY, ITT_PID: PID, TMDB_APIKEY: 'tmdb-key', IMGBB_KEY: 'image-key' });
    await prepareIttup(CLIENT);
    await stand.start();
  });

  it('uploads a file and a pack, each with its own option', async () => {
    const target = film('Film/Film.mkv');
    await submitJob('one', target, false);
    await ended('one');
    assert.equal(exitCode(log('one')), 0);
    assert.deepEqual(stand.seen().args, ['-u', target]);
    film('Pack/Pack.S01E01.mkv');
    await submitJob('two', path.join(stand.data, 'seeding', 'Pack'), true);
    await ended('two');
    assert.deepEqual(stand.seen().args, ['-f', path.join(stand.data, 'seeding', 'Pack')]);
    // Over, but still there until it is read: Wayfinderr may be starting again
    assert.deepEqual([await hasJob('two'), await jobAlive('two')], [true, false]);
    await clearJob('two');
    assert.equal(await hasJob('two'), false);
  });

  it('writes no key in the log, whole, wrapped or in two pieces', async () => {
    await submitJob('leaky', film('Leaky/Leaky.mkv'), false);
    await ended('leaky');
    const text = log('leaky');
    for (const secret of [KEY, PID, 'client-password', 'aaaabbbbccccdddd', KEY.slice(9), PID.slice(12)]) assert.equal(text.includes(secret), false, secret);
    assert.match(text, /wrong key \[redacted\]\nwrapped \[redacted\]\nhttps:\/\/tracker\.example\.org\/announce\/\[redacted\] password \[redacted\]/);
  });

  it('gives the answers in their order', async () => {
    await submitJob('asks', film('Unknown.Twice/Unknown.Twice.mkv'), false);
    await until(() => log('asks').endsWith('(0=skip)->'));
    assert.equal(await jobAlive('asks'), true);
    await answerJob('asks', '238');
    await answerJob('asks', 'c');
    await ended('asks');
    assert.match(log('asks'), /'TMDB ID'\.+ 238[\s\S]*TORRENT UPLOADED/);
  });

  it('stops ITTUP as Ctrl-C does, and takes back a job not started', async () => {
    await submitJob('slow', film('Slow/Slow.mkv'), false);
    await until(() => log('slow').includes('Archive'));
    await submitJob('waiting', film('Film/Film.mkv'), false);
    await cancelJob('waiting');
    await cancelJob('slow');
    await ended('slow');
    assert.match(log('slow'), /Operation cancelled/);
    assert.deepEqual([await jobAlive('waiting'), log('waiting')], [false, '']);
    await clearJob('waiting');
  });

  it('refuses a path outside the data folder, or that is not there', async () => {
    fs.writeFileSync(path.join(dir, 'outside.mkv'), 'x');
    for (const [id, target] of [['out', path.join(dir, 'outside.mkv')], ['gone', path.join(stand.data, 'seeding', 'gone.mkv')]]) {
      await submitJob(id, target, false);
      await ended(id);
      assert.equal(exitCode(log(id)), 2);
    }
    assert.match(log('out'), /Invalid path/);
    assert.match(log('gone'), /Path not found/);
  });

  it('never starts again by itself a job its container left in the middle', async () => {
    await submitJob('cut', film('Slow/Slow.mkv'), false);
    await until(() => log('cut').includes('Archive'));
    await stand.stop('SIGKILL');
    assert.equal(exitCode(log('cut')), null);
    await stand.start();
    await ended('cut');
    assert.equal(exitCode(log('cut')), 143);
    assert.match(log('cut'), /may have reached the tracker/);
  });
});

test('this machine as one to release on: files moved into the seeding folder, never in the downloads', async () => {
  const { sftp, ssh, home } = connectHere(stand.home);
  const call = <T>(fn: (cb: (error: unknown, result?: unknown) => void) => void) => new Promise<T>((resolve, reject) => fn((error, result) => (error ? reject(error) : resolve(result as T))));
  const at = (...parts: string[]) => path.join(stand.data, ...parts);
  fs.writeFileSync(at('rip', 'a.mkv'), 'abc');
  fs.writeFileSync(at('downloads', 'd.mkv'), 'abc');
  await call((cb) => sftp.mkdir(at('seeding', 'A'), cb as never));
  await call((cb) => sftp.rename(at('rip', 'a.mkv'), at('seeding', 'A', "it's a.mkv"), cb as never));
  assert.equal((await call<{ size: number }>((cb) => sftp.stat(at('seeding', 'A', "it's a.mkv"), cb as never))).size, 3);
  await assert.rejects(call((cb) => sftp.rename(at('downloads', 'd.mkv'), at('seeding', 'A', 'd.mkv'), cb as never)), /downloads folder/);
  await assert.rejects(call((cb) => sftp.unlink(at('downloads', 'd.mkv'), cb as never)), /downloads folder/);
  // As SFTP says it
  await assert.rejects(call((cb) => sftp.stat(at('nothing'), cb as never)), { code: 2 });
  const listed = await new Promise<string>((resolve) => {
    ssh.exec(`find '${at('seeding', 'A')}' -type f -size 3c`, (_, stream) => {
      let out = '';
      stream.on('data', (data: Buffer) => (out += data.toString()));
      stream.on('close', () => resolve(out.trim()));
    });
  });
  assert.equal(listed, at('seeding', 'A', "it's a.mkv"));
  assert.equal(home, stand.home);
});

test('whether a release is seeding', async () => {
  const torrent = (state: string, progress = 1) => ({ state, progress });
  assert.deepEqual(
    [null, torrent('stalledUP'), torrent('uploading'), torrent('stoppedUP'), torrent('pausedUP'), torrent('missingFiles'), torrent('downloading', 0), torrent('checkingUP', 0.3)].map(stateOf),
    ['MISSING', 'OK', 'OK', 'STOPPED', 'STOPPED', 'NO_FILES', 'NO_FILES', null]
  );
  // Added a moment after the upload
  const answers = [null, torrent('checkingUP'), torrent('stalledUP')];
  const client = { getTorrent: async () => answers.shift() as never };
  assert.equal(await seedingOf(client, 'AA', 5, 1), 'OK');
  assert.equal(await seedingOf({ getTorrent: async () => null }, 'aa', 2, 1), 'MISSING');
  assert.equal(await seedingOf({ getTorrent: async () => Promise.reject(new Error('no')) }, 'aa', 2, 1), 'UNKNOWN');
});
