/**
 * What a scene-style release name says (title, year, seasons, resolution, source, HDR, audio,
 * languages, group) and the quality of a tracker torrent: ported from bookrr's
 * internal/unit3d/release.go and quality.go (issue #205), with the same rules and results.
 * File names and tracker titles write the same things differently ("DDP5.1" / "DD+ 5.1",
 * "HDR10" / "HDR10+", "H.265" / "x265"): each value is normalized.
 */
import { memo } from './memo.js';

/** A value is a whole word: not preceded by a letter or digit, not followed by a letter. */
const PRE = '(?:^|[^a-z0-9])';
const POST = '(?:$|[^a-z])';

const rx = (body: string) => new RegExp(`${PRE}(${body})${POST}`, 'd');

interface Rule {
  re: RegExp;
  value: string;
}

const seasonRe = new RegExp(`${PRE}s(\\d{1,2})(?:e(\\d{1,3}))?(?:$|[^a-z0-9])`, 'd');
// "S01-S05", "S01-05", "S1 - S3"; never followed by an episode
const seasonRangeRe = new RegExp(`${PRE}s(\\d{1,2})(?:[ .]?[-–][ .]?s?(\\d{1,2}))?(?:$|[^a-z0-9])`, 'd');
// "Season 2", "Seasons 1-3", "Stagione 1", "Stagioni 1 a 4", "Stagioni 1 e 2"
const seasonWordRe = new RegExp(
  `${PRE}(?:seasons?|stagion[ei])[ .]?(\\d{1,2})(?:[ .]?(?:[-–]|to|a|e|and)[ .]?(\\d{1,2}))?(?:$|[^a-z0-9])`,
  'd'
);
const episodeRe = new RegExp(`${PRE}s\\d{1,2}[ .]?e\\d{1,3}`);
// "S01E02", "S01E01E02", "S01E01-E03", "S01E01-03", "S01E01-S01E03"; the rest is read by parseEpisodes
const episodesRe = new RegExp(
  `${PRE}s(\\d{1,2})[ .]?e(\\d{1,4})(?!\\d)((?:[ .]?[-–]?[ .]?(?:s\\d{1,2}[ .]?)?e\\d{1,4}(?!\\d)|[-–]\\d{1,3}(?![a-z0-9]))*)`
);
const completeRe = rx('complete|completa|completo|integrale');
const yearInNameRe = new RegExp(`${PRE}((?:19|20)\\d\\d)(?:$|[^a-z0-9])`, 'd');
const resolutionRe = new RegExp(`${PRE}(2160|1080|720|576|480)[pi](?:$|[^a-z0-9])`, 'd');
const fourKRe = rx('4k|uhd');
const groupRe = /-([a-z0-9]+)$/;

const sourceRules: Rule[] = [
  { re: rx('remux'), value: 'remux' },
  { re: rx('web-?dl'), value: 'webdl' },
  { re: rx('web-?rip'), value: 'webrip' },
  { re: rx('blu-?ray|bdrip|brrip|bd'), value: 'bluray' },
  { re: rx('hdtv'), value: 'hdtv' },
];
const serviceRules: Rule[] = [
  { re: rx('dsnp|disney\\+?'), value: 'dsnp' },
  { re: rx('nf|netflix'), value: 'nf' },
  { re: rx('amzn|amazon'), value: 'amzn' },
  { re: rx('atvp'), value: 'atvp' },
  { re: rx('hmax|max'), value: 'max' },
  { re: rx('pcok'), value: 'pcok' },
  { re: rx('hulu'), value: 'hulu' },
  { re: rx('now'), value: 'now' },
  { re: rx('rai(?:play)?'), value: 'rai' },
  { re: rx('mediaset|mhd'), value: 'mediaset' },
];
const videoRules: Rule[] = [
  { re: rx('[hx][ .]?265|hevc'), value: 'h265' },
  { re: rx('[hx][ .]?264|avc'), value: 'h264' },
  { re: rx('av1'), value: 'av1' },
  { re: rx('vc-?1'), value: 'vc1' },
  { re: rx('mpeg-?2'), value: 'mpeg2' },
];
const hdrRules: Rule[] = [
  { re: rx('dv|dovi|dolby[ .]?vision'), value: 'dv' },
  { re: new RegExp(`${PRE}(hdr(?:10)?\\+?)(?:$|[^a-z0-9])`, 'd'), value: 'hdr' },
  { re: rx('hlg'), value: 'hlg' },
];
// DD+ before DD, so that "DD+" is not also read as "DD"
const audioRules: Rule[] = [
  { re: new RegExp(`${PRE}(ddp|dd\\+|e-?ac-?3)`, 'd'), value: 'ddp' },
  { re: rx('truehd'), value: 'truehd' },
  { re: rx('dts(?:-?hd(?:[ .-]?ma)?|-?x)?'), value: 'dts' },
  { re: rx('dd|ac-?3'), value: 'dd' },
  { re: rx('aac'), value: 'aac' },
  { re: rx('flac'), value: 'flac' },
  { re: rx('opus'), value: 'opus' },
  { re: rx('l?pcm'), value: 'pcm' },
  { re: rx('mp3'), value: 'mp3' },
];
const langRules: Rule[] = [
  { re: rx('ita'), value: 'ita' },
  { re: rx('eng'), value: 'eng' },
  { re: rx('fre|fra|french'), value: 'fre' },
  { re: rx('ger|deu|german'), value: 'ger' },
  { re: rx('spa|esp|spanish'), value: 'spa' },
  { re: rx('jpn|jap'), value: 'jpn' },
  { re: rx('multi'), value: 'multi' },
];

