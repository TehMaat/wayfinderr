import type { DiscTitle, Rip, RipStatus, UnpackDisk } from './store';
import { basename } from './utils';
import { lang, t } from '@/lib/i18n';

export type RipFilter = 'ALL' | 'ATTENTION' | 'ACTIVE' | 'DONE' | 'FAILED' | 'SKIPPED';

export const RIP_FILTERS: { value: RipFilter; label: string; statuses: RipStatus[] | null }[] = [
  { value: 'ALL', label: t('All'), statuses: null },
  { value: 'ATTENTION', label: t('Needs attention'), statuses: ['NEEDS_ATTENTION'] },
  { value: 'ACTIVE', label: t('In progress'), statuses: ['WAITING', 'QUEUED', 'UNPACKING', 'SCANNING', 'RIPPING', 'JOINING'] },
  { value: 'DONE', label: t('Done'), statuses: ['DONE'] },
  { value: 'FAILED', label: t('Failed'), statuses: ['FAILED'] },
  { value: 'SKIPPED', label: t('Skipped'), statuses: ['SKIPPED'] },
];

export const matchesRipFilter = (rip: Rip, filter: RipFilter) =>
  RIP_FILTERS.find((f) => f.value === filter)?.statuses?.includes(rip.status) ?? true;

/** "Il padrino (1972)", or the download name until the film is identified */
export const ripName = (rip: Pick<Rip, 'title' | 'year' | 'downloadName'>) =>
  rip.title ? `${rip.title}${rip.year ? ` (${rip.year})` : ''}` : rip.downloadName;

export const tmdbUrl = (tmdbId: number, kind: 'movie' | 'tv' = 'movie') => `https://www.themoviedb.org/${kind}/${tmdbId}`;

export const UNPACK_DISKS: Record<UnpackDisk, string> = {
  downloads: t('the downloads disk'),
  watch: t('the watch folder disk'),
};

/** A RAR archive holding an .mkv: unpacked and uploaded, never ripped */
export const isArchivedMkv = (rip: Pick<Rip, 'sourceType' | 'contentType'>) =>
  rip.sourceType === 'RAR' && rip.contentType === 'MKV';

/** The disc's path from the download on ("Movie.2001.BluRay/BDMV"), which tells several discs apart */
export const sourceLabel = (rip: Pick<Rip, 'sourcePath' | 'downloadName'>) => {
  const at = rip.sourcePath.lastIndexOf(rip.downloadName);
  return at >= 0 ? rip.sourcePath.slice(at) : basename(rip.sourcePath);
};

// Joining the discs of one film: not being ripped nor ripped (same as the backend)
export const JOINABLE: RipStatus[] = ['QUEUED', 'NEEDS_ATTENTION', 'FAILED', 'SKIPPED'];

/** The disc number in its path ("Film/Disc 2/BDMV" -> 2, "Film.CD1.iso" -> 1), or null */
export const discNumber = (sourcePath: string): number | null => {
  const matches = [...sourcePath.matchAll(/(?:^|[^a-z])(?:disc|disk|cd|d|part|pt)[\s._-]*(\d{1,2})(?!\d)/gi)];
  return matches.length > 0 ? Number(matches[matches.length - 1][1]) : null;
};

const byDisc = (a: Rip, b: Rip) =>
  (discNumber(a.sourcePath) ?? Infinity) - (discNumber(b.sourcePath) ?? Infinity) ||
  a.sourcePath.localeCompare(b.sourcePath, undefined, { numeric: true, sensitivity: 'base' });

/** The discs of the rip's download that can be joined with it, in disc order */
export const joinCandidates = (rip: Rip, rips: Rip[]) =>
  rips
    .filter((r) => r.downloadName === rip.downloadName && JOINABLE.includes(r.status) && !isArchivedMkv(r))
    .sort(byDisc);

export const canJoin = (rip: Rip, rips: Rip[]) =>
  JOINABLE.includes(rip.status) && !isArchivedMkv(rip) && joinCandidates(rip, rips).length > 1;

// Exclusion rules: same matching as the backend (services/ripper/exclusions.ts)
export const EXCLUDED_PREFIX = t('Excluded by the rule ');
// Not started yet: a new rule skips them
export const EXCLUDABLE: RipStatus[] = ['WAITING', 'QUEUED', 'NEEDS_ATTENTION'];

