import type { DyadrrReport } from './jobs.js';

/**
 * The tracks of the merged file chosen by hand (issue #253). The analysis report already lists
 * every track of the two files, with mkvmerge's ids: the merge dialog shows them with the ones
 * Dyadrr takes by itself ticked (everything of the better video, only the Italian of the other
 * file), and a file whose ticks change is passed to Dyadrr as the whole list of its tracks
 * (`--donor-tracks`, `--reference-tracks`, TehMaat/dyadrr#101). A file left as it is passes
 * nothing, so its tracks are chosen as before. The video always stays and is never listed.
 */

/** The first Dyadrr that takes --donor-tracks and --reference-tracks (TehMaat/dyadrr#101) */
export const TRACKS_SINCE = '0.41.0';

export type TrackSide = 'reference' | 'donor';
export const TRACK_SIDES: readonly TrackSide[] = ['reference', 'donor'];

export interface MergeTrack {
  id: number; // mkvmerge's
  type: 'audio' | 'subtitles';
  language: string | null;
  codec: string;
  channels: number | null;
  name: string | null;
  forced: boolean;
  commentary: boolean;
  main: boolean; // the donor's main Italian audio
  italianAudio: boolean; // an Italian audio track of the donor: at least one stays
  elsewhere: boolean; // an audio track of the donor in a language the better video has too
  selectable: boolean; // Dyadrr can put it in the merged file
  // What happens by itself: taken or not; with `choice`, by the value of that pending choice
  taken: boolean;
  choice: 'italian' | 'referenceItalianSubs' | null;
}

export interface MergeTrackFile {
  video: { codec: string; height: number | null; hdr: string | null } | null;
  tracks: MergeTrack[];
}

export type MergeTracks = Record<TrackSide, MergeTrackFile>;

/** The whole list of a file's audio and subtitle tracks to keep; a side left out is chosen by Dyadrr */
export interface TrackSelection {
  donorTracks?: number[];
  referenceTracks?: number[];
}

const SIDE_KEYS = { donor: 'donorTracks', reference: 'referenceTracks' } as const;

const TEXT_SUBTITLES = ['S_TEXT/UTF8', 'S_TEXT/ASCII', 'S_TEXT/SSA', 'S_TEXT/ASS', 'S_TEXT/WEBVTT'];
const COMMENTARY_NAME = /\b(comment(o|i|ary|aires?)|audio[- ]?descri(zione|ption)|descriptive|(non|ipo) ?vedenti)\b/i;

type Raw = Record<string, any>;

/** Image subtitles of a Blu-ray or text ones: the only ones Dyadrr takes from the Italian file */
const movableSubtitle = (track: Raw): boolean =>
  /PGS/i.test(String(track.codec ?? '')) || track.codecId === 'S_HDMV/PGS' || TEXT_SUBTITLES.includes(track.codecId);

/** The tracks of the two files of an analyzed pair, from its report; null when it doesn't list them. */
export const mergeTracks = (report: DyadrrReport | null): MergeTracks | null => {
  const r = report as Raw | null;
  const reference = r?.inputs?.[r?.roles?.reference];
  const donor = r?.inputs?.[r?.roles?.donor];
  const plan = r?.plan;
  if (!Array.isArray(reference?.tracks) || !Array.isArray(donor?.tracks) || !Array.isArray(plan?.audio)) return null;

  const planned = (list: unknown): Map<number, Raw> => new Map(((list ?? []) as Raw[]).map((t) => [t.id, t]));
  const audio = planned(plan.audio);
  const subtitles = planned(plan.subtitles);
  const referenceItalian = planned(plan.referenceItalianSubtitles);

  const base = (t: Raw) => ({
    id: t.id as number,
    type: t.type as MergeTrack['type'],
    language: t.language && t.language !== 'und' ? String(t.language) : null,
    codec: String(t.codec ?? ''),
    channels: t.channels ?? null,
    name: t.name || null,
    forced: Boolean(t.forced),
    commentary: Boolean(t.commentary || t.visualImpaired || COMMENTARY_NAME.test(t.name ?? '')),
    main: false,
    italianAudio: false,
    elsewhere: false,
    selectable: true,
    taken: true,
    choice: null as MergeTrack['choice'],
  });
  const listed = (file: Raw) => (file.tracks as Raw[]).filter((t) => t.type === 'audio' || t.type === 'subtitles');
  const video = (file: Raw) =>
    file.video ? { codec: String(file.video.codec ?? ''), height: file.video.height ?? null, hdr: file.video.hdr ?? null } : null;

  const referenceTracks = listed(reference).map((t): MergeTrack => {
    const italian = t.type === 'subtitles' ? referenceItalian.get(t.id) : undefined;
    if (!italian) return base(t);
    const pending = typeof italian.kept !== 'boolean';
    return { ...base(t), forced: Boolean(italian.forced), taken: pending || italian.kept, choice: pending ? 'referenceItalianSubs' : null };
  });
  const languages = new Set(referenceTracks.filter((t) => t.type === 'audio' && !t.commentary && t.language).map((t) => t.language));

  const donorTracks = listed(donor).map((t): MergeTrack => {
    const track = base(t);
    if (t.type === 'audio') {
      const italian = audio.get(t.id);
      if (!italian) return { ...track, taken: false, elsewhere: !track.commentary && languages.has(track.language) };
      const pending = typeof italian.taken !== 'boolean';
      return {
        ...track,
        commentary: track.commentary || italian.role === 'commentary',
        main: italian.role === 'main',
        italianAudio: true,
        taken: pending || italian.taken,
        choice: pending ? 'italian' : null,
      };
    }
    const italian = subtitles.get(t.id);
    const selectable = movableSubtitle(t);
    return { ...track, forced: track.forced || Boolean(italian?.forced), selectable, taken: selectable && Boolean(italian?.taken) };
  });

  return {
    reference: { video: video(reference), tracks: referenceTracks },
    donor: { video: video(donor), tracks: donorTracks },
  };
};

/**
 * The tracks given for a merge, `{ donor?: ids, reference?: ids }`, checked against the report.
 * Returns the selection, or the reason why it is not valid.
 */
export const parseTrackSelection = (given: unknown, tracks: MergeTracks | null): TrackSelection | { error: string } => {
  if (given === undefined || given === null) return {};
  if (typeof given !== 'object' || Array.isArray(given)) return { error: 'tracks must be { donor, reference }, each a list of track ids' };
  const values = given as Record<string, unknown>;
  const selection: TrackSelection = {};
  for (const side of TRACK_SIDES) {
    const ids = values[side];
    if (ids === undefined || ids === null) continue;
    if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id)) || new Set(ids).size !== ids.length) {
      return { error: 'tracks must be { donor, reference }, each a list of track ids' };
    }
    const known = tracks?.[side].tracks ?? [];
    const wrong = ids.find((id) => !known.some((t) => t.id === id && t.selectable));
    if (wrong !== undefined) return { error: `Track ${wrong} cannot be chosen for the merged file` };
    if (side === 'donor' && !known.some((t) => t.italianAudio && ids.includes(t.id))) {
      return { error: 'Keep at least one Italian audio track' };
    }
    // In the order of the file, whatever the order given
    selection[SIDE_KEYS[side]] = known.filter((t) => ids.includes(t.id)).map((t) => t.id);
  }
  return selection;
};
