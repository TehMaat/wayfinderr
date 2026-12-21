/**
 * MDBList (mdblist.com): the lists the user follows (a universe, a studio, a filmography) beyond the
 * sagas of TMDB, of films or of series (issue #229). Ported from bookrr's internal/mdblist (issue #205).
 */
import { NotFoundError, Pacer, networkError, requestSignal } from './http.js';
import type { MediaType } from './store.js';

export class ListNotFoundError extends NotFoundError {
  constructor() {
    super('list not found on MDBList');
  }
}

/** The path of a list after "/lists/": "user/slug" or "user/external/123" (a list mirrored from elsewhere). */
const PATH_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/(?:external\/[0-9]+|[A-Za-z0-9][A-Za-z0-9._-]*)$/;

/**
 * The path of a list from its address on MDBList ("https://mdblist.com/lists/user/slug", "/json"
 * at the end too) or from the path itself ("user/slug"). Throws when it is neither.
 */
export const parseListUrl = (input: string): string => {
  let p = input.trim();
  if (p.includes('://')) {
    let url: URL;
    try {
      url = new URL(p);
    } catch {
      throw new Error(`"${input}" is not the address of an MDBList list`);
    }
    if (!url.hostname.toLowerCase().endsWith('mdblist.com')) throw new Error(`"${input}" is not the address of an MDBList list`);
    p = url.pathname;
  }
  p = p.replace(/^\/+|\/+$/g, '');
  if (p.startsWith('lists/')) p = p.slice('lists/'.length);
  if (p.endsWith('/json')) p = p.slice(0, -'/json'.length);
  if (!PATH_RE.test(p) || p.startsWith('official/')) {
    throw new Error(`"${input}" is not the address of an MDBList list (e.g. https://mdblist.com/lists/user/list-name)`);
  }
  return p;
};

/** The address of the list on the site. */
export const listPageUrl = (path: string) => `https://mdblist.com/lists/${path}`;

/** The list in the API: "lists/user/slug" or "external/lists/123". */
const apiPath = (path: string) => {
  const i = path.indexOf('/external/');
  return i > 0 ? `external/lists/${path.slice(i + '/external/'.length)}` : `lists/${path}`;
};

export interface MdbList {
  id: number;
  name: string;
  slug: string;
  items: number;
  user_name: string;
}

/** A film or a series of a list. */
export interface MdbItem {
  /** The film or the series on TMDB; 0 when MDBList does not know it */
  tmdbId: number;
  imdbId: string;
  title: string;
  mediatype: string;
  /** Position in the list */
  rank: number;
}

