/**
 * The UNIT3D tracker for the publishing module (issue #205): who the API key belongs to, the user's
 * own uploads (issue #211) and every torrent of a film, a series or a saga, to know what is already
 * there. Ported from bookrr's internal/unit3d (uploads.go and the requests of unit3d.go).
 */
import { Pacer, RateLimitError, networkError, requestSignal, retryAfter } from './http.js';

/** A torrent of the tracker, as listed by /api/torrents/filter. */
export interface TrackerTorrent {
  id: number;
  name: string;
  category: string;
  type: string; // WEB-DL, Remux, Encode…
  resolution: string;
  size: number;
  seeders: number;
  leechers: number;
  timesCompleted: number;
  tmdbId: number;
  imdbId: number;
  tvdbId: number;
  personalRelease: boolean;
  createdAt: string; // ISO 8601 when the tracker's format is understood
  detailsLink: string;
  mediaInfo: string; // MediaInfo report, when the uploader gave one
}

/** An upload of the user on the tracker. */
export interface TrackerUpload {
  id: number;
  name: string;
  category: string;
  type: string;
  resolution: string;
  tmdbId: number;
  imdbId: number;
  tvdbId: number;
  personalRelease: boolean;
  createdAt: string;
  detailsLink: string;
}

/** A number, a numeric string ("12", "tt0111161"), null or "": 0 when unknown. */
const flexInt = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string') {
    const n = Number(v.trim().toLowerCase().replace(/^tt/, ''));
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }
  return 0;
};

/** true/false, 0/1 and "0"/"1"/"true". */
const flexBool = (v: unknown): boolean => {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || (s !== '' && s !== '0' && s !== 'false' && s !== 'null' && s !== 'undefined');
};

