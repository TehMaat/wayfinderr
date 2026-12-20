// The release plan (issue #206): what the user types for a film, the films done by an upload, the
// .torrent files of a film and the import of bookrr's plan, which can be done again.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { TrackerUpload } from './unit3d.js';
import { completions, mergeHashes, parseFilmQuery, PLAN_DOING, PLAN_DONE, PLAN_DOWNLOADED, PLAN_TODO, PlanError, PlanStore, suggestedVersion } from './plan.js';
import { importPlan, parsePlanExport } from './planImport.js';

const backend = path.resolve(__dirname, '../../..');
const HASH_A = 'a'.repeat(40);
const HASH_B = 'b'.repeat(40);
const HASH_C = 'c'.repeat(40);

const upload = (over: Partial<TrackerUpload>): TrackerUpload => ({
  id: 1,
  name: 'Lantern Bay 2031 1080p BluRay x264-DEMO',
  category: 'Movie',
  type: 'Encode',
  resolution: '1080p',
  tmdbId: 9001,
  imdbId: 0,
  tvdbId: 0,
  personalRelease: false,
  createdAt: '2026-12-10T10:00:00Z',
  detailsLink: 'https://tracker.example.invalid/torrents/1',
  ...over,
});

describe('parseFilmQuery', () => {
  it('reads a TMDB id, a TMDB link and an IMDb id', () => {
    assert.deepEqual(parseFilmQuery(' 9001 '), { tmdbId: 9001 });
    assert.deepEqual(parseFilmQuery('https://www.themoviedb.org/movie/9001-lantern-bay'), { tmdbId: 9001 });
    assert.deepEqual(parseFilmQuery('https://www.themoviedb.org/it-IT/movie/9002'), { tmdbId: 9002 });
    assert.deepEqual(parseFilmQuery('tt0009003'), { imdbId: 9003 });
    assert.deepEqual(parseFilmQuery('https://www.imdb.com/title/tt0009004/'), { imdbId: 9004 });
  });

  it('refuses a series and what is not a film', () => {
    assert.throws(() => parseFilmQuery('https://www.themoviedb.org/tv/9005'), (e: unknown) => e instanceof PlanError && e.status === 400);
    assert.throws(() => parseFilmQuery('Lantern Bay'), PlanError);
    assert.throws(() => parseFilmQuery('0'), PlanError);
  });
});

describe('completions', () => {
  const added = new Date('2026-12-05T00:00:00Z');
  const entry = { id: 'p1', tmdbId: 9001, status: PLAN_TODO, createdAt: added };

  it('takes the first upload of the film after it was added', () => {
    const got = completions(
      [entry],
      [
        upload({ id: 1, createdAt: '2026-11-01T00:00:00Z' }), // before: the version to replace
        upload({ id: 3, createdAt: '2026-12-12T00:00:00Z' }),
        upload({ id: 2, createdAt: '2026-12-08T00:00:00Z' }),
      ]
    );
    assert.deepEqual(got, [{ id: 'p1', releaseId: 2 }]);
  });

  it('leaves out the closed films, the other films and the series', () => {
    assert.deepEqual(completions([{ ...entry, status: PLAN_DONE }], [upload({})]), []);
    assert.deepEqual(completions([entry], [upload({ tmdbId: 9002 })]), []);
    assert.deepEqual(completions([entry], [upload({ category: 'TV Show', tvdbId: 77, name: 'Harbor Bells S01 1080p WEB-DL-DEMO' })]), []);
  });
});

describe('the pair and the version of a film', () => {
  it('pairs two .torrent files only', () => {
    assert.equal(mergeHashes([{ infoHash: HASH_B }, { infoHash: HASH_A }]), `${HASH_A},${HASH_B}`);
    assert.equal(mergeHashes([{ infoHash: HASH_A }]), '');
  });

  it('offers the version the names say after the title', () => {
    const film = { title: 'Lantern Bay', originalTitle: 'Lantern Bay' };
    assert.equal(suggestedVersion(film, ['Lantern Bay 2031 1080p BluRay-DEMO', 'Lantern Bay 2031 Extended Cut 2160p UHD BluRay-DEMO']), 'Extended');
    assert.equal(suggestedVersion(film, ['Lantern Bay 2031 1080p BluRay-DEMO']), '');
  });
});

/** A database of its own, with the migrations of Wayfinderr. */
const tempDb = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-publish-plan-'));
  const url = `file:${path.join(dir, 'test.db')}`;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: backend, env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
  return { dir, prisma: new PrismaClient({ datasources: { db: { url } } }) };
};

