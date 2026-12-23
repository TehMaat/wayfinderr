/**
 * What is missing from the collections the user uploaded to the tracker, in the same quality: the
 * seasons of a series, the films of a saga and those of the lists the user follows, and whether
 * others uploaded them (issue #205). Ported from bookrr's internal/gaps (grid.go, view.go): the
 * groups keep the same JSON shape, so the results imported from bookrr are read as they are.
 */
import { DEFAULT_MOVIE_LADDER, DEFAULT_SERIES_LADDER, LADDER_TYPES, type Ladder, parseLadder, stepOf, typeTier } from './ladder.js';
import { type EpisodePart, Quality, releaseGroup, resolutionRank, typeRank } from './release.js';

// Kinds of collection
export const KIND_SERIES = 'series';
export const KIND_SAGA = 'saga';
export const KIND_LIST = 'list'; // a list of films on MDBList the user follows
export const KIND_SERIES_LIST = 'series_list'; // a list of series on MDBList the user follows (issue #229)
export const KINDS = [KIND_SERIES, KIND_SAGA, KIND_LIST, KIND_SERIES_LIST] as const;
export type Kind = (typeof KINDS)[number];

// States of a cell of the grid
export const STATE_MINE = 'mine'; // uploaded by the user in this quality
export const STATE_AVAILABLE = 'available'; // uploaded by others in this quality
export const STATE_OTHER_QUALITY = 'other_quality'; // on the tracker, only in other qualities
export const STATE_ABSENT = 'absent'; // not on the tracker at all
/**
 * Uploaded by others in this quality (or, in the view by part, at least in the minimum quality),
 * but only by release groups the user banned: still missing, with less priority. Set when read.
 */
export const STATE_BANNED = 'banned';
/** In the view by part: on the tracker, only below the minimum quality. */
export const PART_BELOW = 'below';
/**
 * On the tracker, only some of it: of the seasons of a series of a list of series (issue #229), or
 * of the episodes of a season (issue #252; also in a cell of the grid, in this quality).
 */
export const PART_PARTIAL = 'partial';

// Choices of the user on a cell or a part
export const MARK_ACCEPTED = 'accepted'; // a torrent of others is fine
export const MARK_IGNORED = 'ignored'; // not to be counted
export const MARK_COMPLETE = 'complete'; // the collection was marked complete

/** The shape of the stored groups: older ones lack the single episodes (3), and are checked again soon. */
export const FORMAT = 3;
/** The first shape with the versions of the parts: older ones have no view by part. */
const PARTS_FORMAT = 2;

// Statuses of a collection
export const STATUS_OK = 'ok';
export const STATUS_UNVERIFIABLE = 'unverifiable'; // its parts are unknown (no TMDB id, not on TMDB)

// Actions of the user's choices (GapMark)
export const ACTION_HIDE = 'hide'; // the collection, or one of its quality rows
export const ACTION_COMPLETE = 'complete'; // the collection, as it is now
export const ACTION_ACCEPT = 'accept'; // a torrent of others for a part
export const ACTION_IGNORE = 'ignore'; // a part
export const ACTION_THRESHOLD = 'threshold'; // a minimum quality of the collection's own, or of one part
export const ACTIONS = [ACTION_HIDE, ACTION_COMPLETE, ACTION_ACCEPT, ACTION_IGNORE, ACTION_THRESHOLD];

/** The lowest quality a part counts as present in; "" for any. */
export interface Threshold {
  type: string; // "Remux" or "WEB-DL"
  resolution: string; // "1080p"
  lang: string; // "ITA"
}

/** The user's options for one kind of check. */
export interface GapPrefs extends Threshold {
  /** What others uploaded counts as present. */
  othersCount: boolean;
}

export const NO_THRESHOLD: Threshold = { type: '', resolution: '', lang: '' };
export const NO_PREFS: GapPrefs = { ...NO_THRESHOLD, othersCount: false };

/**
 * A choice of the user on a result: a collection or one of its qualities hidden, marked complete
 * (value: the parts out then), a torrent of others accepted for a part, a part ignored, a minimum
 * quality of its own (value: JSON). quality is the key of the quality row, "" for the whole
 * collection or every row; unit is the part (UnitID), 0 for none. season is the one a torrent is
 * accepted for, in a series of a list of series (issue #266), 0 for the whole part.
 */
export interface GapMark {
  kind: string;
  group: string;
  action: string;
  quality: string;
  unit: number;
  season: number;
  torrent: number;
  value: string;
  createdAt: string;
}

