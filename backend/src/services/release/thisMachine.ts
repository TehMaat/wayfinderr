/**
 * This machine as one a release can be made on (issue #285). With one folder mounted for everything
 * the film is already here: no SSH, its files are moved on the disk. The release service
 * (index.ts) works on a server through an SSH connection and its SFTP channel; this gives it the few
 * calls of theirs it uses, on the local files, so that a release here follows the same steps.
 * What it changes goes through `releaseFiles` (localFiles.ts).
 */
import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import type { Client as SSHClient, SFTPWrapper } from 'ssh2';
import { releaseFiles } from '../localFiles.js';

type Callback<T = unknown> = (error: (Error & { code?: string | number }) | null, result?: T) => void;

const NO_SUCH_FILE = 2; // SFTP's own code, which the release service looks for

const answered = <T>(work: Promise<T>, cb: Callback<T>) => {
  work.then(
    (result) => cb(null, result),
    (error: NodeJS.ErrnoException) => cb(error.code === 'ENOENT' ? Object.assign(new Error(error.message), { code: NO_SUCH_FILE }) : error)
  );
};

const files = (home: string) => ({
  realpath: (_: string, cb: Callback<string>) => cb(null, home),
  stat: (file: string, cb: Callback) =>
    // SFTP counts the times in seconds
    answered(fs.promises.stat(file).then((s) => ({ mode: s.mode, size: s.size, uid: s.uid, gid: s.gid, atime: s.atimeMs / 1000, mtime: s.mtimeMs / 1000 })), cb),
  readdir: (dir: string, cb: Callback) =>
    answered(
      fs.promises
        .readdir(dir, { withFileTypes: true })
        .then((entries) => entries.map((e) => ({ filename: e.name, longname: e.name, attrs: { mode: e.isDirectory() ? 0o040755 : 0o100644 } }))),
      cb
    ),
  readFile: (file: string, cb: Callback<Buffer>) => answered(fs.promises.readFile(file), cb),
  open: (file: string, _mode: 'r', cb: Callback<fs.promises.FileHandle>) => answered(fs.promises.open(file, 'r'), cb),
  read: (handle: fs.promises.FileHandle, buffer: Buffer, offset: number, length: number, position: number, cb: Callback<number>) =>
    answered(handle.read(buffer, offset, length, position).then((r) => r.bytesRead), cb),
  close: (handle: fs.promises.FileHandle, cb: Callback<void>) => answered(handle.close(), cb),
  rename: (from: string, to: string, cb: Callback<void>) => answered(releaseFiles.rename(from, to), cb),
  unlink: (file: string, cb: Callback<void>) => answered(releaseFiles.unlink(file), cb),
  rmdir: (dir: string, cb: Callback<void>) => answered(releaseFiles.rmdir(dir), cb),
  mkdir: (dir: string, cb: Callback<void>) => answered(releaseFiles.mkdir(dir), cb),
});

/** find and ffprobe, as they run on a server. */
const shell = () =>
  Object.assign(new EventEmitter(), {
    exec: (command: string, cb: (error: Error | undefined, stream: EventEmitter & { stderr: EventEmitter }) => void) => {
      const child = spawn('sh', ['-c', command], { stdio: ['ignore', 'pipe', 'pipe'] });
      const stream = Object.assign(new EventEmitter(), { stderr: child.stderr as EventEmitter });
      child.stdout.on('data', (data) => stream.emit('data', data));
      child.on('error', () => stream.emit('close', 127));
      child.on('close', (code) => stream.emit('close', code));
      cb(undefined, stream);
    },
    end: () => undefined,
  });

/** What a connection to a server gives, on this machine. `home`: where ITTUP keeps its things. */
export const connectHere = (home: string): { ssh: SSHClient; sftp: SFTPWrapper; home: string } => ({
  ssh: shell() as unknown as SSHClient,
  sftp: files(home) as unknown as SFTPWrapper,
  home,
});
