/**
 * The ladders of the qualities (issue #219): one for the films, one for the series, each an ordered
 * list of steps "resolution + type", best first. Only what is on the ladder counts: the rest (an
 * Encode even in 2160p, a WEBRip, a Remux below the resolutions of the ladder…) is left out. They
 * decide the best version in "To improve" and the order of the versions in the missing films.
 */
import { createHash } from 'crypto';
import { resolutionRank, typeRank } from './release.js';

/** A step of a ladder: a type from a resolution up ("1080p Remux": a 1080p, 2160p or 4320p Remux). */
export interface Step {
  type: string;
  resolution: string;
}

export type Ladder = Step[];

export const DEFAULT_MOVIE_LADDER = '2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL';
export const DEFAULT_SERIES_LADDER = '2160p WEB-DL, 1080p WEB-DL';

/**
 * The types a step can name, as they are written, best first: only Remux and WEB-DL are acceptable
 * (issue #228). A Full Disc counts as a Remux.
 */
export const LADDER_TYPES = ['Remux', 'WEB-DL'];

export class LadderError extends Error {}

/** The rank of a type, a Full Disc counting as a Remux: same video and audio, and the indexers' names do not tell them apart. */
export const typeTier = (t: string) => Math.min(typeRank(t), typeRank('Remux'));

const RESOLUTION = /^(\d{3,4})[pi]$/i;

/** One step, "1080p Remux" or "Remux 1080p". */
const parseStep = (text: string): Step => {
  const words = text.trim().split(/\s+/);
  const res = words.find((w) => RESOLUTION.test(w));
  const type = words.filter((w) => w !== res).join(' ');
  if (!res) throw new LadderError(`"${text.trim()}": no resolution (e.g. 1080p Remux)`);
  const name = LADDER_TYPES.find((t) => typeTier(t) === typeTier(type) && typeTier(type) > 0);
  if (!name) throw new LadderError(`"${text.trim()}": the type is one of ${LADDER_TYPES.join(', ')}`);
  return { type: name, resolution: `${RESOLUTION.exec(res)![1]}p` };
};

/** A ladder from its text: steps separated by commas, best first. Throws a LadderError if it is not one. */
export const parseLadder = (text: string): Ladder => {
  const parts = text.split(/[,\n>]+/).filter((p) => p.trim() !== '');
  if (parts.length === 0) throw new LadderError('the ladder needs at least one step (e.g. 1080p Remux)');
  const ladder: Ladder = [];
  for (const p of parts) {
    const s = parseStep(p);
    if (ladder.some((x) => x.type === s.type && x.resolution === s.resolution)) throw new LadderError(`"${p.trim()}" is there twice`);
    ladder.push(s);
  }
  return ladder;
};

/** A ladder written the usual way: "2160p Remux, 1080p Remux". */
export const ladderText = (l: Ladder) => l.map((s) => `${s.resolution} ${s.type}`).join(', ');

/** The ladder of a setting, the default one when the setting is not a ladder (said once by the caller). */
export const ladderOr = (text: string, fallback: string): Ladder => {
  try {
    return parseLadder(text);
  } catch {
    return parseLadder(fallback);
  }
};

/** The ladders in effect, from the settings. */
export const laddersOf = (s: { QUALITY_LADDER_MOVIES: string; QUALITY_LADDER_SERIES: string }) => ({
  movies: ladderOr(s.QUALITY_LADDER_MOVIES, DEFAULT_MOVIE_LADDER),
  series: ladderOr(s.QUALITY_LADDER_SERIES, DEFAULT_SERIES_LADDER),
});

/**
 * How high a quality stands on the ladder: the number of steps from the bottom of the first step
 * that holds it (the first step of a ladder of four is 4, the last 1), 0 when it is not on it.
 */
export const stepOf = (l: Ladder, type: string, resolution: string): number => {
  const t = typeTier(type);
  const r = resolutionRank(resolution);
  if (t === 0 || r === 0) return 0;
  const i = l.findIndex((s) => typeTier(s.type) === t && r >= resolutionRank(s.resolution));
  return i < 0 ? 0 : l.length - i;
};

/** Whether a quality is on the ladder. */
export const onLadder = (l: Ladder, type: string, resolution: string) => stepOf(l, type, resolution) > 0;

/** A short fingerprint of a ladder (0–999999): the films searched with another ladder are searched again. */
export const ladderFingerprint = (l: Ladder): number => Number.parseInt(createHash('sha1').update(ladderText(l)).digest('hex').slice(0, 8), 16) % 1_000_000;
