/**
 * Release of an uploaded file on its server, in two steps:
 *  1. rename: once the user confirms the name (see name.ts), the file is moved
 *     over SFTP into <releaseDir>/<name>/<name>.mkv, as moverr.py does;
 *  2. tracker: the server's trackerCommand (Unit3Dup) runs on that file over SSH,
 *     inside tmux so it survives a dropped connection or a restart of Wayfinderr.
 *     Its output goes through `tee` into ~/.wayfinderr/<id>.log, read every second
 *     over SFTP; its questions (see output.ts) are answered from the upload page
 *     with `tmux send-keys`. One command at a time per server; a re-upload whose .torrent
 *     is already in the archive (made by an earlier run, see madeTorrent) has a second
 *     queue of its own: the file is not hashed again, so it does not wait for the others.
 * Once the tracker accepts it, the .torrent it gives back is read from the Unit3Dup
 * archive (<archive>/<TRACKER>/<file name>.torrent) and kept with its info hash; first,
 * remotePath is checked, as the command may have moved the file (checkRemotePath).
 * Releases made before, or by hand, are linked to their file and .torrent by link().
 *
 * Local release: a file not uploaded yet can be released on the machine of a download
 * client instead (localRelease), in the same two steps. With ITTUP (localVia ITTUP, issue
 * #285) that is this machine: the file moves on the disk into the seeding folder, then ITTUP
 * uploads it in its own container (ittup.ts), with no SSH and no tmux. Over SSH (localVia SSH)
 * it is moved from the watch folder (hostWatchDir, as that machine sees it) into the client's
 * releaseDir, then its trackerCommand uploads it and seeds it from that client. Either way the
 * torrent is then looked for in the client: uploaded with nobody seeding it, it is said.
 */
import { EventEmitter } from 'events';
import { existsSync } from 'fs';
import path from 'path';
import { StringDecoder } from 'string_decoder';
import { setTimeout as sleep } from 'timers/promises';
import { Client as SSHClient, SFTPWrapper, Stats } from 'ssh2';
import { Server, TorrentClient, Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { db } from '../database.js';
import { getQbitClient } from '../qbittorrent.js';
import { FRAME_ARGS, framesOf, fromProbe, mayBeHdr10plus, mediaInfoParser, ProbeData } from '../mediaInfo.js';
import { jobQueue } from '../jobQueue.js';
import { readOnlyFolderOf } from '../localFiles.js';
import { isWithin } from '../paths.js';
import { missingFileOf, PackFile, packOf, packText } from '../pack.js';
import { remoteDirOf, sftpCall, SshLogin, uploadManager } from '../uploadManager.js';
import { parseReleaseName } from '../ripper/releaseName.js';
import { ReleaseVersion } from './version.js';
import { releaseVersionOf } from './versionSources.js';
import { MediaInfo } from '../../types/index.js';
import { analyze, buildReleaseName, isAutoHybrid, ReleaseAnalysis, ReleaseFlags, validateFlags, VERSIONS } from './name.js';
import { cleanName, packFileName, WebName, webNameProblem } from './webName.js';
import { answerJob, cancelJob, clearJob, hasJob, describeIttupProblem, jobAlive, jobLog, prepareIttup, submitJob } from './ittup.js';
import { seedingOf, SeedingState } from './seedingCheck.js';
import { connectHere } from './thisMachine.js';
import { appendOutput, detectPrompt, exitCode, EXIT_MARKER, hashedFor, parseOutcome, Prompt, tmdbIdOf, withoutMarker } from './output.js';
import { parseTorrent, TorrentFile, trackerHost } from './torrentFile.js';

const POLL_MS = 1000;
const SAVE_EVERY_MS = 5000;
const SESSION_CHECK_EVERY = 10; // polls
const STOP_GRACE_MS = 10_000;
const RECONNECT_DELAY_MS = 10_000;
const MAX_RECONNECTS = 30; // ~5 minutes without the server
const READ_CHUNK = 256 * 1024;
const MAX_TORRENT_BYTES = 20 * 1024 * 1024;
const MAX_LINK_CANDIDATES = 50;

// The configuration and default .torrent archive of ITTUP and of Unit3Dup (which ITTUP
// is a fork of), in the SSH home (Linux)
const TRACKER_TOOLS = [
  { config: 'ittup_config/ittup.json', archive: 'ittup_config/torrent_archive_path' },
  { config: 'Unit3Dup_config/Unit3Dbot.json', archive: 'Unit3Dup_config/torrent_archive_path' },
];
// Printed by both when they start: [*.torrent Archive] '/home/u/ittup_config/torrent_archive_path'
const ARCHIVE_LINE = /\[\*\.torrent Archive\]\s*'([^'\n]+)'/;
// The tracker that accepted the upload: [RESPONSE]-> 'ITT'.....TORRENT UPLOADED
const ACCEPTED_BY = /\[RESPONSE\]->\s*'([^'\n]+)'\.{2,}/;

// The queue of ITTUP on this machine, one for every client: it reads its configuration when it starts
const HERE = 'ittup';

const ACTIVE = ['QUEUED', 'RUNNING', 'NEEDS_INPUT'];
// Wrapper scripts and their logs, relative to the SSH home (where SFTP and exec start)
const WORK_DIR = '.wayfinderr';
// The tracker command can run again from these
const RERUNNABLE = ['RENAMED', 'DONE', 'SKIPPED', 'UNKNOWN', 'FAILED', 'CANCELLED'];

/** An error meant for the user, with the HTTP status the route answers with */
export class ReleaseError extends Error {
  constructor(message: string, public status = 409, public code?: string) {
    super(message);
  }
}

/**
 * Where a file is released over SSH: its server, or the machine of a download client
 * (local: sshPath is then the watch folder as that machine sees it)
 */
export type ReleaseTarget = Pick<
  Server,
  'id' | 'name' | 'sshHost' | 'sshPort' | 'sshUsername' | 'sshPassword' | 'sshPath' | 'releaseDir' | 'releaseTag' | 'trackerCommand' | 'packCommand'
> & {
  local: boolean;
  here?: boolean; // local, on this machine: no SSH, ITTUP in its container (issue #285)
  seriesPath?: string | null; // local: the folder of the series as that machine sees it (issue #236)
};

const serverTarget = (server: Server): ReleaseTarget => ({ ...server, local: false });

/** This machine as a release target: the folders are the ones of Wayfinderr, the program is ITTUP (issue #285) */
const hereTarget = (client: TorrentClient): ReleaseTarget => {
  if (!config.DATA_DIR) throw new ReleaseError('Releasing with ITTUP needs one folder for everything (DATA_DIR in the compose)');
  return {
    id: client.id,
    name: client.name,
    sshHost: '',
    sshPort: 0,
    sshUsername: '',
    sshPassword: null,
    sshPath: config.WATCH_DIR,
    releaseDir: config.MERGE.SEEDING_DIR,
    releaseTag: client.releaseTag,
    // What the runner runs, only to be read: there is no shell in between
    trackerCommand: 'ittup -u {path}',
    packCommand: 'ittup -f {path}',
    local: true,
    here: true,
  };
};

/** A client's machine as a release target; over SSH, its login and folders must be set */
export const localTarget = (client: TorrentClient): ReleaseTarget => {
  if (client.localVia === 'ITTUP') return hereTarget(client);
  const missing = [
    !client.sshHost && 'SSH host',
    !client.sshUsername && 'SSH username',
    !client.hostWatchDir && 'watch folder',
    !client.releaseDir && 'release folder',
  ].filter(Boolean);
  if (missing.length) throw new ReleaseError(`Local release on ${client.name} is missing: ${missing.join(', ')}`);
  return {
    id: client.id,
    name: client.name,
    sshHost: client.sshHost!,
    sshPort: client.sshPort,
    sshUsername: client.sshUsername!,
    sshPassword: client.sshPassword,
    sshPath: client.hostWatchDir!,
    seriesPath: client.hostSeriesDir,
    releaseDir: client.releaseDir!,
    releaseTag: client.releaseTag,
    trackerCommand: client.trackerCommand,
    packCommand: client.packCommand,
    local: true,
  };
};

/** The path of a local file on a client's machine, which sees the watch folder as hostWatchDir (null: not in it) */
export const hostPathOf = (filepath: string, watchDir: string, hostWatchDir: string): string | null => {
  const relative = path.relative(path.resolve(watchDir), path.resolve(filepath));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return path.posix.join(hostWatchDir.replace(/\\/g, '/'), ...relative.split(path.sep));
};

/**
 * Another folder of DATA_DIR on that machine (issue #284): next to the watch folder, which it sees
 * as hostWatchDir. Null when the two do not end the same: its folders are not laid out like here.
 */
export const hostDirOf = (dir: string, hostWatchDir: string, root = config.DATA_DIR, watchDir = config.WATCH_DIR): string | null => {
  if (!root) return null;
  const nameOf = (folder: string) => path.relative(root, folder).split(path.sep).join('/');
  const host = hostWatchDir.replace(/\\/g, '/').replace(/\/+$/, '');
  return host.endsWith(`/${nameOf(watchDir)}`) ? path.posix.join(host.slice(0, -nameOf(watchDir).length), nameOf(dir)) : null;
};

export interface Proposal {
  analysis: ReleaseAnalysis;
  defaults: ReleaseFlags;
  versions: string[];
  // Chosen beforehand (on the upload, its rip, in the release plan), or to choose when those disagree
  version: ReleaseVersion;
  // What the names (file, download, source torrent) say: only offered, never prefilled
  suggestedVersion: string | null;
  rip: { tmdbId: number | null; title: string | null; year: number | null } | null;
  remotePath: string;
  releaseDir: string;
  releaseTag: string | null;
  hasTrackerCommand: boolean;
  target: { name: string; local: boolean };
  // An episode, a pack or a WEB-DL film (issues #236, #244 and #237): the whole name from its template, and what the file does not give
  episode: WebName | null;
}