/** The number of an IMDb id ("tt0111161" → 111161), 0 if none. */
export const imdbNumber = (id: string | null | undefined): number => {
  const n = Number((id ?? '').trim().toLowerCase().replace(/^tt/, ''));
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/** The most items MDBList gives in one answer, and the most pages read. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

interface RawItem {
  id?: number | null;
  imdb_id?: string | null;
  title?: string;
  mediatype?: string;
  rank?: number;
}

const toItem = (r: RawItem): MdbItem => ({
  tmdbId: typeof r.id === 'number' ? r.id : 0,
  imdbId: r.imdb_id ?? '',
  title: r.title ?? '',
  mediatype: r.mediatype ?? '',
  rank: r.rank ?? 0,
});

/** An answer of items: {"movies": […], "shows": […]}, {"items": […]} or an array; the kind from the array when the item lacks it. */
const parseItems = (raw: unknown): MdbItem[] => {
  if (Array.isArray(raw)) return raw.map(toItem);
  if (raw && typeof raw === 'object') {
    const r = raw as { movies?: RawItem[]; shows?: RawItem[]; items?: RawItem[] };
    if (r.movies || r.shows) {
      return [
        ...(r.movies ?? []).map((x) => toItem({ mediatype: 'movie', ...x })),
        ...(r.shows ?? []).map((x) => toItem({ mediatype: 'show', ...x })),
      ];
    }
    return (r.items ?? []).map(toItem);
  }
  throw new Error('invalid MDBList response');
};

/** Whether an item is of a kind: one without a kind counts as a film, as MDBList lists were of films only. */
const isOf = (it: MdbItem, kind: MediaType) => (it.mediatype ? it.mediatype.toLowerCase() : 'movie') === kind;

export const MDBLIST_URL = 'https://api.mdblist.com';

export class MdbListClient {
  /** As MDBList asks of free accounts */
  pacer = new Pacer(1000);

  constructor(private key: string, public baseUrl = MDBLIST_URL) {
    this.key = key.trim();
  }

  /** Verifies the key and returns the name of its account: GET /user. */
  async user(signal?: AbortSignal): Promise<string> {
    const { body } = await this.get<{ username?: string; name?: string }>('user', {}, signal);
    return body.username || body.name || '';
  }

  /** The name and size of a list. */
  async list(path: string, signal?: AbortSignal): Promise<MdbList> {
    const { body } = await this.get<MdbList | MdbList[]>(apiPath(path), {}, signal);
    if (Array.isArray(body)) {
      if (body.length === 0) throw new ListNotFoundError();
      return body[0];
    }
    return body;
  }

  /** The films (or the series) of a list, in its order. */
  async items(path: string, kind: MediaType = 'movie', signal?: AbortSignal): Promise<MdbItem[]> {
    let itemsPath = `${apiPath(path)}/items/`;
    if (!itemsPath.startsWith('external/')) itemsPath += kind;
    const out: MdbItem[] = [];
    let read = 0;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new Error(`list too long (over ${MAX_PAGES * PAGE_SIZE} items)`);
      const { body, headers } = await this.get<unknown>(itemsPath, { limit: String(PAGE_SIZE), offset: String(read) }, signal);
      const items = parseItems(body);
      read += items.length;
      out.push(...items.filter((it) => isOf(it, kind)));
      if (items.length === 0 || (headers.get('x-has-more') ?? '').toLowerCase() !== 'true') break;
    }
    // In the order of the list; the films without a position last
    return out
      .map((it, i) => ({ it, i }))
      .sort((a, b) => {
        const x = a.it.rank;
        const y = b.it.rank;
        if ((x === 0) !== (y === 0)) return x === 0 ? 1 : -1;
        return x - y || a.i - b.i;
      })
      .map(({ it }) => it);
  }

  /** How many films and how many series a list holds, to tell what to follow it as (issue #229). */
  async counts(path: string, signal?: AbortSignal): Promise<{ movies: number; shows: number }> {
    const movies = await this.items(path, 'movie', signal);
    const shows = await this.items(path, 'show', signal);
    return { movies: movies.length, shows: shows.length };
  }

  private async get<T>(path: string, query: Record<string, string>, signal?: AbortSignal): Promise<{ body: T; headers: Headers }> {
    await this.pacer.wait(signal);
    const url = new URL(`${this.baseUrl.replace(/\/+$/, '')}/${path}`);
    for (const [k, v] of Object.entries({ ...query, apikey: this.key })) url.searchParams.set(k, v);
    let response: Response;
    try {
      response = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'wayfinderr' }, signal: requestSignal(30_000, signal) });
    } catch (err) {
      throw networkError('MDBList', err);
    }
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    // Errors come as {"response": false, "error": "…"}, with any status
    const fail = (parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}) as { response?: boolean; error?: string };
    if (response.status === 429) throw new Error('MDBList rate limit reached: try again later');
    if (response.status === 404) throw new ListNotFoundError();
    if (response.status === 401 || response.status === 403) throw new Error('MDBList rejected the key: check MDBLIST_API_KEY');
    if (response.status !== 200) {
      throw new Error(fail.error ? `MDBList answered HTTP ${response.status}: ${fail.error}` : `MDBList answered HTTP ${response.status}`);
    }
    if (fail.response === false) {
      if ((fail.error ?? '').toLowerCase().includes('not found')) throw new ListNotFoundError();
      throw new Error(`MDBList: ${fail.error}`);
    }
    if (parsed === undefined) throw new Error('invalid MDBList response');
    return { body: parsed as T, headers: response.headers };
  }
}
