import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discQuality, fullDisc } from './fulldisc.js';

const GB = 2 ** 30;

test('full discs among the releases of the indexers', () => {
  const cases: [string, number, boolean, boolean][] = [
    // What only a disc says
    ['Starfall.Part.Two.2024.COMPLETE.UHD.BLURAY-EXAMPLE', 0, false, true],
    ['Movie.2020.MULTi.COMPLETE.BLURAY-EXAMPLE', 0, false, true],
    ['Film 2020 BD50 ITA ENG', 0, false, true],
    ['Film.2020.1080p.BDFull.AVC.ITA.ENG', 0, false, true],
    ['Film 2020 Full Disc 2160p', 0, false, true],
    ['Film.2020.UHD.BD66.HEVC.TrueHD.Atmos', 0, false, true],
    // A Blu-ray with the codec of the disc: by its size
    ['Iron Tide 2023 2160p UHD Blu-ray HEVC DTS-HD MA 5.1-EXAMPLE', 70 * GB, false, true],
    ['Iron Tide 2023 2160p UHD Blu-ray HEVC DTS-HD MA 5.1-EXAMPLE', 20 * GB, false, false],
    ['Lantern.Bay.2019.1080p.BluRay.AVC.DTS-HD.MA.5.1-EXAMPLE', 40 * GB, false, true],
    ['Lantern.Bay.2019.1080p.BluRay.AVC.DTS-HD.MA.5.1-EXAMPLE', 0, false, false],
    ['Film 2020 1080p Blu-ray VC-1 DTS', 22 * GB, false, true],
    // Or filed under Movies/BluRay by its indexer
    ['Lantern.Bay.2019.1080p.BluRay.AVC.DTS-HD.MA.5.1-EXAMPLE', 0, true, true],
    ['Lantern Bay 2019 1080p AVC DTS-HD MA', 0, true, true],
    ['Lantern Bay 2019 1080p', 0, true, false],
    // Never a disc: remuxes, encodes, rips, web sources
    ['Lantern.Bay.2019.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-EXAMPLE', 30 * GB, true, false],
    ['Film.2020.2160p.UHD.BluRay.x265.10bit-EXAMPLE', 50 * GB, true, false],
    ['Film.2020.1080p.BluRay.H.264-EXAMPLE', 30 * GB, true, false],
    ['Film.2020.1080p.BDRip.AVC', 30 * GB, true, false],
    ['Film.2020.2160p.WEB-DL.HEVC', 30 * GB, false, false],
    ['Film.2020.1080p.BluRay.DTS', 30 * GB, false, false],
    ['Film 2020 BD50 Remux', 0, false, false],
  ];
  for (const [name, size, bluRay, want] of cases) assert.equal(fullDisc(name, size, bluRay), want, `${name} ${size} ${bluRay}`);
});

test('the quality of a full disc', () => {
  assert.equal(discQuality('Starfall.Part.Two.2024.COMPLETE.UHD.BLURAY.ITA.ENG-EXAMPLE').label, '2160p Full Disc ITA ENG');
});