export interface Preview {
  filename: string;
  folder: string;
  path: string; // as configured (releaseDir may be relative to the SSH home)
  autoHybrid: boolean;
  error: string | null;
  files?: string[]; // of a pack: the names in its folder
}

interface Run {
  uploadId: string;
  serverId: string; // where it runs: the server, or the client of a local release
  here: boolean; // in ITTUP's container instead of a tmux session over SSH
  session: string;
  logPath: string;
  scriptPath: string;
  ssh: SSHClient | null;
  sftp: SFTPWrapper | null;
  offset: number;
  log: string;
  decoder: StringDecoder;
  lastOutputAt: number;
  savedAt: number;
  status: 'RUNNING' | 'NEEDS_INPUT';
  prompt: Prompt | null;
  tmdbId: number | null; // the rip's or the WEB-DL film's: answers the TMDB question once on its own
  tmdbAnswered: boolean;
  skipped: boolean;
  quit: boolean;
  stopping: boolean;
  done: Promise<void>;
}

const runPaths = (uploadId: string) => ({
  session: `wf-${uploadId}`,
  logPath: `${WORK_DIR}/${uploadId}.log`,
  scriptPath: `${WORK_DIR}/${uploadId}.sh`,
});

/** A shell word: 'it'\''s' */
export const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

/**
 * The command with {path}, {folder} and {name} replaced (the path is appended when none is there).
 * A pack is its folder: {path} and {folder} are the same (issue #244).
 */
export const trackerCommandFor = (template: string, remotePath: string, pack = false) => {
  const values: Record<string, string> = {
    path: remotePath,
    folder: pack ? remotePath : path.posix.dirname(remotePath),
    name: path.posix.basename(remotePath),
  };
  const replaced = template.replace(/\{(path|folder|name)\}/g, (_, key: string) => shellQuote(values[key]));
  return replaced === template ? `${template} ${shellQuote(remotePath)}` : replaced;
};

const exec = (ssh: SSHClient, command: string): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    ssh.exec(command, (err, stream) => {
      if (err) return reject(err);
      let stdout = '';
      let stderr = '';
      stream.on('data', (d: Buffer) => (stdout += d.toString()));
      stream.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      stream.on('close', (code: number | null) => resolve({ code: code ?? -1, stdout, stderr }));
    });
  });

const parseMedia = (upload: Upload): MediaInfo | null => {
  try {
    return upload.mediaInfo ? (JSON.parse(upload.mediaInfo) as MediaInfo) : null;
  } catch {
    return null;
  }
};

// Uploads probed before the video details were stored have no videoTracks
const isDetailed = (media: MediaInfo | null): media is MediaInfo => Array.isArray(media?.videoTracks);

/** The tracker command for an upload, "" when there is none: a pack has its own (Unit3Dup takes a folder with -f) */
const commandOf = (upload: Pick<Upload, 'packFiles'>, server: Pick<ReleaseTarget, 'trackerCommand' | 'packCommand'>) =>
  (packOf(upload) ? server.packCommand : server.trackerCommand)?.trim() ?? '';

/** A file of this machine as the client's machine sees it */
const localPathOf = (filepath: string, server: ReleaseTarget) => {
  if (server.here) {
    const from = readOnlyFolderOf(filepath);
    if (from) throw new ReleaseError(`The file is in the ${from} folder, where nothing is moved: ${filepath}`);
    if (!isWithin(config.DATA_DIR, filepath)) throw new ReleaseError(`The file is not in ${config.DATA_DIR}: ${filepath}`);
    return filepath;
  }
  const series = config.SERIES.WATCH_DIR;
  if (series && hostPathOf(filepath, series, '/')) {
    const seriesPath = server.seriesPath || hostDirOf(series, server.sshPath);
    if (!seriesPath) throw new ReleaseError(`${server.name} has no series folder: set it in its local release (Clients page)`);
    return hostPathOf(filepath, series, seriesPath)!;
  }
  const merged = config.MERGE.OUTPUT_DIR;
  if (merged && hostPathOf(filepath, merged, '/')) {
    const mergePath = hostDirOf(merged, server.sshPath);
    const rips = path.relative(config.DATA_DIR, config.WATCH_DIR).split(path.sep).join('/');
    if (!mergePath) throw new ReleaseError(`${server.name}: where its machine sees the merged films is not known, its watch folder should end with /${rips} (Clients page)`);
    return hostPathOf(filepath, merged, mergePath)!;
  }
  const hostPath = hostPathOf(filepath, config.WATCH_DIR, server.sshPath);
  if (!hostPath) throw new ReleaseError(`Only files in the watch folder can be released locally: ${filepath}`);
  return hostPath;
};

/** Where the file is on the target: before a local release, the local file as the client's machine sees it */
const remotePathOf = (upload: Upload, server: ReleaseTarget) => {
  if (server.local && !upload.localClientId) {
    const hostPath = localPathOf(upload.filepath, server);
    return packOf(upload) ? path.posix.dirname(hostPath) : hostPath;
  }
  // Released over SSH before its client went over to ITTUP: the path of the other machine, whose
  // release folder is the seeding one
  if (server.here && upload.remotePath && !isWithin(config.DATA_DIR, upload.remotePath)) {
    return path.posix.join(releaseDirOf(server), ...upload.remotePath.split('/').slice(packOf(upload) ? -1 : -2));
  }
  return upload.remotePath ?? path.posix.join(remoteDirOf(server), upload.filename);
};

const releaseDirOf = (server: Pick<Server, 'releaseDir'>) => server.releaseDir.replace(/\\/g, '/').replace(/\/+$/, '') || '.';

const probe = async (ssh: SSHClient, remotePath: string): Promise<MediaInfo> => {
  const result = await exec(ssh, `ffprobe -v error -show_format -show_streams -show_chapters -of json ${shellQuote(remotePath)}`);
  if (result.code !== 0) {
    throw new ReleaseError(`ffprobe failed on the server: ${result.stderr.trim() || `exit code ${result.code}`}`, 502);
  }
  const data = JSON.parse(result.stdout) as ProbeData;
  if (mayBeHdr10plus(data)) {
    const frame = await exec(ssh, `ffprobe ${FRAME_ARGS.map(shellQuote).join(' ')} ${shellQuote(remotePath)}`);
    if (frame.code === 0) data.frames = framesOf(frame.stdout);
  }
  return fromProbe(data);
};

const mediaFields = (media: MediaInfo) => ({
  mediaInfo: JSON.stringify(media),
  hasItalianAudio: media.hasItalianAudio,
  hasItalianSubtitles: media.hasItalianSubtitles,
});

interface FoundTorrent {
  path: string;
  tracker: string | null; // the archive folder it is in
  infoHash: string;
  data: Buffer;
  mtime: number;
}

/** The .torrent fields of an upload: the one found, or none (cleared) */
const torrentFields = (found: FoundTorrent | null) => ({
  releaseTracker: found?.tracker ?? null,
  releaseTorrentName: found ? path.posix.basename(found.path) : null,
  releaseTorrentPath: found?.path ?? null,
  releaseTorrentHash: found?.infoHash ?? null,
  releaseTorrentData: found?.data ?? null,
});

const isDir = (attrs: { mode: number }) => (attrs.mode & 0o170000) === 0o040000;

const statOf = (sftp: SFTPWrapper, p: string) => sftpCall<Stats>((cb) => sftp.stat(p, cb)).catch(() => null);

/**
 * The file of this upload on the server: where it was last seen, else the one
 * file of the same size (and type) in the release or upload folder.
 */
export const locate = async (
  ssh: SSHClient,
  sftp: SFTPWrapper,
  upload: Pick<Upload, 'remotePath' | 'filename' | 'size'> & { packFiles?: string | null },
  server: Pick<ReleaseTarget, 'releaseDir' | 'sshPath'>,
  absolute: (p: string) => string
): Promise<string | null> => {
  const pack = packOf(upload);
  if (pack) return locatePack(ssh, sftp, upload, pack, server, absolute);
  const size = Number(upload.size);
  for (const known of [upload.remotePath, path.posix.join(remoteDirOf(server), upload.filename)]) {
    if (!known) continue;
    const stats = await statOf(sftp, absolute(known));
    if (stats && !isDir(stats) && stats.size === size) return absolute(known);
  }

  const roots = [...new Set([absolute(releaseDirOf(server)), absolute(remoteDirOf(server))])];
  // A missing folder makes find exit with 1: what it printed still counts
  const listed = await exec(ssh, `find ${roots.map(shellQuote).join(' ')} -maxdepth 3 -type f -size ${size}c 2>/dev/null`);
  const extension = path.posix.extname(upload.filename).toLowerCase();
  const candidates = listed.stdout
    .split('\n')
    .filter((p) => p && !path.posix.basename(p).startsWith('.') && path.posix.extname(p).toLowerCase() === extension)
    .slice(0, MAX_LINK_CANDIDATES);
  if (candidates.length <= 1) return candidates[0] ?? null;

  // Several: the released one is in a folder of its own name
  const released = candidates.filter(
    (p) => path.posix.basename(path.posix.dirname(p)) === path.posix.basename(p, path.posix.extname(p))
  );
  if (released.length === 1) return released[0];
  throw new ReleaseError(
    `${candidates.length} files of ${size} bytes on the server, cannot tell which one it is: ${candidates.slice(0, 3).join(', ')}`
  );
};

