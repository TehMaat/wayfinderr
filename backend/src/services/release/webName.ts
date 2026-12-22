/**
 * The release name of a WEB-DL, an episode (issue #236) or a film (issue #237), from a template the
 * user can change:
 * "{serie}.{SxxExx}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}" ->
 * "Il.Faro.Spento.S01E02.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG".
 * What a file does not have (Dolby Vision, a tag) leaves its place with its separator. The names of
 * the remuxes and of the discs stay those of name.ts.
 */
import { dotted, isTheatrical, ReleaseAnalysis, versionTag } from './name.js';

export class WebNameError extends Error {}

export const DEFAULT_WEB_NAME = '{serie}.{SxxExx}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}';

/** The one of a film: "Il.Faro.Spento.2021.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG". */
export const DEFAULT_FILM_WEB_NAME = '{titolo}.{anno}.{versione}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}';

type Part = 'series' | 'code' | 'episode' | 'title' | 'version' | 'year' | 'resolution' | 'service' | 'dv' | 'hdr' | 'audio' | 'languages' | 'subtitles' | 'video' | 'tag';

/** The parts of the template, with their name in English and in Italian. */
const PARTS: Record<string, Part> = {
  serie: 'series',
  series: 'series',
  sxxexx: 'code',
  episodio: 'episode',
  episode: 'episode',
  titolo: 'title',
  title: 'title',
  versione: 'version',
  version: 'version',
  anno: 'year',
  year: 'year',
  risoluzione: 'resolution',
  resolution: 'resolution',
  servizio: 'service',
  service: 'service',
  dv: 'dv',
  hdr: 'hdr',
  audio: 'audio',
  lingue: 'languages',
  languages: 'languages',
  sottotitoli: 'subtitles',
  subtitles: 'subtitles',
  video: 'video',
  tag: 'tag',
};

type Kind = 'episode' | 'film';
/** The parts only one of the two has. */
const ONLY: Record<Kind, Part[]> = { episode: ['series', 'code', 'episode'], film: ['title', 'version'] };

/** Without these a name says something wrong: it is not confirmed on its own. */
const NEEDED: Part[] = ['title', 'year', 'resolution', 'service', 'audio', 'languages', 'video'];

