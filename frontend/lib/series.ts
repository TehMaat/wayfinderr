// The series of the plan (issue #236): WEB-DL episodes that arrive in their own folder. The shapes
// are those of backend/src/modules/publish/seriesService.ts.
import { formatDuration } from '@/lib/utils';
import apiClient from './api';
import { CODE_MEANINGS } from './dyadrr';
import { t, tk } from './i18n';

/** What happens to an episode once read: uploaded, released on this machine, or it waits. */
export const SERIES_AFTER = ['upload', 'local', 'pause'] as const;
export type SeriesAfter = (typeof SERIES_AFTER)[number];
export const AFTER_LABEL: Record<SeriesAfter, string> = {
  upload: tk('Upload to the servers'),
  local: tk('Release locally'),
  pause: tk('Wait for me'),
};

/** How the episodes of a season go: one by one, or all together (issue #244). */
export const SERIES_METHOD = ['single', 'pack'] as const;
export type SeriesMethod = (typeof SERIES_METHOD)[number];
export const METHOD_LABEL: Record<SeriesMethod, string> = {
  single: tk('Single episodes'),
  pack: tk('Season pack'),
};
export const METHOD_HINT: Record<SeriesMethod, string> = {
  single: tk('Each episode goes as soon as it is ready'),
  pack: tk('Waits for every episode of the season, then goes as one release'),
};

/** half: one of its two versions is here; joining: Dyadrr is at work on them; unjoined: it could not join them (issue #238); asked: in Dolby Vision profile 5, its season waits for an answer (issue #286). */
export type EpisodeState = 'missing' | 'upcoming' | 'waiting' | 'asked' | 'half' | 'joining' | 'unjoined' | 'paused' | 'working' | 'uploaded' | 'released' | 'skipped' | 'failed' | 'gone';

/** What to do with a film in Dolby Vision profile 5 (issue #286); problem: why its HDR10 version cannot be waited for, "" when it can. */
export interface Dv5Question {
  problem: string;
}

/** The join of two versions for Dolby Vision 8.1 (issue #238), of an episode or of a WEB-DL film. */
export interface Join {
  status: 'JOINING' | 'JOINED' | 'REFUSED' | 'FAILED' | 'STOPPED';
  /** While it runs; null: it waits for its turn, or it is not known. */
  phase: string | null;
  progress: number | null;
  /** When Dyadrr started on it; null: it waits for its turn. */
  since: string | null;
  /** Its last job in Dyadrr: its lines in Logs, and its report once it ended (issue #271). */
  job: string | null;
  /** Dyadrr's code and words when it did not go. */
  code: string;
  message: string;
  warnings: { code: string; message: string }[];
}

const JOIN_PHASES: Record<string, string> = {
  read: tk('reading the two files'),
  rpu: tk('reading the Dolby Vision'),
  align: tk('comparing the scene changes'),
  extract: tk('taking the video out'),
  inject: tk('putting the Dolby Vision in'),
  merge: tk('writing the file'),
  verify: tk('checking the file'),
};

/** How far a join is: "Being joined: comparing the scene changes, 40%". */
export const joinStep = (j: Join): string => {
  const what = j.phase ? (JOIN_PHASES[j.phase] ? t(JOIN_PHASES[j.phase]) : j.phase) : t('waits for Dyadrr');
  return j.progress === null ? what : `${what}, ${j.progress}%`;
};

/** Which step of how many a join is at, and for how long Dyadrr has been at work: "Step 3 of 7 · at work for 12m 04s". */
export const joinPlace = (j: Join, now: number): string => {
  const steps = Object.keys(JOIN_PHASES);
  const at = j.phase ? steps.indexOf(j.phase) + 1 : 0;
  return [
    at > 0 && t('Step {n} of {total}', { n: at, total: steps.length }),
    j.since && t('at work for {time}', { time: formatDuration(Math.max(0, (now - Date.parse(j.since)) / 1000)) }),
  ]
    .filter(Boolean)
    .join(' · ');
};

/** Why two versions were not joined, in our words when the code is known. */
export const joinReason = (j: Join): string => (j.code && CODE_MEANINGS[j.code]) || j.message;

/** What Dyadrr says of a joined file, that is worth a look. */
export const joinWarnings = (j: Join | null): string[] => (j?.status === 'JOINED' ? j.warnings.map((w) => CODE_MEANINGS[w.code] ?? w.message) : []);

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
  join: Join | null;
}

export interface Season {
  season: number;
  /** Its own choice; null: as its series. */
  ownMethod: SeriesMethod | null;
  chosen: SeriesMethod;
  /** How it goes: one that already went one by one goes on that way, also with "pack" chosen. */
  method: SeriesMethod;
  /** Joined for Dolby Vision 8.1: its own choice (null: as its series), and what it is. */
  ownDv: boolean | null;
  dv: boolean;
  /** Whether TMDB said its episodes: no pack is made without. */
  listed: boolean;
  /** The pack once made; until then the episodes it waits for. */
  pack: { state: EpisodeState; message: string; files: number; upload: NonNullable<Episode['upload']> } | null;
  waitsFor: number[];
  services: string[];
  episodes: Episode[];
}

export interface PlanSeries extends Show {
  id: string;
  /** null: as the settings say. */
  after: SeriesAfter | null;
  method: SeriesMethod | null;
  /** The two versions of each episode are joined for Dolby Vision 8.1 (issue #238). */
  dv: boolean;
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
  method: SeriesMethod;
  folder: { path: string; error: string };
  /** Why no series can be added: "" when it can. */
  disabled: string;
  /** Why nothing can be joined for Dolby Vision 8.1: "" when it can. */
  joinDisabled: string;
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
  add: (body: { tmdbId: number; after: SeriesAfter | null; method: SeriesMethod | null; dv: boolean; nameKey?: string }) => apiClient.post(BASE, body, { timeout: 60000 }),
  update: (id: string, body: { after?: SeriesAfter | null; method?: SeriesMethod | null; dv?: boolean }) => apiClient.put(`${BASE}/${enc(id)}`, body),
  updateSeason: (id: string, season: number, body: { method?: SeriesMethod | null; dv?: boolean | null }) => apiClient.put(`${BASE}/${enc(id)}/seasons/${season}`, body),
  remove: (id: string) => apiClient.delete(`${BASE}/${enc(id)}`),
  ignore: (key: string, ignored: boolean) => apiClient.post(`${BASE}/ignore`, { key, ignored }),
  startFile: (id: string) => apiClient.post(`${BASE}/files/${enc(id)}/start`),
  /** An episode that waits to be joined goes on without. */
  goAlone: (id: string) => apiClient.post(`${BASE}/files/${enc(id)}/alone`),
  joinAgain: (id: string) => apiClient.post(`${BASE}/files/${enc(id)}/join`),
  tryName: (body: { template: string; services: string; name: string }) => apiClient.post<TriedName>(`${BASE}/try`, body),
};

export const episodeCode = (season: number, episode: number) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
