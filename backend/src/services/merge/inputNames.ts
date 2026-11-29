import { MediaInfo } from '../../types/index.js';
import { resolutionOf } from '../release/name.js';

/**
 * The names of the two files of a merge (issue #112): the film's usual name followed by
 * what each file brings, so that the merged file can have the usual name alone:
 *
 *   Grand Budapest Hotel (2014) 2160p.mkv   the better video: its resolution
 *   Grand Budapest Hotel (2014) ITA.mkv     the Italian audio
 *   Grand Budapest Hotel (2014).mkv         the merged file
 *
 * A rip of a planned pair gets its label on its own, from its media info (ITA when it has
 * Italian audio, else its resolution); once both files are there the pair is labelled as a
 * whole, which corrects two files that got the same label on their own.
 */

export const ITA_LABEL = 'ITA';
// What a file without a resolution (no media info) is called
export const VIDEO_LABEL = 'video';

// A label at the end of a name, with the number a name already taken gets: " ITA", " 2160p (2)"
const LABEL_AT_END = / (ITA|\d{3,4}p|video)( \(\d{1,3}\))?$/i;

/** The resolution of a file's video, as in a file name: 2160p, 1080p, 720p... (null without video) */
export const resolutionLabel = (media: Pick<MediaInfo, 'videoTracks'> | null | undefined): string | null => {
  const video = media?.videoTracks?.[0];
  return video ? resolutionOf(video.width, video.height)?.toLowerCase() ?? null : null;
};

/** The label of a file on its own (a rip of a planned pair, before its twin is there) */
export const fileLabel = (media: Pick<MediaInfo, 'videoTracks' | 'hasItalianAudio'>): string | null =>
  media.hasItalianAudio ? ITA_LABEL : resolutionLabel(media);

/** What labelling a file of a pair needs to know about it */
export interface SideMedia {
  italian: boolean;
  resolution: string | null; // 2160p
  size: number; // bytes
}

export const sideMedia = (media: Pick<MediaInfo, 'videoTracks' | 'hasItalianAudio'> | null, size: number): SideMedia => ({
  italian: Boolean(media?.hasItalianAudio),
  resolution: resolutionLabel(media),
  size,
});

// 2160 for 2160p, 0 when unknown
const rank = (resolution: string | null) => parseInt(resolution ?? '', 10) || 0;

/**
 * The labels of the two files of a pair: ITA for the Italian one, its resolution for the
 * other. Both with Italian audio: the one with the lower resolution is the Italian one
 * (the other gives the video), the smaller file when the resolution is the same. Neither:
 * both get their resolution (Dyadrr will say they cannot be merged).
 */
export const pairLabels = (a: SideMedia, b: SideMedia): [string, string] => {
  let italian: 0 | 1 | null = null;
  if (a.italian !== b.italian) italian = a.italian ? 0 : 1;
  else if (a.italian) {
    const [ra, rb] = [rank(a.resolution), rank(b.resolution)];
    italian = ra !== rb ? (ra < rb ? 0 : 1) : a.size <= b.size ? 0 : 1;
  }
  return [
    italian === 0 ? ITA_LABEL : a.resolution ?? VIDEO_LABEL,
    italian === 1 ? ITA_LABEL : b.resolution ?? VIDEO_LABEL,
  ];
};

/** "<film> <label>" */
export const labelledName = (film: string, label: string): string => `${film} ${label}`;

/** A name without the label a merge gave it ("Film (2014) ITA (2)" → "Film (2014)") */
export const withoutLabel = (name: string): string => name.replace(LABEL_AT_END, '');

/** One file of a new pair, as the names are planned */
export interface InputFile {
  file: string; // where it is now
  movable: boolean; // its upload's own file, in the watch folder
  label: string;
  given: string | null; // a name chosen by hand, without .mkv
}

export class InputNameTaken extends Error {
  constructor(public fileName: string, public index: number) {
    super(`${fileName} is already there`);
  }
}

/**
 * Where each file of a new pair goes: "<film> <label>.mkv" in its own folder, numbered when
 * the name is taken (a name given by hand is refused instead: InputNameTaken); null for a
 * file that stays where it is. A name is taken by another file there, but not by the other
 * file of the pair when that one moves too, nor by a file's own name.
 */
export const planInputTargets = (
  film: string,
  files: [InputFile, InputFile],
  exists: (file: string) => boolean,
  join: (dir: string, name: string) => string,
  dirname: (file: string) => string
): (string | null)[] => {
  const targets: (string | null)[] = [null, null];
  const wanted = (side: InputFile) => join(dirname(side.file), `${side.given ?? labelledName(film, side.label)}.mkv`);
  // A file that already has its name keeps it: planned first
  const order = wanted(files[1]) === files[1].file && wanted(files[0]) !== files[0].file ? [1, 0] : [0, 1];
  for (const i of order) {
    const side = files[i];
    if (!side.movable) continue;
    const other = files[1 - i];
    const taken = (candidate: string) =>
      targets.includes(candidate) ||
      (candidate !== side.file && exists(candidate) && !(other.movable && candidate === other.file));
    if (side.given !== null) {
      const target = wanted(side);
      if (taken(target)) throw new InputNameTaken(`${side.given}.mkv`, i);
      targets[i] = target;
      continue;
    }
    const base = labelledName(film, side.label);
    let target = wanted(side);
    for (let n = 2; taken(target); n++) target = join(dirname(side.file), `${base} (${n}).mkv`);
    targets[i] = target;
  }
  return targets;
};

/**
 * The renames to make, in order: the files that change name; the one whose new name is the
 * other one's name now goes second, and two files swapping names are `swapped` (one goes
 * out of the way first).
 */
export const orderMoves = (files: string[], targets: (string | null)[]): { moves: { index: number; to: string }[]; swapped: boolean } => {
  const moves = targets
    .map((to, index) => ({ index, to }))
    .filter((m): m is { index: number; to: string } => m.to !== null && m.to !== files[m.index]);
  if (moves.length < 2) return { moves, swapped: false };
  const occupies = (a: { to: string }, b: { index: number }) => a.to === files[b.index];
  if (occupies(moves[0], moves[1]) && occupies(moves[1], moves[0])) return { moves, swapped: true };
  if (occupies(moves[0], moves[1])) moves.reverse();
  return { moves, swapped: false };
};