/** A torrent on the tracker. */
export interface Ref {
  id: number;
  name: string;
  url: string;
  quality: string; // label
  mine: boolean;
  /** The episodes it holds, for a release of single episodes (issue #252); a pack has none. */
  part?: EpisodePart;
  /** The release group, from the name, set when read. */
  group?: string;
  /** Banned by the user (never for the user's own), set when read. */
  banned?: boolean;
}

/** A torrent that holds a part, with its quality. */
export interface Version extends Ref {
  q: Quality;
  /** For a series of a list of series: the seasons the torrent holds. */
  seasons?: number[];
  /** Reaches the minimum quality, set when read. */
  meets?: boolean;
}

/** A part of a collection: a season, a film of a saga (in order of release) or of a list (in its order). */
export interface Unit {
  number: number;
  name: string;
  airDate: string;
  episodes: number;
  /** The film on TMDB, for sagas and lists; the series, for lists of series. */
  tmdbId?: number;
  /** For a series of a list of series: its seasons out, which the torrents must hold together. */
  seasons?: number[];
  /**
   * The episodes out of its seasons, by season (issue #252): only of those the tracker has single
   * episodes of, which together may hold the season.
   */
  aired?: Record<number, number[]>;
  /** Every torrent that holds it, the user's and others', best first. */
  versions: Version[];
  /** Stays the same across checks (see unitId), set when read. */
  id: number;
}

/**
 * How the seasons of a series of a list of series stand (issue #266), each in one place: the user's,
 * those with a torrent accepted (and the row it was accepted for, "" for every row), those others
 * have, the rest. In the minimum quality, or in that of the row for a cell.
 */
export interface SeasonsBy {
  mine: number[];
  accepted: { season: number; torrent: number; quality: string }[];
  others: number[];
  missing: number[];
}

/** How a part stands in a quality. */
export interface Cell {
  unit: number; // Unit.number
  state: string;
  /** In this quality for mine, available and partial, in the others for other_quality. */
  torrents: Ref[];
  /** Labels of the qualities it exists in, for other_quality. */
  qualities: string[];
  /** The user's choice on it, set when read, and the torrent accepted. */
  mark: string;
  accepted: number;
  /** The row the choice was made for, "" if for every row. */
  markQuality: string;
  /** For a series of a list of series, set when read. */
  seasonsBy?: SeasonsBy;
}

/** The grid of one quality the user uploaded the collection in. */
export interface Row {
  quality: Quality;
  cells: Cell[];
  missing: number;
  available: number;
  otherQuality: number;
  absent: number;
  banned: number; // set when read
  /** Hidden by the user: it does not count. */
  hidden: boolean;
}

/** How a part stands in the view by part: its best version against the minimum quality. */
export interface Part {
  unit: number;
  state: string; // mine, available, banned, below, partial, absent
  /** For a series of a list of series: the seasons on the tracker, in any quality. */
  seasons?: number[];
  /** For a season with single episodes: its episodes out, in any quality, by who has them. */
  episodes?: { mine: number[]; others: number[]; missing: number[] };
  /** For a series of a list of series: its seasons by who has them in the minimum quality. */
  seasonsBy?: SeasonsBy;
  /** The user's best that reaches the minimum, else the best of others that does, else the best of all. */
  best: Version | null;
  mark: string;
  accepted: number;
  /** The part's own minimum quality, used instead of the group's; null for none. */
  threshold: Threshold | null;
}

export interface Totals {
  missing: number;
  available: number;
  below: number;
  absent: number;
  banned: number;
}

/** A collection of the user's uploads with, for every quality they uploaded it in, the grid of its parts. */
export interface Group {
  format: number;
  kind: string;
  key: string; // "tmdb:1399", "collection:119", "mdblist:user/slug"
  title: string;
  year: string;
  tmdbId: number; // of the series, or of the saga
  tvdbId: number;
  status: string;
  /** Why it is unverifiable, or what else should be known. */
  note: string;
  /** The collection on the tracker (search by TMDB id, or by saga). */
  searchUrl: string;
  /** The list on MDBList, for lists. */
  sourceUrl?: string;
  units: Unit[];
  rows: Row[];
  /** The user's uploads it was made of. */
  mine: Ref[];
  // Totals over the rows: cells that are not the user's, and how they stand
  missing: number;
  available: number;
  otherQuality: number;
  absent: number;
  banned: number;
  checkedAt: string;
  // Set when read, from the user's choices (see apply)
  hidden: boolean;
  completed: boolean;
  threshold: Threshold;
  customThreshold: boolean;
  /** The view by part, null when the group comes from an older check (stale). */
  parts: Part[] | null;
  partTotals: Totals;
  stale: boolean;
}