const movie = (tmdbId: number, title: string) => ({ tmdbId, imdbId: 0, title, originalTitle: title, releaseDate: '2031-03-01', posterPath: '' });

describe('the .torrent files of a film', () => {
  let db: ReturnType<typeof tempDb>;
  before(() => (db = tempDb()));
  after(async () => {
    await db.prisma.$disconnect();
    fs.rmSync(db.dir, { recursive: true, force: true });
  });

  it('take the free positions, then become downloaded once complete', async () => {
    const store = new PlanStore(db.prisma);
    const e = await store.add(movie(9001, 'Lantern Bay'));
    assert.equal(await store.setTorrent(e.id, 0, HASH_A), 1);
    assert.equal(await store.setTorrent(e.id, 0, HASH_B), 2);
    await assert.rejects(store.setTorrent(e.id, 0, HASH_C), PlanError);
    await assert.rejects(store.setTorrent(e.id, 1, HASH_B), /already loaded/);

    await store.markSent(e.id, 1, 'client-1');
    assert.equal((await store.find(e.id)).status, PLAN_DOING);
    // One file complete only: still in progress
    assert.deepEqual(await store.promoteDownloaded(new Set([HASH_A])), []);
    assert.deepEqual(await store.promoteDownloaded(new Set([HASH_A, HASH_B])), [e.id]);
    assert.equal((await store.find(e.id)).status, PLAN_DOWNLOADED);

    // Put back by hand: not downloaded again by itself until it is sent again
    await store.update(e.id, { status: PLAN_DOING });
    assert.deepEqual(await store.promoteDownloaded(new Set([HASH_A, HASH_B])), []);
    // Another file: in progress again, and downloaded once that is complete too
    await store.setTorrent(e.id, 2, HASH_C);
    assert.deepEqual(await store.promoteDownloaded(new Set([HASH_A, HASH_C])), [e.id]);
  });

  it('refuses a film twice', async () => {
    const store = new PlanStore(db.prisma);
    await store.add(movie(9002, 'Copper Lighthouse'));
    await assert.rejects(store.add(movie(9002, 'Copper Lighthouse')), /already in the plan/);
  });

  it('gives the TMDB ids of every film, done ones too', async () => {
    const store = new PlanStore(db.prisma);
    const e = await store.add(movie(9003, 'Velvet Harbor'));
    await store.update(e.id, { status: PLAN_DONE });
    assert.deepEqual(await store.tmdbIds(), [9001, 9002, 9003]);
  });
});

/** An export of bookrr with two films: one with the pair it planned here, one to do. */
const exportOf = (mergeId: string) => ({
  format: 1,
  bookrrVersion: '9.0.0',
  exportedAt: '2026-12-19T08:00:00Z',
  tables: {
    release_plan: [
      {
        id: 11,
        tmdb_id: 9101,
        imdb_id: 9101,
        title: 'Harbor Bells',
        original_title: 'Harbor Bells',
        release_date: '2030-05-01',
        poster_path: '',
        status: 'doing',
        source: 'saga',
        source_title: 'Harbor Collection',
        note: 'the Italian from the other release',
        release_id: null,
        version: 'Extended Cut',
        created_at: '2026-11-01T10:00:00Z',
        done_at: null,
        downloaded_at: null,
      },
      { id: 12, tmdb_id: 9102, imdb_id: 0, title: 'Paper Comet', original_title: 'La Comète de Papier', release_date: '2031-01-01', poster_path: '', status: 'todo', source: '', source_title: '', note: '', release_id: null, version: null, created_at: '2026-11-02T10:00:00Z' },
    ],
    plan_torrents: [
      { plan_id: 11, position: 1, hash: HASH_A, name: 'Harbor Bells 2030 2160p UHD BluRay-DEMO', label: 'video', data: Buffer.from('video').toString('base64'), dropped_at: null, sent_client_id: 3, sent_at: '2026-11-03T10:00:00Z' },
      { plan_id: 11, position: 2, hash: HASH_B, name: 'Harbor Bells 2030 1080p BluRay ITA-DEMO', label: 'ITA', data: '', dropped_at: '2026-11-04T10:00:00Z', sent_client_id: 3, sent_at: '2026-11-03T10:00:00Z' },
    ],
    plan_merges: [{ plan_id: 11, hashes: `${HASH_A},${HASH_B}`, client_id: 3, remote_id: mergeId }],
    best_resolutions: [{ film: 'tmdb:9101', resolution: '2160p', name: 'Harbor Bells 2030 2160p UHD BluRay-DEMO', indexer: 'Demo', url: '', results: 4, ranking: 2, checked_at: '2026-12-01' }],
  },
  settings: { plan_client_id: '3' },
  clients: [{ id: 3, name: 'Seedbox' }],
});

