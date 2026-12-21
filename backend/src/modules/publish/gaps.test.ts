// The grid and the view of the missing films (issue #205): ported from bookrr's
// internal/gaps/view_test.go, with a made-up saga.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_ACCEPT,
  ACTION_COMPLETE,
  ACTION_HIDE,
  ACTION_IGNORE,
  ACTION_THRESHOLD,
  GapMark,
  GapPrefs,
  Group,
  Item,
  KIND_SAGA,
  KIND_SERIES,
  MARK_ACCEPTED,
  MARK_COMPLETE,
  MARK_IGNORED,
  NO_PREFS,
  PART_BELOW,
  Part,
  STATE_AVAILABLE,
  STATE_BANNED,
  STATE_MINE,
  apply,
  bannedSet,
  buildRows,
  cleanThreshold,
  completeValue,
  meets,
  newGroup,
  validBannedGroups,
  validThreshold,
} from './gaps.js';
import { parseLadder } from './ladder.js';
import { qualityOf } from './release.js';

/** A torrent holding these parts. */
const it = (id: number, name: string, mine: boolean, ...units: number[]): Item => {
  const q = qualityOf(name, '', '');
  return { ref: { id, name, url: '', quality: q.label, mine }, quality: q, units: new Set(units) };
};

/**
 * The saga of the example: the user uploaded every film in the best quality there is, Nebula 3 and
 * Nebula - La rinascita only in 1080p. extra are more torrents.
 */
const nebula = (...extra: Item[]): Group => {
  const g = newGroup({ kind: KIND_SAGA, key: 'collection:8091', title: 'Nebula' });
  g.units = [
    { number: 1, name: 'Nebula', tmdbId: 348, airDate: '', episodes: 0, versions: [], id: 0 },
    { number: 2, name: 'Nebulae', tmdbId: 679, airDate: '', episodes: 0, versions: [], id: 0 },
    { number: 3, name: 'Nebula 3', tmdbId: 8077, airDate: '', episodes: 0, versions: [], id: 0 },
    { number: 4, name: 'Nebula - La rinascita', tmdbId: 8078, airDate: '', episodes: 0, versions: [], id: 0 },
  ];
  buildRows(g, [
    it(1, 'Nebula.1979.2160p.BluRay.REMUX.DV.HDR.ITA.ENG', true, 1),
    it(2, 'Nebulae.1986.2160p.BluRay.REMUX.DV.HDR.ITA.ENG', true, 2),
    it(3, 'Nebula.1979.2160p.BluRay.REMUX.HDR.ITA.ENG', true, 1),
    it(4, 'Nebula3.1992.1080p.BluRay.REMUX.ITA.ENG', true, 3),
    it(5, 'Nebula.Rinascita.1997.1080p.BluRay.REMUX.ITA.ENG', true, 4),
    it(10, 'Nebula.1979.1080p.BluRay.REMUX.ITA.ENG', false, 1),
    it(11, 'Nebulae.1986.1080p.BluRay.REMUX.ITA.ENG', false, 2),
    it(12, 'Nebula.Rinascita.1997.1080p.BluRay.x264.ITA.ENG', false, 4),
    ...extra,
  ]);
  return g;
};

const parts = (g: Group) => new Map<number, Part>((g.parts ?? []).map((p) => [p.unit, p]));
const prefs = (p: Partial<GapPrefs> = {}): GapPrefs => ({ ...NO_PREFS, ...p });
const mark = (m: Partial<GapMark>) => ({ action: '', quality: '', unit: 0, torrent: 0, value: '', ...m });

