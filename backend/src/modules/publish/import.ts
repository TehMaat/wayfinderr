/**
 * The import of the missing films from bookrr (issue #205): the file bookrr exports at
 * GET /api/export/plan (format 1). The results of the checks, the user's choices on them, the
 * lists they follow and the options (minimum qualities, banned groups) replace those here, so the
 * import can be repeated until the move. The plan in the same file is read by planImport.ts (issue #206).
 */
import { PrismaClient } from '@prisma/client';

export const BOOKRR_EXPORT_FORMAT = 1;

export class ImportError extends Error {}

export interface MissingImport {
  groups: { kind: string; key: string; title: string; missing: number; data: string; checkedAt: string }[];
  marks: { kind: string; groupKey: string; action: string; quality: string; unit: number; torrent: number; value: string; createdAt: string }[];
  lists: { id: number; source: string; path: string; title: string; createdAt: string }[];
  /** Setting keys of this module ("publish_gaps_…") and their values. */
  settings: Record<string, string>;
  bookrrVersion: string;
  exportedAt: string;
}

type Row = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isSafeInteger(n) ? n : 0;
};

const rows = (tables: Record<string, unknown>, name: string): Row[] => {
  const t = tables[name];
  if (t === undefined || t === null) return [];
  if (!Array.isArray(t)) throw new ImportError(`table ${name} is not a list`);
  return t.filter((r): r is Row => typeof r === 'object' && r !== null);
};

export interface BookrrExport {
  format: number;
  tables: Record<string, unknown>;
  settings?: unknown;
  clients?: unknown;
  bookrrVersion?: unknown;
  exportedAt?: unknown;
}

/** Whether it is bookrr's export in the format read here; throws ImportError if not. */
export const checkExport = (input: unknown): BookrrExport => {
  if (typeof input !== 'object' || input === null) throw new ImportError('not an export of bookrr');
  const e = input as { format?: unknown; tables?: unknown };
  if (e.format !== BOOKRR_EXPORT_FORMAT) {
    throw new ImportError(`export format ${str(e.format) || 'unknown'}: this Wayfinderr reads format ${BOOKRR_EXPORT_FORMAT}`);
  }
  if (typeof e.tables !== 'object' || e.tables === null) throw new ImportError('the export has no tables');
  return input as BookrrExport;
};

/** Reads the missing films out of bookrr's export; throws ImportError if it is not one. */
export const parseMissingExport = (input: unknown): MissingImport => {
  const e = checkExport(input);
  const tables = e.tables;

  const groups = rows(tables, 'gap_groups').map((r) => {
    const data = str(r.data) || '{}';
    try {
      JSON.parse(data);
    } catch {
      throw new ImportError(`the result of ${str(r.key)} is not JSON`);
    }
    return { kind: str(r.kind), key: str(r.key), title: str(r.title), missing: int(r.missing), data, checkedAt: str(r.checked_at) };
  });
  const marks = rows(tables, 'gap_marks').map((r) => ({
    kind: str(r.kind),
    groupKey: str(r.group_key),
    action: str(r.action),
    quality: str(r.quality),
    unit: int(r.unit),
    torrent: int(r.torrent),
    value: str(r.value),
    createdAt: str(r.created_at),
  }));
  const lists = rows(tables, 'gap_lists').map((r) => ({
    id: int(r.id),
    source: str(r.source),
    path: str(r.path),
    title: str(r.title),
    createdAt: str(r.created_at),
  }));
  for (const g of groups) if (!g.kind || !g.key) throw new ImportError('a result without kind or key');
  for (const m of marks) if (!m.kind || !m.groupKey || !m.action) throw new ImportError('a choice without kind, collection or action');
  for (const l of lists) if (!l.source || !l.path || l.id <= 0) throw new ImportError('a list without source or path');

  const settings: Record<string, string> = {};
  if (typeof e.settings === 'object' && e.settings !== null) {
    for (const [k, v] of Object.entries(e.settings as Record<string, unknown>)) {
      if (k.startsWith('gaps_')) settings[`publish_${k}`] = str(v);
    }
  }
  return { groups, marks, lists, settings, bookrrVersion: str(e.bookrrVersion), exportedAt: str(e.exportedAt) };
};

/** Replaces the missing films here with those of the import, in one transaction. */
export const importMissing = async (prisma: PrismaClient, data: MissingImport) => {
  await prisma.$transaction([
    prisma.publishGapGroup.deleteMany(),
    prisma.publishGapMark.deleteMany(),
    prisma.publishGapList.deleteMany(),
    prisma.setting.deleteMany({ where: { key: { startsWith: 'publish_gaps_' } } }),
    prisma.publishGapGroup.createMany({ data: data.groups }),
    prisma.publishGapMark.createMany({ data: data.marks }),
    prisma.publishGapList.createMany({ data: data.lists }),
    prisma.setting.createMany({ data: Object.entries(data.settings).map(([key, value]) => ({ key, value })) }),
  ]);
  return { groups: data.groups.length, marks: data.marks.length, lists: data.lists.length };
};
