/**
 * The user's choices on the missing films and series as the browser sends them (issue #265),
 * checked before they are saved or removed, and the seasons a torrent is accepted for (issue #266).
 */
import { ACTION_ACCEPT, ACTION_COMPLETE, ACTION_HIDE, ACTION_IGNORE, ACTION_THRESHOLD, GapMark, Group, seasonsHeld } from './gaps.js';

/** The choice cannot be read: the message is for the user. */
export class MarkError extends Error {}

export type MarkRequest = Omit<GapMark, 'createdAt' | 'season'> & { threshold?: unknown };

/**
 * Reads a choice to save or, with removing, to remove: that one is found by its part, and the
 * torrent accepted is needed only to leave those of the other seasons. Throws MarkError.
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

/** A season with the torrent accepted for it. */
export interface SeasonTorrent {
  season: number;
  torrent: number;
}

/** The seasons a torrent would be accepted for: those out it holds whole and the user does not have, in the minimum quality or in that of a row. */
export const seasonsToAccept = (g: Group, unit: number, quality: string, torrent: number): number[] => {
  const u = g.units.find((x) => x.id === unit);
  const v = u?.versions.find((x) => x.id === torrent);
  if (!u || !v) return [];
  const by =
    quality === ''
      ? g.parts?.find((p) => p.unit === u.number)?.seasonsBy
      : g.rows.find((r) => r.quality.key === quality)?.cells.find((c) => c.unit === u.number)?.seasonsBy;
  return seasonsHeld(u, v).filter((n) => !by?.mine.includes(n));
};

/**
 * The seasons a choice to accept a torrent changes, for a series of a list of series; undefined for
 * the parts accepted whole. marks are those of the group (g, with them applied): a torrent accepted
 * for the whole series, as before issue #266, stays on the seasons it holds. Throws MarkError.
 */
export const seasonMarks = (g: Group, m: MarkRequest, marks: GapMark[]): SeasonTorrent[] | undefined => {
  if (m.action !== ACTION_ACCEPT || !g.units.find((u) => u.id === m.unit)?.seasons) return undefined;
  const seasons = seasonsToAccept(g, m.unit, m.quality, m.torrent);
  if (!seasons.length) throw new MarkError('this torrent holds no whole season you do not have');
  const whole = marks.find((x) => x.action === ACTION_ACCEPT && x.unit === m.unit && x.quality === m.quality && !x.season);
  const out = new Map<number, number>();
  if (whole) for (const n of seasonsToAccept(g, m.unit, m.quality, whole.torrent)) out.set(n, whole.torrent);
  for (const n of seasons) out.set(n, m.torrent);
  return [...out].map(([season, torrent]) => ({ season, torrent }));
};
