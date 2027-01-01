/** The WEB-DL films in the app (issue #237): the service with the database, TMDB, the uploads and the releases. */
import { db } from '../../services/database.js';
import { jobQueue } from '../../services/jobQueue.js';
import { releaseManager } from '../../services/release/index.js';
import { matchMovie, tmdbConfigured } from '../../services/ripper/tmdb.js';
import { mediaInfoParser } from '../../services/mediaInfo.js';
import { doviJoins } from './dovi.js';
import { planService } from './planService.js';
import { WebFilmService } from './webFilmService.js';

export const webFilms: WebFilmService = new WebFilmService(
  db.client,
  async (name) => (tmdbConfigured() ? (await matchMovie(name)).movie : null),
  {
    enqueue: (uploadId, filepath) => jobQueue.enqueueUpload({ uploadId, filepath }),
    releaseLocally: async (uploadId) => void (await releaseManager.confirmEpisode(uploadId, true)),
    read: (filepath) => mediaInfoParser.parseFile(filepath),
  },
  doviJoins,
  (tmdbId, userId) => planService.joinFilm(tmdbId, userId)
);
