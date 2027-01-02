import axios from 'axios';
import { useAuthStore, type AuthUser, type OidcProvider, type Role } from './auth';
import type { DyadrrReport, HandMarks, JobCommand, JobReportRow } from './dyadrr';
import type { LogPage, LogQuery, LogsInfo } from './logs';
import type { MergeTracks, TrackPicks } from './merge-tracks';
import type { DvCandidates, DvPair, MergeCandidate, MergeChoiceSettings, MergeInputNames, MergeInputNow, MergeInputsAfter, MergeMergedUpload, MergeVideoCheck, MergePair, MergePlan, MergePlanCandidates, MergeStatus, ReleaseFlags, ReleasePreview, ReleaseProposal, Rip, RipAgainChoice, RipperStatus, SourceTorrent, TmdbMovie, TwinFetch, TwinPlan, Upload } from './store';
import { lang, tr } from '@/lib/i18n';

// Same-origin requests: the frontend server proxies /api to the backend.
// The session is an HttpOnly cookie the browser sends on its own.
const apiClient = axios.create({
  timeout: 15000,
});

// A password change or "sign out everywhere" in flight: the server revokes the
// old cookie before this page receives the new one
let sessionChange: Promise<unknown> = Promise.resolve();
const trackSessionChange = <T>(request: Promise<T>): Promise<T> => {
  sessionChange = request.catch(() => undefined);
  return request;
};

let checking: Promise<void> | null = null;

/**
 * Asks the backend whether this page is still signed in, and shows the login
 * (or setup) screen if not. A 401 alone is not enough: it may come from a
 * request sent with the cookie that a password change here just replaced.
 */
export const checkSession = (): Promise<void> => {
  checking ??= (async () => {
    await sessionChange;
    try {
      const { data } = await authApi.status();
      useAuthStore.getState().setOidc(data.oidc ?? null);
      if (!data.user) useAuthStore.getState().signedOut(!data.configured, true);
      else useAuthStore.getState().signedIn(data.user);
    } catch {
      // Backend unreachable: keep the page, the next request will tell
    }
  })().finally(() => {
    checking = null;
  });
  return checking;
};

// The fields in which the backend writes a message for the user: translated with tr() (#120)
const MESSAGE_KEYS = new Set([
  'error',
  'message',
  'reason',
  'holdMessage',
  'torrentMessage',
  'releaseMessage',
  'reasonMessage',
  'mergeReasonMessage',
  'spaceMessage',
  'apiRestartError',
  'lastError',
  'ripAgainBlocked',
]);

/** Translates in place the messages of the backend in a response. */
export function translateMessages<T>(value: T): T {
  if (lang() === 'en' || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    value.forEach(translateMessages);
    return value;
  }
  const obj = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (MESSAGE_KEYS.has(k) && typeof v === 'string') obj[k] = tr(v);
    else if (v && typeof v === 'object') translateMessages(v);
  }
  return value;
}

// Session expired, revoked or account reset: back to the login (or setup) screen
apiClient.interceptors.response.use(
  (response) => {
    if (typeof response.data === 'object') translateMessages(response.data);
    return response;
  },
  undefined,
);
apiClient.interceptors.response.use(undefined, (error) => {
  if (error?.response?.data && typeof error.response.data === 'object') translateMessages(error.response.data);
  const code = error?.response?.data?.code;
  if (error?.response?.status === 401 && (code === 'auth_required' || code === 'auth_setup_required')) {
    checkSession();
  }
  // A new password to choose, or no longer an admin: the page follows the user's state
  if (error?.response?.status === 403 && (code === 'auth_password_change_required' || code === 'auth_admin_required')) {
    checkSession();
  }
  return Promise.reject(error);
});

