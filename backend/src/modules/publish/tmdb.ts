/**
 * The Movie Database for the publishing module: series with their seasons, films with their saga,
 * sagas with their films (issue #205). Ported from bookrr's internal/tmdb. The key is TMDB_API_KEY,
 * the same of the ripper: a v3 API key or a v4 read access token.
 */
import { NotFoundError, Pacer, RateLimitError, networkError, requestSignal, retryAfter } from './http.js';

export class TmdbNotFoundError extends NotFoundError {
  constructor() {
    super('not found on TMDB');
  }
}

/** A season of a series; specials are season 0. */
export interface Season {
  season_number: number;
  name: string;
  air_date: string | null; // "2019-04-14", empty when unknown
  episode_count: number;
}

export interface Show {
  id: number;
  name: string;
  original_name: string;
  first_air_date: string;
  status: string;
  poster_path: string | null;
  seasons: Season[];
}

export interface Movie {
  id: number;
  title: string;
  original_title: string;
  release_date: string;
  imdb_id: string | null; // "tt0133093"
  poster_path: string | null;
  belongs_to_collection: { id: number; name: string } | null;
}

/** A series as a search finds it. */
export type FoundShow = Pick<Show, 'id' | 'name' | 'original_name' | 'first_air_date' | 'poster_path'>;

/** An episode of a season. */
export interface Episode {
  episode_number: number;
  name: string;
  air_date: string | null;
}

/** A film of a saga. */
export interface Part {
  id: number;
  title: string;
  release_date: string; // "2001-12-19", empty when unknown
}

/** A saga: its films, in no set order. */
export interface Collection {
  id: number;
  name: string;
  parts: Part[];
}

/** Whether something dated (a season, a film) was out on day (YYYY-MM-DD). */
export const outOn = (date: string | null | undefined, day: string) => Boolean(date) && date! <= day;

/** The year of a date, "" if unknown. */
export const yearOf = (date: string | null | undefined) => (date && date.length >= 4 ? date.slice(0, 4) : '');

/** The number of a film's IMDb id (133093 for "tt0133093"), 0 if unknown. */
export const movieImdb = (m: Pick<Movie, 'imdb_id'>): number => {
  const n = Number((m.imdb_id ?? '').trim().toLowerCase().replace(/^tt/, ''));
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/** The page of a film or a series on TMDB. */
export const tmdbUrl = (kind: 'movie' | 'tv' | 'collection', id: number) => `https://www.themoviedb.org/${kind}/${id}`;

export const TMDB_URL = 'https://api.themoviedb.org/3';

export class TmdbClient {
  /** Well below TMDB's limits */
  pacer = new Pacer(100);

  constructor(private key: string, public baseUrl = TMDB_URL, public language = 'en-US') {
    this.key = key.trim();
  }

  /** A series with its seasons: GET /tv/{id}. */
  tv(id: number, signal?: AbortSignal) {
    return this.get<Show>(`/tv/${id}`, { language: this.language }, signal);
  }

  /** The series with a title, the likeliest first: GET /search/tv. */
  async searchTv(query: string, year?: number | null, signal?: AbortSignal): Promise<FoundShow[]> {
    const params: Record<string, string> = { query, language: this.language, include_adult: 'false' };
    if (year) params.first_air_date_year = String(year);
    return (await this.get<{ results?: FoundShow[] }>('/search/tv', params, signal)).results ?? [];
  }

  /** The episodes of a season: GET /tv/{id}/season/{n}. */
  async season(id: number, season: number, signal?: AbortSignal): Promise<Episode[]> {
    return (await this.get<{ episodes?: Episode[] }>(`/tv/${id}/season/${season}`, { language: this.language }, signal)).episodes ?? [];
  }

  /** The TMDB id of the series with this TheTVDB id. */
  async findTvByTvdb(tvdbId: number, signal?: AbortSignal): Promise<number> {
    const res = await this.get<{ tv_results?: { id: number }[] }>(`/find/${tvdbId}`, { external_source: 'tvdb_id' }, signal);
    const id = res.tv_results?.[0]?.id ?? 0;
    if (!id) throw new TmdbNotFoundError();
    return id;
  }

  /** A film: GET /movie/{id}. */
  movie(id: number, signal?: AbortSignal) {
    return this.get<Movie>(`/movie/${id}`, { language: this.language }, signal);
  }

  /** A saga with its films: GET /collection/{id}. */
  async collection(id: number, signal?: AbortSignal): Promise<Collection> {
    const c = await this.get<Collection>(`/collection/${id}`, { language: this.language }, signal);
    return { ...c, parts: c.parts ?? [] };
  }

  /** The TMDB id of the film with this IMDb id (the number of "tt0111161"). */
  async findMovieByImdb(imdbId: number, signal?: AbortSignal): Promise<number> {
    const res = await this.get<{ movie_results?: { id: number }[] }>(
      `/find/tt${String(imdbId).padStart(7, '0')}`,
      { external_source: 'imdb_id' },
      signal
    );
    const id = res.movie_results?.[0]?.id ?? 0;
    if (!id) throw new TmdbNotFoundError();
    return id;
  }

  /** Verifies the key: GET /configuration. */
  async check(signal?: AbortSignal): Promise<void> {
    await this.get('/configuration', {}, signal);
  }

  /** v4 read access tokens are JWTs, sent as a header; v3 keys go in the query. */
  private bearer() {
    return this.key.split('.').length === 3 && this.key.length > 60;
  }

  private async get<T>(path: string, query: Record<string, string>, signal?: AbortSignal): Promise<T> {
    await this.pacer.wait(signal);
    const url = new URL(this.baseUrl.replace(/\/+$/, '') + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    if (!this.bearer()) url.searchParams.set('api_key', this.key);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'wayfinderr', ...(this.bearer() ? { authorization: `Bearer ${this.key}` } : {}) },
        signal: requestSignal(30_000, signal),
      });
    } catch (err) {
      throw networkError('TMDB', err);
    }
    if (response.status === 429) throw new RateLimitError('TMDB', retryAfter(response.headers.get('retry-after'), 10_000));
    if (response.status === 404) throw new TmdbNotFoundError();
    if (response.status === 401) throw new Error('TMDB rejected the key: check TMDB_API_KEY');
    if (response.status !== 200) throw new Error(`TMDB answered HTTP ${response.status}`);
    try {
      return (await response.json()) as T;
    } catch {
      throw new Error('invalid TMDB response');
    }
  }
}