test('view by part against the minimum quality', () => {
  let g = nebula();
  assert.equal(g.rows.length, 3);
  assert.equal(g.missing, 7);

  // With no minimum, the best of the user's versions: complete
  apply(g, prefs(), []);
  let p = parts(g);
  assert.equal(g.partTotals.missing, 0);
  assert.equal(p.get(1)!.state, STATE_MINE);
  assert.equal(p.get(1)!.best!.id, 1);
  assert.equal(p.get(3)!.best!.id, 4);
  assert.equal(p.get(3)!.best!.q.label, '1080p Remux ITA ENG');

  // At least 2160p: Nebula 3 and La rinascita are below it
  g = nebula();
  apply(g, prefs({ resolution: '2160p' }), []);
  p = parts(g);
  assert.deepEqual([g.partTotals.missing, g.partTotals.below, p.get(3)!.state, p.get(3)!.best!.id], [2, 2, PART_BELOW, 4]);

  // Nebula 3 ignored, the encode of others accepted for La rinascita, a torrent no longer on the tracker accepted for nothing
  g = nebula();
  apply(g, prefs({ resolution: '2160p' }), [
    mark({ action: ACTION_IGNORE, unit: 8077 }),
    mark({ action: ACTION_ACCEPT, unit: 8078, torrent: 12 }),
    mark({ action: ACTION_ACCEPT, unit: 679, torrent: 99 }),
  ]);
  p = parts(g);
  assert.deepEqual([g.partTotals.missing, p.get(3)!.mark, p.get(4)!.mark, p.get(4)!.accepted], [0, MARK_IGNORED, MARK_ACCEPTED, 12]);
  // Marks for every row apply to the grid too
  assert.equal(g.missing, 3);

  // Remux at least: the encode of others is below it, the user's Remux are fine
  assert.ok(meets(g.units[3].versions[0].q, { type: 'Remux', resolution: '', lang: '' }));
  const enc = qualityOf('Cento.Lanterne.2014.1080p.BluRay.x264.ITA.ENG', 'Encode', '1080p');
  assert.equal(meets(enc, { type: 'Remux', resolution: '', lang: '' }), false);
  assert.ok(meets(enc, { type: 'Encode', resolution: '', lang: 'ITA' }));
  assert.equal(meets(enc, { type: '', resolution: '', lang: 'FRE' }), false);
  assert.ok(meets(qualityOf('x.1080p.BluRay.x264', 'Encode', ''), { type: '', resolution: '', lang: 'ITA' }));
});

test('the ladder of the qualities orders the versions and leaves out the rest (issue #219)', () => {
  // A series: its ladder has no Remux, the 1080p WEB-DL of others is the best of episode 1
  const series = () => {
    const g = newGroup({ kind: KIND_SERIES, key: 'tv:4242', title: 'Fari' });
    g.units = [
      { number: 1, name: 'Stagione 1', tmdbId: 0, airDate: '', episodes: 8, versions: [], id: 1 },
      { number: 2, name: 'Stagione 2', tmdbId: 0, airDate: '', episodes: 8, versions: [], id: 2 },
    ];
    buildRows(g, [
      it(1, 'Fari.S01.2160p.BluRay.REMUX.ITA.ENG', false, 1),
      it(2, 'Fari.S01.1080p.WEB-DL.ITA.ENG', false, 1),
      it(3, 'Fari.S02.2160p.WEBRip.ITA.ENG', false, 2),
    ]);
    return g;
  };
  let g = series();
  apply(g, prefs(), []);
  let p = parts(g);
  assert.deepEqual([p.get(1)!.state, p.get(1)!.best!.id], [STATE_AVAILABLE, 2]);
  assert.deepEqual(g.units[0].versions.map((v) => [v.id, v.meets]), [[2, true], [1, false]]);
  // Only in a WEBRip: below
  assert.deepEqual([p.get(2)!.state, p.get(2)!.best!.id], [PART_BELOW, 3]);
  // A minimum saved as Encode before (issue #228) does not leave the WEB-DL out: it is any type
  g = series();
  apply(g, prefs({ type: 'Encode' }), []);
  assert.deepEqual([parts(g).get(1)!.state, parts(g).get(1)!.best!.id, g.threshold.type], [STATE_AVAILABLE, 2, '']);
  // With the films' ladder, the Remux comes first
  g = series();
  apply(g, prefs(), [], new Set(), parseLadder('2160p Remux, 1080p WEB-DL'));
  p = parts(g);
  assert.deepEqual([p.get(1)!.best!.id, g.units[0].versions.map((v) => v.id)], [1, [1, 2]]);
});

