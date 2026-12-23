// A torrent accepted for each season of a series of a list of series (issue #266), as the page asks
// for it: the choice read, the seasons it is for, saved, and the group read again with it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import {
  ACTION_ACCEPT,
  ACTION_IGNORE,
  apply,
  buildRows,
  GapPrefs,
  Group,
  Item,
  KIND_SERIES_LIST,
  MARK_ACCEPTED,
  MARK_IGNORED,
  newGroup,
  NO_PREFS,
  STATE_AVAILABLE,
} from './gaps.js';
import { MarkError, readMark, seasonMarks } from './marks.js';
import { groupView, partTorrents } from './missingView.js';
import { qualityOf } from './release.js';
import { GapStore, MemoryGapStore, PrismaGapStore } from './store.js';

const KEY = 'mdblist:demo/slow-burn';
const SALTMARSH = 920004;
const PREFS: GapPrefs = { ...NO_PREFS, type: 'WEB-DL', resolution: '1080p' };

const it = (id: number, name: string, mine: boolean, unit: number, seasons: number[] | null, episodes: number[] = []): Item => {
  const q = qualityOf(name, '', '');
  const part = seasons ? {} : { part: { season: 1, episodes } };
  return { ref: { id, name, url: '', quality: q.label, mine, ...part }, quality: q, units: new Set([unit]), ...(seasons ? { seasons: new Set(seasons) } : {}) };
};

/** Saltmarsh, four seasons out: the first is the user's; and another series whole, the user's, that gives its quality to the rows. */
const list = (seasons = [1, 2, 3, 4]): Group => {
  const g = newGroup({ kind: KIND_SERIES_LIST, key: KEY, title: 'Slow-burn thrillers' });
  const unit = (number: number, name: string, tmdbId: number, out: number[]) => ({ number, name, tmdbId, airDate: '', episodes: 0, seasons: out, versions: [], id: 0 });
  g.units = [unit(1, 'Saltmarsh', SALTMARSH, seasons), unit(2, 'Copper Valley', 920001, [1])];
  buildRows(g, [
    it(1, 'Saltmarsh.S01.1080p.WEB-DL.ITA.ENG-NOVALUX', true, 1, [1]),
    it(2, 'Saltmarsh.S02.1080p.WEB-DL.ITA.ENG-EXAMPLE', false, 1, [2]),
    it(3, 'Saltmarsh.S02-S03.720p.WEB-DL.ITA.ENG-OTHERLUX', false, 1, [2, 3]),
    it(4, 'Saltmarsh.S04.720p.WEB-DL.ITA.ENG-OTHERLUX', false, 1, [4]),
    it(5, 'Saltmarsh.S01E01.1080p.WEB-DL.ITA.ENG-OTHERLUX', false, 1, null, [1]),
    it(6, 'Copper.Valley.S01.1080p.WEB-DL.ITA.ENG-NOVALUX', true, 2, [1]),
  ]);
  return g;
};

/** What the routes do for a choice, and the group after it. */
const page = (st: GapStore, prefs = PREFS) => {
  const now = async (g = list()) => {
    apply(g, prefs, await st.gapMarks(KIND_SERIES_LIST));
    return g;
  };
  const part = async (g?: Group) => (await now(g)).parts![0];
  return {
    now,
    part,
    async accept(torrent: number, quality = '') {
      const m = readMark({ group: KEY, action: ACTION_ACCEPT, quality, unit: SALTMARSH, torrent }, KIND_SERIES_LIST);
      await st.setGapMark(m, seasonMarks(await now(), m, await st.gapMarks(KIND_SERIES_LIST)));
      return part();
    },
    async undo(torrent: number, quality = '') {
      await st.deleteGapMark(readMark({ group: KEY, action: ACTION_ACCEPT, quality, unit: SALTMARSH, torrent }, KIND_SERIES_LIST, { removing: true }));
      return part();
    },
  };
};

