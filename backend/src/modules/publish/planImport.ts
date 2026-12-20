/**
 * The import of the release plan from bookrr (issue #206): the plan part of the file bookrr exports
 * at GET /api/export/plan (format 1), read with the missing films (import.ts). The films are matched
 * by their id in bookrr, then by TMDB id: the import can be done again until the move, and gives the
 * same films. Their .torrent files become SourceTorrent rows (those bookrr had dropped are already
 * here, sent by bookrr); the pairs bookrr planned on this Wayfinderr are linked again, found by the
 * plan's id or by the hashes of their two torrents, never created twice.
 */
import { PrismaClient } from '@prisma/client';
import { checkExport, ImportError } from './import.js';
import { PLAN_STATUSES } from './plan.js';

type Row = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isSafeInteger(n) ? n : 0;
};
const date = (v: unknown): Date | null => {
  const t = Date.parse(str(v));
  return Number.isFinite(t) ? new Date(t) : null;
};
const nullable = (v: unknown): string | null => (v === null || v === undefined ? null : str(v));

const rows = (tables: Record<string, unknown>, name: string): Row[] => {
  const t = tables[name];
  if (t === undefined || t === null) return [];
  if (!Array.isArray(t)) throw new ImportError(`table ${name} is not a list`);
  return t.filter((r): r is Row => typeof r === 'object' && r !== null);
};

export interface PlanImportFilm {
  bookrrId: number;
  tmdbId: number;
  imdbId: number;
  title: string;
  originalTitle: string;
  releaseDate: string;
  posterPath: string;
  status: string;
  source: string;
  sourceTitle: string;
  note: string;
  releaseId: number | null;
  version: string | null;
  createdAt: Date;
  doneAt: Date | null;
  downloadedAt: Date | null;
  torrents: {
    position: number;
    hash: string;
    name: string;
    label: string;
    /** The .torrent file, null once bookrr dropped it (it is on Wayfinderr). */
    data: Buffer | null;
    /** The name in bookrr of the client it was sent to, "" if never. */
    sentClient: string;
    sentAt: Date | null;
  }[];
  /** The pair bookrr planned on Wayfinderr: its plan's id here ("" if none) and the two hashes. */
  merge: { remoteId: string; hashes: string[] } | null;
}

export interface PlanImport {
  films: PlanImportFilm[];
  best: { film: string; resolution: string; name: string; indexer: string; url: string; results: number; ranking: number; checkedAt: string }[];
  /** The name in bookrr of the client the plan sends to, "" if none. */
  sendClient: string;
}

const HASH = /^[0-9a-f]{40}$/;

/** Reads the plan out of bookrr's export; throws ImportError if it is not one. */
export const parsePlanExport = (input: unknown): PlanImport => {
  const e = checkExport(input);
  const tables = e.tables;
  const settings = (typeof e.settings === 'object' && e.settings !== null ? e.settings : {}) as Record<string, unknown>;
  const clients = new Map<number, string>();
  if (Array.isArray(e.clients)) for (const c of e.clients as Row[]) clients.set(int(c?.id), str(c?.name));

  const torrents = new Map<number, PlanImportFilm['torrents']>();
  for (const r of rows(tables, 'plan_torrents')) {
    const hash = str(r.hash).toLowerCase();
    if (!HASH.test(hash)) throw new ImportError(`a .torrent of the plan with an invalid hash: ${str(r.hash)}`);
    const position = int(r.position);
    if (position !== 1 && position !== 2) throw new ImportError(`a .torrent of the plan at position ${position}`);
    const data = str(r.data);
    const list = torrents.get(int(r.plan_id)) ?? [];
    list.push({
      position,
      hash,
      name: str(r.name),
      label: str(r.label),
      data: data && !r.dropped_at ? Buffer.from(data, 'base64') : null,
      sentClient: clients.get(int(r.sent_client_id)) ?? '',
      sentAt: date(r.sent_at),
    });
    torrents.set(int(r.plan_id), list);
  }
  const merges = new Map<number, PlanImportFilm['merge']>();
  for (const r of rows(tables, 'plan_merges')) {
    merges.set(int(r.plan_id), { remoteId: str(r.remote_id), hashes: str(r.hashes).split(',').filter((h) => HASH.test(h)) });
  }

  const films = rows(tables, 'release_plan').map((r): PlanImportFilm => {
    const bookrrId = int(r.id);
    const status = str(r.status);
    if (bookrrId <= 0 || int(r.tmdb_id) <= 0) throw new ImportError('a film of the plan without id or TMDB id');
    if (!(PLAN_STATUSES as readonly string[]).includes(status)) throw new ImportError(`a film of the plan with status ${status}`);
    return {
      bookrrId,
      tmdbId: int(r.tmdb_id),
      imdbId: int(r.imdb_id),
      title: str(r.title),
      originalTitle: str(r.original_title),
      releaseDate: str(r.release_date),
      posterPath: str(r.poster_path),
      status,
      source: str(r.source),
      sourceTitle: str(r.source_title),
      note: str(r.note),
      releaseId: int(r.release_id) || null,
      version: nullable(r.version),
      createdAt: date(r.created_at) ?? new Date(),
      doneAt: date(r.done_at),
      downloadedAt: date(r.downloaded_at),
      torrents: (torrents.get(bookrrId) ?? []).sort((a, b) => a.position - b.position),
      merge: merges.get(bookrrId) ?? null,
    };
  });
  const best = rows(tables, 'best_resolutions').map((r) => ({
    film: str(r.film),
    resolution: str(r.resolution),
    name: str(r.name),
    indexer: str(r.indexer),
    url: str(r.url),
    results: int(r.results),
    ranking: int(r.ranking),
    checkedAt: str(r.checked_at),
  }));
  for (const b of best) if (!/^(tmdb|imdb):\d+$/.test(b.film)) throw new ImportError(`a best version for an unknown film: ${b.film}`);
  const planClient = int(settings.plan_client_id);
  return { films, best, sendClient: clients.get(planClient) ?? '' };
};

