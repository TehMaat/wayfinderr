import { create } from 'zustand';
import type { ServerType } from './server-types';
import type { Explanation } from './explain';
import { clientsApi, mergeApi, ripsApi, serversApi, spaceApi, systemApi, uploadsApi, type FoldersView, type ReleaseSettings } from './api';
import { publishApi, type PublishStatus } from './publish';
import type { Dv5Question, Join } from './series';
import { mergeUploadList, putUpload } from './upload-list';

// HELD: kept for a merge (MERGE_ENABLED), uploaded only when released by hand
// MERGED: an input of a merge, done through the merged file
// PAUSED: an episode of a series of the plan (issue #236) or a WEB-DL film (issue #237), ready, that waits for the user; or a film that
// waits for its name, to be released on this machine (issue #285)
export type UploadStatus = 'PENDING' | 'QUEUED' | 'UPLOADING' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'CANCELLED' | 'HELD' | 'MERGED' | 'PAUSED';

// Why a file is held: no Italian audio, a twin of the same film around, or maybe one;
// by hand (the upload, its rip, or "hold every new file"), or a side of a planned pair
export type HoldKind = 'NO_ITALIAN' | 'TWIN' | 'POSSIBLE_TWIN' | 'MANUAL' | 'PLANNED' | 'DV';

/** The twin of a held file in a search-only client of another machine (issue #85) */
export interface RemoteTwin {
  clientId: string;
  clientName: string;
  hash: string;
  torrent: string;
  filename: string | null; // the MKV in the torrent
  path: string | null; // where it is on that machine, over SSH
  size: string | null; // bytes
  hasItalianAudio: boolean | null; // null: not read
  fetchable: boolean;
  reason: string | null; // why it cannot be fetched
  fetchedPath?: string | null; // its copy in the watch folder, once fetched
}

export type TwinFetchStatus = 'QUEUED' | 'WAITING' | 'COPYING' | 'DONE' | 'FAILED' | 'CANCELLED';

/** What fetching the twin would do, looked at again (GET /api/uploads/:id/twin) */
export interface TwinPlan {
  twin: RemoteTwin;
  target: string | null;
  exists: boolean; // a file with that name is in the watch folder already
  partBytes: string; // what an earlier copy left, resumed
  freeBytes: string | null;
  needBytes: string | null;
  state: TwinFetch | null;
}

/** The copy of a twin into the watch folder (issue #85) */
export interface TwinFetch {
  uploadId: string;
  status: TwinFetchStatus;
  bytes: string;
  total: string;
  target: string;
  message: string | null;
}

export type TorrentStatus = 'NO_MATCH' | 'REVIEW' | 'WAITING' | 'REMOVED' | 'ERROR';

// Rename on the server, then the tracker command (ITTUP / Unit3Dup)
export type ReleaseStatus =
  | 'CONFIRM'
  | 'RENAMED'
  | 'QUEUED'
  | 'RUNNING'
  | 'NEEDS_INPUT'
  | 'DONE'
  | 'SKIPPED'
  | 'UNKNOWN'
  | 'FAILED'
  | 'CANCELLED';

// The question the tracker command waits on
export interface ReleasePrompt {
  kind: 'tmdb' | 'duplicate' | 'trailer' | 'text';
  text: string;
}

export interface ReleaseFlags {
  title: string;
  year: string;
  version: string;
  remux: boolean;
  // A Theatrical version: whether it goes in the name, asked every time (null: not answered)
  theatrical?: 'write' | 'omit' | null;
  // An episode (issue #236): the whole name, typed or as its template gives it
  name?: string;
}

// Where a version chosen beforehand comes from (issue #108)
export type VersionOrigin = 'upload' | 'rip' | 'torrent' | 'plan' | 'merge' | 'film';

export interface VersionSource {
  origin: VersionOrigin;
  version: string; // "" none
  from: string | null;
}

export interface ReleaseVersion {
  version: string | null; // null: not chosen, or to choose
  origin: VersionOrigin | null;
  from: string | null;
  toChoose: boolean; // the sources disagree: chosen by hand before the rename
  sources: VersionSource[];
}

export interface ReleaseAnalysis {
  video: {
    resolution: string | null;
    width: number;
    height: number;
    codec: string | null;
    dv: boolean;
    dvProfile: number | null;
    hdr: string | null;
  };
  audio: { codec: string; language: string }[];
  audioStreams: { index: number; codec: string; language: string; channels: number | null; bitrate: number | null; title: string | null }[];
  subtitles: string[];
  extraLanguages: { audio: string[]; subtitles: string[] };
}

