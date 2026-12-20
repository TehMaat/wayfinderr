/**
 * The rounds of searches on Prowlarr (issue #206), run by the worker thread: once a day the films
 * whose last search is older than the recheck, slowly (the client spaces the searches out); the
 * films of the plan searched now when added or asked; the full discs of a film on demand. Ported
 * from bookrr's internal/prowlarr Finder.
 */
import type { TrackerUpload } from './unit3d.js';
import {
  bestOf,
  BestResolution,
  Disc,
  DISC_LIMIT,
  discsOf,
  dueFilms,
  filmKey,
  filmsOf,
  foundBetter,
  planFilm,
  PlanFilm,
  summary,
} from './best.js';
import { DEFAULT_MOVIE_LADDER, type Ladder, parseLadder } from './ladder.js';
import type { ProwlarrRelease } from './prowlarr.js';

export interface FinderStore {
  bestResolutions(): Promise<Map<string, BestResolution>>;
  saveBestResolution(b: BestResolution): Promise<void>;
  /** The films of the plan whose source is still to find (to do, or in progress). */
  sourcingPlan(): Promise<PlanFilm[]>;
}

/** The title of a film on TMDB, by TMDB id. */
export type TitleOf = (tmdbId: number, signal?: AbortSignal) => Promise<string>;

export interface Searcher {
  searchMovie(imdbId: number, tmdbId: number, limit?: number, signal?: AbortSignal): Promise<ProwlarrRelease[]>;
}

/** The state of the rounds, as the page shows it. */
export interface FinderState {
  running: boolean;
  lastRunAt: string | null;
  lastResult: string;
  lastError: string;
  nextRunAt: string | null;
  /** Progress of the running round: films searched out of those due. */
  done: number;
  total: number;
  /** How often each film is searched again, as "7d" or "36h". */
  recheck: string;
  /** The films of the plan being searched out of the rounds, by key. */
  searching: string[];
}

const DAY = 24 * 60 * 60_000;

/** A duration as "7d" or "36h"; null when it is not one. */
export const parseRecheck = (v: string): number | null => {
  const m = /^(\d+)\s*([dh])$/i.exec(v.trim());
  if (!m || Number(m[1]) <= 0) return null;
  return Number(m[1]) * (m[2].toLowerCase() === 'd' ? DAY : 60 * 60_000);
};

export const recheckLabel = (ms: number) => (ms % DAY === 0 ? `${ms / DAY}d` : `${Math.round(ms / (60 * 60_000))}h`);

export const today = (now: Date) => now.toISOString().slice(0, 10);

/** Whether a film of the plan is out on day (YYYY-MM-DD). */
export const released = (e: PlanFilm, day: string) => e.releaseDate !== '' && e.releaseDate <= day;

export class Finder {
  now: () => Date = () => new Date();
  /** The ladder of the films (issue #219): what counts, and in what order. */
  ladder: Ladder = parseLadder(DEFAULT_MOVIE_LADDER);
  private state: FinderState;
  private searching = new Set<string>();
  private round: Promise<unknown> = Promise.resolve();

  constructor(
    private store: FinderStore,
    private client: Searcher,
    private recheckMs: number,
    private onState: (s: FinderState) => void = () => undefined,
    /** Where the title of a film comes from, to show it (issue #221); null without a TMDB key. */
    private titleOf: TitleOf | null = null
  ) {
    this.state = { running: false, lastRunAt: null, lastResult: '', lastError: '', nextRunAt: null, done: 0, total: 0, recheck: recheckLabel(recheckMs), searching: [] };
  }

  getState(): FinderState {
    return { ...this.state, searching: [...this.searching] };
  }

  setNextRun(at: Date | null) {
    this.update({ nextRunAt: at ? at.toISOString() : null });
  }

  private update(change: Partial<FinderState>) {
    this.state = { ...this.state, ...change };
    this.onState(this.getState());
  }

  /** A round now: the films whose last search is older than the recheck, those never searched first. One round at a time. */
  check(uploads: TrackerUpload[], signal?: AbortSignal): Promise<void> {
    const run = this.round.then(() => this.checkNow(uploads, signal));
    this.round = run.catch(() => undefined);
    return run;
  }

