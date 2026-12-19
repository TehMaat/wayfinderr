import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editionOf, sameEdition } from './edition.js';

test('the version a release name says after the title', () => {
  const cases: [string, string, string][] = [
    ['Orbita.Silenziosa.2010.Extended.Cut.2160p.UHD.BluRay-XYZ', 'Orbita Silenziosa', 'Extended'],
    ['Orbita.Silenziosa.2010.DIRECTORS.CUT.1080p.BluRay', 'Orbita Silenziosa', "Director's Cut"],
    ['Orbita Silenziosa (Director’s Cut) (2010)', 'Orbita Silenziosa', "Director's Cut"],
    ['Orbita.Silenziosa.2010.Extended.Directors.Cut.1080p', 'Orbita Silenziosa', "Director's Cut"],
    ['Orbita.Silenziosa.2010.Theatrical.Cut.2160p.WEB-DL', 'Orbita Silenziosa', 'Theatrical'],
    ['Orbita.Silenziosa.2010.25th.Anniversary.Edition.BluRay', 'Orbita Silenziosa', 'Anniversary Edition'],
    ['Orbita.Silenziosa.2010.IMAX.2160p', 'Orbita Silenziosa', 'IMAX'],
    ['Orbita.Silenziosa.2010.1080p.BluRay.ITA-ABC', 'Orbita Silenziosa', ''],
    // The title's own words are not a version
    ['The.Final.Cut.2004.1080p.BluRay', 'The Final Cut', ''],
    ['Uncut.Gems.2019.1080p', 'Uncut Gems', ''],
    // Without a title to strip, the whole name is read
    ['Orbita.Silenziosa.2010.UNRATED.1080p', '', 'Unrated'],
  ];
  for (const [name, title, want] of cases) assert.equal(editionOf(name, title), want, name);
});

test('the same version written two ways', () => {
  assert.ok(sameEdition("Director's Cut", 'directors cut'));
  assert.ok(!sameEdition('Extended', 'Unrated'));
  assert.ok(sameEdition('', ''));
});
