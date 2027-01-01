import { EventEmitter } from 'events';
import { existsSync, statSync } from 'fs';
import { statfs } from 'fs/promises';
import path from 'path';
import type { SFTPWrapper, Stats } from 'ssh2';
import { Upload } from '@prisma/client';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { db } from '../database.js';
import { describeError, getQbitClient } from '../qbittorrent.js';
import { ripper } from '../ripper/index.js';
import { sftpCall, uploadManager } from '../uploadManager.js';
import { describeRemoteTwin, parseRemoteTwin, RemoteTwin, resolveRemoteTwin, sshLogin } from './remoteTwin.js';
import { createWriteStream, rename, rm } from '../localFiles.js';

/**
 * Fetches the twin of a held file from a client of another machine (issue #85): its MKV is
 * copied over SFTP into the watch folder, where it arrives like any other file and is held
 * as the twin of the file it was fetched for (hold.ts, fetchedFor), to be paired. After the
 * merge it is deleted, or not, like the other inputs ("inputs after merge").
 *
 * - The file on the other machine is only read: never moved, renamed or deleted, and its
 *   torrent keeps seeding.
 * - It is written as a hidden .part file (the watcher skips dot files), renamed when complete
 *   with the size of the original. A copy that stopped resumes from what is there.
 * - Before it starts: the free space of the watch folder (the rest of the file and a margin),
 *   no file with that name already there, and no rip writing (one writer at a time, as
 *   merges do). One copy at a time, the others wait in line.
 */

export type FetchStatus = 'QUEUED' | 'WAITING' | 'COPYING' | 'DONE' | 'FAILED' | 'CANCELLED';

export interface FetchState {
  uploadId: string; // the held file the twin is fetched for
  status: FetchStatus;
  bytes: string;
  total: string;
  target: string; // the copy in the watch folder
  message: string | null;
}

export interface FetchPlan {
  twin: RemoteTwin;
  target: string | null;
  exists: boolean; // a file with that name is in the watch folder already
  partBytes: string; // what an earlier copy left, resumed
  freeBytes: string | null;
  needBytes: string | null; // the rest of the file and the margin
  state: FetchState | null;
}

export class FetchError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

// The same margin as the rips leave on their disk
export const SPACE_MARGIN_BYTES = 2 * 1024 ** 3;
const WAIT_MS = 30_000;
const PROGRESS_MS = 1000;

export const partPathOf = (target: string) => path.join(path.dirname(target), `.${path.basename(target)}.part`);

/** Where the copy goes: the MKV's own name in the watch folder (only its name: never a path of the other machine) */
export const targetOf = (twin: RemoteTwin, watchDir = config.WATCH_DIR): string | null => {
  const name = twin.filename ? path.posix.basename(twin.filename.replace(/\\/g, '/')) : '';
  if (!name || name === '.' || name === '..' || !/\.mkv$/i.test(name)) return null;
  return path.join(watchDir, name);
};

/** Bytes still to write, with the margin */
export const neededBytes = (size: bigint, partBytes: bigint, margin = BigInt(SPACE_MARGIN_BYTES)) =>
  (size > partBytes ? size - partBytes : 0n) + margin;

const sizeOf = (file: string): bigint => {
  try {
    return BigInt(statSync(file).size);
  } catch {
    return 0n;
  }
};

