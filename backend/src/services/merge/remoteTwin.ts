import { execFile } from 'child_process';
import { mkdtemp } from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type { SFTPWrapper, Stats } from 'ssh2';
import { TorrentClient } from '@prisma/client';
import logger from '../../config/logger.js';
import { fromProbe, ProbeData } from '../mediaInfo.js';
import { describeError, QbitFile, QbitTorrent } from '../qbittorrent.js';
import { sftpCall, SshLogin, uploadManager } from '../uploadManager.js';
import { rm, writeFile } from '../localFiles.js';

const execFileAsync = promisify(execFile);

/**
 * The twin of a held file in a qBittorrent client of another machine (issue #85): a client
 * marked "search only" on the Clients page is looked at for twins, by the same rules as the
 * others, and never changed. Its file is on that machine, where Dyadrr cannot read it, so it
 * is copied into the watch folder over SSH (twinFetch.ts), with the client's SSH login.
 *
 * Before saying it can be fetched, Wayfinderr looks at it there: the torrent is complete, it
 * has an MKV (a disc image would have to be ripped first), the file is where qBittorrent says
 * with the same size, and the first MB of it say whether it has Italian audio (its tracks are
 * at the start of an MKV). The file is only read, never moved, renamed or deleted.
 */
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

// The tracks of an MKV are at its start: a few MB are enough for ffprobe
export const HEADER_BYTES = 16 * 1024 * 1024;

/** The film of a torrent: its biggest MKV, leaving samples and extras out; null when it has none (a disc image) */
export const pickMkv = (files: QbitFile[]): QbitFile | null => {
  const mkvs = files.filter((f) => /\.mkv$/i.test(f.name) && !/(^|[/\\._ -])sample([/\\._ -]|$)/i.test(f.name));
  return mkvs.sort((a, b) => b.size - a.size)[0] ?? null;
};

const posix = (p: string) => p.replace(/\\/g, '/');

/**
 * Where a file of the torrent is over SSH: its save path and name, with the client's
 * downloads folder as qBittorrent sees it (qbitDir) replaced by the same folder over SSH
 * (sshDir), for a qBittorrent in a container.
 */
export const remotePath = (savePath: string, name: string, client: Pick<TorrentClient, 'qbitDir' | 'sshDir'>): string => {
  const full = path.posix.join(posix(savePath), posix(name));
  const from = client.qbitDir ? posix(client.qbitDir).replace(/\/+$/, '') : '';
  const to = client.sshDir ? posix(client.sshDir).replace(/\/+$/, '') : '';
  if (from && to && (full === from || full.startsWith(`${from}/`))) return `${to}${full.slice(from.length)}`;
  return full;
};

/** What the SSH login of a client lacks to fetch a file */
export const sshMissing = (client: Pick<TorrentClient, 'sshHost' | 'sshUsername'>): string[] =>
  [!client.sshHost && 'SSH host', !client.sshUsername && 'SSH username'].filter((x): x is string => Boolean(x));

export const sshLogin = (client: TorrentClient): SshLogin => ({
  id: client.id,
  sshHost: client.sshHost ?? '',
  sshPort: client.sshPort,
  sshUsername: client.sshUsername ?? '',
  sshPassword: client.sshPassword,
  local: true, // its host key is kept with the client's (issue #102)
});

const gib = (bytes: string | number) => `${(Number(bytes) / 1024 ** 3).toFixed(1)} GB`;

/**
 * The twin in a hold message: the file, its Italian audio and size, where it seeds, and
 * whether it can be fetched. Whole sentences, so the interface can translate them (tr()).
 */
export const describeRemoteTwin = (twin: RemoteTwin): string => {
  const file = twin.filename ? `the file "${path.posix.basename(posix(twin.filename))}"` : `the torrent "${twin.torrent}"`;
  const fetch = twin.fetchedPath
    ? 'fetched into the watch folder'
    : twin.fetchable
      ? 'it can be fetched to pair it (Fetch twin…)'
      : `it cannot be fetched: ${twin.reason ?? 'unknown reason'}`;
  const audio = twin.hasItalianAudio === null ? null : twin.hasItalianAudio ? 'with Italian audio' : 'without Italian audio';
  if (twin.size && audio) return `${file} (${audio}, ${gib(twin.size)}), seeding as "${twin.torrent}" in ${twin.clientName}, on another machine: ${fetch}`;
  if (twin.size) return `${file} (${gib(twin.size)}), seeding as "${twin.torrent}" in ${twin.clientName}, on another machine: ${fetch}`;
  return `${file}, seeding as "${twin.torrent}" in ${twin.clientName}, on another machine: ${fetch}`;
};