// Auth API
export const authApi = {
  status: () =>
    apiClient.get<{ configured: boolean; username: string | null; user: AuthUser | null; oidc: OidcProvider | null }>('/api/auth/status'),
  setup: (data: { setupCode: string; username: string; password: string }) =>
    apiClient.post<{ username: string; user: AuthUser }>('/api/auth/setup', data),
  login: (data: { username: string; password: string }) =>
    apiClient.post<{ username: string; user: AuthUser }>('/api/auth/login', data),
  logout: () => apiClient.post('/api/auth/logout'),
  logoutEverywhere: () => trackSessionChange(apiClient.post('/api/auth/logout-everywhere')),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    trackSessionChange(apiClient.post('/api/auth/change-password', data)),
  // The user's own API key, for scripts and other services as X-Api-Key
  getApiKey: () => apiClient.get<{ apiKey: string }>('/api/auth/api-key'),
  regenerateApiKey: () => apiClient.post<{ apiKey: string }>('/api/auth/api-key'),
  // OIDC (issue #185): the browser opens these pages, the backend answers with redirects
  oidcStartUrl: '/api/auth/oidc/start',
  oidcLinkUrl: '/api/auth/oidc/link',
  unlinkOidc: () => apiClient.delete('/api/auth/oidc/link'),
};

// Users API (issue #183), admins only
export const usersApi = {
  list: () => apiClient.get<AuthUser[]>('/api/users'),
  create: (data: { username: string; password: string; role: Role }) => apiClient.post<AuthUser>('/api/users', data),
  update: (id: string, data: { role?: Role; disabled?: boolean }) => apiClient.patch<AuthUser>(`/api/users/${id}`, data),
  remove: (id: string) => apiClient.delete(`/api/users/${id}`),
  resetPassword: (id: string, password: string) => apiClient.post<AuthUser>(`/api/users/${id}/password`, { password }),
  signOut: (id: string) => apiClient.post(`/api/users/${id}/sign-out`),
  regenerateApiKey: (id: string) => apiClient.post(`/api/users/${id}/api-key`),
  unlinkOidc: (id: string) => apiClient.delete<AuthUser>(`/api/users/${id}/oidc`),
};

// Access settings (issue #183), admins only: each value with where it comes from
export type SettingSource = 'env' | 'gui' | 'default';
export interface AccessSetting {
  value: string;
  source: SettingSource;
  env: string;
  isSet?: boolean; // a secret, never sent: whether one is set
}
export interface AccessSettings {
  sessionTtl: AccessSetting;
  sessionSliding: AccessSetting;
  oidcEnabled: AccessSetting;
  oidcProviderName: AccessSetting;
  oidcIssuer: AccessSetting;
  oidcClientId: AccessSetting;
  oidcClientSecret: AccessSetting;
  oidcScopes: AccessSetting;
  publicUrl: AccessSetting;
}
export const accessApi = {
  get: () => apiClient.get<AccessSettings>('/api/access'),
  // A secret: empty keeps the one saved, null deletes it
  save: (data: Partial<Record<keyof AccessSettings, string | boolean | null>>) => apiClient.put<AccessSettings>('/api/access', data),
  testOidc: () =>
    apiClient.post<{ issuer: string; authorizationEndpoint: string; redirectUri: string }>('/api/access/oidc/test', undefined, {
      timeout: 30_000,
    }),
};

// Servers API
export const serversApi = {
  listServers: () => apiClient.get('/api/servers'),
  getServer: (id: string) => apiClient.get(`/api/servers/${id}`),
  createServer: (data: Record<string, unknown>) => apiClient.post('/api/servers', data),
  updateServer: (id: string, data: Record<string, unknown>) => apiClient.put(`/api/servers/${id}`, data),
  deleteServer: (id: string) => apiClient.delete(`/api/servers/${id}`),
  testServer: (id: string) => apiClient.post(`/api/servers/${id}/test`, null, { timeout: 45000 }),
  // SSH login, script (up to 3 min) and up to 30 s waiting for the API to answer again
  restartApi: (id: string) => apiClient.post(`/api/servers/${id}/restart-api`, null, { timeout: 290000 }),
  // The SSH host key kept: forgotten, the next connection keeps the key it sees (a reinstalled server)
  forgetHostKey: (id: string) => apiClient.delete(`/api/servers/${id}/ssh-host-key`),
  refreshSpace: (id: string) => apiClient.post(`/api/space/${id}/refresh`),
};

