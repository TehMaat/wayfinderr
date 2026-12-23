import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hdrOf, isToJoin, videoKind, waitMessage } from './doviJoins.js';

test('what a video gives to a join is read from its HDR', () => {
  const kinds: Record<string, string> = {
    'Dolby Vision P5': 'dv',
    'Dolby Vision P8': 'dv',
    'Dolby Vision P8 + HDR10': 'both',
    'Dolby Vision P8 + HDR10+': 'both',
    'Dolby Vision P7 + HDR10': 'dv',
    HDR10: 'hdr',
    'HDR10+': 'hdr',
    HLG: 'other',
    '': 'other',
  };
  assert.deepEqual(Object.fromEntries(Object.keys(kinds).map((hdr) => [hdr, videoKind(hdr)])), kinds);
  assert.match(waitMessage('HDR10+'), /waits for the Dolby Vision one/);
  assert.equal(waitMessage('Dolby Vision P8 + HDR10'), '');
  assert.deepEqual([hdrOf(null), hdrOf('not json'), hdrOf('{"videoTracks":[{"hdr":"HDR10"}]}')], ['', '', 'HDR10']);
});

test('a film waits to be joined until it is, goes on without, or needs nothing', () => {
  const film = { joinId: null, joinedId: null, dvAlone: false };
  const of = (hdr: string) => JSON.stringify({ videoTracks: [{ hdr }] });
  assert.equal(isToJoin(film, of('HDR10'), true), true);
  assert.equal(isToJoin(film, of('HDR10'), false), false);
  assert.equal(isToJoin(film, of('Dolby Vision P8 + HDR10'), true), false);
  assert.equal(isToJoin({ ...film, joinId: 'j' }, of('HDR10'), false), true);
  assert.equal(isToJoin({ ...film, joinedId: 'j' }, of('HDR10'), true), false);
  assert.equal(isToJoin({ ...film, dvAlone: true }, of('HDR10'), true), false);
});
