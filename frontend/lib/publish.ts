// The publishing module (issue #205): the missing films of the collections the user uploaded to the
// tracker. The shapes are those of backend/src/modules/publish/gaps.ts.
import apiClient from './api';

export type Kind = 'series' | 'sagas' | 'lists' | 'series-lists';
export const KINDS: Kind[] = ['sagas', 'lists', 'series', 'series-lists'];

/** The two halves of the Missing page (issue #229): the kinds of check of films and of series. */
export type Side = 'films' | 'series';
export const SIDE_KINDS: Record<Side, Kind[]> = { films: ['sagas', 'lists'], series: ['series', 'series-lists'] };
export const sideOf = (k: Kind): Side => (k === 'series' || k === 'series-lists' ? 'series' : 'films');
/** The kinds whose parts are series or seasons, not films. */
export const isSeriesKind = (k: Kind) => sideOf(k) === 'series';
/** The kinds whose collections are lists followed on MDBList. */
export const isListKind = (k: Kind) => k === 'lists' || k === 'series-lists';

/** What a list on MDBList is followed as: a list of films or of series. */
export type MediaType = 'movie' | 'show';
export const listKindOf = (m: MediaType): Kind => (m === 'show' ? 'series-lists' : 'lists');

export interface Threshold {
  type: string;
  resolution: string;
  lang: string;
}

export interface GapPrefs extends Threshold {
  othersCount: boolean;
}

export interface Quality {
  key: string;
  label: string;
  type: string;
  resolution: string;
  hdr: string[];
  langs: string[];
}

export interface Ref {
  id: number;
  name: string;
  url: string;
  quality: string;
  mine: boolean;
  /** The episodes it holds, for a release of single episodes (issue #252). */
  part?: { season: number; episodes: number[] };
  /** For a series of a list of series: the seasons accepting it is for (issue #266). */
  toAccept?: number[];
  group?: string;
  banned?: boolean;
}

export interface Version extends Ref {
  q: Quality;
  meets?: boolean;
  /** For a series of a list of series: the seasons the torrent holds. */
  seasons?: number[];
}

export interface Unit {
  number: number;
  name: string;
  airDate: string;
  episodes: number;
  tmdbId?: number;
  /** For a series of a list of series: its seasons out. */
  seasons?: number[];
  /** How many torrents hold it: they are asked for when it is opened (issue #213). */
  torrents: number;
  id: number;
}

/** The seasons of a series of a list of series by who has them, once a torrent is accepted for some (issue #266). */
export interface SeasonsBy {
  mine: number[];
  /** quality: the row the choice was made for, "" for every row. */
  accepted: { season: number; torrent: number; quality: string }[];
  others: number[];
  missing: number[];
}

export interface Cell {
  unit: number;
  state: CellState;
  qualities: string[];
  mark: string;
  accepted: number;
  markQuality: string;
  seasonsBy?: SeasonsBy;
}

export interface Row {
  quality: Quality;
  cells: Cell[];
  missing: number;
  hidden: boolean;
}

export type CellState = 'mine' | 'available' | 'other_quality' | 'partial' | 'absent' | 'banned';
export type PartState = 'mine' | 'available' | 'below' | 'partial' | 'absent' | 'banned';

/** What the line of a part says of a torrent. */
export type TorrentLine = Pick<Ref, 'id' | 'quality' | 'group' | 'mine'>;

/** The torrents of a part, best first, and those of its cell in each quality row (by the row's key). */
export interface PartTorrents {
  versions: Version[];
  cells: Record<string, Ref[]>;
}

export interface Part {
  unit: number;
  state: PartState;
  /** For a series of a list of series: the seasons on the tracker, in any quality. */
  seasons?: number[];
  /** For a season with single episodes: its episodes out, in any quality, by who has them (issue #252). */
  episodes?: { mine: number[]; others: number[]; missing: number[] };
  seasonsBy?: SeasonsBy;
  best: TorrentLine | null;
  mark: '' | 'accepted' | 'ignored' | 'complete';
  accepted: number;
  /** The torrent of others accepted, null without. */
  acceptedTorrent: TorrentLine | null;
  threshold: Threshold | null;
}

export interface Totals {
  missing: number;
  available: number;
  below: number;
  absent: number;
  banned: number;
}

export interface Group {
  kind: string;
  key: string;
  title: string;
  year: string;
  tmdbId: number;
  status: 'ok' | 'unverifiable';
  note: string;
  searchUrl: string;
  sourceUrl?: string;
  units: Unit[];
  rows: Row[];
  mine: Ref[];
  missing: number;
  checkedAt: string;
  hidden: boolean;
  completed: boolean;
  threshold: Threshold;
  customThreshold: boolean;
  parts: Part[] | null;
  partTotals: Totals;
  stale: boolean;
}

export interface CheckState {
  running: boolean;
  lastRunAt: string | null;
  lastResult: string;
  lastError: string;
  nextRunAt: string | null;
  phase: string;
  done: number;
  total: number;
}

