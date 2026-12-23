/**
 * Where the publishing module keeps the missing films (issue #205): the results of the checks,
 * the user's choices and the lists they follow (the PublishGap* tables), and the options in the
 * Setting table under "publish_" keys. Ported from bookrr's store/gaps.go, gapmarks.go and
 * gaplists.go. The checks run in a worker thread with a client of their own, so the store takes the
 * client it is given.
 */
import { PrismaClient } from '@prisma/client';
import { GapMark, GapPrefs, NO_PREFS } from './gaps.js';
import type { SeasonTorrent } from './marks.js';

/** The result of a check of one collection, as JSON. */
export interface StoredGroup {
  key: string;
  title: string;
  missing: number;
  data: string;
  checkedAt: string;
}

/** What a list is followed as (issue #229): a list of films or of series. */
export type MediaType = 'movie' | 'show';
export const MEDIA_TYPES: MediaType[] = ['movie', 'show'];
export const isMediaType = (v: unknown): v is MediaType => MEDIA_TYPES.includes(v as MediaType);

/** A collection the user follows beyond the sagas: a list of films, or of series, on MDBList. */
export interface GapList {
  id: number;
  source: string;
  path: string;
  /** What the list is followed as; a list with both can be followed once per kind. */
  mediatype: string;
  title: string;
  createdAt: string;
}

/**
 * The key of a list's results and choices: "mdblist:user/slug", the same if it is removed and added
 * again. A list followed both ways has the same key in the two kinds of check (films, series).
 */
export const listKey = (l: Pick<GapList, 'source' | 'path'>) => `${l.source}:${l.path}`;

export class ListExistsError extends Error {
  constructor() {
    super('collection already followed');
  }
}

/** Now, as RFC 3339 without milliseconds (as bookrr writes it). */
export const nowIso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** What a choice is on. */
export type MarkId = Pick<GapMark, 'kind' | 'group' | 'action' | 'quality' | 'unit'>;

export interface GapStore {
  /** Replaces every result of this kind with those of a complete check, and records when it ended. */
  saveGapGroups(kind: string, groups: StoredGroup[], at: string): Promise<void>;
  /** The results of this kind by title. */
  gapGroups(kind: string): Promise<StoredGroup[]>;
  gapGroup(kind: string, key: string): Promise<StoredGroup | null>;
  /** When the last complete check of this kind ended. */
  gapsCheckedAt(kind: string): Promise<string | null>;
  gapPrefs(kind: string): Promise<GapPrefs>;
  saveGapPrefs(kind: string, p: GapPrefs): Promise<void>;
  gapMarks(kind: string): Promise<GapMark[]>;
  /**
   * Stores a choice, replacing the same one. Accepting a torrent for a part and ignoring it exclude
   * each other. With seasons, each takes the torrent accepted for it (issue #266), in place of one
   * accepted for the whole part; those accepted for the other seasons stay.
   */
  setGapMark(m: MarkId & Pick<GapMark, 'torrent' | 'value'>, seasons?: SeasonTorrent[]): Promise<void>;
  /** Removes a choice, for every season; with a torrent only where that one was accepted. Removing one that is not there is fine. */
  deleteGapMark(m: MarkId & { torrent?: number }): Promise<void>;
  /** The release groups the user does not want, for every kind of check. */
  bannedGroups(): Promise<string[]>;
  saveBannedGroups(groups: string[]): Promise<void>;
  /** The lists by title. */
  gapLists(): Promise<GapList[]>;
  /** Adds a list; ListExistsError if it is there already as the same kind. */
  addGapList(l: Pick<GapList, 'source' | 'path' | 'title'> & { mediatype?: string }): Promise<GapList>;
  /** Removes a list with its results and the user's choices on it (in the kind of check kindOf gives); null if not there. */
  deleteGapList(id: number, kindOf: (l: GapList) => string): Promise<GapList | null>;
}

const byTitle = <T extends { title: string }>(a: T, b: T, tie: (a: T, b: T) => number) => {
  const x = a.title.toLowerCase();
  const y = b.title.toLowerCase();
  return x < y ? -1 : x > y ? 1 : tie(a, b);
};

const checkedKey = (kind: string) => `publish_gaps_${kind}_checked_at`;
const prefKey = (kind: string, name: string) => `publish_gaps_${kind}_${name}`;
const BANNED_KEY = 'publish_gaps_banned_groups';
const OTHER_ACTION: Record<string, string> = { accept: 'ignore', ignore: 'accept' };

