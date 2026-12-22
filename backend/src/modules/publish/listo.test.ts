// The plan on ListO (issue #234): what is sent, and the list that follows the plan
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { ReleaseAnalysis } from '../../services/release/name.js';
import type { MediaInfo } from '../../types/index.js';
import { codecOfName, detailsOf, filmStatus, PlannedSeries, rangeOfName, seriesItems } from './listoMap.js';
import { differences, ListoService } from './listoService.js';
import { PlanError, PlanStore } from './plan.js';
import { saveTracker } from './planData.js';

const analysis = (codec: string, resolution: string, hdr: string | null = null, dv = false) =>
  ({ video: { codec, resolution, hdr, dv, width: 0, height: 0, dvProfile: null } }) as ReleaseAnalysis;

test('listo: the status of a film', () => {
  assert.deepEqual(
    [
      ['todo', null],
      ['todo', 'UPLOADING'],
      ['doing', null],
      ['downloaded', 'HELD'],
      ['downloaded', 'COMPLETED'],
      ['done', 'COMPLETED'],
      ['done', null],
      ['dropped', 'COMPLETED'],
    ].map(([s, u]) => filmStatus(s!, u)),
    ['todo', 'wip', 'wip', 'wip', 'ready', 'done', 'done', null]
  );
});

test('listo: the dynamic range and the codec a name says', () => {
  const ranges: [string, string][] = [
    ['Lantern.Bay.2019.2160p.BluRay.Remux.HEVC.DV.HDR.TrueHD-GRP', 'dv_hdr10'],
    ['Lantern.Bay.2019.2160p.WEB-DL.DV.HDR10+.H.265-GRP', 'dv_hdr10plus'],
    ['Lantern.Bay.2019.2160p.WEB-DL.DV.HDR10P.H.265-GRP', 'dv_hdr10plus'],
    ['Lantern.Bay.2019.2160p.WEB-DL.HDR10+.H.265-GRP', 'hdr10plus'],
    ['Lantern.Bay.2019.2160p.WEB-DL.HDR.H.265-GRP', 'hdr10'],
    ['Lantern.Bay.2019.2160p.WEB-DL.HDR10.H.265-GRP', 'hdr10'],
    ['Lantern.Bay.2019.2160p.WEB-DL.HLG.H.265-GRP', 'hlg'],
    ['Lantern.Bay.2019.2160p.WEB-DL.DV.H.265-GRP', 'dv'],
    ['Lantern.Bay.2019.2160p.WEB-DL.SDR.H.265-GRP', 'sdr'],
    ['Lantern.Bay.2019.1080p.WEB-DL.H.264-GRP', ''],
  ];
  for (const [name, want] of ranges) assert.equal(rangeOfName(name), want, name);
  const codecs = ['x265', 'x264', 'H.265', 'H264', 'HEVC', 'AVC', 'AV1', 'VP9', 'VC-1', 'MPEG-2', 'DDP5.1'];
  assert.deepEqual(codecs.map((c) => codecOfName(`Lantern.Bay.2019.1080p.${c}-GRP`)), ['x265', 'x264', 'h265', 'h264', 'hevc', 'avc', 'av1', 'vp9', 'vc1', 'mpeg2', '']);
});

