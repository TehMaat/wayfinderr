/**
 * What the worker thread keeps for the plan (issue #206), read by the main thread: the user's
 * uploads on the tracker as last read (with the last error, when the tracker did not answer), the best releases found with Prowlarr, and the last search of the full discs.
 */
import { PrismaClient } from '@prisma/client';
import type { BestResolution, Disc } from './best.js';
import type { TrackerUpload } from './unit3d.js';
import type { FinderStore } from './finder.js';
import { PLAN_DOING, PLAN_TODO } from './plan.js';

const TRACKER_KEY = 'publish_tracker_uploads';

/** The user's uploads as last read from the tracker. */
export interface TrackerSnapshot {
  /** When the tracker last answered, null never. */
  readAt: string | null;
  uploads: TrackerUpload[];
  /** Why the last read failed, "" when it did not. */
  error: string;
  errorAt: string | null;
}

const EMPTY: TrackerSnapshot = { readAt: null, uploads: [], error: '', errorAt: null };

export const readTracker = async (prisma: PrismaClient): Promise<TrackerSnapshot> => {
  const row = await prisma.setting.findUnique({ where: { key: TRACKER_KEY } });
  if (!row) return EMPTY;
  try {
    return { ...EMPTY, ...(JSON.parse(row.value) as Partial<TrackerSnapshot>) };
  } catch {
    return EMPTY;
  }
};

const writeTracker = (prisma: PrismaClient, s: TrackerSnapshot) => {
  const value = JSON.stringify(s);
  return prisma.setting.upsert({ where: { key: TRACKER_KEY }, create: { key: TRACKER_KEY, value }, update: { value } });
};

export const saveTracker = (prisma: PrismaClient, uploads: TrackerUpload[], at = new Date()) =>
  writeTracker(prisma, { readAt: at.toISOString(), uploads, error: '', errorAt: null });

/** The tracker did not answer: the last uploads stay, with why. */
export const saveTrackerError = async (prisma: PrismaClient, error: string, at = new Date()) =>
  writeTracker(prisma, { ...(await readTracker(prisma)), error, errorAt: at.toISOString() });

export const toBest = (r: {
  film: string; resolution: string; type: string; name: string; indexer: string; url: string; seeders: number; results: number; ranking: number; checkedAt: string; title: string;
}): BestResolution => ({ ...r });

export const bestResolutions = async (prisma: PrismaClient): Promise<Map<string, BestResolution>> =>
  new Map((await prisma.publishBestResolution.findMany()).map((r) => [r.film, toBest(r)]));

export class PrismaFinderStore implements FinderStore {
  constructor(private prisma: PrismaClient) {}

  bestResolutions() {
    return bestResolutions(this.prisma);
  }

  async saveBestResolution(b: BestResolution) {
    await this.prisma.publishBestResolution.upsert({ where: { film: b.film }, create: b, update: b });
  }

  async sourcingPlan() {
    return this.prisma.publishPlanEntry.findMany({
      where: { status: { in: [PLAN_TODO, PLAN_DOING] } },
      select: { tmdbId: true, imdbId: true, title: true, originalTitle: true, releaseDate: true },
    });
  }
}

/** The last search of the full discs of a film, as the browser sees it (without the download addresses). */
export interface DiscSearchView {
  searching: boolean;
  checkedAt: string | null;
  error: string;
  discs: Omit<Disc, 'download'>[];
}

export const discsOfRow = (row: { discs: string } | null): Disc[] => {
  if (!row) return [];
  try {
    const d = JSON.parse(row.discs) as Disc[];
    return Array.isArray(d) ? d : [];
  } catch {
    return [];
  }
};

export const discSearchView = (row: { searching: boolean; checkedAt: Date | null; error: string; discs: string } | null): DiscSearchView => ({
  searching: row?.searching ?? false,
  checkedAt: row?.checkedAt?.toISOString() ?? null,
  error: row?.error ?? '',
  discs: discsOfRow(row).map(({ download: _download, ...d }) => d),
});

export const startDiscSearch = (prisma: PrismaClient, film: string) =>
  prisma.publishDiscSearch.upsert({ where: { film }, create: { film, searching: true }, update: { searching: true, error: '' } });

export const saveDiscSearch = (prisma: PrismaClient, film: string, result: { discs: Disc[] } | { error: string }) =>
  prisma.publishDiscSearch.upsert({
    where: { film },
    create: { film, searching: false, ...('discs' in result ? { discs: JSON.stringify(result.discs), checkedAt: new Date() } : { error: result.error }) },
    update: { searching: false, ...('discs' in result ? { discs: JSON.stringify(result.discs), checkedAt: new Date(), error: '' } : { error: result.error }) },
  });

/** A worker that stopped in the middle of a search left it searching: started again, none is. */
export const resetDiscSearches = (prisma: PrismaClient) => prisma.publishDiscSearch.updateMany({ where: { searching: true }, data: { searching: false } });
