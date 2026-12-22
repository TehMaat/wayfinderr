// The tracks of the merged file chosen by hand (#253): which ones Dyadrr takes by itself, and what
// changes when some are ticked or not. No imports with '@/': run by `npm test` with Node's type stripping.

export type TrackSide = 'reference' | 'donor';

/** A track of one of the two files, as GET /api/merge/pairs/:id/merge-preview gives it */
export interface MergeTrack {
  id: number;
  type: 'audio' | 'subtitles';
  language: string | null;
  codec: string;
  channels: number | null;
  name: string | null;
  forced: boolean;
  commentary: boolean;
  main: boolean; // the main Italian audio of the Italian file
  italianAudio: boolean; // an Italian audio track of the Italian file: at least one stays
  elsewhere: boolean; // audio in a language the better video has too
  selectable: boolean;
  // By itself: taken or not; with `choice`, by the value of that choice, still to make
  taken: boolean;
  choice: 'italian' | 'referenceItalianSubs' | null;
}

export interface MergeTrackFile {
  video: { codec: string; height: number | null; hdr: string | null } | null;
  tracks: MergeTrack[];
}

export type MergeTracks = Record<TrackSide, MergeTrackFile>;

/** The ticked tracks of the files changed by hand; a file left out is as Dyadrr would do */
export type TrackPicks = Partial<Record<TrackSide, number[]>>;

/** Whether a track is taken without choosing by hand, with the choices made so far (all kept until one is made) */
export const takenByItself = (track: MergeTrack, choices: Record<string, string>): boolean => {
  if (!track.selectable) return false;
  if (track.choice === 'italian') return choices.italian !== 'main' || track.main;
  if (track.choice === 'referenceItalianSubs') return choices.referenceItalianSubs !== 'drop';
  return track.taken;
};

const automatic = (file: MergeTrackFile, choices: Record<string, string>) =>
  file.tracks.filter((track) => takenByItself(track, choices)).map((track) => track.id);

export const isPicked = (side: TrackSide, track: MergeTrack, picks: TrackPicks, choices: Record<string, string>): boolean =>
  picks[side]?.includes(track.id) ?? takenByItself(track, choices);

/** The last Italian audio track still ticked: it can't be left out */
export const isLastItalian = (side: TrackSide, track: MergeTrack, tracks: MergeTracks, picks: TrackPicks, choices: Record<string, string>): boolean =>
  side === 'donor' &&
  track.italianAudio &&
  isPicked(side, track, picks, choices) &&
  tracks.donor.tracks.filter((other) => other.italianAudio && isPicked(side, other, picks, choices)).length === 1;

/** The picks once a track is ticked or not; a file back to what Dyadrr would do is no longer chosen by hand */
export const toggleTrack = (side: TrackSide, id: number, tracks: MergeTracks, picks: TrackPicks, choices: Record<string, string>): TrackPicks => {
  const file = tracks[side];
  const now = picks[side] ?? automatic(file, choices);
  const wanted = now.includes(id) ? now.filter((other) => other !== id) : [...now, id];
  const next = file.tracks.filter((track) => wanted.includes(track.id)).map((track) => track.id);
  const { [side]: _changed, ...rest } = picks;
  return next.join() === automatic(file, choices).join() ? rest : { ...rest, [side]: next };
};

/** The choices of the merge that the tracks chosen by hand already answer */
export const answeredChoices = (picks: TrackPicks): string[] => [
  ...(picks.donor ? ['italian'] : []),
  ...(picks.reference ? ['referenceItalianSubs'] : []),
];

/** What the merged file gets: audio and subtitle tracks, how many added and left out by hand */
export const countTracks = (tracks: MergeTracks, picks: TrackPicks, choices: Record<string, string>) => {
  const count = { audio: 0, subtitles: 0, added: 0, removed: 0, fromDonor: 0 };
  for (const side of ['reference', 'donor'] as const) {
    for (const track of tracks[side].tracks) {
      const picked = isPicked(side, track, picks, choices);
      const byItself = takenByItself(track, choices);
      if (picked) count[track.type]++;
      if (picked && !byItself) count.added++;
      if (!picked && byItself) count.removed++;
      // Moved like the Italian, without a check of its own
      if (side === 'donor' && picked && !byItself && !track.italianAudio) count.fromDonor++;
    }
  }
  return count;
};