test('listo: the details of a release, only those known', () => {
  assert.deepEqual(detailsOf({ names: [] }), {});
  // Only the .torrent: what its name says; "BluRay" alone may be an encode
  assert.deepEqual(detailsOf({ names: ['Lantern.Bay.2019.1080p.BluRay.x264-GRP'] }), { resolution: '1080p', video_codec: 'x264' });
  assert.deepEqual(detailsOf({ names: ['Lantern.Bay.2019.1080p.WEBRip.x264-GRP'] }), { resolution: '1080p', video_codec: 'x264' });
  assert.deepEqual(detailsOf({ names: ['Lantern.Bay.2019.2160p.COMPLETE.UHD.BLURAY-GRP'], made: 'remux' }), { resolution: '2160p', source: 'remux' });
  // An episode: its name says nothing, its file everything
  assert.deepEqual(detailsOf({ names: ['Il Faro Spento_S01E01_Nebbia.Disney+.mkv'], analysis: analysis('HEVC', '2160P', 'HDR10', true), made: 'webdl' }), {
    resolution: '2160p',
    dynamic_range: 'dv_hdr10',
    source: 'webdl',
    video_codec: 'h265',
  });
  assert.deepEqual(detailsOf({ names: ['film.mkv'], analysis: analysis('H264', '1080P'), made: 'remux' }), { resolution: '1080p', dynamic_range: 'sdr', source: 'remux', video_codec: 'avc' });
  // On the tracker: what it says wins, also a type ListO does not have
  assert.deepEqual(detailsOf({ names: ['Lantern Bay 2019 2160p Remux HEVC HDR'], type: 'Remux', resolution: '2160p' }), {
    resolution: '2160p',
    dynamic_range: 'hdr10',
    source: 'remux',
    video_codec: 'hevc',
  });
  assert.deepEqual(detailsOf({ names: ['Lantern Bay 2019 1080p x264'], type: 'Encode', resolution: '1080p', made: 'remux' }), { resolution: '1080p', video_codec: 'x264' });
  // A resolution ListO does not know
  assert.deepEqual(detailsOf({ names: ['Lantern Bay'], resolution: '4320p' }), {});
});

test('listo: the entries of a series', () => {
  const up = (id: string) => ({ id, status: '', progress: 0, releaseStatus: null, releaseName: null });
  const series: PlannedSeries = {
    tmdbId: 101,
    title: 'Il Faro Spento',
    seasons: [
      {
        season: 1,
        method: 'single',
        pack: null,
        episodes: [
          { episode: 1, state: 'released', upload: up('a') },
          { episode: 2, state: 'uploaded', upload: up('b') },
          { episode: 3, state: 'waiting', upload: null },
          { episode: 4, state: 'missing', upload: null },
          { episode: 5, state: 'gone', upload: null },
        ],
      },
      { season: 2, method: 'pack', pack: { state: 'working', upload: up('p') }, episodes: [{ episode: 1, state: 'working', upload: up('p') }] },
      // Files that wait for their pack: nothing is sent yet
      { season: 3, method: 'pack', pack: null, episodes: [{ episode: 1, state: 'waiting', upload: null }] },
    ],
  };
  const items = seriesItems(series, () => ({ source: 'webdl' }));
  assert.deepEqual(
    items.map((i) => [i.mediaType, i.season, i.episode, i.values]),
    [
      ['tv', null, null, { status: 'wip' }],
      ['episode', 1, 1, { status: 'done', source: 'webdl' }],
      ['episode', 1, 2, { status: 'ready', source: 'webdl' }],
      ['episode', 1, 3, { status: 'wip' }],
      ['season', 2, null, { status: 'wip', source: 'webdl' }],
    ]
  );
  assert.deepEqual(seriesItems({ ...series, seasons: [] }, () => ({})).map((i) => i.values), [{ status: 'todo' }]);
  assert.deepEqual(differences({ status: 'done', source: 'remux' }, { status: 'wip', source: 'remux', resolution: '1080p' }), { status: 'done' });
});

/** ListO as its OpenAPI describes it: unknown fields and values are refused. */
class FakeListo {
  entries = new Map<number, Record<string, unknown>>();
  calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  users: Record<string, { id: number; username: string }> = { 'listo_uno': { id: 7, username: 'faro' }, 'listo_due': { id: 8, username: 'molo' } };
  fail: { status: number; body?: unknown } | 'network' | null = null;
  private next = 100;