const zeroTotals = (): Totals => ({ missing: 0, available: 0, below: 0, absent: 0, banned: 0 });

/** A new group with nothing in it. */
export const newGroup = (g: Pick<Group, 'kind' | 'key' | 'title'> & Partial<Group>): Group => ({
  format: 0,
  year: '',
  tmdbId: 0,
  tvdbId: 0,
  status: STATUS_OK,
  note: '',
  searchUrl: '',
  units: [],
  rows: [],
  mine: [],
  missing: 0,
  available: 0,
  otherQuality: 0,
  absent: 0,
  banned: 0,
  checkedAt: '',
  hidden: false,
  completed: false,
  threshold: { ...NO_THRESHOLD },
  customThreshold: false,
  parts: null,
  partTotals: zeroTotals(),
  stale: false,
  ...g,
});

/** A part across checks: the TMDB id of a film (its number moves when a film comes out before it), the number of a season. */
export const unitId = (u: Pick<Unit, 'tmdbId' | 'number'>): number => u.tmdbId || u.number;

/** A tracker torrent with the parts of the collection it holds. */
export interface Item {
  ref: Ref;
  quality: Quality;
  units: Set<number>;
  /** For the series of a list of series: the seasons the torrent holds. */
  seasons?: Set<number>;
}

/** What a torrent holds of a part: the seasons of a series, some episodes, or all of it. */
interface Held {
  seasons?: number[] | Set<number>;
  part?: EpisodePart;
}

const heldBy = (it: Item): Held => ({ seasons: it.seasons, part: it.ref.part });

/** Whether these torrents hold a season: a pack of it, or together every episode out. */
const holdSeason = (u: Unit, season: number, have: Held[]) => {
  const got = new Set<number>();
  for (const h of have) {
    if (h.part) {
      if (h.part.season === season) for (const n of h.part.episodes) got.add(n);
    } else if (!h.seasons || (h.seasons instanceof Set ? h.seasons.has(season) : h.seasons.includes(season))) return true;
  }
  const aired = u.aired?.[season] ?? [];
  return aired.length > 0 && aired.every((n) => got.has(n));
};

/** Whether these torrents hold, together, a whole part: every season of a series, or the season. */
const coverAll = (u: Unit, have: Held[]) => have.length > 0 && (u.seasons ?? [u.number]).every((n) => holdSeason(u, n, have));

/** Whether a part can be held by several torrents together: a series, or a season with single episodes. */
const inPieces = (u: Unit) => Boolean(u.seasons || u.aired);

/** better orders qualities by resolution (higher first), then by label. */
const betterQuality = (a: Quality, b: Quality): number => {
  const ra = resolutionRank(a.resolution);
  const rb = resolutionRank(b.resolution);
  if (ra !== rb) return rb - ra;
  return cmp(a.label, b.label);
};

/** Byte order, as Go compares strings. */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Dolby Vision is worth more than the other formats. */
const hdrRank = (hdr: string[]) => hdr.reduce((n, h) => n + (h.toLowerCase() === 'dv' ? 2 : 1), 0);

/**
 * Orders versions best first: the step on the ladder (when given, issue #219), type, resolution,
 * HDR, number of languages; then the user's, then the oldest.
 */
export const compareVersions = (a: Version, b: Version, ladder?: Ladder): number => {
  if (ladder) {
    const s = stepOf(ladder, a.q.type, a.q.resolution);
    const z = stepOf(ladder, b.q.type, b.q.resolution);
    if (s !== z) return z - s;
  }
  let x = typeRank(a.q.type);
  let y = typeRank(b.q.type);
  if (x !== y) return y - x;
  x = resolutionRank(a.q.resolution);
  y = resolutionRank(b.q.resolution);
  if (x !== y) return y - x;
  x = hdrRank(a.q.hdr ?? []);
  y = hdrRank(b.q.hdr ?? []);
  if (x !== y) return y - x;
  x = (a.q.langs ?? []).length;
  y = (b.q.langs ?? []).length;
  if (x !== y) return y - x;
  if (a.mine !== b.mine) return a.mine ? -1 : 1;
  return a.id - b.id;
};

