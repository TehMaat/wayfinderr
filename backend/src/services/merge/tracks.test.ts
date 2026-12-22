import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DyadrrReport } from './jobs.js';
import { mergeTracks, parseTrackSelection } from './tracks.js';

// The tracks of the merged file chosen by hand (#253): a made-up pair, the better video is file B

const report = (over: { taken?: boolean | null; kept?: boolean | null } = {}) => {
  const taken = over.taken === undefined ? true : over.taken;
  const kept = over.kept === undefined ? true : over.kept;
  return {
    decision: 'eligible',
    roles: { reference: 1, donor: 0 },
    inputs: [
      {
        video: { codec: 'AVC', height: 1080, hdr: 'SDR' },
        tracks: [
          { id: 0, type: 'video', codec: 'AVC' },
          { id: 1, type: 'audio', codec: 'DTS-HD Master Audio', language: 'ita', channels: 6, default: true },
          { id: 2, type: 'audio', codec: 'AC-3', language: 'ita', channels: 2 },
          { id: 3, type: 'audio', codec: 'DTS-HD Master Audio', language: 'eng', channels: 6 },
          { id: 4, type: 'audio', codec: 'AC-3', language: 'eng', channels: 2, name: 'Commento del cast' },
          { id: 5, type: 'subtitles', codec: 'HDMV PGS', codecId: 'S_HDMV/PGS', language: 'ita' },
          { id: 6, type: 'subtitles', codec: 'HDMV PGS', codecId: 'S_HDMV/PGS', language: 'eng' },
          { id: 7, type: 'subtitles', codec: 'VobSub', codecId: 'S_VOBSUB', language: 'spa' },
          { id: 8, type: 'subtitles', codec: 'SubRip/SRT', codecId: 'S_TEXT/UTF8', language: 'fre' },
        ],
      },
      {
        video: { codec: 'HEVC', height: 2160, hdr: 'HDR10' },
        tracks: [
          { id: 0, type: 'video', codec: 'HEVC' },
          { id: 1, type: 'audio', codec: 'TrueHD Atmos', language: 'eng', channels: 8 },
          { id: 2, type: 'subtitles', codec: 'HDMV PGS', codecId: 'S_HDMV/PGS', language: 'ita' },
          { id: 3, type: 'subtitles', codec: 'VobSub', codecId: 'S_VOBSUB', language: 'eng' },
        ],
      },
    ],
    plan: {
      audio: [{ id: 1, role: 'main', taken: taken ?? null }, { id: 2, role: 'other', taken }],
      subtitles: [{ id: 5, forced: true, taken: true }],
      referenceItalianSubtitles: [{ id: 2, forced: false, kept }],
    },
  } as unknown as DyadrrReport;
};

test('the tracks of the two files, with the ones Dyadrr takes by itself', () => {
  const tracks = mergeTracks(report())!;
  assert.deepEqual(tracks.reference.video, { codec: 'HEVC', height: 2160, hdr: 'HDR10' });
  // Everything of the better video, whatever its format; the video itself is not listed
  assert.deepEqual(tracks.reference.tracks.map((t) => [t.id, t.taken, t.selectable]), [[1, true, true], [2, true, true], [3, true, true]]);
  // Only the Italian of the other file; VobSub can't be moved
  assert.deepEqual(tracks.donor.tracks.filter((t) => t.taken).map((t) => t.id), [1, 2, 5]);
  assert.deepEqual(tracks.donor.tracks.filter((t) => !t.selectable).map((t) => t.id), [7]);
  assert.deepEqual(tracks.donor.tracks.filter((t) => t.main).map((t) => t.id), [1]);
  // English is in the better video too; its commentary is another thing
  assert.deepEqual(tracks.donor.tracks.filter((t) => t.elsewhere).map((t) => t.id), [3]);
  assert.deepEqual(tracks.donor.tracks.filter((t) => t.commentary).map((t) => t.id), [4]);
  assert.ok(tracks.donor.tracks.find((t) => t.id === 5)!.forced);
});

test('a choice left pending by the analysis decides its tracks', () => {
  const tracks = mergeTracks(report({ taken: null, kept: null }))!;
  assert.deepEqual(tracks.donor.tracks.filter((t) => t.choice === 'italian').map((t) => t.id), [1, 2]);
  assert.deepEqual(tracks.reference.tracks.filter((t) => t.choice === 'referenceItalianSubs').map((t) => t.id), [2]);
  // Decided: as the analysis says
  assert.equal(mergeTracks(report({ taken: false }))!.donor.tracks[1]!.taken, false);
  assert.equal(mergeTracks(report({ kept: false }))!.reference.tracks[1]!.taken, false);
});

test('a report without the tracks or the plan has nothing to choose from', () => {
  assert.equal(mergeTracks(null), null);
  assert.equal(mergeTracks({ decision: 'refused', roles: null, inputs: [] } as unknown as DyadrrReport), null);
});

test('a selection is checked against the report', () => {
  const tracks = mergeTracks(report());
  assert.deepEqual(parseTrackSelection(undefined, tracks), {});
  assert.deepEqual(parseTrackSelection({}, null), {});
  assert.deepEqual(parseTrackSelection({ donor: [4, 1, 6] }, tracks), { donorTracks: [1, 4, 6] });
  assert.deepEqual(parseTrackSelection({ reference: [] }, tracks), { referenceTracks: [] });
  const error = (given: unknown, using = tracks) => (parseTrackSelection(given, using) as { error?: string }).error ?? '';
  assert.match(error({ donor: [3, 4] }), /at least one Italian audio/);
  assert.match(error({ donor: [] }), /at least one Italian audio/);
  assert.match(error({ donor: [1, 7] }), /Track 7 cannot be chosen/);
  assert.match(error({ donor: [1, 99] }), /Track 99 cannot be chosen/);
  assert.match(error({ reference: [0] }), /Track 0 cannot be chosen/); // the video
  assert.match(error({ donor: [1, 1] }), /list of track ids/);
  assert.match(error({ donor: ['1'] }), /list of track ids/);
  assert.match(error([1]), /list of track ids/);
  assert.match(error({ donor: [1] }, null), /Track 1 cannot be chosen/);
});
