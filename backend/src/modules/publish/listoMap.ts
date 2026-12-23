/**
 * What of the plan goes to ListO (issue #234), with the values of its API: the status of a film or
 * of an episode, and the details of its release read from its names and from its file. What is not
 * known, or has no value there, is left out: it never empties what the user wrote on ListO.
 */
import type { ReleaseAnalysis } from '../../services/release/name.js';
import { PLAN_DONE, PLAN_DROPPED, PLAN_TODO } from './plan.js';
import { parseRelease } from './release.js';
import type { EpisodeState, EpisodeView, PackView } from './seriesService.js';

export type ListoStatus = 'todo' | 'wip' | 'ready' | 'done';
export type ListoMedia = 'movie' | 'tv' | 'season' | 'episode';

export interface ListoDetails {
  resolution?: string;
  dynamic_range?: string;
  source?: 'webdl' | 'remux';
  video_codec?: string;
}
export type ListoValues = ListoDetails & { status?: ListoStatus };

/** An entry as it should be on ListO. */
export interface ListoItem {
  mediaType: ListoMedia;
  tmdbId: number;
  season: number | null;
  episode: number | null;
  /** For the log. */
  title: string;
  values: ListoValues & { status: ListoStatus };
}

/** Where a film or an episode comes from, for the details of its release. */
export interface ReleaseFacts {
  /** Its names, the most trustworthy first: on the tracker, of its file, of its .torrent. */
  names: string[];
  /** The type of its upload on the tracker ("Remux", "WEB-DL"), when it is there. */
  type?: string;
  resolution?: string;
  analysis?: ReleaseAnalysis | null;
  /** Its source as Wayfinderr made it: a WEB-DL that arrived ready, or the rip of a disc. */
  made?: 'webdl' | 'remux' | null;
}

const RESOLUTIONS = ['480p', '576p', '720p', '1080p', '2160p'];
const PRE = '(?:^|[^a-z0-9])';
const POST = '(?:$|[^a-z0-9])';
const word = (body: string) => new RegExp(`${PRE}(?:${body})${POST}`, 'i');

/** As the names of the releases write them: x265 is an encode, H.265 a WEB-DL, HEVC a disc. */
const CODECS: [RegExp, string][] = [
  [word('x[ .]?265'), 'x265'],
  [word('x[ .]?264'), 'x264'],
  [word('h[ .]?265'), 'h265'],
  [word('h[ .]?264'), 'h264'],
  [word('hevc'), 'hevc'],
  [word('avc'), 'avc'],
  [word('av1'), 'av1'],
  [word('vp9'), 'vp9'],
  [word('vc-?1'), 'vc1'],
  [word('mpeg-?2'), 'mpeg2'],
];
/** The codecs of ffprobe: a disc and a WEB-DL call the same one differently. */
const FILE_CODECS: Record<string, { webdl: string; remux: string }> = {
  H264: { webdl: 'h264', remux: 'avc' },
  HEVC: { webdl: 'h265', remux: 'hevc' },
  AV1: { webdl: 'av1', remux: 'av1' },
  VP9: { webdl: 'vp9', remux: 'vp9' },
  VC1: { webdl: 'vc1', remux: 'vc1' },
  MPEG2VIDEO: { webdl: 'mpeg2', remux: 'mpeg2' },
};

const hdr10plusRe = /(?:^|[^a-z0-9])hdr10(?:\+|p(?:lus)?(?=$|[^a-z0-9]))/i;
const sdrRe = word('sdr');

const rangeOf = (dv: boolean, hdr: string): string => (dv ? (hdr.startsWith('hdr10') ? `dv_${hdr}` : 'dv') : hdr);

/** The dynamic range a name says, "" when it says nothing: a silent name may be SDR or not. A plain "HDR" is HDR10. */
export const rangeOfName = (name: string): string => {
  const { hdr } = parseRelease(name);
  const base = hdr10plusRe.test(name) ? 'hdr10plus' : hdr.has('hdr') ? 'hdr10' : hdr.has('hlg') ? 'hlg' : '';
  return rangeOf(hdr.has('dv'), base) || (sdrRe.test(name) ? 'sdr' : '');
};

const rangeOfFile = ({ video }: ReleaseAnalysis): string => {
  if (!video.codec) return '';
  const base = video.hdr === 'HDR10+' ? 'hdr10plus' : (video.hdr ?? '').toLowerCase();
  return rangeOf(video.dv, base) || 'sdr';
};

