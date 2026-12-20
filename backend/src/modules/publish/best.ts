/**
 * The best release that exists of each film, found with Prowlarr (issue #206): the films the user
 * uploaded (from the tracker) and the films of the plan still to source, searched once a day when their
 * last search is older than PROWLARR_RECHECK; and the full discs of a film of the plan, searched on
 * demand. Ported from bookrr's internal/prowlarr/best.go and discs.go, with the same rules.
 */
import { createHash } from 'crypto';
import type { TrackerUpload } from './unit3d.js';
import { discQuality } from './fulldisc.js';
import { ladderFingerprint, type Ladder, stepOf, typeTier } from './ladder.js';
import { isFullDisc, type ProwlarrRelease } from './prowlarr.js';
import { isMovie, qualityOf, releaseTitle, releaseYear, resolutionRank } from './release.js';

/**
 * The version of the order that chose the stored releases: the films searched with an older one
 * are searched again first. 1: type, then resolution. 2: the full discs are left out (they have
 * their own search). 3: the ladder of the films (issue #219).
 */
export const RANKING = 3;

/** The order a ladder makes: the films searched with another ladder (or an older order) are searched again. */
export const rankingOf = (l: Ladder) => RANKING * 1_000_000 + ladderFingerprint(l);

/** The best release found of a film. */
export interface BestResolution {
  /** "tmdb:603", or "imdb:133093" without a TMDB id. */
  film: string;
  /** "" when nothing with a known resolution was found. */
  resolution: string;
  type: string;
  name: string;
  indexer: string;
  url: string;
  seeders: number;
  /** How many releases of the film were found. */
  results: number;
  ranking: number;
  /** ISO time of the search; "" for a film not searched because the user has the best there is. */
  checkedAt: string;
  /** The film's title on TMDB (in TMDB_LANGUAGE), "" when not known. */
  title: string;
}

/** A best release as a film shows it: with the best of the user's uploads, and whether the one found is better. */
export interface AnnotatedBest extends BestResolution {
  mine: string;
  mineType: string;
  better: boolean;
}

/** What makes a release better than another: its step on the ladder of the films, then its resolution. */
interface Grade {
  type: string;
  res: string;
}

const NONE: Grade = { type: '', res: '' };

const gradeOf = (name: string, type: string, resolution: string): Grade => {
  const q = qualityOf(name, type, resolution);
  return { type: q.type, res: q.resolution };
};

/**
 * Whether g is better than h: higher on the ladder; on the same step (or both off the ladder, the
 * user's own uploads may be), the better type, then the higher resolution.
 */
export const better = (g: Grade, h: Grade, ladder: Ladder): boolean => {
  const s = stepOf(ladder, g.type, g.res);
  const z = stepOf(ladder, h.type, h.res);
  if (s !== z) return s > z;
  const x = typeTier(g.type);
  const y = typeTier(h.type);
  if (x !== y) return x > y;
  return resolutionRank(g.res) > resolutionRank(h.res);
};

/** Whether nothing can be better than g: it is on the first step of the ladder. */
export const top = (g: Grade, ladder: Ladder): boolean => stepOf(ladder, g.type, g.res) === ladder.length;

/** An upscale is not a real release in that resolution. */
const UPSCALE = /upscal/i;

/** Identifies a film: by TMDB id, else by IMDb id; "" if neither. */
export const filmKey = (tmdbId: number, imdbId: number): string => (tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '');

/** A film of the plan as the searches see it. */
export interface PlanFilm {
  tmdbId: number;
  imdbId: number;
  title: string;
  originalTitle: string;
  /** "1999-03-31", "" when unknown. */
  releaseDate: string;
}

/** A film the user uploaded, or plans to release, with what tells its releases from those of other films. */
export interface Film {
  key: string;
  imdb: number;
  tmdb: number;
  titles: Set<string>;
  years: Set<number>;
  /** The best of the user's uploads. */
  mine: Grade;
  /** False for a film of the plan only. */
  uploaded: boolean;
}

/** The user's uploads that are films, by film. */
export const filmsOf = (uploads: TrackerUpload[], ladder: Ladder): Film[] => {
  const byKey = new Map<string, Film>();
  for (const u of uploads) {
    const key = filmKey(u.tmdbId, u.imdbId);
    if (!key || !isMovie(u.category, u.name, u.tvdbId)) continue;
    let f = byKey.get(key);
    if (!f) {
      f = { key, imdb: 0, tmdb: 0, titles: new Set(), years: new Set(), mine: NONE, uploaded: true };
      byKey.set(key, f);
    }
    if (!f.imdb) f.imdb = u.imdbId;
    if (!f.tmdb) f.tmdb = u.tmdbId;
    const title = releaseTitle(u.name);
    if (title) f.titles.add(title);
    const year = Number.parseInt(releaseYear(u.name), 10);
    if (Number.isFinite(year)) f.years.add(year);
    const g = gradeOf(u.name, u.type, u.resolution);
    if (better(g, f.mine, ladder)) f.mine = g;
  }
  return [...byKey.values()];
};