/** Words that end a name after a "-" without being a release group. */
const notGroup = new Set(['dl', 'rip', 'hd', 'ma', 'x', 'ray', '1', '3']);

/** Start and end of group 1 of a match (and of group 2, -1 when it did not match). */
type Loc = [number, number, number, number];

/** The match indices of the "d" flag (ES2022; the project's lib is ES2020). */
type WithIndices = RegExpExecArray & { indices?: ([number, number] | undefined)[] };

const locOf = (m: RegExpExecArray, offset = 0): Loc => {
  const g1 = (m as WithIndices).indices![1]!;
  const g2 = (m as WithIndices).indices![2];
  return [g1[0] + offset, g1[1] + offset, g2 ? g2[0] + offset : -1, g2 ? g2[1] + offset : -1];
};

/** Every match, letting a match start on the separator that ended the previous one ("2012.2009" has two years). */
const findAll = (re: RegExp, s: string): Loc[] => {
  const out: Loc[] = [];
  for (let off = 0; off < s.length; ) {
    const m = re.exec(s.slice(off));
    if (!m) break;
    const loc = locOf(m, off);
    out.push(loc);
    off = loc[1];
  }
  return out;
};

/** The lowercase words of a release name. */
export const tokens = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{Nd}]+/u).filter(Boolean);

interface Pack {
  seasons: number[]; // in order, without repeats
  complete: boolean; // "Complete" without season numbers: the whole series
  episode: boolean; // one or a few episodes, not whole seasons
}

export interface ParsedRelease {
  title: string; // words before the first year, season or format
  year: string;
  season: string; // "s19", "s1e2", "s1-s5"
  pack: Pack;
  resolution: string;
  source: string; // remux, bluray, webdl, webrip, hdtv
  service: string; // dsnp, nf, amzn…
  video: string; // h264, h265, av1…
  hdr: Set<string>; // dv, hdr, hlg
  audio: Set<string>; // ddp, dd, truehd, dts…
  langs: Set<string>;
  group: string; // after the last "-"
}

const isPack = (p: Pack) => !p.episode && (p.seasons.length > 0 || p.complete);

/** "s1", "s1-s5" for a range, "s1+s3" otherwise; "" for no seasons. */
const packString = (p: Pack): string => {
  if (p.seasons.length === 0) return '';
  const first = p.seasons[0];
  const last = p.seasons[p.seasons.length - 1];
  if (last - first === p.seasons.length - 1) return first === last ? `s${first}` : `s${first}-s${last}`;
  return p.seasons.map((n) => `s${n}`).join('+');
};

/** Keeps a typo ("S01-S99") from becoming a huge pack. */
const MAX_PACK_SEASONS = 60;

/**
 * The seasons of a lowercase name: "S03", "S01-S05", "S01.S02.S03", "Season 1-3", "Stagioni 1 e 2",
 * or "Complete" alone for the whole series. Any "SxxEyy" makes it an episode (or a few), not a pack.
 */
const parsePack = (s: string, mark: (loc: Loc) => void): Pack => {
  const p: Pack = { seasons: [], complete: false, episode: false };
  const e = episodeRe.exec(s);
  if (e) {
    p.episode = true;
    mark([e.index, 0, -1, -1]); // also "S01E01E02", which the season of the name does not read
    return p;
  }
  const seen = new Set<number>();
  for (const re of [seasonRangeRe, seasonWordRe]) {
    for (const m of findAll(re, s)) {
      const from = Number(s.slice(m[0], m[1]));
      let to = m[2] >= 0 ? Number(s.slice(m[2], m[3])) : from;
      if (to < from || to - from > MAX_PACK_SEASONS) to = from;
      for (let n = from; n <= to; n++) {
        if (!seen.has(n)) {
          seen.add(n);
          p.seasons.push(n);
        }
      }
      mark(m);
    }
  }
  p.seasons.sort((a, b) => a - b);
  const c = completeRe.exec(s);
  if (c) {
    mark(locOf(c));
    p.complete = p.seasons.length === 0;
  }
  return p;
};