  private static ENUMS: Record<string, string[]> = {
    media_type: ['movie', 'tv', 'season', 'episode'],
    status: ['todo', 'wip', 'ready', 'done'],
    resolution: ['480p', '576p', '720p', '1080p', '2160p'],
    dynamic_range: ['sdr', 'hdr10', 'hdr10plus', 'hlg', 'dv', 'dv_hdr10', 'dv_hdr10plus'],
    source: ['webdl', 'remux'],
    video_codec: ['avc', 'h264', 'x264', 'hevc', 'h265', 'x265', 'av1', 'vp9', 'vc1', 'mpeg2'],
  };

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method!;
    const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null;
    this.calls.push({ method, path: url.pathname, body });
    const answer = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (this.fail === 'network') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    if (this.fail) return answer(this.fail.status, this.fail.body ?? { detail: 'no' });
    const user = this.users[(init.headers as Record<string, string>).authorization.replace('Bearer ', '')];
    if (!user) return answer(401, { detail: 'Non autenticato' });
    if (url.pathname === '/api/me') return answer(200, { ...user, discord_id: '1', avatar: null, created_at: '' });
    const numbers = method === 'POST' ? ['tmdb_id', 'season_number', 'episode_number'] : [];
    for (const [k, v] of Object.entries(body ?? {})) {
      const known = k === 'media_type' && method !== 'POST' ? undefined : FakeListo.ENUMS[k];
      if (known ? !known.includes(v as string) : !(numbers.includes(k) && Number.isInteger(v))) return answer(422, { detail: [{ loc: ['body', k], msg: 'invalid', type: 'enum' }] });
    }
    if (method === 'POST') {
      if (body!.tmdb_id === 404) return answer(422, { detail: 'Contenuto non trovato su TMDB' });
      const same = [...this.entries].find(([, e]) => e.user === user.id && ['media_type', 'tmdb_id', 'season_number', 'episode_number'].every((k) => e[k] === body![k]));
      if (same) return answer(409, { detail: { message: 'already', entry_id: same[0] } });
      const id = this.next++;
      this.entries.set(id, { user: user.id, ...body });
      return answer(201, { id, ...body });
    }
    const id = Number(url.pathname.split('/').pop());
    const entry = this.entries.get(id);
    if (!entry) return answer(404, { detail: 'no' });
    if (entry.user !== user.id) return answer(403, { detail: 'no' });
    Object.assign(entry, body);
    return answer(200, { id, ...entry });
  }) as unknown as typeof fetch;

  of(tmdbId: number) {
    return [...this.entries.values()].filter((e) => e.tmdb_id === tmdbId);
  }
}

