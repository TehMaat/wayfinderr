import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import type { TrackerUpload } from './unit3d.js';
import { annotatePlan, annotateUploads, bestOf, better, BestResolution, discsOf, filmsOf, planFilm, PlanFilm, rankingOf, top } from './best.js';
import { DEFAULT_MOVIE_LADDER, DEFAULT_SERIES_LADDER, parseLadder } from './ladder.js';
import { Finder, FinderStore, parseRecheck } from './finder.js';
import { ProwlarrClient, ProwlarrRelease } from './prowlarr.js';

const serve = async (handler: (req: IncomingMessage, res: import('http').ServerResponse) => void) => {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
};

const upload = (u: Partial<TrackerUpload>): TrackerUpload => ({
  id: 1, name: '', category: 'Movie', type: '', resolution: '', tmdbId: 0, imdbId: 0, tvdbId: 0,
  personalRelease: false, createdAt: '2026-01-01T00:00:00Z', detailsLink: '', ...u,
});

const rel = (r: Partial<ProwlarrRelease>): ProwlarrRelease => ({
  title: '', indexer: '', infoUrl: '', size: 0, seeders: 0, imdbId: 0, tmdbId: 0, guid: '', downloadUrl: '', torrent: true, bluRay: false, ...r,
});

test('a search asks every indexer by the ids of the film', async () => {
  let got: IncomingMessage | null = null;
  const srv = await serve((req, res) => {
    got = req;
    res.end(`[
      {"title": "Lantern.Bay.2019.2160p.UHD.BluRay.x265-EXAMPLE", "indexer": "A", "infoUrl": "https://a.example.invalid/1", "size": 123, "seeders": 4, "imdbId": 133093, "tmdbId": 603,
        "protocol": "torrent", "downloadUrl": "http://p/1/download", "categories": [{"id": 2000}, {"id": 2050}, {"id": 100001}]},
      {"title": "Lantern.Bay.2019.1080p.WEB-DL", "indexer": "B", "guid": "https://b.example.invalid/2", "seeders": null, "imdbId": "tt0133093", "protocol": "usenet"}
    ]`);
  });
  const c = new ProwlarrClient(`${srv.url}/`, 'key');
  c.minIntervalMs = 0;
  const found = await c.searchMovie(133093, 603);
  await srv.close();
  const req = got as unknown as IncomingMessage;
  const url = new URL(req.url!, srv.url);
  assert.equal(url.pathname, '/api/v1/search');
  assert.equal(req.headers['x-api-key'], 'key');
  assert.equal(url.searchParams.get('query'), '{ImdbId:tt0133093}{TmdbId:603}');
  assert.equal(url.searchParams.get('type'), 'movie');
  assert.equal(url.searchParams.get('categories'), '2000');
  assert.deepEqual(found, [
    rel({ title: 'Lantern.Bay.2019.2160p.UHD.BluRay.x265-EXAMPLE', indexer: 'A', infoUrl: 'https://a.example.invalid/1', size: 123, seeders: 4, imdbId: 133093, tmdbId: 603, downloadUrl: 'http://p/1/download', bluRay: true }),
    rel({ title: 'Lantern.Bay.2019.1080p.WEB-DL', indexer: 'B', infoUrl: 'https://b.example.invalid/2', guid: 'https://b.example.invalid/2', imdbId: 133093, torrent: false }),
  ]);
});

test('a rejected key says which setting to check', async () => {
  const srv = await serve((_req, res) => {
    res.statusCode = 401;
    res.end();
  });
  const c = new ProwlarrClient(srv.url, 'bad');
  c.minIntervalMs = 0;
  await assert.rejects(c.searchMovie(1, 0), /PROWLARR_API_KEY/);
  await srv.close();
});

/** The default ladders (issue #219). */
const MOVIES = parseLadder(DEFAULT_MOVIE_LADDER);
const SERIES = parseLadder(DEFAULT_SERIES_LADDER);