export interface ReleaseProposal {
  analysis: ReleaseAnalysis;
  defaults: ReleaseFlags;
  versions: string[];
  version: ReleaseVersion;
  suggestedVersion: string | null; // what the names say: only offered
  rip: { tmdbId: number | null; title: string | null; year: number | null } | null;
  remotePath: string;
  releaseDir: string;
  releaseTag: string | null;
  hasTrackerCommand: boolean;
  // Where it is released: the server, or the machine of a download client (local)
  target: { name: string; local: boolean };
  // An episode, a season pack or a WEB-DL film (issues #236, #244 and #237): the name of its template, what
  // the files do not give, (pack) the episodes that would give another name and (film) the tag of its
  // service among those to choose; null for the others
  episode: {
    name: string;
    missing: string[];
    files?: string[];
    others?: string[];
    film?: { service: string; services: { name: string; tag: string }[] };
  } | null;
}

export interface ReleasePreview {
  filename: string;
  folder: string;
  path: string;
  autoHybrid: boolean;
  error: string | null;
  files?: string[]; // of a season pack: the names in its folder
}

export const UPLOAD_STATUSES: UploadStatus[] = ['UPLOADING', 'QUEUED', 'PENDING', 'PAUSED', 'HELD', 'COMPLETED', 'MERGED', 'FAILED', 'CANCELLED', 'SKIPPED'];

export interface Upload {
  id: string;
  filename: string;
  filepath: string;
  size: string; // bytes, serialized as string by the API
  status: UploadStatus;
  progress: number;
  progressBytes: string;
  hasItalianAudio: boolean;
  hasItalianSubtitles: boolean;
  mediaInfo: string | null;
  serverId: string | null;
  server?: { id: string; name: string; sshPath?: string } | null;
  // Released on the machine of this download client instead of uploaded
  localClientId: string | null;
  localClient?: { id: string; name: string } | null;
  currentRetryCount: number;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  // Source torrent cleanup (null until checked)
  torrentStatus: TorrentStatus | null;
  torrentClientId: string | null;
  torrentHash: string | null;
  torrentName: string | null;
  torrentScore: number | null;
  torrentMessage: string | null;
  torrentTracker: string | null; // the torrent's tracker host, kept once it is removed
  torrentFileName: string | null; // its .torrent, added by hand or sent beforehand (downloaded with uploadsApi.torrentFileUrl)
  // Where the file is on the server (null for uploads before it was stored)
  remotePath: string | null;
  remoteFound: boolean | null; // false: looked for on the server and not found
  // Release: renamed on the server, then uploaded to the tracker
  releaseStatus: ReleaseStatus | null;
  releaseName: string | null;
  releasePrompt: string | null; // JSON ReleasePrompt
  releaseLog?: string | null; // only from GET /api/uploads/:id
  releaseMessage: string | null;
  releaseStartedAt: string | null;
  releaseCompletedAt: string | null;
  // The .torrent the tracker gave back (downloaded with releaseApi.torrentUrl)
  releaseTracker: string | null;
  releaseTorrentName: string | null;
  releaseTorrentPath: string | null;
  releaseTorrentHash: string | null;
  // Released locally: whether its torrent is in the client after the upload (issue #285); null: not looked for
  releaseSeeding: 'OK' | 'MISSING' | 'NO_FILES' | 'STOPPED' | 'UNKNOWN' | null;
  tmdbId: number | null; // the film on TMDB the tracker command went on with
  // Held for a merge (status HELD): why, and the twin found
  holdKind: HoldKind | null;
  holdMessage: string | null;
  // Its twin on another machine, and the copy of it (issue #85)
  holdTwin?: RemoteTwin | null;
  twinFetch?: TwinFetch | null;
  // The version its release name starts from: version chosen by hand (null: from its sources)
  version: string | null;
  releaseVersion?: ReleaseVersion;
  // A season pack (issue #244): its files, filename is then its folder
  pack?: { name: string; size: number; code: string; italian: boolean }[] | null;
  // An episode or a pack of a series: tmdbId is then the one of the series
  series?: boolean;
  // A film that arrived as a WEB-DL (issue #237): what its name says; tag "" when the service is not in the
  // table, signs of a disc found in the file
  web?: { title: string; year: number | null; tmdbId: number | null; service: string; tag: string; signs: string; toJoin: boolean; join: Join | null; dv5: Dv5Question | null } | null;
  // Its file is still on this machine and can be downloaded (uploadsApi.fileUrl, clipUrl)
  localFile?: boolean;
  // Held and ripped again (issue #184): no file until its rip is done, then the new one comes back here
  ripAgain?: RipAgainState | null;
  createdAt: string;
  updatedAt: string;
}

export interface TorrentClient {
  id: string;
  name: string;
  url: string;
  username: string | null;
  category: string | null;
  hasPassword: boolean;
  hasApiKey: boolean;
  enabled: boolean;
  autoRemove: boolean;
  deleteFiles: boolean;
  // Pause every torrent below this many GB free on this machine (null = off)
  minFreeGB: number | null;
  spacePausedAt: string | null;
  spaceMessage: string | null;
  // Local release: files not uploaded yet are moved and sent to the tracker from this machine, with
  // ITTUP in its container (issue #285) or a command over SSH
  localRelease: boolean;
  localVia: 'ITTUP' | 'SSH';
  sshHost: string | null;
  sshPort: number;
  sshUsername: string | null;
  hasSshPassword: boolean;
  // SHA256:… of the SSH host key, kept at the first connection (null: none yet)
  sshHostKey: string | null;
  hostWatchDir: string | null; // the watch folder as that machine sees it
  hostSeriesDir: string | null; // the series folder, as that machine sees it
  releaseDir: string | null;
  releaseTag: string | null;
  trackerCommand: string | null;
  packCommand: string | null; // the same for a season pack, which is a folder
  // Search only (issue #85): a client of another machine, only searched for twins
  searchOnly: boolean;
  qbitDir: string | null; // its downloads folder as qBittorrent sees it
  sshDir: string | null; // the same folder over SSH
  createdAt: string;
}

