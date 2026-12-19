/**
 * MDBList (mdblist.com): the lists of films the user follows (a universe, a studio) beyond the
 * sagas of TMDB. Ported from bookrr's internal/mdblist (issue #205).
 */
import { NotFoundError, Pacer, networkError, requestSignal } from './http.js';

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

/** A film of a list. */
export interface MdbItem {
  /** The film on TMDB; 0 when MDBList does not know it */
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

/** An answer of items: {"movies": […], "shows": […]}, {"items": […]} or an array. */
const parseItems = (raw: unknown): MdbItem[] => {
  if (Array.isArray(raw)) return raw.map(toItem);
  if (raw && typeof raw === 'object') {
    const r = raw as { movies?: RawItem[]; items?: RawItem[] };
    return (r.movies?.length ? r.movies : (r.items ?? [])).map(toItem);
  }
  throw new Error('invalid MDBList response');
};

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

  /** The films of a list, in its order. */
  async items(path: string, signal?: AbortSignal): Promise<MdbItem[]> {
    let itemsPath = `${apiPath(path)}/items/`;
    if (!itemsPath.startsWith('external/')) itemsPath += 'movie';
    const out: MdbItem[] = [];
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new Error(`list too long (over ${MAX_PAGES * PAGE_SIZE} films)`);
      const { body, headers } = await this.get<unknown>(itemsPath, { limit: String(PAGE_SIZE), offset: String(out.length) }, signal);
      const items = parseItems(body);
      out.push(...items.filter((it) => !it.mediatype || it.mediatype.toLowerCase() === 'movie'));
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
