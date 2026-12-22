/**
 * A season pack (issue #244): one Upload with more files, in a folder of their own on the server.
 * They are sent, released and deleted together. What each file is stays in Upload.packFiles.
 */
import { existsSync } from 'fs';
import path from 'path';
import { Upload } from '@prisma/client';
import type { MediaInfo } from '../types/index.js';
import { analyze, ReleaseAnalysis } from './release/name.js';

export interface PackFile {
  path: string; // on this machine
  name: string; // in the folder of the pack on the server: it changes with the release
  size: number;
  code: string; // S01E02
  italian: boolean; // audio or subtitles
  analysis: ReleaseAnalysis | null; // null until it is read
}

type WithPack = Partial<Pick<Upload, 'packFiles'>>;

/** The files of a pack, null for an upload of a single file. */
export const packOf = (upload: WithPack): PackFile[] | null => {
  if (!upload.packFiles) return null;
  try {
    const files = JSON.parse(upload.packFiles) as PackFile[];
    return Array.isArray(files) && files.length ? files : null;
  } catch {
    return null;
  }
};

export const packText = (files: PackFile[]) => JSON.stringify(files);

export const newPackFile = (file: { path: string; size: number; code: string }): PackFile => ({
  path: file.path,
  name: path.basename(file.path),
  size: file.size,
  code: file.code,
  italian: false,
  analysis: null,
});

export const readPackFile = (file: PackFile, media: MediaInfo): PackFile => ({
  ...file,
  italian: media.hasItalianAudio || media.hasItalianSubtitles,
  analysis: analyze(media),
});

/** The files of an upload on this machine: one, or those of its pack. */
export const localFilesOf = (upload: Pick<Upload, 'filepath'> & WithPack): string[] => packOf(upload)?.map((f) => f.path) ?? [upload.filepath];

/** The first of them no longer here, null when they all are. */
export const missingFileOf = (upload: Pick<Upload, 'filepath'> & WithPack): string | null => localFilesOf(upload).find((p) => !existsSync(p)) ?? null;