const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Refuses a template that cannot give a name. */
export const checkWebName = (template: string, kind: Kind = 'episode'): void => {
  const parts: Part[] = [];
  const rest = template.replace(PLACEHOLDER, (all, name: string) => {
    const part = PARTS[name.trim().toLowerCase()];
    if (!part || ONLY[kind === 'film' ? 'episode' : 'film'].includes(part)) throw new WebNameError(`unknown part: ${all}`);
    parts.push(part);
    return '';
  });
  if (/[{}]/.test(rest)) throw new WebNameError('a brace without its pair');
  if (/[<>:"/\\|?*]/.test(rest)) throw new WebNameError('a sign a file name cannot have');
  if (kind === 'film') {
    if (!parts.includes('title')) throw new WebNameError('the template needs {titolo}');
    if (!parts.includes('year')) throw new WebNameError('the template needs {anno}');
    return;
  }
  if (!parts.includes('series')) throw new WebNameError('the template needs {serie}');
  if (!parts.includes('code')) throw new WebNameError('the template needs {SxxExx}');
};

/** What the name says of the episode; the rest comes from the media info. */
export interface WebNameOf {
  series: string;
  code: string; // S01E02; S01 for a pack
  episode: string;
  year: string;
  service: string; // its tag, "" when not known
  tag: string;
}

/** What is known of a film besides its media info. */
export interface FilmNameOf {
  title: string;
  year: string;
  version: string; // "" none
  service: string; // its tag, "" when not known
  tag: string;
}

const AUDIO: Record<string, string> = { EAC3: 'DDP', AC3: 'DD', 'TRUEHD': 'TrueHD', 'DTSHD.MA': 'DTS-HD.MA', 'DTSHD.HRA': 'DTS-HD.HRA' };
const CHANNELS: Record<number, string> = { 1: '1.0', 2: '2.0', 3: '2.1', 6: '5.1', 7: '6.1', 8: '7.1' };
const VIDEO: Record<string, string> = { H264: 'H.264', AVC: 'H.264', HEVC: 'H.265', H265: 'H.265', AV1: 'AV1', VP9: 'VP9', MPEG2VIDEO: 'MPEG2' };

/** The audio of the name: the Italian track, else the best one ("DDP5.1", "DDP5.1.Atmos", "AAC2.0"). */
const audioOf = (analysis: ReleaseAnalysis): string => {
  const best = analysis.audio.find((a) => a.language === 'ITA') ?? analysis.audio[0];
  if (!best) return '';
  const channels = Math.max(
    0,
    ...analysis.audioStreams.filter((s) => s.language === best.language && s.codec === best.codec).map((s) => s.channels ?? 0)
  );
  const atmos = best.codec.endsWith('.ATMOS');
  const codec = atmos ? best.codec.slice(0, -'.ATMOS'.length) : best.codec;
  return `${AUDIO[codec] ?? codec}${CHANNELS[channels] ?? ''}${atmos ? '.Atmos' : ''}`;
};

const firstTwo = (languages: string[]) => (languages.length > 2 ? [...languages.slice(0, 2), 'MULTI'] : languages).join('.');

const valuesOf = (of: WebNameOf | FilmNameOf, analysis: ReleaseAnalysis): Record<Part, string> => {
  const { video } = analysis;
  const languages = analysis.audio.map((a) => a.language).filter((l) => l !== 'UND');
  const subtitles = analysis.subtitles.filter((l) => l !== 'UND');
  return {
    series: 'series' in of ? dotted(of.series) : '',
    code: 'code' in of ? of.code : '',
    episode: 'episode' in of ? dotted(of.episode) : '',
    title: 'title' in of ? dotted(of.title) : '',
    // Theatrical is the standard version: written only by hand
    version: 'version' in of && !isTheatrical(of.version) ? versionTag(of.version) : '',
    year: of.year,
    resolution: (video.resolution ?? '').toLowerCase(),
    service: of.service,
    dv: video.dv ? 'DV' : '',
    hdr: (video.hdr ?? '').replace('+', 'P'),
    audio: audioOf(analysis),
    languages: firstTwo(languages),
    subtitles: subtitles.length ? `SUBS.${firstTwo(subtitles)}` : '',
    video: video.codec ? (VIDEO[video.codec] ?? video.codec) : '',
    tag: of.tag.trim().replace(/^-+/, ''),
  };
};

export interface WebName {
  /** Without the extension. */
  name: string;
  /** The needed parts the file does not give, as the template writes them: "{servizio}". */
  missing: string[];
  /** A season pack (issue #244): the name of each file, in the order of the pack. */
  files?: string[];
  /** The episodes that would give the pack another name: "S01E05: …". */
  others?: string[];
  /** A film (issue #237): the tag of its service, "" when not known, among those that can be chosen. */
  film?: { service: string; services: { name: string; tag: string }[] };
}

export const buildWebName = (template: string, of: WebNameOf | FilmNameOf, analysis: ReleaseAnalysis): WebName => {
  const values = valuesOf(of, analysis);
  const missing: string[] = [];
  const name = template.trim().replace(PLACEHOLDER, (all, raw: string) => {
    const part = PARTS[raw.trim().toLowerCase()];
    if (!part) return '';
    // The year of a series is not always known, and its template seldom asks for it
    if (!values[part] && NEEDED.includes(part) && (part !== 'year' || 'title' in of)) missing.push(all);
    return values[part];
  });
  return { name: cleanName(name), missing: [...new Set(missing)] };
};

/** A name typed or built: no sign a file name cannot have, one separator at a time. */
export const cleanName = (name: string): string =>
  name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .trim()
    .replace(/\s+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/\.*-+(?=[.-])\.*|\.+-/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');

/** The season alone: "S01", not "S01E02". */
const SEASON = /\bS\d{2,}(?![\dE])/i;

/**
 * The names of a pack (issue #244): the folder says the season, each file its episode. The folder
 * takes the name most episodes give; the others are told, as the pack is not all the same.
 */
export const buildPackName = (
  template: string,
  season: string,
  episodes: { of: WebNameOf; analysis: ReleaseAnalysis }[]
): WebName => {
  const files = episodes.map((e) => buildWebName(template, e.of, e.analysis));
  const packs = episodes.map((e) => buildWebName(template, { ...e.of, code: season, episode: '' }, e.analysis).name);
  const count = (name: string) => packs.filter((p) => p === name).length;
  const name = packs.reduce((best, p) => (count(p) > count(best) ? p : best), packs[0] ?? '');
  return {
    name,
    missing: [...new Set(files.flatMap((f) => f.missing))],
    files: files.map((f) => f.name),
    others: episodes.flatMap((e, i) => (packs[i] === name ? [] : [`${e.of.code}: ${packs[i]}`])),
  };
};

/** The name of a file of a pack whose own name was typed by hand: the same one, with its episode. */
export const packFileName = (pack: string, code: string): string => cleanName(pack).replace(SEASON, code);

/** Why a name typed by hand for an episode, a pack or a film cannot be used, null when it can. */
export const webNameProblem = (name: string, kind: Kind | 'pack' = 'episode'): string | null => {
  const clean = cleanName(name);
  if (!clean) return 'The release name is missing';
  if (kind === 'film' && !/(?:^|[.(])(?:18|19|20)\d{2}(?=[.)-]|$)/.test(clean)) return 'The release name must say the year';
  if (kind === 'pack' && !SEASON.test(clean)) return 'The release name of a pack must say the season alone (S01)';
  if (kind === 'episode' && !/S\d{2,}E\d{2,}/i.test(clean)) return 'The release name must say the season and the episode (S01E01)';
  return Buffer.byteLength(clean) > 240 ? 'The release name is too long' : null;
};