/** The folder of a pack on the server (issue #244): where it was last seen, else the one with all its files */
const locatePack = async (
  ssh: SSHClient,
  sftp: SFTPWrapper,
  upload: Pick<Upload, 'remotePath' | 'filename'>,
  pack: PackFile[],
  server: Pick<ReleaseTarget, 'releaseDir' | 'sshPath'>,
  absolute: (p: string) => string
): Promise<string | null> => {
  const complete = async (folder: string) => {
    for (const file of pack) {
      const stats = await statOf(sftp, path.posix.join(folder, file.name));
      if (!stats || isDir(stats) || stats.size !== file.size) return false;
    }
    return true;
  };
  for (const known of [upload.remotePath, path.posix.join(remoteDirOf(server), upload.filename)]) {
    if (known && (await complete(absolute(known)))) return absolute(known);
  }
  const roots = [...new Set([absolute(releaseDirOf(server)), absolute(remoteDirOf(server))])];
  const listed = await exec(ssh, `find ${roots.map(shellQuote).join(' ')} -maxdepth 4 -type f -size ${pack[0].size}c 2>/dev/null`);
  const folders = [...new Set(listed.stdout.split('\n').filter(Boolean).map((p) => path.posix.dirname(p)))].slice(0, MAX_LINK_CANDIDATES);
  for (const folder of folders) if (await complete(folder)) return folder;
  return null;
};

/** Where a released file is now, compared with its remotePath */
export type Whereabouts =
  | { kind: 'in-place'; path: string }
  | { kind: 'moved'; from: string; path: string }
  | { kind: 'missing'; path: string }
  | { kind: 'error'; error: string };

/**
 * Where the released file is after its release changed (the tracker command may move
 * it, e.g. into a seeding folder): its remotePath, else found by its exact size as
 * link() does. Nothing is thrown: an SSH/SFTP error (or several files of its size) is
 * an 'error', and changes nothing.
 */
export const whereabouts = async (
  ssh: SSHClient,
  sftp: SFTPWrapper,
  upload: Pick<Upload, 'remotePath' | 'filename' | 'size'> & { remotePath: string; packFiles?: string | null },
  server: Pick<ReleaseTarget, 'releaseDir' | 'sshPath'>,
  home: string
): Promise<Whereabouts> => {
  const absolute = (p: string) => (path.posix.isAbsolute(p) ? p : path.posix.join(home, p));
  const known = absolute(upload.remotePath);
  try {
    const found = await locate(ssh, sftp, upload, server, absolute);
    if (!found) return { kind: 'missing', path: known };
    return found === known ? { kind: 'in-place', path: found } : { kind: 'moved', from: known, path: found };
  } catch (error) {
    return { kind: 'error', error: (error as Error).message };
  }
};

/**
 * The folders ITTUP or Unit3Dup may archive their .torrent files in: the one the
 * output names, the ones in their configuration, and their default ones. Absolute paths.
 */
export const archiveDirs = async (sftp: SFTPWrapper, home: string, log: string): Promise<string[]> => {
  const dirs = [ARCHIVE_LINE.exec(log)?.[1]];
  for (const tool of TRACKER_TOOLS) {
    try {
      const settings = JSON.parse((await sftpCall<Buffer>((cb) => sftp.readFile(tool.config, cb))).toString('utf8'));
      dirs.push(settings?.user_preferences?.TORRENT_ARCHIVE_PATH);
    } catch {
      // Not configured in this home: its default folder only
    }
  }
  dirs.push(...TRACKER_TOOLS.map((tool) => path.posix.join(home, tool.archive)));
  return [
    ...new Set(
      dirs
        .filter((d): d is string => typeof d === 'string' && path.posix.isAbsolute(d) && !d.includes('no_path'))
        .map((d) => d.replace(/\/+$/, ''))
    ),
  ];
};

/**
 * The .torrent of this file in the archive folders, in one of their tracker
 * folders (<archive>/<TRACKER>/<name>.torrent) or right in them. Unit3Dup names it
 * after the file without its extension (or after its folder, when given one):
 * only one made for this very file counts, holding it with the same name and size,
 * alone or in its folder; one of a pack holds all its files. The tracker that accepted the upload wins, else the newest.
 */
export const findTorrent = async (
  sftp: SFTPWrapper,
  dirs: string[],
  file: { path: string; size: number; pack?: Pick<PackFile, 'name' | 'size'>[] | null },
  preferTracker?: string | null
): Promise<FoundTorrent | null> => {
  const found: FoundTorrent[] = [];
  const name = path.posix.basename(file.path);
  const wanted = file.pack ?? [{ name, size: file.size }];
  const torrentNames = [
    ...new Set([name, path.posix.basename(name, path.posix.extname(name)), path.posix.basename(path.posix.dirname(file.path))]),
  ]
    .filter((n) => n && n !== '.' && n !== '/')
    .map((n) => `${n}.torrent`);
  for (const dir of dirs) {
    const entries = await sftpCall<{ filename: string; attrs: Stats }[]>((cb) => sftp.readdir(dir, cb)).catch(() => []);
    const places = [
      { folder: dir, tracker: null },
      ...entries.filter((e) => isDir(e.attrs)).map((e) => ({ folder: path.posix.join(dir, e.filename), tracker: e.filename })),
    ];
    for (const { folder, tracker } of places) {
      for (const torrentName of torrentNames) {
        const candidate = path.posix.join(folder, torrentName);
        const stats = await statOf(sftp, candidate);
        if (!stats || isDir(stats) || stats.size > MAX_TORRENT_BYTES) continue;
        try {
          const data = await sftpCall<Buffer>((cb) => sftp.readFile(candidate, cb));
          const torrent = parseTorrent(data);
          if (!wanted.every((w) => torrent.files.some((f) => f.path === w.name && f.length === w.size))) continue;
          found.push({ path: candidate, tracker, infoHash: torrent.infoHash, data, mtime: stats.mtime });
        } catch (error) {
          logger.warn({ path: candidate, error: (error as Error).message }, 'Unreadable .torrent');
        }
      }
    }
  }
  const preferred = preferTracker
    ? found.filter((f) => f.tracker?.toLowerCase() === preferTracker.toLowerCase())
    : [];
  return (preferred.length ? preferred : found).sort((a, b) => b.mtime - a.mtime)[0] ?? null;
};

class ReleaseManager extends EventEmitter {
  private runs = new Map<string, Run>();
  // The last command of each server (or client machine): the next one waits for it
  private chains = new Map<string, Promise<void>>();
  // The same for the re-uploads with their .torrent already made, beside the other queue
  private reuploads = new Map<string, Promise<void>>();
  private stopped = false;
  /** The name of an episode or of a WEB-DL film from its template, null for the others (modules/publish) */
  private episodeName: (upload: Upload, analysis: ReleaseAnalysis, tag: string) => Promise<WebName | null> = async () => null;

  setEpisodeName(name: typeof this.episodeName) {
    this.episodeName = name;
  }

  /** The TMDB id of a WEB-DL film: like the one of a rip, it answers the tracker command (issue #237) */
  private webFilmId: (uploadId: string) => Promise<number | null> = async () => null;

  setWebFilmId(id: typeof this.webFilmId) {
    this.webFilmId = id;
  }

  private async filmIdOf(upload: Upload): Promise<number | null> {
    return (await db.getRipByOutputFile(upload.filepath))?.tmdbId ?? (await this.webFilmId(upload.id));
  }

