// The ladders of the qualities (issue #219).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MOVIE_LADDER, DEFAULT_SERIES_LADDER, LadderError, ladderFingerprint, ladderOr, ladderText, parseLadder, stepOf } from './ladder.js';

test('a ladder from its text', () => {
  assert.equal(ladderText(parseLadder(DEFAULT_MOVIE_LADDER)), DEFAULT_MOVIE_LADDER);
  assert.equal(ladderText(parseLadder(DEFAULT_SERIES_LADDER)), DEFAULT_SERIES_LADDER);
  // Either order of the words, any case, commas or new lines; a Full Disc is a Remux
  assert.equal(ladderText(parseLadder('remux 2160P\nFull Disc 1080p ,, webdl 1080i')), '2160p Remux, 1080p Remux, 1080p WEB-DL');
  const bad: [string, RegExp][] = [
    ['', /at least one step/],
    [' , ', /at least one step/],
    ['Remux', /no resolution/],
    ['1080p', /the type is one of/],
    ['1080p BluRay', /the type is one of Remux, WEB-DL/],
    // Only Remux and WEB-DL are acceptable (issue #228)
    ['2160p Encode', /the type is one of Remux, WEB-DL/],
    ['1080p WEBRip', /the type is one of/],
    ['1080p HDTV', /the type is one of/],
    ['1080p Remux, 1080p Full Disc', /there twice/],
  ];
  for (const [text, want] of bad) assert.throws(() => parseLadder(text), (err: Error) => err instanceof LadderError && want.test(err.message), text);
  assert.equal(ladderText(ladderOr('nonsense', DEFAULT_SERIES_LADDER)), DEFAULT_SERIES_LADDER);
});

test('the step of a quality', () => {
  const l = parseLadder(DEFAULT_MOVIE_LADDER);
  const cases: [string, string, number][] = [
    ['Remux', '2160p', 4],
    ['Full Disc', '2160p', 4],
    // From the resolution of the step up
    ['Remux', '4320p', 4],
    ['Remux', '1080p', 3],
    ['WEB-DL', '2160p', 2],
    ['Web-DL', '1440p', 1],
    ['WEB-DL', '1080p', 1],
    // Off the ladder
    ['Remux', '720p', 0],
    ['WEB-DL', '720p', 0],
    ['Encode', '2160p', 0],
    ['Encode', '4320p', 0],
    ['WEBRip', '2160p', 0],
    ['HDTV', '1080p', 0],
    ['', '2160p', 0],
    ['Remux', '', 0],
  ];
  for (const [type, res, want] of cases) assert.equal(stepOf(l, type, res), want, `${res} ${type}`);
});

test('another ladder, another fingerprint', () => {
  const a = ladderFingerprint(parseLadder(DEFAULT_MOVIE_LADDER));
  assert.equal(a, ladderFingerprint(parseLadder('remux 2160p, remux 1080p, web-dl 2160p, web-dl 1080p')));
  assert.notEqual(a, ladderFingerprint(parseLadder('1080p Remux, 2160p Remux, 2160p WEB-DL, 1080p WEB-DL')));
  assert.ok(a >= 0 && a < 1_000_000);
});