/** The tracker's dates ("2024-05-01T10:00:00.000000Z", "2024-05-01 10:00:00") in ISO 8601; anything else as is. */
export const normTime = (s: string): string => {
  const t = (s ?? '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(t);
  if (!m) return t;
  const d = new Date(`${m[1]}T${m[2]}${m[3] ?? 'Z'}`);
  return Number.isNaN(d.getTime()) ? t : d.toISOString().replace(/\.\d{3}Z$/, 'Z');
};

interface RawTorrent {
  id?: string | number;
  attributes?: Record<string, unknown>;
}

const parseTorrent = (raw: RawTorrent): TrackerTorrent => {
  const id = flexInt(raw.id);
  if (id <= 0) throw new Error(`invalid upload id: ${JSON.stringify(raw.id)}`);
  const a = raw.attributes ?? {};
  const str = (k: string) => (typeof a[k] === 'string' ? (a[k] as string) : '');
  return {
    id,
    name: str('name'),
    category: str('category'),
    type: str('type'),
    resolution: str('resolution'),
    size: flexInt(a.size),
    seeders: flexInt(a.seeders),
    leechers: flexInt(a.leechers),
    timesCompleted: flexInt(a.times_completed),
    tmdbId: flexInt(a.tmdb_id),
    imdbId: flexInt(a.imdb_id),
    tvdbId: flexInt(a.tvdb_id),
    personalRelease: flexBool(a.personal_release),
    createdAt: normTime(str('created_at')),
    detailsLink: str('details_link'),
    mediaInfo: str('media_info'),
  };
};

/** Stops a tracker that keeps answering with a next page. */
const MAX_PAGES = 500;

/**
 * The query of the next page: the cursor if the tracker gives one, otherwise the parameters of its
 * "next" link. The link itself is not followed, so the API key only goes to the configured tracker,
 * and our filters are kept even if the link drops them.
 */
export const nextPage = (base: URLSearchParams, cursor: string, link: string): URLSearchParams | null => {
  const q = new URLSearchParams(base);
  if (cursor) {
    q.set('cursor', cursor);
    return q;
  }
  if (!link) return null;
  let url: URL;
  try {
    url = new URL(link, 'http://tracker.invalid');
  } catch {
    return null;
  }
  for (const [k, v] of url.searchParams) if (!base.has(k)) q.append(k, v);
  return q;
};

export class Unit3dClient {
  /** UNIT3D allows 30 API calls a minute */
  pacer = new Pacer(2500);
  private base: string;

  constructor(baseUrl: string, private apiKey: string) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  /** The name of the user the API key belongs to. */
  async username(signal?: AbortSignal): Promise<string> {
    const res = await this.getJson<{ username?: string; data?: { username?: string; attributes?: { username?: string } } }>(
      `${this.base}/api/user`,
      signal
    );
    const name = (res.username || res.data?.username || res.data?.attributes?.username || '').trim();
    if (!name) throw new Error('the tracker did not give the username (/api/user)');
    return name;
  }

  /**
   * Every torrent the user uploaded, anonymous ones included (the tracker shows them because the
   * request comes from their uploader), oldest first.
   */
  async uploads(signal?: AbortSignal): Promise<TrackerUpload[]> {
    const username = await this.username(signal);
    const torrents = await this.filter({ uploader: username }, username, undefined, signal);
    const byId = new Map<number, TrackerUpload>();
    for (const t of torrents) {
      if (byId.has(t.id)) continue;
      byId.set(t.id, {
        id: t.id,
        name: t.name,
        category: t.category,
        type: t.type,
        resolution: t.resolution,
        tmdbId: t.tmdbId,
        imdbId: t.imdbId,
        tvdbId: t.tvdbId,
        personalRelease: t.personalRelease,
        createdAt: t.createdAt,
        detailsLink: t.detailsLink,
      });
    }
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }

  /** Every torrent with this TMDB id (a film or a series: the caller tells them apart by category). */
  byTmdb(tmdbId: number, username: string, signal?: AbortSignal) {
    return this.filter({ tmdbId: String(tmdbId) }, username, undefined, signal);
  }

  /**
   * Every torrent of the films of a TMDB saga. check sees each page as it comes and stops the search
   * by throwing: a tracker that does not know the filter answers with every torrent it has.
   */
  byCollection(collectionId: number, username: string, check?: (page: TrackerTorrent[]) => void, signal?: AbortSignal) {
    return this.filter({ collectionId: String(collectionId) }, username, check, signal);
  }

  private async filter(
    params: Record<string, string>,
    username: string,
    check: ((page: TrackerTorrent[]) => void) | undefined,
    signal?: AbortSignal
  ): Promise<TrackerTorrent[]> {
    // The tracker caches /filter answers for a few minutes by URL, without the token, for every
    // user: a parameter it ignores, unique to this user, keeps us from getting someone else's answer
    const base = new URLSearchParams({ perPage: '100', wayfinderr_user: username, ...params });
    let q: URLSearchParams | null = base;
    const out: TrackerTorrent[] = [];
    const seen = new Set<string>();
    for (let page = 0; q; page++) {
      if (page >= MAX_PAGES) throw new Error(`too many pages of torrents (over ${MAX_PAGES})`);
      const key = q.toString();
      if (seen.has(key)) throw new Error('the tracker repeats the same page of torrents');
      seen.add(key);
      const res = await this.getJson<{
        data?: RawTorrent[];
        links?: { next?: string | null };
        meta?: { next_cursor?: string | null };
        next_cursor?: string | null;
        next_page_url?: string | null;
      }>(`${this.base}/api/torrents/filter?${key}`, signal);
      const data = res.data ?? [];
      const torrents = data.map(parseTorrent);
      check?.(torrents);
      out.push(...torrents);
      if (data.length === 0) break;
      q = nextPage(base, res.meta?.next_cursor || res.next_cursor || '', res.links?.next || res.next_page_url || '');
    }
    return out;
  }

  private async getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    await this.pacer.wait(signal);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { authorization: `Bearer ${this.apiKey}`, accept: 'application/json', 'user-agent': 'wayfinderr' },
        signal: requestSignal(60_000, signal),
      });
    } catch (err) {
      throw networkError('tracker', err);
    }
    if (response.status === 429) throw new RateLimitError('tracker', retryAfter(response.headers.get('retry-after'), 60_000));
    if (response.status === 401 || response.status === 403) {
      throw new Error(`access denied by the tracker (HTTP ${response.status}): check UNIT3D_API_KEY`);
    }
    if (response.status !== 200) throw new Error(`the tracker answered HTTP ${response.status}`);
    try {
      return (await response.json()) as T;
    } catch {
      throw new Error('invalid tracker response (is it a UNIT3D site?)');
    }
  }
}
