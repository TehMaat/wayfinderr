/**
 * Downloading a file Wayfinderr still has on this machine (issue #142): the whole MKV,
 * or a clip of a few minutes cut without re-encoding, to look at a rip (and the two files
 * of a merge) on another computer when Wayfinderr runs on a server in the cloud.
 *
 * Only an upload's own file is served, and only from the watch folder or from an archive
 * unpacked next to the downloads: never a path the browser sends, never a file released
 * locally where it seeds (that one has its .torrent).
 */
import { spawn } from 'child_process';
import { realpath, stat } from 'fs/promises';
import path from 'path';

export class DownloadError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** True when target is root itself or inside it (both already resolved). */
const inside = (root: string, target: string): boolean => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

/**
 * The file of an upload as it can be served: its real path (links followed), in one of
 * the roots and in none of the excluded folders. A file that is gone is a 404, as is
 * one outside the roots: the answer does not say which folders exist.
 */
export const resolveDownload = async (
  filepath: string,
  roots: string[],
  excluded: string[] = [],
): Promise<{ path: string; size: number }> => {
  const gone = new DownloadError(404, 'The file is no longer on this machine');
  let real: string;
  try {
    real = await realpath(filepath);
  } catch {
    throw gone;
  }
  const realRoots = (await Promise.all(roots.filter(Boolean).map((r) => realpath(r).catch(() => null)))).filter(
    (r): r is string => r !== null,
  );
  const realExcluded = (await Promise.all(excluded.filter(Boolean).map((r) => realpath(r).catch(() => null)))).filter(
    (r): r is string => r !== null,
  );
  if (!realRoots.some((root) => inside(root, real)) || realExcluded.some((dir) => inside(dir, real))) throw gone;
  const info = await stat(real).catch(() => null);
  if (!info?.isFile()) throw gone;
  return { path: real, size: info.size };
};

/** Whether an upload's file can be downloaded now (the same checks, without an error). */
export const canDownload = async (filepath: string, roots: string[], excluded: string[] = []): Promise<boolean> =>
  resolveDownload(filepath, roots, excluded).then(
    () => true,
    () => false,
  );

// ---- Clips -----------------------------------------------------------------

export const CLIP_DEFAULT_MINUTES = 5;
export const CLIP_MAX_MINUTES = 30;

export type ClipFrom = 'start' | 'end' | number;

export interface ClipRequest {
  from: ClipFrom;
  minutes: number;
}

/** ?from=start|end|<seconds>&minutes=<1-30>: the clip asked for, or an error to answer with 400. */
export const parseClipQuery = (query: { from?: unknown; minutes?: unknown }): ClipRequest | string => {
  const rawMinutes = query.minutes === undefined || query.minutes === '' ? CLIP_DEFAULT_MINUTES : Number(query.minutes);
  if (!Number.isFinite(rawMinutes) || rawMinutes <= 0 || rawMinutes > CLIP_MAX_MINUTES) {
    return `minutes must be a number from 1 to ${CLIP_MAX_MINUTES}`;
  }
  const minutes = Math.max(1, Math.round(rawMinutes));
  const from = query.from === undefined || query.from === '' ? 'start' : String(query.from);
  if (from === 'start' || from === 'end') return { from, minutes };
  const seconds = Number(from);
  if (!Number.isFinite(seconds) || seconds < 0) return 'from must be start, end or a time in seconds';
  return { from: Math.floor(seconds), minutes };
};

/**
 * Where the clip starts and how long it is, in seconds, in a film of this duration:
 * the first minutes, the last ones, or from a point (moved back so it still lasts
 * as asked when it is too close to the end). Without a duration only "start" and a
 * point can be cut, and the clip lasts as asked.
 */
export const clipWindow = (clip: ClipRequest, duration: number | null): { start: number; length: number } => {
  const wanted = clip.minutes * 60;
  if (duration === null || duration <= 0) {
    if (clip.from === 'end') throw new DownloadError(409, 'The length of the film is not known: cut the clip from a point');
    return { start: clip.from === 'start' ? 0 : clip.from, length: wanted };
  }
  const total = Math.floor(duration);
  const length = Math.min(wanted, total);
  if (clip.from === 'start') return { start: 0, length };
  if (clip.from === 'end') return { start: Math.max(0, total - length), length };
  if (clip.from >= total) throw new DownloadError(400, 'The clip starts after the end of the film');
  return { start: Math.max(0, Math.min(clip.from, total - length)), length };
};

/** 1:52:30 → "01.52.30", for a file name (no colons) */
export const clipTime = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join('.');
};

/** "Film (2001) 2160p.mkv" → "Film (2001) 2160p - 01.52.30-01.57.30.mkv" */
export const clipFileName = (fileName: string, start: number, length: number): string => {
  const base = fileName.replace(/\.mkv$/i, '');
  return `${base} - ${clipTime(start)}-${clipTime(start + length)}.mkv`;
};

/**
 * ffmpeg's arguments for a clip written to stdout as Matroska: seeks to the start on the
 * file's index before reading (-ss before -i, so only the clip is read from the disk),
 * copies every track and the chapters as they are (no decoding: a few seconds of one
 * CPU), starts the timestamps at zero. Data tracks are left out (Matroska has none).
 * Copied, the video starts on the keyframe before the start: a few seconds earlier.
 */
export const clipArgs = (file: string, start: number, length: number): string[] => [
  '-hide_banner',
  '-nostdin',
  '-loglevel',
  'error',
  '-ss',
  String(start),
  '-i',
  file,
  '-t',
  String(length),
  '-map',
  '0',
  '-dn',
  '-c',
  'copy',
  '-avoid_negative_ts',
  'make_zero',
  '-f',
  'matroska',
  'pipe:1',
];

export interface ClipStream {
  /** The clip, as ffmpeg writes it */
  stdout: NodeJS.ReadableStream;
  /** Resolves when ffmpeg ends: null when it went well, else why it failed */
  done: Promise<string | null>;
  stop: () => void;
}

/** Starts ffmpeg on a clip. */
export const startClip = (ffmpeg: string, file: string, start: number, length: number): ClipStream => {
  const child = spawn(ffmpeg, clipArgs(file, start, length), { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  const done = new Promise<string | null>((resolve) => {
    child.on('error', (error) => resolve(`ffmpeg could not start: ${error.message}`));
    child.on('close', (code, signal) => {
      if (code === 0) resolve(null);
      else resolve(signal ? `ffmpeg stopped (${signal})` : stderr.trim().split('\n').pop() || `ffmpeg exited with code ${code}`);
    });
  });
  return { stdout: child.stdout, done, stop: () => child.kill('SIGKILL') };
};