/** The episodes of a season a release holds. */
export interface EpisodePart {
  season: number;
  episodes: number[]; // in order, without repeats
}

/** Keeps a typo ("S01E01-E999") from becoming a whole season. */
const MAX_EPISODES = 50;

const episodesOf = (s: string): EpisodePart | null => {
  const m = episodesRe.exec(s);
  if (!m) return null;
  const season = Number(m[1]);
  let last = Number(m[2]);
  const found = new Set([last]);
  for (const [, dash, other, n] of m[3].matchAll(/([-–])?[ .]?(?:s(\d{1,2})[ .]?)?e?(\d{1,4})/g)) {
    if (other !== undefined && Number(other) !== season) break;
    const to = Number(n);
    if (dash && to > last && to - last <= MAX_EPISODES) for (let i = last + 1; i < to; i++) found.add(i);
    found.add(to);
    last = to;
  }
  return { season, episodes: [...found].sort((a, b) => a - b) };
};

/** The episodes a release name holds (issue #252): "S01E02", "S01E01E02", "S01E01-E03"; null for packs and films. */
export const parseEpisodes = (name: string): EpisodePart | null => episodesOf(name.toLowerCase());

export const parseRelease = (name: string): ParsedRelease => {
  let s = name.trim().toLowerCase();
  if (s.endsWith('.torrent')) s = s.slice(0, -'.torrent'.length);
  const r: ParsedRelease = {
    title: '', year: '', season: '', pack: { seasons: [], complete: false, episode: false },
    resolution: '', source: '', service: '', video: '',
    hdr: new Set(), audio: new Set(), langs: new Set(), group: '',
  };
  let first = s.length; // where the title ends
  const mark = (loc: Loc) => {
    if (loc[0] < first) first = loc[0];
  };

  const sm = seasonRe.exec(s);
  if (sm) {
    const loc = locOf(sm);
    r.season = `s${Number(s.slice(loc[0], loc[1]))}`;
    if (loc[2] >= 0) r.season += `e${Number(s.slice(loc[2], loc[3]))}`;
    mark([loc[0] - 1, 0, -1, -1]); // the "s" before the number
  }
  r.pack = parsePack(s, mark);
  const eps = r.pack.episode ? episodesOf(s) : null;
  if (eps) r.season = `s${eps.season}${eps.episodes.map((n) => `e${n}`).join('')}`;
  if (!r.pack.episode && r.pack.seasons.length > 1) r.season = packString(r.pack);
  // A year at the very start is part of the title ("2012", "1917")
  for (const m of findAll(yearInNameRe, s)) {
    if (m[0] > 0) {
      r.year = s.slice(m[0], m[1]);
      mark(m);
      break;
    }
  }
  const res = resolutionRe.exec(s);
  if (res) {
    const loc = locOf(res);
    r.resolution = `${s.slice(loc[0], loc[1])}p`;
    mark(loc);
  } else {
    const k = fourKRe.exec(s);
    if (k) {
      r.resolution = '2160p';
      mark(locOf(k));
    }
  }
  const one = (rules: Rule[]): string => {
    for (const ru of rules) {
      const m = ru.re.exec(s);
      if (m) {
        mark(locOf(m));
        return ru.value;
      }
    }
    return '';
  };
  r.source = one(sourceRules);
  r.video = one(videoRules);
  const many = (rules: Rule[], into: Set<string>, text: string) => {
    for (const ru of rules) {
      if (ru.re.test(text)) {
        into.add(ru.value);
        text = text.replace(new RegExp(ru.re.source, 'g'), ' ');
      }
    }
  };
  many(hdrRules, r.hdr, s);
  many(audioRules, r.audio, s);
  many(langRules, r.langs, s);
  // Short codes like "NF", "NOW" or "MAX" only count after the title
  for (const ru of serviceRules) {
    if (findAll(ru.re, s).some((m) => m[0] >= first)) {
      r.service = ru.value;
      break;
    }
  }
  const g = groupRe.exec(s);
  if (g && !notGroup.has(g[1])) r.group = g[1];
  if (first < s.length) r.title = tokens(s.slice(0, first)).join(' ');
  return r;
};