// Uploads API
export const uploadsApi = {
  listUploads: (params?: { limit?: number; offset?: number }) => apiClient.get('/api/uploads', { params }),
  getStats: () => apiClient.get('/api/uploads/stats'),
  getUpload: (id: string) => apiClient.get(`/api/uploads/${id}`),
  retryUpload: (id: string) => apiClient.post(`/api/uploads/${id}/retry`),
  // The backend waits for the running transfer to stop (up to 10 s)
  cancelUpload: (id: string) => apiClient.post(`/api/uploads/${id}/cancel`, null, { timeout: 30000 }),
  deleteUpload: (id: string) => apiClient.delete(`/api/uploads/${id}`),
  // Held for a merge by hand (not on a server yet; a queued one is stopped first, up to 10 s)
  hold: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/hold`, null, { timeout: 30000 }),
  setVersion: (id: string, version: string | null) => apiClient.put<Upload>(`/api/uploads/${id}/version`, { version }),
  // A file held for a merge: uploaded as it is, or deleted with its file
  uploadHeld: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/hold/upload`),
  // An episode that waits for the user (issue #236)
  uploadPaused: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/paused/upload`),
  // A WEB-DL film (issue #237): its service, by name or tag, and one that is not a WEB-DL after all
  setWebService: (id: string, service: string) => apiClient.put<Upload>(`/api/uploads/${id}/web`, { service }),
  answerDv5: (id: string, wait: boolean) => apiClient.post<Upload>(`/api/uploads/${id}/web/dv5`, { wait }),
  joinAgain: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/web/join`),
  notWebDl: (id: string) => apiClient.delete<Upload>(`/api/uploads/${id}/web`),
  deleteHeld: (id: string) => apiClient.post(`/api/uploads/${id}/hold/delete`),
  // The twin on another machine (issue #85): what fetching it would do, and the copy
  twin: (id: string) => apiClient.get<TwinPlan>(`/api/uploads/${id}/twin`),
  fetchTwin: (id: string) => apiClient.post<TwinFetch>(`/api/uploads/${id}/twin/fetch`),
  cancelTwinFetch: (id: string) => apiClient.delete<TwinFetch>(`/api/uploads/${id}/twin/fetch`),
  // ffprobe on the local file; slow on a network share
  probeMedia: (id: string) => apiClient.post(`/api/uploads/${id}/media`, null, { timeout: 60000 }),
  checkTorrent: (id: string) => apiClient.post(`/api/uploads/${id}/torrent/check`, null, { timeout: 120000 }),
  removeTorrent: (id: string) => apiClient.post(`/api/uploads/${id}/torrent/remove`, null, { timeout: 45000 }),
  // The source .torrent given by hand: for this upload, or for the uploads with its info hash
  addTorrentFile: (id: string, file: File) =>
    apiClient.post<Upload>(`/api/uploads/${id}/torrent/file`, file, {
      params: { name: file.name },
      headers: { 'Content-Type': 'application/x-bittorrent' },
    }),
  importTorrentFile: (file: File) =>
    apiClient.post<{ name: string; infoHash: string; tracker: string; uploadIds: string[] }>('/api/uploads/torrent-file', file, {
      params: { name: file.name },
      headers: { 'Content-Type': 'application/x-bittorrent' },
    }),
  // The source .torrent kept once added by hand
  torrentFileUrl: (id: string) => `/api/uploads/${id}/torrent/file`,
  // The file itself, while it is on this machine, or a clip of it cut without re-encoding
  fileUrl: (id: string) => `/api/uploads/${id}/file`,
  clipUrl: (id: string, from: 'start' | 'end' | number, minutes: number) =>
    `/api/uploads/${id}/clip?${new URLSearchParams({ from: String(from), minutes: String(minutes) })}`,
  // One frame of the film as a JPEG (#152), at a time in seconds
  // keyframe: the key frame at or just before the time, much quicker to read (the timeline, #176)
  frameUrl: (id: string, at: number, width = 320, keyframe = false) =>
    `/api/uploads/${id}/frame?${new URLSearchParams({
      at: String(Math.max(0, Math.round(at * 1000) / 1000)),
      width: String(width),
      ...(keyframe ? { key: '1' } : {}),
    })}`,
};