/** The accented letters of the titles of TMDB, which the names of the releases mostly write without ("Amélie" → "Amelie"). */
const ACCENTS: Record<string, string> = {
  à: 'a', á: 'a', â: 'a', ä: 'a', ã: 'a', å: 'a', æ: 'ae', ç: 'c', è: 'e', é: 'e', ê: 'e', ë: 'e', ì: 'i', í: 'i', î: 'i', ï: 'i',
  ñ: 'n', ò: 'o', ó: 'o', ô: 'o', ö: 'o', õ: 'o', ø: 'o', œ: 'oe', ù: 'u', ú: 'u', û: 'u', ü: 'u', ý: 'y', ÿ: 'y', ß: 'ss',
};
const foldAccents = (s: string) => s.replace(/[àáâäãåæçèéêëìíîïñòóôöõøœùúûüýÿß]/g, (c) => ACCENTS[c] ?? c);

export const yearOf = (date: string) => (date.length >= 4 ? date.slice(0, 4) : '');

/** A film of the plan, known by its titles on TMDB (in the language of TMDB and the original one) and its year. */
export const planFilm = (e: PlanFilm): Film => {
  const f: Film = { key: filmKey(e.tmdbId, e.imdbId), imdb: e.imdbId, tmdb: e.tmdbId, titles: new Set(), years: new Set(), mine: NONE, uploaded: false };
  const year = yearOf(e.releaseDate);
  for (const t of [e.title, e.originalTitle]) {
    for (const n of [t, foldAccents(t.toLowerCase())]) {
      const title = releaseTitle(`${n} ${year}`);
      if (title) f.titles.add(title);
    }
  }
  const y = Number.parseInt(year, 10);
  if (Number.isFinite(y)) f.years.add(y);
  return f;
};

/**
 * Whether a release found is of the film: by the ids the indexer gives or, without them, by title
 * and year (an indexer that does not search by id may answer with anything).
 */
export const matches = (f: Film, r: ProwlarrRelease): boolean => {
  if (r.tmdbId && f.tmdb) return r.tmdbId === f.tmdb;
  if (r.imdbId && f.imdb) return r.imdbId === f.imdb;
  const title = releaseTitle(r.title);
  if (!title || !f.titles.has(title)) return false;
  const y = Number.parseInt(releaseYear(r.title), 10);
  return Number.isFinite(y) && (f.years.has(y) || f.years.has(y - 1) || f.years.has(y + 1));
};

/**
 * The best release of the film on the ladder (the most seeded among the equal ones), and how many
 * releases of the film were found. Up to a Remux: the full discs are not counted.
 */
export const bestOf = (f: Film, found: ProwlarrRelease[], checkedAt: string, ladder: Ladder): BestResolution => {
  const b: BestResolution = { film: f.key, resolution: '', type: '', name: '', indexer: '', url: '', seeders: 0, results: 0, ranking: rankingOf(ladder), checkedAt, title: '' };
  let topGrade = NONE;
  for (const r of found) {
    if (!matches(f, r) || UPSCALE.test(r.title) || isFullDisc(r)) continue;
    b.results++;
    const g = gradeOf(r.title, '', '');
    if (stepOf(ladder, g.type, g.res) === 0) continue;
    if (b.resolution && (better(topGrade, g, ladder) || (!better(g, topGrade, ladder) && r.seeders <= b.seeders))) continue;
    topGrade = g;
    Object.assign(b, { resolution: g.res, type: g.type, name: r.title, indexer: r.indexer, url: r.infoUrl, seeders: r.seeders });
  }
  return b;
};

/** The grade of the release found, none if nothing was. */
const foundGrade = (b: BestResolution): Grade => (b.resolution ? gradeOf(b.name, '', b.resolution) : NONE);

const annotate = (fm: Film, b: BestResolution, ladder: Ladder): AnnotatedBest => {
  const g = foundGrade(b);
  // Found with another ladder: only what is on this one counts
  const on = stepOf(ladder, g.type, g.res) > 0;
  return { ...b, type: g.type, mine: fm.mine.res, mineType: fm.mine.type, better: on && better(g, fm.mine, ladder) };
};

/** A film the user has in the best there is: not searched, it gets its own resolution and type. */
const notSearched = (key: string, ladder: Ladder): BestResolution => ({
  film: key, resolution: '', type: '', name: '', indexer: '', url: '', seeders: 0, results: 0, ranking: rankingOf(ladder), checkedAt: '', title: '',
});

/**
 * The films of the plan with the best release found for them, by TMDB id: with the best of the
 * user's uploads of the film and whether the one found is better. A film not searched yet has
 * none, unless the user has it on the first step of the ladder.
 */
export const annotatePlan = (entries: PlanFilm[], uploads: TrackerUpload[], found: Map<string, BestResolution>, ladder: Ladder): Map<number, AnnotatedBest> => {
  const mine = new Map(filmsOf(uploads, ladder).map((f) => [f.key, f]));
  const out = new Map<number, AnnotatedBest>();
  for (const e of entries) {
    const key = filmKey(e.tmdbId, e.imdbId);
    // Uploads with no TMDB id are known by their IMDb id
    const fm = mine.get(key) ?? (e.imdbId ? mine.get(filmKey(0, e.imdbId)) : undefined) ?? { ...planFilm(e), key };
    const b = found.get(key) ?? (top(fm.mine, ladder) ? notSearched(key, ladder) : null);
    if (b) out.set(e.tmdbId, annotate(fm, b, ladder));
  }
  return out;
};