test('grid: hidden rows, others count, marks, complete, own minimum, stale', () => {
  // A row hidden does not count
  let g = nebula();
  apply(g, prefs(), [mark({ action: ACTION_HIDE, quality: g.rows[1].quality.key })]);
  assert.ok(g.rows[1].hidden);
  assert.equal(g.missing, 7 - g.rows[1].missing);
  assert.equal(g.hidden, false);

  // What others uploaded in the same quality counts as present
  g = nebula();
  apply(g, prefs({ othersCount: true }), []);
  assert.deepEqual([g.rows[2].missing, g.rows[2].available, g.missing], [0, 2, 5]);

  // A torrent accepted in one row only
  g = nebula();
  apply(g, prefs(), [mark({ action: ACTION_ACCEPT, quality: g.rows[2].quality.key, unit: 348, torrent: 10 })]);
  assert.equal(g.rows[2].cells[0].mark, MARK_ACCEPTED);
  assert.equal(g.rows[2].missing, 1);
  assert.equal(g.rows[0].cells[0].mark, '');

  // Marked complete, the whole group: until a new film comes out
  g = nebula();
  const complete = [mark({ action: ACTION_COMPLETE, value: completeValue(g) })];
  apply(g, prefs({ resolution: '2160p' }), complete);
  assert.ok(g.completed);
  assert.equal(g.missing, 0);
  assert.equal(g.partTotals.missing, 0);
  assert.equal(g.rows[0].cells[2].mark, MARK_COMPLETE);
  g = nebula();
  g.units.push({ number: 5, name: 'Nebula: Ritorno', tmdbId: 945961, airDate: '', episodes: 0, versions: [], id: 0 });
  buildRows(g, []);
  apply(g, prefs(), complete);
  assert.equal(g.completed, false);
  assert.deepEqual([g.partTotals.missing, g.partTotals.absent], [1, 1]);

  // Hidden group, minimum of its own
  g = nebula();
  apply(g, prefs(), [mark({ action: ACTION_HIDE }), mark({ action: ACTION_THRESHOLD, value: '{"type":"Remux","resolution":"2160p"}' })]);
  assert.ok(g.hidden && g.customThreshold);
  assert.equal(g.threshold.resolution, '2160p');
  assert.equal(g.partTotals.missing, 2);

  // Minimum 2160p, but Nebula 3 (8077) is enough in 1080p: only La rinascita is missing
  g = nebula();
  apply(g, prefs(), [
    mark({ action: ACTION_THRESHOLD, value: '{"type":"Remux","resolution":"2160p"}' }),
    mark({ action: ACTION_THRESHOLD, unit: 8077, value: '{"resolution":"1080p"}' }),
  ]);
  const p = parts(g);
  assert.equal(p.get(3)!.state, STATE_MINE);
  assert.equal(p.get(3)!.threshold?.resolution, '1080p');
  assert.ok(g.units[2].versions[0].meets);
  assert.equal(p.get(4)!.state, PART_BELOW);
  assert.equal(p.get(4)!.threshold, null);
  assert.equal(g.partTotals.missing, 1);
  assert.equal(g.threshold.resolution, '2160p');

  // Results of an older check: no view by part
  g = nebula();
  g.format = 0;
  apply(g, prefs(), []);
  assert.ok(g.stale);
  assert.equal(g.parts, null);
});

