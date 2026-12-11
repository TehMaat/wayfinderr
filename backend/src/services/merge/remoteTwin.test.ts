import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseName } from '../nameMatch.js';
import type { FilmTitles } from '../filmLookup.js';
import type { QbitTorrent } from '../qbittorrent.js';
import { decideHold, identity, rankTwins, type TwinCandidate, type TwinMatch } from './hold.js';
import {
  describeRemoteTwin,
  italianMismatch,
  parseRemoteTwin,
  pickMkv,
  remotePath,
  resolveRemoteTwin,
  sshMissing,
  type RemoteTwin,
} from './remoteTwin.js';
import { neededBytes, partPathOf, SPACE_MARGIN_BYTES, targetOf } from './twinFetch.js';

// A made-up film (issue #85): the Italian 1080p seeds on host A, the UHD arrives on host B
const LAGO: FilmTitles = { id: 4242, titles: ['notte sul lago ferro', 'nacht am eisensee'], year: 1998, label: 'Notte sul Lago Ferro (1998)' };

const twin = (patch: Partial<RemoteTwin> = {}): RemoteTwin => ({
  clientId: 'c1',
  clientName: 'Host A',
  hash: 'abc',
  torrent: 'Lago.Ferro.1998.1080p.REMUX-NOI',
  filename: 'Lago.Ferro.1998.1080p.REMUX-NOI/Lago.Ferro.1998.1080p.REMUX-NOI.mkv',
  path: '/home/seed/downloads/Lago.Ferro.1998.1080p.REMUX-NOI/Lago.Ferro.1998.1080p.REMUX-NOI.mkv',
  size: String(32 * 1024 ** 3),
  hasItalianAudio: true,
  fetchable: true,
  reason: null,
  ...patch,
});

test('pickMkv: the biggest MKV of the torrent, samples left out; none for a disc image', () => {
  const files = [
    { name: 'Film/Sample/film-sample.mkv', size: 900, progress: 1 },
    { name: 'Film/film.mkv', size: 500, progress: 1 },
    { name: 'Film/extras.mkv', size: 100, progress: 1 },
    { name: 'Film/film.nfo', size: 1, progress: 1 },
  ];
  assert.equal(pickMkv(files)?.name, 'Film/film.mkv');
  assert.equal(pickMkv([{ name: 'Film/BDMV/STREAM/00001.m2ts', size: 9, progress: 1 }]), null);
  assert.equal(pickMkv([{ name: 'Film.iso', size: 9, progress: 1 }]), null);
});

test('remotePath: the downloads folder of a qBittorrent in a container, mapped to the same folder over SSH', () => {
  const mapped = { qbitDir: '/downloads/', sshDir: '/home/seed/downloads' };
  assert.equal(remotePath('/downloads/films', 'Film/film.mkv', mapped), '/home/seed/downloads/films/Film/film.mkv');
  assert.equal(remotePath('/downloadsX', 'film.mkv', mapped), '/downloadsX/film.mkv');
  assert.equal(remotePath('/data/torrents', 'Film/film.mkv', { qbitDir: null, sshDir: null }), '/data/torrents/Film/film.mkv');
  assert.equal(remotePath('D:\\\\torrents', 'Film\\\\film.mkv', { qbitDir: null, sshDir: null }), 'D:/torrents/Film/film.mkv');
});

