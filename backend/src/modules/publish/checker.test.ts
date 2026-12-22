// The check of the missing films against fake TMDB, UNIT3D and MDBList (issue #205): ported from
// bookrr's internal/gaps series_test.go, sagas_test.go and lists_test.go, with made-up titles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { TrackerUpload } from './unit3d.js';
import { Checker } from './checker.js';
import { ACTION_HIDE, Group, KIND_LIST, KIND_SAGA, KIND_SERIES, KIND_SERIES_LIST, NO_PREFS, STATE_ABSENT, STATE_AVAILABLE, STATE_BANNED, STATE_MINE, PART_BELOW, PART_PARTIAL, STATE_OTHER_QUALITY, STATUS_OK, STATUS_UNVERIFIABLE, apply } from './gaps.js';
import { parseLadder } from './ladder.js';
import { MdbListClient } from './mdblist.js';
import { MemoryGapStore } from './store.js';
import { TmdbClient } from './tmdb.js';
import { Unit3dClient } from './unit3d.js';

type Ctx = { after: (f: () => void) => void };
type Handler = (req: http.IncomingMessage, url: URL, res: http.ServerResponse) => void;

const serve = async (t: Ctx, handler: Handler): Promise<string> => {
  const server = http.createServer((req, res) => handler(req, new URL(req.url!, 'http://x'), res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const send = (res: http.ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

const torrent = (id: number, name: string, category: string, type: string, resolution: string, created: string, extra: Record<string, unknown> = {}) => ({
  id,
  attributes: { name, category, type, resolution, size: 1000, created_at: created, details_link: `https://tracker.example.invalid/torrents/${id}`, ...extra },
});
const movieTorrent = (id: number, name: string, category: string, type: string, resolution: string, tmdbId: number) =>
  torrent(id, name, category, type, resolution, '2024-01-01T10:00:00Z', { tmdb_id: tmdbId });

const upload = (u: Partial<TrackerUpload> & Pick<TrackerUpload, 'id' | 'name'>): TrackerUpload => ({
  category: '',
  type: '',
  resolution: '',
  tmdbId: 0,
  imdbId: 0,
  tvdbId: 0,
  personalRelease: false,
  createdAt: '',
  detailsLink: '',
  ...u,
});

/** A fake TMDB at /3 answering these paths with the key TMDBKEY. */
const fakeTmdb = (t: Ctx, paths: Record<string, string>, check?: (url: URL) => void) =>
  serve(t, (_req, url, res) => {
    if (url.searchParams.get('api_key') !== 'TMDBKEY') return send(res, { status_message: 'Invalid API key' }, 401);
    check?.(url);
    const body = paths[url.pathname];
    if (!body) return send(res, { status_message: 'not found' }, 404);
    send(res, body);
  });

/** A fake tracker: pages by query key, the queries recorded. */
const fakeTracker = (t: Ctx, pages: (q: URLSearchParams) => { data: unknown[]; next?: string }, queries: URLSearchParams[]) =>
  serve(t, (req, url, res) => {
    if (req.headers.authorization !== 'Bearer KEY') return send(res, {}, 401);
    if (url.pathname === '/api/user') return send(res, { username: 'me' });
    queries.push(url.searchParams);
    const p = pages(url.searchParams);
    send(res, { data: p.data, links: { next: p.next ?? null } });
  });

const newChecker = (tmdb: string, tracker: string, uploads: TrackerUpload[], mdblist: string | null = null) => {
  const store = new MemoryGapStore();
  const tr = new Unit3dClient(tracker, 'KEY');
  tr.pacer.minIntervalMs = 0;
  const tm = new TmdbClient('TMDBKEY', `${tmdb}/3`);
  tm.pacer.minIntervalMs = 0;
  let md: MdbListClient | null = null;
  if (mdblist) {
    md = new MdbListClient('MDBKEY', mdblist);
    md.pacer.minIntervalMs = 0;
  }
  const c = new Checker({ store, uploads: async () => uploads, tracker: tr, tmdb: tm, mdblist: md, site: tracker, at: 4 * 60, now: () => new Date('2026-10-11T12:00:00Z') });
  return { c, store, tm };
};

const groupsOf = async (store: MemoryGapStore, kind: string) => {
  const out = new Map<string, Group>();
  for (const sg of await store.gapGroups(kind)) {
    const g = JSON.parse(sg.data) as Group;
    assert.equal(sg.missing, g.missing);
    assert.equal(sg.title, g.title);
    out.set(g.key, g);
  }
  return out;
};

const signal = new AbortController().signal;

// Series

const seriesTmdb = (t: Ctx) =>
  fakeTmdb(
    t,
    {
      '/3/tv/100': `{"id":100,"name":"Serie Test","first_air_date":"2019-03-01","seasons":[
        {"season_number":0,"name":"Speciali","air_date":"2019-01-01","episode_count":3},
        {"season_number":1,"name":"Season 1","air_date":"2019-03-01","episode_count":10},
        {"season_number":2,"name":"Season 2","air_date":"2020-03-01","episode_count":10},
        {"season_number":3,"name":"Season 3","air_date":"2021-03-01","episode_count":10},
        {"season_number":4,"name":"Season 4","air_date":"2022-03-01","episode_count":10},
        {"season_number":5,"name":"","air_date":"2023-03-01","episode_count":8},
        {"season_number":6,"name":"Season 6","air_date":"2099-03-01","episode_count":8},
        {"season_number":7,"name":"Season 7","air_date":null,"episode_count":0}]}`,
      '/3/tv/100/season/3': '{"episodes":[{"episode_number":1,"air_date":"2021-03-01"},{"episode_number":2,"air_date":"2021-03-08"}]}',
      '/3/tv/100/season/5': `{"episodes":[{"episode_number":1,"air_date":"2023-03-01"},{"episode_number":2,"air_date":"2023-03-08"},
        {"episode_number":3,"air_date":"2099-03-15"},{"episode_number":4,"air_date":null}]}`,
      '/3/tv/200': `{"id":200,"name":"Altra Serie","first_air_date":"2019-05-01","seasons":[
        {"season_number":1,"name":"Season 1","air_date":"2019-05-01","episode_count":6},
        {"season_number":2,"name":"Season 2","air_date":"2021-05-01","episode_count":6}]}`,
      '/3/find/555': '{"movie_results":[],"tv_results":[{"id":200}]}',
      '/3/find/999': '{"movie_results":[],"tv_results":[]}',
    },
    (url) => {
      if (url.pathname.startsWith('/3/find/')) assert.equal(url.searchParams.get('external_source'), 'tvdb_id');
    }
  );

const mediaInfo = 'General\nFormat : Matroska\n\nAudio #1\nLanguage : Italian\n\nAudio #2\nLanguage : English\n\nText\nLanguage : French\n';
const seriesPages: Record<string, unknown[]> = {
  '100/1': [
    torrent(1, 'Serie.Test.S01.2160p.WEB-DL.DDP5.1.ITA.ENG.DV.HDR.H.265-ME', 'TV', 'WEB-DL', '2160p', '2023-01-01T10:00:00Z'),
    torrent(10, 'Serie Test S02 2160p WEB-DL DDP5.1 ITA ENG DV HDR10 H.265-OTHER', 'TV', 'WEB-DL', '2160p', '2023-02-01T10:00:00Z'),
    torrent(11, 'Serie.Test.S03.2160p.WEB-DL.DDP5.1.ITA.DV.HDR.H.265-OTHER', 'TV', 'WEB-DL', '2160p', '2023-02-01T10:00:00Z'),
    torrent(12, 'Serie Test S03 2160p WEB-DL HDR ITA ENG', 'TV', 'WEB-DL', '2160p', '2023-02-01T10:00:00Z'),
    // An episode of season 5, which has two out
    torrent(13, 'Serie.Test.S05E01.2160p.WEB-DL.ITA.ENG.DV.HDR-OTHER', 'TV', 'WEB-DL', '2160p', '2023-04-01T10:00:00Z'),
  ],
  '100/2': [
    torrent(14, 'Serie Test S02-S03 1080p BluRay Remux ITA ENG-X', 'TV', 'Remux', '1080p', '2023-02-01T10:00:00Z'),
    torrent(15, 'Serie.Test.S04.1080p.BluRay.REMUX.AVC-X', 'TV', 'Remux', '1080p', '2023-02-01T10:00:00Z', { media_info: mediaInfo }),
    // A movie with the same TMDB id: another category
    torrent(16, 'Serie.Test.S05.2160p.WEB-DL.DDP5.1.ITA.ENG.DV.HDR-ODD', 'Movie', 'WEB-DL', '2160p', '2023-04-01T10:00:00Z'),
    torrent(2, 'Serie Test S01 1080p BluRay REMUX AVC DTS-HD MA ITA ENG-ME', 'TV', 'Remux', '1080p', '2023-01-01T10:00:00Z'),
  ],
  '200/1': [
    torrent(5, 'Altra.Serie.S02.1080p.WEB-DL.ITA-ME', 'TV', 'WEB-DL', '1080p', '2022-01-01T10:00:00Z'),
    // Uploaded before season 2 aired: it holds season 1 only
    torrent(20, 'Altra Serie Complete 1080p WEB-DL ITA', 'TV', 'WEB-DL', '1080p', '2020-06-01T10:00:00Z'),
  ],
};
const seriesTracker = (t: Ctx, queries: URLSearchParams[]) =>
  fakeTracker(
    t,
    (q) => {
      const page = q.get('page') ?? '1';
      return {
        data: seriesPages[`${q.get('tmdbId')}/${page}`] ?? [],
        next: q.get('tmdbId') === '100' && page === '1' ? 'https://elsewhere.example.invalid/api/torrents/filter?page=2' : undefined,
      };
    },
    queries
  );

test('series: missing seasons in each quality of the user', async (t) => {
  const queries: URLSearchParams[] = [];
  const { c, store } = newChecker(await seriesTmdb(t), await seriesTracker(t, queries), [
    upload({ id: 1, name: 'Serie.Test.S01.2160p.WEB-DL.DDP5.1.ITA.ENG.DV.HDR.H.265-ME', category: 'TV', type: 'WEB-DL', resolution: '2160p', tmdbId: 100 }),
    upload({ id: 2, name: 'Serie Test S01 1080p BluRay REMUX AVC DTS-HD MA ITA ENG-ME', category: 'TV', type: 'Remux', resolution: '1080p', tmdbId: 100 }),
    // An episode of mine has its quality too (issue #252)
    upload({ id: 3, name: 'Serie.Test.S03E01.720p.WEB-DL.ITA-ME', category: 'TV', type: 'WEB-DL', resolution: '720p', tmdbId: 100 }),
    upload({ id: 4, name: 'Film.2019.1080p.WEB-DL.ITA-ME', category: 'Movie', type: 'WEB-DL', resolution: '1080p', tmdbId: 300 }),
    // No TMDB id: found from the TVDB id
    upload({ id: 5, name: 'Altra.Serie.S02.1080p.WEB-DL.ITA-ME', category: 'TV', type: 'WEB-DL', resolution: '1080p', tvdbId: 555 }),
    // Nowhere on TMDB: it cannot be checked
    upload({ id: 6, name: 'Ignota.S01.720p.HDTV.ITA-ME', category: 'TV', type: 'HDTV', resolution: '720p', tvdbId: 999 }),
  ]);
  await c.check(signal, new Set([KIND_SERIES]));
  const s = c.getState();
  assert.equal(s.lastError, '');
  assert.equal(s.running, false);
  assert.equal(s.phase, '');
  assert.match(s.lastResult, /^3 series, /);
  assert.ok(await store.gapsCheckedAt(KIND_SERIES));
  const groups = await groupsOf(store, KIND_SERIES);
  assert.equal(groups.size, 3);

  let g = groups.get('tmdb:100')!;
  assert.deepEqual([g.title, g.year, g.status], ['Serie Test', '2019', STATUS_OK]);
  // Specials, seasons not out yet and without a date are left out
  assert.deepEqual(g.units.map((u) => u.number), [1, 2, 3, 4, 5]);
  assert.equal(g.units[4].name, 'Season 5');
  const want: Record<string, [string, number[], string[]][]> = {
    '2160p WEB-DL DV HDR ITA ENG': [
      [STATE_MINE, [1], []],
      [STATE_AVAILABLE, [10], []],
      [STATE_OTHER_QUALITY, [11, 12, 14, 3], ['1080p Remux ITA ENG', '2160p WEB-DL DV HDR ITA', '2160p WEB-DL HDR ITA ENG', '720p WEB-DL ITA']],
      [STATE_OTHER_QUALITY, [15], ['1080p Remux ITA ENG']],
      [PART_PARTIAL, [13], []],
    ],
    '1080p Remux ITA ENG': [
      [STATE_MINE, [2], []],
      [STATE_AVAILABLE, [14], []],
      [STATE_AVAILABLE, [14], []],
      [STATE_AVAILABLE, [15], []], // languages from the media info
      [STATE_OTHER_QUALITY, [13], ['2160p WEB-DL DV HDR ITA ENG']],
    ],
  };
  const eps = g.rows.pop()!;
  assert.deepEqual([eps.quality.label, eps.missing, eps.cells.map((c) => c.state)], [
    '720p WEB-DL ITA',
    5,
    [STATE_OTHER_QUALITY, STATE_OTHER_QUALITY, PART_PARTIAL, STATE_OTHER_QUALITY, STATE_OTHER_QUALITY],
  ]);
  // The episodes out, only of the seasons with single episodes
  assert.deepEqual(g.units.map((u) => u.aired), [undefined, undefined, { 3: [1, 2] }, undefined, { 5: [1, 2] }]);
  assert.deepEqual(g.rows.map((r) => r.quality.label), ['2160p WEB-DL DV HDR ITA ENG', '1080p Remux ITA ENG']);
  for (const row of g.rows) {
    assert.deepEqual(
      row.cells.map((c) => [c.state, c.torrents.map((r) => r.id), c.qualities]),
      want[row.quality.label],
      row.quality.label
    );
    for (const c of row.cells) for (const r of c.torrents) assert.ok(r.url, `no link for ${r.id}`);
    assert.equal(row.missing, 4);
  }
  assert.deepEqual([g.missing, g.available, g.otherQuality, g.absent], [13, 4, 9, 0]);
  assert.equal(g.mine.length, 3);
  assert.ok(g.searchUrl.endsWith('/torrents?tmdbId=100'));

  g = groups.get('tmdb:200')!;
  assert.deepEqual([g.title, g.tvdbId, g.rows.length], ['Altra Serie', 555, 1]);
  const cs = g.rows[0].cells;
  assert.deepEqual([cs[0].state, cs[0].torrents[0].id, cs[1].state], [STATE_AVAILABLE, 20, STATE_MINE]);

  g = groups.get('tvdb:999')!;
  assert.deepEqual([g.status, g.title, g.mine.map((m) => m.id)], [STATUS_UNVERIFIABLE, 'Ignota', [6]]);
  assert.ok(g.note);

  // One search per series, with every page
  assert.equal(queries.length, 3);
  for (const q of queries) {
    assert.equal(q.get('wayfinderr_user'), 'me');
    assert.equal(q.get('perPage'), '100');
    assert.ok(q.get('tmdbId'));
  }
});

test('seasons made of single episodes (issue #252)', async (t) => {
  const asked: string[] = [];
  const tmdb = await fakeTmdb(
    t,
    {
      '/3/tv/400': `{"id":400,"name":"Il Faro Spento","first_air_date":"2024-01-01","seasons":[
        {"season_number":0,"name":"Speciali","air_date":"2024-01-01"},
        {"season_number":1,"name":"Stagione 1","air_date":"2024-01-01"},
        {"season_number":2,"name":"Stagione 2","air_date":"2025-01-01"},
        {"season_number":3,"name":"Stagione 3","air_date":"2026-01-01"},
        {"season_number":4,"name":"Stagione 4","air_date":"2026-10-01"}]}`,
      '/3/tv/400/season/1': '{"episodes":[{"episode_number":1,"air_date":"2024-01-01"},{"episode_number":2,"air_date":"2024-01-08"},{"episode_number":3,"air_date":"2024-01-15"}]}',
      '/3/tv/400/season/2': '{"episodes":[{"episode_number":1,"air_date":"2025-01-01"},{"episode_number":2,"air_date":"2025-01-08"},{"episode_number":3,"air_date":"2025-01-15"},{"episode_number":4,"air_date":"2025-01-22"}]}',
      '/3/tv/400/season/3': '{"episodes":[{"episode_number":1,"air_date":"2026-01-01"},{"episode_number":2,"air_date":"2026-01-08"}]}',
      // On air: the second one is not out yet
      '/3/tv/400/season/4': '{"episodes":[{"episode_number":1,"air_date":"2026-10-01"},{"episode_number":2,"air_date":"2026-10-20"}]}',
    },
    (url) => void asked.push(url.pathname)
  );
  const ep = (id: number, code: string, who: string, q = '1080p') =>
    torrent(id, `Il.Faro.Spento.${code}.${q}.WEB-DL.ITA.ENG-${who}`, 'TV', 'WEB-DL', q, '2026-02-01T10:00:00Z', { tmdb_id: 400 });
  const data = [
    ep(1, 'S01E01E02', 'ME'),
    ep(2, 'S01E03', 'ME'),
    ep(3, 'S02E01', 'ME'),
    ep(4, 'S02E03', 'ALTRI'),
    ep(5, 'S03E01', 'ME'),
    ep(6, 'S03E02', 'ALTRI'),
    ep(7, 'S04E01', 'ME'),
    ep(8, 'S00E01', 'ALTRI'),
  ];
  const mdblist = await serve(t, (_req, _url, res) => send(res, '{"movies":[],"shows":[{"id":400,"rank":1,"title":"Il Faro Spento","mediatype":"show"}]}'));
  const tracker = await fakeTracker(t, () => ({ data }), []);
  // Only episodes among my uploads: the series is checked all the same
  const mine = [1, 2, 3, 5, 7].map((id) => {
    const a = data.find((x) => x.id === id)!.attributes;
    return upload({ id, name: a.name, category: a.category, type: a.type, resolution: a.resolution, tmdbId: 400 });
  });
  const { c, store } = newChecker(tmdb, tracker, [...mine, upload({ id: 9, name: 'Altro.S00E01.1080p.WEB-DL.ITA-ME', category: 'TV', tmdbId: 500 })], mdblist);
  await store.addGapList({ source: 'mdblist', path: 'me/fari', mediatype: 'show', title: 'Fari' });
  await c.check(signal);
  assert.equal(c.getState().lastError, '');
  // Each season is asked once, though a list has the series too
  assert.deepEqual(asked.filter((p) => p.includes('/season/')).sort(), [1, 2, 3, 4].map((n) => `/3/tv/400/season/${n}`));

  const groups = await groupsOf(store, KIND_SERIES);
  assert.deepEqual([...groups.keys()], ['tmdb:400']); // specials alone are no series to follow
  const g = groups.get('tmdb:400')!;
  assert.deepEqual(g.rows.map((r) => r.cells.map((x) => x.state)), [[STATE_MINE, PART_PARTIAL, STATE_AVAILABLE, STATE_MINE]]);
  apply(g, NO_PREFS, []);
  assert.deepEqual(
    g.parts!.map((p) => [p.state, p.episodes]),
    [
      [STATE_MINE, { mine: [1, 2, 3], others: [], missing: [] }],
      [PART_PARTIAL, { mine: [1], others: [3], missing: [2, 4] }],
      [STATE_AVAILABLE, { mine: [1], others: [2], missing: [] }],
      [STATE_MINE, { mine: [1], others: [], missing: [] }],
    ]
  );
  assert.deepEqual([g.parts![2].best?.id, g.partTotals.missing, g.partTotals.below], [6, 2, 1]);
  // Below the minimum quality; the episodes of a banned group
  apply(g, { ...NO_PREFS, resolution: '2160p' }, []);
  assert.deepEqual(g.parts!.map((p) => p.state), [PART_BELOW, PART_PARTIAL, PART_BELOW, PART_BELOW]);
  apply(g, NO_PREFS, [], new Set(['altri']));
  assert.deepEqual([g.parts![2].state, g.rows[0].cells[2].state, g.rows[0].banned], [STATE_BANNED, STATE_BANNED, 1]);
  // Whole only with one episode of the banned group, the other of someone else
  const s3 = g.units[2];
  for (const list of [s3.versions, g.rows[0].cells[2].torrents]) for (const v of list) if (v.id === 5) v.mine = false;
  apply(g, NO_PREFS, [], new Set(['altri']));
  assert.deepEqual([g.parts![2].state, g.rows[0].cells[2].state], [STATE_BANNED, STATE_BANNED]);
  apply(g, NO_PREFS, []);
  assert.deepEqual([g.parts![2].state, g.rows[0].cells[2].state], [STATE_AVAILABLE, STATE_AVAILABLE]);

  // In a list the seasons made of episodes count like those with a pack
  const l = (await groupsOf(store, KIND_SERIES_LIST)).get('mdblist:me/fari')!;
  apply(l, NO_PREFS, []);
  assert.deepEqual([l.parts![0].state, l.parts![0].seasons], [PART_PARTIAL, [1, 3, 4]]);
});

test('a season with a pack and single episodes: the pack is enough', async (t) => {
  const { c, store } = newChecker(
    await seriesTmdb(t),
    await fakeTracker(t, () => ({
      data: [
        torrent(1, 'Serie.Test.S03.1080p.WEB-DL.ITA-ALTRI', 'TV', 'WEB-DL', '1080p', '2023-01-01T10:00:00Z'),
        torrent(2, 'Serie.Test.S03E01.2160p.WEB-DL.ITA-ME', 'TV', 'WEB-DL', '2160p', '2023-01-01T10:00:00Z'),
      ],
    }), []),
    [upload({ id: 2, name: 'Serie.Test.S03E01.2160p.WEB-DL.ITA-ME', category: 'TV', type: 'WEB-DL', resolution: '2160p', tmdbId: 100 })]
  );
  await c.checkSeries(signal);
  const g = (await groupsOf(store, KIND_SERIES)).get('tmdb:100')!;
  apply(g, NO_PREFS, []);
  // The pack is shown, though the episode is in a better quality
  assert.deepEqual([g.parts![2].state, g.parts![2].best?.id, g.parts![2].episodes], [STATE_AVAILABLE, 1, { mine: [1], others: [2], missing: [] }]);
});

test('a failed check keeps the last results', async (t) => {
  const tmdb = await seriesTmdb(t);
  const { c, store } = newChecker(tmdb, await seriesTracker(t, []), [
    upload({ id: 1, name: 'Serie.Test.S01.2160p.WEB-DL.ITA.ENG-ME', category: 'TV', type: 'WEB-DL', resolution: '2160p', tmdbId: 100 }),
  ]);
  await c.check(signal, new Set([KIND_SERIES]));
  assert.equal(c.getState().lastError, '');
  // A wrong key: the round fails, the last results stay
  (c as unknown as { tmdb: TmdbClient }).tmdb = Object.assign(new TmdbClient('WRONG', `${tmdb}/3`), { pacer: { wait: async () => undefined } });
  await c.check(signal, new Set([KIND_SERIES]));
  assert.match(c.getState().lastError, /TMDB_API_KEY/);
  assert.equal((await store.gapGroups(KIND_SERIES)).length, 1);
});

test('the nightly check: the next time after now', () => {
  const c = new Checker({ store: new MemoryGapStore(), uploads: async () => [], tracker: new Unit3dClient('http://x', 'k'), tmdb: new TmdbClient('k'), mdblist: null, site: '', at: 4 * 60 + 30 });
  const at = (h: number, m: number, day = 11) => new Date(2026, 9, day, h, m);
  assert.equal(c.nextRun(at(1, 0)).getTime(), at(4, 30).getTime());
  assert.equal(c.nextRun(at(4, 30)).getTime(), at(4, 30, 12).getTime());
  assert.equal(c.nextRun(at(23, 0)).getTime(), at(4, 30, 12).getTime());
});

// Sagas

/** Three sagas: 500 found by the search by saga (two pages), 600 that it does not find (one search per film), 700 where the tracker ignores the filter. */
const sagaFakes = async (t: Ctx, queries: URLSearchParams[]) => {
  const tmdb = await fakeTmdb(
    t,
    {
      '/3/movie/1001': '{"id":1001,"title":"Film Uno","release_date":"2001-12-19","belongs_to_collection":{"id":500,"name":"Saga Test"}}',
      '/3/movie/1002': '{"id":1002,"title":"Film Due","release_date":"2002-12-18","belongs_to_collection":{"id":500,"name":"Saga Test"}}',
      '/3/movie/2000': '{"id":2000,"title":"Film Solo","release_date":"2015-01-01","belongs_to_collection":null}',
      '/3/movie/3001': '{"id":3001,"title":"Altro Film","release_date":"2010-05-01","belongs_to_collection":{"id":600,"name":"Altra Saga"}}',
      '/3/movie/4001': '{"id":4001,"title":"Terzo Film","release_date":"2015-05-01","belongs_to_collection":{"id":700,"name":"Terza Saga"}}',
      '/3/find/tt0000777': '{"movie_results":[{"id":1002}],"tv_results":[]}',
      '/3/collection/500': `{"id":500,"name":"Saga Test - La collezione","parts":[
        {"id":1003,"title":"Film Tre","release_date":"2003-12-17"},
        {"id":1001,"title":"Film Uno","release_date":"2001-12-19"},
        {"id":1004,"title":"Film Quattro","release_date":"2099-01-01"},
        {"id":1005,"title":"Film Cinque","release_date":""},
        {"id":1002,"title":"Film Due","release_date":"2002-12-18"}]}`,
      '/3/collection/600': `{"id":600,"name":"Altra Saga","parts":[
        {"id":3002,"title":"Altro Film 2","release_date":"2012-05-01"},
        {"id":3001,"title":"Altro Film","release_date":"2010-05-01"}]}`,
      '/3/collection/700': '{"id":700,"name":"Terza Saga","parts":[{"id":4001,"title":"Terzo Film","release_date":"2015-05-01"}]}',
    },
    (url) => {
      if (url.pathname.startsWith('/3/find/')) assert.equal(url.searchParams.get('external_source'), 'imdb_id');
    }
  );
  const pages: Record<string, unknown[]> = {
    'collectionId=500/1': [
      movieTorrent(1, 'Film Uno 2001 2160p UHD BluRay REMUX DV HDR ITA ENG-ME', 'Movie', 'Remux', '2160p', 1001),
      movieTorrent(10, 'Film.Uno.2001.1080p.WEB-DL.ITA.ENG-X', 'Movie', 'WEB-DL', '1080p', 1001),
      movieTorrent(11, 'Film Due 2002 2160p BluRay REMUX DV HDR ITA-Y', 'Movie', 'Remux', '2160p', 1002),
    ],
    'collectionId=500/2': [
      movieTorrent(2, 'Film.Due.2002.1080p.WEB-DL.ITA.ENG-ME', 'Movie', 'WEB-DL', '1080p', 1002),
      movieTorrent(12, 'Film.Tre.2003.2160p.BluRay.REMUX.DV.HDR.ITA.ENG-Z', 'Movie', 'Remux', '2160p', 1003),
      // Not out yet for TMDB: left out
      movieTorrent(13, 'Film.Quattro.2099.2160p.BluRay.REMUX.DV.HDR.ITA.ENG-Z', 'Movie', 'Remux', '2160p', 1004),
    ],
    'tmdbId=3001/1': [movieTorrent(4, 'Altro.Film.2010.1080p.BluRay.x264.ITA-ME', 'Movie', 'Encode', '1080p', 3001)],
    // A series with the same TMDB id: not a film
    'tmdbId=3002/1': [movieTorrent(30, 'Altro.Show.S01.1080p.WEB-DL.ITA-X', 'TV', 'WEB-DL', '1080p', 3002)],
    'collectionId=700/1': [movieTorrent(40, 'Tutt.Altro.2020.1080p.WEB-DL.ITA-X', 'Movie', 'WEB-DL', '1080p', 9999)],
    'tmdbId=4001/1': [movieTorrent(5, 'Terzo.Film.2015.720p.WEB-DL.ITA-ME', 'Movie', 'WEB-DL', '720p', 4001)],
  };
  const tracker = await fakeTracker(
    t,
    (q) => {
      const page = q.get('page') ?? '1';
      const key = q.get('tmdbId') ? `tmdbId=${q.get('tmdbId')}` : `collectionId=${q.get('collectionId')}`;
      return {
        data: pages[`${key}/${page}`] ?? [],
        next: (key === 'collectionId=500' || key === 'collectionId=700') && page === '1' ? 'https://elsewhere.example.invalid/api/torrents/filter?page=2' : undefined,
      };
    },
    queries
  );
  return { tmdb, tracker };
};

test('sagas: missing films in each quality of the user', async (t) => {
  const queries: URLSearchParams[] = [];
  const { tmdb, tracker } = await sagaFakes(t, queries);
  const { c, store } = newChecker(tmdb, tracker, [
    upload({ id: 1, name: 'Film Uno 2001 2160p UHD BluRay REMUX DV HDR ITA ENG-ME', category: 'Movie', type: 'Remux', resolution: '2160p', tmdbId: 1001 }),
    // No TMDB id: found from the IMDb id
    upload({ id: 2, name: 'Film.Due.2002.1080p.WEB-DL.ITA.ENG-ME', category: 'Movie', type: 'WEB-DL', resolution: '1080p', imdbId: 777 }),
    // A film of no saga: not shown, not searched on the tracker
    upload({ id: 3, name: 'Film.Solo.2015.1080p.WEB-DL.ITA-ME', category: 'Movie', type: 'WEB-DL', resolution: '1080p', tmdbId: 2000 }),
    upload({ id: 4, name: 'Altro.Film.2010.1080p.BluRay.x264.ITA-ME', category: 'Movie', type: 'Encode', resolution: '1080p', tmdbId: 3001 }),
    upload({ id: 5, name: 'Terzo.Film.2015.720p.WEB-DL.ITA-ME', category: 'Movie', type: 'WEB-DL', resolution: '720p', tmdbId: 4001 }),
    // A series with the TMDB id of a film of a saga: not a film
    upload({ id: 6, name: 'Uno.Show.S01.1080p.WEB-DL.ITA-ME', category: 'TV', type: 'WEB-DL', resolution: '1080p', tmdbId: 1001 }),
    // No id at all: it cannot be checked
    upload({ id: 7, name: 'Film.Ignoto.1999.1080p.WEB-DL.ITA-ME', category: 'Movie', type: 'WEB-DL', resolution: '1080p' }),
  ]);
  await c.check(signal, new Set([KIND_SAGA]));
  assert.equal(c.getState().lastError, '');
  assert.ok(await store.gapsCheckedAt(KIND_SAGA));
  const groups = await groupsOf(store, KIND_SAGA);
  assert.deepEqual([...groups.keys()].sort(), ['collection:500', 'collection:600', 'collection:700', 'title:film ignoto']);

  let g = groups.get('collection:500')!;
  assert.deepEqual([g.kind, g.title, g.year, g.status, g.tmdbId], [KIND_SAGA, 'Saga Test - La collezione', '2001', STATUS_OK, 500]);
  assert.ok(g.searchUrl.endsWith('/torrents?collectionId=500'));
  // In order of release, without the films not out yet
  assert.deepEqual(g.units.map((u) => [u.number, u.tmdbId]), [[1, 1001], [2, 1002], [3, 1003]]);
  assert.deepEqual([g.units[0].name, g.units[0].airDate], ['Film Uno', '2001-12-19']);
  const want: Record<string, [string, number[], string[]][]> = {
    '2160p Remux DV HDR ITA ENG': [
      [STATE_MINE, [1], []],
      // Only in other qualities: without English, in 1080p
      [STATE_OTHER_QUALITY, [11, 2], ['1080p WEB-DL ITA ENG', '2160p Remux DV HDR ITA']],
      [STATE_AVAILABLE, [12], []],
    ],
    '1080p WEB-DL ITA ENG': [
      [STATE_AVAILABLE, [10], []],
      [STATE_MINE, [2], []],
      [STATE_OTHER_QUALITY, [12], ['2160p Remux DV HDR ITA ENG']],
    ],
  };
  assert.deepEqual(g.rows.map((r) => r.quality.label), ['2160p Remux DV HDR ITA ENG', '1080p WEB-DL ITA ENG']);
  for (const row of g.rows) {
    assert.deepEqual(row.cells.map((c) => [c.state, c.torrents.map((r) => r.id), c.qualities]), want[row.quality.label], row.quality.label);
  }
  assert.deepEqual([g.missing, g.available, g.otherQuality, g.absent, g.mine.length], [4, 2, 2, 0, 2]);

  // Not found by saga: searched film by film; the series is left out
  g = groups.get('collection:600')!;
  assert.deepEqual([g.units.length, g.rows.length, g.rows[0].quality.label], [2, 1, '1080p Encode ITA']);
  assert.deepEqual([g.rows[0].cells[0].state, g.rows[0].cells[1].state, g.missing, g.absent], [STATE_MINE, STATE_ABSENT, 1, 1]);

  // The tracker ignores the filter: searched film by film
  g = groups.get('collection:700')!;
  assert.deepEqual([g.rows.length, g.rows[0].cells[0].state, g.missing], [1, STATE_MINE, 0]);

  g = groups.get('title:film ignoto')!;
  assert.deepEqual([g.status, g.title, g.mine.map((m) => m.id)], [STATUS_UNVERIFIABLE, 'Film Ignoto', [7]]);
  assert.ok(g.note);

  const asked = queries.map((q) => {
    assert.equal(q.get('wayfinderr_user'), 'me');
    assert.equal(q.get('perPage'), '100');
    const k = q.get('tmdbId') ? `tmdbId=${q.get('tmdbId')}` : `collectionId=${q.get('collectionId')}`;
    return q.get('page') === '2' ? `${k}/2` : k;
  });
  assert.deepEqual(asked, ['collectionId=500', 'collectionId=500/2', 'collectionId=600', 'tmdbId=3001', 'tmdbId=3002', 'collectionId=700', 'tmdbId=4001']);
});

// Lists

/**
 * Four lists on MDBList: "universo" (an item with only the IMDb id, one not out yet, one not out yet
 * but uploaded by the user, one twice), "studio" (a film of the universe too), "empty" (none of
 * the user's films) and "gone" (deleted).
 */
const listFakes = async (t: Ctx, queries: string[]) => {
  const tmdb = await fakeTmdb(t, {
    '/3/movie/1726': '{"id":1726,"title":"Uomo di Rame","release_date":"2008-04-30"}',
    '/3/movie/1724': '{"id":1724,"title":"Il Colosso di Pietra","release_date":"2008-06-12"}',
    '/3/movie/10138': '{"id":10138,"title":"Uomo di Rame 2","release_date":"2010-04-28"}',
    '/3/movie/9999': '{"id":9999,"title":"Futuro","release_date":"2099-01-01"}',
    '/3/movie/8888': '{"id":8888,"title":"Futuro Mio","release_date":"2099-05-01"}',
    '/3/movie/7777': '{"id":7777,"title":"Giocattoli in Fuga","release_date":"1995-11-22"}',
    '/3/find/tt0000555': '{"movie_results":[{"id":1724}],"tv_results":[]}',
  });
  const lists: Record<string, string> = {
    '/lists/me/universo/items/movie': `{"movies":[
      {"id":10138,"rank":3,"title":"Copper Man 2","mediatype":"movie"},
      {"id":1726,"rank":1,"title":"Copper Man","mediatype":"movie"},
      {"id":null,"rank":2,"title":"The Stone Colossus","imdb_id":"tt0000555","mediatype":"movie"},
      {"id":9999,"rank":4,"title":"Future","mediatype":"movie"},
      {"id":8888,"rank":5,"title":"My Future","mediatype":"movie"},
      {"id":1726,"rank":6,"title":"Copper Man","mediatype":"movie"}],"shows":[]}`,
    '/lists/me/studio/items/movie': '{"movies":[{"id":10138,"rank":1,"title":"Copper Man 2","mediatype":"movie"}],"shows":[]}',
    '/lists/me/empty/items/movie': '{"movies":[{"id":7777,"rank":1,"title":"Toys on the Run","mediatype":"movie"}],"shows":[]}',
  };
  const mdblist = await serve(t, (_req, url, res) => {
    const body = lists[url.pathname];
    if (!body || url.searchParams.get('apikey') !== 'MDBKEY') return send(res, { error: 'not found' }, 404);
    send(res, body);
  });
  const pages: Record<string, unknown[]> = {
    '1726': [
      movieTorrent(1, 'Uomo.di.Rame.2008.1080p.WEB-DL.ITA-ME', 'Movie', 'WEB-DL', '1080p', 1726),
      movieTorrent(20, 'Uomo di Rame 2008 2160p UHD BluRay REMUX DV HDR ITA-X', 'Movie', 'Remux', '2160p', 1726),
    ],
    '1724': [
      movieTorrent(21, 'Il.Colosso.di.Pietra.2008.1080p.WEB-DL.ITA-Y', 'Movie', 'WEB-DL', '1080p', 1724),
      // A series with the same TMDB id: not a film
      movieTorrent(22, 'Colosso.Show.S01.1080p.WEB-DL.ITA-Y', 'TV', 'WEB-DL', '1080p', 1724),
    ],
    '7777': [movieTorrent(23, 'Giocattoli.in.Fuga.1995.1080p.BluRay.x264.ITA-Z', 'Movie', 'Encode', '1080p', 7777)],
  };
  const urls: URLSearchParams[] = [];
  const tracker = await fakeTracker(
    t,
    (q) => {
      queries.push(`tmdbId=${q.get('tmdbId')}`);
      return { data: pages[q.get('tmdbId') ?? ''] ?? [] };
    },
    urls
  );
  return { tmdb, tracker, mdblist };
};

test('lists of films the user follows', async (t) => {
  const queries: string[] = [];
  const { tmdb, tracker, mdblist } = await listFakes(t, queries);
  const ups = [
    upload({ id: 1, name: 'Uomo.di.Rame.2008.1080p.WEB-DL.ITA-ME', category: 'Movie', type: 'WEB-DL', resolution: '1080p', tmdbId: 1726 }),
    upload({ id: 2, name: 'Futuro Mio 2099 2160p UHD BluRay REMUX DV HDR ITA-ME', category: 'Movie', type: 'Remux', resolution: '2160p', tmdbId: 8888 }),
  ];

  // Without an MDBList key the lists are not checked
  const without = newChecker(tmdb, tracker, ups);
  assert.equal(await without.c.checkLists(signal), '');
  assert.equal(await without.store.gapsCheckedAt(KIND_LIST), null);

  const { c, store } = newChecker(tmdb, tracker, ups, mdblist);
  for (const l of [
    { path: 'me/universo', title: 'Universo di Prova' },
    { path: 'me/studio', title: 'Studio Lanterna' },
    { path: 'me/empty', title: '' },
    { path: 'me/gone', title: 'Sparita' },
  ]) {
    await store.addGapList({ source: 'mdblist', ...l });
  }
  await assert.rejects(store.addGapList({ source: 'mdblist', path: 'me/universo', title: '' }));

  assert.equal(await c.checkLists(signal), '3 collections, 6 missing films, 1 list not found');
  const groups = await groupsOf(store, KIND_LIST);
  assert.deepEqual([...groups.keys()].sort(), ['mdblist:me/empty', 'mdblist:me/gone', 'mdblist:me/studio', 'mdblist:me/universo']);

  let g = groups.get('mdblist:me/universo')!;
  assert.deepEqual([g.kind, g.title, g.year, g.status, g.sourceUrl, g.searchUrl, g.mine.length], [
    KIND_LIST,
    'Universo di Prova',
    '2008',
    STATUS_OK,
    'https://mdblist.com/lists/me/universo',
    '',
    2,
  ]);
  // In the order of the list, once each, without the film not out yet unless it is the user's
  assert.deepEqual(g.units.map((u) => [u.number, u.tmdbId]), [[1, 1726], [2, 1724], [3, 10138], [4, 8888]]);
  assert.equal(g.units[1].name, 'Il Colosso di Pietra');
  assert.deepEqual(g.rows.map((r) => r.quality.label), ['2160p Remux DV HDR ITA', '1080p WEB-DL ITA']);
  assert.deepEqual(g.rows[1].cells.map((c) => c.state), [STATE_MINE, STATE_AVAILABLE, STATE_ABSENT, STATE_OTHER_QUALITY]);

  // None of the user's films: no rows, but the films are there
  g = groups.get('mdblist:me/empty')!;
  assert.deepEqual([g.title, g.status, g.rows.length, g.units.length, g.year], ['me/empty', STATUS_OK, 0, 1, '1995']);
  // Only in a 1080p Encode: off the films' ladder (issue #219), below the minimum quality
  apply(g, NO_PREFS, []);
  assert.deepEqual([g.parts?.length, g.parts?.[0].state, g.partTotals.missing], [1, PART_BELOW, 1]);

  g = groups.get('mdblist:me/gone')!;
  assert.deepEqual([g.status, g.title], [STATUS_UNVERIFIABLE, 'Sparita']);
  assert.ok(g.note);

  // A film in two lists is searched once
  assert.equal(queries.filter((q) => q === 'tmdbId=10138').length, 1);

  // Removing a list takes its results and choices away
  await store.setGapMark({ kind: KIND_LIST, group: 'mdblist:me/studio', action: ACTION_HIDE, quality: '', unit: 0, torrent: 0, value: '' });
  const studio = (await store.gapLists()).find((l) => l.path === 'me/studio')!;
  assert.ok(await store.deleteGapList(studio.id, () => KIND_LIST));
  assert.equal(await store.gapGroup(KIND_LIST, 'mdblist:me/studio'), null);
  assert.deepEqual(await store.gapMarks(KIND_LIST), []);
});

// Lists of series (issue #229)

test('lists of series the user follows', async (t) => {
  const tmdb = await fakeTmdb(t, {
    '/3/tv/100': `{"id":100,"name":"Serie Test","first_air_date":"2019-03-01","seasons":[
      {"season_number":0,"name":"Speciali","air_date":"2019-01-01"},
      {"season_number":1,"name":"Season 1","air_date":"2019-03-01"},
      {"season_number":2,"name":"Season 2","air_date":"2020-03-01"},
      {"season_number":3,"name":"Season 3","air_date":"2021-03-01"},
      {"season_number":4,"name":"Season 4","air_date":"2022-03-01"},
      {"season_number":5,"name":"Season 5","air_date":"2023-03-01"},
      {"season_number":6,"name":"Season 6","air_date":"2099-03-01"}]}`,
    '/3/tv/200': `{"id":200,"name":"Altra Serie","first_air_date":"2019-05-01","seasons":[
      {"season_number":1,"name":"Season 1","air_date":"2019-05-01"},
      {"season_number":2,"name":"Season 2","air_date":"2021-05-01"}]}`,
    '/3/tv/300': '{"id":300,"name":"Serie Futura","first_air_date":"2099-01-01","seasons":[{"season_number":1,"air_date":"2099-01-01"}]}',
  });
  const asked: string[] = [];
  const mdblist = await serve(t, (_req, url, res) => {
    asked.push(url.pathname);
    if (url.pathname === '/lists/me/drama/items/show') {
      return send(res, `{"movies":[],"shows":[
        {"id":200,"rank":2,"title":"Other Series","mediatype":"show"},
        {"id":100,"rank":1,"title":"Test Series","mediatype":"show"},
        {"id":300,"rank":3,"title":"Future Series","mediatype":"show"},
        {"id":null,"rank":4,"title":"Unknown","mediatype":"show"}]}`);
    }
    send(res, { error: 'not found' }, 404);
  });
  const pages: Record<string, unknown[]> = {
    '100': [
      torrent(1, 'Serie.Test.S01-S03.1080p.WEB-DL.ITA-ME', 'TV', 'WEB-DL', '1080p', '2024-01-01T10:00:00Z', { tmdb_id: 100 }),
      torrent(2, 'Serie.Test.S04.1080p.WEB-DL.ITA-ALTRI', 'TV', 'WEB-DL', '1080p', '2024-01-01T10:00:00Z', { tmdb_id: 100 }),
      torrent(3, 'Serie.Test.S05.720p.WEB-DL.ITA-ALTRI', 'TV', 'WEB-DL', '720p', '2024-01-01T10:00:00Z', { tmdb_id: 100 }),
      // A film with the same TMDB id: not the series
      torrent(4, 'Un.Film.2019.S01.1080p.WEB-DL.ITA-Z', 'Movie', 'WEB-DL', '1080p', '2024-01-01T10:00:00Z', { tmdb_id: 100 }),
    ],
    '200': [torrent(5, 'Altra.Serie.S01.1080p.WEB-DL.ITA-Y', 'TV', 'WEB-DL', '1080p', '2024-01-01T10:00:00Z', { tmdb_id: 200 })],
  };
  const tracker = await fakeTracker(t, (q) => ({ data: pages[q.get('tmdbId') ?? ''] ?? [] }), []);
  const ups = [upload({ id: 1, name: 'Serie.Test.S01-S03.1080p.WEB-DL.ITA-ME', category: 'TV', type: 'WEB-DL', resolution: '1080p', tmdbId: 100 })];
  const { c, store } = newChecker(tmdb, tracker, ups, mdblist);
  await store.addGapList({ source: 'mdblist', path: 'me/drama', mediatype: 'show', title: 'Drammi di Prova' });
  // The same list followed as a list of films too: two lists, one per kind
  await store.addGapList({ source: 'mdblist', path: 'me/drama', mediatype: 'movie', title: '' });
  await assert.rejects(store.addGapList({ source: 'mdblist', path: 'me/drama', mediatype: 'show', title: '' }));

  assert.equal(await c.checkSeriesLists(signal), '1 collection of series, 2 missing series');
  assert.ok(asked.every((p) => p.endsWith('/items/show')));
  const g = (await groupsOf(store, KIND_SERIES_LIST)).get('mdblist:me/drama')!;
  assert.deepEqual([g.kind, g.title, g.year, g.status, g.mine.length], [KIND_SERIES_LIST, 'Drammi di Prova', '2019', STATUS_OK, 1]);
  // In the order of the list, without the series not out yet nor the one TMDB does not know
  assert.deepEqual(g.units.map((u) => [u.number, u.tmdbId, u.name, u.seasons]), [
    [1, 100, 'Serie Test', [1, 2, 3, 4, 5]],
    [2, 200, 'Altra Serie', [1, 2]],
  ]);
  assert.deepEqual(g.units[0].versions.map((v) => [v.id, v.seasons]), [[1, [1, 2, 3]], [2, [4]], [3, [5]]]);
  // By quality: no quality holds every season
  assert.deepEqual(g.rows.map((r) => r.quality.label), ['1080p WEB-DL ITA']);
  assert.deepEqual(g.rows[0].cells.map((c) => c.state), [STATE_OTHER_QUALITY, STATE_OTHER_QUALITY]);

  // By part: every season of the first only with the 720p (off the series' ladder), the second has one of two
  apply(g, NO_PREFS, []);
  assert.deepEqual(g.parts?.map((p) => [p.state, p.seasons]), [
    [PART_BELOW, [1, 2, 3, 4, 5]],
    [PART_PARTIAL, [1]],
  ]);
  assert.equal(g.partTotals.missing, 2);
  // With the 720p on the ladder, others fill the user's gaps
  apply(g, NO_PREFS, [], new Set(), parseLadder('1080p WEB-DL, 720p WEB-DL'));
  assert.deepEqual(g.parts?.map((p) => [p.state, p.best?.id]), [
    [STATE_AVAILABLE, 2],
    [PART_PARTIAL, 5],
  ]);
  // Banning the group of the 720p: only banned groups fill the gaps
  apply(g, NO_PREFS, [], new Set(['altri']), parseLadder('1080p WEB-DL, 720p WEB-DL'));
  assert.equal(g.parts?.[0].state, 'banned');

  // The lists of films leave the list of series alone
  assert.equal((await groupsOf(store, KIND_LIST)).size, 0);
  // Removing the list of series takes only its results away
  const drama = (await store.gapLists()).find((l) => l.mediatype === 'show')!;
  assert.ok(await store.deleteGapList(drama.id, () => KIND_SERIES_LIST));
  assert.equal(await store.gapGroup(KIND_SERIES_LIST, 'mdblist:me/drama'), null);
  assert.equal((await store.gapLists()).length, 1);
});

test('a check of one kind leaves the others alone', async (t) => {
  const { tmdb, tracker, mdblist } = await listFakes(t, []);
  const { c, store } = newChecker(tmdb, tracker, [], mdblist);
  c.results.set(KIND_SERIES, '2 series, 1 missing season');
  await c.check(signal, new Set([KIND_LIST]));
  assert.equal(await store.gapsCheckedAt(KIND_SERIES), null);
  assert.ok(await store.gapsCheckedAt(KIND_LIST));
  const s = c.getState();
  assert.deepEqual([s.running, s.lastResult, s.lastError], [false, '2 series, 1 missing season · 0 collections, 0 missing films', '']);
});

test('woken: the kinds asked, then the nightly time again', async (t) => {
  const { tmdb, tracker, mdblist } = await listFakes(t, []);
  const { c, store } = newChecker(tmdb, tracker, [], mdblist);
  c.now = () => new Date();
  const stop = new AbortController();
  const running = c.run(stop.signal);
  c.wake(KIND_LIST);
  for (let i = 0; i < 100 && !(await store.gapsCheckedAt(KIND_LIST)); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(await store.gapsCheckedAt(KIND_LIST));
  assert.equal(await store.gapsCheckedAt(KIND_SERIES), null);
  stop.abort();
  await running;
});