  /**
   * The upload and where it is released: its server, the client it was released on,
   * or (local) the client to release a file not uploaded yet on
   */
  private async load(uploadId: string, local = false): Promise<{ upload: Upload; server: ReleaseTarget }> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new ReleaseError('Upload not found', 404);
    if (upload.localClientId) {
      const client = await db.getTorrentClientById(upload.localClientId);
      if (!client) throw new ReleaseError('The client of this release no longer exists');
      return { upload, server: localTarget(client) };
    }
    if (local) {
      if (upload.status === 'COMPLETED') throw new ReleaseError('The file is already on a server: release it from there');
      if (upload.status === 'PENDING') throw new ReleaseError('The file is still being read: try again in a moment');
      if (upload.status === 'HELD') throw new ReleaseError('The file is held for a merge: upload it as it is, or delete it, first');
      const gone = missingFileOf(upload);
      if (gone) throw new ReleaseError(`The file is no longer here: ${gone}`);
      return { upload, server: localTarget(await this.localClientFor(upload)) };
    }
    if (upload.status !== 'COMPLETED') throw new ReleaseError('The file is not on a server yet');
    const server = upload.serverId ? await db.getServerById(upload.serverId) : null;
    if (!server) throw new ReleaseError('The server of this upload no longer exists');
    return { upload, server: serverTarget(server) };
  }

  /** The client to release a file on: the one its source torrent is in, else the first set up for it */
  private async localClientFor(upload: Upload): Promise<TorrentClient> {
    const clients = (await db.getActiveLocalClients()).filter((c) => c.localRelease);
    const client = clients.find((c) => c.id === upload.torrentClientId) ?? clients[0];
    if (!client) throw new ReleaseError('No download client is set up for local release (Clients page)');
    return client;
  }

  /** Where a released file is: the machine of its client (local release), else its server */
  private async targetOfUpload(upload: Upload): Promise<ReleaseTarget | null> {
    if (upload.localClientId) {
      const client = await db.getTorrentClientById(upload.localClientId);
      return client ? localTarget(client) : null;
    }
    const server = upload.serverId ? await db.getServerById(upload.serverId) : null;
    return server ? serverTarget(server) : null;
  }

  /** linked: the status comes from link(), not from a tracker run (no toast for it) */
  private update(uploadId: string, data: Parameters<typeof db.updateUpload>[1], prompt?: Prompt | null, linked = false) {
    return db.updateUpload(uploadId, data).then((upload) => {
      if (data.releaseStatus !== undefined) {
        this.emit('release-updated', { uploadId, releaseStatus: upload.releaseStatus, prompt: prompt ?? null, linked });
      }
      return upload;
    });
  }

  private async connect(server: SshLogin & { here?: boolean }) {
    if (server.here) return connectHere(config.ITTUP.CONFIG_DIR);
    const ssh = await uploadManager.connect(server);
    try {
      const sftp = await sftpCall<SFTPWrapper>((cb) => ssh.sftp(cb));
      const home = await sftpCall<string>((cb) => sftp.realpath('.', cb));
      return { ssh, sftp, home };
    } catch (error) {
      ssh.end();
      throw error;
    }
  }

  /**
   * The stored media info, with the video details: uploads probed by earlier
   * versions are probed again, from the local file or else on the server.
   */
  private async media(upload: Upload, server: ReleaseTarget): Promise<MediaInfo> {
    const stored = parseMedia(upload);
    if (isDetailed(stored)) return stored;

    const media = existsSync(upload.filepath)
      ? await mediaInfoParser.parseFile(upload.filepath)
      : await this.probeOnServer(upload, server);
    await db.updateUpload(upload.id, mediaFields(media));
    return media;
  }

  private async probeOnServer(upload: Upload, server: ReleaseTarget): Promise<MediaInfo> {
    const { ssh } = await this.connect(server);
    try {
      return await probe(ssh, remotePathOf(upload, server));
    } finally {
      ssh.end();
    }
  }

  /** The media info read again from the copy on the server (the local file is gone) */
  async reprobe(uploadId: string): Promise<Upload> {
    const { upload, server } = await this.load(uploadId);
    if (packOf(upload)) throw new ReleaseError('The media info of a pack is read once, before it goes');
    return db.updateUpload(upload.id, mediaFields(await this.probeOnServer(upload, server)));
  }

  /**
   * Links a file already released (renamed on the server and uploaded to the tracker,
   * before Wayfinderr did it or by hand): finds it on the server by its exact size, its
   * .torrent in the Unit3Dup archive, and reads its media info again from there.
   * What cannot be found is left empty, and shows as missing.
   */
  async link(uploadId: string): Promise<Upload> {
    const { upload, server } = await this.load(uploadId);
    if (this.isActive(upload)) throw new ReleaseError('The tracker upload of this file is still running');
    const size = Number(upload.size);
    const pack = packOf(upload);

    const { ssh, sftp, home } = await this.connect(server);
    const absolute = (p: string) => (path.posix.isAbsolute(p) ? p : path.posix.join(home, p));
    let file = '';
    let torrent: FoundTorrent | null = null;
    let media: MediaInfo | null = null;
    const problems: string[] = [];
    try {
      const located = await locate(ssh, sftp, upload, server, absolute);
      if (!located) {
        await db.updateUpload(uploadId, { remoteFound: false });
        throw new ReleaseError(
          pack
            ? `No folder with the ${pack.length} files of the pack on the server, in ${absolute(releaseDirOf(server))} or ${absolute(remoteDirOf(server))}`
            : `No file of ${size} bytes on the server, in ${absolute(releaseDirOf(server))} or ${absolute(remoteDirOf(server))}`,
          404
        );
      }
      file = located;

      const dirs = await archiveDirs(sftp, home, upload.releaseLog ?? '');
      const accepted = upload.releaseLog ? ACCEPTED_BY.exec(upload.releaseLog)?.[1] : null;
      torrent = await findTorrent(sftp, dirs, { path: file, size, pack }, accepted);
      if (!torrent) problems.push(`no .torrent of it in ${dirs.join(', ') || 'the uploader’s .torrent archive'}`);

      // Of a pack it was read before it went
      if (!pack) {
        media = await probe(ssh, file).catch((error: Error) => {
          problems.push(`media info: ${error.message}`);
          return null;
        });
      }
    } finally {
      ssh.end();
    }

    const renamed = file !== absolute(path.posix.join(remoteDirOf(server), upload.filename));
    const known = upload.releaseStatus === 'CONFIRM' ? null : upload.releaseStatus;
    const found = [`file found: ${file}`, torrent && `.torrent from ${torrent.tracker ?? path.posix.dirname(torrent.path)}`];
    logger.info({ uploadId, file, torrent: torrent?.path, problems }, 'Release linked');
    return this.update(
      uploadId,
      {
        ...torrentFields(torrent),
        ...(media ? mediaFields(media) : {}),
        remotePath: file,
        remoteFound: true,
        releaseName: renamed ? path.posix.basename(file) : upload.releaseName,
        // Found with its .torrent, or released by hand (renamed, no tracker run known): on the
        // tracker, the .torrent then shows as missing. Else the tracker outcome known stays
        releaseStatus: torrent || (renamed && (!known || known === 'RENAMED')) ? 'DONE' : known,
        releaseMessage: `Linked: ${[...found, ...problems].filter(Boolean).join('; ')}`,
        releaseCompletedAt: upload.releaseCompletedAt ?? new Date(),
      },
      null,
      true
    );
  }

  /**
   * A .torrent given by hand (downloaded from the tracker), when it is not in the
   * Unit3Dup archive: kept as if found there, once it holds a file of this size.
   * The file is then on the tracker.
   */
  async attachTorrent(uploadId: string, data: Buffer, filename: string): Promise<Upload> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new ReleaseError('Upload not found', 404);
    if (this.isActive(upload)) throw new ReleaseError('The tracker upload of this file is still running');
    if (!data.length || data.length > MAX_TORRENT_BYTES) throw new ReleaseError('Not a .torrent file', 400);

    let torrent: TorrentFile;
    try {
      torrent = parseTorrent(data);
    } catch (error) {
      throw new ReleaseError((error as Error).message, 400);
    }
    const size = Number(upload.size);
    // By size only: the file may have been renamed since the .torrent was made
    const pack = packOf(upload);
    if (pack && !pack.every((p) => torrent.files.some((f) => f.length === p.size))) {
      throw new ReleaseError('This .torrent is not of this pack: some of its files are not there', 400);
    }
    if (!pack && !torrent.files.some((f) => f.length === size)) {
      throw new ReleaseError(`This .torrent is not of this file: none of its files is ${size} bytes`, 400);
    }

    const name = path.posix.basename(filename.replace(/\\/g, '/')).replace(/[\x00-\x1f"]/g, '').trim();
    const torrentName = /\.torrent$/i.test(name) ? name : `${torrent.name}.torrent`;
    logger.info({ uploadId, torrent: torrentName, infoHash: torrent.infoHash }, '.torrent added by hand');
    return this.update(
      uploadId,
      {
        releaseTracker: trackerHost(torrent.announce),
        releaseTorrentName: torrentName,
        releaseTorrentPath: null,
        releaseTorrentHash: torrent.infoHash,
        releaseTorrentData: data,
        releaseStatus: 'DONE',
        releaseMessage: `.torrent added by hand: ${torrentName}`,
        releaseCompletedAt: upload.releaseCompletedAt ?? new Date(),
      },
      null,
      true
    );
  }

  /**
   * Once a release changed (its tracker command ended with DONE): remotePath follows the
   * file when the command moved it; a file found nowhere is marked missing, its path kept.
   * An SSH/SFTP error changes nothing. Never run otherwise (not at start, not on a timer).
   */
  private async checkRemotePath(run: Run): Promise<void> {
    const upload = await db.getUploadById(run.uploadId);
    if (!upload?.remotePath) return;
    const server = await this.targetOfUpload(upload).catch(() => null);
    const { ssh, sftp } = run;
    const where =
      !server || !ssh || !sftp
        ? { kind: 'error' as const, error: server ? 'no connection' : 'the server no longer exists' }
        : await sftpCall<string>((cb) => sftp.realpath('.', cb))
            .then((home) => whereabouts(ssh, sftp, { ...upload, remotePath: upload.remotePath! }, server, home))
            .catch((error: Error) => ({ kind: 'error' as const, error: error.message }));
    const uploadId = run.uploadId;
    switch (where.kind) {
      case 'in-place':
        if (upload.remoteFound !== true) await db.updateUpload(uploadId, { remoteFound: true });
        return;
      case 'moved':
        logger.info({ uploadId, from: where.from, to: where.path }, `Release moved by the tracker command: ${where.from} → ${where.path}`);
        await db.updateUpload(uploadId, { remotePath: where.path, remoteFound: true });
        return;
      case 'missing':
        logger.warn({ uploadId, path: where.path }, `Release not found after the tracker command: no file of ${upload.size} bytes at ${where.path} nor in the release or upload folder`);
        await db.updateUpload(uploadId, { remoteFound: false });
        return;
      case 'error':
        logger.warn({ uploadId, error: where.error }, 'Cannot check where the release is after the tracker command: its path is kept');
    }
  }

  /** After the tracker accepted the upload: its .torrent from the Unit3Dup archive (null when not there) */
  private async collectTorrent(run: Run, log: string): Promise<FoundTorrent | null> {
    const upload = await db.getUploadById(run.uploadId);
    if (!run.sftp || !upload?.remotePath) return null;
    const sftp = run.sftp;
    const home = await sftpCall<string>((cb) => sftp.realpath('.', cb));
    const dirs = await archiveDirs(sftp, home, log);
    const file = { path: upload.remotePath, size: Number(upload.size), pack: packOf(upload) };
    return findTorrent(sftp, dirs, file, ACCEPTED_BY.exec(log)?.[1]);
  }

  /** What the rename dialog shows: the analysis and the name's prefilled parts */
  async proposal(uploadId: string, local = false): Promise<Proposal> {
    const { upload, server } = await this.load(uploadId, local);
    const analysis = analyze(await this.media(upload, server));

    // A ripped disc: its TMDB title (in TMDB_LANGUAGE) and year, and a remux.
    // Otherwise what the file name says.
    // One with the Dolby Vision of a WEB-DL (issue #272): the disc's file it was made from
    const disc = await db.getDvBaseOf(uploadId);
    const rip = await db.getRipByOutputFile((disc ?? upload).filepath);
    const parsed = parseReleaseName(upload.releaseName ?? upload.filename);
    const remux = rip ? rip.contentType !== 'MKV' : Boolean(disc) || /\bremux\b/i.test(upload.filename.replace(/[._]/g, ' '));
    const version = await releaseVersionOf(upload);
    const names = [upload.releaseName ?? upload.filename, rip?.downloadName, upload.torrentName];
    const suggestedVersion = names.map((n) => (n ? parseReleaseName(n).version : null)).find(Boolean) ?? null;

    return {
      analysis,
      defaults: {
        title: rip?.title ?? parsed.title,
        year: String(rip?.year ?? parsed.year ?? ''),
        version: version.version ?? '',
        remux,
      },
      versions: VERSIONS,
      version,
      suggestedVersion,
      rip: rip ? { tmdbId: rip.tmdbId, title: rip.title, year: rip.year } : null,
      remotePath: remotePathOf(upload, server),
      releaseDir: releaseDirOf(server),
      releaseTag: server.releaseTag,
      hasTrackerCommand: Boolean(commandOf(upload, server)),
      target: { name: server.name, local: server.local },
      episode: await this.episodeName(upload, analysis, server.releaseTag ?? ''),
    };
  }

  private async name(upload: Upload, server: ReleaseTarget, flags: ReleaseFlags) {
    const media = parseMedia(upload);
    if (!isDetailed(media)) throw new ReleaseError('Open the rename dialog first: the media details are missing');
    const analysis = analyze(media);
    const extension = path.posix.extname(upload.filename).slice(1) || 'mkv';
    const episode = await this.episodeName(upload, analysis, server.releaseTag ?? '');
    if (episode) {
      const folder = cleanName(flags.name ?? episode.name);
      const pack = packOf(upload);
      if (!pack) return { analysis, filename: `${folder}.${extension}`, folder, episode: true, pack: null, error: webNameProblem(folder, episode.film ? 'film' : 'episode') };
      // Each file as the template says; with the name typed by hand, as that one
      const names = pack.map((f, i) => {
        const name = folder === episode.name && episode.files ? episode.files[i] : packFileName(folder, f.code);
        return { ...f, name: `${name}${path.posix.extname(f.path) || '.mkv'}` };
      });
      const twice = names.find((f, i) => names.findIndex((o) => o.name.toLowerCase() === f.name.toLowerCase()) !== i);
      const error = webNameProblem(folder, 'pack') ?? (twice ? `Two files of the pack would have the same name: ${twice.name}` : null);
      return { analysis, filename: folder, folder, episode: true, pack: names, error };
    }
    const mixed = await db.isDvOutput(upload.id);
    const filename = buildReleaseName(flags, analysis, extension, server.releaseTag, mixed);
    const folder = filename.slice(0, filename.length - extension.length - 1);
    return { analysis, filename, folder, episode: false, pack: null, mixed, error: validateFlags(flags) };
  }

  async preview(uploadId: string, flags: ReleaseFlags, local = false): Promise<Preview> {
    const { upload, server } = await this.load(uploadId, local);
    const { analysis, filename, folder, episode, pack, mixed, error } = await this.name(upload, server, flags);
    return {
      filename,
      folder,
      path: pack ? path.posix.join(releaseDirOf(server), folder) : path.posix.join(releaseDirOf(server), folder, filename),
      ...(pack ? { files: pack.map((f) => f.name) } : {}),
      autoHybrid: !episode && (Boolean(mixed) || isAutoHybrid(flags, analysis)),
      error,
    };
  }

  /**
   * Renames the file on the server, then queues the tracker command (if the server has one).
   * Local: the file not uploaded yet is moved on the client's machine instead (its upload
   * stops), and is released from there from then on.
   */
  async confirm(uploadId: string, flags: ReleaseFlags, overwrite = false, local = false): Promise<Upload> {
    const { upload, server } = await this.load(uploadId, local);
    const moving = server.local && !upload.localClientId;
    if (upload.releaseStatus && ACTIVE.includes(upload.releaseStatus)) {
      throw new ReleaseError('The tracker upload of this file is still running');
    }
    const { filename, folder, episode, pack, error: invalid } = await this.name(upload, server, flags);
    if (invalid) throw new ReleaseError(invalid, 400);
    // Before the file is moved: once it is, it would wait there for something to be set up
    const problem = server.here ? await this.problemHere(server) : null;
    if (problem) throw new ReleaseError(problem);

    const { ssh, sftp, home } = await this.connect(server);
    // The version confirmed is the upload's own from now on (it settles a disagreement)
    const version = episode ? upload.version : flags.version.trim();
    let target = '';
    try {
      const absolute = (p: string) => (path.posix.isAbsolute(p) ? p : path.posix.join(home, p));
      const source = absolute(remotePathOf(upload, server));
      const dir = path.posix.join(absolute(releaseDirOf(server)), folder);
      target = pack ? dir : path.posix.join(dir, filename);

      const exists = (p: string) =>
        sftpCall<unknown>((cb) => sftp.stat(p, cb))
          .then(() => true)
          .catch(() => false);
      if (!(await exists(source))) {
        throw new ReleaseError(
          server.here
            ? `The file is no longer here: ${source}`
            : moving
              ? `${server.name} does not see the file at ${source}: check the watch folder of its local release`
              : `The file is no longer on the server: ${source}`
        );
      }

      if (pack) {
        const before = packOf(upload)!;
        const moves = pack.map((f, i) => ({
          from: moving ? absolute(localPathOf(f.path, server)) : path.posix.join(source, before[i].name),
          to: path.posix.join(dir, f.name),
        }));
        await this.movePack(sftp, moves, { overwrite, moving, server, exists, ready: () => (moving ? this.stopUpload(uploadId) : Promise.resolve()) });
        logger.info({ uploadId, target, files: moves.length, on: server.name }, 'Pack renamed on the server');
        // Its earlier folder goes if it is now empty; the one of the series on this machine stays
        if (!moving && source !== target) await sftpCall((cb) => sftp.rmdir(source, cb)).catch(() => undefined);
      } else if (source !== target) {
        const taken = await exists(target);
        if (taken && !overwrite) throw new ReleaseError(`${filename} is already in ${dir}`, 409, 'exists');
        // Before anything is replaced: it may still be stopping
        if (moving) await this.stopUpload(uploadId);
        if (taken) await sftpCall((cb) => sftp.unlink(target, cb));
        await uploadManager.ensureRemoteDir(sftp, dir);
        await sftpCall((cb) => sftp.rename(source, target, cb)).catch((error: Error) => {
          // A rename only moves within one disk
          if (!moving) throw error;
          if (server.here) throw new ReleaseError(`Cannot move the file into the seeding folder: ${error.message}`, 502);
          throw new ReleaseError(`Cannot move the file on ${server.name} (the watch and release folders must be on the same disk): ${error.message}`, 502);
        });
        logger.info({ uploadId, source, target, on: server.name }, 'Renamed on the server');
        // Renamed again: the folder of the earlier name goes if it is now empty
        if (upload.releaseName && path.posix.basename(path.posix.dirname(source)) === upload.releaseName.replace(/\.[^.]+$/, '')) {
          await sftpCall((cb) => sftp.rmdir(path.posix.dirname(source), cb)).catch(() => undefined);
        }
      }
    } finally {
      ssh.end();
    }

    const hasCommand = Boolean(commandOf(upload, server));
    // Renamed and no more: a pack without its command, on a server that has the one for the files
    const noPackCommand = pack && server.trackerCommand?.trim() ? `: ${server.name} has no tracker command for the packs` : '';
    const updated = await this.update(uploadId, {
      ...torrentFields(null),
      // Released on the client's machine instead of uploaded: done, it is there
      ...(moving
        ? {
            status: 'COMPLETED',
            serverId: null,
            localClientId: server.id,
            progress: 100,
            progressBytes: upload.size,
            error: null,
            completedAt: new Date(),
            holdMessage: null,
          }
        : {}),
      releaseSeeding: null,
      remotePath: target,
      ...(pack ? { packFiles: packText(pack) } : {}),
      remoteFound: true,
      version,
      releaseName: filename,
      releaseStatus: hasCommand ? 'QUEUED' : 'RENAMED',
      releaseMessage: hasCommand ? null : `${server.here ? 'Moved into the seeding folder' : server.local ? `Moved on ${server.name}` : 'Renamed on the server'}${noPackCommand}`,
      releaseLog: null,
      releasePrompt: null,
      releaseOffset: 0,
      releaseStartedAt: null,
      releaseCompletedAt: hasCommand ? null : new Date(),
    });
    if (moving) this.emit('released-locally', { uploadId });
    if (hasCommand) this.enqueue(updated.id, server);
    return updated;
  }

  /**
   * The files of a pack into the folder of its release, all of them or none: when one cannot be
   * moved, those already moved go back.
   */
  private async movePack(
    sftp: SFTPWrapper,
    moves: { from: string; to: string }[],
    { overwrite, moving, server, exists, ready }: { overwrite: boolean; moving: boolean; server: ReleaseTarget; exists: (p: string) => Promise<boolean>; ready: () => Promise<void> }
  ): Promise<void> {
    for (const { from } of moves) {
      if (await exists(from)) continue;
      throw new ReleaseError(
        moving
          ? server.here ? `The file is no longer here: ${from}` : `${server.name} does not see ${from}: check the series folder of its local release`
          : `The file is no longer on the server: ${from}`
      );
    }
    const sources = new Set(moves.map((m) => m.from));
    const due = moves.filter((m) => m.from !== m.to);
    const taken: string[] = [];
    for (const { to } of due) if (!sources.has(to) && (await exists(to))) taken.push(to);
    if (taken.length && !overwrite) {
      throw new ReleaseError(`${path.posix.basename(taken[0])} is already in ${path.posix.dirname(taken[0])}`, 409, 'exists');
    }
    await ready();
    for (const p of taken) await sftpCall((cb) => sftp.unlink(p, cb));
    if (due.length) await uploadManager.ensureRemoteDir(sftp, path.posix.dirname(due[0].to));
    const done: typeof due = [];
    for (const move of due) {
      try {
        await sftpCall((cb) => sftp.rename(move.from, move.to, cb));
        done.push(move);
      } catch (error) {
        for (const { from, to } of done.reverse()) {
          await sftpCall((cb) => sftp.rename(to, from, cb)).catch((err: Error) =>
            logger.error({ from: to, to: from, error: err.message }, 'A file of a pack could not go back to its place')
          );
        }
        if (!moving) throw error;
        if (server.here) throw new ReleaseError(`Cannot move the file into the seeding folder: ${(error as Error).message}`, 502);
        throw new ReleaseError(
          `Cannot move the file on ${server.name} (the series and release folders must be on the same disk): ${(error as Error).message}`,
          502
        );
      }
    }
  }

  /**
   * An episode or a WEB-DL film takes the name of its template without asking (issues #236, #237): the user chose what
   * happens to it, and pauses it to look first. A name that lacks something is left to the user.
   */
  async confirmEpisode(uploadId: string, local = false): Promise<Upload> {
    const { upload, server } = await this.load(uploadId, local);
    const episode = await this.episodeName(upload, analyze(await this.media(upload, server)), server.releaseTag ?? '');
    if (!episode) throw new ReleaseError('This file has no name from a template');
    if (episode.missing.length) throw new ReleaseError(`The release name lacks ${episode.missing.join(', ')}: check it`, 409, 'incomplete');
    if (episode.others?.length) {
      throw new ReleaseError(`The episodes of the pack are not all alike, check its name: ${episode.others.slice(0, 3).join('; ')}`, 409, 'incomplete');
    }
    return this.confirm(uploadId, { title: '', year: '', version: '', remux: false, name: episode.name }, false, local);
  }

  /** A file released locally is not uploaded: its queued or running upload stops first */
  private async stopUpload(uploadId: string) {
    if (!jobQueue.hasJob(uploadId)) return;
    await jobQueue.cancelUpload(uploadId);
    if (jobQueue.hasJob(uploadId)) throw new ReleaseError('The upload is still stopping: try again in a moment');
  }

  /**
   * The .torrent an earlier run of the tracker command made for this file, still in a
   * tracker folder of the ITTUP/Unit3Dup archive: run again, the command uses it instead
   * of hashing the file. When the earlier output says which tracker it hashed it for,
   * only that tracker's folder counts.
   */
  private async madeTorrent(upload: Upload, server: ReleaseTarget): Promise<FoundTorrent | null> {
    if (!upload.remotePath) return null;
    const log = upload.releaseLog ?? '';
    const tracker = hashedFor(log);
    const { sftp, ssh, home } = await this.connect(server);
    try {
      const dirs = await archiveDirs(sftp, home, log);
      const found = await findTorrent(sftp, dirs, { path: upload.remotePath, size: Number(upload.size), pack: packOf(upload) }, tracker);
      if (!found?.tracker) return null; // right in the archive folder: the command does not look there
      return !tracker || found.tracker.toLowerCase() === tracker.toLowerCase() ? found : null;
    } finally {
      ssh.end();
    }
  }

  /** madeTorrent, null when the server cannot be reached: the re-upload then waits in the queue */
  private madeTorrentOrNull(upload: Upload, server: ReleaseTarget) {
    return this.madeTorrent(upload, server).catch((error: Error) => {
      logger.warn({ uploadId: upload.id, error: error.message }, 'Cannot look for the .torrent made before');
      return null;
    });
  }

  /**
   * The tracker command again, on the file already renamed. With its .torrent already
   * made (a tracker error after the hashing, e.g. HTTP 403/404), it runs right away,
   * beside the queue of the server.
   */
  async rerun(uploadId: string): Promise<Upload> {
    const { upload, server } = await this.load(uploadId);
    if (!upload.releaseStatus || !RERUNNABLE.includes(upload.releaseStatus) || !upload.releaseName) {
      throw new ReleaseError('Rename the file first');
    }
    if (!commandOf(upload, server)) {
      if (packOf(upload)) throw new ReleaseError(`${server.name} has no tracker command for the packs`);
      throw new ReleaseError(`${server.name} has no tracker command`);
    }
    const problem = server.here ? await this.problemHere(server) : null;
    if (problem) throw new ReleaseError(problem);
    // ITTUP does one file at a time here: no queue beside the other
    const made = server.here ? null : await this.madeTorrentOrNull(upload, server);
    if (made) logger.info({ uploadId, torrent: made.path }, 'Re-upload with the .torrent made before');
    const updated = await this.update(uploadId, {
      releaseStatus: 'QUEUED',
      releaseMessage: made
        ? `Its .torrent is already made (${made.tracker}): uploaded again without waiting for the queue of ${server.name}`
        : null,
      releaseSeeding: null,
      releaseLog: null,
      releasePrompt: null,
      releaseOffset: 0,
      releaseStartedAt: null,
      releaseCompletedAt: null,
    });
    this.enqueue(uploadId, server, Boolean(made));
    return updated;
  }

  /**
   * Checks a client's local release: the SSH login, the watch folder on that machine,
   * the release folder (created if missing), tmux and the tracker command
   */
  async testLocal(client: TorrentClient): Promise<void> {
    const server = localTarget(client);
    if (server.here) {
      const problem = await describeIttupProblem(client);
      if (problem) throw new ReleaseError(problem, 502);
      return;
    }
    const { ssh, sftp, home } = await this.connect(server);
    try {
      const absolute = (p: string) => (path.posix.isAbsolute(p) ? p : path.posix.join(home, p));
      const watch = absolute(remoteDirOf(server));
      const stats = await statOf(sftp, watch);
      if (!stats || !isDir(stats)) throw new ReleaseError(`No folder ${watch} on ${client.name}`, 502);
      if (server.seriesPath) {
        const series = absolute(server.seriesPath.replace(/\\/g, '/'));
        const seriesStats = await statOf(sftp, series);
        if (!seriesStats || !isDir(seriesStats)) throw new ReleaseError(`No folder ${series} on ${client.name}`, 502);
      }
      await uploadManager.ensureRemoteDir(sftp, absolute(releaseDirOf(server)));
      // The commands' program, when they start with one (not e.g. VAR=value or cd)
      const programs = [server.trackerCommand, server.packCommand].map((c) => c?.trim().split(/\s+/)[0] ?? '').filter((p) => /^[\w./~-]+$/.test(p));
      for (const tool of new Set(['tmux', ...programs])) {
        const found = await exec(ssh, `bash -lc ${shellQuote(`command -v ${shellQuote(tool)}`)}`);
        if (found.code !== 0) throw new ReleaseError(`${tool} is not installed on ${client.name}`, 502);
      }
    } finally {
      ssh.end();
    }
  }

  private async problemHere(server: ReleaseTarget): Promise<string | null> {
    const client = await db.getTorrentClientById(server.id);
    return client ? describeIttupProblem(client) : 'The client of this release no longer exists';
  }

  /**
   * Whether the torrent of a local release is in its client, once more: the .torrent may have been
   * added by hand since
   */
  async checkSeeding(uploadId: string): Promise<Upload> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new ReleaseError('Upload not found', 404);
    if (!upload.localClientId || !upload.releaseTorrentHash) throw new ReleaseError('Only a file released locally, with its .torrent, can be looked for');
    if (this.isActive(upload)) throw new ReleaseError('The tracker upload of this file is still running');
    const releaseSeeding = await this.seeding(upload.localClientId, upload.releaseTorrentHash, 1);
    return this.update(uploadId, { releaseSeeding, releaseStatus: upload.releaseStatus }, null, true);
  }

  private async seeding(clientId: string, hash: string, attempts?: number): Promise<SeedingState> {
    const client = await db.getTorrentClientById(clientId);
    return client ? seedingOf(getQbitClient(client), hash, attempts) : 'UNKNOWN';
  }

  /** Types an answer to the command's question (then Enter) */
  async answer(uploadId: string, text: string): Promise<void> {
    const run = this.runs.get(uploadId);
    if (!run?.ssh) throw new ReleaseError('The tracker command is not running');
    const answer = text.replace(/[\r\n]+/g, ' ').trim();
    await this.sendKeys(run, answer);

    if (run.prompt?.kind === 'duplicate') {
      if (answer.toLowerCase() === 's') run.skipped = true;
      if (answer.toLowerCase() === 'q') run.quit = true;
    }
    run.log = appendOutput(run.log, `${answer}\n`);
    run.lastOutputAt = Date.now();
    await this.setPrompt(run, null);
    this.emitOutput(run);
  }

  private async sendKeys(run: Run, text: string) {
    if (run.here) {
      await answerJob(run.uploadId, text);
      return;
    }
    const ssh = run.ssh!;
    if (text) {
      const typed = await exec(ssh, `tmux send-keys -t ${run.session} -l -- ${shellQuote(text)}`);
      if (typed.code !== 0) throw new ReleaseError(`tmux: ${typed.stderr.trim() || 'send-keys failed'}`, 502);
    }
    await exec(ssh, `tmux send-keys -t ${run.session} Enter`);
  }

  /** Ctrl-C to the command (Unit3Dup quits cleanly), then the session is closed */
  async stop(uploadId: string): Promise<Upload> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new ReleaseError('Upload not found', 404);
    const run = this.runs.get(uploadId);
    if (!run) {
      if (upload.releaseStatus !== 'QUEUED') throw new ReleaseError('The tracker command is not running');
      return this.update(uploadId, { releaseStatus: 'CANCELLED', releaseMessage: 'Stopped before it started', releaseCompletedAt: new Date() });
    }
    run.stopping = true;
    if (run.here) {
      await cancelJob(uploadId);
    } else if (run.ssh) {
      await exec(run.ssh, `tmux send-keys -t ${run.session} C-c`).catch(() => undefined);
      setTimeout(() => {
        if (this.runs.get(uploadId) === run && run.ssh) {
          exec(run.ssh, `tmux kill-session -t ${run.session}`).catch(() => undefined);
        }
      }, STOP_GRACE_MS).unref();
    }
    return (await db.getUploadById(uploadId))!;
  }

  /** The name is not wanted now (asked on its own after an upload) */
  async dismiss(uploadId: string): Promise<Upload> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new ReleaseError('Upload not found', 404);
    if (upload.releaseStatus !== 'CONFIRM') throw new ReleaseError('Nothing to dismiss');
    return this.update(uploadId, { releaseStatus: null });
  }

  isActive(upload: Upload) {
    return this.runs.has(upload.id) || (upload.releaseStatus !== null && ACTIVE.includes(upload.releaseStatus));
  }

  /**
   * A finished upload: on a server with releaseAuto, the name is asked right away. An episode or
   * a WEB-DL film takes the one of its template, and is asked only when that cannot be used.
   */
  async handleUploadCompleted(uploadId: string, episode = false): Promise<void> {
    if (this.runs.has(uploadId)) return;
    const upload = await db.getUploadById(uploadId);
    const server = upload?.serverId ? await db.getServerById(upload.serverId) : null;
    if (!upload || !server) return;
    if (!server.releaseAuto && !upload.releaseStatus && !upload.releaseName) return;
    // A file uploaded again (rip again) starts over from its new copy
    await this.update(uploadId, {
      ...torrentFields(null),
      releaseSeeding: null,
      remoteFound: null,
      releaseStatus: server.releaseAuto && !episode ? 'CONFIRM' : null,
      releaseName: null,
      releaseMessage: null,
      releaseLog: null,
      releasePrompt: null,
      releaseOffset: 0,
      releaseStartedAt: null,
      releaseCompletedAt: null,
    });
    if (!episode || !server.releaseAuto) return;
    try {
      await this.confirmEpisode(uploadId);
    } catch (error) {
      logger.warn({ uploadId, error: (error as Error).message }, 'The release name is left to the user');
      await this.update(uploadId, { releaseStatus: 'CONFIRM', releaseMessage: (error as Error).message });
    }
  }

  /** In the queue of the server, or (reupload) in the one of the re-uploads with their .torrent made */
  private enqueue(uploadId: string, server: Pick<ReleaseTarget, 'id' | 'here'>, reupload = false) {
    const chains = reupload ? this.reuploads : this.chains;
    const queue = server.here ? HERE : server.id;
    const previous = chains.get(queue) ?? Promise.resolve();
    const next = previous
      .then(() => (this.stopped ? undefined : this.start(uploadId)))
      .catch((error) => logger.error({ uploadId, error }, 'Tracker command failed'));
    chains.set(queue, next);
  }

  /** Writes the wrapper script and starts it in a detached tmux session, then follows it */
  private async start(uploadId: string): Promise<void> {
    const upload = await db.getUploadById(uploadId);
    if (!upload || upload.releaseStatus !== 'QUEUED') return; // stopped while queued
    const fail = (message: string) =>
      this.update(uploadId, { releaseStatus: 'FAILED', releaseMessage: message, releaseCompletedAt: new Date() });
    let server: ReleaseTarget | null;
    try {
      server = await this.targetOfUpload(upload);
    } catch (error) {
      await fail((error as Error).message);
      return;
    }
    const template = server ? commandOf(upload, server) : '';
    if (!server || !template || !upload.remotePath) {
      const lacks = packOf(upload) ? `${server?.name} has no tracker command for the packs` : `${server?.name} has no tracker command`;
      await fail(server ? lacks : 'The server no longer exists');
      return;
    }

    if (server.here) {
      await this.startHere(upload, server, fail);
      return;
    }

    let conn: Awaited<ReturnType<ReleaseManager['connect']>>;
    try {
      conn = await this.connect(server);
    } catch (error) {
      await fail(`SSH: ${(error as Error).message}`);
      return;
    }
    const { ssh, sftp } = conn;
    const { session, logPath, scriptPath } = runPaths(uploadId);
    const command = trackerCommandFor(template, upload.remotePath, Boolean(packOf(upload)));

    // stdout and stderr through tee into the log; stdin stays the tmux terminal, for the
    // answers. tee ignores Ctrl-C so the command's last words still reach the log
    const script = [
      '#!/bin/bash',
      '# Written by Wayfinderr: uploads one file to the tracker (removed once it ends)',
      'cd "$HOME"',
      'export PYTHONUNBUFFERED=1 NO_COLOR=1 COLUMNS=160',
      `{ ${command}\n} 2>&1 | (trap '' INT; exec tee -a ${shellQuote(logPath)})`,
      `echo "${EXIT_MARKER} \${PIPESTATUS[0]}" >> ${shellQuote(logPath)}`,
      '',
    ].join('\n');

    try {
      await uploadManager.ensureRemoteDir(sftp, WORK_DIR);
      await sftpCall((cb) => sftp.unlink(logPath, cb)).catch(() => undefined);
      await sftpCall((cb) => sftp.writeFile(scriptPath, script, cb));
      // A session left over from an earlier run of this file
      await exec(ssh, `tmux kill-session -t ${session} 2>/dev/null`);
      const started = await exec(ssh, `tmux new-session -d -s ${session} -x 160 -y 50 ${shellQuote(`bash -l ${shellQuote(scriptPath)}`)}`);
      if (started.code !== 0) {
        const reason = started.code === 127 ? 'tmux is not installed on the server' : started.stderr.trim() || `exit code ${started.code}`;
        throw new Error(`tmux: ${reason}`);
      }
    } catch (error) {
      ssh.end();
      await fail((error as Error).message);
      return;
    }

    logger.info({ uploadId, session, command }, 'Tracker command started');
    const filmId = await this.filmIdOf(upload);
    await this.update(uploadId, { releaseStatus: 'RUNNING', releaseStartedAt: new Date(), releaseOffset: 0, releaseLog: '' });
    const run = this.newRun(upload, filmId);
    this.attach(run, ssh, sftp);
    await this.follow(run);
  }

  /** The same with ITTUP in its container: a job for its runner instead of a tmux session */
  private async startHere(upload: Upload, server: ReleaseTarget, fail: (message: string) => Promise<unknown>): Promise<void> {
    const uploadId = upload.id;
    try {
      // One left from just before a restart of Wayfinderr is followed: a second one would upload it twice
      if (await hasJob(uploadId)) {
        logger.info({ uploadId }, 'Its ITTUP job is already there: followed');
      } else {
        const problem = await this.problemHere(server);
        if (problem) {
          await fail(problem);
          return;
        }
        await prepareIttup((await db.getTorrentClientById(server.id))!);
        const target = remotePathOf(upload, server);
        await submitJob(uploadId, target, Boolean(packOf(upload)));
        logger.info({ uploadId, path: target }, 'ITTUP started');
      }
    } catch (error) {
      await clearJob(uploadId).catch(() => undefined);
      await fail((error as Error).message);
      return;
    }
    const filmId = await this.filmIdOf(upload);
    await this.update(uploadId, { releaseStatus: 'RUNNING', releaseStartedAt: new Date(), releaseOffset: 0, releaseLog: '' });
    const run = this.newRun(upload, filmId, true);
    const { ssh, sftp } = await this.connect(server);
    this.attach(run, ssh, sftp);
    await this.follow(run);
  }

  private newRun(upload: Upload, tmdbId: number | null, here = false): Run {
    const run: Run = {
      uploadId: upload.id,
      serverId: (upload.localClientId ?? upload.serverId)!,
      here,
      ...runPaths(upload.id),
      ...(here ? { logPath: jobLog(upload.id) } : {}),
      ssh: null,
      sftp: null,
      offset: upload.releaseOffset,
      log: upload.releaseLog ?? '',
      decoder: new StringDecoder('utf8'),
      lastOutputAt: Date.now(),
      savedAt: Date.now(),
      status: upload.releaseStatus === 'NEEDS_INPUT' ? 'NEEDS_INPUT' : 'RUNNING',
      prompt: upload.releasePrompt ? (JSON.parse(upload.releasePrompt) as Prompt) : null,
      tmdbId,
      tmdbAnswered: false,
      skipped: false,
      quit: false,
      stopping: false,
      done: Promise.resolve(),
    };
    this.runs.set(upload.id, run);
    return run;
  }

  /** The run's connection; dropped from it when it closes (follow() connects again) */
  private attach(run: Run, ssh: SSHClient, sftp: SFTPWrapper) {
    run.ssh = ssh;
    run.sftp = sftp;
    ssh.once('close', () => {
      if (run.ssh === ssh) run.ssh = run.sftp = null;
    });
  }

  /** Reads the log every second until the command ends (reconnecting when the connection drops) */
  private follow(run: Run): Promise<void> {
    run.done = (async () => {
      let polls = 0;
      let failures = 0;
      while (!this.stopped) {
        try {
          if (!run.ssh || !run.sftp) {
            const upload = await db.getUploadById(run.uploadId);
            const server = upload && (await this.targetOfUpload(upload));
            if (!server) throw new Error('The server no longer exists');
            const conn = await this.connect(server);
            this.attach(run, conn.ssh, conn.sftp);
          }
          const changed = await this.read(run);
          failures = 0;

          const code = exitCode(run.log);
          if (code !== null) {
            await this.finish(run, code);
            return;
          }
          // Gone without its exit line: killed (stop, or the server restarted)
          if (++polls % SESSION_CHECK_EVERY === 0 || run.stopping) {
            const alive = run.here ? await jobAlive(run.uploadId) : (await exec(run.ssh!, `tmux has-session -t ${run.session}`)).code === 0;
            if (!alive) {
              await this.read(run);
              const late = exitCode(run.log);
              await this.finish(run, late ?? -1);
              return;
            }
          }

          await this.checkPrompt(run);
          if (changed) this.emitOutput(run);
          if (Date.now() - run.savedAt > SAVE_EVERY_MS) await this.save(run);
          await sleep(POLL_MS);
        } catch (error) {
          run.ssh?.end();
          run.ssh = run.sftp = null;
          if (this.stopped) return;
          logger.warn({ uploadId: run.uploadId, error: (error as Error).message }, 'Lost the tracker command, reconnecting');
          if (++failures > MAX_RECONNECTS) {
            await this.save(run);
            await this.update(run.uploadId, {
              releaseStatus: 'UNKNOWN',
              releasePrompt: null,
              releaseMessage: run.here
                ? 'The output of ITTUP can no longer be read: it may still be running'
                : `Lost the connection to the server: the command may still be running there (tmux session ${run.session})`,
              releaseCompletedAt: new Date(),
            });
            this.runs.delete(run.uploadId);
            return;
          }
          await sleep(RECONNECT_DELAY_MS);
        }
      }
      // Wayfinderr is stopping: the command goes on in tmux, followed again at the next start
      await this.save(run).catch(() => undefined);
      run.ssh?.end();
    })();
    return run.done;
  }

  /** New bytes of the remote log; true when there were some */
  private async read(run: Run): Promise<boolean> {
    const sftp = run.sftp!;
    const handle = await sftpCall<Buffer>((cb) => sftp.open(run.logPath, 'r', cb)).catch((error: Error & { code?: number }) => {
      if (error.code === 2) return null; // no output yet
      throw error;
    });
    if (!handle) return false;
    let text = '';
    try {
      for (;;) {
        const buffer = Buffer.alloc(READ_CHUNK);
        const read = await sftpCall<number>((cb) =>
          sftp.read(handle, buffer, 0, READ_CHUNK, run.offset, (err, bytes) => cb(err, bytes))
        ).catch((error: Error & { code?: number }) => {
          if (error.code === 1) return 0; // end of file
          throw error;
        });
        if (!read) break;
        run.offset += read;
        text += run.decoder.write(buffer.subarray(0, read));
        if (read < READ_CHUNK) break;
      }
    } finally {
      await sftpCall((cb) => sftp.close(handle, cb)).catch(() => undefined);
    }
    if (!text) return false;
    run.log = appendOutput(run.log, text);
    run.lastOutputAt = Date.now();
    return true;
  }

  private async checkPrompt(run: Run) {
    const prompt = run.stopping ? null : detectPrompt(run.log, Date.now() - run.lastOutputAt);
    if (prompt?.text === run.prompt?.text && prompt?.kind === run.prompt?.kind) return;

    // The rip's TMDB id answers the TMDB question once, without asking
    if (prompt?.kind === 'tmdb' && run.tmdbId && !run.tmdbAnswered) {
      run.tmdbAnswered = true;
      logger.info({ uploadId: run.uploadId, tmdbId: run.tmdbId }, 'Answering the TMDB question with the id of the film');
      await this.sendKeys(run, String(run.tmdbId));
      run.log = appendOutput(run.log, `${run.tmdbId}    [answered by Wayfinderr: the film's TMDB id]\n`);
      run.lastOutputAt = Date.now();
      this.emitOutput(run);
      return;
    }
    await this.setPrompt(run, prompt);
  }

  private async setPrompt(run: Run, prompt: Prompt | null) {
    run.prompt = prompt;
    run.status = prompt ? 'NEEDS_INPUT' : 'RUNNING';
    run.savedAt = Date.now();
    await this.update(
      run.uploadId,
      {
        releaseStatus: run.status,
        releasePrompt: prompt ? JSON.stringify(prompt) : null,
        releaseLog: run.log,
        releaseOffset: run.offset,
      },
      prompt
    );
  }

  private async save(run: Run) {
    run.savedAt = Date.now();
    await db.updateUpload(run.uploadId, { releaseLog: run.log, releaseOffset: run.offset });
  }

  private emitOutput(run: Run) {
    this.emit('release-output', { uploadId: run.uploadId, log: withoutMarker(run.log) });
  }

  private async finish(run: Run, code: number) {
    const log = withoutMarker(run.log).trimEnd();
    const outcome =
      run.stopping || run.quit
        ? { status: 'CANCELLED', message: run.quit ? 'Quit at the duplicate question' : 'Stopped' }
        : code < 0
          ? { status: 'FAILED', message: 'The command stopped without finishing' }
          : parseOutcome(log, code, run.skipped);

    // Accepted by the tracker: where the file is now (the command may have moved it), then
    // the .torrent it gave back, from the ITTUP/Unit3Dup archive
    let torrent = {};
    let seeding: SeedingState | null = null;
    if (outcome.status === 'DONE') {
      await this.checkRemotePath(run);
      const found = await this.collectTorrent(run, log).catch((error: Error) => {
        logger.warn({ uploadId: run.uploadId, error: error.message }, 'Cannot read the .torrent');
        return null;
      });
      torrent = torrentFields(found);
      if (!found) outcome.message += ' (its .torrent was not found in the uploader’s .torrent archive)';
      // Released locally: seeded from its client, or it is said
      const localClientId = (await db.getUploadById(run.uploadId))?.localClientId;
      if (found && localClientId) {
        seeding = await this.seeding(localClientId, found.infoHash);
        if (seeding !== 'OK') logger.warn({ uploadId: run.uploadId, hash: found.infoHash, seeding }, 'Uploaded to the tracker, but not seeding');
      }
    }

    // The wrapper script, its log and its session (kept with tmux's remain-on-exit) are no longer needed
    if (run.here) {
      await clearJob(run.uploadId).catch((error: Error) => logger.warn({ uploadId: run.uploadId, error: error.message }, 'The files of an ITTUP job could not be removed'));
    } else if (run.ssh && run.sftp) {
      await exec(run.ssh, `tmux kill-session -t ${run.session} 2>/dev/null`).catch(() => undefined);
      for (const file of [run.scriptPath, run.logPath]) {
        await sftpCall((cb) => run.sftp!.unlink(file, cb)).catch(() => undefined);
      }
    }
    run.ssh?.end();
    this.runs.delete(run.uploadId);

    // The film on TMDB, found by the command or typed in: kept for its link
    const tmdbId = tmdbIdOf(log);

    logger.info({ uploadId: run.uploadId, code, ...outcome }, 'Tracker command ended');
    this.emit('release-output', { uploadId: run.uploadId, log });
    await this.update(run.uploadId, {
      ...torrent,
      releaseSeeding: seeding,
      ...(tmdbId ? { tmdbId } : {}),
      releaseStatus: outcome.status,
      releaseMessage: outcome.message,
      releaseLog: log,
      releaseOffset: run.offset,
      releasePrompt: null,
      releaseCompletedAt: new Date(),
    });
  }

  /**
   * At start: follow the commands still running in tmux, then the queued ones (those with
   * their .torrent already made in the queue of the re-uploads, once checked on the server)
   */
  async resumePending(): Promise<void> {
    for (const status of ['RUNNING', 'NEEDS_INPUT']) {
      for (const upload of await db.getUploadsByReleaseStatus(status)) {
        const targetId = upload.localClientId ?? upload.serverId;
        if (!targetId) {
          await this.update(upload.id, { releaseStatus: 'FAILED', releaseMessage: 'The server no longer exists' });
          continue;
        }
        const here = (await this.targetOfUpload(upload).catch(() => null))?.here ?? false;
        const run = this.newRun(upload, await this.filmIdOf(upload), here);
        run.tmdbAnswered = true; // already asked before the restart, maybe answered
        logger.info({ uploadId: upload.id }, 'Following the tracker command again');
        const queue = here ? HERE : targetId;
        const others = this.chains.get(queue);
        const followed = this.follow(run).catch(() => undefined);
        this.chains.set(queue, others ? Promise.all([others, followed]).then(() => undefined) : followed);
      }
    }
    // Released before the TMDB id was kept: read it from their output
    for (const upload of await db.getUploadsWithUnreadTmdb()) {
      const tmdbId = tmdbIdOf(upload.releaseLog ?? '');
      if (tmdbId) await db.updateUpload(upload.id, { tmdbId });
    }
    const queued = await db.getUploadsByReleaseStatus('QUEUED');
    // Checked in the background, in order: an unreachable server does not hold up the start
    void (async () => {
      for (const upload of queued) {
        const target = await this.targetOfUpload(upload).catch(() => null);
        const targetId = upload.localClientId ?? upload.serverId;
        if (!targetId || this.stopped) continue;
        const made = target && !target.here && commandOf(upload, target) ? await this.madeTorrentOrNull(upload, target) : null;
        this.enqueue(upload.id, target ?? { id: targetId }, Boolean(made));
      }
    })();
  }

  /** Stops following: the commands go on in tmux on the servers */
  shutdown(): void {
    this.stopped = true;
    for (const run of this.runs.values()) run.ssh?.end();
  }
}

export const releaseManager = new ReleaseManager();