const escapeRegExp = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const exclusionRegExp = (pattern: string) =>
  new RegExp(pattern.replace(/\\/g, '/').split('*').map(escapeRegExp).join('.*'), 'i');

/** The first rule matching the disc path (relative to the downloads folder), or null */
export const matchExclusion = (patterns: string[], sourcePath: string): string | null =>
  patterns.find((pattern) => exclusionRegExp(pattern).test(sourcePath)) ?? null;

// Ignored folders: never searched (same as the backend)
// Nothing made of them yet: a new ignored folder removes them from the list
export const REMOVABLE: RipStatus[] = [...EXCLUDABLE, 'FAILED', 'SKIPPED'];

const isInside = (folder: string, relativePath: string) => {
  const a = folder.toLowerCase();
  const b = relativePath.toLowerCase();
  return b === a || b.startsWith(`${a}/`);
};

/** The ignored folder holding the disc path, or null */
export const ignoredFolder = (folders: string[], sourcePath: string): string | null =>
  folders.find((folder) => isInside(folder, sourcePath)) ?? null;

// ISO 639-1 -> the ISO 639-2 codes MakeMKV may report (same table as the backend)
const LANGUAGES: Record<string, string[]> = {
  ar: ['ara'], bg: ['bul'], bn: ['ben'], bs: ['bos'], ca: ['cat'], cn: ['chi', 'zho', 'yue'],
  cs: ['cze', 'ces'], cy: ['wel', 'cym'], da: ['dan'], de: ['ger', 'deu'], el: ['gre', 'ell'],
  en: ['eng'], es: ['spa'], et: ['est'], eu: ['baq', 'eus'], fa: ['per', 'fas'], fi: ['fin'],
  fr: ['fre', 'fra'], ga: ['gle'], gl: ['glg'], he: ['heb'], hi: ['hin'], hr: ['hrv'],
  hu: ['hun'], hy: ['arm', 'hye'], id: ['ind'], is: ['ice', 'isl'], it: ['ita'], ja: ['jpn'],
  ka: ['geo', 'kat'], kn: ['kan'], ko: ['kor'], la: ['lat'], lt: ['lit'], lv: ['lav'],
  mk: ['mac', 'mkd'], ml: ['mal'], mr: ['mar'], ms: ['may', 'msa'], nb: ['nob', 'nor'],
  nl: ['dut', 'nld'], nn: ['nno', 'nor'], no: ['nor'], pa: ['pan'], pl: ['pol'], pt: ['por'],
  ro: ['rum', 'ron'], ru: ['rus'], sk: ['slo', 'slk'], sl: ['slv'], sq: ['alb', 'sqi'],
  sr: ['srp'], sv: ['swe'], ta: ['tam'], te: ['tel'], th: ['tha'], tl: ['tgl', 'fil'],
  tr: ['tur'], uk: ['ukr'], ur: ['urd'], vi: ['vie'], zh: ['chi', 'zho'],
};

/** ISO 639-2 codes of an ISO 639-1 language (empty when unknown) */
export const languageCodes = (iso6391: string | null | undefined): string[] =>
  iso6391 ? (LANGUAGES[iso6391.toLowerCase()] ?? []) : [];

/**
 * The other audio languages of a title when it has none in the film's original
 * language (not the kept one): one may be kept in its place, as the backend
 * asks (otherAudioLanguages in titlePicker.ts). Empty when there is nothing to choose.
 */
export const otherAudioLanguages = (
  title: DiscTitle,
  kept: string[],
  original: string[]
): { lang: string; name: string }[] => {
  const audio = title.streams.filter((s) => s.type === 'audio');
  if (original.length === 0 || original.some((code) => kept.includes(code))) return [];
  if (audio.some((s) => s.lang !== undefined && original.includes(s.lang))) return [];
  const langs = new Map<string, string>();
  for (const s of audio) {
    if (s.commentary || !s.lang || s.lang === 'und' || kept.includes(s.lang) || langs.has(s.lang)) continue;
    langs.set(s.lang, s.langName ?? s.lang);
  }
  return [...langs].map(([lang, name]) => ({ lang, name }));
};

/** "it" -> "Italian" */
export const languageName = (iso6391: string | null | undefined): string => {
  if (!iso6391) return t('Unknown');
  try {
    return new Intl.DisplayNames([lang()], { type: 'language' }).of(iso6391) ?? iso6391.toUpperCase();
  } catch {
    return iso6391.toUpperCase();
  }
};