describe('listo: the lists follow the plan', () => {
  let dir: string;
  let prisma: PrismaClient;
  let store: PlanStore;
  let listo: FakeListo;
  let service: ListoService;
  let env: NodeJS.ProcessEnv;
  let series: PlannedSeries[];

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-listo-'));
    const url = `file:${path.join(dir, 'test.db')}`;
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '../../..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url } } });
    store = new PlanStore(prisma);
  });
  after(async () => {
    await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await prisma.user.deleteMany();
    await prisma.publishPlanEntry.deleteMany();
    await prisma.publishSeries.deleteMany();
    await prisma.upload.deleteMany();
    await prisma.sourceTorrent.deleteMany();
    for (const id of ['anna', 'bruno']) await prisma.user.create({ data: { id, username: id, passwordHash: 'x', apiKey: id } });
    listo = new FakeListo();
    series = [];
    env = { LISTO_URL: 'https://list.example.org' };
    // The changes are sent only when the test asks
    service = new ListoService(prisma, { series: async () => series }, env, listo.fetch, 3_600_000);
  });

  const film = (tmdbId: number, addedById?: string) =>
    store.add({ tmdbId, imdbId: 0, title: `Film ${tmdbId}`, originalTitle: '', releaseDate: '2019-01-01', posterPath: '' }, { addedById });
  const MEDIA = {
    videoTracks: [{ codec: 'hevc', width: 3840, height: 2160, hdr: 'HDR10' }],
    audioTracks: [],
    subtitles: [],
    hasItalianAudio: true,
    hasItalianSubtitles: false,
  } as unknown as MediaInfo;

  it('connects with a good token only, and never shows it', async () => {
    await assert.rejects(service.connect('anna', ' '), PlanError);
    await assert.rejects(service.connect('anna', 'a\nb'), PlanError);
    await assert.rejects(service.connect('anna', 'listo_no'), /refused the token/);
    assert.equal((await service.view('anna')).connected, false);
    const view = await service.connect('anna', ' listo_uno ');
    assert.deepEqual([view.connected, view.username, view.error], [true, 'faro', '']);
    assert.equal(JSON.stringify(view).includes('listo_uno'), false);
    assert.equal((await service.test('anna')).username, 'faro');
    // From compose with a slash at the end: the same address
    env.LISTO_URL = 'https://list.example.org/';
    assert.equal((await service.test('anna')).url, 'https://list.example.org');
    assert.ok(listo.calls.every((c) => c.path === '/api/me'));
    await assert.rejects(service.test('bruno'), /Connect ListO first/);

    env.LISTO_URL = '';
    await assert.rejects(service.connect('bruno', 'listo_due'), /administrator/);
  });

  it('sends each film to the list of who added it, and follows it to the tracker', async () => {
    await service.connect('anna', 'listo_uno');
    await service.connect('bruno', 'listo_due');
    const e = await film(1, 'anna');
    await film(2, 'bruno');
    await film(3);
    await service.sync();
    assert.deepEqual(listo.of(1), [{ user: 7, media_type: 'movie', tmdb_id: 1, status: 'todo' }]);
    assert.equal(listo.of(2)[0].user, 8);
    assert.equal(listo.of(3).length, 0);

    // Nothing changed: nothing is sent
    listo.calls = [];
    await service.sync();
    assert.equal(listo.calls.length, 0);

    // Its .torrent, then its rip on the server
    await prisma.sourceTorrent.create({ data: { infoHash: 'aa', name: 'Film.1.2019.2160p.COMPLETE.UHD.BLURAY-GRP', fileName: 'a.torrent', size: 1n, tracker: 'tracker.example.org', data: Buffer.from('x') } });
    await store.setTorrent(e.id, 1, 'aa');
    await store.update(e.id, { status: 'doing' });
    await service.sync();
    assert.deepEqual(listo.of(1)[0], { user: 7, media_type: 'movie', tmdb_id: 1, status: 'wip', resolution: '2160p' });
    await prisma.rip.create({ data: { downloadName: 'Film.1.2019.2160p.COMPLETE.UHD.BLURAY-GRP', status: 'DONE', sourcePath: 'film-1', sourceType: 'BDMV' } });
    await prisma.upload.create({ data: { filename: 'Film 1 (2019).mkv', filepath: '/a.mkv', size: 1n, torrentHash: 'AA', status: 'COMPLETED', mediaInfo: JSON.stringify(MEDIA) } });
    await service.sync();
    assert.deepEqual([listo.of(1)[0].status, listo.of(1)[0].source, listo.of(1)[0].dynamic_range, listo.of(1)[0].video_codec], ['ready', 'remux', 'hdr10', 'hevc']);

    // By hand on ListO: it stays while the plan has nothing new about that field
    listo.of(1)[0].video_codec = 'av1';
    await saveTracker(prisma, [{ id: 55, name: 'Film 1 2019 2160p UHD BluRay Remux DV HDR HEVC', category: 'Movie', type: 'Remux', resolution: '2160p', tmdbId: 1, imdbId: 0, tvdbId: 0, personalRelease: true, createdAt: '2030-01-01T00:00:00Z', detailsLink: '' }]);
    await store.complete(e.id, 55);
    listo.calls = [];
    await service.sync();
    // The file has no Dolby Vision, whatever the name on the tracker says: only the status is new
    assert.deepEqual(listo.calls.map((c) => [c.method, c.body]), [['PATCH', { status: 'done' }]]);
    assert.equal(listo.of(1)[0].video_codec, 'av1');
  });

  it('of a merge: the details of the video, ready once the merged file is on the server', async () => {
    await service.connect('anna', 'listo_uno');
    const e = await film(1, 'anna');
    for (const [infoHash, name, label] of [['aa', 'Film.1.2019.1080p.BluRay.Remux.AVC-GRP', 'ITA'], ['bb', 'Film.1.2019.2160p.WEB-DL.DV.HDR.H.265-GRP', 'video']]) {
      await prisma.sourceTorrent.create({ data: { infoHash, name, label, fileName: 'a.torrent', size: 1n, tracker: 'tracker.example.org', data: Buffer.from('x') } });
      await store.setTorrent(e.id, infoHash === 'aa' ? 1 : 2, infoHash);
    }
    await store.update(e.id, { status: 'downloaded' });
    // One of the two files alone on the server is not the film
    await prisma.upload.create({ data: { filename: 'a.mkv', filepath: '/a.mkv', size: 1n, torrentHash: 'aa', status: 'COMPLETED' } });
    await service.sync();
    assert.deepEqual(listo.of(1)[0], { user: 7, media_type: 'movie', tmdb_id: 1, status: 'wip', resolution: '2160p', dynamic_range: 'dv_hdr10', source: 'webdl', video_codec: 'h265' });
  });

  it('takes the entry already on the list, and leaves the one of a film dropped or removed', async () => {
    listo.entries.set(1, { user: 7, media_type: 'movie', tmdb_id: 1, status: 'todo', season_number: undefined, episode_number: undefined, source: 'webdl' });
    await service.connect('anna', 'listo_uno');
    const e = await film(1, 'anna');
    await store.update(e.id, { status: 'doing' });
    await service.sync();
    assert.equal(listo.entries.size, 1);
    assert.deepEqual([listo.of(1)[0].status, listo.of(1)[0].source], ['wip', 'webdl']);

    listo.calls = [];
    await store.update(e.id, { status: 'dropped' });
    await service.sync();
    await store.remove(e.id);
    await service.sync();
    assert.equal(listo.calls.length, 0);
    assert.equal(listo.of(1)[0].status, 'wip');

    // Added again: the same entry goes on
    await film(1, 'anna');
    await service.sync();
    assert.deepEqual([listo.entries.size, listo.of(1)[0].status], [1, 'todo']);
  });

  it('makes again an entry deleted on ListO once the film moves', async () => {
    await service.connect('anna', 'listo_uno');
    const e = await film(1, 'anna');
    await service.sync();
    listo.entries.clear();
    await service.sync();
    assert.equal(listo.entries.size, 0);
    await store.update(e.id, { status: 'doing' });
    await service.sync();
    assert.equal(listo.of(1)[0].status, 'wip');
  });

  it('a refused film does not stop the others, and is not asked again and again', async () => {
    await service.connect('anna', 'listo_uno');
    await film(404, 'anna');
    await film(2, 'anna');
    await service.sync();
    assert.equal(listo.of(2).length, 1);
    listo.calls = [];
    await service.sync();
    assert.equal(listo.calls.length, 0);
    assert.equal((await service.view('anna')).error, '');
  });

  it('ListO down: it says why, waits, and catches up', async () => {
    await service.connect('anna', 'listo_uno');
    await film(1, 'anna');
    await film(2, 'anna');
    listo.calls = [];
    listo.fail = 'network';
    await service.sync();
    assert.equal(listo.calls.length, 1);
    assert.match((await service.view('anna')).error, /ECONNREFUSED/);
    listo.fail = { status: 503 };
    await service.sync();
    assert.equal(listo.calls.length, 1);
    listo.fail = null;
    await service.test('anna');
    await service.sync();
    assert.deepEqual([listo.entries.size, (await service.view('anna')).error], [2, '']);
  });

  it('sends the whole plan: also what nobody is known to have added, not the dropped films', async () => {
    await service.connect('anna', 'listo_uno');
    const old = await film(1);
    await film(2, 'bruno');
    const dropped = await film(3);
    await store.update(dropped.id, { status: 'dropped' });
    await prisma.publishSeries.create({ data: { tmdbId: 101, title: 'Il Faro Spento' } });
    series = [{ tmdbId: 101, title: 'Il Faro Spento', seasons: [] }];
    assert.equal((await service.view('anna')).unclaimed, 2);
    assert.equal((await service.sendAll('anna')).sending, true);
    await service.sync();
    assert.deepEqual([listo.of(1).length, listo.of(2).length, listo.of(3).length], [1, 0, 0]);
    assert.deepEqual(listo.of(101), [{ user: 7, media_type: 'tv', tmdb_id: 101, status: 'todo' }]);
    assert.equal((await store.get(old.id))!.addedById, 'anna');

    // Again: over what was changed by hand
    listo.of(1)[0].status = 'done';
    await service.sendAll('anna');
    await service.sync();
    assert.equal(listo.of(1)[0].status, 'todo');
  });

  it('episodes and packs with their numbers and the details of their files', async () => {
    await service.connect('anna', 'listo_uno');
    await prisma.publishSeries.create({ data: { tmdbId: 101, title: 'Il Faro Spento', addedById: 'anna' } });
    const u = await prisma.upload.create({ data: { filename: 'Il Faro Spento_S01E02_Marea.Disney+.mkv', filepath: '/b.mkv', size: 1n, status: 'COMPLETED', mediaInfo: JSON.stringify(MEDIA) } });
    const upload = { id: u.id, status: 'COMPLETED', progress: 100, releaseStatus: null, releaseName: null };
    series = [{ tmdbId: 101, title: 'Il Faro Spento', seasons: [{ season: 1, method: 'single', pack: null, episodes: [{ episode: 2, state: 'uploaded', upload }] }] }];
    await service.sync();
    assert.deepEqual(listo.of(101), [
      { user: 7, media_type: 'tv', tmdb_id: 101, status: 'wip' },
      { user: 7, media_type: 'episode', tmdb_id: 101, season_number: 1, episode_number: 2, status: 'ready', resolution: '2160p', dynamic_range: 'hdr10', source: 'webdl', video_codec: 'h265' },
    ]);
  });

  it('another account or address starts afresh; a disabled user and a disconnected one send nothing', async () => {
    await service.connect('anna', 'listo_uno');
    const e = await film(1, 'anna');
    await service.sync();
    await service.connect('anna', 'listo_due');
    await service.sync();
    assert.deepEqual(listo.of(1).map((x) => x.user), [7, 8]);

    env.LISTO_URL = 'https://other.example.org';
    listo.calls = [];
    await store.update(e.id, { status: 'doing' });
    await service.sync();
    assert.equal(listo.calls.length, 0, 'the token never goes to an address the user did not connect');
    const view = await service.view('anna');
    assert.deepEqual([view.connected, view.error], [false, 'The address of ListO changed: connect again']);

    env.LISTO_URL = 'https://list.example.org';
    await prisma.user.update({ where: { id: 'anna' }, data: { disabled: true } });
    await service.sync();
    await prisma.user.update({ where: { id: 'anna' }, data: { disabled: false } });
    await service.disconnect('anna');
    await service.sync();
    assert.equal(listo.calls.length, 0);
    assert.equal(await prisma.listoEntry.count(), 0);
    // A user deleted: the film stays, of nobody
    await prisma.user.delete({ where: { id: 'anna' } });
    assert.equal((await store.get(e.id))!.addedById, null);
  });
});