export interface PlanImportDeps {
  /** Keeps a .torrent file as a SourceTorrent; its info hash. */
  addTorrent: (data: Buffer, options: { fileName: string; tmdbId: number; label: string | undefined; version: string | undefined }) => Promise<string>;
}

export interface PlanImportCounts {
  films: number;
  torrents: number;
  /** Pairs bookrr planned here, linked again. */
  merges: number;
  best: number;
  /** .torrent files bookrr no longer had and Wayfinderr does not have either: to load again. */
  missingFiles: number;
  /** The films with two .torrent files and no pair with both: their pair is planned now. */
  toPair: string[];
}

/** Writes the plan of the import: films and links replaced, the .torrent files kept. */
export const importPlan = async (prisma: PrismaClient, data: PlanImport, deps: PlanImportDeps): Promise<PlanImportCounts> => {
  const counts: PlanImportCounts = { films: 0, torrents: 0, merges: 0, best: 0, missingFiles: 0, toPair: [] };
  const clients = new Map((await prisma.torrentClient.findMany()).map((c) => [c.name.toLowerCase(), c.id]));
  const mergePlans = await prisma.mergePlan.findMany();

  for (const f of data.films) {
    const { torrents, merge, ...fields } = f;
    const existing =
      (await prisma.publishPlanEntry.findUnique({ where: { bookrrId: f.bookrrId } })) ??
      (await prisma.publishPlanEntry.findUnique({ where: { tmdbId: f.tmdbId } }));
    const entry = existing
      ? await prisma.publishPlanEntry.update({ where: { id: existing.id }, data: fields })
      : await prisma.publishPlanEntry.create({ data: fields });
    counts.films++;

    const linked: { position: number; infoHash: string }[] = [];
    for (const t of torrents) {
      let infoHash = t.hash;
      if (t.data) {
        infoHash = await deps.addTorrent(t.data, {
          fileName: `${t.name || t.hash}.torrent`,
          tmdbId: f.tmdbId,
          label: t.label || undefined,
          version: f.version ?? undefined,
        });
      } else if (!(await prisma.sourceTorrent.findUnique({ where: { infoHash: t.hash }, select: { infoHash: true } }))) {
        counts.missingFiles++;
      }
      linked.push({ position: t.position, infoHash });
      const sentClientId = clients.get(t.sentClient.toLowerCase()) ?? null;
      await prisma.publishPlanTorrent.upsert({
        where: { planId_position: { planId: entry.id, position: t.position } },
        create: { planId: entry.id, position: t.position, infoHash, sentClientId, sentAt: t.sentAt },
        update: { infoHash, sentClientId, sentAt: t.sentAt },
      });
      counts.torrents++;
    }
    await prisma.publishPlanTorrent.deleteMany({ where: { planId: entry.id, position: { notIn: torrents.map((t) => t.position) } } });

    // The pair bookrr planned here (now the plan's, issue #207): by the plan's id, else by the two hashes
    let mergePlanId = entry.mergePlanId && mergePlans.some((m) => m.id === entry.mergePlanId) ? entry.mergePlanId : null;
    if (linked.length === 2) {
      const want = linked.map((l) => l.infoHash).sort().join(',');
      const byHashes = (m: (typeof mergePlans)[number]) => [m.hashA, m.hashB].filter(Boolean).sort().join(',') === want;
      const found =
        mergePlans.find((m) => merge?.remoteId && m.id === merge.remoteId && byHashes(m)) ??
        mergePlans.find((m) => (m.origin === 'plan' || m.origin === 'bookrr') && byHashes(m)) ??
        mergePlans.find(byHashes);
      if (found) {
        mergePlanId = found.id;
        counts.merges++;
      } else {
        // None with these two files: planned by the main thread, which replaces the one still waiting
        counts.toPair.push(entry.id);
      }
    } else {
      mergePlanId = null;
    }
    if (mergePlanId !== entry.mergePlanId) await prisma.publishPlanEntry.update({ where: { id: entry.id }, data: { mergePlanId } });
  }

  for (const b of data.best) {
    await prisma.publishBestResolution.upsert({ where: { film: b.film }, create: b, update: b });
    counts.best++;
  }

  const sendClientId = clients.get(data.sendClient.toLowerCase());
  if (sendClientId) {
    const key = 'publish_plan_send';
    const row = await prisma.setting.findUnique({ where: { key } });
    let current: Record<string, unknown> = {};
    try {
      current = row ? (JSON.parse(row.value) as Record<string, unknown>) : {};
    } catch {
      current = {};
    }
    const value = JSON.stringify({ category: '', tags: [], savePath: '', always: false, ...current, clientId: sendClientId });
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
  return counts;
};
