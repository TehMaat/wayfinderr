/**
 * The missing films as the page lists them (issue #213): a collection with how each part stands,
 * without the torrents of every part, which are most of its size. Those of a part are asked for
 * when it is opened (see partTorrents).
 */
import { Cell, Group, Part, Ref, Row, STATUS_OK, SeasonsBy, Unit, Version } from './gaps.js';
import { seasonsToAccept } from './marks.js';

/** What the line of a part says of a torrent. */
export type TorrentLine = Pick<Ref, 'id' | 'quality' | 'group' | 'mine'>;

export interface GroupView extends Omit<Group, 'units' | 'rows' | 'parts'> {
  /** torrents: how many hold the part. */
  units: (Omit<Unit, 'versions'> & { torrents: number })[];
  rows: (Omit<Row, 'cells'> & { cells: Omit<Cell, 'torrents'>[] })[];
  /** acceptedTorrent: the one of others the user accepted, null without. */
  parts: (Omit<Part, 'best'> & { best: TorrentLine | null; acceptedTorrent: TorrentLine | null })[] | null;
}

/** The torrents of a part: every one that holds it, best first, and those of its cell in each quality row (by the row's key). */
export interface PartTorrents {
  versions: (Version & ToAccept)[];
  cells: Record<string, (Ref & ToAccept)[]>;
}

interface ToAccept {
  /** In a series of a list of series: the seasons accepting it is for, those it holds and the user does not have (issue #266). */
  toAccept?: number[];
}

/** The seasons of a series, only once a torrent is accepted for some: the lines say nothing of them before. */
const withAccepted = (by: SeasonsBy | undefined) => (by?.accepted.length ? by : undefined);

const lineOf = (v: Version | null | undefined): TorrentLine | null =>
  v ? { id: v.id, quality: v.quality || v.q.label, group: v.group, mine: v.mine } : null;

/** A group with the user's choices applied (see apply), without its torrents. */
export const groupView = (g: Group): GroupView => {
  const units = new Map(g.units.map((u) => [u.number, u]));
  return {
    ...g,
    units: g.units.map(({ versions, ...u }) => ({ ...u, torrents: versions.length })),
    rows: g.rows.map((r) => ({ ...r, cells: r.cells.map(({ torrents: _, ...c }) => ({ ...c, seasonsBy: withAccepted(c.seasonsBy) })) })),
    parts:
      g.parts?.map((p) => ({
        ...p,
        seasonsBy: withAccepted(p.seasonsBy),
        best: lineOf(p.best),
        acceptedTorrent: p.accepted ? lineOf(units.get(p.unit)?.versions.find((v) => v.id === p.accepted)) : null,
      })) ?? null,
    // The uploads it was made of are shown only when it cannot be checked
    mine: g.status === STATUS_OK ? [] : g.mine,
  };
};

/** The torrents of a part (its number) of a group with the user's choices applied; null for a part not there. */
export const partTorrents = (g: Group, unit: number): PartTorrents | null => {
  const u = g.units.find((x) => x.number === unit);
  if (!u) return null;
  const out = <T extends Ref>(refs: T[], quality: string): (T & ToAccept)[] =>
    u.seasons ? refs.map((r) => ({ ...r, toAccept: r.mine ? [] : seasonsToAccept(g, u.id, quality, r.id) })) : refs;
  return {
    versions: out(u.versions, ''),
    cells: Object.fromEntries(g.rows.map((r) => [r.quality.key, out(r.cells.find((c) => c.unit === unit)?.torrents ?? [], r.quality.key)])),
  };
};
