/**
 * The user's choices on the missing films and series as the browser sends them (issue #265),
 * checked before they are saved or removed.
 */
import { ACTION_ACCEPT, ACTION_COMPLETE, ACTION_HIDE, ACTION_IGNORE, ACTION_THRESHOLD, GapMark } from './gaps.js';

/** The choice cannot be read: the message is for the user. */
export class MarkError extends Error {}

export type MarkRequest = Omit<GapMark, 'createdAt'> & { threshold?: unknown };

/**
 * Reads a choice to save or, with removing, to remove: that one is found by its part, so the
 * torrent accepted is not needed. Throws MarkError.
 */
export const readMark = (body: unknown, kind: string, { removing = false } = {}): MarkRequest => {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? v : 0);
  const m = { kind, group: String(b.group ?? ''), action: String(b.action ?? ''), quality: String(b.quality ?? ''), unit: num(b.unit), torrent: num(b.torrent), value: '', threshold: b.threshold };
  if (!m.group) throw new MarkError('no series, saga or collection given');
  switch (m.action) {
    case ACTION_HIDE:
      [m.unit, m.torrent] = [0, 0];
      break;
    case ACTION_COMPLETE:
      [m.quality, m.unit, m.torrent] = ['', 0, 0];
      break;
    case ACTION_THRESHOLD:
      [m.quality, m.torrent] = ['', 0];
      break;
    case ACTION_ACCEPT:
      if (removing) {
        if (m.unit === 0) throw new MarkError('give the part of the torrent accepted');
      } else if (m.unit === 0 || m.torrent === 0) throw new MarkError('give the part and the torrent to accept');
      break;
    case ACTION_IGNORE:
      m.torrent = 0;
      if (m.unit === 0) throw new MarkError('give the part to ignore');
      break;
    default:
      throw new MarkError(`unknown action: ${m.action}`);
  }
  return m;
};