test('describeRemoteTwin: the file, where it seeds, its Italian audio and whether it can be fetched', () => {
  assert.equal(
    describeRemoteTwin(twin()),
    'the file "Lago.Ferro.1998.1080p.REMUX-NOI.mkv" (with Italian audio, 32.0 GB), seeding as "Lago.Ferro.1998.1080p.REMUX-NOI" in Host A, on another machine: it can be fetched to pair it (Fetch twin…)'
  );
  assert.match(describeRemoteTwin(twin({ fetchable: false, hasItalianAudio: null, reason: 'still downloading (40%)' })), /\(32\.0 GB\).*cannot be fetched: still downloading \(40%\)$/);
  assert.match(describeRemoteTwin(twin({ filename: null, size: null })), /^the torrent "Lago\.Ferro/);
  assert.match(describeRemoteTwin(twin({ fetchedPath: '/watch/x.mkv' })), /: fetched into the watch folder$/);
});

test('italianMismatch: a pair needs one file with Italian audio and one without', () => {
  assert.equal(italianMismatch(false, true), null);
  assert.equal(italianMismatch(true, false), null);
  assert.equal(italianMismatch(false, null), null);
  assert.equal(italianMismatch(false, false), 'it has no Italian audio either');
  assert.equal(italianMismatch(true, true), 'it has Italian audio too: no merge needed');
});

test('sshMissing and parseRemoteTwin', () => {
  assert.deepEqual(sshMissing({ sshHost: null, sshUsername: 'seed' }), ['SSH host']);
  assert.deepEqual(sshMissing({ sshHost: 'host-a.example.invalid', sshUsername: 'seed' }), []);
  assert.deepEqual(parseRemoteTwin(JSON.stringify(twin())), twin());
  assert.equal(parseRemoteTwin('{"x":1}'), null);
  assert.equal(parseRemoteTwin('not json'), null);
  assert.equal(parseRemoteTwin(null), null);
});

const torrent = (patch: Partial<QbitTorrent> = {}): QbitTorrent => ({
  hash: 'ABC',
  name: 'Lago.Ferro.1998.1080p.REMUX-NOI',
  category: '',
  tags: '',
  content_path: '',
  save_path: '/downloads',
  progress: 1,
  state: 'uploading',
  size: 10,
  completion_on: 0,
  tracker: '',
  ...patch,
});
const client = (patch = {}) =>
  ({ id: 'c1', name: 'Host A', sshHost: null, sshUsername: null, sshPort: 22, sshPassword: null, qbitDir: '/downloads', sshDir: '/srv/dl', ...patch }) as never;

test('resolveRemoteTwin: what is known without SSH, and why it cannot be fetched', async () => {
  const files = [{ name: 'Lago/Lago.mkv', size: 10, progress: 1 }];
  const noSsh = await resolveRemoteTwin(client(), torrent(), async () => files, false);
  assert.equal(noSsh.fetchable, false);
  assert.equal(noSsh.hash, 'abc');
  assert.equal(noSsh.path, '/srv/dl/Lago/Lago.mkv');
  assert.equal(noSsh.reason, 'the client has no SSH login (SSH host, SSH username)');
  const downloading = await resolveRemoteTwin(client(), torrent({ progress: 0.4 }), async () => files, false);
  assert.equal(downloading.reason, 'still downloading (40%)');
  const disc = await resolveRemoteTwin(client(), torrent(), async () => [{ name: 'Lago/BDMV/index.bdmv', size: 1, progress: 1 }], false);
  assert.match(disc.reason!, /^no MKV in the torrent/);
  const unreachable = await resolveRemoteTwin(client(), torrent(), async () => Promise.reject(new Error('ECONNREFUSED')), false);
  assert.match(unreachable.reason!, /^its files could not be listed/);
});

const candidate = (name: string, film: FilmTitles | null, remote?: RemoteTwin): TwinCandidate => ({
  ...identity([parseName(name)], film),
  source: 'torrent',
  label: name,
  where: remote ? 'Host A' : 'qBittorrent',
  ...(remote ? { remote: { client: client(), torrent: torrent(), twin: remote } } : {}),
});
const match = (c: TwinCandidate): TwinMatch => ({ candidate: c, certain: true, score: 100 });

test('a twin on another machine: named in the hold message, kept for the fetch', () => {
  const remote = match(candidate('Lago.Ferro.1998.1080p.REMUX-NOI', LAGO, twin()));
  const decision = decideHold(false, [remote]);
  assert.equal(decision?.kind, 'NO_ITALIAN');
  assert.match(decision!.message, /Its twin may be the file "Lago\.Ferro\.1998\.1080p\.REMUX-NOI\.mkv" .* in Host A, on another machine: it can be fetched/);
  assert.deepEqual(decision?.twin, twin());
});

test('a twin on this machine goes before one on another machine', () => {
  const remote = match(candidate('Lago.Ferro.1998.1080p.REMUX-NOI', LAGO, twin()));
  const local = match(candidate('Notte.sul.Lago.Ferro.1998.1080p', LAGO));
  assert.equal(rankTwins([remote, local])[0], local);
  assert.equal(decideHold(false, [remote, local])?.twin, undefined);
});

test('the copy: its name in the watch folder, its hidden part file, the space it needs', () => {
  assert.equal(targetOf(twin(), '/watch'), '/watch/Lago.Ferro.1998.1080p.REMUX-NOI.mkv');
  assert.equal(targetOf(twin({ filename: '../../etc/passwd' }), '/watch'), null);
  assert.equal(targetOf(twin({ filename: null }), '/watch'), null);
  assert.equal(partPathOf('/watch/film.mkv'), '/watch/.film.mkv.part');
  const margin = BigInt(SPACE_MARGIN_BYTES);
  assert.equal(neededBytes(100n, 0n), 100n + margin);
  assert.equal(neededBytes(100n, 40n), 60n + margin);
  assert.equal(neededBytes(100n, 120n), margin);
});