const subsetOf = (a: Set<string>, b: Set<string>) => [...a].every((v) => b.has(v));
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && subsetOf(a, b);

/**
 * Whether a file name and a tracker title describe the same release: same title, season, year,
 * resolution, source, HDR and video codec, the file's audio and languages all in the title, and
 * the same group. What only one of the two names says is not compared, except for season and HDR.
 */
export const sameRelease = (file: string, tracker: string): boolean => {
  const a = parseRelease(file);
  const b = parseRelease(tracker);
  if (!a.title || a.title !== b.title || a.season !== b.season || !sameSet(a.hdr, b.hdr)) return false;
  // A file name with nothing but the title says too little
  if (!a.resolution && !a.source && !a.video) return false;
  const both = (x: string, y: string) => !x || !y || x === y;
  return (
    both(a.year, b.year) && both(a.resolution, b.resolution) && both(a.source, b.source) && both(a.service, b.service) &&
    both(a.video, b.video) && both(a.group, b.group) && subsetOf(a.audio, b.audio) && subsetOf(a.langs, b.langs)
  );
};

/** The seasons a release name holds, for the season check. */
export interface SeasonPack {
  seasons: number[];
  /** "Complete" without season numbers: the whole series as it was when uploaded */
  complete: boolean;
}

/** The seasons of a season pack, of several seasons or of the whole series; null for episodes and films. */
export const parseSeasonPack = (name: string): SeasonPack | null => {
  const r = parseRelease(name);
  return isPack(r.pack) ? { seasons: r.pack.seasons, complete: r.pack.complete } : null;
};

/** Whether a release name speaks of seasons or episodes: it is not a film ("Complete" alone is not enough). */
export const episodic = (name: string): boolean => {
  const r = parseRelease(name);
  return r.season !== '' || r.pack.seasons.length > 0 || r.pack.episode;
};

/** The title a release name starts with, in lower case. */
export const releaseTitle = (name: string): string => parseRelease(name).title;

/**
 * The title a release name starts with, to show: its words as the name writes them ("Lantern Bay"),
 * each one with a capital letter when the name is all in lower case ("lantern_bay_2019…").
 */
export const releaseShownTitle = (name: string): string => {
  const n = parseRelease(name).title.split(' ').filter(Boolean).length;
  const words = name.trim().split(/[^\p{L}\p{Nd}]+/u).filter(Boolean).slice(0, n);
  if (words.length === 0) return name.trim();
  if (words.some((w) => w !== w.toLowerCase())) return words.join(' ');
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
};

/** The year a release name gives after the title, "" if none. */
export const releaseYear = (name: string): string => parseRelease(name).year;

/** Whether a tracker category is one of films ("Movie", "Movies", "Film"). */
export const movieCategory = (category: string): boolean => /movie|film/i.test(category);

/**
 * Whether an upload is a film: in a category of films or, without a category, a name with no
 * seasons nor episodes and no TVDB id (TMDB numbers films and series separately).
 */
export const isMovie = (category: string, name: string, tvdbId: number): boolean =>
  movieCategory(category) || (category.trim() === '' && tvdbId === 0 && !episodic(name));

/** Orders resolutions ("2160p" > "1080p" > "720p"); an unknown one is 0. */
export const resolutionRank = memo((r: string): number => {
  const n = r.trim().toLowerCase().replace(/[pi]+$/, '');
  return /^\d+$/.test(n) ? Number(n) : 0;
}, 1_000);

/** Compares types ignoring case and separators ("WEB-DL" = "WebDL"). */
const typeKey = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{Nd}]/gu, '');

/** The types of release, best first: Full Disc, Remux, Encode, WEB-DL, WEBRip, HDTV. */
const TYPE_RANKS: Record<string, number> = { fulldisc: 6, remux: 5, encode: 4, webdl: 3, web: 3, webrip: 2, hdtv: 1 };

/** Orders the types of release; an unknown one is 0. */
export const typeRank = memo((t: string): number => TYPE_RANKS[typeKey(t)] ?? 0, 1_000);

/** The group that made a release, after the last "-" of its name, as the name writes it; "" if none. */
export const releaseGroup = memo((name: string): string => {
  const g = parseRelease(name).group;
  let s = name.trim();
  if (s.toLowerCase().endsWith('.torrent')) s = s.slice(0, -'.torrent'.length);
  const tail = s.slice(s.length - g.length);
  return g && s.length >= g.length && tail.toLowerCase() === g ? tail : g;
}, 50_000);

/**
 * What makes two releases of the same content interchangeable: same type, resolution, HDR formats
 * and audio languages. "2160p WEB-DL DV HDR ITA ENG" is not "2160p WEB-DL DV HDR ITA".
 */