let tmp = '';
let prisma: PrismaClient;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-seasons-'));
  const url = `file:${path.join(tmp, 'test.db')}`;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '../../..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
  prisma = new PrismaClient({ datasources: { db: { url } } });
});
after(async () => {
  await prisma?.$disconnect();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const accepted = (p: { seasonsBy?: { accepted: { season: number; torrent: number }[] } }) => p.seasonsBy!.accepted.map((a) => [a.season, a.torrent]);

for (const [name, open] of [['memory', () => new MemoryGapStore()], ['database', () => new PrismaGapStore(prisma)]] as [string, () => GapStore][]) {
  test(`one torrent per season: missing until every season has one (${name})`, async () => {
    const p = page(open());
    let s = await p.accept(2);
    assert.deepEqual([s.mark, s.seasonsBy], ['', { mine: [1], accepted: [{ season: 2, torrent: 2, quality: '' }], others: [], missing: [3, 4] }]);
    assert.equal((await p.now()).partTotals.missing, 1);

    // A pack takes the place of the torrent of the season they share
    s = await p.accept(3);
    assert.deepEqual([accepted(s), s.mark], [[[2, 3], [3, 3]], '']);
    s = await p.accept(4);
    assert.deepEqual([accepted(s), s.mark], [[[2, 3], [3, 3], [4, 4]], MARK_ACCEPTED]);
    assert.equal((await p.now()).partTotals.missing, 0);

    // Another torrent for one of its seasons only
    s = await p.accept(2);
    assert.deepEqual([accepted(s), s.mark], [[[2, 2], [3, 3], [4, 4]], MARK_ACCEPTED]);
    // A season out later counts again
    assert.deepEqual([(await p.part(list([1, 2, 3, 4, 5]))).mark], ['']);

    // The undo takes away that torrent only
    s = await p.undo(4);
    assert.deepEqual([accepted(s), s.mark], [[[2, 2], [3, 3]], '']);
    await p.undo(3);
    s = await p.undo(2);
    assert.deepEqual([accepted(s), s.mark], [[], '']);
  });
}

test('a torrent accepted for the whole series before stays so, until one is accepted for a season', async () => {
  const st = new MemoryGapStore();
  const p = page(st);
  await st.setGapMark({ kind: KIND_SERIES_LIST, group: KEY, action: ACTION_ACCEPT, quality: '', unit: SALTMARSH, torrent: 3, value: '' });
  let s = await p.part();
  assert.deepEqual([s.mark, s.accepted], [MARK_ACCEPTED, 3]);
  // Then it keeps the seasons it holds
  s = await p.accept(4);
  assert.deepEqual([accepted(s), s.mark], [[[2, 3], [3, 3], [4, 4]], MARK_ACCEPTED]);
  assert.ok((await st.gapMarks(KIND_SERIES_LIST)).every((m) => m.season > 0));
});

test('ignoring a series takes its accepted torrents away, and the other way round', async () => {
  const st = new MemoryGapStore();
  const p = page(st);
  await p.accept(3);
  await st.setGapMark({ kind: KIND_SERIES_LIST, group: KEY, action: ACTION_IGNORE, quality: '', unit: SALTMARSH, torrent: 0, value: '' });
  assert.deepEqual([(await p.part()).mark, accepted(await p.part())], [MARK_IGNORED, []]);
  await p.accept(4);
  assert.deepEqual([(await p.part()).mark, accepted(await p.part())], ['', [[4, 4]]]);
});

test('what others have in the minimum quality is enough when it counts as present', async () => {
  const st = new MemoryGapStore();
  await page(st).accept(3);
  await page(st).accept(4);
  await page(st).undo(3);
  const without = page(st);
  assert.deepEqual((await without.part()).seasonsBy, { mine: [1], accepted: [{ season: 4, torrent: 4, quality: '' }], others: [2], missing: [3] });
  const g = list([1, 2, 4]);
  apply(g, PREFS, await st.gapMarks(KIND_SERIES_LIST));
  assert.deepEqual([g.parts![0].mark, g.partTotals.missing], ['', 1]);
  const h = list([1, 2, 4]);
  apply(h, { ...PREFS, othersCount: true }, await st.gapMarks(KIND_SERIES_LIST));
  assert.deepEqual([h.parts![0].mark, h.partTotals.missing], [MARK_ACCEPTED, 0]);
});

test('by quality: the choices of the row, then those for every row', async () => {
  const st = new MemoryGapStore();
  const p = page(st);
  const row = (await p.now()).rows[0].quality.key;
  await p.accept(3, row);
  assert.deepEqual(accepted(await p.part()), []);
  await p.accept(4);
  const c = (await p.now()).rows[0].cells[0];
  assert.deepEqual([c.mark, c.markQuality, c.seasonsBy!.accepted.map((a) => [a.season, a.torrent, a.quality])], [MARK_ACCEPTED, '', [[2, 3, row], [3, 3, row], [4, 4, '']]]);
  await p.undo(3, row);
  assert.equal((await p.now()).rows[0].cells[0].mark, '');
});

test('only a torrent that holds a whole season the user does not have is accepted', async () => {
  const p = page(new MemoryGapStore());
  const g = await p.now();
  assert.deepEqual(partTorrents(g, 1)!.versions.map((v) => [v.id, v.toAccept]).sort(), [[1, []], [2, [2]], [3, [2, 3]], [4, [4]], [5, []]]);
  await assert.rejects(p.accept(5), MarkError);
  await assert.rejects(p.accept(99), MarkError);
  // The lines of the list say of the seasons only once one is accepted
  assert.equal(groupView(g).parts![0].seasonsBy, undefined);
  await p.accept(4);
  assert.deepEqual(groupView(await p.now()).parts![0].seasonsBy!.missing, [3]);
});

test('others hold every season: still missing until all are accepted', async () => {
  const st = new MemoryGapStore();
  const p = page(st);
  const g = list([1, 2]);
  await p.accept(2);
  apply(g, PREFS, []);
  assert.equal(g.parts![0].state, STATE_AVAILABLE);
  apply(g, PREFS, await st.gapMarks(KIND_SERIES_LIST));
  assert.equal(g.parts![0].mark, MARK_ACCEPTED);
});