/** Where a server's space was read: its storage API, or over SSH while the API is unreachable */
export type SpaceSource = 'api' | 'quota' | 'disk';

export interface Server {
  id: string;
  name: string;
  // ULTRA | SEEDBOX | SSH (lib/server-types.ts); the Ultra-API endpoint is Ultra.cc only
  type: ServerType;
  apiEndpoint: string | null;
  hasApiToken: boolean;
  sshHost: string;
  sshPort: number;
  sshUsername: string;
  sshPath: string;
  hasSshPassword: boolean;
  // SHA256:… of the SSH host key, kept at the first connection (null: none yet)
  sshHostKey: string | null;
  maxRetries: number;
  backoffStrategy: string;
  mediaCheckPolicy: string;
  // Release: renamed into releaseDir/<name>/, then trackerCommand runs on it
  releaseDir: string;
  releaseTag: string | null;
  trackerCommand: string | null;
  packCommand: string | null; // the same for a season pack, which is a folder
  releaseAuto: boolean;
  // Ultra-API restart over SSH: automatic when unreachable, last run and why it failed
  autoRestartApi: boolean;
  apiRestartAt: string | null;
  apiRestartError: string | null;
  apiRestarting: boolean;
  lastSpaceCheckAt: string | null;
  // From /api/space (missing until loaded). reachable: the space could be read
  // (API, else SSH); apiReachable: from the API (null: a type without one)
  reachable?: boolean;
  apiReachable?: boolean | null;
  spaceSource?: SpaceSource | null;
  freeSpaceBytes?: string;
  usedSpaceBytes?: string;
  totalSpaceBytes?: string;
}

export interface LocalFolder {
  key: 'watch' | 'series' | 'downloads' | 'data' | 'logs';
  label: string;
  path: string;
}

/** A filesystem on the backend machine holding one or more of its folders */
export interface LocalDisk {
  id: string;
  mountPoint: string;
  device: string | null;
  fsType: string | null;
  kind: 'disk' | 'network' | 'shared' | 'memory' | 'other';
  totalBytes: string;
  freeBytes: string;
  usedBytes: string;
  folders: LocalFolder[];
}

export interface LocalDiskReport {
  sameDisk: boolean;
  disks: LocalDisk[];
  missing: (LocalFolder & { error: string })[];
}

export interface Stats {
  total: number;
  byStatus: Partial<Record<UploadStatus, number>>;
  byServer: Record<string, number>;
  completedBytes: string;
  queueSize: number;
}

export type RipStatus =
  | 'WAITING'
  | 'QUEUED'
  | 'UNPACKING'
  | 'SCANNING'
  | 'RIPPING'
  | 'JOINING'
  | 'DONE'
  | 'NEEDS_ATTENTION'
  | 'FAILED'
  | 'SKIPPED';

/** Where a RAR archive is unpacked: next to the downloads, or next to the watch folder */
export type UnpackDisk = 'downloads' | 'watch';

export interface DiscStream {
  type: 'video' | 'audio' | 'subtitle';
  lang?: string; // ISO 639-2 (ita, eng)
  langName?: string;
  codec?: string;
  channels?: number;
  forced: boolean;
  commentary: boolean;
}

export interface DiscTitle {
  index: number;
  name?: string;
  durationSec: number;
  sizeBytes: number;
  chapters: number;
  segmentsMap?: string;
  sourceFile?: string;
  outputFileName?: string;
  angle?: string;
  streams: DiscStream[];
}

export interface TmdbMovie {
  id: number;
  title: string;
  originalTitle: string;
  originalLanguage: string;
  year: number | null;
}