  private async checkNow(uploads: TrackerUpload[], signal?: AbortSignal) {
    this.update({ running: true, done: 0, total: 0 });
    let result = '';
    let error = '';
    try {
      result = await this.rounds(uploads, signal, (r) => (result = r));
    } catch (err) {
      error = (err as Error).message;
    }
    this.update({ running: false, lastRunAt: this.now().toISOString(), lastResult: result, lastError: signal?.aborted ? '' : error });
  }

  // A failing search stops the round: the films left are searched in the next one
  private async rounds(uploads: TrackerUpload[], signal: AbortSignal | undefined, partial: (r: string) => void): Promise<string> {
    const prev = await this.store.bestResolutions();
    const plan = await this.store.sourcingPlan();
    const now = this.now();
    const all = filmsOf(uploads, this.ladder);
    const known = new Set(all.map((f) => f.key));
    // The titles known already: the one saved, else the plan's, so TMDB is asked once per film
    const titles = new Map([...prev.values()].filter((b) => b.title).map((b) => [b.film, b.title]));
    for (const e of plan) {
      const k = filmKey(e.tmdbId, e.imdbId);
      if (k && e.title && !titles.has(k)) titles.set(k, e.title);
    }
    // The films of the plan still to source, once out; those uploaded already are among the uploads
    for (const e of plan) {
      const fm = planFilm(e);
      if (fm.key && released(e, today(now)) && !known.has(fm.key)) {
        known.add(fm.key);
        all.push(fm);
      }
    }
    const due = dueFilms(all, prev, now, this.recheckMs, this.ladder);
    this.update({ total: due.length });
    let betterCount = 0;
    let planned = 0;
    for (const [i, fm] of due.entries()) {
      if (!fm.uploaded) planned++;
      partial(summary(i, betterCount, planned));
      const b = await this.search(fm.imdb, fm.tmdb, fm, signal, titles.get(fm.key) ?? '');
      if (fm.uploaded && foundBetter(fm, b, this.ladder)) betterCount++;
      this.update({ done: i + 1 });
    }
    return summary(due.length, betterCount, planned);
  }

  private async search(imdb: number, tmdb: number, fm: ReturnType<typeof planFilm>, signal?: AbortSignal, title = ''): Promise<BestResolution> {
    const found = await this.client.searchMovie(imdb, tmdb, 100, signal);
    const b = { ...bestOf(fm, found, this.now().toISOString(), this.ladder), title: title || (await this.tmdbTitle(tmdb, signal)) };
    await this.store.saveBestResolution(b);
    return b;
  }

  /** The film's title on TMDB, asked once per film; "" when it cannot be known (the page shows the release's instead). */
  private async tmdbTitle(tmdb: number, signal?: AbortSignal): Promise<string> {
    if (!tmdb || !this.titleOf) return '';
    try {
      return await this.titleOf(tmdb, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      return '';
    }
  }

  /**
   * Searches now films of the plan, one after the other, out of the rounds (the client keeps its
   * searches spaced out all the same). A failing search stops: the films left wait for a round.
   */
  async searchPlan(entries: PlanFilm[], signal?: AbortSignal): Promise<void> {
    const films = entries.map(planFilm).filter((f) => f.key);
    for (const f of films) this.searching.add(f.key);
    this.update({});
    try {
      for (const fm of films) {
        const e = entries.find((x) => filmKey(x.tmdbId, x.imdbId) === fm.key);
        await this.search(fm.imdb, fm.tmdb, fm, signal, e?.title ?? '');
        this.searching.delete(fm.key);
        this.update({});
      }
    } finally {
      for (const f of films) this.searching.delete(f.key);
      this.update({});
    }
  }

  /** Searches the full discs of a film of the plan, whether it is out or not. */
  async searchDiscs(e: PlanFilm, signal?: AbortSignal): Promise<Disc[]> {
    const fm = planFilm(e);
    return discsOf(fm, await this.client.searchMovie(fm.imdb, fm.tmdb, DISC_LIMIT, signal));
  }
}

export { filmKey };