const freeBytesOf = async (dir: string): Promise<bigint | null> => {
  try {
    const { bavail, bsize } = await statfs(dir, { bigint: true });
    return bavail * bsize;
  } catch {
    return null;
  }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The hold message with the twin's part said again, as it is now */
const withTwin = (message: string | null, before: RemoteTwin, after: RemoteTwin): string | null => {
  if (!message) return message;
  const old = describeRemoteTwin(before);
  return message.includes(old) ? message.replace(old, describeRemoteTwin(after)) : message;
};

interface Running {
  cancelled: boolean;
  stop?: () => void;
}

export class TwinFetcher extends EventEmitter {
  private states = new Map<string, FetchState>();
  private queue: string[] = [];
  private running: { uploadId: string; run: Running } | null = null;

  /** A copy is being written in the watch folder, or is in line. */
  get active(): boolean {
    return this.running !== null || this.queue.length > 0;
  }

  state(uploadId: string): FetchState | null {
    return this.states.get(uploadId) ?? null;
  }

  /** Every copy known since the start: in line, running, or ended */
  all(): FetchState[] {
    return [...this.states.values()];
  }

  private set(uploadId: string, patch: Partial<FetchState>, emit = true): FetchState {
    const state = { ...(this.states.get(uploadId) as FetchState), ...patch };
    this.states.set(uploadId, state);
    if (emit) this.emit('twin-fetch', state);
    return state;
  }

  private async heldWithTwin(uploadId: string): Promise<{ upload: Upload; twin: RemoteTwin }> {
    const upload = await db.getUploadById(uploadId);
    if (!upload) throw new FetchError('Upload not found', 404);
    if (upload.status !== 'HELD') throw new FetchError('The file is not held for a merge');
    const twin = parseRemoteTwin(upload.holdTwin);
    if (!twin) throw new FetchError('This file has no twin in a client of another machine');
    return { upload, twin };
  }

  /**
   * What fetching the twin would do, looked at again now: the twin on its machine (also
   * kept on the held file, with its message), where the copy goes and the space it needs.
   */
  async plan(uploadId: string): Promise<FetchPlan> {
    const { upload, twin: before } = await this.heldWithTwin(uploadId);
    let twin = before;
    const busy = this.busy(uploadId);
    if (!before.fetchedPath && !busy) {
      const client = await db.getTorrentClientById(before.clientId);
      const qbit = client ? getQbitClient(client) : null;
      const torrent = qbit ? await qbit.getTorrent(before.hash).catch(() => undefined) : null;
      if (!client || !client.enabled || !client.searchOnly) {
        twin = { ...before, fetchable: false, reason: 'its client is no longer a search-only client (Clients page)' };
      } else if (torrent === undefined) {
        twin = { ...before, fetchable: false, reason: `${client.name} cannot be reached` };
      } else if (torrent === null) {
        twin = { ...before, fetchable: false, reason: `the torrent is no longer in ${client.name}` };
      } else {
        twin = await resolveRemoteTwin(client, torrent, () => qbit!.getFiles(torrent.hash), upload.hasItalianAudio);
      }
      if (JSON.stringify(twin) !== JSON.stringify(before)) {
        await db.updateUpload(uploadId, { holdTwin: JSON.stringify(twin), holdMessage: withTwin(upload.holdMessage, before, twin) });
      }
    }
    const target = targetOf(twin);
    const partBytes = target ? sizeOf(partPathOf(target)) : 0n;
    const free = await freeBytesOf(config.WATCH_DIR);
    return {
      twin,
      target,
      exists: Boolean(target && existsSync(target)),
      partBytes: String(partBytes),
      freeBytes: free === null ? null : String(free),
      needBytes: twin.size ? String(neededBytes(BigInt(twin.size), partBytes)) : null,
      state: this.state(uploadId),
    };
  }

  private busy(uploadId: string) {
    return this.queue.includes(uploadId) || this.running?.uploadId === uploadId;
  }

  /** Starts the copy, or puts it in line; refused when it cannot be done now (see plan) */
  async start(uploadId: string): Promise<FetchState> {
    if (this.busy(uploadId)) throw new FetchError('The twin is being fetched already', 409);
    const plan = await this.plan(uploadId);
    const { twin, target } = plan;
    if (twin.fetchedPath) throw new FetchError('The twin has been fetched already', 409);
    if (!twin.fetchable) throw new FetchError(`The twin cannot be fetched: ${twin.reason ?? 'unknown reason'}`);
    if (!target) throw new FetchError('The twin has no MKV name to copy it as');
    if (plan.exists) throw new FetchError(`A file named ${path.basename(target)} is in the watch folder already`, 409);
    if (plan.freeBytes !== null && plan.needBytes !== null && BigInt(plan.freeBytes) < BigInt(plan.needBytes)) {
      throw new FetchError(`Not enough space in the watch folder: ${plan.needBytes} bytes needed, ${plan.freeBytes} free`, 507);
    }
    this.states.set(uploadId, {
      uploadId,
      status: 'QUEUED',
      bytes: plan.partBytes,
      total: twin.size ?? '0',
      target,
      message: null,
    });
    this.queue.push(uploadId);
    logger.info({ uploadId, client: twin.clientName, file: twin.path, target, resume: plan.partBytes }, 'Twin fetch queued');
    this.emit('twin-fetch', this.states.get(uploadId));
    void this.pump();
    return this.states.get(uploadId)!;
  }

  /** Stops the copy (or takes it out of line) and deletes what it wrote */
  async cancel(uploadId: string): Promise<FetchState | null> {
    const state = this.states.get(uploadId);
    if (!state) return null;
    if (this.queue.includes(uploadId)) {
      this.queue = this.queue.filter((id) => id !== uploadId);
    } else if (this.running?.uploadId === uploadId) {
      this.running.run.cancelled = true;
      this.running.run.stop?.();
    } else {
      return state;
    }
    await rm(partPathOf(state.target), { force: true }).catch(() => undefined);
    logger.info({ uploadId, target: state.target }, 'Twin fetch cancelled');
    return this.set(uploadId, { status: 'CANCELLED', message: null, bytes: '0' });
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const uploadId = this.queue.shift();
    if (!uploadId) return;
    const run: Running = { cancelled: false };
    this.running = { uploadId, run };
    try {
      await this.run(uploadId, run);
    } catch (error) {
      if (!run.cancelled) {
        logger.error({ uploadId, error: describeError(error) }, 'Twin fetch failed');
        this.set(uploadId, { status: 'FAILED', message: describeError(error) });
      }
    } finally {
      this.running = null;
      void this.pump();
    }
  }

  private async run(uploadId: string, run: Running): Promise<void> {
    // One writer at a time: a rip writing now (MakeMKV, unrar, a join) goes first
    while (await ripper.writing()) {
      if (this.states.get(uploadId)?.status !== 'WAITING') this.set(uploadId, { status: 'WAITING', message: 'Waiting for the rips to end' });
      await sleep(WAIT_MS);
      if (run.cancelled) return;
    }
    const { twin } = await this.heldWithTwin(uploadId);
    const client = await db.getTorrentClientById(twin.clientId);
    if (!client || !twin.path || !twin.size) throw new Error('the twin or its client is no longer there');
    const target = targetOf(twin)!;
    const part = partPathOf(target);
    if (existsSync(target)) throw new Error(`a file named ${path.basename(target)} is in the watch folder already`);
    const total = BigInt(twin.size);
    let written = sizeOf(part);
    if (written > total) {
      await rm(part, { force: true });
      written = 0n;
    }
    const free = await freeBytesOf(config.WATCH_DIR);
    if (free !== null && free < neededBytes(total, written)) throw new Error('not enough space in the watch folder');

    const ssh = await uploadManager.connect(sshLogin(client));
    try {
      const sftp = await sftpCall<SFTPWrapper>((cb) => ssh.sftp(cb));
      const stats = await sftpCall<Stats>((cb) => sftp.stat(twin.path!, cb));
      if (BigInt(stats.size) !== total) throw new Error(`the file on ${client.name} has another size now (${stats.size} bytes)`);
      this.set(uploadId, { status: 'COPYING', bytes: String(written), message: null });
      logger.info({ uploadId, client: client.name, file: twin.path, target, from: String(written) }, 'Twin fetch started');

      await new Promise<void>((resolve, reject) => {
        // Read only: the original is never changed
        const source = sftp.createReadStream(twin.path!, { start: Number(written), highWaterMark: 256 * 1024 });
        const sink = createWriteStream(part, { flags: written > 0n ? 'a' : 'w' });
        let last = 0;
        run.stop = () => {
          source.destroy();
          sink.destroy();
          resolve();
        };
        source.on('data', (chunk: Buffer) => {
          written += BigInt(chunk.length);
          const now = Date.now();
          if (now - last >= PROGRESS_MS) {
            last = now;
            this.set(uploadId, { bytes: String(written) });
          }
        });
        source.on('error', reject);
        sink.on('error', reject);
        sink.on('finish', () => resolve());
        source.pipe(sink);
      });
      if (run.cancelled) return;
    } finally {
      ssh.end();
    }

    const copied = sizeOf(part);
    if (copied !== total) throw new Error(`the copy has ${copied} bytes of ${total}: fetch it again to resume`);
    if (existsSync(target)) throw new Error(`a file named ${path.basename(target)} is in the watch folder already`);
    // Kept on the held file first: the watcher may see the copy as soon as it has its name
    const current = await db.getUploadById(uploadId);
    const fetched: RemoteTwin = { ...twin, fetchedPath: target };
    await db.updateUpload(uploadId, {
      holdTwin: JSON.stringify(fetched),
      holdMessage: withTwin(current?.holdMessage ?? null, twin, fetched),
    });
    await rename(part, target);
    logger.info({ uploadId, client: client.name, target, bytes: String(total) }, 'Twin fetched');
    this.set(uploadId, { status: 'DONE', bytes: String(total), message: null });
  }
}

export const twinFetcher = new TwinFetcher();