export interface Rip {
  id: string;
  sourcePath: string; // an archive: its first volume
  sourceType: 'ISO' | 'BDMV' | 'DVD' | 'RAR';
  downloadName: string;
  status: RipStatus;
  reason: string | null;
  // makemkv, or remux: ripped by the backend with mkvmerge/ffmpeg after MakeMKV failed
  engine: 'makemkv' | 'remux';
  // RAR archive: the film inside (once listed) and the disk it is unpacked on (null when not unpacked)
  contentType: 'ISO' | 'BDMV' | 'DVD' | 'MKV' | null;
  contentPath: string | null;
  unpackBytes: string | null; // bytes, serialized as string by the API
  unpackedTo: UnpackDisk | null;
  discName: string | null;
  titles: DiscTitle[] | null; // null until the disc is scanned
  titleIndex: number | null;
  // Discs of one film joined by hand: the first part's id, and this disc's place (1, 2...)
  joinId: string | null;
  joinPart: number | null;
  tmdbId: number | null;
  title: string | null; // localized (Italian) title
  originalTitle: string | null;
  originalLanguage: string | null; // ISO 639-1
  year: number | null;
  // The film was chosen by hand (Choose…, Join discs…): kept on Retry
  filmChosen: boolean;
  // ISO 639-2: audio kept beside the kept language when the disc has none in the original one (chosen by hand)
  secondLanguage: string | null;
  // Hold for merge: its file is held as it arrives (set before the rip is done)
  holdForMerge: boolean;
  version: string | null; // the film's version for the release name: null not chosen, "" none
  jobId: string | null;
  progress: number;
  outputFile: string | null; // path in the watch folder (or in the downloads' unpack folder), same as the upload's
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  upload: { id: string; status: UploadStatus; progress: number } | null;
  suggestion: { title: string; year: number | null; version: string | null }; // parsed from the download name
  canRipAgain: boolean; // done, and its disc still in the downloads
  ripAgainBlocked: string | null; // why it cannot be ripped again now (its upload running, its held file in a busy pair)
}

/** What can be chosen when a film is ripped again (issue #189); left out: as before */
export interface RipAgainChoice {
  titleIndex?: number;
  tmdbId?: number;
  secondLanguage?: string | null;
  version?: string | null; // null not chosen, "" none
  rescan?: boolean; // read the disc again, then stop for the choice
}

/** The rip of a held file ripped again (issue #184): null status when the rip is gone */
export interface RipAgainState {
  ripId: string;
  ripStatus: RipStatus | null;
  reason: string | null;
  discPresent: boolean; // its disc still in the downloads: Retry can work
}

/** Ripping setup on the backend */
export interface RipperStatus {
  enabled: boolean;
  runnerAlive: boolean;
  runnerLocal?: boolean; // MakeMKV installed on this machine, not in its container (issue #198)
  tmdbConfigured: boolean;
  language: string; // ISO 639-1, kept with the film's original language
  minLength: number; // seconds
  exclusions: string[]; // discs whose path contains one are not ripped
  ignoredFolders: string[]; // folders of the downloads never searched (relative, "/" separators)
  arriveComplete: boolean; // downloads are moved to the downloads folder once complete: no quiet wait
  // RAR archives: unrar installed, the disks they can be unpacked on (one per disk), the downloads writable
  unpack?: {
    unrar: boolean;
    disks: { disk: UnpackDisk; freeBytes: number }[];
    downloadsWritable: boolean;
  };
  // Ripping without MakeMKV: mkvmerge (Blu-ray), 7-Zip (ISO images), ffmpeg with DVD support
  remux?: { mkvmerge: boolean; sevenZip: boolean; dvd: boolean } | null;
}

// Merging with Dyadrr (MERGE_ENABLED): the dyadrr container's runner checks in every 5 s
export interface MergeStatus {
  enabled: boolean;
  languageSupported: boolean; // Dyadrr only works with Italian (RIP_LANGUAGE=it)
  language: string;
  runnerAlive: boolean;
  runnerLastSeen: number | null; // seconds since the runner last checked in
  held: number; // files held for a merge
  singleFolder: boolean; // one folder for everything (DATA_DIR): needs Dyadrr 0.44.0
}

// Dyadrr's choices (its docs/en/cli.md): a fixed value for every merge, or 'ask' each time;
// videoOffset (merge at the offset of the video, #138) is never a setting, always confirmed
export type MergeChoiceName = 'tail' | 'italian' | 'referenceItalianSubs' | 'edgeMismatch' | 'videoOffset';
export type MergeSettingChoiceName = Exclude<MergeChoiceName, 'videoOffset'>;
export type MergeChoiceSettings = Record<MergeSettingChoiceName, string>;
// Dyadrr's video check (--video-check): off, a diagnosis of a refusal, or the offset of the merge
export type MergeVideoCheck = 'off' | 'diagnose' | 'merge';

// A source torrent's .torrent sent before its upload exists (the plan, a script, by hand): copied
// into its upload once the rip of its download is done (GET /api/source-torrents)
export interface SourceTorrent {
  infoHash: string;
  name: string; // the torrent's folder, or its file
  fileName: string;
  size: string; // BigInt as a string
  tracker: string;
  tmdbId: number | null;
  label: string | null;
  version: string | null; // the film's version for the release name: null not given, "" none
  origin: string | null; // "plan", a script's name, null by hand
  attachedAt: string | null;
  createdAt: string;
  uploadIds: string[]; // the uploads it was copied into
}

// A pair planned before its files arrive (by hand, by the plan or a script): each side is a download,
// by its torrent's info hash and/or its name, held as it arrives; paired once both are there
export type MergePlanStatus = 'WAITING' | 'PAIRED' | 'ERROR';

