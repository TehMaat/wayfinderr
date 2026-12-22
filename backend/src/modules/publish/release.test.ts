// Ported from bookrr's internal/unit3d/release_test.go and quality_test.go (issue #205), with made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRelease, parseEpisodes, parseSeasonPack, qualityGroup, qualityOf, releaseGroup, releaseShownTitle, sameRelease } from './release.js';

test('same release: a file name and the tracker title', () => {
  const lr = 'Lanterne Rosse S19 2160p UHD DSNP WEB-DL DD+ 5.1 ITA ENG SUBS DV HDR10+ H.265-MaRiNa';
  const astra = 'Ad Lumen 2019 2160p UHD VU REMUX TrueHD 7.1 Atmos DD 5.1 DTS 5.1 DD 2.0 ENG ITA SUBS HDR10 H.265-MaRiNa';
  const cases: [string, string, boolean][] = [
    ['Lanterne.Rosse.S19.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, true],
    ['AD.LUMEN.2019.REMUX.2160P.VU.HDR10.DTS.ITA.TRUEHD.ENG.SUBS.ITA.ENG', astra, true],
    ['lanterne_rosse_s19_2160p_dsnp_web-dl_eac3_ita_eng_dv_hdr10_x265-MaRiNa', lr, true],
    // Something different
    ['Lanterne.Rosse.S19.1080p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S18.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19E01.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-Altri', lr, false],
    ['Lanterne.Rosse.S19.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.264-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19.2160p.NF.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19.2160p.DSNP.WEBRip.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.Nuove.S19.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19.2160p.DSNP.WEB-DL.DTS.ITA.ENG.SUBS.DV.HDR10.H.265-MaRiNa', lr, false],
    ['Lanterne.Rosse.S19.2160p.DSNP.WEB-DL.DDP5.1.ITA.ENG.FRE.DV.HDR10.H.265-MaRiNa', lr, false],
    ['AD.LUMEN.2018.REMUX.2160P.VU.HDR10.DTS.ITA.TRUEHD.ENG', astra, false],
    ['AD.LUMEN.2019.2160P.VU.HDR10.DTS.ITA.TRUEHD.ENG.x264', astra, false],
    ['Ad Lumen', astra, false],
  ];
  for (const [file, tracker, want] of cases) assert.equal(sameRelease(file, tracker), want, `${file} vs ${tracker}`);
});

test('parse release: a title that is a year, the service only after the title', () => {
  const r = parseRelease('2033.2009.1080p.BluRay.DTS-HD.MA.5.1.x264-GRP');
  assert.equal(r.title, '2033');
  assert.equal(r.year, '2009');
  assert.equal(r.resolution, '1080p');
  assert.equal(r.source, 'bluray');
  assert.equal(r.video, 'h264');
  assert.deepEqual([...r.audio], ['dts']);
  assert.equal(r.group, 'grp');
  const m = parseRelease('Max.Furia.Strada.2015.2160p.WEB-DL');
  assert.equal(m.title, 'max furia strada');
  assert.equal(m.service, '');
  assert.equal(m.group, '');
});

test('release group as the name writes it', () => {
  const cases: Record<string, string> = {
    'Lanterne Rosse S19 2160p UHD DSNP WEB-DL DD+ 5.1 ITA ENG SUBS DV HDR10+ H.265-MaRiNa': 'MaRiNa',
    '2033.2009.1080p.BluRay.DTS-HD.MA.5.1.x264-GRP.torrent': 'GRP',
    'Max.Furia.Strada.2015.2160p.WEB-DL': '',
    'Ad Lumen 2019 2160p': '',
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(releaseGroup(name), want, name);
});

test('quality: what makes two releases interchangeable', () => {
  const mine = qualityOf('Serie.S01.2160p.WEB-DL.DDP5.1.ITA.ENG.DV.HDR.H.265-ME', 'WEB-DL', '2160p', '');
  assert.equal(mine.label, '2160p WEB-DL DV HDR ITA ENG');
  const mediaInfo =
    'General\nComplete name : x.mkv\n\nVideo\nFormat : HEVC\n\nAudio #1\nFormat : E-AC-3\nLanguage : Italian\n\n' +
    'Audio #2\nLanguage : English (US)\n\nText #1\nLanguage : French\n';
  const cases: [string, string, string, string, boolean][] = [
    ['Serie S02 2160p WEB-DL DV HDR ITA', 'WEB-DL', '2160p', '', false],
    ['Serie S02 2160p WEB-DL HDR ITA ENG', 'WEB-DL', '2160p', '', false],
    // Written differently, other codecs or group: same quality
    ['Serie S02 2160p AMZN WEB-DL DD+ 5.1 ITA ENG DoVi HDR10+ H.265-OTHER', 'WEB-DL', '2160p', '', true],
    ['Serie.S03.2160p.WEB-DL.ENG.ITA.DV.HDR10.x265', 'WEB-DL', '2160p', '', true],
    // Type and resolution come from the tracker
    ['Serie S02 2160p WEB-DL DV HDR ITA ENG', 'WEBRip', '2160p', '', false],
    ['Serie S02 2160p WEB-DL DV HDR ITA ENG', 'WEB-DL', '1080p', '', false],
    ['Serie S02 2160p WEB-DL DV HDR ITA ENG', 'Remux', '2160p', '', false],
    ['Serie S02 2160p WEB-DL DV HDR HLG ITA ENG', 'WEB-DL', '2160p', '', false],
    // No languages in the name: those of the audio tracks
    ['Serie.S02.2160p.WEB-DL.DV.HDR', 'WEB-DL', '2160p', mediaInfo, true],
    ['Serie.S02.2160p.WEB-DL.MULTI.DV.HDR', 'Web-DL', '2160p', mediaInfo, true],
    ['Serie.S02.2160p.WEB-DL.DV.HDR', 'WEB-DL', '2160p', '', false],
    // The name wins over the media info
    ['Serie.S02.2160p.WEB-DL.ITA.DV.HDR', 'WEB-DL', '2160p', mediaInfo, false],
  ];
  for (const [name, typ, res, mi, same] of cases) {
    assert.equal(qualityOf(name, typ, res, mi).key === mine.key, same, `${name} (${res} ${typ})`);
  }
  // Without type and resolution from the tracker, the name says them
  assert.equal(qualityOf('Serie.S01.1080p.BluRay.REMUX.AVC.ITA.ENG', '', '', '').label, '1080p Remux ITA ENG');
  assert.equal(qualityGroup(mine), '2160p WEB-DL');
});

test('season packs', () => {
  const cases: [string, number[] | null, boolean][] = [
    ['Serie.S01.2160p.WEB-DL.ITA.ENG-GRP', [1], false],
    ['Serie (2019) S02 1080p WEB-DL ITA', [2], false],
    ['Serie S01-S05 1080p BluRay Remux', [1, 2, 3, 4, 5], false],
    ['Serie.S01-05.1080p.WEB-DL', [1, 2, 3, 4, 5], false],
    ['Serie S1 - S3 720p HDTV', [1, 2, 3], false],
    ['Serie.S01.S02.S03.1080p.WEB-DL', [1, 2, 3], false],
    ['Serie Season 1-3 1080p', [1, 2, 3], false],
    ['Serie Seasons 2 to 4 1080p', [2, 3, 4], false],
    ['Serie Stagioni 1 e 2 1080p', [1, 2], false],
    ['Serie Stagione 3 Completa 1080p WEB-DL', [3], false],
    ['Serie.S04.COMPLETE.2160p.WEB-DL', [4], false],
    ['Serie Complete Series 1080p BluRay', [], true],
    ['Serie.COMPLETE.1080p.WEB-DL.ITA', [], true],
    // Episodes, a few episodes, nothing about seasons: not packs
    ['Serie.S01E01.2160p.WEB-DL', null, false],
    ['Serie S01E01-E10 1080p', null, false],
    ['Serie S01 E05 1080p', null, false],
    ['Serie.S01E01-S05E10.1080p', null, false],
    ['Film 2019 2160p WEB-DL', null, false],
    ['Film.2019.1080p.x264.DD5.1', null, false],
  ];
  for (const [name, seasons, complete] of cases) {
    const p = parseSeasonPack(name);
    if (seasons === null) assert.equal(p, null, name);
    else assert.deepEqual(p, { seasons, complete }, name);
  }
  // The seasons end the title and are compared as a whole
  const r = parseRelease('Serie.Test.S01-S05.1080p.WEB-DL');
  assert.equal(r.title, 'serie test');
  assert.equal(r.season, 's1-s5');
  assert.equal(r.resolution, '1080p');
  assert.equal(sameRelease('Serie.Test.S01-S05.1080p.WEB-DL-GRP', 'Serie Test S01 1080p WEB-DL-GRP'), false);
});

test('single episodes (issue #252)', () => {
  const cases: [string, number, number[]][] = [
    ['Serie.S01E01.2160p.WEB-DL', 1, [1]],
    ['Serie S02 E05 1080p', 2, [5]],
    ['Serie.S01E01E02.1080p.WEB-DL', 1, [1, 2]],
    ['Serie.S01E01-E03.1080p.WEB-DL', 1, [1, 2, 3]],
    ['Serie.S01E09-11.1080p.WEB-DL', 1, [9, 10, 11]],
    ['Serie S01E01-S01E03 1080p', 1, [1, 2, 3]],
    ['Serie.S01E01.E02.1080p', 1, [1, 2]],
    ['Serie.S21E1071.1080p.WEB-DL', 21, [1071]],
    // What follows is not an episode
    ['Serie.S01E05-1080p.WEB-DL', 1, [5]],
    ['Serie.S01E05-720p', 1, [5]],
    ['Serie S01E05 - 24 ore dopo 1080p', 1, [5]],
    ['Serie.S01E01-S05E10.1080p', 1, [1]],
    ['Serie.S01E01-E999.1080p', 1, [1, 999]],
  ];
  for (const [name, season, episodes] of cases) assert.deepEqual(parseEpisodes(name), { season, episodes }, name);
  for (const name of ['Serie.S01.1080p.WEB-DL', 'Film.2019.1080p.WEB-DL', 'Serie.COMPLETE.1080p']) assert.equal(parseEpisodes(name), null, name);
  // A double episode ends the title, and is not another one
  assert.equal(parseRelease('Serie.Test.S01E01E02.1080p.WEB-DL').title, 'serie test');
  assert.ok(sameRelease('Serie.Test.S01E01E02.1080p.WEB-DL-GRP', 'Serie Test S01E01-E02 1080p WEB-DL-GRP'));
  assert.equal(sameRelease('Serie.Test.S01E01E02.1080p.WEB-DL-GRP', 'Serie Test S01E03E04 1080p WEB-DL-GRP'), false);
  assert.equal(sameRelease('Serie.Test.S01E01.1080p.WEB-DL-GRP', 'Serie Test S01E01E02 1080p WEB-DL-GRP'), false);
});

test('the title of a release, to show', () => {
  const cases: [string, string][] = [
    ['Lantern.Bay.2019.1080p.BluRay.REMUX-ME', 'Lantern Bay'],
    ['Max.Furia.Strada.2015.2160p.WEB-DL', 'Max Furia Strada'],
    // As the name writes it, when it has capitals
    ['La.Comete.de.Papier.Machee.2001.2160p.UHD.BluRay.REMUX', 'La Comete de Papier Machee'],
    ['2012.2009.1080p.WEB-DL', '2012'],
    // All in lower case: each word with a capital
    ['lantern_bay_2019_1080p_web-dl', 'Lantern Bay'],
    ['città.aperta.1945.720p.hdtv', 'Città Aperta'],
  ];
  for (const [name, want] of cases) assert.equal(releaseShownTitle(name), want, name);
});