/** Whether a file and its twin can be a pair: one with Italian audio and one without, or not known */
export const italianMismatch = (ours: boolean, theirs: boolean | null): string | null =>
  theirs === null || theirs !== ours ? null : ours ? 'it has Italian audio too: no merge needed' : 'it has no Italian audio either';

/** Its first MB, read over SFTP, through ffprobe: whether it has Italian audio; null when they cannot be read */
const italianAudioOf = async (sftp: SFTPWrapper, file: string): Promise<boolean | null> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wayfinderr-twin-'));
  try {
    const header = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      sftp
        .createReadStream(file, { start: 0, end: HEADER_BYTES - 1 })
        .on('data', (chunk: Buffer) => chunks.push(chunk))
        .on('error', reject)
        .on('end', () => resolve(Buffer.concat(chunks)));
    });
    const local = path.join(dir, 'header.mkv');
    await writeFile(local, header);
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', local], {
      maxBuffer: 10 * 1024 * 1024,
    });
    return fromProbe(JSON.parse(stdout) as ProbeData).hasItalianAudio;
  } catch (error) {
    logger.warn({ file, error: describeError(error) }, 'Remote twin: its tracks could not be read');
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
};

/**
 * The twin as it is now on its machine (see RemoteTwin). `ourItalian`: whether the held file
 * has Italian audio, to say when the twin would not make a pair. Never throws: what fails is
 * the reason it cannot be fetched.
 */
export const resolveRemoteTwin = async (
  client: TorrentClient,
  torrent: QbitTorrent,
  files: () => Promise<QbitFile[]>,
  ourItalian: boolean
): Promise<RemoteTwin> => {
  const twin: RemoteTwin = {
    clientId: client.id,
    clientName: client.name,
    hash: torrent.hash.toLowerCase(),
    torrent: torrent.name,
    filename: null,
    path: null,
    size: null,
    hasItalianAudio: null,
    fetchable: false,
    reason: null,
  };
  const cannot = (reason: string) => ({ ...twin, reason });
  let mkv: QbitFile | null;
  try {
    mkv = pickMkv(await files());
  } catch (error) {
    return cannot(`its files could not be listed (${describeError(error)})`);
  }
  if (!mkv) return cannot('no MKV in the torrent (a disc image: rip it on that machine)');
  twin.filename = mkv.name;
  twin.size = String(mkv.size);
  twin.path = remotePath(torrent.save_path, mkv.name, client);
  if (torrent.progress < 1 || mkv.progress < 1) return cannot(`still downloading (${Math.floor(torrent.progress * 100)}%)`);
  const missing = sshMissing(client);
  if (missing.length) return cannot(`the client has no SSH login (${missing.join(', ')})`);

  let ssh;
  try {
    ssh = await uploadManager.connect(sshLogin(client));
  } catch (error) {
    return cannot(`SSH: ${describeError(error)}`);
  }
  try {
    const sftp = await sftpCall<SFTPWrapper>((cb) => ssh.sftp(cb));
    const stats = await sftpCall<Stats>((cb) => sftp.stat(twin.path!, cb)).catch(() => null);
    if (!stats) return cannot(`not found over SSH at ${twin.path} (set the downloads folder as qBittorrent sees it and over SSH)`);
    if (stats.size !== mkv.size) return cannot(`the file at ${twin.path} has another size (${stats.size} bytes, ${mkv.size} in the torrent)`);
    twin.hasItalianAudio = await italianAudioOf(sftp, twin.path);
    const mismatch = italianMismatch(ourItalian, twin.hasItalianAudio);
    if (mismatch) return cannot(mismatch);
    return { ...twin, fetchable: true };
  } catch (error) {
    return cannot(`SSH: ${describeError(error)}`);
  } finally {
    ssh.end();
  }
};

/** The SSH login of a search-only client works, and its downloads folder over SSH is there (Test on the Clients page) */
export const testRemoteLogin = async (client: TorrentClient): Promise<void> => {
  const missing = sshMissing(client);
  if (missing.length) throw new Error(`missing ${missing.join(', ')}`);
  const ssh = await uploadManager.connect(sshLogin(client));
  try {
    const sftp = await sftpCall<SFTPWrapper>((cb) => ssh.sftp(cb));
    if (client.sshDir) {
      const stats = await sftpCall<Stats>((cb) => sftp.stat(client.sshDir!, cb)).catch(() => null);
      if (!stats?.isDirectory()) throw new Error(`the downloads folder ${client.sshDir} is not there`);
    }
  } finally {
    ssh.end();
  }
};

/** The twin stored on a held upload, or null */
export const parseRemoteTwin = (value: string | null | undefined): RemoteTwin | null => {
  if (!value) return null;
  try {
    const twin = JSON.parse(value) as RemoteTwin;
    return twin && typeof twin.clientId === 'string' && typeof twin.hash === 'string' ? twin : null;
  } catch {
    return null;
  }
};
