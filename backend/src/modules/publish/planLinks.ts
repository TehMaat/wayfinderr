/**
 * What Wayfinderr has of the films of the plan (issue #213): their .torrent files, rips, uploads
 * and merges, read together in a few queries instead of some for each film, and what the others
 * have of them on the tracker.
 */
import { PrismaClient } from '@prisma/client';
import type { Group } from './gaps.js';
import type { PlanEntryWithTorrents } from './plan.js';

/** SQLite takes a limited number of values in a query. */
const CHUNK = 400;

/** Reads the rows of these values, some at a time. */
export const inChunks = async <T>(values: Iterable<string | null | undefined>, read: (some: string[]) => Promise<T[]>): Promise<T[]> => {
  const all = [...new Set([...values].filter((v): v is string => Boolean(v)))];
  const out: T[] = [];
  for (let i = 0; i < all.length; i += CHUNK) out.push(...(await read(all.slice(i, i + CHUNK))));
  return out;
};

const UPLOAD = { id: true, filename: true, releaseName: true, status: true, progress: true } as const;

/** The .torrent files (without the files themselves), their rips and uploads, and the pairs of the merge films. */
export const linkedTo = async (prisma: PrismaClient, entries: Pick<PlanEntryWithTorrents, 'torrents' | 'mergePlanId'>[]) => {
  const hashes = entries.flatMap((e) => e.torrents.map((t) => t.infoHash));
  const [sources, uploads, mergePlans] = await Promise.all([
    inChunks(hashes, (infoHash) =>
      prisma.sourceTorrent.findMany({ where: { infoHash: { in: infoHash } }, select: { infoHash: true, name: true, fileName: true, size: true, label: true } })
    ),
    // The clients write the hash in lower or upper case. Oldest first: the last one stays in the map
    inChunks(hashes, (h) =>
      prisma.upload.findMany({
        where: { torrentHash: { in: [...h, ...h.map((x) => x.toUpperCase())] } },
        select: { ...UPLOAD, torrentHash: true, createdAt: true, server: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      })
    ),
    inChunks(entries.map((e) => e.mergePlanId), (id) => prisma.mergePlan.findMany({ where: { id: { in: id } } })),
  ]);
  const [rips, pairs] = await Promise.all([
    inChunks(sources.map((s) => s.name), (downloadName) =>
      prisma.rip.findMany({
        where: { downloadName: { in: downloadName }, hidden: false },
        select: { id: true, downloadName: true, status: true, progress: true, reason: true },
        orderBy: { updatedAt: 'asc' },
      })
    ),
    inChunks(mergePlans.map((m) => m.pairId), (id) =>
      prisma.mergePair.findMany({ where: { id: { in: id } }, select: { id: true, status: true, progress: true, outputUploadId: true } })
    ),
  ]);
  const outputs = await inChunks(pairs.map((p) => p.outputUploadId), (id) => prisma.upload.findMany({ where: { id: { in: id } }, select: UPLOAD }));
  return {
    sources: new Map(sources.map((s) => [s.infoHash, s])),
    /** By download name, the last one changed. */
    rips: new Map(rips.map((r) => [r.downloadName, r])),
    /** By info hash, the last one. */
    uploads: new Map(uploads.map((u) => [u.torrentHash!.toLowerCase(), u])),
    mergePlans: new Map(mergePlans.map((m) => [m.id, m])),
    pairs: new Map(pairs.map((p) => [p.id, p])),
    outputs: new Map(outputs.map((u) => [u.id, u])),
  };
};
export type Linked = Awaited<ReturnType<typeof linkedTo>>;

/** The qualities of the torrents of others in these groups, by TMDB id of the film, each once ("" when unknown), in the order found. */
export const othersOf = (groups: Pick<Group, 'units'>[]): Map<number, string[]> => {
  const out = new Map<number, Set<string>>();
  for (const g of groups) {
    for (const u of g.units ?? []) {
      if (!u.tmdbId) continue;
      for (const v of u.versions ?? []) {
        if (v.mine) continue;
        const of = out.get(u.tmdbId) ?? new Set();
        out.set(u.tmdbId, of);
        of.add(v.quality || v.q?.label || '');
      }
    }
  }
  return new Map([...out].map(([id, q]) => [id, [...q]]));
};