test('the best release of a film', () => {
  const f = filmsOf([upload({ name: 'Lantern.Bay.2019.1080p.BluRay.REMUX-ME', resolution: '1080p', tmdbId: 603, imdbId: 133093 })], MOVIES)[0];
  let b = bestOf(f, [
    // Another film, by id
    rel({ title: 'Other.Film.2001.2160p.WEB-DL', tmdbId: 999 }),
    // No ids: another film by title, and the same title another year
    rel({ title: 'Lantern.Bay.Returns.2003.2160p.WEB-DL' }),
    rel({ title: 'Lantern.Bay.2021.2160p.WEB-DL' }),
    // An upscale is not a 2160p
    rel({ title: 'Lantern.Bay.2019.2160p.AI.Upscale', tmdbId: 603 }),
    rel({ title: 'Lantern.Bay.2019.720p.HDTV', tmdbId: 603 }),
    // Off the ladder: the Encodes, even more seeded and in 2160p
    rel({ title: 'Lantern Bay 2019 2160p UHD BluRay x265', indexer: 'B', seeders: 9 }),
    rel({ title: 'Lantern.Bay.2019.2160p.BluRay.x265-LOW', indexer: 'C', seeders: 2 }),
    // No ids, same title and year: the most seeded 2160p WEB-DL
    rel({ title: 'Lantern.Bay.2019.2160p.WEB-DL', indexer: 'A', seeders: 3, tmdbId: 603 }),
    rel({ title: 'Lantern Bay 2019 2160p AMZN WEB-DL', indexer: 'D', infoUrl: 'https://d.example.invalid', seeders: 5 }),
  ], '2026-10-01T12:00:00.000Z', MOVIES);
  assert.deepEqual(
    [b.resolution, b.type, b.indexer, b.url, b.results, b.film, b.ranking],
    ['2160p', 'WEB-DL', 'D', 'https://d.example.invalid', 5, 'tmdb:603', rankingOf(MOVIES)]
  );
  // The 1080p Remux is above every WEB-DL; a Remux below 1080p is off the ladder
  b = bestOf(f, [
    rel({ title: 'Lantern.Bay.2019.2160p.WEB-DL', seeders: 50, tmdbId: 603 }),
    rel({ title: 'Lantern.Bay.2019.1080p.BluRay.REMUX', indexer: 'R', seeders: 1, tmdbId: 603 }),
    rel({ title: 'Lantern.Bay.2019.720p.BluRay.REMUX', seeders: 9, tmdbId: 603 }),
  ], '', MOVIES);
  assert.deepEqual([b.resolution, b.type, b.indexer], ['1080p', 'Remux', 'R']);
  // Nothing on the ladder: none, but the releases found are counted
  b = bestOf(f, [
    rel({ title: 'Lantern.Bay.2019.2160p.BluRay.x265', seeders: 50, tmdbId: 603 }),
    rel({ title: 'Lantern.Bay.2019.720p.BluRay.REMUX', seeders: 9, tmdbId: 603 }),
    rel({ title: 'Lantern.Bay.2019.2160p.WEBRip', seeders: 9, tmdbId: 603 }),
  ], '', MOVIES);
  assert.deepEqual([b.resolution, b.results], ['', 3]);
  // Up to a Remux: the full discs are not counted
  b = bestOf(f, [
    rel({ title: 'Lantern.Bay.2019.COMPLETE.UHD.BLURAY-EXAMPLE', seeders: 50, tmdbId: 603 }),
    rel({ title: 'Lantern.Bay.2019.1080p.BluRay.AVC.DTS-HD.MA.5.1-EXAMPLE', seeders: 50, tmdbId: 603, bluRay: true }),
    rel({ title: 'Lantern.Bay.2019.2160p.WEB-DL', indexer: 'W', tmdbId: 603 }),
  ], '', MOVIES);
  assert.deepEqual([b.resolution, b.type, b.indexer, b.results], ['2160p', 'WEB-DL', 'W', 1]);
  b = bestOf(f, [], '', MOVIES);
  assert.deepEqual([b.resolution, b.results], ['', 0]);
});