/**
 * A cell of a series of a list of series, or of a season with single episodes: mine or available when
 * the torrents of this quality hold every season (or episode) together. When they hold only some, a
 * season is partial; a series is in other qualities, as when the tracker has only those.
 */
const piecesCellFor = (u: Unit, q: Quality, items: Item[]): Cell => {
  const c: Cell = { unit: u.number, state: STATE_ABSENT, torrents: [], qualities: [], mark: '', accepted: 0, markQuality: '' };
  const here = items.filter((it) => it.units.has(u.number));
  const mine = here.filter((it) => it.quality.key === q.key && it.ref.mine);
  const same = here.filter((it) => it.quality.key === q.key);
  if (coverAll(u, mine.map(heldBy))) {
    c.state = STATE_MINE;
    c.torrents = mine.map((it) => it.ref);
  } else if (coverAll(u, same.map(heldBy))) {
    c.state = STATE_AVAILABLE;
    c.torrents = same.filter((it) => !it.ref.mine).map((it) => it.ref);
    if (c.torrents.length === 0) c.torrents = same.map((it) => it.ref);
  } else if (same.length && !u.seasons) {
    c.state = PART_PARTIAL;
    c.torrents = same.map((it) => it.ref);
  } else if (here.length) {
    c.state = STATE_OTHER_QUALITY;
    c.torrents = here.map((it) => it.ref);
    c.qualities = [...new Set(here.map((it) => it.quality.label))].sort(cmp);
  }
  return c;
};

const cellFor = (unit: number, q: Quality, items: Item[]): Cell => {
  const c: Cell = { unit, state: STATE_ABSENT, torrents: [], qualities: [], mark: '', accepted: 0, markQuality: '' };
  const mine: Ref[] = [];
  const same: Ref[] = [];
  const other: Ref[] = [];
  const labels = new Set<string>();
  for (const it of items) {
    if (!it.units.has(unit)) continue;
    if (it.quality.key === q.key && it.ref.mine) mine.push(it.ref);
    else if (it.quality.key === q.key) same.push(it.ref);
    else {
      other.push(it.ref);
      labels.add(it.quality.label);
    }
  }
  if (mine.length) {
    c.state = STATE_MINE;
    c.torrents = mine;
  } else if (same.length) {
    c.state = STATE_AVAILABLE;
    c.torrents = same;
  } else if (other.length) {
    c.state = STATE_OTHER_QUALITY;
    c.torrents = other;
    c.qualities = [...labels].sort(cmp);
  }
  return c;
};

/**
 * Makes one row per quality of the user's items, best first, lists the versions of every part and
 * fills in the totals of the group.
 */
export const buildRows = (g: Group, items: Item[]) => {
  g.format = FORMAT;
  for (const u of g.units) {
    const vs: Version[] = [];
    for (const it of items) {
      if (it.units.has(u.number)) vs.push({ ...it.ref, q: it.quality, ...(it.seasons ? { seasons: [...it.seasons].sort((a, b) => a - b) } : {}) });
    }
    u.versions = vs.sort((a, b) => compareVersions(a, b));
  }
  const qualities = new Map<string, Quality>();
  for (const it of items) if (it.ref.mine) qualities.set(it.quality.key, it.quality);
  g.rows = [];
  for (const q of qualities.values()) {
    const row: Row = { quality: q, cells: [], missing: 0, available: 0, otherQuality: 0, absent: 0, banned: 0, hidden: false };
    for (const u of g.units) {
      const c = inPieces(u) ? piecesCellFor(u, q, items) : cellFor(u.number, q, items);
      if (c.state === STATE_AVAILABLE) row.available++;
      else if (c.state === STATE_OTHER_QUALITY || c.state === PART_PARTIAL) row.otherQuality++;
      else if (c.state === STATE_ABSENT) row.absent++;
      if (c.state !== STATE_MINE) row.missing++;
      row.cells.push(c);
    }
    g.rows.push(row);
  }
  g.rows.sort((a, b) => betterQuality(a.quality, b.quality));
  g.missing = g.available = g.otherQuality = g.absent = 0;
  for (const r of g.rows) {
    g.missing += r.missing;
    g.available += r.available;
    g.otherQuality += r.otherQuality;
    g.absent += r.absent;
  }
};

/** Types from best to worst, for the minimum quality: only the acceptable ones, Remux and WEB-DL (issue #228). */
export const TYPE_LADDER = LADDER_TYPES;

