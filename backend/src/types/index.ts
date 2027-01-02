// Media information types
// Fields beyond language/codec/index are optional: uploads probed by earlier
// versions only have those (the detail page probes them again on demand)
interface StreamFlags {
  title?: string | null;
  default?: boolean;
  forced?: boolean;
  bitrate?: number | null; // bits per second
}

export interface VideoTrack extends StreamFlags {
  index: number;
  codec: string;
  profile: string | null;
  width: number;
  height: number;
  aspectRatio: string | null; // display aspect ratio, "16:9"
  frameRate: number | null;
  bitDepth: number | null;
  pixelFormat: string | null;
  colorSpace: string | null; // bt709, bt2020nc
  hdr: string | null; // HDR10, HDR10+, HLG, Dolby Vision (+ its profile)
  language: string;
}

export interface AudioTrack extends StreamFlags {
  language: string;
  codec: string;
  index: number;
  profile?: string | null; // DTS-HD MA, LC
  channels?: number | null;
  channelLayout?: string | null; // 5.1(side)
  sampleRate?: number | null;
  bitDepth?: number | null;
  atmos?: boolean;
}

export interface SubtitleTrack extends StreamFlags {
  language: string;
  codec: string;
  index: number;
  hearingImpaired?: boolean;
  elements?: number | null; // number of captions (mkvmerge statistics tags)
}

export interface ContainerInfo {
  format: string; // "Matroska / WebM"
  title: string | null;
  duration: number | null; // seconds
  bitrate: number | null; // overall, bits per second
  chapters: number;
  encoder?: string | null; // the program that wrote the file ("libmakemkv v1.17.8 …"); not kept before 0.81.0
}

export interface MediaInfo {
  container?: ContainerInfo;
  videoTracks?: VideoTrack[];
  audioTracks: AudioTrack[];
  subtitles: SubtitleTrack[];
  hasItalianAudio: boolean;
  hasItalianSubtitles: boolean;
}

// Upload types
export interface UploadProgress {
  uploadId: string;
  progress: number;
  progressBytes: bigint;
  totalBytes: bigint;
  timestamp: number;
}

// Server types
/** Where a server's space was read: its storage API, or over SSH when the API is unreachable (quota or disk) */
export type SpaceSource = 'api' | 'quota' | 'disk';

export interface ServerSpaceInfo {
  serverId: string;
  freeSpaceBytes: bigint;
  usedSpaceBytes: bigint;
  totalSpaceBytes: bigint;
  source: SpaceSource;
}

export interface SelectedServer {
  serverId: string;
  freeSpaceBytes: bigint;
}

// Local disk types (the machine Wayfinderr runs on)
export interface LocalFolder {
  key: 'watch' | 'downloads' | 'series' | 'data' | 'logs';
  label: string;
  path: string;
}

// disk: block device; network: NFS/SMB/sshfs; shared: host folder seen from a VM or Docker Desktop
export type LocalDiskKind = 'disk' | 'network' | 'shared' | 'memory' | 'other';

export interface LocalDisk {
  id: string;
  mountPoint: string;
  device: string | null;
  fsType: string | null;
  kind: LocalDiskKind;
  totalBytes: bigint;
  freeBytes: bigint;
  usedBytes: bigint;
  folders: LocalFolder[];
}

export interface LocalDiskReport {
  sameDisk: boolean;
  disks: LocalDisk[];
  missing: (LocalFolder & { error: string })[];
}

// Config types
export interface Config {
  NODE_ENV: 'development' | 'production';
  PORT: number;
  LISTEN_HOST?: string; // the address the API answers on (issue #199); unset: every one, as in the container
  DATABASE_URL: string;
  /** The one folder that holds all the others (issue #284, services/folders.ts); '' when they are mounted apart. */
  DATA_DIR: string;
  WATCH_DIR: string;
  WATCH_USE_POLLING: boolean;
  LOG_LEVEL: string;
  MAX_CONCURRENT_UPLOADS: number;
  SSH_PRIVATE_KEY_PATH?: string;
  DELETE_AFTER_UPLOAD: boolean;
  RIP: RipConfig;
  MERGE: MergeConfig;
  LOGS: LogsConfig;
  PUBLISH: PublishConfig;
  SERIES: SeriesConfig;
  ITTUP: { CONFIG_DIR: string }; // the volume of ITTUP, at the same path in its container (issue #285)
}

/** The publishing module (issue #205): the missing films, moved here from bookrr */
export interface PublishConfig {
  ENABLED: boolean;
}

/** The folder the WEB-DL files arrive in, episodes (issue #236) and films (issue #284): needs the publishing module */
export interface SeriesConfig {
  WATCH_DIR: string; // where they arrive, '' when off
}


// The log history on disk (services/logs): one file a day per source, kept for a while
export interface LogsConfig {
  DIR: string; // in the data volume, next to the database
  RETENTION_DAYS: number; // 0: forever (only the size limit)
  MAX_SIZE_MB: number; // the whole folder; 0: no limit
}

// Merging the Italian audio of one rip into the better video of another, in the
// Dyadrr container (services/merge)
export interface MergeConfig {
  ENABLED: boolean;
  VIDEO_CHECK: 'off' | 'diagnose' | 'merge'; // MERGE_VIDEO_CHECK: Dyadrr's video check until the GUI changes it
  JOBS_DIR: string; // shared with the Dyadrr runner: in the watch folder, or in DATA_DIR/.wayfinderr
  OUTPUT_DIR: string; // where the merged films are written (DATA_DIR, issue #284); '' next to the rips, in the watch folder
  SEEDING_DIR: string; // the release folder of a local release, read only ('' when not mounted)
  FOLDERS: { name: string; dir: string }[]; // mounted in the Dyadrr container as /data/<name>, '' as /data itself
}

// Automatic ripping of film discs found in the downloads folder (services/ripper)
export interface RipConfig {
  ENABLED: boolean;
  SOURCE_DIR: string; // downloads folder, as this container sees it
  WORK_DIR: string; // shared with the MakeMKV runner: jobs and rips in progress
  QUIET_MINUTES: number; // a download is complete when nothing changed for this long
  MIN_LENGTH: number; // seconds: shorter titles are never the film
  RIP_EXISTING: boolean; // also rip the downloads already there when ripping is first enabled
  LANGUAGE: string; // ISO 639-1: tracks always kept, besides the film's original language
  TMDB_API_KEY?: string;
  TMDB_LANGUAGE: string; // language of the title used for the file name
  TMDB_API_URL: string;
  MAKEMKVCON_PATH?: string; // MakeMKV on this machine (Windows service); unset: in its container
  UNRAR_PATH: string; // unrar command, for the RAR archives in the downloads
  // Rip without MakeMKV (see services/ripper/remux.ts)
  MKVMERGE_PATH: string; // Blu-ray
  SEVENZIP_PATH: string; // 7-Zip (7zz), to read ISO images
  FFMPEG_PATH: string; // DVD (needs the dvdvideo input)
  FFPROBE_PATH: string;
}