test('the ladder decides what is better', () => {
  const cases: [[string, string], [string, string], boolean][] = [
    // The 1080p Remux is above every WEB-DL
    [['Remux', '1080p'], ['WEB-DL', '2160p'], true],
    [['WEB-DL', '2160p'], ['Remux', '1080p'], false],
    [['WEB-DL', '2160p'], ['WEB-DL', '1080p'], true],
    // Off the ladder: the Encodes, even in 2160p, and the Remux below 1080p
    [['WEB-DL', '1080p'], ['Encode', '2160p'], true],
    [['Encode', '2160p'], ['WEB-DL', '1080p'], false],
    [['WEB-DL', '1080p'], ['Remux', '720p'], true],
    [['WEB-DL', '1080p'], ['', '2160p'], true],
    // Two off the ladder (the user's own uploads may be): the type, then the resolution
    [['Encode', '1080p'], ['WEBRip', '2160p'], true],
    // A Full Disc counts as a Remux; a 4320p Remux is on the step of the 2160p
    [['Remux', '2160p'], ['Full Disc', '1080p'], true],
    [['Remux', '1080p'], ['Full Disc', '1080p'], false],
    [['Full Disc', '1080p'], ['Remux', '1080p'], false],
    [['Remux', '4320p'], ['Remux', '1080p'], true],
  ];
  for (const [[ta, ra], [tb, rb], want] of cases) {
    assert.equal(better({ type: ta, res: ra }, { type: tb, res: rb }, MOVIES), want, `${ta} ${ra} / ${tb} ${rb}`);
  }
  assert.ok(top({ type: 'Full Disc', res: '2160p' }, MOVIES));
  assert.ok(top({ type: 'Remux', res: '2160p' }, MOVIES));
  assert.ok(top({ type: 'Remux', res: '4320p' }, MOVIES));
  assert.ok(!top({ type: 'Remux', res: '1080p' }, MOVIES));
  assert.ok(!top({ type: 'WEB-DL', res: '2160p' }, MOVIES));
  // Another ladder, another order: the series' has no Remux
  assert.ok(better({ type: 'WEB-DL', res: '1080p' }, { type: 'Remux', res: '2160p' }, SERIES));
  assert.ok(top({ type: 'WEB-DL', res: '2160p' }, SERIES));
});

class MemoryFinderStore implements FinderStore {
  found = new Map<string, BestResolution>();
  plan: PlanFilm[] = [];
  async bestResolutions() {
    return new Map(this.found);
  }
  async saveBestResolution(b: BestResolution) {
    this.found.set(b.film, b);
  }
  async sourcingPlan() {
    return this.plan;
  }
}

const prowlarr = async (answer: (query: string) => Record<string, unknown>[]) => {
  const queries: string[] = [];
  const srv = await serve((req, res) => {
    const q = new URL(req.url!, 'http://x').searchParams.get('query') ?? '';
    queries.push(q);
    res.end(JSON.stringify(answer(q)));
  });
  const client = new ProwlarrClient(srv.url, 'k');
  client.minIntervalMs = 0;
  return { queries, client, close: srv.close };
};

