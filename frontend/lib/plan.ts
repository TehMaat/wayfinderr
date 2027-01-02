// The release plan of the publishing module (issue #206): the films the user wants to release, with
// the best version of each found with Prowlarr, their .torrent files and how they stand. The shapes
// are those of backend/src/modules/publish/planService.ts.
import apiClient from './api';
import type { SearchState } from './publish';
import type { Dv5Question, Join } from './series';

export type PlanStatus = 'todo' | 'doing' | 'downloaded' | 'done' | 'dropped';

/** The best release found of a film, with the user's best upload and whether the one found is better. */
export interface Best {
  film: string;
  resolution: string;
  type: string;
  name: string;
  indexer: string;
  url: string;
  seeders: number;
  results: number;
  checkedAt: string;
  mine: string;
  mineType: string;
  better: boolean;
}

export interface PlanDownload {
  clientId: string;
  clientName: string;
  state: string;
  progress: number;
  speed: number;
}

export interface PlanTorrent {
  position: number;
  infoHash: string;
  name: string;
  fileName: string;
  size: number;
  label: string | null;
  /** The .torrent file is no longer in Wayfinderr: load it again. */
  missing: boolean;
  sentClientId: string | null;
  sentClientName: string;
  sentAt: string | null;
  downloads: PlanDownload[];
  rip: { id: string; status: string; progress: number; reason: string | null } | null;
  upload: { id: string; filename: string; status: string; progress: number; server: string | null } | null;
}

export interface PlanMerge {
  id: string | null;
  status: string | null;
  message: string | null;
  arrived?: [boolean, boolean];
  pair: { id: string; status: string; progress: number } | null;
  output: { id: string; filename: string; status: string; progress: number } | null;
  error: string | null;
}

export interface PlanEntry {
  id: string;
  tmdbId: number;
  imdbId: number;
  title: string;
  originalTitle: string;
  releaseDate: string;
  posterPath: string;
  status: PlanStatus;
  source: string;
  sourceTitle: string;
  note: string;
  releaseId: number | null;
  version: string | null;
  mergePlanId: string | null;
  /** Made from a WEB-DL (issue #237): no .torrent, rip nor merge. */
  webDl: boolean;
  /** Its two WEB-DL versions are joined for Dolby Vision 8.1 (issue #238). */
  dv: boolean;
  /** Made from a disc, with the Dolby Vision of a WEB-DL (issue #272). */
  discDv: boolean;
  createdAt: string;
  doneAt: string | null;
  downloadedAt: string | null;
  torrents: PlanTorrent[];
  released: boolean;
  best: Best | null;
  searching: boolean;
  /** The user's uploads of the film on the tracker. */
  uploads: { id: number; name: string; url: string; quality: string }[];
  /** The qualities the others have on the tracker, as the last checks of sagas and lists found them ("" when unknown). */
  others: string[];
  trackerUrl: string;
  merge: PlanMerge | null;
  /** The upload of its WEB-DL, once arrived; message: why it waits. */
  web: (NonNullable<PlanTorrent['upload']> & { service: string; message: string | null; toJoin: boolean; join: Join | null; dv5: Dv5Question | null }) | null;
  /** With discDv: its two files while they wait, their join and the joined file. */
  disc: {
    base: { id: string; filename: string } | null;
    dv: { id: string; filename: string } | null;
    pairId: string | null;
    join: Join | null;
    output: PlanTorrent['upload'];
  } | null;
  suggestedVersion: string;
}

export interface SendDefaults {
  clientId: string | null;
  category: string;
  tags: string[];
  savePath: string;
  always: boolean;
}

export interface PlanResult {
  enabled: boolean;
  disabledReason: string;
  searchEnabled: boolean;
  searchDisabledReason: string;
  mergeEnabled: boolean;
  /** Why no Dolby Vision can be joined, "" when it can. */
  joinDisabled: string;
  search: SearchState | null;
  tracker: { readAt: string | null; error: string; errorAt: string | null; uploads: number };
  downloads: { readAt: string | null; problems: string[] };
  send: SendDefaults;
  entries: PlanEntry[];
}

export interface PlanClient {
  id: string;
  name: string;
  searchOnly: boolean;
  localRelease: boolean;
  category: string | null;
  /** Free bytes, null when not known. */
  free: number | null;
}

export interface Lookup {
  movie: { tmdbId: number; imdbId: number; title: string; originalTitle: string; releaseDate: string; posterPath: string };
  inPlan: string | null;
  best: Best | null;
  uploads: PlanEntry['uploads'];
}

export interface DiscView {
  id: string;
  title: string;
  indexer: string;
  url: string;
  size: number;
  seeders: number;
  resolution: string;
  quality: string;
  loadable: boolean;
}

export interface DiscSearch {
  searching: boolean;
  checkedAt: string | null;
  error: string;
  discs: DiscView[];
}

export interface SendResult {
  client: string;
  results: { position: number; name: string; ok: boolean; already: boolean; error: string }[];
}

export interface ImproveFilm extends Best {
  tmdbId: number;
  imdbId: number;
  title: string;
  year: string;
  upload: { id: number; name: string; detailsLink: string };
  plan: { id: string; status: PlanStatus } | null;
  done: boolean;
}