export interface Quality {
  key: string; // compares qualities
  label: string; // "2160p WEB-DL DV HDR ITA ENG"
  type: string;
  resolution: string;
  hdr: string[]; // "DV", "HDR", "HLG"
  langs: string[]; // "ITA", "ENG"…
}

/** The resolution and type alone ("2160p WEB-DL"), to filter by. */
export const qualityGroup = (q: Quality) => `${q.resolution} ${q.type}`.trim();

const HDR_ORDER = ['dv', 'hdr', 'hlg'];
const LANG_ORDER = ['ita', 'eng'];

/** Types as the parser reads them from a name, for torrents whose type the tracker does not give. */
const SOURCE_TYPES: Record<string, string> = { remux: 'Remux', webdl: 'WEB-DL', webrip: 'WEBRip', bluray: 'Encode', hdtv: 'HDTV' };

/** A set in upper case, the known values first in their order, then the others alphabetically. */
const ordered = (s: Set<string>, order: string[]): string[] => [
  ...order.filter((v) => s.has(v)).map((v) => v.toUpperCase()),
  ...[...s].filter((v) => !order.includes(v)).map((v) => v.toUpperCase()).sort(),
];

/** Language names as MediaInfo writes them, with the codes of the parser. */
const MEDIA_LANGS: Record<string, string> = {
  italian: 'ita', italiano: 'ita', english: 'eng', french: 'fre', german: 'ger', spanish: 'spa',
  castilian: 'spa', japanese: 'jpn', portuguese: 'por', russian: 'rus', korean: 'kor', chinese: 'chi',
  mandarin: 'chi', cantonese: 'chi', dutch: 'dut', polish: 'pol', swedish: 'swe', danish: 'dan',
  norwegian: 'nor', finnish: 'fin', turkish: 'tur', arabic: 'ara', hindi: 'hin', czech: 'cze',
  hungarian: 'hun', greek: 'gre', hebrew: 'heb', thai: 'tha', ukrainian: 'ukr',
  it: 'ita', en: 'eng', fr: 'fre', de: 'ger', es: 'spa', ja: 'jpn',
};

const MEDIA_SECTION_RE = /^(general|video|audio|text|menu|chapters?|image|other)(\s*#\d+)?$/;

/** The languages of the audio tracks of a MediaInfo report ("Audio #1" … "Language : Italian"). */
const mediaInfoLangs = (info: string): Set<string> => {
  const out = new Set<string>();
  let inAudio = false;
  for (const raw of info.split('\n')) {
    const line = raw.trim();
    const low = line.toLowerCase();
    if (MEDIA_SECTION_RE.test(low)) {
      inAudio = low.startsWith('audio');
      continue;
    }
    if (!inAudio) continue;
    const colon = line.indexOf(':');
    if (colon < 0 || line.slice(0, colon).trim().toLowerCase() !== 'language') continue;
    let val = line.slice(colon + 1).trim().toLowerCase();
    // "English (US)", "Italian / Italiano"
    const cut = val.search(/[(/,]/);
    if (cut > 0) val = val.slice(0, cut).trim();
    if (MEDIA_LANGS[val]) out.add(MEDIA_LANGS[val]);
    else if (val.length >= 3) out.add(val.slice(0, 3));
  }
  return out;
};

/**
 * The quality of a tracker torrent: type and resolution as the tracker gives them (from the name
 * if it does not), HDR and languages from the name. A name that does not say the languages (or
 * only "MULTI") takes the audio languages of its media info, if there is one.
 */
export const qualityOf = (name: string, type: string, resolution: string, mediaInfo = ''): Quality => {
  const r = parseRelease(name);
  let typ = type.trim();
  if (!typ) typ = SOURCE_TYPES[r.source] ?? '';
  let res = resolution.trim();
  if (!res || res.toLowerCase() === 'other') res = r.resolution;
  let langs = r.langs;
  if (langs.size === 0 || (langs.size === 1 && langs.has('multi'))) {
    const ml = mediaInfoLangs(mediaInfo);
    if (ml.size > 0) langs = ml;
  }
  const hdr = ordered(r.hdr, HDR_ORDER);
  const langList = ordered(langs, LANG_ORDER);
  const resolutionLow = res.toLowerCase();
  const label = [resolutionLow, typ, ...hdr, ...langList].join(' ').split(/\s+/).filter(Boolean).join(' ');
  const key = [resolutionLow, typeKey(typ), hdr.join(','), langList.join(',')].join('|');
  return { key, label, type: typ, resolution: resolutionLow, hdr, langs: langList };
};