export interface MergePlanSide {
  infoHash: string | null;
  name: string | null;
  label: string | null;
  uploadId: string | null;
  upload: { id: string; filename: string; status: UploadStatus } | null;
  rip: { id: string; status: RipStatus; progress: number } | null;
}

export interface MergePlan {
  id: string;
  status: MergePlanStatus;
  files: [MergePlanSide, MergePlanSide];
  tmdbId: number | null;
  originalLanguage: string | null;
  version: string | null; // the film's version for the merged file's release name: null not given, "" none
  origin: string | null; // "plan", a script's name, null by hand
  pairId: string | null;
  message: string | null;
  createdAt: string;
  updatedAt: string;
}

// The Dolby Vision of a WEB-DL put into the UHD in HDR10 of a disc (issue #272, GET /api/merge/dv)
export interface DvFile {
  uploadId: string;
  filename: string;
  status: UploadStatus | null; // null: its upload was removed
}
export interface DvPair {
  id: string;
  title: string;
  tmdbId: number | null;
  base: DvFile;
  dv: DvFile;
  join: Join;
  output: { id: string; filename: string; status: UploadStatus } | null;
  createdAt: string;
}
// The files that can be chosen (GET /api/merge/dv/candidates)
export interface DvCandidate {
  id: string;
  filename: string;
  status: UploadStatus;
  hdr: string;
  size: string;
  hasItalianAudio: boolean;
}
export interface DvCandidates {
  video: DvCandidate[];
  dv: DvCandidate[];
  problem: string; // why nothing can be joined, "" when it can
}

// What a pair can be planned with (GET /api/merge/plans/candidates)
export interface MergePlanCandidates {
  rips: { id: string; downloadName: string; status: RipStatus; title: string | null; year: number | null }[];
  torrents: { infoHash: string; name: string; downloadName: string; client: string; progress: number }[];
  uploads: { id: string; filename: string; status: UploadStatus; holdKind: HoldKind | null }[];
  problems: string[];
}

export type MergePairStatus = 'ANALYZING' | 'ELIGIBLE' | 'REFUSED' | 'ERROR' | 'CANCELLED' | 'MERGING' | 'MERGED';
export type MergeInputsAfter = 'keep' | 'delete';
// The merged file: held until uploaded by hand, or uploaded at once (#172)
export type MergeMergedUpload = 'manual' | 'auto';

// What the page shows of the merge's report
export interface MergeResult {
  decision: 'eligible' | 'refused' | 'error' | 'cancelled';
  reasons: { code: string; message: string; explanation?: Explanation | null }[];
  delivered: boolean;
  sizeBytes: number | null;
  durationMs: number | null;
  droppedSubtitles: unknown[];
  expect: { result: 'pass' | 'fail'; differences: string[] } | null;
  warnings: { code: string; message: string; source: string | null; explanation?: Explanation | null }[];
}

// What the page shows of Dyadrr's analyze report (the backend keeps the whole one)
export interface MergeSummary {
  dyadrr: string | null;
  decision: 'eligible' | 'refused' | 'error' | 'cancelled';
  // explanation: Dyadrr's sentence in plain words, from 0.39.0 (#192)
  reasons: { code: string; message: string; explanation?: Explanation | null }[];
  roles: { reference: 0 | 1; donor: 0 | 1 } | null; // 0: file A, 1: file B
  measureLanguage: string | null;
  offsetMs: number | null;
  dispersionMs: number | null;
  offsetSource?: 'audio' | 'video'; // S from the video's scene cuts, confirmed before the merge
  // Dyadrr's video check, when it read the video
  video?: {
    mode: 'diagnose' | 'merge';
    result: 'constant' | 'changes' | 'insufficient';
    offsetMs: number | null;
    frames: number | null;
    validWindows: number;
    windows: number;
  } | null;
  coverage: number | null; // 0-1
  film: { startMs: number; endMs: number } | null;
  commonMaterial: { startMs: number; endMs: number } | null;
  italian: { startMs: number | null; endMs: number | null } | null;
  audio: { id: number; name: string | null; role: string; taken: boolean | null }[];
  checkpoints?: { positionMs: number; outcome: string }[]; // where each checkpoint is, and how it went
  failedChecks: { name: string; code: string | null; blocking: boolean; detail: string | null }[];
  warnings: { code: string; message: string; explanation?: Explanation | null }[];
  summary?: Explanation | null; // for an eligible pair: what Dyadrr found, in one line
  choices: {
    name: MergeChoiceName;
    needed: boolean;
    status: 'decided' | 'pending' | 'ignored' | 'not-needed';
    value: string | null;
    effects: { value: string; italianStartMs: number | null; italianEndMs: number | null; warnings: string[] }[];
  }[];
}

export interface MergeInputFile {
  uploadId: string;
  file: string;
  deletedAt: string | null;
  where: 'watch' | 'seeding' | 'elsewhere';
}

