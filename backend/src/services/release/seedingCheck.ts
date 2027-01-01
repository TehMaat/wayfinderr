/**
 * Whether a torrent just uploaded is seeding in its client (issue #285). ITTUP adds it by itself and
 * only prints a warning when it cannot: a release nobody seeds would otherwise go unnoticed.
 */
import { setTimeout as sleep } from 'timers/promises';
import logger from '../../config/logger.js';
import { describeError, QbitClient, QbitTorrent } from '../qbittorrent.js';

/**
 * OK; MISSING: not in the client; NO_FILES: there, but the client does not find its files;
 * STOPPED: there, stopped; UNKNOWN: the client did not answer.
 */
export type SeedingState = 'OK' | 'MISSING' | 'NO_FILES' | 'STOPPED' | 'UNKNOWN';

const ATTEMPTS = 5;
/** Between one look and the next; shorter in the tests. */
export const SEEDING_WAIT = { ms: 3000 };

/** What a torrent says of itself; null: too early to tell (it is being checked). */
export const stateOf = (torrent: Pick<QbitTorrent, 'state' | 'progress'> | null): SeedingState | null => {
  if (!torrent) return 'MISSING';
  if (/^(checking|moving|allocating)/i.test(torrent.state)) return null;
  // Downloading what is already here: it looks for the files somewhere else
  if (torrent.state === 'missingFiles' || torrent.state === 'error' || torrent.progress < 1) return 'NO_FILES';
  return /^(paused|stopped)/i.test(torrent.state) ? 'STOPPED' : 'OK';
};

export const seedingOf = async (client: Pick<QbitClient, 'getTorrent'>, hash: string, attempts = ATTEMPTS, waitMs = SEEDING_WAIT.ms): Promise<SeedingState> => {
  let last: SeedingState = 'UNKNOWN';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await sleep(waitMs);
    try {
      const state = stateOf(await client.getTorrent(hash.toLowerCase()));
      if (state === 'OK') return state;
      // Still being checked after all the attempts: it is there, with its files
      last = state ?? 'OK';
    } catch (error) {
      last = 'UNKNOWN';
      logger.warn({ hash, error: describeError(error) }, 'Cannot ask the client about a release');
    }
  }
  return last;
};