test('a round searches the films due and the uploads tell what is better', async () => {
  const uploads = [
    upload({ id: 1, name: 'Lantern.Bay.2019.1080p.BluRay.REMUX-ME', resolution: '1080p', tmdbId: 603 }),
    upload({ id: 2, name: 'Copper.Lighthouse.2016.2160p.BluRay.REMUX-ME', type: 'Remux', resolution: '2160p', tmdbId: 438631 }),
    upload({ id: 3, name: 'Harbor.Bells.2017.1080p.BluRay-ME', resolution: '1080p', imdbId: 113277 }),
    upload({ id: 4, name: 'Show.S01.1080p.WEB-DL-ME', category: 'TV', resolution: '1080p', tmdbId: 603 }),
    upload({ id: 5, name: 'Old.Film.2000.720p-ME', resolution: '720p' }),
    // A 2160p WEB-DL is searched: there may be a Remux. The one found in 2160p WEB-DL is no better than a 1080p Remux
    upload({ id: 6, name: 'Paper.Comet.2020.1080p.BluRay.REMUX-ME', type: 'Remux', resolution: '1080p', tmdbId: 76170 }),
    upload({ id: 7, name: 'Northern.Signal.2018.2160p.WEB-DL-ME', type: 'WEB-DL', resolution: '2160p', tmdbId: 577922 }),
  ];
  const p = await prowlarr((q) => {
    if (q === '{TmdbId:603}') return [{ title: 'Lantern.Bay.2019.2160p.WEB-DL', indexer: 'A', tmdbId: 603 }];
    if (q === '{TmdbId:76170}') return [{ title: 'Paper.Comet.2020.Theatrical.Cut.2160p.MA.WEB-DL.DTS-HD.MA.7.1.H.265-EXAMPLE', tmdbId: 76170 }];
    if (q === '{TmdbId:577922}') return [{ title: 'Northern.Signal.2018.2160p.BluRay.REMUX', indexer: 'T', tmdbId: 577922 }];
    return [];
  });
  const store = new MemoryFinderStore();
  let now = new Date('2026-10-01T12:00:00Z');
  const f = new Finder(store, p.client, 7 * 86_400_000);
  f.now = () => now;
  await f.check(uploads);
  // Not the 2160p Remux, not the series, not the film with no ids
  assert.equal(p.queries.join(' '), '{TmdbId:603} {ImdbId:tt0113277} {TmdbId:76170} {TmdbId:577922}');
  const s = f.getState();
  assert.equal(s.lastError, '');
  assert.equal(s.done, 4);
  assert.match(s.lastResult, /^4 films searched, 1 /);
  // Searched again only once the recheck has passed
  now = new Date(now.getTime() + 6 * 86_400_000);
  await f.check(uploads);
  assert.equal(p.queries.length, 4);
  now = new Date(now.getTime() + 86_400_000);
  await f.check(uploads);
  assert.equal(p.queries.length, 8);
  await p.close();

  const byFilm = new Map(annotateUploads(uploads, store.found, MOVIES).map((b) => [b.film, b]));
  // The tracker does not give its type: read from the name, a Remux, better than the 2160p WEB-DL found
  const lantern = byFilm.get('tmdb:603')!;
  assert.deepEqual([lantern.resolution, lantern.type, lantern.mine, lantern.mineType, lantern.better], ['2160p', 'WEB-DL', '1080p', 'Remux', false]);
  const copper = byFilm.get('tmdb:438631')!;
  assert.deepEqual([copper.checkedAt, copper.mine, copper.mineType, copper.better], ['', '2160p', 'Remux', false]);
  const comet = byFilm.get('tmdb:76170')!;
  assert.deepEqual([comet.resolution, comet.type, comet.mine, comet.better], ['2160p', 'WEB-DL', '1080p', false]);
  const signal = byFilm.get('tmdb:577922')!;
  assert.deepEqual([signal.type, signal.mineType, signal.better, signal.indexer, signal.upload.id], ['Remux', 'WEB-DL', true, 'T', 7]);
  const bells = byFilm.get('imdb:113277')!;
  assert.equal(bells.resolution, '');
  assert.notEqual(bells.checkedAt, '');
  assert.equal(bells.better, false);
  assert.equal(byFilm.size, 5);
});

test('a film searched with an older ranking is searched again, even before the recheck', async () => {
  const uploads = [
    upload({ id: 1, name: 'Lantern.Bay.2019.1080p.WEB-DL-ME', resolution: '1080p', tmdbId: 603 }),
    upload({ id: 2, name: 'Harbor.Bells.2017.1080p.WEB-DL-ME', resolution: '1080p', tmdbId: 949 }),
  ];
  const now = new Date('2026-10-01T12:00:00Z');
  const recent = new Date(now.getTime() - 3_600_000).toISOString();
  const store = new MemoryFinderStore();
  const empty = { resolution: '', type: '', name: '', indexer: '', url: '', seeders: 0, results: 0, title: '' };
  store.found.set('tmdb:603', { ...empty, film: 'tmdb:603', resolution: '2160p', name: 'Lantern.Bay.2019.2160p.WEB-DL', checkedAt: recent, ranking: 0 });
  store.found.set('tmdb:949', { ...empty, film: 'tmdb:949', checkedAt: recent, ranking: rankingOf(MOVIES) });
  const p = await prowlarr(() => []);
  const f = new Finder(store, p.client, 7 * 86_400_000);
  f.now = () => now;
  await f.check(uploads);
  assert.equal(p.queries.join(' '), '{TmdbId:603}');
  // Another ladder: both are searched again, the oldest search first
  f.ladder = parseLadder('2160p Remux, 1080p Remux, 1080p WEB-DL');
  await f.check(uploads);
  await p.close();
  assert.equal(p.queries.join(' '), '{TmdbId:603} {TmdbId:949} {TmdbId:603}');
});

