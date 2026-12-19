/**
 * The user's uploads on the tracker, from bookrr (issue #205): bookrr keeps them in sync and
 * answers GET /api/releases (its contract is in bookrr's docs/en/api.md). BOOKRR_USER and
 * BOOKRR_PASSWORD are bookrr's Basic auth, when it has one.
 */
import { networkError, requestSignal } from './http.js';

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
  /** When it was no longer on the tracker; null while it is. */
  removedAt: string | null;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export class BookrrClient {
  private base: string;

  constructor(baseUrl: string, private user = '', private password = '') {
    this.base = baseUrl.trim().replace(/\/+$/, '');
  }

  /** The uploads still on the tracker. Throws if bookrr does not read the tracker. */
  async activeUploads(signal?: AbortSignal): Promise<TrackerUpload[]> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.user) headers.Authorization = `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`;
    let res: Response;
    try {
      res = await fetch(`${this.base}/api/releases`, { headers, signal: requestSignal(60_000, signal) });
    } catch (err) {
      throw networkError('bookrr', err);
    }
    if (res.status === 401 || res.status === 403) throw new Error('bookrr refused the login: check BOOKRR_USER and BOOKRR_PASSWORD');
    if (!res.ok) throw new Error(`bookrr answered HTTP ${res.status} to the list of uploads`);
    const body = (await res.json()) as { enabled?: boolean; releases?: Record<string, unknown>[] };
    if (body.enabled === false) throw new Error('bookrr does not read the tracker: set its tracker first');
    return (body.releases ?? [])
      .map(
        (r): TrackerUpload => ({
          id: num(r.id),
          name: str(r.name),
          category: str(r.category),
          type: str(r.type),
          resolution: str(r.resolution),
          tmdbId: num(r.tmdbId),
          imdbId: num(r.imdbId),
          tvdbId: num(r.tvdbId),
          personalRelease: r.personalRelease === true,
          createdAt: str(r.createdAt),
          detailsLink: str(r.detailsLink),
          removedAt: typeof r.removedAt === 'string' && r.removedAt ? r.removedAt : null,
        })
      )
      .filter((u) => u.id > 0 && u.removedAt === null)
      .sort((a, b) => a.id - b.id);
  }
}