// One of the two files of a merged pair as it stands now (GET /api/merge/pairs/:id/inputs)
export type MergeInputState = 'present' | 'deleted' | 'missing' | 'seeding' | 'downloads' | 'removed' | 'moved';
export interface MergeInputNow {
  side: 'A' | 'B';
  uploadId: string;
  file: string;
  filename: string;
  uploadStatus: string | null;
  deletedAt: string | null;
  state: MergeInputState;
}

export interface MergePair {
  id: string;
  uploadAId: string;
  uploadBId: string;
  fileA: string;
  fileB: string;
  originalLanguage: string | null;
  // The start of the end credits marked by hand, passed to Dyadrr as --credits-start (#164)
  creditsStartMs: number | null;
  // The boundaries of the film in common marked by hand, passed as --common-start and --common-end (#168)
  commonStartMs: number | null;
  commonEndMs: number | null;
  // The marks the last analysis used (from its report), and whether those above differ: saved by
  // hand and not analyzed yet, the merge checks them (#175)
  analyzedMarks: { creditsStartMs: number | null; commonStartMs: number | null; commonEndMs: number | null } | null;
  marksPending: boolean;
  status: MergePairStatus;
  jobId: string | null;
  phase: string | null;
  progress: number | null;
  reasonCode: string | null;
  reasonMessage: string | null;
  dyadrrVersion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  summary: MergeSummary | null;
  // The merge
  outputPath: string | null;
  mergeChoices: (Record<string, unknown> & { donorTracks?: number[]; referenceTracks?: number[] }) | null;
  mergeReasonCode: string | null; // the last merge stopped or failed (the pair is eligible again)
  mergeReasonMessage: string | null;
  inputsAfter: MergeInputsAfter | null;
  fileADeletedAt: string | null;
  fileBDeletedAt: string | null;
  // The two files: whether each is deleted, and where it is (only one in the watch folder can be deleted)
  inputFiles: MergeInputFile[];
  outputUploadId: string | null;
  mergedAt: string | null;
  mergeSummary: MergeResult | null;
}

// A file that can be paired: on the disk, not uploading, not in a pair being analyzed
export interface MergeCandidate {
  id: string;
  filename: string;
  filepath: string;
  // Released locally: read where it seeds, in the release folder, never deleted
  seeding?: boolean;
  size: string;
  status: UploadStatus;
  hasItalianAudio: boolean;
  holdKind: HoldKind | null;
  holdMessage: string | null;
  mediaInfo: string | null;
}

/** What pairing two files renames (issue #112): each file's name now and the one it gets (null: it stays) */
export interface MergeInputNames {
  // Already a pair: analyzed again, not renamed
  again: boolean;
  film: string | null;
  files: { uploadId: string; current: string; proposed: string | null }[];
}

interface Transfer {
  bytes: number;
  time: number;
  speed: number; // bytes/s, smoothed
}

export interface Filters {
  status: UploadStatus | 'ALL';
  serverId: string | 'ALL';
  search: string;
}

interface AppState {
  uploads: Upload[];
  uploadsLoaded: boolean;
  servers: Server[];
  serversLoaded: boolean;
  clients: TorrentClient[];
  clientsLoaded: boolean;
  spaceLoaded: boolean;
  stats: Stats | null;
  disks: LocalDiskReport | null;
  disksLoaded: boolean;
  connected: boolean;
  transfers: Record<string, Transfer>;
  // Live output of the tracker commands (WebSocket), by upload
  releaseLogs: Record<string, string>;
  filters: Filters;
  rips: Rip[];
  ripsLoaded: boolean;
  ripStatus: RipperStatus | null;
  mergePairs: MergePair[];
  mergePairsLoaded: boolean;
  mergePlans: MergePlan[];
  dvPairs: DvPair[];
  // Merging on (MERGE_ENABLED, RIP_LANGUAGE=it): the hold actions are offered
  mergeStatus: MergeStatus | null;
  // The publishing module (PUBLISH_ENABLED, issue #205): whether it is on and what its check is doing
  publishStatus: PublishStatus | null;
  /** Administrators only (issue #284). */
  folders: FoldersView | null;
  releaseSettings: ReleaseSettings | null; // the release on this machine (issue #285); null: not an administrator
  /** Grows each time the release plan changes on the server: the Plan page reads it again (issue #206) */
  planTick: number;
  bumpPlan: () => void;
  seriesTick: number;
  bumpSeries: () => void;

  loadUploads: () => Promise<void>;
  loadServers: () => Promise<void>;
  loadSpace: () => Promise<void>;
  loadClients: () => Promise<void>;
  loadStats: () => Promise<void>;
  loadDisks: () => Promise<void>;
  loadAll: () => Promise<void>;
  refreshUpload: (id: string) => Promise<void>;
  removeUpload: (id: string) => void;
  applyProgress: (id: string, progress: number, bytes: number) => void;
  setReleaseLog: (id: string, log: string) => void;
  setTwinFetch: (state: TwinFetch) => void;
  setConnected: (connected: boolean) => void;
  setFilters: (filters: Partial<Filters>) => void;
  loadRips: () => Promise<void>;
  refreshRip: (id: string) => Promise<void>;
  removeRip: (id: string) => void;
  applyRipProgress: (id: string, progress: number, status?: 'UNPACKING' | 'RIPPING' | 'JOINING') => void;
  loadMergePairs: () => Promise<void>;
  refreshMergePair: (id: string) => Promise<void>;
  removeMergePair: (id: string) => void;
  loadMergePlans: () => Promise<void>;
  loadDvPairs: () => Promise<void>;
  loadMergeStatus: () => Promise<void>;
  loadFolders: () => Promise<void>;
  loadReleaseSettings: () => Promise<void>;
  loadPublishStatus: () => Promise<void>;
  setPublishStatus: (status: PublishStatus) => void;
  applyMergeProgress: (id: string, phase: string | null, progress: number | null) => void;
}