test('the title of a film is asked to TMDB once, the plan has its own', async () => {
  const uploads = [
    upload({ id: 1, name: 'lantern.bay.2019.1080p.web-dl-me', resolution: '1080p', tmdbId: 603 }),
    upload({ id: 2, name: 'Harbor.Bells.2017.1080p.WEB-DL-ME', resolution: '1080p', tmdbId: 949 }),
    upload({ id: 3, name: 'Copper.Bay.2015.1080p.WEB-DL-ME', resolution: '1080p', tmdbId: 777 }),
  ];
  const store = new MemoryFinderStore();
  store.plan = [{ tmdbId: 949, imdbId: 0, title: 'Le campane del porto', originalTitle: 'Harbor Bells', releaseDate: '2017-05-01' }];
  const p = await prowlarr(() => []);
  const asked: number[] = [];
  const titleOf = async (id: number) => {
    asked.push(id);
    if (id === 777) throw new Error('TMDB did not answer');
    return 'Lantern Bay';
  };
  let now = new Date('2026-10-01T12:00:00Z');
  const f = new Finder(store, p.client, 7 * 86_400_000, undefined, titleOf);
  f.now = () => now;
  await f.check(uploads);
  assert.deepEqual(asked, [603, 777]);
  assert.equal(store.found.get('tmdb:603')!.title, 'Lantern Bay');
  assert.equal(store.found.get('tmdb:949')!.title, 'Le campane del porto');
  // TMDB not answering does not stop the round: the page shows the release's title
  assert.equal(store.found.get('tmdb:777')!.title, '');
  assert.equal(f.getState().lastError, '');
  // Searched again: the title saved stays, the missing one is asked again
  now = new Date(now.getTime() + 8 * 86_400_000);
  await f.check(uploads);
  await p.close();
  assert.deepEqual(asked, [603, 777, 777]);
  assert.equal(store.found.get('tmdb:603')!.title, 'Lantern Bay');
});

test('the films of the plan still to source are searched with the uploads', async () => {
  const uploads = [upload({ id: 1, name: 'Lantern.Bay.2019.1080p.BluRay.REMUX-ME', type: 'Remux', resolution: '1080p', tmdbId: 603 })];
  const lantern: PlanFilm = { tmdbId: 603, imdbId: 133093, title: 'Lantern Bay', originalTitle: '', releaseDate: '2019-03-31' };
  const comet: PlanFilm = { tmdbId: 194, imdbId: 0, title: 'La cometa di carta', originalTitle: 'La Comète de Papier Mâchée', releaseDate: '2001-04-25' };
  const future: PlanFilm = { tmdbId: 999, imdbId: 0, title: 'Futuro', originalTitle: '', releaseDate: '2030-01-01' };
  const store = new MemoryFinderStore();
  store.plan = [lantern, comet, future];
  const p = await prowlarr((q) => {
    // No ids from this indexer: told by title and year, accents folded
    if (q === '{TmdbId:194}') {
      return [
        { title: 'La.Comete.de.Papier.Machee.2001.2160p.UHD.BluRay.REMUX-EXAMPLE', indexer: 'A' },
        { title: 'Altro.Film.2001.2160p.UHD.BluRay.REMUX-EXAMPLE', indexer: 'A' },
      ];
    }
    if (q === '{TmdbId:603}') return [{ title: 'Lantern.Bay.2019.2160p.BluRay.REMUX', tmdbId: 603 }];
    return [];
  });
  const f = new Finder(store, p.client, 7 * 86_400_000);
  f.now = () => new Date('2026-10-01T12:00:00Z');
  await f.check(uploads);
  assert.equal(p.queries.join(' '), '{TmdbId:603} {TmdbId:194}');
  assert.equal(f.getState().lastResult, '2 films searched, 1 in a better version than yours, 1 of the release plan');

  // Searched now, out of the rounds, even if not out yet
  await f.searchPlan([future]);
  assert.equal(p.queries.at(-1), '{TmdbId:999}');
  assert.deepEqual(f.getState().searching, []);
  await p.close();

  const best = annotatePlan([lantern, comet, future], uploads, store.found, MOVIES);
  const l = best.get(603)!;
  assert.deepEqual([l.resolution, l.mine, l.mineType, l.better], ['2160p', '1080p', 'Remux', true]);
  const c = best.get(194)!;
  assert.deepEqual([c.resolution, c.type, c.results, c.mine, c.better], ['2160p', 'Remux', 1, '', true]);
  const fu = best.get(999)!;
  assert.equal(fu.resolution, '');
  assert.notEqual(fu.checkedAt, '');
  assert.equal(fu.better, false);
});