/**
 * A minimum quality as it counts now (issue #228): a type other than Remux or WEB-DL, saved before,
 * is dropped (the ladder leaves those releases out already); a Full Disc is a Remux.
 */
export const cleanThreshold = <T extends Threshold>(t: T): T => ({
  ...t,
  type: TYPE_LADDER.find((v) => typeTier(v) === typeTier(t.type) && typeTier(t.type) > 0) ?? '',
});

/** Resolutions the minimum quality can ask for. */
export const RESOLUTIONS = ['480p', '576p', '720p', '1080p', '2160p', '4320p'];

/**
 * Whether a quality reaches the minimum: on the ladder (when given, issue #219), then the type, the
 * resolution and the language of the minimum. A torrent whose languages are unknown (or only
 * "MULTI") is given the benefit of the doubt.
 */
export const meets = (q: Quality, t: Threshold, ladder?: Ladder): boolean => {
  if (ladder && stepOf(ladder, q.type, q.resolution) === 0) return false;
  if (t.type && typeTier(q.type) < typeTier(t.type)) return false;
  if (t.resolution && resolutionRank(q.resolution) < resolutionRank(t.resolution)) return false;
  const langs = q.langs ?? [];
  if (!t.lang || langs.length === 0 || (langs.length === 1 && langs[0].toUpperCase() === 'MULTI')) return true;
  return langs.some((l) => l.toUpperCase() === t.lang.toUpperCase());
};

/** Checks a minimum quality and writes it the usual way ("remux" → "Remux", "ita" → "ITA"); throws if invalid. */
export const validThreshold = (t: Partial<Threshold>): Threshold => {
  const out: Threshold = { ...NO_THRESHOLD };
  const type = (t.type ?? '').trim();
  if (type) {
    out.type = cleanThreshold({ ...NO_THRESHOLD, type }).type;
    if (!out.type) throw new Error(`invalid minimum type: ${type}`);
  }
  const res = (t.resolution ?? '').trim().toLowerCase();
  if (res) {
    if (!RESOLUTIONS.includes(res)) throw new Error(`invalid minimum resolution: ${res}`);
    out.resolution = res;
  }
  const lang = (t.lang ?? '').trim().toUpperCase();
  if (lang) {
    if (!/^[A-Z]{2,8}$/.test(lang)) throw new Error(`invalid language: ${lang}`);
    out.lang = lang;
  }
  return out;
};

/** The value of a "complete" mark: the parts of the collection now. */
export const completeValue = (g: Pick<Group, 'units'>) => g.units.map((u) => String(unitId(u))).join(',');

/**
 * The release groups the user does not want, in lower case. Their releases still tell that a part
 * is on the tracker, but it stays missing, with less priority.
 */
export type Banned = Set<string>;

export const bannedSet = (groups: string[]): Banned => new Set(groups.map((g) => g.toLowerCase()));

/** Checks the banned groups and writes them the usual way: no "-" before, no repeats (whatever the case), in order. */
export const validBannedGroups = (groups: string[]): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let g of groups) {
    g = g.trim().replace(/^-+/, '');
    if (!g) continue;
    if (!/^[A-Za-z0-9]+$/.test(g)) throw new Error(`invalid group (letters and digits only): ${g}`);
    const k = g.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(g);
    }
  }
  return out.sort((a, b) => cmp(a.toLowerCase(), b.toLowerCase()));
};

/** Sets the release group of a torrent and whether it is banned. */
const tag = (banned: Banned, r: Ref) => {
  r.group = releaseGroup(r.name);
  r.banned = !r.mine && r.group !== '' && banned.has(r.group.toLowerCase());
};

/** Whether every torrent is of a banned group (false for none). */
const onlyBanned = (refs: Ref[]) => refs.length > 0 && refs.every((r) => r.banned);

/** Whether a part (or the cell, for groups of older checks) still has the torrent. */
const holds = (u: Unit | undefined, cell: Ref[], id: number) =>
  (u?.versions ?? []).some((v) => v.id === id) || cell.some((r) => r.id === id);