export const codecOfName = (name: string): string => CODECS.find(([re]) => re.test(name))?.[1] ?? '';

/** webdl or remux; null for a type ListO does not have (an encode, a WEBRip), undefined when not said. */
const sourceOf = (type: string): 'webdl' | 'remux' | null | undefined => {
  const t = type.toLowerCase().replace(/[^a-z]/g, '');
  if (!t) return undefined;
  return t === 'remux' || t === 'webdl' ? t : null;
};

const first = (values: Iterable<string>): string => {
  for (const v of values) if (v) return v;
  return '';
};

/** The details of a release that are known. */
export const detailsOf = ({ names, type = '', resolution = '', analysis = null, made = null }: ReleaseFacts): ListoDetails => {
  const parsed = names.map(parseRelease);
  const res = first([resolution, analysis?.video.resolution ?? '', ...parsed.map((p) => p.resolution)].map((r) => r.trim().toLowerCase()).filter((r) => RESOLUTIONS.includes(r)));
  // "bluray" alone is a disc as much as an encode: it says nothing
  const said = parsed.map((p) => (p.source === 'bluray' ? '' : p.source));
  const told = sourceOf(type);
  const source = told === undefined ? (made ?? sourceOf(first(said)) ?? null) : told;
  const range = first([analysis ? rangeOfFile(analysis) : '', ...names.map(rangeOfName)]);
  const file = source && analysis?.video.codec ? (FILE_CODECS[analysis.video.codec]?.[source] ?? '') : '';
  const codec = first([...names.slice(0, 1).map(codecOfName), file, ...names.slice(1).map(codecOfName)]);
  return {
    ...(res ? { resolution: res } : {}),
    ...(range ? { dynamic_range: range } : {}),
    ...(source ? { source } : {}),
    ...(codec ? { video_codec: codec } : {}),
  };
};

/**
 * The status of a film: ready once its file is on the server, done once on the tracker. Null for
 * a dropped one: its entry stays as it is.
 */
export const filmStatus = (status: string, uploadStatus: string | null): ListoStatus | null => {
  if (status === PLAN_DROPPED) return null;
  if (status === PLAN_DONE) return 'done';
  if (uploadStatus === 'COMPLETED') return 'ready';
  return status === PLAN_TODO && !uploadStatus ? 'todo' : 'wip';
};

const EPISODE_STATUS: Partial<Record<EpisodeState, ListoStatus>> = {
  waiting: 'wip',
  half: 'wip',
  joining: 'wip',
  unjoined: 'wip',
  paused: 'wip',
  working: 'wip',
  skipped: 'wip',
  failed: 'wip',
  uploaded: 'ready',
  released: 'done',
};

/** A series as the plan shows it, as much of it as is needed here. */
export interface PlannedSeries {
  tmdbId: number;
  title: string;
  seasons: {
    season: number;
    method: string;
    pack: Pick<PackView, 'state' | 'upload'> | null;
    episodes: Pick<EpisodeView, 'episode' | 'state' | 'upload'>[];
  }[];
}

/**
 * The entries of a series: itself, to do until something of it arrives, then an entry for each
 * episode with a file, or one for the season when it goes as a pack. The series is never done by
 * itself: Wayfinderr does not know when the user is.
 */
export const seriesItems = (s: PlannedSeries, details: (uploadId: string) => ListoDetails): ListoItem[] => {
  const items: ListoItem[] = [];
  const add = (mediaType: ListoMedia, season: number, episode: number | null, x: { state: EpisodeState; upload: { id: string } | null }) => {
    const status = EPISODE_STATUS[x.state];
    if (status) items.push({ mediaType, tmdbId: s.tmdbId, season, episode, title: s.title, values: { status, ...(x.upload ? details(x.upload.id) : {}) } });
  };
  let started = false;
  for (const { season, method, pack, episodes } of s.seasons) {
    started ||= episodes.some((e) => EPISODE_STATUS[e.state]);
    if (pack && method === 'pack') add('season', season, null, pack);
    else if (method !== 'pack') for (const e of episodes) add('episode', season, e.episode, e);
  }
  return [{ mediaType: 'tv', tmdbId: s.tmdbId, season: null, episode: null, title: s.title, values: { status: started ? 'wip' : 'todo' } }, ...items];
};