/** The searches on Prowlarr of the best version of each film (issue #206). */
export interface SearchState {
  running: boolean;
  lastRunAt: string | null;
  lastResult: string;
  lastError: string;
  nextRunAt: string | null;
  done: number;
  total: number;
  /** How often each film is searched again: "7d", "36h". */
  recheck: string;
  /** The films being searched now, as "tmdb:603". */
  searching: string[];
}

export interface PublishStatus {
  enabled: boolean;
  missing: string[];
  lists: boolean;
  check: CheckState | null;
  /** Prowlarr is set: the best version of each film is searched. */
  prowlarr: boolean;
  search: SearchState | null;
  /** ListO's address is set: each user can connect their list (issue #234). */
  listo: boolean;
}

export interface ListSource {
  id: number;
  source: string;
  path: string;
  mediatype: MediaType;
  title: string;
  createdAt: string;
  url: string;
}

/** A list on MDBList before following it: its name and how many films and series it holds. */
export interface ListPreview {
  path: string;
  name: string;
  url: string;
  movies: number;
  shows: number;
  /** How it is followed already. */
  followed: MediaType[];
}

export interface MissingResult {
  ready: boolean;
  missingSettings: string[];
  state: CheckState | null;
  checkedAt: string | null;
  checkAt: string;
  groups: Group[];
  prefs: GapPrefs;
  bannedGroups: string[];
  types: string[];
  resolutions: string[];
  sources?: ListSource[];
  listsDisabledReason?: string;
}

export interface SettingView {
  key: string;
  value: string;
  secret: boolean;
  set: boolean;
  locked: boolean;
}

export interface MarkInput {
  group: string;
  action: 'hide' | 'complete' | 'accept' | 'ignore' | 'threshold';
  quality?: string;
  unit?: number;
  torrent?: number;
  threshold?: Threshold;
}

export const publishApi = {
  status: () => apiClient.get<PublishStatus>('/api/publish'),
  settings: () => apiClient.get<{ settings: SettingView[]; tmdb: boolean }>('/api/publish/settings'),
  saveSettings: (changes: Record<string, string>) =>
    apiClient.put<{ settings: SettingView[]; status: PublishStatus }>('/api/publish/settings', changes),
  // A call of the plan's webhook with a made-up film (issue #218)
  testWebhook: () => apiClient.post<{ ok: boolean; status: number; error: string }>('/api/publish/settings/webhook/test'),
  missing: (kind: Kind) => apiClient.get<MissingResult>(`/api/publish/missing/${kind}`),
  partTorrents: (kind: Kind, group: string, unit: number) =>
    apiClient.get<PartTorrents>(`/api/publish/missing/${kind}/torrents`, { params: { group, unit } }),
  check: (kinds?: Kind[]) => apiClient.post('/api/publish/missing/check', { kinds }),
  savePrefs: (kind: Kind, prefs: GapPrefs) => apiClient.put<GapPrefs>(`/api/publish/missing/${kind}/prefs`, prefs),
  saveBanned: (groups: string[]) => apiClient.put<{ groups: string[] }>('/api/publish/missing/banned-groups', { groups }),
  // Both answer with the group as it is after the choice: the page changes that one only (issue #213)
  setMark: (kind: Kind, mark: MarkInput) => apiClient.post<{ group: Group | null }>(`/api/publish/missing/${kind}/marks`, mark),
  deleteMark: (kind: Kind, mark: MarkInput) => apiClient.delete<{ group: Group | null }>(`/api/publish/missing/${kind}/marks`, { data: mark }),
  previewList: (url: string) => apiClient.get<ListPreview>('/api/publish/missing/lists/preview', { params: { url } }),
  addList: (url: string, mediatype: MediaType, title?: string) =>
    apiClient.post<ListSource>('/api/publish/missing/lists/sources', { url, mediatype, title }),
  deleteList: (id: number) => apiClient.delete(`/api/publish/missing/lists/sources/${id}`),
  importBookrr: (data: unknown) =>
    apiClient.post<{ groups: number; marks: number; lists: number }>('/api/publish/missing/import', data, { timeout: 120000 }),
};

/** The minimum quality in words ("2160p Remux · ITA"), "" for none. */
export const thresholdLabel = (t: Threshold) => [[t.resolution, t.type].filter(Boolean).join(' '), t.lang].filter(Boolean).join(' · ');

/** The year of a date ("2017-05-04" → "2017"). */
export const yearOf = (date: string) => (date && date.length >= 4 ? date.slice(0, 4) : '');

/** The parts that still count as missing in the view by part. */
export const missingParts = (g: Group) => (g.parts ?? []).filter((p) => p.state !== 'mine' && !p.mark);

/** How many parts are missing: in the view by part, or in the grid for older results. */
export const missingCount = (g: Group) => (g.parts ? g.partTotals.missing : g.missing);