// local: a file not uploaded yet, released on the machine of its download client instead
const localParams = (local: boolean) => (local ? { local: 1 } : undefined);

// Release API: rename on the server, then the tracker command (ITTUP / Unit3Dup)
export const releaseApi = {
  // May probe the file again (on the server for an upload whose local file is gone)
  proposal: (id: string, local = false) =>
    apiClient.get<ReleaseProposal>(`/api/uploads/${id}/release`, { params: localParams(local), timeout: 120000 }),
  preview: (id: string, flags: ReleaseFlags, local = false) =>
    apiClient.post<ReleasePreview>(`/api/uploads/${id}/release/preview`, flags, { params: localParams(local) }),
  // Local: its upload stops first (up to 10 s)
  confirm: (id: string, flags: ReleaseFlags, overwrite = false, local = false) =>
    apiClient.post<Upload>(`/api/uploads/${id}/release`, { ...flags, overwrite }, { params: localParams(local), timeout: 60000 }),
  run: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/release/run`),
  answer: (id: string, text: string) => apiClient.post(`/api/uploads/${id}/release/input`, { text }, { timeout: 30000 }),
  stop: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/release/stop`, null, { timeout: 30000 }),
  // Looks again for the torrent of a local release in its client
  seeding: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/release/seeding`, null, { timeout: 60000 }),
  dismiss: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/release/dismiss`),
  // Looks for the file and its .torrent on the server, then probes it there
  link: (id: string) => apiClient.post<Upload>(`/api/uploads/${id}/release/link`, null, { timeout: 180000 }),
  torrentUrl: (id: string) => `/api/uploads/${id}/release/torrent`,
  // A .torrent given by hand: the file itself as the body
  addTorrent: (id: string, file: File) =>
    apiClient.put<Upload>(`/api/uploads/${id}/release/torrent`, file, {
      params: { name: file.name },
      headers: { 'Content-Type': 'application/x-bittorrent' },
      timeout: 60000,
    }),
};

// Download clients API (qBittorrent)
export const clientsApi = {
  listClients: () => apiClient.get('/api/clients'),
  createClient: (data: Record<string, unknown>) => apiClient.post('/api/clients', data),
  updateClient: (id: string, data: Record<string, unknown>) => apiClient.put(`/api/clients/${id}`, data),
  // The SSH host key kept for the local release, forgotten (a reinstalled machine)
  forgetHostKey: (id: string) => apiClient.delete(`/api/clients/${id}/ssh-host-key`),
  deleteClient: (id: string) => apiClient.delete(`/api/clients/${id}`),
  testClient: (id: string) => apiClient.post(`/api/clients/${id}/test`, null, { timeout: 45000 }),
};

// Source torrents' .torrent files sent before their upload exists (the plan, scripts, by hand)
export const sourceTorrentsApi = {
  list: () => apiClient.get<SourceTorrent[]>('/api/source-torrents'),
  add: (file: File) =>
    apiClient.post<SourceTorrent>('/api/source-torrents', file, {
      params: { name: file.name },
      headers: { 'Content-Type': 'application/x-bittorrent' },
    }),
  remove: (infoHash: string) => apiClient.delete(`/api/source-torrents/${infoHash}`),
  fileUrl: (infoHash: string) => `/api/source-torrents/${infoHash}/file`,
};

/** The keys of the rips (issue #198): only whether they are set. makemkv is null with MakeMKV in its container. */
export interface RipKeys {
  tmdb: { isSet: boolean; fromEnv: boolean };
  makemkv: { isSet: boolean; installed: boolean } | null;
}

