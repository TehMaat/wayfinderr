// The series of the plan (issue #236): WEB-DL episodes that arrive in their own folder. The shapes
// are those of backend/src/modules/publish/seriesService.ts.
import apiClient from './api';
import { tk } from './i18n';

/** What happens to an episode once read: uploaded, released on this machine, or it waits. */
export const SERIES_AFTER = ['upload', 'local', 'pause'] as const;
export type SeriesAfter = (typeof SERIES_AFTER)[number];
export const AFTER_LABEL: Record<SeriesAfter, string> = {
  upload: tk('Upload to the servers'),
  local: tk('Release locally'),
  pause: tk('Wait for me'),
};

export type EpisodeState = 'missing' | 'upcoming' | 'waiting' | 'paused' | 'working' | 'uploaded' | 'released' | 'skipped' | 'failed' | 'gone';

export interface Show {
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: string;
}

export interface Episode {
  episode: number;
  title: string;
  airDate: string;
  state: EpisodeState;
  /** Why it is skipped, paused or failed. */
  message: string;
  fileId: string | null;
  filename: string;
  service: string;
  upload: { id: string; status: string; progress: number; releaseStatus: string | null; releaseName: string | null } | null;
}

export interface Season {
  season: number;
  services: string[];
  episodes: Episode[];
}

export interface PlanSeries extends Show {
  id: string;
  /** null: as the settings say. */
  after: SeriesAfter | null;
  createdAt: string;
  seasons: Season[];
}

/** A series with files in the folder that is not in the plan. */
export interface FoundSeries {
  key: string;
  title: string;
  /** null: not on TMDB, or more than one with that title. */
  tmdb: Show | null;
  files: { id: string; filename: string; code: string; service: string; createdAt: string }[];
}

export interface SeriesResult {
  series: PlanSeries[];
  found: FoundSeries[];
  ignored: FoundSeries[];
  /** Files whose name does not follow the template. */
  unread: { id: string; filename: string; createdAt: string }[];
  template: string;
  after: SeriesAfter;
  folder: { path: string; error: string };
  /** Why no series can be added: "" when it can. */
  disabled: string;
}

export interface TriedName {
  episode: { series: string; season: number; episode: number; title: string; service: string; code: string; tag: string } | null;
  error: string;
}

const BASE = '/api/publish/series';
const enc = encodeURIComponent;

export const seriesApi = {
  list: () => apiClient.get<SeriesResult>(BASE),
  search: (q: string) => apiClient.get<Show[]>(`${BASE}/search`, { params: { q }, timeout: 30000 }),
  add: (body: { tmdbId: number; after: SeriesAfter | null; nameKey?: string }) => apiClient.post(BASE, body, { timeout: 60000 }),
  setAfter: (id: string, after: SeriesAfter | null) => apiClient.put(`${BASE}/${enc(id)}`, { after }),
  remove: (id: string) => apiClient.delete(`${BASE}/${enc(id)}`),
  ignore: (key: string, ignored: boolean) => apiClient.post(`${BASE}/ignore`, { key, ignored }),
  startFile: (id: string) => apiClient.post(`${BASE}/files/${enc(id)}/start`),
  tryName: (body: { template: string; services: string; name: string }) => apiClient.post<TriedName>(`${BASE}/try`, body),
};

export const episodeCode = (season: number, episode: number) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