/** How a part stands against the minimum quality. The releases of banned groups come after the others. */
const partOf = (u: Unit, t: Threshold, ladder: Ladder): Part => {
  const p: Part = { unit: u.number, state: STATE_ABSENT, best: null, mark: '', accepted: 0, threshold: null };
  let mine: Version | null = null;
  let others: Version | null = null;
  let banned: Version | null = null;
  let mineAny: Version | null = null;
  let all: Version | null = null;
  const pick = (best: Version | null, v: Version) => (best === null || compareVersions(v, best, ladder) < 0 ? v : best);
  for (const v of u.versions) {
    const ok = meets(v.q, t, ladder);
    if (v.mine && ok) mine = pick(mine, v);
    else if (ok && v.banned) banned = pick(banned, v);
    else if (ok) others = pick(others, v);
    if (v.mine) mineAny = pick(mineAny, v);
    all = pick(all, v);
  }
  if (mine) [p.state, p.best] = [STATE_MINE, mine];
  else if (others) [p.state, p.best] = [STATE_AVAILABLE, others];
  else if (banned) [p.state, p.best] = [STATE_BANNED, banned];
  else if (mineAny) [p.state, p.best] = [PART_BELOW, mineAny];
  else if (all) [p.state, p.best] = [PART_BELOW, all];
  if (p.best) p.best = { ...p.best };
  return p;
};

/** The episodes out of a season by who has them, in any quality. */
const episodesOfPart = (u: Unit): Part['episodes'] => {
  const aired = u.aired?.[u.number] ?? [];
  const by = (vs: Version[]) => aired.filter((n) => vs.some((v) => !v.part || v.part.episodes.includes(n)));
  const mine = by(u.versions.filter((v) => v.mine));
  const all = by(u.versions);
  return { mine, others: all.filter((n) => !mine.includes(n)), missing: aired.filter((n) => !all.includes(n)) };
};

/**
 * How a series of a list of series, or a season with single episodes, stands against the minimum
 * quality: its torrents must hold every season, or episode, together. Mine when the user's do, available when others' fill the gaps, banned when only
 * banned groups do; below when the tracker has every season only below the minimum, partial when it
 * has only some of them.
 */
const piecesPartOf = (u: Unit, t: Threshold, ladder: Ladder): Part => {
  const p: Part = { unit: u.number, state: STATE_ABSENT, best: null, mark: '', accepted: 0, threshold: null };
  const ok = u.versions.filter((v) => meets(v.q, t, ladder));
  const mine = ok.filter((v) => v.mine);
  const clean = ok.filter((v) => v.mine || !v.banned);
  // A pack says more of the part than one of its episodes
  const first = (vs: Version[]) => {
    const packs = vs.filter((v) => !v.part);
    const [best] = [...(packs.length ? packs : vs)].sort((a, b) => compareVersions(a, b, ladder));
    return best ? { ...best } : null;
  };
  if (u.seasons) {
    const got = new Set(u.seasons.filter((n) => holdSeason(u, n, u.versions)));
    for (const v of u.versions) for (const n of v.seasons ?? []) got.add(n);
    p.seasons = [...got].sort((a, b) => a - b);
  } else p.episodes = episodesOfPart(u);
  if (coverAll(u, mine)) [p.state, p.best] = [STATE_MINE, first(mine)];
  else if (coverAll(u, clean)) [p.state, p.best] = [STATE_AVAILABLE, first(clean.filter((v) => !v.mine)) ?? first(clean)];
  else if (coverAll(u, ok)) [p.state, p.best] = [STATE_BANNED, first(ok.filter((v) => v.banned)) ?? first(ok)];
  else if (coverAll(u, u.versions)) {
    // Of a season the user's own is shown, as without episodes
    const own = u.seasons ? [] : u.versions.filter((v) => v.mine);
    [p.state, p.best] = [PART_BELOW, first(coverAll(u, own) ? own : u.versions)];
  }
  else if (u.versions.length) [p.state, p.best] = [PART_PARTIAL, first(u.versions)];
  return p;
};

/** The seasons out of a series that a torrent holds whole, those a choice on it is for; single episodes hold none. */
export const seasonsHeld = (u: Unit, v: Pick<Version, 'part' | 'seasons'>): number[] =>
  v.part ? [] : (u.seasons ?? []).filter((n) => !v.seasons || v.seasons.includes(n));

/** Splits the seasons of a series between who has them; have are the torrents in the quality wanted. */
const splitSeasons = (u: Unit, have: Version[], accepted: Map<number, { torrent: number; quality: string }>): SeasonsBy => {
  const by: SeasonsBy = { mine: [], accepted: [], others: [], missing: [] };
  const mine = have.filter((v) => v.mine);
  const clean = have.filter((v) => v.mine || !v.banned);
  for (const n of u.seasons ?? []) {
    const a = accepted.get(n);
    if (holdSeason(u, n, mine)) by.mine.push(n);
    else if (a) by.accepted.push({ season: n, ...a });
    else if (holdSeason(u, n, clean)) by.others.push(n);
    else by.missing.push(n);
  }
  return by;
};