// Rips API (film discs ripped with MakeMKV)
export const ripsApi = {
  listRips: () => apiClient.get<{ status: RipperStatus; rips: Rip[] }>('/api/rips'),
  getRip: (id: string) => apiClient.get<Rip>(`/api/rips/${id}`),
  // queue: false only saves the choice, the rip is not started
  chooseRip: (id: string, choice: { titleIndex?: number; tmdbId?: number; secondLanguage?: string | null; queue?: boolean }) =>
    apiClient.post<Rip>(`/api/rips/${id}/choose`, choice),
  retryRip: (id: string) => apiClient.post<Rip>(`/api/rips/${id}/retry`),
  remuxRip: (id: string) => apiClient.post<Rip>(`/api/rips/${id}/remux`),
  // With a choice (issue #189): another title, film, second language or version, or the disc read again
  ripAgain: (id: string, choice: RipAgainChoice = {}) => apiClient.post<Rip>(`/api/rips/${id}/rip-again`, choice),
  skipRip: (id: string) => apiClient.post<Rip>(`/api/rips/${id}/skip`),
  // Hold for merge: its file is held as it arrives
  setHold: (id: string, hold: boolean) => apiClient.put<Rip>(`/api/rips/${id}/hold`, { hold }),
  setVersion: (id: string, version: string | null) => apiClient.put<Rip>(`/api/rips/${id}/version`, { version }),
  removeRip: (id: string) => apiClient.delete(`/api/rips/${id}`),
  joinRips: (ripIds: string[], tmdbId?: number) => apiClient.post<Rip[]>('/api/rips/join', { ripIds, tmdbId }),
  getKeys: () => apiClient.get<RipKeys>('/api/rips/keys'),
  // One left out stays as it is, an empty one is removed
  setKeys: (keys: { tmdb?: string; makemkv?: string }) => apiClient.put<RipKeys>('/api/rips/keys', keys),
  clearSkippedRips: () => apiClient.post<{ removed: number }>('/api/rips/clear-skipped'),
  setExclusions: (settings: { patterns?: string[]; folders?: string[]; arriveComplete?: boolean }) =>
    apiClient.put<{
      exclusions: string[];
      ignoredFolders: string[];
      arriveComplete: boolean;
      removed: number;
      skipped: number;
      restored: number;
    }>('/api/rips/exclusions', settings),
  // Subfolders of a folder of the downloads ("" for the downloads folder)
  listFolders: (path: string) =>
    apiClient.get<{ path: string; folders: string[] }>('/api/rips/folders', { params: { path: path || undefined } }),
  searchTmdb: (query: string, year?: number | null) =>
    apiClient.get<TmdbMovie[]>('/api/rips/tmdb/search', { params: { query, year: year || undefined } }),
};

// The merge settings: Dyadrr's choices, the inputs after a merge, its video check, "Hold every new file"
export interface MergeSettings {
  choices: MergeChoiceSettings;
  inputs: MergeInputsAfter;
  mergedUpload: MergeMergedUpload;
  videoCheck: MergeVideoCheck;
  holdAll: boolean;
}

