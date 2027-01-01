/**
 * The series of the plan in the app (issue #236): the service with the database, TMDB, the uploads
 * and the releases, and the watcher of the folder their episodes arrive in.
 */
import path from 'path';
import { config } from '../../config/index.js';
import { db } from '../../services/database.js';
import { FileWatcher } from '../../services/fileWatcher.js';
import { jobQueue } from '../../services/jobQueue.js';
import { mediaInfoParser } from '../../services/mediaInfo.js';
import { packOf, packText, readPackFile } from '../../services/pack.js';
import { releaseManager } from '../../services/release/index.js';
import type { MediaInfo } from '../../types/index.js';
import { doviJoins } from './dovi.js';
import { PlanError } from './plan.js';
import { SeriesService } from './seriesService.js';
import { TmdbClient } from './tmdb.js';

const NO_KEY = 'A TMDB key is needed (TMDB_API_KEY) to add series';

/** Whether a folder is the other one or inside it. */
const within = (dir: string, parent: string) => !path.relative(path.resolve(parent), path.resolve(dir)).startsWith('..');

/** Why a folder cannot be the one of the series, "" when it can: its files would be taken for films too. */
export const folderProblem = (series: string, watch: string): string => {
  if (!series) return 'the folder of the series is not set (SERIES_WATCH_DIR)';
  if (within(series, watch) || within(watch, series)) return `the folder of the series (${series}) and the one of the films (${watch}) must be apart`;
  return '';
};

export const seriesProblem = () => folderProblem(config.SERIES.WATCH_DIR, config.WATCH_DIR);

/** Why series cannot be added, "" when they can. */
export const seriesDisabled = () => (config.RIP.TMDB_API_KEY ? '' : NO_KEY);

export const seriesService: SeriesService = new SeriesService(
  db.client,
  () => {
    if (!config.RIP.TMDB_API_KEY) throw new PlanError(NO_KEY, 400);
    return new TmdbClient(config.RIP.TMDB_API_KEY, config.RIP.TMDB_API_URL, config.RIP.TMDB_LANGUAGE);
  },
  {
    async read(uploadId, { filepath, filename }) {
      const row = await db.getUploadById(uploadId);
      const pack = row && packOf(row);
      if (pack) {
        // Every file: each has its name, and the rule of the server on the Italian audio is for all
        const medias: MediaInfo[] = [];
        for (const file of pack) medias.push(await mediaInfoParser.parseFile(file.path));
        const files = pack.map((file, i) => readPackFile(file, medias[i]));
        const upload = await db.updateUpload(uploadId, {
          packFiles: packText(files),
          mediaInfo: JSON.stringify(medias[0]),
          hasItalianAudio: medias.every((m) => m.hasItalianAudio),
          hasItalianSubtitles: files.every((f) => f.italian),
        });
        seriesService.emit('detected', { uploadId, filename: upload.filename, mediaInfo: medias[0], size: upload.size.toString() });
        return;
      }
      const media = await mediaInfoParser.parseFile(filepath);
      const upload = await db.updateUpload(uploadId, {
        mediaInfo: JSON.stringify(media),
        hasItalianAudio: media.hasItalianAudio,
        hasItalianSubtitles: media.hasItalianSubtitles,
      });
      seriesService.emit('detected', { uploadId, filename, mediaInfo: media, size: upload.size.toString() });
    },
    enqueue: (uploadId, filepath) => jobQueue.enqueueUpload({ uploadId, filepath }),
    releaseLocally: async (uploadId) => void (await releaseManager.confirmEpisode(uploadId, true)),
    hdrOf: async (filepath) => (await mediaInfoParser.parseFile(filepath)).videoTracks?.[0]?.hdr ?? '',
  },
  doviJoins
);

/** The files already in the folder are read too: an episode still found after a restart. Null when off. */
export const seriesWatcher = config.PUBLISH.ENABLED && !seriesProblem() ? new FileWatcher(() => config.SERIES.WATCH_DIR, { existing: true }) : null;