const prefsFrom = (kind: string, values: Map<string, string>): GapPrefs => ({
  type: values.get(prefKey(kind, 'min_type')) ?? '',
  resolution: values.get(prefKey(kind, 'min_resolution')) ?? '',
  lang: values.get(prefKey(kind, 'lang')) ?? '',
  othersCount: values.get(prefKey(kind, 'others_count')) === '1',
});

const prefsTo = (kind: string, p: GapPrefs): [string, string][] => [
  [prefKey(kind, 'min_type'), p.type],
  [prefKey(kind, 'min_resolution'), p.resolution],
  [prefKey(kind, 'lang'), p.lang],
  [prefKey(kind, 'others_count'), p.othersCount ? '1' : '0'],
];

const parseBanned = (v: string | undefined): string[] => {
  if (!v) return [];
  try {
    const out = JSON.parse(v);
    return Array.isArray(out) ? out.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
};

export class PrismaGapStore implements GapStore {
  constructor(private prisma: PrismaClient) {}

  private setting(key: string, value: string) {
    return this.prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }

  async saveGapGroups(kind: string, groups: StoredGroup[], at: string) {
    await this.prisma.$transaction([
      this.prisma.publishGapGroup.deleteMany({ where: { kind } }),
      ...groups.map((g) =>
        this.prisma.publishGapGroup.create({
          data: { kind, key: g.key, title: g.title, missing: g.missing, data: g.data, checkedAt: g.checkedAt || at },
        })
      ),
      this.setting(checkedKey(kind), at),
    ]);
  }

  async gapGroups(kind: string) {
    const rows = await this.prisma.publishGapGroup.findMany({ where: { kind } });
    return rows.map(({ kind: _, ...g }) => g).sort((a, b) => byTitle(a, b, (x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)));
  }

  async gapGroup(kind: string, key: string) {
    const g = await this.prisma.publishGapGroup.findUnique({ where: { kind_key: { kind, key } } });
    if (!g) return null;
    const { kind: _, ...rest } = g;
    return rest;
  }

  async gapsCheckedAt(kind: string) {
    const s = await this.prisma.setting.findUnique({ where: { key: checkedKey(kind) } });
    return s?.value || null;
  }

  async gapPrefs(kind: string) {
    const rows = await this.prisma.setting.findMany({ where: { key: { startsWith: prefKey(kind, '') } } });
    return prefsFrom(kind, new Map(rows.map((r) => [r.key, r.value])));
  }

  async saveGapPrefs(kind: string, p: GapPrefs) {
    await this.prisma.$transaction(prefsTo(kind, p).map(([k, v]) => this.setting(k, v)));
  }

  async gapMarks(kind: string): Promise<GapMark[]> {
    const rows = await this.prisma.publishGapMark.findMany({
      where: { kind },
      orderBy: [{ groupKey: 'asc' }, { action: 'asc' }, { quality: 'asc' }, { unit: 'asc' }, { season: 'asc' }],
    });
    return rows.map(({ groupKey, ...m }) => ({ ...m, group: groupKey }));
  }

  async setGapMark(m: MarkId & Pick<GapMark, 'torrent' | 'value'>, seasons?: SeasonTorrent[]) {
    const id = { kind: m.kind, groupKey: m.group, action: m.action, quality: m.quality, unit: m.unit };
    const other = OTHER_ACTION[m.action];
    const createdAt = nowIso();
    const marks = seasons ?? [{ season: 0, torrent: m.torrent }];
    await this.prisma.$transaction([
      ...(other ? [this.prisma.publishGapMark.deleteMany({ where: { ...id, action: other } })] : []),
      this.prisma.publishGapMark.deleteMany({ where: { ...id, season: { in: [0, ...marks.map((x) => x.season)] } } }),
      this.prisma.publishGapMark.createMany({ data: marks.map((x) => ({ ...id, ...x, value: m.value, createdAt })) }),
    ]);
  }

  async deleteGapMark(m: MarkId & { torrent?: number }) {
    await this.prisma.publishGapMark.deleteMany({
      where: { kind: m.kind, groupKey: m.group, action: m.action, quality: m.quality, unit: m.unit, ...(m.torrent ? { torrent: m.torrent } : {}) },
    });
  }

  async bannedGroups() {
    const s = await this.prisma.setting.findUnique({ where: { key: BANNED_KEY } });
    return parseBanned(s?.value);
  }

  async saveBannedGroups(groups: string[]) {
    await this.setting(BANNED_KEY, JSON.stringify(groups));
  }

  async gapLists() {
    const rows = await this.prisma.publishGapList.findMany();
    return rows.sort((a, b) => byTitle(a, b, (x, y) => x.id - y.id));
  }

  async addGapList(l: Pick<GapList, 'source' | 'path' | 'title'> & { mediatype?: string }) {
    try {
      return await this.prisma.publishGapList.create({
        data: { source: l.source, path: l.path, mediatype: l.mediatype || 'movie', title: l.title, createdAt: nowIso() },
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ListExistsError();
      throw err;
    }
  }

  async deleteGapList(id: number, kindOf: (l: GapList) => string) {
    return this.prisma.$transaction(async (tx) => {
      const l = await tx.publishGapList.findUnique({ where: { id } });
      if (!l) return null;
      const kind = kindOf(l);
      await tx.publishGapList.delete({ where: { id } });
      await tx.publishGapGroup.deleteMany({ where: { kind, key: listKey(l) } });
      await tx.publishGapMark.deleteMany({ where: { kind, groupKey: listKey(l) } });
      return l;
    });
  }
}

/** The same in memory: for the tests. */
export class MemoryGapStore implements GapStore {
  groups = new Map<string, Map<string, StoredGroup>>();
  settings = new Map<string, string>();
  marks: GapMark[] = [];
  lists: GapList[] = [];
  private nextId = 1;

  async saveGapGroups(kind: string, groups: StoredGroup[], at: string) {
    this.groups.set(kind, new Map(groups.map((g) => [g.key, { ...g, checkedAt: g.checkedAt || at }])));
    this.settings.set(checkedKey(kind), at);
  }

  async gapGroups(kind: string) {
    return [...(this.groups.get(kind)?.values() ?? [])].sort((a, b) => byTitle(a, b, (x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)));
  }

  async gapGroup(kind: string, key: string) {
    return this.groups.get(kind)?.get(key) ?? null;
  }

  async gapsCheckedAt(kind: string) {
    return this.settings.get(checkedKey(kind)) || null;
  }

  async gapPrefs(kind: string) {
    return this.settings.has(prefKey(kind, 'others_count')) ? prefsFrom(kind, this.settings) : { ...NO_PREFS };
  }

  async saveGapPrefs(kind: string, p: GapPrefs) {
    for (const [k, v] of prefsTo(kind, p)) this.settings.set(k, v);
  }

  async gapMarks(kind: string) {
    return this.marks.filter((m) => m.kind === kind).map((m) => ({ ...m }));
  }

  private same = (a: MarkId, b: MarkId) =>
    a.kind === b.kind && a.group === b.group && a.action === b.action && a.quality === b.quality && a.unit === b.unit;

  async setGapMark(m: MarkId & Pick<GapMark, 'torrent' | 'value'>, seasons?: SeasonTorrent[]) {
    const other = OTHER_ACTION[m.action];
    const marks = seasons ?? [{ season: 0, torrent: m.torrent }];
    const replaced = new Set([0, ...marks.map((x) => x.season)]);
    this.marks = this.marks.filter((x) => !(this.same(x, m) && replaced.has(x.season)) && !(other && this.same(x, { ...m, action: other })));
    const { kind, group, action, quality, unit, value } = m;
    for (const x of marks) this.marks.push({ kind, group, action, quality, unit, value, ...x, createdAt: nowIso() });
  }

  async deleteGapMark(m: MarkId & { torrent?: number }) {
    this.marks = this.marks.filter((x) => !(this.same(x, m) && (!m.torrent || x.torrent === m.torrent)));
  }

  async bannedGroups() {
    return parseBanned(this.settings.get(BANNED_KEY));
  }

  async saveBannedGroups(groups: string[]) {
    this.settings.set(BANNED_KEY, JSON.stringify(groups));
  }

  async gapLists() {
    return [...this.lists].sort((a, b) => byTitle(a, b, (x, y) => x.id - y.id));
  }

  async addGapList(l: Pick<GapList, 'source' | 'path' | 'title'> & { mediatype?: string }) {
    const mediatype = l.mediatype || 'movie';
    if (this.lists.some((x) => x.source === l.source && x.path === l.path && x.mediatype === mediatype)) throw new ListExistsError();
    const out = { id: this.nextId++, source: l.source, path: l.path, mediatype, title: l.title, createdAt: nowIso() };
    this.lists.push(out);
    return out;
  }

  async deleteGapList(id: number, kindOf: (l: GapList) => string) {
    const l = this.lists.find((x) => x.id === id);
    if (!l) return null;
    const kind = kindOf(l);
    this.lists = this.lists.filter((x) => x.id !== id);
    this.groups.get(kind)?.delete(listKey(l));
    this.marks = this.marks.filter((m) => !(m.kind === kind && m.group === listKey(l)));
    return l;
  }
}