const markKey = (quality: string, unit: number) => `${unit}\u0000${quality}`;

/** Whether a kind of group is of series (their seasons, or a list of series). */
export const isSeriesKind = (kind: string) => kind === KIND_SERIES || kind === KIND_SERIES_LIST;

/** The default ladder of a kind of group: the series', or the films' (sagas and lists of films). */
export const defaultLadder = (kind: string): Ladder => parseLadder(isSeriesKind(kind) ? DEFAULT_SERIES_LADDER : DEFAULT_MOVIE_LADDER);

/**
 * Adds the user's options and choices to a stored group: the hidden rows, the marks of the cells,
 * the releases of the banned groups, the view by part against the minimum quality and the ladder
 * of its kind, and the totals that leave out what the user does not want counted. marks are those
 * of this group.
 */
export const apply = (
  g: Group,
  prefs: GapPrefs,
  marks: (Pick<GapMark, 'action' | 'quality' | 'unit' | 'torrent' | 'value'> & { season?: number })[],
  banned: Banned = new Set(),
  ladder: Ladder = defaultLadder(g.kind)
) => {
  g.threshold = cleanThreshold({ type: prefs.type, resolution: prefs.resolution, lang: prefs.lang });
  g.customThreshold = false;
  g.hidden = false;
  g.completed = false;
  let completed: Set<number> | null = null;
  const hiddenRows = new Set<string>();
  const accepted = new Map<string, number>();
  const acceptedSeasons = new Map<string, Map<number, number>>(); // season: torrent
  const ignored = new Set<string>();
  const ownThreshold = new Map<number, Threshold>();
  for (const m of marks) {
    const k = markKey(m.quality, m.unit);
    switch (m.action) {
      case ACTION_HIDE:
        if (m.quality === '') g.hidden = true;
        else hiddenRows.add(m.quality);
        break;
      case ACTION_COMPLETE:
        completed = new Set(
          m.value
            .split(',')
            .filter((f) => /^-?\d+$/.test(f))
            .map(Number)
        );
        break;
      case ACTION_ACCEPT:
        if (!m.season) accepted.set(k, m.torrent);
        else acceptedSeasons.set(k, (acceptedSeasons.get(k) ?? new Map<number, number>()).set(m.season, m.torrent));
        break;
      case ACTION_IGNORE:
        ignored.add(k);
        break;
      case ACTION_THRESHOLD: {
        let t: Threshold;
        try {
          t = cleanThreshold({ ...NO_THRESHOLD, ...(JSON.parse(m.value) as Partial<Threshold>) });
        } catch {
          break;
        }
        if (m.unit !== 0) ownThreshold.set(m.unit, t);
        else {
          g.threshold = t;
          g.customThreshold = true;
        }
        break;
      }
    }
  }
  g.mine ??= [];
  g.rows ??= [];
  g.units ??= [];
  for (const r of g.mine) tag(banned, r);
  const ids = new Map<number, number>();
  const byNumber = new Map(g.units.map((u) => [u.number, u]));
  for (const u of g.units) {
    u.id = unitId(u);
    ids.set(u.number, u.id);
    u.versions ??= [];
    for (const v of u.versions) tag(banned, v);
  }
  if (completed) {
    g.completed = g.units.every((u) => completed!.has(u.id)); // false when a part came out after
  }
  const units = new Map(g.units.map((u) => [u.id, u]));
  /**
   * The choice on a part in a row ("" for every row and the view by part): the row's own first. An
   * accepted torrent no longer on the tracker does not count. A series of a list of series is
   * accepted when its seasons are, one by one (issue #266): see bySeason.
   */
  const markOf = (quality: string, unit: number, cell: Ref[], by?: SeasonsBy): [string, number, string] => {
    if (by?.accepted.length && !by.missing.length && (prefs.othersCount || !by.others.length)) {
      const torrents = new Set(by.accepted.map((a) => a.torrent));
      // The torrent, when it is the only one the series is made of
      const only = torrents.size === 1 && !by.mine.length && !by.others.length ? by.accepted[0].torrent : 0;
      return [MARK_ACCEPTED, only, by.accepted.every((a) => a.quality === quality) ? quality : ''];
    }
    for (const q of quality === '' ? [''] : [quality, '']) {
      const k = markKey(q, unit);
      if (ignored.has(k)) return [MARK_IGNORED, 0, q];
      const t = accepted.get(k);
      if (t !== undefined && holds(units.get(unit), cell, t)) return [MARK_ACCEPTED, t, q];
    }
    if (completed?.has(unit)) return [MARK_COMPLETE, 0, ''];
    return ['', 0, ''];
  };
  /** The seasons of a series with the torrents accepted for them, the row's own first; undefined for the other parts. */
  const bySeason = (u: Unit | undefined, quality: string, have: Version[]): SeasonsBy | undefined => {
    if (!u?.seasons) return undefined;
    const chosen = new Map<number, { torrent: number; quality: string }>();
    for (const q of quality === '' ? [''] : ['', quality]) {
      for (const [season, torrent] of acceptedSeasons.get(markKey(q, u.id)) ?? []) {
        if (holds(u, [], torrent)) chosen.set(season, { torrent, quality: q });
      }
    }
    return splitSeasons(u, have, chosen);
  };

  g.missing = g.available = g.otherQuality = g.absent = g.banned = 0;
  for (const r of g.rows) {
    r.hidden = hiddenRows.has(r.quality.key);
    r.missing = r.available = r.otherQuality = r.absent = r.banned = 0;
    for (const c of r.cells) {
      c.torrents ??= [];
      c.qualities ??= [];
      [c.mark, c.accepted, c.markQuality] = ['', 0, ''];
      for (const t of c.torrents) tag(banned, t);
      if (c.state === STATE_AVAILABLE || c.state === STATE_BANNED) {
        // Held by several torrents together: without the banned ones it must still be whole
        const u = byNumber.get(c.unit);
        const clean = u && inPieces(u) ? u.versions.filter((v) => v.q.key === r.quality.key && (v.mine || !v.banned)) : null;
        c.state = (clean ? !coverAll(u!, clean) : onlyBanned(c.torrents)) ? STATE_BANNED : STATE_AVAILABLE;
      }
      if (c.state === STATE_MINE) continue;
      const unit = byNumber.get(c.unit);
      c.seasonsBy = bySeason(unit, r.quality.key, unit?.versions.filter((v) => v.q.key === r.quality.key) ?? []);
      [c.mark, c.accepted, c.markQuality] = markOf(r.quality.key, ids.get(c.unit) ?? 0, c.torrents, c.seasonsBy);
      if (c.mark) continue;
      if (c.state === STATE_AVAILABLE) r.available++;
      else if (c.state === STATE_OTHER_QUALITY || c.state === PART_PARTIAL) r.otherQuality++;
      else if (c.state === STATE_ABSENT) r.absent++;
      else if (c.state === STATE_BANNED) r.banned++;
      if (c.state !== STATE_AVAILABLE || !prefs.othersCount) r.missing++;
    }
    if (!r.hidden) {
      g.missing += r.missing;
      g.available += r.available;
      g.otherQuality += r.otherQuality;
      g.absent += r.absent;
      g.banned += r.banned;
    }
  }

  g.partTotals = zeroTotals();
  g.stale = g.status === STATUS_OK && (g.format ?? 0) < PARTS_FORMAT;
  if (g.stale || g.status !== STATUS_OK) {
    g.parts = null;
    return;
  }
  g.parts = [];
  for (const u of g.units) {
    const own = ownThreshold.get(u.id);
    const t = own ?? g.threshold;
    u.versions.sort((a, b) => compareVersions(a, b, ladder));
    for (const v of u.versions) v.meets = meets(v.q, t, ladder);
    const p = inPieces(u) ? piecesPartOf(u, t, ladder) : partOf(u, t, ladder);
    if (own) p.threshold = own;
    p.seasonsBy = bySeason(u, '', u.versions.filter((v) => v.meets));
    if (p.state !== STATE_MINE) [p.mark, p.accepted] = markOf('', u.id, [], p.seasonsBy);
    if (p.state !== STATE_MINE && !p.mark) {
      if (p.state === STATE_AVAILABLE) g.partTotals.available++;
      else if (p.state === PART_BELOW || p.state === PART_PARTIAL) g.partTotals.below++;
      else if (p.state === STATE_ABSENT) g.partTotals.absent++;
      else if (p.state === STATE_BANNED) g.partTotals.banned++;
      if (p.state !== STATE_AVAILABLE || !prefs.othersCount) g.partTotals.missing++;
    }
    g.parts.push(p);
  }
};