/** A film the user has on the tracker, with the best release found of it. */
export interface UploadedBest extends AnnotatedBest {
  tmdbId: number;
  imdbId: number;
  /** The user's best upload of the film, to name it by. */
  upload: { id: number; name: string; detailsLink: string };
}

/**
 * The user's films on the tracker with the best release found of each (those never searched left
 * out, those the user has in the best there is with no search): the tab "To improve".
 */
export const annotateUploads = (uploads: TrackerUpload[], found: Map<string, BestResolution>, ladder: Ladder): UploadedBest[] => {
  const out: UploadedBest[] = [];
  for (const fm of filmsOf(uploads, ladder)) {
    const b = found.get(fm.key) ?? (top(fm.mine, ladder) ? notSearched(fm.key, ladder) : null);
    if (!b) continue;
    const own = uploads.filter((u) => filmKey(u.tmdbId, u.imdbId) === fm.key);
    const best = own.reduce((a, u) => (better(gradeOf(u.name, u.type, u.resolution), gradeOf(a.name, a.type, a.resolution), ladder) ? u : a));
    out.push({ ...annotate(fm, b, ladder), tmdbId: fm.tmdb, imdbId: fm.imdb, upload: { id: best.id, name: best.name, detailsLink: best.detailsLink } });
  }
  return out;
};

/** The films due for a search, in their order: never searched, then searched with another order or ladder, then the oldest searches. */
export const dueFilms = (all: Film[], prev: Map<string, BestResolution>, now: Date, recheckMs: number, ladder: Ladder): Film[] => {
  const ranking = rankingOf(ladder);
  const due = all.filter((fm) => {
    if (top(fm.mine, ladder)) return false;
    const p = prev.get(fm.key);
    const t = p ? Date.parse(p.checkedAt) : NaN;
    return !p || !Number.isFinite(t) || p.ranking !== ranking || now.getTime() - t >= recheckMs;
  });
  const checked = (f: Film) => prev.get(f.key)?.checkedAt ?? '';
  const old = (f: Film) => (prev.get(f.key)?.ranking ?? 0) !== ranking;
  return due.sort((a, b) => {
    if ((checked(a) === '') !== (checked(b) === '')) return checked(a) === '' ? -1 : 1;
    if (old(a) !== old(b)) return old(a) ? -1 : 1;
    return checked(a) < checked(b) ? -1 : checked(a) > checked(b) ? 1 : 0;
  });
};

/** The summary of a round. */
export const summary = (searched: number, betterCount: number, planned: number) =>
  `${searched} films searched, ${betterCount} in a better version than yours${planned > 0 ? `, ${planned} of the release plan` : ''}`;

/** Whether the release found is better than the user's best. */
export const foundBetter = (fm: Film, b: BestResolution, ladder: Ladder) => better(foundGrade(b), fm.mine, ladder);

/** How many releases a search of the full discs reads: more than the search of the best, the discs may be far down the list. */
export const DISC_LIMIT = 500;

/** A full disc of a film found with Prowlarr. */
export interface Disc {
  /** Tells it from the other discs of the film, to load it. */
  id: string;
  title: string;
  indexer: string;
  /** The page of the release on its indexer. */
  url: string;
  size: number;
  seeders: number;
  resolution: string;
  /** "2160p Full Disc DV HDR ITA ENG" */
  quality: string;
  /** Its .torrent can be loaded on the plan: false for a magnet link only. */
  loadable: boolean;
  /** The .torrent through Prowlarr, with its key: kept on the server, never sent to the browser. */
  download: string;
}

/** A release by its indexer and GUID (its title without). */
const discId = (r: ProwlarrRelease) =>
  createHash('sha1')
    .update(`${r.indexer}\u0000${r.guid || r.title}`)
    .digest('hex')
    .slice(0, 16);

/** The full discs of the film among the releases found, best first: resolution, then seeders, then size. */
export const discsOf = (f: Film, found: ProwlarrRelease[]): Disc[] => {
  const out: Disc[] = [];
  const seen = new Set<string>();
  for (const r of found) {
    if (!r.torrent || !matches(f, r) || !isFullDisc(r)) continue;
    const id = discId(r);
    if (seen.has(id)) continue;
    seen.add(id);
    const q = discQuality(r.title);
    out.push({
      id, title: r.title, indexer: r.indexer, url: r.infoUrl, size: r.size, seeders: r.seeders,
      resolution: q.resolution, quality: q.label, loadable: r.downloadUrl !== '', download: r.downloadUrl,
    });
  }
  return out.sort(
    (a, b) => resolutionRank(b.resolution) - resolutionRank(a.resolution) || b.seeders - a.seeders || b.size - a.size
  );
};
