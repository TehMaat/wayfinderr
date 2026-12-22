// The missing films as the page lists them, without the torrents of every part (issue #213).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_ACCEPT, apply, bannedSet, buildRows, Group, Item, KIND_SAGA, NO_PREFS, newGroup, STATUS_UNVERIFIABLE } from './gaps.js';
import { memo } from './memo.js';
import { groupView, partTorrents } from './missingView.js';
import { qualityOf } from './release.js';

const it = (id: number, name: string, mine: boolean, ...units: number[]): Item => {
  const q = qualityOf(name, '', '');
  return { ref: { id, name, url: '', quality: q.label, mine }, quality: q, units: new Set(units) };
};

const saga = (): Group => {
  const g = newGroup({ kind: KIND_SAGA, key: 'collection:900100', title: 'Starfall' });
  g.units = [
    { number: 1, name: 'Starfall', tmdbId: 900101, airDate: '', episodes: 0, versions: [], id: 0 },
    { number: 2, name: 'Starfall 2', tmdbId: 900102, airDate: '', episodes: 0, versions: [], id: 0 },
  ];
  buildRows(g, [
    it(1, 'Starfall.2017.2160p.BluRay.REMUX.HDR.ITA.ENG-NOVALUX', true, 1),
    it(2, 'Starfall.2.2019.2160p.BluRay.REMUX.HDR.ITA.ENG-EXAMPLEBAN', false, 2),
    it(3, 'Starfall.2.2019.1080p.BluRay.REMUX.ITA.ENG-OTHERLUX', false, 2),
  ]);
  g.mine = [{ id: 1, name: 'Starfall', url: '', quality: '', mine: true }];
  return g;
};
const accept = { action: ACTION_ACCEPT, quality: '', unit: 900102, torrent: 3, value: '' };

test('a group for the list has no torrents, but how many there are and what the lines say', () => {
  const g = saga();
  apply(g, NO_PREFS, [accept], bannedSet(['exampleban']));
  const v = groupView(g);
  assert.deepEqual(v.units.map((u) => u.torrents), [1, 2]);
  assert.ok(!JSON.stringify(v).includes('Starfall.2'), 'no name of a torrent');
  assert.deepEqual(v.parts![0].best, { id: 1, quality: '2160p Remux HDR ITA ENG', group: 'NOVALUX', mine: true });
  assert.equal(v.parts![0].acceptedTorrent, null);
  assert.equal(v.parts![1].mark, 'accepted');
  assert.deepEqual(v.parts![1].acceptedTorrent, { id: 3, quality: '1080p Remux ITA ENG', group: 'OTHERLUX', mine: false });
  assert.deepEqual([v.rows[0].cells.map((c) => c.state), v.partTotals], [g.rows[0].cells.map((c) => c.state), g.partTotals]);
  assert.deepEqual(v.mine, []);
  // The group itself stays whole
  assert.equal(g.units[1].versions.length, 2);
});

test('a group of an older check has no view by part; one that cannot be checked keeps the uploads it was made of', () => {
  const old = { ...saga(), format: 1 };
  apply(old, NO_PREFS, []);
  assert.equal(groupView(old).parts, null);
  const odd = { ...saga(), status: STATUS_UNVERIFIABLE };
  apply(odd, NO_PREFS, []);
  assert.equal(groupView(odd).mine.length, 1);
});

test('the torrents of a part: every one, best first, and those of each quality row', () => {
  const g = saga();
  apply(g, NO_PREFS, [], bannedSet(['exampleban']));
  const p = partTorrents(g, 2)!;
  assert.deepEqual(p.versions.map((v) => [v.id, v.group, v.banned]), [[2, 'EXAMPLEBAN', true], [3, 'OTHERLUX', false]]);
  assert.deepEqual(Object.entries(p.cells).map(([k, refs]) => [k, refs.map((r) => r.id)]), [[g.rows[0].quality.key, [2]]]);
  assert.equal(partTorrents(g, 9), null);
  assert.equal(partTorrents(g, Number.NaN), null);
});

test('memo: each text once, started again past the limit', () => {
  const asked: string[] = [];
  const f = memo((s) => (asked.push(s), s.length), 2);
  assert.deepEqual(['', 'a', '', 'a'].map(f), [0, 1, 0, 1]);
  assert.deepEqual(asked, ['', 'a']);
  assert.equal(f('bbb'), 3);
  assert.equal(f('a'), 1);
  assert.deepEqual(asked, ['', 'a', 'bbb', 'a']);
});
