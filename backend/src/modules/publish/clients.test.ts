// The clients of the publishing module against fake services (issue #205): ported from bookrr's
// internal/mdblist/mdblist_test.go and internal/unit3d/uploads_test.go, with made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { ListNotFoundError, MdbListClient, imdbNumber, parseListUrl } from './mdblist.js';
import { TmdbClient, TmdbNotFoundError } from './tmdb.js';
import { Unit3dClient } from './unit3d.js';
import { RateLimitError, withRetry } from './http.js';

type Handler = (req: http.IncomingMessage, url: URL, res: http.ServerResponse) => void;

/** A fake service on a free port, closed at the end of the test. */
const serve = async (t: { after: (f: () => void) => void }, handler: Handler): Promise<string> => {
  const server = http.createServer((req, res) => handler(req, new URL(req.url!, 'http://x'), res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const json = (res: http.ServerResponse, body: unknown, status = 200, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

test('MDBList: list addresses', () => {
  const ok: Record<string, string> = {
    'https://mdblist.com/lists/utente/universo-di-prova': 'utente/universo-di-prova',
    'https://www.mdblist.com/lists/utente/universo-di-prova/': 'utente/universo-di-prova',
    'https://mdblist.com/lists/user/studio/json': 'user/studio',
    'https://mdblist.com/lists/user/studio?sort=rank': 'user/studio',
    ' user/classici ': 'user/classici',
    'https://mdblist.com/lists/user/external/12345': 'user/external/12345',
  };
  for (const [input, want] of Object.entries(ok)) assert.equal(parseListUrl(input), want, input);
  for (const bad of [
    'mdblist.com/lists/user/studio',
    'https://example.org/lists/user/studio',
    'https://mdblist.com/lists/user',
    'https://mdblist.com/lists/official/movies/top',
    'https://mdblist.com/lists/user/studio/extra',
    '../..',
    'user/../../etc',
  ]) {
    assert.throws(() => parseListUrl(bad), undefined, bad);
  }
});

test('MDBList: the films of a list, in its order, across the pages', async (t) => {
  const asked: string[] = [];
  const base = await serve(t, (_req, url, res) => {
    if (url.searchParams.get('apikey') !== 'KEY') return json(res, { error: 'no' }, 401);
    asked.push(`${url.pathname}?offset=${url.searchParams.get('offset')}`);
    switch (`${url.pathname}/${url.searchParams.get('offset')}`) {
      case '/lists/user/universo/items/movie/0':
        return json(
          res,
          {
            movies: [
              { id: 9001, rank: 1, title: 'Lanterna Grigia', imdb_id: 'tt9000001', mediatype: 'movie' },
              { id: 9003, rank: 3, title: 'Lanterna Grigia 2', imdb_id: 'tt9000003', mediatype: 'movie' },
            ],
            shows: [],
          },
          200,
          { 'x-has-more': 'true' }
        );
      case '/lists/user/universo/items/movie/2':
        return json(res, {
          movies: [
            { id: 9002, rank: 2, title: 'La Lanterna Accesa', imdb_id: 'tt9000002', mediatype: 'movie' },
            { id: null, rank: 4, title: 'Senza TMDB', imdb_id: 'tt0000001', mediatype: 'movie' },
          ],
          shows: [],
        });
      case '/external/lists/77/items//0':
        return json(res, [
          { id: 10, rank: 0, title: 'A', mediatype: 'movie' },
          { id: 20, rank: 1, title: 'Serie', mediatype: 'show' },
        ]);
      // The series of a list (issue #229): the kind comes from the array when the item lacks it
      case '/lists/user/universo/items/show/0':
        return json(res, { movies: [], shows: [{ id: 501, rank: 1, title: 'Serie della Lanterna' }] });
      default:
        return json(res, { error: 'not found' }, 404);
    }
  });
  const c = new MdbListClient('KEY', base);
  c.pacer.minIntervalMs = 0;
  const items = await c.items('user/universo');
  assert.deepEqual(items.map((it) => it.tmdbId), [9001, 9002, 9003, 0]);
  assert.equal(imdbNumber(items[3].imdbId), 1);
  assert.equal(items[0].title, 'Lanterna Grigia');
  assert.deepEqual(asked, ['/lists/user/universo/items/movie?offset=0', '/lists/user/universo/items/movie?offset=2']);
  // Lists mirrored from elsewhere: the films only, or the series only
  const external = await c.items('someone/external/77');
  assert.deepEqual(external.map((it) => it.tmdbId), [10]);
  assert.deepEqual((await c.items('someone/external/77', 'show')).map((it) => it.tmdbId), [20]);
  const shows = await c.items('user/universo', 'show');
  assert.deepEqual(shows.map((it) => [it.tmdbId, it.mediatype]), [[501, 'show']]);
  // How many films and series, to tell what to follow the list as
  assert.deepEqual(await c.counts('user/universo'), { movies: 4, shows: 1 });
  assert.deepEqual(await c.counts('someone/external/77'), { movies: 1, shows: 1 });
  await assert.rejects(c.items('user/gone'), ListNotFoundError);
});

test('MDBList: a list, and the errors', async (t) => {
  const base = await serve(t, (_req, url, res) => {
    switch (url.pathname) {
      case '/lists/user/universo':
        return json(res, [{ id: 5, name: 'Universo di prova', slug: 'universo', items: 34, user_name: 'user' }]);
      case '/lists/user/empty':
        return json(res, []);
      case '/lists/user/error':
        return json(res, { response: false, error: 'List not found' });
      case '/lists/user/limit':
        return json(res, { error: 'API Limit Reached!' }, 429);
      default:
        return json(res, {}, 403);
    }
  });
  const c = new MdbListClient('KEY', base);
  c.pacer.minIntervalMs = 0;
  const l = await c.list('user/universo');
  assert.equal(l.name, 'Universo di prova');
  assert.equal(l.items, 34);
  for (const p of ['user/empty', 'user/error']) await assert.rejects(c.list(p), ListNotFoundError, p);
  await assert.rejects(c.list('user/limit'), /rate limit/);
  await assert.rejects(c.list('user/key'), /MDBLIST_API_KEY/);
});

test('TMDB: v3 key in the query, v4 token as a header, not found and rate limit', async (t) => {
  const seen: { key: string | null; auth: string | undefined }[] = [];
  let limited = true;
  const base = await serve(t, (req, url, res) => {
    seen.push({ key: url.searchParams.get('api_key'), auth: req.headers.authorization });
    if (url.pathname === '/movie/9001') {
      if (limited) {
        limited = false;
        return json(res, {}, 429, { 'retry-after': '1' });
      }
      return json(res, { id: 9001, title: 'Lanterna Grigia', original_title: 'Grey Lantern', release_date: '2009-03-01', imdb_id: 'tt9000001', belongs_to_collection: { id: 77, name: 'Lanterne' } });
    }
    if (url.pathname === '/find/tt0000042') return json(res, { movie_results: [] });
    return json(res, {}, 404);
  });
  const c = new TmdbClient('chiave-v3', base);
  c.pacer.minIntervalMs = 0;
  await assert.rejects(c.movie(9001), RateLimitError);
  const m = await withRetry(() => c.movie(9001));
  assert.equal(m.belongs_to_collection?.id, 77);
  assert.equal(seen[0].key, 'chiave-v3');
  await assert.rejects(c.tv(1), TmdbNotFoundError);
  await assert.rejects(c.findMovieByImdb(42), TmdbNotFoundError);

  const token = `eyJ${'a'.repeat(40)}.${'b'.repeat(20)}.${'c'.repeat(10)}`;
  const v4 = new TmdbClient(token, base);
  v4.pacer.minIntervalMs = 0;
  await assert.rejects(v4.tv(1), TmdbNotFoundError);
  assert.equal(seen.at(-1)!.key, null);
  assert.equal(seen.at(-1)!.auth, `Bearer ${token}`);
});

test('UNIT3D: username and the torrents of a film across the pages, without following other hosts', async (t) => {
  const queries: URLSearchParams[] = [];
  let pages: unknown[][] = [];
  const base = await serve(t, (req, url, res) => {
    if (req.headers.authorization !== 'Bearer KEY') return json(res, {}, 401);
    if (url.pathname === '/api/user') return json(res, { data: { username: 'utente-demo', group: 'Uploader' } });
    if (url.pathname !== '/api/torrents/filter') return json(res, {}, 404);
    const q = url.searchParams;
    queries.push(q);
    assert.equal(q.get('tmdbId') ?? q.get('collectionId'), q.has('tmdbId') ? '9001' : '5');
    assert.equal(q.get('perPage'), '100');
    assert.equal(q.get('wayfinderr_user'), 'utente-demo');
    const page = q.get('cursor') === 'eyJpZCI6MTB9' ? 1 : Number(q.get('page') ?? 0);
    const body: Record<string, unknown> = { data: pages[page], links: { next: null }, meta: { next_cursor: null } };
    if (page + 1 < pages.length) {
      if (page === 0) body.meta = { next_cursor: 'eyJpZCI6MTB9' };
      else body.links = { next: `https://elsewhere.example.org/api/torrents/filter?page=${page + 1}` };
    }
    return json(res, body);
  });
  const torrent = (id: unknown, name: string, attrs: Record<string, unknown> = {}) => ({
    type: 'torrent', id, attributes: { name, size: 1234, details_link: `${base}/torrents/${id}`, ...attrs },
  });
  pages = [
    [torrent(12, 'Uno', {
      category: 'Movies', type: 'WEB-DL', resolution: '2160p', seeders: 7, leechers: '1', times_completed: 30, tmdb_id: 9001,
      imdb_id: 'tt9000001', tvdb_id: null, personal_release: true, created_at: '2024-05-01T10:00:00.000000Z', size: 1.5e10,
    })],
    [torrent('13', 'Due', { personal_release: 0, created_at: '2024-06-02 08:30:00', tvdb_id: '', seeders: 2.0 })],
    [torrent('14', 'Tre', { personal_release: '1', imdb_id: 123 })],
  ];
  const c = new Unit3dClient(base, 'KEY');
  c.pacer.minIntervalMs = 0;
  const name = await c.username();
  assert.equal(name, 'utente-demo');
  const ts = await c.byTmdb(9001, name);
  assert.equal(ts.length, 3);
  assert.equal(queries.length, 3);
  const u = ts[0];
  assert.deepEqual(
    [u.id, u.name, u.category, u.type, u.resolution, u.size, u.seeders, u.leechers, u.timesCompleted, u.tmdbId, u.imdbId, u.tvdbId, u.personalRelease, u.createdAt],
    [12, 'Uno', 'Movies', 'WEB-DL', '2160p', 15000000000, 7, 1, 30, 9001, 9000001, 0, true, '2024-05-01T10:00:00Z']
  );
  assert.ok(u.detailsLink.endsWith('/torrents/12'));
  assert.deepEqual([ts[1].id, ts[1].personalRelease, ts[1].createdAt, ts[1].seeders], [13, false, '2024-06-02T08:30:00Z', 2]);
  assert.deepEqual([ts[2].id, ts[2].personalRelease, ts[2].imdbId], [14, true, 123]);
  // The filters stay even when the "next" link drops them
  assert.equal(queries[2].get('page'), '2');

  // A torrent without a valid id is an error, not a silent skip
  pages = [[torrent('abc', 'X')]];
  await assert.rejects(c.byTmdb(9001, name), /invalid upload id/);
  // check stops a tracker that answers with every torrent it has
  pages = [[torrent(1, 'Uno')]];
  await assert.rejects(
    c.byCollection(5, name, () => {
      throw new Error('not a saga filter');
    }),
    /not a saga filter/
  );
});

test('UNIT3D: the uploads of the user, across the pages, oldest first and once each (issue #211)', async (t) => {
  const asked: URLSearchParams[] = [];
  const base = await serve(t, (req, url, res) => {
    if (req.headers.authorization !== 'Bearer KEY') return json(res, {}, 401);
    if (url.pathname === '/api/user') return json(res, { username: 'utente-demo' });
    if (url.pathname !== '/api/torrents/filter') return json(res, {}, 404);
    const q = url.searchParams;
    asked.push(q);
    const torrent = (id: number, name: string, attrs: Record<string, unknown> = {}) => ({ type: 'torrent', id, attributes: { name, ...attrs } });
    if (q.get('page') === '2') {
      // The same upload again on the next page (an upload moved during the read): kept once
      return json(res, { data: [torrent(41, 'Serie di Prova S01', { category: 'TV', tvdb_id: 77 }), torrent(42, 'Le Vele di Corallo')], links: { next: null } });
    }
    return json(res, {
      data: [
        torrent(42, 'Le Vele di Corallo 1994 2160p UHD BluRay REMUX-GRUPPO', {
          category: 'Movie', type: 'Remux', resolution: '2160p', tmdb_id: 900001, imdb_id: 'tt9000010', personal_release: 1,
          created_at: '2026-01-02T03:04:05.000000Z', details_link: 'https://tracker.example.invalid/torrents/42',
        }),
      ],
      links: { next: `${base}/api/torrents/filter?page=2` },
    });
  });
  const c = new Unit3dClient(base, 'KEY');
  c.pacer.minIntervalMs = 0;
  const ups = await c.uploads();
  assert.deepEqual(asked.map((q) => [q.get('uploader'), q.get('wayfinderr_user'), q.get('perPage')]), [
    ['utente-demo', 'utente-demo', '100'],
    ['utente-demo', 'utente-demo', '100'],
  ]);
  assert.deepEqual(ups.map((u) => [u.id, u.tmdbId, u.tvdbId, u.personalRelease]), [[41, 0, 77, false], [42, 900001, 0, true]]);
  assert.deepEqual(ups[1], {
    id: 42, name: 'Le Vele di Corallo 1994 2160p UHD BluRay REMUX-GRUPPO', category: 'Movie', type: 'Remux', resolution: '2160p',
    tmdbId: 900001, imdbId: 9000010, tvdbId: 0, personalRelease: true, createdAt: '2026-01-02T03:04:05Z',
    detailsLink: 'https://tracker.example.invalid/torrents/42',
  });
  await assert.rejects(new Unit3dClient(base, 'WRONG').uploads(), /UNIT3D_API_KEY/);
});