test('banned release groups', () => {
  const banned = bannedSet(['ZETA']);

  // Nebula 3 in 2160p Remux HDR only by ZETA: missing even when what others uploaded counts
  let g = nebula(it(20, 'Nebula3.1992.2160p.BluRay.REMUX.HDR.ITA.ENG-ZETA', false, 3));
  apply(g, prefs({ othersCount: true }), [], banned);
  const row = g.rows.find((r) => r.quality.label === '2160p Remux HDR ITA ENG')!;
  const c = row.cells[2];
  assert.equal(c.state, STATE_BANNED);
  assert.ok(c.torrents[0].banned);
  assert.equal(c.torrents[0].group, 'ZETA');
  assert.deepEqual([row.banned, row.missing, g.banned], [1, 3, 1]);
  assert.deepEqual([g.rows[2].available, g.rows[2].missing], [2, 0]);

  // At least 2160p, Nebula 3 is there only by ZETA (and below by the user)
  g = nebula(
    it(20, 'Nebula3.1992.2160p.BluRay.REMUX.HDR.ITA.ENG-ZETA', false, 3),
    it(21, 'Nebula.Rinascita.1997.2160p.WEB-DL.ITA.ENG-GRP', false, 4)
  );
  apply(g, prefs({ resolution: '2160p', othersCount: true }), [], banned);
  let p = parts(g);
  assert.deepEqual([p.get(3)!.state, p.get(3)!.best!.id, p.get(3)!.best!.banned], [STATE_BANNED, 20, true]);
  assert.deepEqual([p.get(4)!.state, p.get(4)!.best!.id], [STATE_AVAILABLE, 21]);
  assert.deepEqual([g.partTotals.banned, g.partTotals.available, g.partTotals.missing], [1, 1, 1]);

  // Without bans, the same release is of others like any other
  g = nebula(it(20, 'Nebula3.1992.2160p.BluRay.REMUX.HDR.ITA.ENG-ZETA', false, 3));
  apply(g, prefs({ resolution: '2160p' }), []);
  p = parts(g);
  assert.deepEqual([p.get(3)!.state, p.get(3)!.best!.banned, p.get(3)!.best!.group], [STATE_AVAILABLE, false, 'ZETA']);

  // The user's own releases are never banned
  g = nebula();
  g.mine = [{ id: 0, name: 'Nebula.1979.2160p.BluRay.REMUX.HDR.ITA.ENG-MaRiNa', url: '', quality: '', mine: true }];
  apply(g, prefs(), [], bannedSet(['MaRiNa']));
  assert.equal(g.mine[0].group, 'MaRiNa');
  assert.equal(g.mine[0].banned, false);
});

test('banned groups and minimum quality as the user writes them', () => {
  assert.deepEqual(validBannedGroups([' ZETA ', '-grp', '', 'zeta', 'Arc']), ['Arc', 'grp', 'ZETA']);
  assert.throws(() => validBannedGroups(['a b']));

  assert.deepEqual(validThreshold({ type: 'remux', resolution: '1080P', lang: ' ita ' }), { type: 'Remux', resolution: '1080p', lang: 'ITA' });
  assert.equal(validThreshold({ type: 'webdl' }).type, 'WEB-DL');
  // Only Remux and WEB-DL as the minimum type (issue #228); a Full Disc is a Remux
  assert.equal(validThreshold({ type: 'Full Disc' }).type, 'Remux');
  for (const bad of [{ type: 'Bluray' }, { type: 'Encode' }, { type: 'WEBRip' }, { type: 'HDTV' }, { resolution: '1081p' }, { lang: 'it4' }]) {
    assert.throws(() => validThreshold(bad), undefined, JSON.stringify(bad));
  }
  // Saved before: Encode, WEBRip and HDTV lose the type, the rest stays
  assert.deepEqual(cleanThreshold({ type: 'Encode', resolution: '1080p', lang: 'ITA' }), { type: '', resolution: '1080p', lang: 'ITA' });
  assert.deepEqual(cleanThreshold({ type: 'Full Disc', resolution: '', lang: '' }), { type: 'Remux', resolution: '', lang: '' });
  assert.equal(cleanThreshold({ type: 'web-dl', resolution: '', lang: '' }).type, 'WEB-DL');
});
