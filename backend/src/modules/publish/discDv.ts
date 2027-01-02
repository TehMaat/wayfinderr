/** The Dolby Vision of a WEB-DL into the UHD of a disc, in the app (issue #272): with the uploads, the merges and TMDB. */
import { existsSync } from 'node:fs';
import { config } from '../../config/index.js';
import logger from '../../config/logger.js';
import { db } from '../../services/database.js';
import { rm } from '../../services/localFiles.js';
import { mediaInfoParser } from '../../services/mediaInfo.js';
import { fileIdentity } from '../../services/merge/hold.js';
import { mergeActive } from '../../services/merge/index.js';
import { inputFileState, mergePairs } from '../../services/merge/pairs.js';
import { filmReady } from '../../services/release/destination.js';
import { fileOfUpload } from '../../services/seeding.js';
import type { Upload } from '@prisma/client';
import { DiscDvService } from './discDvService.js';
import { doviJoins } from './dovi.js';

/** The film of an upload: the one of the plan its .torrent is of, of its rip, or of its merge; else by its name. */
const filmOf = async (upload: Upload): Promise<number | null> => {
  if (upload.torrentHash) {
    const torrent = await db.client.publishPlanTorrent.findFirst({ where: { infoHash: upload.torrentHash.toLowerCase() }, select: { plan: { select: { tmdbId: true } } } });
    if (torrent) return torrent.plan.tmdbId;
  }
  for (const pair of await db.getMergePairsByOutputUpload(upload.id)) {
    const plan = await db.getMergePlanByPairId(pair.id);
    if (plan?.tmdbId) return plan.tmdbId;
    for (const id of [pair.uploadAId, pair.uploadBId]) {
      const input = await db.getUploadById(id);
      const film = input && (await filmOf(input));
      if (film) return film;
    }
  }
  return (await fileIdentity(upload.filepath, await db.getRipByOutputFile(upload.filepath))).filmId;
};

export const discDv = new DiscDvService(db.client, doviJoins, {
  fileOf: (upload) => fileOfUpload(upload)?.path ?? null,
  read: (filepath) => mediaInfoParser.parseFile(filepath),
  filmOf,
  nameOf: (upload, file) => mergePairs.filmName([{ file, uploadPath: upload.filepath }]),
  outputDir: () => config.MERGE.OUTPUT_DIR || config.WATCH_DIR,
  needsMerge: (upload) => mergeActive() && !upload.hasItalianAudio,
  inMerge: async (uploadId) =>
    (await db.getMergePairsOfUpload(uploadId)).some((p) => p.status !== 'MERGED') || (await db.getMergePlansOfUpload(uploadId)).some((p) => p.status !== 'PAIRED'),
  cleanUp: async (uploads, files, output) => {
    if ((await mergePairs.getInputsAfter()) !== 'delete') return [];
    const deleted: string[] = [];
    for (const [i, upload] of uploads.entries()) {
      // As after a merge: never one that seeds, or that is in the downloads
      if (inputFileState({ file: files[i], deletedAt: null, upload, outputPath: output, exists: existsSync(files[i]) }) !== 'present') continue;
      await rm(files[i], { force: true });
      logger.info({ uploadId: upload.id, filepath: files[i] }, 'File joined for Dolby Vision 8.1 deleted');
      deleted.push(upload.id);
    }
    return deleted;
  },
  ready: async (uploadId, filepath) => {
    if (!(await mergePairs.holdMergedFile(uploadId))) await filmReady.send(uploadId, filepath);
  },
});
