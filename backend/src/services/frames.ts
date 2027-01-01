/**
 * One frame of a film as a small JPEG (issue #152): where the end credits start and where the
 * Italian audio stops, to look at in the report without downloading a clip. ffmpeg seeks on the
 * file's index before reading (-ss before -i: a few MB of a 4K film), decodes one frame and
 * scales it down. The file is only read: the JPEG is a preview, not a re-encoding of the film.
 *
 * Frames are kept in a cache folder, keyed by the file (path, size, date) and the time and
 * width asked for, so opening the report again computes nothing.
 */
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { readdir, readFile, stat } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { mkdir, rename, rm, writeFile } from './localFiles.js';

export const FRAME_DEFAULT_WIDTH = 320;
export const FRAME_MIN_WIDTH = 64;
export const FRAME_MAX_WIDTH = 640;

export interface FrameRequest {
  /** Seconds from the start of the film, to the millisecond */
  at: number;
  width: number;
  /**
   * The key frame at or just before `at` instead of the frame at `at` (#176): only that frame is
   * decoded, not those from it to `at`. For the timeline, where a second or so earlier is fine.
   */
  keyframe: boolean;
}

/** ?at=<seconds>&width=<64-640>&key=1: the frame asked for, or an error to answer with 400. */
export const parseFrameQuery = (query: { at?: unknown; width?: unknown; key?: unknown }): FrameRequest | string => {
  if (query.at === undefined || query.at === '') return 'at must be a time in seconds';
  const at = Number(query.at);
  if (!Number.isFinite(at) || at < 0) return 'at must be a time in seconds';
  const rawWidth = query.width === undefined || query.width === '' ? FRAME_DEFAULT_WIDTH : Number(query.width);
  if (!Number.isFinite(rawWidth) || rawWidth < FRAME_MIN_WIDTH || rawWidth > FRAME_MAX_WIDTH) {
    return `width must be a number from ${FRAME_MIN_WIDTH} to ${FRAME_MAX_WIDTH}`;
  }
  // An even width (the scaler wants it), and the time to the millisecond (the cache key)
  return { at: Math.round(at * 1000) / 1000, width: Math.round(rawWidth / 2) * 2, keyframe: query.key === '1' };
};

// HDR (HDR10, HLG, Dolby Vision) to SDR, so a 4K frame is not washed out. Not every ffmpeg has
// zscale: without it the frame is read again without the conversion (#152: washed out is fine).
// It runs after the frame is scaled down (#176): on 160 px, not on 3840×2160 pixels in floats
const TONEMAP =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';

/**
 * ffmpeg's arguments for one frame written to stdout as JPEG: seeks to the time on the file's
 * index before reading, takes the first frame decoded there, the video only, scaled to the width.
 * With `keyframe` only key frames are decoded, and the seek stops on the one at or before the time.
 */
export const frameArgs = (file: string, at: number, width: number, tonemap: boolean, keyframe = false): string[] => [
  '-hide_banner',
  '-nostdin',
  '-loglevel',
  'error',
  ...(keyframe ? ['-skip_frame', 'nokey', '-noaccurate_seek'] : []),
  '-ss',
  String(at),
  '-i',
  file,
  '-map',
  '0:v:0',
  '-an',
  '-sn',
  '-dn',
  '-frames:v',
  '1',
  // Seeking to the key frame before the time gives it a time below 0: written all the same
  ...(keyframe ? ['-fps_mode', 'passthrough'] : []),
  '-vf',
  [`scale=${width}:-2`, tonemap ? TONEMAP : null].filter(Boolean).join(','),
  '-q:v',
  '4',
  '-f',
  'image2',
  '-c:v',
  'mjpeg',
  'pipe:1',
];

/** Runs ffmpeg for one frame: the JPEG, or why it failed. */
const runFrame = (ffmpeg: string, args: string[]): Promise<{ jpeg: Buffer } | { failure: string }> =>
  new Promise((resolve) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', (error) => resolve({ failure: `ffmpeg could not start: ${error.message}` }));
    child.on('close', (code) => {
      const jpeg = Buffer.concat(chunks);
      if (code === 0 && jpeg.length > 0) resolve({ jpeg });
      else resolve({ failure: stderr.trim().split('\n').pop() || (code === 0 ? 'no frame there' : `ffmpeg exited with code ${code}`) });
    });
  });

/** One frame of the file: with the conversion to SDR for an HDR film, and without it if this ffmpeg cannot. */
export const readFrame = async (ffmpeg: string, file: string, request: FrameRequest, hdr: boolean): Promise<Buffer> => {
  if (hdr) {
    const toned = await runFrame(ffmpeg, frameArgs(file, request.at, request.width, true, request.keyframe));
    if ('jpeg' in toned) return toned.jpeg;
  }
  const plain = await runFrame(ffmpeg, frameArgs(file, request.at, request.width, false, request.keyframe));
  if ('jpeg' in plain) return plain.jpeg;
  throw new Error(plain.failure);
};

// ---- Cache -----------------------------------------------------------------

export const FRAME_CACHE_MAX = 400;

/** The frames already read, in a folder of their own; the oldest go beyond FRAME_CACHE_MAX. */
export class FrameCache {
  constructor(
    readonly dir: string = path.join(tmpdir(), 'wayfinderr-frames'),
    readonly max: number = FRAME_CACHE_MAX,
  ) {}

  /** The key: the file as it is now (a file replaced under the same name is another file), the time, the width, a key frame or not */
  async key(file: string, request: FrameRequest): Promise<string> {
    const st = await stat(file);
    const kind = request.keyframe ? '\nkey' : '';
    return createHash('sha1').update(`${file}\n${st.size}\n${st.mtimeMs}\n${request.at}\n${request.width}${kind}`).digest('hex');
  }

  async get(key: string): Promise<Buffer | null> {
    return readFile(path.join(this.dir, `${key}.jpg`)).catch(() => null);
  }

  async put(key: string, jpeg: Buffer): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    // Written next to it and renamed: a frame read while it is written is never half a JPEG
    const tmp = path.join(this.dir, `${key}.${process.pid}.tmp`);
    await writeFile(tmp, jpeg);
    await rename(tmp, path.join(this.dir, `${key}.jpg`));
    await this.prune();
  }

  private async prune(): Promise<void> {
    const names = (await readdir(this.dir)).filter((n) => n.endsWith('.jpg'));
    if (names.length <= this.max) return;
    const dated = await Promise.all(
      names.map(async (n) => ({ n, at: (await stat(path.join(this.dir, n)).catch(() => null))?.mtimeMs ?? 0 })),
    );
    dated.sort((a, b) => a.at - b.at);
    for (const { n } of dated.slice(0, names.length - this.max)) await rm(path.join(this.dir, n), { force: true });
  }
}

// ---- Few at a time ---------------------------------------------------------

/**
 * At most `running` frames read at once, and at most `waiting` more in line: a report asks for
 * a dozen at once, and a 4K frame takes a second or so of CPU. Beyond the line, null: a 429.
 */
export class FrameQueue {
  private active = 0;
  private readonly line: (() => void)[] = [];

  constructor(
    readonly running = 3,
    readonly waiting = 24,
  ) {}

  async run<T>(work: () => Promise<T>): Promise<T | null> {
    if (this.active >= this.running) {
      if (this.line.length >= this.waiting) return null;
      await new Promise<void>((resolve) => this.line.push(resolve));
    } else {
      this.active++;
    }
    try {
      return await work();
    } finally {
      // The next in line takes this place
      const next = this.line.shift();
      if (next) next();
      else this.active--;
    }
  }
}
