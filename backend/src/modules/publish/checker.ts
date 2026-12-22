/**
 * The check of the missing films (issue #205): every night at a set time and when asked ("Check
 * now"), one at a time, keeping the results in the store. Ported from bookrr's internal/gaps
 * (checker.go, series.go, sagas.go, lists.go). It runs in the worker thread of the publishing
 * module (see worker.ts), so the web server never waits on the tracker or TMDB.
 */
import { TrackerUpload } from './unit3d.js';
import {
  FORMAT,
  Group,
  Item,
  KIND_LIST,
  KIND_SAGA,
  KIND_SERIES,
  KIND_SERIES_LIST,
  Ref,
  STATUS_OK,
  STATUS_UNVERIFIABLE,
  Unit,
  buildRows,
  newGroup,
} from './gaps.js';
import { withRetry } from './http.js';
import { ListNotFoundError, MdbListClient, imdbNumber, listPageUrl } from './mdblist.js';
import { type EpisodePart, Quality, episodic, isMovie, movieCategory, parseEpisodes, parseSeasonPack, qualityOf, releaseTitle, SeasonPack } from './release.js';
import { GapList, GapStore, StoredGroup, listKey, nowIso } from './store.js';
import { Movie, Part, TmdbClient, TmdbNotFoundError, outOn, yearOf } from './tmdb.js';
import { TrackerTorrent, Unit3dClient } from './unit3d.js';

export interface CheckState {
  running: boolean;
  lastRunAt: string | null;
  lastResult: string;
  lastError: string;
  nextRunAt: string | null;
  /** What the running check is reading ("series", "movies", "sagas", "lists") and how many of them are done. */
  phase: string;
  done: number;
  total: number;
}

export interface CheckerDeps {
  store: GapStore;
  /** The user's uploads on the tracker. */
  uploads: (signal?: AbortSignal) => Promise<TrackerUpload[]>;
  tracker: Unit3dClient;
  tmdb: TmdbClient;
  /** Reads the lists the user follows; null without a key (the lists are not checked). */
  mdblist: MdbListClient | null;
  /** Address of the tracker, for the links. */
  site: string;
  /** Time of day of the nightly check, minutes after midnight (local time). */
  at: number;
  now?: () => Date;
  /** How long to wait after start before catching up on a check missed while Wayfinderr was off. */
  startDelayMs?: number;
  /** Tells the state to whoever shows it (the main thread). */
  onState?: (s: CheckState) => void;
  /** Where the outcome goes: the main thread's log (the worker has no log files of its own). */
  log?: Log;
}

/** The levels of the log the checker writes to. */
export type Log = Record<'debug' | 'info' | 'warn', (obj: Record<string, unknown>, msg: string) => void>;

const NO_LOG: Log = { debug: () => undefined, info: () => undefined, warn: () => undefined };

/** The date of a time, local, as TMDB writes dates. */
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The categories of series on trackers ("TV", "Serie TV", "TV Show", "Anime"). */
const TV_CATEGORY = /\btv\b|serie|show|anime/i;

const sortedKeys = <V>(m: Map<number, V>) => [...m.keys()].sort((a, b) => a - b);

/** A title with capital initials, for what TMDB does not know. */
export const displayTitle = (name: string) => {
  const words = releaseTitle(name).split(/\s+/).filter(Boolean);
  if (words.length === 0) return name;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
};

/** The error of a call that only wants "nothing there" as 0. */
const orZero = async (f: () => Promise<number>): Promise<number> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof TmdbNotFoundError) return 0;
    throw err;
  }
};