// Merge API (Dyadrr: the Italian audio of one rip into the better video of another)
export const mergeApi = {
  getStatus: () => apiClient.get<{ status: MergeStatus }>('/api/merge'),
  getSettings: () => apiClient.get<MergeSettings>('/api/merge/settings'),
  saveSettings: (settings: {
    choices?: Partial<MergeChoiceSettings>;
    inputs?: MergeInputsAfter;
    mergedUpload?: MergeMergedUpload;
    videoCheck?: MergeVideoCheck;
    holdAll?: boolean;
  }) =>
    apiClient.put<MergeSettings>('/api/merge/settings', settings),
  // Pairs planned before their files arrive (also the plan's and scripts', through the API)
  listPlans: () => apiClient.get<MergePlan[]>('/api/merge/plans'),
  // Asks every download client for its torrents
  planCandidates: () => apiClient.get<MergePlanCandidates>('/api/merge/plans/candidates', { timeout: 45000 }),
  createPlan: (body: {
    files: { infoHash?: string; name?: string; ripId?: string; uploadId?: string; label?: string }[];
    originalLanguage?: string;
  }) => apiClient.post<MergePlan>('/api/merge/plans', body, { timeout: 90000 }),
  pairPlan: (id: string) => apiClient.post<MergePlan>(`/api/merge/plans/${id}/pair`, null, { timeout: 60000 }),
  removePlan: (id: string) => apiClient.delete(`/api/merge/plans/${id}`),
  // The Dolby Vision of a WEB-DL into the UHD of a disc (issue #272)
  listDvPairs: () => apiClient.get<DvPair[]>('/api/merge/dv'),
  dvCandidates: () => apiClient.get<DvCandidates>('/api/merge/dv/candidates'),
  createDvPair: (videoId: string, dvId: string) => apiClient.post<DvPair>('/api/merge/dv', { videoId, dvId }, { timeout: 60000 }),
  retryDvPair: (id: string) => apiClient.post<DvPair>(`/api/merge/dv/${id}/retry`, null, { timeout: 60000 }),
  stopDvPair: (id: string) => apiClient.post<DvPair>(`/api/merge/dv/${id}/stop`),
  removeDvPair: (id: string) => apiClient.delete(`/api/merge/dv/${id}`),
  listCandidates: () => apiClient.get<MergeCandidate[]>('/api/merge/candidates'),
  listPairs: () => apiClient.get<MergePair[]>('/api/merge/pairs'),
  getPair: (id: string) => apiClient.get<MergePair>(`/api/merge/pairs/${id}`),
  // TMDB lookups for the original language can take a while
  createPair: (uploadIds: [string, string], originalLanguage?: string | null, inputNames?: [string | null, string | null]) =>
    apiClient.post<MergePair>('/api/merge/pairs', { uploadIds, originalLanguage, inputNames }, { timeout: 60000 }),
  // What pairing the two files renames (TMDB lookups for the film's name)
  inputNames: (uploadIds: [string, string]) =>
    apiClient.get<MergeInputNames>('/api/merge/input-names', { params: { uploadIds: uploadIds.join(',') }, timeout: 60000 }),
  // marks: the points marked by hand, the start of the end credits (#164) and the boundaries of
  // the film in common (#168); null for the one measured, left out to keep the pair's
  analyzePair: (id: string, originalLanguage?: string | null, marks: Partial<HandMarks> = {}) =>
    apiClient.post<MergePair>(`/api/merge/pairs/${id}/analyze`, {
      ...(originalLanguage === undefined ? {} : { originalLanguage }),
      ...marks,
    }),
  // The points marked by hand saved on the pair (#175): no analysis on an eligible or merged pair
  setMarks: (id: string, marks: Partial<HandMarks>) => apiClient.put<MergePair>(`/api/merge/pairs/${id}/marks`, marks),
  cancelPair: (id: string) => apiClient.post<MergePair>(`/api/merge/pairs/${id}/cancel`),
  removePair: (id: string) => apiClient.delete(`/api/merge/pairs/${id}`),
  // The two files of a merged pair as they stand now, and deleting some of them (issue #144)
  pairInputs: (id: string) => apiClient.get<MergeInputNow[]>(`/api/merge/pairs/${id}/inputs`),
  deleteInputs: (id: string, uploadIds: string[]) => apiClient.post<MergePair>(`/api/merge/pairs/${id}/inputs/delete`, { uploadIds }),
  // Dyadrr's full reports: the analysis, and the merge's
  getReport: (id: string) => apiClient.get<DyadrrReport>(`/api/merge/pairs/${id}/report`),
  getMergeReport: (id: string) => apiClient.get<DyadrrReport>(`/api/merge/pairs/${id}/merge-report`),
  reportUrl: (id: string, merge = false, download = false) =>
    `/api/merge/pairs/${id}/${merge ? 'merge-report' : 'report'}${download ? '?download=1' : ''}`,
  // The history of the reports (#271)
  reports: (params: { command?: JobCommand; q?: string; before?: string }) =>
    apiClient.get<{ reports: JobReportRow[]; next: string | null }>('/api/merge/reports', { params }),
  jobReport: (job: string) => apiClient.get<{ row: JobReportRow; report: DyadrrReport }>(`/api/merge/reports/${encodeURIComponent(job)}`),
  jobReportUrl: (job: string) => `/api/merge/reports/${encodeURIComponent(job)}?download=1`,
  // The merged file's default name (TMDB lookups), and whether a file with that name is there
  mergePreview: (id: string, name?: string) =>
    apiClient.get<{ outputName: string; existsLocally: boolean; existsOnServer: boolean; inputsAfter: MergeInputsAfter; tracks: MergeTracks | null }>(
      `/api/merge/pairs/${id}/merge-preview`,
      { params: { name: name || undefined }, timeout: 60000 }
    ),
  mergePair: (id: string, body: { choices: Record<string, string>; tracks?: TrackPicks; outputName: string; replaceExisting?: boolean }) =>
    apiClient.post<MergePair>(`/api/merge/pairs/${id}/merge`, body, { timeout: 60000 }),
};

