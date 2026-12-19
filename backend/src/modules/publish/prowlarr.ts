/**
 * Prowlarr: searches every indexer for the releases of a film, and fetches the .torrent of one
 * through Prowlarr. Ported from bookrr's internal/prowlarr/prowlarr.go (issue #206). The key
 * (PROWLARR_API_KEY) goes in a header and never leaves the server: the download addresses hold
 * it, so they are never sent to the browser.
 */
import { fullDisc } from './fulldisc.js';
import { networkError, requestSignal, sleep } from './http.js';

/** A torrent (or NZB) found by an indexer. */
export interface ProwlarrRelease {
  title: string;
  indexer: string;
  infoUrl: string;
  size: number;
  seeders: number;
  /** Ids of the film, when the indexer gives them (0 otherwise). */
  imdbId: number;
  tmdbId: number;
  /** Identifies the release on its indexer. */
  guid: string;
  /** The .torrent through Prowlarr, with its key: "" for a magnet link only. */
  downloadUrl: string;
  /** False for an NZB. */
  torrent: boolean;
  /** Filed under Movies/BluRay by its indexer, where the full discs go. */
  bluRay: boolean;
}

export const isFullDisc = (r: Pick<ProwlarrRelease, 'title' | 'size' | 'bluRay'>) => fullDisc(r.title, r.size, r.bluRay);

/** The category of the full discs for Newznab and Torznab. */
const BLURAY_CATEGORY = 2050;
/** Prowlarr answers when the slowest indexer has. */
const TIMEOUT_MS = 3 * 60_000;

export const MAGNET_ONLY = 'Prowlarr has only a magnet link of this release, not a .torrent file';

/** A number, a numeric string ("tt0133093" too), or null. */
const flexInt = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string') {
    const n = Number.parseInt(v.trim().toLowerCase().replace(/^tt/, ''), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
};
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export class ProwlarrClient {
  private base: string;
  private key: string;
  /** The searches are spaced out: each one goes to every indexer, that is to every tracker. */
  minIntervalMs = 30_000;
  private last = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(baseUrl: string, key: string) {
    this.base = baseUrl.trim().replace(/\/+$/, '');
    this.key = key.trim();
  }

  /** Asks every indexer for the releases of a film by its ids (0 for an unknown one), in the categories of films. */
  async searchMovie(imdbId: number, tmdbId: number, limit = 100, signal?: AbortSignal): Promise<ProwlarrRelease[]> {
    let query = '';
    if (imdbId) query += `{ImdbId:tt${String(imdbId).padStart(7, '0')}}`;
    if (tmdbId) query += `{TmdbId:${tmdbId}}`;
    if (!query) throw new Error('film with neither IMDb nor TMDB id');
    const params = new URLSearchParams({ query, type: 'movie', categories: '2000', limit: String(limit) });
    const found = (await this.get('/api/v1/search', params, signal)) as Record<string, unknown>[];
    return (Array.isArray(found) ? found : []).map((r) => {
      const guid = str(r.guid);
      const categories = Array.isArray(r.categories) ? (r.categories as Record<string, unknown>[]) : [];
      return {
        title: str(r.title),
        indexer: str(r.indexer),
        infoUrl: str(r.infoUrl) || (guid.startsWith('http') ? guid : ''),
        size: flexInt(r.size),
        seeders: flexInt(r.seeders),
        imdbId: flexInt(r.imdbId),
        tmdbId: flexInt(r.tmdbId),
        guid,
        downloadUrl: str(r.downloadUrl),
        torrent: str(r.protocol).toLowerCase() !== 'usenet',
        bluRay: categories.some((c) => flexInt(c?.id) === BLURAY_CATEGORY),
      };
    });
  }

  /** Checks address and key: the version of Prowlarr. */
  async version(signal?: AbortSignal): Promise<string> {
    const res = (await this.get('/api/v1/system/status', new URLSearchParams(), signal)) as { version?: string };
    return str(res?.version);
  }

  /**
   * Fetches the .torrent of a release through Prowlarr, at most max bytes. The address is always
   * on the host of Prowlarr as configured, whatever host Prowlarr wrote in it.
   */
  async download(downloadUrl: string, max: number, signal?: AbortSignal): Promise<Buffer> {
    if (!downloadUrl) throw new Error(MAGNET_ONLY);
    let url: URL;
    try {
      url = new URL(downloadUrl);
      const base = new URL(this.base);
      url.protocol = base.protocol;
      url.host = base.host;
      url.username = '';
      url.password = '';
    } catch {
      throw new Error('invalid download address from Prowlarr');
    }
    // Not spaced out as the searches: it goes to one indexer only
    for (let hops = 0; ; hops++) {
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { 'X-Api-Key': this.key, 'User-Agent': 'wayfinderr' },
          redirect: 'manual',
          signal: requestSignal(TIMEOUT_MS, signal),
        });
      } catch (err) {
        // The address holds the key: not in the message
        throw networkError('Prowlarr', err);
      }
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location') ?? '';
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          throw new Error(MAGNET_ONLY);
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error(MAGNET_ONLY);
        if (hops >= 4) throw new Error('too many redirects');
        url = next;
        continue;
      }
      await this.check(res);
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length > max) throw new Error(`the .torrent file is over ${Math.floor(max / 2 ** 20)} MB`);
      return data;
    }
  }

  private async check(res: Response) {
    if (res.status === 401 || res.status === 403) throw new Error('Prowlarr rejected the key: check PROWLARR_API_KEY');
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300).trim();
      throw new Error(`Prowlarr answered HTTP ${res.status}: ${body}`);
    }
  }

  private async get(path: string, params: URLSearchParams, signal?: AbortSignal): Promise<unknown> {
    // One search at a time, minIntervalMs after the end of the last one
    const run = this.queue.then(async () => {
      await sleep(this.last + this.minIntervalMs - Date.now(), signal);
      try {
        let res: Response;
        try {
          res = await fetch(`${this.base}${path}?${params}`, {
            headers: { 'X-Api-Key': this.key, Accept: 'application/json', 'User-Agent': 'wayfinderr' },
            signal: requestSignal(TIMEOUT_MS, signal),
          });
        } catch (err) {
          throw networkError('Prowlarr', err);
        }
        await this.check(res);
        try {
          return await res.json();
        } catch {
          throw new Error('invalid Prowlarr response');
        }
      } finally {
        this.last = Date.now();
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