const orNull = async <T>(f: () => Promise<T>): Promise<T | null> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof TmdbNotFoundError) return null;
    throw err;
  }
};

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** What a release of a series holds: whole seasons, or some episodes of one (issue #252). */
interface SeriesHeld {
  pack: SeasonPack | null;
  part?: EpisodePart;
}

/** An upload of the user that is a pack of a series, or some of its episodes. */
type SeriesUpload = TrackerUpload & SeriesHeld;

/** What a name says it holds of a series; null when it names no season. Specials do not count. */
const heldOf = (name: string): SeriesHeld | null => {
  const pack = parseSeasonPack(name);
  if (pack) return { pack };
  const part = parseEpisodes(name);
  return part && part.season > 0 ? { pack: null, part } : null;
};

/** An upload of the user that is a film, with the film on TMDB. */
interface MovieUpload extends TrackerUpload {
  movie: Pick<Movie, 'id' | 'title' | 'release_date'>;
}

/** A release of a series: it names its seasons or its episodes, or says "Complete" in a category of series or with a TVDB id. */
const seriesUpload = (u: TrackerUpload): SeriesUpload | null => {
  const h = heldOf(u.name);
  if (!h) return null;
  if (h.pack?.seasons.length === 0 && u.tvdbId === 0 && !TV_CATEGORY.test(u.category)) return null;
  return { ...u, ...h };
};

/** The seasons a release holds some of, among those of the series: those of a pack, or the one of its episodes. A "Complete" pack holds those already out when it was uploaded. */
const covered = ({ pack: p, part }: SeriesHeld, createdAt: string, units: Unit[]): Set<number> => {
  if (!p) return new Set(part ? [part.season] : []);
  if (p.complete) {
    const day = createdAt.length >= 10 ? createdAt.slice(0, 10) : '';
    return new Set(units.filter((u) => day === '' || u.airDate <= day).map((u) => u.number));
  }
  return new Set(p.seasons);
};

/** The seasons of a series of a list a pack holds: those it names, or for "Complete" those out when it was uploaded. */
const seasonsOf = (p: SeasonPack, createdAt: string, dates: Map<number, string>): Set<number> => {
  if (p.complete) {
    const day = createdAt.length >= 10 ? createdAt.slice(0, 10) : '';
    return new Set([...dates].filter(([, d]) => day === '' || d <= day).map(([n]) => n));
  }
  return new Set(p.seasons);
};

/** The tracker answered the search by saga with torrents of other films: it does not know the filter. */
class NoCollectionFilterError extends Error {
  constructor() {
    super('the tracker does not filter by saga');
  }
}

/** One check of every kind (or of some). */
interface Check {
  kind: string;
  name: string;
  run: (c: Checker, signal: AbortSignal) => Promise<string>;
}

const CHECKS: Check[] = [
  { kind: KIND_SERIES, name: 'missing seasons', run: (c, s) => c.checkSeries(s) },
  { kind: KIND_SAGA, name: 'missing saga films', run: (c, s) => c.checkSagas(s) },
  { kind: KIND_LIST, name: 'missing collection films', run: (c, s) => c.checkLists(s) },
  { kind: KIND_SERIES_LIST, name: 'missing collection series', run: (c, s) => c.checkSeriesLists(s) },
];

export class Checker {
  private store: GapStore;
  private tracker: Unit3dClient;
  private tmdb: TmdbClient;
  mdblist: MdbListClient | null;
  private site: string;
  private at: number;
  now: () => Date;
  startDelayMs: number;
  private onState?: (s: CheckState) => void;
  private log: Log;
  private uploadsSource: (signal?: AbortSignal) => Promise<TrackerUpload[]>;

  private state: CheckState = { running: false, lastRunAt: null, lastResult: '', lastError: '', nextRunAt: null, phase: '', done: 0, total: 0 };
  /** The outcome of the last check of each kind. */
  results = new Map<string, string>();
  private errs = new Map<string, string>();
  /** During a check: the TMDB ids of the IMDb ids asked, and the user's uploads (read once). */
  private imdb = new Map<number, number>();
  private uploadsCache: Promise<TrackerUpload[]> | null = null;
  /** During a check: the episodes out of the seasons asked, by "series/season". */
  private airedCache = new Map<string, number[]>();
  private username = '';
  /** The kinds to check when woken. */
  private pending: Set<string> | null = null;
  private woken = false;
  private wakeUp: (() => void) | null = null;
  /** One check at a time. */
  private chain: Promise<void> = Promise.resolve();

  constructor(d: CheckerDeps) {
    this.store = d.store;
    this.uploadsSource = d.uploads;
    this.tracker = d.tracker;
    this.tmdb = d.tmdb;
    this.mdblist = d.mdblist;
    this.site = d.site.replace(/\/+$/, '');
    this.at = d.at;
    this.now = d.now ?? (() => new Date());
    this.startDelayMs = d.startDelayMs ?? 10 * 60_000;
    this.onState = d.onState;
    this.log = d.log ?? NO_LOG;
  }

  getState(): CheckState {
    return { ...this.state };
  }

  private update(f: (s: CheckState) => void) {
    f(this.state);
    this.onState?.(this.getState());
  }

  /** Starts a check of these kinds now (every kind if none: "Check now"; a list just added: its kind). */
  wake(...kinds: string[]) {
    const ks = kinds.length ? kinds : CHECKS.map((c) => c.kind);
    this.update((s) => {
      s.running = true;
    });
    this.pending ??= new Set();
    for (const k of ks) this.pending.add(k);
    this.woken = true;
    this.wakeUp?.();
  }

  /** The next time of the nightly check after t. */
  nextRun(t: Date): Date {
    const next = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 0, this.at, 0, 0);
    if (next.getTime() > t.getTime()) return next;
    return new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1, 0, this.at, 0, 0);
  }

  /** Waits until a time, or until woken (true). */
  private waitUntil(at: Date, signal: AbortSignal): Promise<boolean> {
    if (this.woken) {
      this.woken = false;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const done = (woke: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        this.wakeUp = null;
        if (woke) this.woken = false;
        resolve(woke);
      };
      const onAbort = () => done(false);
      // setTimeout takes at most ~24.8 days: the nightly check is always within one
      const timer = setTimeout(() => done(false), Math.max(0, Math.min(at.getTime() - this.now().getTime(), 2 ** 31 - 1)));
      this.wakeUp = () => done(true);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Checks every night, when woken and, at start, if the last check is more than a day old. */
  async run(signal: AbortSignal) {
    let next = this.nextRun(this.now());
    const kinds = [KIND_SERIES, KIND_SAGA, ...(this.mdblist ? [KIND_LIST, KIND_SERIES_LIST] : [])];
    for (const kind of kinds) {
      let last: string | null;
      try {
        last = await this.store.gapsCheckedAt(kind);
      } catch {
        continue;
      }
      const t = last ? Date.parse(last) : NaN;
      if (Number.isNaN(t) || this.now().getTime() - t > 26 * 3600_000 || (await this.outdated(kind))) {
        const soon = new Date(this.now().getTime() + this.startDelayMs);
        if (soon < next) next = soon;
      }
    }
    while (!signal.aborted) {
      const at = nowIso(next);
      this.update((s) => {
        s.nextRunAt = at;
      });
      const woke = await this.waitUntil(next, signal);
      if (signal.aborted) return;
      let only: Set<string> | null = null;
      if (woke) {
        only = this.pending;
        this.pending = null;
      }
      await this.check(signal, only);
      // A check of some kinds only (a list just added) leaves the next one as it was
      if (!only || only.size >= CHECKS.length) next = this.nextRun(this.now());
    }
  }

  /** Whether the stored results of a kind come from an older shape of the check (see FORMAT). */
  private async outdated(kind: string) {
    try {
      const groups = await this.store.gapGroups(kind);
      return groups.some((g) => {
        try {
          const f = JSON.parse(g.data) as { format?: number; status?: string };
          return f.status === STATUS_OK && (f.format ?? 0) < FORMAT;
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
  }

  /**
   * Runs the checks of these kinds (every kind if null) and stores the results. Each check keeps
   * its last results if it fails, the others go on.
   */
  check(signal: AbortSignal, kinds: Set<string> | null = null): Promise<void> {
    const run = this.chain.then(() => this.checkNow(signal, kinds));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async checkNow(signal: AbortSignal, kinds: Set<string> | null) {
    this.update((s) => Object.assign(s, { running: true, phase: '', done: 0, total: 0 }));
    this.imdb = new Map();
    this.airedCache = new Map();
    this.uploadsCache = null;
    for (const ch of CHECKS) {
      if (kinds && !kinds.has(ch.kind)) continue;
      try {
        const res = await ch.run(this, signal);
        if (res) {
          this.results.set(ch.kind, res);
          this.log.info({ result: res }, `Check of ${ch.name}`);
        }
        this.errs.delete(ch.kind);
      } catch (err) {
        if (!signal.aborted) {
          this.log.warn({ err: msg(err) }, `Check of ${ch.name}`);
          this.errs.set(ch.kind, msg(err));
        }
      }
      if (signal.aborted) break;
    }
    this.uploadsCache = null;
    const results = CHECKS.map((c) => this.results.get(c.kind)).filter(Boolean);
    const errs = CHECKS.map((c) => this.errs.get(c.kind)).filter(Boolean);
    const ts = nowIso(this.now());
    this.update((s) =>
      Object.assign(s, {
        // Asked for while this one ran: it runs next
        running: this.pending !== null && this.pending.size > 0,
        lastRunAt: ts,
        lastResult: results.join(' · '),
        lastError: errs.join('; '),
        phase: '',
      })
    );
  }

  private uploads(signal: AbortSignal) {
    this.uploadsCache ??= this.uploadsSource(signal);
    return this.uploadsCache;
  }

  /** Stores the groups of a check of a kind, and counts the parts missing and the groups that cannot be checked. */
  private async save(kind: string, groups: Group[]): Promise<[number, number]> {
    const ts = nowIso(this.now());
    let missing = 0;
    let unverifiable = 0;
    const rows: StoredGroup[] = groups.map((g) => {
      g.checkedAt = ts;
      missing += g.missing;
      if (g.status === STATUS_UNVERIFIABLE) unverifiable++;
      return { key: g.key, title: g.title, missing: g.missing, data: JSON.stringify(stored(g)), checkedAt: ts };
    });
    await this.store.saveGapGroups(kind, rows, ts);
    return [missing, unverifiable];
  }

  private progress(phase: string, total: number) {
    this.update((s) => Object.assign(s, { phase, done: 0, total }));
  }

  private advance(done: number) {
    this.update((s) => {
      s.done = done;
    });
  }

  /** The name the tracker's API key belongs to, asked once. */
  private async user(signal: AbortSignal) {
    if (!this.username) {
      try {
        this.username = await withRetry(() => this.tracker.username(signal), signal);
      } catch (err) {
        throw new Error(`username on the tracker: ${msg(err)}`);
      }
    }
    return this.username;
  }

  private ref(id: number, name: string, link: string, q: Quality, mine: boolean, part?: EpisodePart): Ref {
    return { id, name, url: link || (this.site ? `${this.site}/torrents/${id}` : ''), quality: q.label, mine, ...(part ? { part } : {}) };
  }

  /** The episodes out of these seasons of a series, which single episodes must hold together; undefined for no season. */
  private async aired(id: number, seasons: Iterable<number>, signal: AbortSignal): Promise<Record<number, number[]> | undefined> {
    const today = ymd(this.now());
    const out: Record<number, number[]> = {};
    for (const season of new Set(seasons)) {
      const key = `${id}/${season}`;
      let eps = this.airedCache.get(key);
      if (!eps) {
        try {
          const all = (await orNull(() => withRetry(() => this.tmdb.season(id, season, signal), signal))) ?? [];
          // Without a date on any of them, those it lists
          eps = (all.some((e) => e.air_date) ? all.filter((e) => outOn(e.air_date, today)) : all).map((e) => e.episode_number);
        } catch (err) {
          throw new Error(`season ${season} of series ${id} on TMDB: ${msg(err)}`);
        }
        this.airedCache.set(key, eps);
      }
      out[season] = eps;
    }
    return Object.keys(out).length ? out : undefined;
  }

  private mineRef(u: TrackerUpload) {
    return this.ref(u.id, u.name, u.detailsLink, qualityOf(u.name, u.type, u.resolution), true);
  }

  // Series

  /**
   * For every series the user uploaded a season pack or an episode of: which seasons are missing in
   * each quality they uploaded it in, and whether others uploaded them. A season is there with a
   * pack, or with every episode out one by one (issue #252).
   */
  async checkSeries(signal: AbortSignal): Promise<string> {
    const ups = await this.uploads(signal);
    const unverifiable: Group[] = [];
    const unknown = new Map<string, Group>();
    const byTmdb = await this.mySeries(ups, signal, (key, note, u) => {
      let g = unknown.get(key);
      if (!g) {
        g = newGroup({ kind: KIND_SERIES, key, title: displayTitle(u.name), tvdbId: u.tvdbId, status: STATUS_UNVERIFIABLE, note });
        unknown.set(key, g);
        unverifiable.push(g);
      }
      g.mine.push(this.mineRef(u));
    });

    const ids = sortedKeys(byTmdb);
    this.progress('series', ids.length);
    const groups: Group[] = [];
    for (const [i, id] of ids.entries()) {
      groups.push(await this.series(id, byTmdb.get(id)!, signal));
      this.advance(i + 1);
    }
    groups.push(...unverifiable);

    const [missing, unver] = await this.save(KIND_SERIES, groups);
    let res = `${groups.length} series, ${missing} missing ${plural(missing, 'season', 'seasons')}`;
    if (unver === 1) res += ", 1 that can't be checked";
    else if (unver > 1) res += `, ${unver} that can't be checked`;
    return res;
  }

  /** Sorts the user's season packs and episodes by series on TMDB, found from the TVDB id when the tracker lacks it; the others go to unknown, with the reason. */
  private async mySeries(
    ups: TrackerUpload[],
    signal: AbortSignal,
    unknown: ((key: string, note: string, u: SeriesUpload) => void) | null
  ): Promise<Map<number, SeriesUpload[]>> {
    const byTmdb = new Map<number, SeriesUpload[]>();
    const tvdbCache = new Map<number, number>();
    for (const u of ups) {
      const su = seriesUpload(u);
      if (!su) continue;
      let id = u.tmdbId;
      if (id === 0 && u.tvdbId !== 0) {
        let found = tvdbCache.get(u.tvdbId);
        if (found === undefined) {
          try {
            found = await orZero(() => withRetry(() => this.tmdb.findTvByTvdb(u.tvdbId, signal), signal));
          } catch (err) {
            throw new Error(`TMDB lookup of TVDB id ${u.tvdbId}: ${msg(err)}`);
          }
          tvdbCache.set(u.tvdbId, found);
        }
        id = found;
      }
      if (id !== 0) {
        byTmdb.set(id, [...(byTmdb.get(id) ?? []), su]);
        continue;
      }
      if (!unknown) continue;
      if (u.tvdbId !== 0) unknown(`tvdb:${u.tvdbId}`, `the TVDB id ${u.tvdbId} matches no series on TMDB`, su);
      else unknown(`title:${releaseTitle(u.name)}`, 'no TMDB or TVDB id on the tracker', su);
    }
    return byTmdb;
  }

  /** One series: its seasons on TMDB, its packs and episodes on the tracker. */
  private async series(id: number, mine: SeriesUpload[], signal: AbortSignal): Promise<Group> {
    const g = newGroup({
      kind: KIND_SERIES,
      key: `tmdb:${id}`,
      tmdbId: id,
      title: displayTitle(mine[0].name),
      searchUrl: `${this.site}/torrents?${new URLSearchParams({ tmdbId: String(id) })}`,
    });
    for (const u of mine) {
      if (u.tvdbId !== 0) g.tvdbId = u.tvdbId;
      g.mine.push(this.mineRef(u));
    }

    let show;
    try {
      show = await orNull(() => withRetry(() => this.tmdb.tv(id, signal), signal));
    } catch (err) {
      throw new Error(`series ${id} on TMDB: ${msg(err)}`);
    }
    if (!show) {
      g.status = STATUS_UNVERIFIABLE;
      g.note = `series with TMDB id ${id} not found on TMDB`;
      return g;
    }
    if (show.name) g.title = show.name;
    g.year = yearOf(show.first_air_date);
    const today = ymd(this.now());
    for (const s of show.seasons ?? []) {
      if (s.season_number > 0 && outOn(s.air_date, today)) {
        g.units.push({
          number: s.season_number,
          name: s.name || `Season ${s.season_number}`,
          airDate: s.air_date ?? '',
          episodes: s.episode_count ?? 0,
          versions: [],
          id: 0,
        });
      }
    }
    g.units.sort((a, b) => a.number - b.number);
    if (g.units.length === 0) {
      g.status = STATUS_UNVERIFIABLE;
      g.note = 'no season out yet according to TMDB';
      return g;
    }

    const user = await this.user(signal);
    let listed: TrackerTorrent[];
    try {
      listed = await withRetry(() => this.tracker.byTmdb(id, user, signal), signal);
    } catch (err) {
      throw new Error(`torrents of series ${id} on the tracker: ${msg(err)}`);
    }

    // TMDB numbers movies and series separately: keep the torrents in the categories of the user's uploads of the series
    const cats = new Set(mine.map((u) => u.category.trim().toLowerCase()).filter(Boolean));
    const myIds = new Set(mine.map((u) => u.id));
    const items: Item[] = [];
    const seen = new Set<number>();
    for (const t of listed) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const isMine = myIds.has(t.id);
      if (!isMine && cats.size > 0 && !cats.has(t.category.trim().toLowerCase())) continue;
      const h = heldOf(t.name);
      if (!h) continue; // no season in the name
      const q = qualityOf(t.name, t.type, t.resolution, t.mediaInfo);
      items.push({ ref: this.ref(t.id, t.name, t.detailsLink, q, isMine, h.part), quality: q, units: covered(h, t.createdAt, g.units) });
    }
    // The user's uploads the search did not return (just uploaded, or a different TMDB id on the tracker)
    for (const u of mine) {
      if (seen.has(u.id)) continue;
      const q = qualityOf(u.name, u.type, u.resolution);
      items.push({ ref: this.ref(u.id, u.name, u.detailsLink, q, true, u.part), quality: q, units: covered(u, u.createdAt, g.units) });
    }
    for (const u of g.units) {
      const aired = await this.aired(id, items.some((it) => it.ref.part?.season === u.number) ? [u.number] : [], signal);
      if (aired) u.aired = aired;
    }
    fillMineQuality(g, items);
    buildRows(g, items);
    return g;
  }

  // Sagas

  /**
   * For every saga (TMDB collection) the user uploaded at least a film of: which films are missing
   * in each quality they uploaded the saga in, and whether others uploaded them.
   */
  async checkSagas(signal: AbortSignal): Promise<string> {
    const ups = await this.uploads(signal);
    const unverifiable: Group[] = [];
    const unknown = new Map<string, Group>();
    const addUnknown = (key: string, title: string, note: string, u: TrackerUpload) => {
      let g = unknown.get(key);
      if (!g) {
        g = newGroup({ kind: KIND_SAGA, key, title, status: STATUS_UNVERIFIABLE, note });
        unknown.set(key, g);
        unverifiable.push(g);
      }
      g.mine.push(this.mineRef(u));
    };
    const byMovie = await this.myMovies(ups, signal, addUnknown);

    // The saga of every film, from TMDB
    const movieIds = sortedKeys(byMovie);
    this.progress('movies', movieIds.length);
    const bySaga = new Map<number, MovieUpload[]>();
    const sagaNames = new Map<number, string>();
    for (const [i, id] of movieIds.entries()) {
      let m: Movie | null;
      try {
        m = await orNull(() => withRetry(() => this.tmdb.movie(id, signal), signal));
      } catch (err) {
        throw new Error(`film ${id} on TMDB: ${msg(err)}`);
      }
      if (!m) {
        for (const u of byMovie.get(id)!) addUnknown(`tmdb:${id}`, displayTitle(u.name), `film with TMDB id ${id} not found on TMDB`, u);
      } else if (m.belongs_to_collection?.id) {
        const sagaId = m.belongs_to_collection.id;
        sagaNames.set(sagaId, m.belongs_to_collection.name ?? '');
        const movie = { id: m.id || id, title: m.title ?? '', release_date: m.release_date ?? '' };
        for (const u of byMovie.get(id)!) bySaga.set(sagaId, [...(bySaga.get(sagaId) ?? []), { ...u, movie }]);
      }
      this.advance(i + 1);
    }

    const sagaIds = sortedKeys(bySaga);
    this.progress('sagas', sagaIds.length);
    const groups: Group[] = [];
    for (const [i, id] of sagaIds.entries()) {
      groups.push(await this.saga(id, sagaNames.get(id) ?? '', bySaga.get(id)!, signal));
      this.advance(i + 1);
    }
    groups.push(...unverifiable);

    const [missing, unver] = await this.save(KIND_SAGA, groups);
    const sagas = groups.length - unver;
    let res = `${sagas} ${plural(sagas, 'saga', 'sagas')}, ${missing} missing ${plural(missing, 'film', 'films')}`;
    if (unver === 1) res += ", 1 film that can't be checked";
    else if (unver > 1) res += `, ${unver} films that can't be checked`;
    return res;
  }

  /** One saga: its films on TMDB, their torrents on the tracker. */
  private async saga(id: number, name: string, mine: MovieUpload[], signal: AbortSignal): Promise<Group> {
    const g = newGroup({
      kind: KIND_SAGA,
      key: `collection:${id}`,
      tmdbId: id,
      title: name || displayTitle(mine[0].name),
      searchUrl: `${this.site}/torrents?${new URLSearchParams({ collectionId: String(id) })}`,
    });
    const myMovies = new Map<number, MovieUpload['movie']>();
    for (const u of mine) {
      myMovies.set(u.movie.id, u.movie);
      g.mine.push(this.mineRef(u));
    }

    let col;
    try {
      col = await orNull(() => withRetry(() => this.tmdb.collection(id, signal), signal));
    } catch (err) {
      throw new Error(`saga ${id} on TMDB: ${msg(err)}`);
    }
    if (!col) {
      g.status = STATUS_UNVERIFIABLE;
      g.note = `saga with TMDB id ${id} not found on TMDB`;
      return g;
    }
    if (col.name) g.title = col.name;

    // The films already out, and the user's even if TMDB does not list them in the saga or as out, in order of release
    const today = ymd(this.now());
    const known = new Set<number>();
    const parts: Part[] = [];
    for (const p of col.parts) {
      if (!p.id || known.has(p.id)) continue;
      known.add(p.id);
      if (myMovies.has(p.id) || outOn(p.release_date, today)) parts.push(p);
    }
    for (const [mid, m] of myMovies) {
      if (!known.has(mid)) {
        known.add(mid);
        parts.push({ id: mid, title: m.title, release_date: m.release_date });
      }
    }
    parts.sort((a, b) => {
      const x = a.release_date ?? '';
      const y = b.release_date ?? '';
      if ((x === '') !== (y === '')) return x === '' ? 1 : -1;
      if (x !== y) return x < y ? -1 : 1;
      return a.id - b.id;
    });
    const unitOf = new Map<number, number>();
    parts.forEach((p, i) => {
      g.units.push({ number: i + 1, name: p.title || `Film ${p.id}`, airDate: p.release_date ?? '', episodes: 0, tmdbId: p.id, versions: [], id: 0 });
      unitOf.set(p.id, i + 1);
    });
    if (parts.length > 0) g.year = yearOf(parts[0].release_date);

    const listed = await this.sagaTorrents(id, g.units, known, signal);
    this.fillMovies(g, unitOf, listed, mine);
    return g;
  }

  /** Sorts the user's films by TMDB id, found from the IMDb id when the tracker lacks it; the others go to unknown, with the reason. */
  private async myMovies(
    ups: TrackerUpload[],
    signal: AbortSignal,
    unknown: ((key: string, title: string, note: string, u: TrackerUpload) => void) | null
  ): Promise<Map<number, TrackerUpload[]>> {
    const byMovie = new Map<number, TrackerUpload[]>();
    for (const u of ups) {
      if (!isMovie(u.category, u.name, u.tvdbId)) continue;
      let id = u.tmdbId;
      if (id === 0 && u.imdbId !== 0) id = await this.fromImdb(u.imdbId, signal);
      if (id !== 0) {
        byMovie.set(id, [...(byMovie.get(id) ?? []), u]);
        continue;
      }
      if (!unknown) continue;
      if (u.imdbId !== 0) {
        unknown(`imdb:${u.imdbId}`, displayTitle(u.name), `the IMDb id tt${String(u.imdbId).padStart(7, '0')} matches no film on TMDB`, u);
      } else {
        unknown(`title:${releaseTitle(u.name)}`, displayTitle(u.name), 'no TMDB or IMDb id on the tracker', u);
      }
    }
    return byMovie;
  }

  /** The TMDB id of the film with this IMDb id, 0 if none: asked to TMDB once per check. */
  private async fromImdb(imdbId: number, signal: AbortSignal): Promise<number> {
    const known = this.imdb.get(imdbId);
    if (known !== undefined) return known;
    let found: number;
    try {
      found = await orZero(() => withRetry(() => this.tmdb.findMovieByImdb(imdbId, signal), signal));
    } catch (err) {
      throw new Error(`TMDB lookup of IMDb id tt${String(imdbId).padStart(7, '0')}: ${msg(err)}`);
    }
    this.imdb.set(imdbId, found);
    return found;
  }

  /**
   * The grid of a group of films (a saga, a list) from the tracker's torrents of its films and the
   * user's uploads of them; unitOf numbers the films by TMDB id.
   */
  private fillMovies(g: Group, unitOf: Map<number, number>, listed: TrackerTorrent[], mine: MovieUpload[]) {
    const myIds = new Set(mine.map((u) => u.id));
    const items: Item[] = [];
    const seen = new Set<number>();
    for (const t of listed) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const isMine = myIds.has(t.id);
      const n = unitOf.get(t.tmdbId);
      if (n === undefined) continue; // a film of the saga not out yet
      // TMDB numbers films and series separately: only films count
      if (!isMine && (!movieCategory(t.category) || episodic(t.name))) continue;
      const q = qualityOf(t.name, t.type, t.resolution, t.mediaInfo);
      items.push({ ref: this.ref(t.id, t.name, t.detailsLink, q, isMine), quality: q, units: new Set([n]) });
    }
    // The user's uploads the search did not return
    for (const u of mine) {
      if (seen.has(u.id)) continue;
      const q = qualityOf(u.name, u.type, u.resolution);
      items.push({ ref: this.ref(u.id, u.name, u.detailsLink, q, true), quality: q, units: new Set([unitOf.get(u.movie.id) ?? 0]) });
    }
    fillMineQuality(g, items);
    buildRows(g, items);
  }

  /**
   * The tracker's torrents of the films of a saga: one search by saga or, if the tracker gives
   * nothing for it (or does not know the filter), one search per film. known is every film of the saga.
   */
  private async sagaTorrents(id: number, units: Unit[], known: Set<number>, signal: AbortSignal): Promise<TrackerTorrent[]> {
    const user = await this.user(signal);
    const check = (page: TrackerTorrent[]) => {
      if (page.some((t) => !known.has(t.tmdbId))) throw new NoCollectionFilterError();
    };
    let listed: TrackerTorrent[] = [];
    try {
      listed = await withRetry(() => this.tracker.byCollection(id, user, check, signal), signal);
    } catch (err) {
      if (!(err instanceof NoCollectionFilterError)) throw new Error(`torrents of saga ${id} on the tracker: ${msg(err)}`);
      this.log.debug({ saga: id }, 'Search by saga ignored by the tracker, searching film by film');
      listed = [];
    }
    if (listed.length > 0) return listed;
    for (const u of units) {
      let ts: TrackerTorrent[];
      try {
        ts = await withRetry(() => this.tracker.byTmdb(u.tmdbId!, user, signal), signal);
      } catch (err) {
        throw new Error(`torrents of film ${u.tmdbId} on the tracker: ${msg(err)}`);
      }
      for (const t of ts) listed.push({ ...t, tmdbId: u.tmdbId! }); // what the search asked for
    }
    return listed;
  }

  // Lists

  /**
   * For every list of films the user follows (a universe, a studio: added by hand, from MDBList):
   * which films are missing in each quality they uploaded some of the list in, and whether others
   * uploaded them. A list is shown even if the user has none of its films. Without an MDBList key
   * the lists are not checked.
   */
  async checkLists(signal: AbortSignal): Promise<string> {
    if (!this.mdblist) return '';
    const lists = (await this.store.gapLists()).filter((l) => l.mediatype !== 'show');
    const ups = await this.uploads(signal);
    const byMovie = await this.myMovies(ups, signal, null);

    // A film in several lists is read once
    const movies = new Map<number, MovieUpload['movie']>();
    const torrents = new Map<number, TrackerTorrent[]>();
    this.progress('lists', lists.length);
    const groups: Group[] = [];
    for (const [i, l] of lists.entries()) {
      groups.push(await this.list(l, byMovie, movies, torrents, signal));
      this.advance(i + 1);
    }

    // Leave out the lists removed while this check ran
    const still = new Set((await this.store.gapLists()).map(listKey));
    const kept = groups.filter((g) => still.has(g.key));
    const [missing, unver] = await this.save(KIND_LIST, kept);
    const n = kept.length - unver;
    let res = `${n} ${plural(n, 'collection', 'collections')}, ${missing} missing ${plural(missing, 'film', 'films')}`;
    if (unver === 1) res += ', 1 list not found';
    else if (unver > 1) res += `, ${unver} lists not found`;
    return res;
  }

  /** One list: its films on MDBList and TMDB, their torrents on the tracker. */
  private async list(
    l: GapList,
    mine: Map<number, TrackerUpload[]>,
    movies: Map<number, MovieUpload['movie']>,
    torrents: Map<number, TrackerTorrent[]>,
    signal: AbortSignal
  ): Promise<Group> {
    const g = newGroup({ kind: KIND_LIST, key: listKey(l), title: l.title || l.path, sourceUrl: listPageUrl(l.path) });
    let items;
    try {
      items = await this.mdblist!.items(l.path, 'movie', signal);
    } catch (err) {
      if (err instanceof ListNotFoundError) {
        g.status = STATUS_UNVERIFIABLE;
        g.note = 'list not found on MDBList: was it deleted or made private?';
        return g;
      }
      throw new Error(`list ${l.path} on MDBList: ${msg(err)}`);
    }

    // The films already out, and the user's even if TMDB does not have them as out, in the order of the list
    const today = ymd(this.now());
    const unitOf = new Map<number, number>();
    const myUploads: MovieUpload[] = [];
    for (const it of items) {
      let id = it.tmdbId;
      const imdb = imdbNumber(it.imdbId);
      if (id === 0 && imdb !== 0) id = await this.fromImdb(imdb, signal);
      if (id === 0 || unitOf.has(id)) continue;
      let m = movies.get(id);
      if (!m) {
        let found: Movie | null;
        try {
          found = await orNull(() => withRetry(() => this.tmdb.movie(id, signal), signal));
        } catch (err) {
          throw new Error(`film ${id} on TMDB: ${msg(err)}`);
        }
        m = { id, title: found?.title || it.title, release_date: found?.release_date ?? '' };
        movies.set(id, m);
      }
      const ups = mine.get(id) ?? [];
      if (ups.length === 0 && !outOn(m.release_date, today)) continue;
      g.units.push({ number: g.units.length + 1, name: m.title || `Film ${id}`, airDate: m.release_date, episodes: 0, tmdbId: id, versions: [], id: 0 });
      unitOf.set(id, g.units.length);
      const y = yearOf(m.release_date);
      if (y && (g.year === '' || y < g.year)) g.year = y;
      for (const u of ups) {
        myUploads.push({ ...u, movie: m });
        g.mine.push(this.mineRef(u));
      }
    }

    // The tracker searches by saga, not by list: one search per film
    const user = await this.user(signal);
    const listed: TrackerTorrent[] = [];
    for (const u of g.units) {
      let ts = torrents.get(u.tmdbId!);
      if (!ts) {
        try {
          ts = await withRetry(() => this.tracker.byTmdb(u.tmdbId!, user, signal), signal);
        } catch (err) {
          throw new Error(`torrents of film ${u.tmdbId} on the tracker: ${msg(err)}`);
        }
        ts = ts.map((t) => ({ ...t, tmdbId: u.tmdbId! })); // what the search asked for
        torrents.set(u.tmdbId!, ts);
      }
      listed.push(...ts);
    }
    this.fillMovies(g, unitOf, listed, myUploads);
    return g;
  }

  // Lists of series (issue #229)

  /**
   * For every list of series the user follows: which series are missing, a series counting as there
   * when the season packs and the episodes of a quality hold every season out. A list is shown even if the user has
   * none of its series. Without an MDBList key the lists are not checked.
   */
  async checkSeriesLists(signal: AbortSignal): Promise<string> {
    if (!this.mdblist) return '';
    const lists = (await this.store.gapLists()).filter((l) => l.mediatype === 'show');
    if (lists.length === 0) {
      await this.save(KIND_SERIES_LIST, []);
      return '';
    }
    const ups = await this.uploads(signal);
    const bySeries = await this.mySeries(ups, signal, null);

    // A series in several lists is read once
    const shows = new Map<number, { unit: Unit; dates: Map<number, string> } | null>();
    const torrents = new Map<number, TrackerTorrent[]>();
    this.progress('series lists', lists.length);
    const groups: Group[] = [];
    for (const [i, l] of lists.entries()) {
      groups.push(await this.seriesList(l, bySeries, shows, torrents, signal));
      this.advance(i + 1);
    }

    const still = new Set((await this.store.gapLists()).filter((l) => l.mediatype === 'show').map(listKey));
    const kept = groups.filter((g) => still.has(g.key));
    const [missing, unver] = await this.save(KIND_SERIES_LIST, kept);
    const n = kept.length - unver;
    let res = `${n} ${plural(n, 'collection of series', 'collections of series')}, ${missing} missing series`;
    if (unver === 1) res += ', 1 list not found';
    else if (unver > 1) res += `, ${unver} lists not found`;
    return res;
  }

  /** One list of series: its series on MDBList and TMDB, their season packs and episodes on the tracker. */
  private async seriesList(
    l: GapList,
    mine: Map<number, SeriesUpload[]>,
    shows: Map<number, { unit: Unit; dates: Map<number, string> } | null>,
    torrents: Map<number, TrackerTorrent[]>,
    signal: AbortSignal
  ): Promise<Group> {
    const g = newGroup({ kind: KIND_SERIES_LIST, key: listKey(l), title: l.title || l.path, sourceUrl: listPageUrl(l.path) });
    let items;
    try {
      items = await this.mdblist!.items(l.path, 'show', signal);
    } catch (err) {
      if (err instanceof ListNotFoundError) {
        g.status = STATUS_UNVERIFIABLE;
        g.note = 'list not found on MDBList: was it deleted or made private?';
        return g;
      }
      throw new Error(`list ${l.path} on MDBList: ${msg(err)}`);
    }

    // The series with a season out, in the order of the list
    const today = ymd(this.now());
    const seen = new Set<number>();
    const myUploads = new Map<number, SeriesUpload[]>();
    const seasonDates = new Map<number, Map<number, string>>();
    for (const it of items) {
      const id = it.tmdbId;
      if (id === 0 || seen.has(id)) continue;
      seen.add(id);
      let show = shows.get(id);
      if (show === undefined) {
        let found;
        try {
          found = await orNull(() => withRetry(() => this.tmdb.tv(id, signal), signal));
        } catch (err) {
          throw new Error(`series ${id} on TMDB: ${msg(err)}`);
        }
        const out = (found?.seasons ?? []).filter((x) => x.season_number > 0 && outOn(x.air_date, today));
        const dates = new Map(out.map((x) => [x.season_number, x.air_date ?? ''] as [number, string]));
        const seasons = [...dates.keys()].sort((a, b) => a - b);
        show = found && seasons.length
          ? { unit: { number: 0, name: found.name || it.title || `Series ${id}`, airDate: found.first_air_date ?? '', episodes: 0, tmdbId: id, seasons, versions: [], id: 0 }, dates }
          : null;
        shows.set(id, show);
      }
      if (!show) continue;
      const number = g.units.length + 1;
      g.units.push({ ...show.unit, number, seasons: [...show.unit.seasons!], versions: [] });
      seasonDates.set(number, show.dates);
      const y = yearOf(show.unit.airDate);
      if (y && (g.year === '' || y < g.year)) g.year = y;
      const ups = mine.get(id) ?? [];
      if (ups.length) myUploads.set(number, ups);
      for (const u of ups) g.mine.push(this.mineRef(u));
    }

    // One search per series
    const user = await this.user(signal);
    const items2: Item[] = [];
    for (const u of g.units) {
      let ts = torrents.get(u.tmdbId!);
      if (!ts) {
        try {
          ts = await withRetry(() => this.tracker.byTmdb(u.tmdbId!, user, signal), signal);
        } catch (err) {
          throw new Error(`torrents of series ${u.tmdbId} on the tracker: ${msg(err)}`);
        }
        torrents.set(u.tmdbId!, ts);
      }
      const ups = myUploads.get(u.number) ?? [];
      const myIds = new Set(ups.map((x) => x.id));
      const seenT = new Set<number>();
      for (const t of ts) {
        if (seenT.has(t.id)) continue;
        seenT.add(t.id);
        const isMine = myIds.has(t.id);
        // TMDB numbers films and series separately: only series count
        if (!isMine && movieCategory(t.category)) continue;
        const h = heldOf(t.name);
        if (!h) continue; // no season in the name
        const q = qualityOf(t.name, t.type, t.resolution, t.mediaInfo);
        items2.push({ ref: this.ref(t.id, t.name, t.detailsLink, q, isMine, h.part), quality: q, units: new Set([u.number]), seasons: h.pack ? seasonsOf(h.pack, t.createdAt, seasonDates.get(u.number)!) : undefined });
      }
      // The user's uploads the search did not return
      for (const x of ups) {
        if (seenT.has(x.id)) continue;
        const q = qualityOf(x.name, x.type, x.resolution);
        items2.push({ ref: this.ref(x.id, x.name, x.detailsLink, q, true, x.part), quality: q, units: new Set([u.number]), seasons: x.pack ? seasonsOf(x.pack, x.createdAt, seasonDates.get(u.number)!) : undefined });
      }
      const inParts = items2.filter((it) => it.units.has(u.number) && it.ref.part).map((it) => it.ref.part!.season);
      const aired = await this.aired(u.tmdbId!, inParts.filter((n) => u.seasons!.includes(n)), signal);
      if (aired) u.aired = aired;
    }
    fillMineQuality(g, items2);
    buildRows(g, items2);
    return g;
  }
}

/** The quality of the user's uploads is the one the search gave (with the languages of the media info). */
const fillMineQuality = (g: Group, items: Item[]) => {
  for (const m of g.mine) {
    for (const it of items) if (it.ref.id === m.id) m.quality = it.quality.label;
  }
};

/** A group as stored: without what is set when read. */
export const stored = (g: Group) => {
  const { hidden: _h, completed: _c, threshold: _t, customThreshold: _ct, parts: _p, partTotals: _pt, stale: _s, ...rest } = g;
  return rest;
};
