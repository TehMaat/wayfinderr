// The tracks of the merged file chosen by hand (issue #253): run by `npm test`, with Node's type stripping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answeredChoices, countTracks, isLastItalian, isPicked, takenByItself, toggleTrack } from './merge-tracks.ts';

const track = (id, over = {}) => ({
  id, type: 'audio', language: 'eng', codec: 'AC-3', channels: 6, name: null, forced: false, commentary: false,
  main: false, italianAudio: false, elsewhere: false, selectable: true, taken: true, choice: null, ...over,
});

/** The better video with English and Italian subtitles; the Italian file with two Italian tracks and a commentary */
const files = (pending = false) => ({
  reference: { video: null, tracks: [track(1), track(2, { type: 'subtitles', language: 'ita', choice: pending ? 'referenceItalianSubs' : null })] },
  donor: {
    video: null,
    tracks: [
      track(1, { language: 'ita', main: true, italianAudio: true, choice: pending ? 'italian' : null }),
      track(2, { language: 'ita', italianAudio: true, choice: pending ? 'italian' : null }),
      track(3, { commentary: true, taken: false }),
      track(4, { type: 'subtitles', selectable: false, taken: false }),
    ],
  },
});

test('merge tracks: what Dyadrr takes by itself follows the choices still to make', () => {
  const { donor, reference } = files(true);
  const taken = (tracks, choices) => tracks.filter((t) => takenByItself(t, choices)).map((t) => t.id);
  assert.deepEqual(taken(donor.tracks, {}), [1, 2]);
  assert.deepEqual(taken(donor.tracks, { italian: 'main' }), [1]);
  assert.deepEqual(taken(reference.tracks, { referenceItalianSubs: 'drop' }), [1]);
  // Decided by the analysis: a choice changes nothing
  assert.deepEqual(taken(files().donor.tracks, { italian: 'main' }), [1, 2]);
});

test('merge tracks: adding, leaving out, and back to the automatic choice', () => {
  const tracks = files();
  let picks = toggleTrack('donor', 3, tracks, {}, {});
  assert.deepEqual(picks, { donor: [1, 2, 3] });
  assert.deepEqual(answeredChoices(picks), ['italian']);
  picks = toggleTrack('reference', 1, tracks, picks, {});
  assert.deepEqual(picks, { donor: [1, 2, 3], reference: [2] });
  assert.deepEqual(answeredChoices(picks), ['italian', 'referenceItalianSubs']);
  assert.deepEqual(countTracks(tracks, picks, {}), { audio: 3, subtitles: 1, added: 1, removed: 1, fromDonor: 1 });
  // The same ticks as the automatic choice: nothing by hand any more, in the order of the file
  picks = toggleTrack('donor', 3, tracks, picks, {});
  assert.deepEqual(picks, { reference: [2] });
  assert.deepEqual(toggleTrack('reference', 1, tracks, picks, {}), {});
});

test('merge tracks: everything of the better video can be left out', () => {
  const tracks = files();
  const picks = toggleTrack('reference', 2, tracks, toggleTrack('reference', 1, tracks, {}, {}), {});
  assert.deepEqual(picks, { reference: [] });
  assert.equal(isPicked('reference', tracks.reference.tracks[0], picks, {}), false);
});

test('merge tracks: the last Italian audio track stays', () => {
  const tracks = files();
  const [first, second] = tracks.donor.tracks;
  assert.equal(isLastItalian('donor', first, tracks, {}, {}), false);
  const picks = toggleTrack('donor', 2, tracks, {}, {});
  assert.equal(isLastItalian('donor', first, tracks, picks, {}), true);
  assert.equal(isLastItalian('donor', second, tracks, picks, {}), false);
  assert.equal(isLastItalian('reference', tracks.reference.tracks[0], tracks, picks, {}), false);
});