// Space API
export const spaceApi = {
  getAllSpace: () => apiClient.get('/api/space'),
  getServerSpace: (id: string) => apiClient.get(`/api/space/${id}`),
};

// System API (the machine the backend runs on)
/** A variable set only in the compose (issue #224): the value in use and where it comes from. */
export interface ComposeSetting {
  key: string;
  group: 'modules' | 'folders' | 'uploads' | 'rips' | 'tmdb' | 'logs' | 'other';
  value: string;
  isSet?: boolean; // only for a key or a code, whose value never comes
  source: 'compose' | 'default';
  ignored?: string; // what the compose says, when it was not understood
}

/** Where the folders are (issue #284): in `root` (DATA_DIR), relative to it; whole paths when root is ''. */
export type FolderKey = 'downloads' | 'rip' | 'webdl' | 'merge' | 'seeding';
export interface FoldersView {
  root: string;
  pending: boolean; // to be confirmed: nothing runs until then
  folders: { key: FolderKey; value: string; default: string; exists: boolean }[];
  available: string[]; // the folders there, to choose from
}

/** The release on this machine (issue #285): of a key, only whether it is set. */
export interface ReleaseSettings {
  destination: 'server' | 'local';
  clients: { id: string; name: string; via: 'ITTUP' | 'SSH' }[];
  ittup: {
    available: boolean; // its volume is mounted, and everything is in one folder
    seen: number | null;
    alive: boolean;
    version: string;
    options: Record<string, boolean | string | number>;
    sharedTmdb: boolean; // the TMDB key is the one of Wayfinderr
    missing: string[]; // the keys still to set; IMAGE_HOST: any of the image hosts
    error?: string;
  };
}

export const systemApi = {
  getRelease: () => apiClient.get<ReleaseSettings>('/api/system/release'),
  setRelease: (data: { destination?: ReleaseSettings['destination']; ittup?: Record<string, string | boolean | null> }) =>
    apiClient.put<ReleaseSettings>('/api/system/release', data),
  importIttup: (config: string) => apiClient.put<ReleaseSettings>('/api/system/release/ittup.json', { config }),
  getFolders: () => apiClient.get<FoldersView>('/api/system/folders'),
  setFolders: (folders: Record<FolderKey, string>) =>
    apiClient.put<FoldersView & { moved: number; left: number; unknown: number }>('/api/system/folders', folders, { timeout: 120_000 }),
  getDisks: () => apiClient.get('/api/system/disks'),
  getCompose: () => apiClient.get<ComposeSetting[]>('/api/system/compose'),
};

export default apiClient;

// Log history: Wayfinderr, the Dyadrr runner and the Dyadrr jobs, by day (LOG_RETENTION_DAYS, LOG_MAX_SIZE_MB)
const logParams = (query: LogQuery) => {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params[key] = Array.isArray(value) ? value.join(',') : String(value);
  }
  return params;
};

export const logsApi = {
  list: (query: LogQuery) => apiClient.get<LogPage>('/api/logs', { params: logParams(query), timeout: 60000 }),
  info: () => apiClient.get<LogsInfo>('/api/logs/info'),
  downloadUrl: (query: LogQuery) => `/api/logs/download?${new URLSearchParams(logParams(query)).toString()}`,
};