export interface ImproveResult {
  enabled: boolean;
  search: SearchState | null;
  tracker: { readAt: string | null; error: string };
  /** The ladder of the films, best first: "2160p Remux, 1080p Remux" (issue #219). */
  ladder: string;
  films: ImproveFilm[];
  counts: { best: number; notFound: number; top: number };
}

export interface PlanImportCounts {
  films: number;
  torrents: number;
  merges: number;
  best: number;
  missingFiles: number;
  toPair: number;
}

export interface TriedFilm {
  film: { title: string; year: number | null; service: string; tag: string; suffix: string } | null;
  error: string;
}

const enc = encodeURIComponent;

export const planApi = {
  list: () => apiClient.get<PlanResult>('/api/publish/plan'),
  lookup: (q: string) => apiClient.get<Lookup>('/api/publish/plan/lookup', { params: { q }, timeout: 30000 }),
  add: (body: { tmdb: string | number; source?: string; sourceTitle?: string; note?: string }) =>
    apiClient.post<PlanEntry>('/api/publish/plan', body, { timeout: 30000 }),
  /** The TMDB ids of the films in the plan, whatever their status (issue #215). */
  films: () => apiClient.get<{ tmdbIds: number[] }>('/api/publish/plan/films'),
  addBulk: (body: { tmdbIds: number[]; source?: string; sourceTitle?: string }) =>
    apiClient.post<{ added: number; skipped: number; errors: string[] }>('/api/publish/plan/bulk', body, { timeout: 120000 }),
  update: (id: string, body: { status?: PlanStatus; note?: string; version?: string | null; webDl?: boolean; dv?: boolean; discDv?: boolean }) => apiClient.put<PlanEntry>(`/api/publish/plan/${enc(id)}`, body),
  remove: (id: string) => apiClient.delete(`/api/publish/plan/${enc(id)}`),
  search: (id: string) => apiClient.post(`/api/publish/plan/${enc(id)}/search`),
  loadTorrent: (id: string, file: Blob, opts: { position?: number; name?: string; label?: string } = {}) =>
    apiClient.post<{ position: number; infoHash: string }>(`/api/publish/plan/${enc(id)}/torrents`, file, {
      params: opts,
      headers: { 'Content-Type': 'application/x-bittorrent' },
      timeout: 30000,
    }),
  setLabel: (id: string, position: number, label: string | null) => apiClient.put(`/api/publish/plan/${enc(id)}/torrents/${position}`, { label }),
  removeTorrent: (id: string, position: number) => apiClient.delete(`/api/publish/plan/${enc(id)}/torrents/${position}`),
  torrentFileUrl: (id: string, position: number) => `/api/publish/plan/${enc(id)}/torrents/${position}/file`,
  send: (id: string, body: { clientId?: string; positions?: number[]; category?: string; tags?: string[]; savePath?: string }) =>
    apiClient.post<SendResult>(`/api/publish/plan/${enc(id)}/send`, body, { timeout: 60000 }),
  clients: () => apiClient.get<{ clients: PlanClient[]; defaults: SendDefaults }>('/api/publish/plan/clients', { timeout: 20000 }),
  saveSendDefaults: (body: SendDefaults) => apiClient.put<SendDefaults>('/api/publish/plan/send-defaults', body),
  planMerge: (id: string) => apiClient.post(`/api/publish/plan/${enc(id)}/merge`),
  discs: (id: string) => apiClient.get<DiscSearch>(`/api/publish/plan/${enc(id)}/discs`),
  searchDiscs: (id: string) => apiClient.post<DiscSearch>(`/api/publish/plan/${enc(id)}/discs`),
  loadDisc: (id: string, disc: string, label?: string) =>
    apiClient.post<{ position: number; infoHash: string }>(`/api/publish/plan/${enc(id)}/discs/${enc(disc)}`, { label }, { timeout: 60000 }),
  refresh: () => apiClient.post('/api/publish/plan/refresh', {}, { timeout: 30000 }),
  /** A file name read as the one of a WEB-DL film, with a template not saved yet. */
  tryWebName: (body: { template: string; services: string; name: string }) => apiClient.post<TriedFilm>('/api/publish/web-films/try', body),
  improve: () => apiClient.get<ImproveResult>('/api/publish/improve'),
  importBookrr: (data: unknown) => apiClient.post<PlanImportCounts>('/api/publish/plan/import', data, { timeout: 300000 }),
};

/** The films still to release: to do, in progress or downloaded. */
export const isOpen = (e: Pick<PlanEntry, 'status'>) => e.status === 'todo' || e.status === 'doing' || e.status === 'downloaded';

/** The role of a .torrent from its label: the Italian one by "ITA" in it, the video otherwise. */
export const roleOf = (label: string | null): 'video' | 'italian' => (label && /\b(ita|italian|italiano)\b/i.test(label) ? 'italian' : 'video');

/** The best found as a badge: "2160p Remux". */
export const bestLabel = (b: Pick<Best, 'resolution' | 'type'>) => [b.resolution, b.type].filter(Boolean).join(' ');

/** The year of a date ("2031-03-01" → "2031"). */
export const yearOf = (date: string) => (date && date.length >= 4 ? date.slice(0, 4) : '');

/** How far the download of a .torrent is, across the clients: the best one. */
export const downloadOf = (tt: PlanTorrent) =>
  tt.downloads.reduce<PlanDownload | null>((a, d) => (!a || d.progress > a.progress ? d : a), null);