test('the full discs of a film of the plan, best first', () => {
  const film = planFilm({ tmdbId: 77, imdbId: 0, title: 'Iron Tide: Riptide', originalTitle: '', releaseDate: '2023-05-01' });
  const discs = discsOf(film, [
    rel({ title: 'Iron.Tide.Riptide.2023.1080p.BluRay.AVC-EXAMPLE', indexer: 'A', tmdbId: 77, bluRay: true, seeders: 30, downloadUrl: 'http://p/1' }),
    rel({ title: 'Iron.Tide.Riptide.2023.COMPLETE.UHD.BLURAY-EXAMPLE', indexer: 'A', tmdbId: 77, seeders: 21, downloadUrl: 'http://p/2' }),
    rel({ title: 'Iron.Tide.Riptide.2023.COMPLETE.UHD.BLURAY-EXAMPLE', indexer: 'A', tmdbId: 77, seeders: 21, downloadUrl: 'http://p/2' }),
    rel({ title: 'Iron.Tide.Riptide.2023.2160p.UHD.BluRay.REMUX-EXAMPLE', indexer: 'A', tmdbId: 77 }),
    rel({ title: 'Iron.Tide.Riptide.2023.BD50-EXAMPLE', indexer: 'B', tmdbId: 77, seeders: 2 }),
    rel({ title: 'Iron.Tide.Riptide.2023.BD25-EXAMPLE', indexer: 'C', tmdbId: 77, torrent: false }),
  ]);
  assert.deepEqual(
    discs.map((d) => [d.title, d.quality, d.loadable]),
    [
      ['Iron.Tide.Riptide.2023.COMPLETE.UHD.BLURAY-EXAMPLE', '2160p Full Disc', true],
      ['Iron.Tide.Riptide.2023.1080p.BluRay.AVC-EXAMPLE', '1080p Full Disc', true],
      ['Iron.Tide.Riptide.2023.BD50-EXAMPLE', 'Full Disc', false],
    ]
  );
  assert.match(discs[0].id, /^[0-9a-f]{16}$/);
});

test('a .torrent through Prowlarr', async () => {
  let got: IncomingMessage | null = null;
  const srv = await serve((req, res) => {
    got = req;
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/prowlarr/1/download') return res.end('d4:infod4:name1:xee');
    if (path === '/prowlarr/2/download') {
      res.writeHead(301, { Location: 'magnet:?xt=urn:btih:abc' });
      return res.end();
    }
    if (path === '/prowlarr/3/download') return res.end(Buffer.alloc(100));
    res.statusCode = 404;
    res.end();
  });
  const c = new ProwlarrClient(`${srv.url}/prowlarr`, 'key');
  // On the host of Prowlarr as configured, whatever host the address has
  const data = await c.download('http://prowlarr.example.invalid:9696/prowlarr/1/download?apikey=key&link=abc', 50);
  assert.equal(data.toString(), 'd4:infod4:name1:xee');
  const req = got as unknown as IncomingMessage;
  assert.equal(req.headers['x-api-key'], 'key');
  assert.equal(new URL(req.url!, 'http://x').searchParams.get('link'), 'abc');
  await assert.rejects(c.download('http://p/prowlarr/2/download?apikey=key', 50), /magnet/);
  await assert.rejects(c.download('', 50), /magnet/);
  await assert.rejects(c.download('http://p/prowlarr/3/download', 50), /over/);
  await assert.rejects(c.download('http://p/prowlarr/9/download?apikey=secret', 50), (err: Error) => !err.message.includes('secret'));
  await srv.close();
});

test('the recheck of the searches', () => {
  assert.equal(parseRecheck('7d'), 7 * 86_400_000);
  assert.equal(parseRecheck('36h'), 36 * 3_600_000);
  assert.equal(parseRecheck('0d'), null);
  assert.equal(parseRecheck('week'), null);
});