const UPLOADS_LIMIT = 500;

export const useAppStore = create<AppState>((set, get) => ({
  uploads: [],
  uploadsLoaded: false,
  servers: [],
  serversLoaded: false,
  clients: [],
  clientsLoaded: false,
  spaceLoaded: false,
  stats: null,
  disks: null,
  disksLoaded: false,
  connected: false,
  transfers: {},
  releaseLogs: {},
  filters: { status: 'ALL', serverId: 'ALL', search: '' },
  rips: [],
  ripsLoaded: false,
  ripStatus: null,
  mergePairs: [],
  mergePairsLoaded: false,
  mergePlans: [],
  dvPairs: [],
  mergeStatus: null,
  publishStatus: null,
  folders: null,
  releaseSettings: null,
  planTick: 0,
  seriesTick: 0,

  loadUploads: async () => {
    const { data } = await uploadsApi.listUploads({ limit: UPLOADS_LIMIT });
    const read = (data.uploads ?? []) as Upload[];
    set((state) => ({ uploads: mergeUploadList(state.uploads, read, data.total ?? read.length), uploadsLoaded: true }));
  },

  // Server config first (fast), then the space info (calls the Ultra.cc API)
  loadServers: async () => {
    const { data } = await serversApi.listServers();
    const previous = new Map(get().servers.map((s) => [s.id, s]));
    set({
      servers: (data as Server[]).map((s) => {
        const old = previous.get(s.id);
        return old
          ? {
              ...s,
              reachable: old.reachable,
              apiReachable: old.apiReachable,
              spaceSource: old.spaceSource,
              freeSpaceBytes: old.freeSpaceBytes,
              usedSpaceBytes: old.usedSpaceBytes,
              totalSpaceBytes: old.totalSpaceBytes,
            }
          : s;
      }),
      serversLoaded: true,
    });
    await get().loadSpace();
  },

  loadSpace: async () => {
    const { data } = await spaceApi.getAllSpace();
    const space = new Map((data as Partial<Server>[]).map((s) => [s.id, s]));
    set((state) => ({
      servers: state.servers.map((s) => {
        const info = space.get(s.id);
        return info
          ? {
              ...s,
              reachable: info.reachable,
              apiReachable: info.apiReachable,
              spaceSource: info.spaceSource,
              freeSpaceBytes: info.freeSpaceBytes,
              usedSpaceBytes: info.usedSpaceBytes,
              totalSpaceBytes: info.totalSpaceBytes,
              lastSpaceCheckAt: info.lastSpaceCheckAt ?? s.lastSpaceCheckAt,
            }
          : s;
      }),
      spaceLoaded: true,
    }));
  },

  loadClients: async () => {
    const { data } = await clientsApi.listClients();
    set({ clients: data, clientsLoaded: true });
  },

  loadStats: async () => {
    const { data } = await uploadsApi.getStats();
    set({ stats: data });
  },

  loadDisks: async () => {
    try {
      const { data } = await systemApi.getDisks();
      set({ disks: data });
    } finally {
      set({ disksLoaded: true });
    }
  },

  loadAll: async () => {
    await Promise.allSettled([
      get().loadUploads(),
      get().loadServers(),
      get().loadStats(),
      get().loadRips(),
      get().loadMergePairs(),
      get().loadMergePlans(),
      get().loadDvPairs(),
      get().loadMergeStatus(),
      get().loadFolders(),
      get().loadReleaseSettings(),
      get().loadPublishStatus(),
      get().loadDisks(),
      get().loadClients(),
    ]);
  },

  refreshUpload: async (id) => {
    try {
      const { data } = await uploadsApi.getUpload(id);
      set((state) => {
        const transfers = { ...state.transfers };
        if (data.status !== 'UPLOADING') delete transfers[id];
        return {
          uploads: putUpload(state.uploads, data),
          transfers,
        };
      });
    } catch {
      // Deleted in the meantime
    }
  },

  removeUpload: (id) =>
    set((state) => ({ uploads: state.uploads.filter((u) => u.id !== id) })),

  applyProgress: (id, progress, bytes) =>
    set((state) => {
      const now = Date.now();
      const prev = state.transfers[id];
      let speed = prev?.speed ?? 0;
      if (prev && now > prev.time && bytes >= prev.bytes) {
        const instant = ((bytes - prev.bytes) * 1000) / (now - prev.time);
        // Exponential moving average to keep the number readable
        speed = prev.speed ? prev.speed * 0.7 + instant * 0.3 : instant;
      }
      return {
        transfers: { ...state.transfers, [id]: { bytes, time: now, speed } },
        uploads: state.uploads.map((u) =>
          u.id === id ? { ...u, status: progress >= 100 ? u.status : 'UPLOADING', progress, progressBytes: String(bytes) } : u
        ),
      };
    }),

  setReleaseLog: (id, log) => set((state) => ({ releaseLogs: { ...state.releaseLogs, [id]: log } })),
  setTwinFetch: (fetch) =>
    set((state) => ({ uploads: state.uploads.map((u) => (u.id === fetch.uploadId ? { ...u, twinFetch: fetch } : u)) })),

  setConnected: (connected) => set({ connected }),

  setFilters: (filters) => set((state) => ({ filters: { ...state.filters, ...filters } })),

  // A backend without ripping (or with it broken) leaves the list as it is
  loadRips: async () => {
    try {
      const { data } = await ripsApi.listRips();
      set({ rips: data.rips ?? [], ripStatus: data.status ?? null, ripsLoaded: true });
    } catch {
      set({ ripsLoaded: true });
    }
  },

  refreshRip: async (id) => {
    try {
      const { data } = await ripsApi.getRip(id);
      set((state) => {
        const exists = state.rips.some((r) => r.id === id);
        return { rips: exists ? state.rips.map((r) => (r.id === id ? data : r)) : [data, ...state.rips] };
      });
    } catch (err) {
      if ((err as { response?: { status?: number } })?.response?.status === 404) get().removeRip(id);
    }
  },

  removeRip: (id) => set((state) => ({ rips: state.rips.filter((r) => r.id !== id) })),

  loadMergePairs: async () => {
    try {
      const { data } = await mergeApi.listPairs();
      set({ mergePairs: data, mergePairsLoaded: true });
    } catch {
      set({ mergePairsLoaded: true });
    }
  },

  refreshMergePair: async (id) => {
    try {
      const { data } = await mergeApi.getPair(id);
      set((state) => {
        const exists = state.mergePairs.some((p) => p.id === id);
        return { mergePairs: exists ? state.mergePairs.map((p) => (p.id === id ? data : p)) : [data, ...state.mergePairs] };
      });
    } catch {
      // Removed meanwhile: the next list load drops it
    }
  },

  removeMergePair: (id) => set((state) => ({ mergePairs: state.mergePairs.filter((p) => p.id !== id) })),

  loadMergePlans: async () => {
    try {
      const { data } = await mergeApi.listPlans();
      set({ mergePlans: data });
    } catch {
      // Kept as they were: the next event or refresh loads them
    }
  },

  loadDvPairs: async () => {
    try {
      const { data } = await mergeApi.listDvPairs();
      set({ dvPairs: data });
    } catch {
      // Kept as they were: the next event or refresh loads them
    }
  },

  loadMergeStatus: async () => {
    try {
      const { data } = await mergeApi.getStatus();
      set({ mergeStatus: data.status });
    } catch {
      // Unknown: the hold actions stay hidden
    }
  },

  loadFolders: async () => {
    try {
      const { data } = await systemApi.getFolders();
      set({ folders: data });
    } catch {
      // Not an administrator, or unknown: no notice
    }
  },

  loadReleaseSettings: async () => {
    try {
      const { data } = await systemApi.getRelease();
      set({ releaseSettings: data });
    } catch {
      // Not an administrator, or unknown: no red dot
    }
  },

  loadPublishStatus: async () => {
    try {
      const { data } = await publishApi.status();
      set({ publishStatus: data });
    } catch {
      // Unknown: the section stays hidden
    }
  },

  setPublishStatus: (status) => set({ publishStatus: status }),
  bumpPlan: () => set((s) => ({ planTick: s.planTick + 1 })),
  bumpSeries: () => set((s) => ({ seriesTick: s.seriesTick + 1 })),

  // A late progress event must not bring back an analysis that has ended
  applyMergeProgress: (id, phase, progress) =>
    set((state) => ({
      mergePairs: state.mergePairs.map((p) =>
        p.id === id && (p.status === 'ANALYZING' || p.status === 'MERGING') ? { ...p, phase, progress } : p
      ),
    })),

  // A late progress event must not bring back a rip that has already ended
  applyRipProgress: (id, progress, status = 'RIPPING') =>
    set((state) => ({
      rips: state.rips.map((r) =>
        r.id === id && (r.status === status || r.status === 'QUEUED' || (status === 'RIPPING' && r.status === 'SCANNING'))
          ? { ...r, status, progress }
          : r
      ),
    })),
}));

/** Total speed of the running transfers */
export const selectTotalSpeed = (state: AppState) =>
  state.uploads
    .filter((u) => u.status === 'UPLOADING')
    .reduce((sum, u) => sum + (state.transfers[u.id]?.speed ?? 0), 0);