describe('the import of the plan from bookrr', () => {
  let db: ReturnType<typeof tempDb>;
  before(() => (db = tempDb()));
  after(async () => {
    await db.prisma.$disconnect();
    fs.rmSync(db.dir, { recursive: true, force: true });
  });

  it('refuses what is not a plan of bookrr', () => {
    assert.throws(() => parsePlanExport({ format: 2, tables: {} }), /format 2/);
    assert.throws(() => parsePlanExport({ format: 1, tables: { release_plan: [{ id: 1, tmdb_id: 5, status: 'lost' }] } }), /status lost/);
    assert.throws(() => parsePlanExport({ format: 1, tables: { plan_torrents: [{ plan_id: 1, position: 1, hash: 'xyz' }] } }), /invalid hash/);
  });

  it('gives the same films and the same pair when done twice', async () => {
    const p = db.prisma;
    const client = await p.torrentClient.create({ data: { name: 'Seedbox', url: 'http://192.0.2.10:8080', username: 'demo', password: 'demo' } });
    // The pair bookrr planned on this Wayfinderr, and the file bookrr dropped once it was here
    await p.sourceTorrent.create({ data: { infoHash: HASH_B, name: 'Harbor Bells 2030 1080p BluRay ITA-DEMO', fileName: 'b.torrent', size: 1, tracker: 'tracker.example.invalid', data: Buffer.from('ita'), label: 'ITA', origin: 'bookrr' } });
    const merge = await p.mergePlan.create({ data: { hashA: HASH_A, hashB: HASH_B, labelA: 'video', labelB: 'ITA', tmdbId: 9101, origin: 'bookrr' } });

    const added: string[] = [];
    const deps = {
      addTorrent: async (data: Buffer) => {
        added.push(data.toString());
        return HASH_A;
      },
    };
    const first = await importPlan(p, parsePlanExport(exportOf(merge.id)), deps);
    assert.deepEqual({ ...first, toPair: first.toPair.length }, { films: 2, torrents: 2, merges: 1, best: 1, missingFiles: 0, toPair: 0 });
    assert.deepEqual(added, ['video']);

    const snapshot = async () =>
      (await p.publishPlanEntry.findMany({ include: { torrents: { orderBy: { position: 'asc' } } }, orderBy: { tmdbId: 'asc' } })).map(
        ({ updatedAt: _, torrents, ...e }) => ({ ...e, torrents: torrents.map(({ createdAt: __, ...t }) => t) })
      );
    const once = await snapshot();
    assert.equal(once.length, 2);
    assert.equal(once[0].bookrrId, 11);
    assert.equal(once[0].status, PLAN_DOING);
    assert.equal(once[0].version, 'Extended Cut');
    assert.equal(once[0].mergePlanId, merge.id);
    assert.deepEqual(
      once[0].torrents.map((t) => [t.position, t.infoHash, t.sentClientId]),
      [
        [1, HASH_A, client.id],
        [2, HASH_B, client.id],
      ]
    );
    assert.equal(once[1].mergePlanId, null);
    assert.equal(once[1].torrents.length, 0);

    // Again: the same films and links, no other pair
    await importPlan(p, parsePlanExport(exportOf(merge.id)), deps);
    assert.deepEqual(await snapshot(), once);
    assert.equal(await p.mergePlan.count(), 1);
    assert.equal(await p.publishBestResolution.count(), 1);
    const send = await p.setting.findUnique({ where: { key: 'publish_plan_send' } });
    assert.equal(JSON.parse(send!.value).clientId, client.id);

    // Without the plan's id, found by the hashes of its two files
    await importPlan(p, parsePlanExport(exportOf('')), deps);
    assert.equal((await p.publishPlanEntry.findUnique({ where: { bookrrId: 11 } }))!.mergePlanId, merge.id);
  });

  it('counts the files to load again and the pairs to plan', async () => {
    const e = exportOf('gone');
    e.tables.plan_torrents[0].data = '';
    e.tables.plan_torrents[0].dropped_at = '2026-11-04T10:00:00Z';
    e.tables.plan_torrents[0].hash = HASH_C;
    const counts = await importPlan(db.prisma, parsePlanExport(e), { addTorrent: async () => HASH_C });
    assert.equal(counts.missingFiles, 1);
    assert.equal(counts.merges, 0);
    // The pair of A and B no longer matches: the main thread plans the new one (and drops the old one if waiting)
    assert.equal(counts.toPair.length, 1);
    assert.equal((await db.prisma.publishPlanEntry.findUnique({ where: { bookrrId: 11 } }))!.mergePlanId !== null, true);
  });
});
