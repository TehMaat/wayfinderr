/**
 * The publishing module (issue #205): GET /api/publish says whether it is on, the rest answers
 * 404 while PUBLISH_ENABLED is off. The missing films are read here and checked in the worker
 * thread (modules/publish/service.ts).
 */
import express, { NextFunction, Request, Response, Router } from 'express';
import logger from '../config/logger.js';
import { requireAdmin } from '../middleware/security.js';
import { db } from '../services/database.js';
import {
  ACTION_ACCEPT,
  ACTION_COMPLETE,
  ACTION_HIDE,
  ACTION_IGNORE,
  ACTION_THRESHOLD,
  GapMark,
  GapPrefs,
  Group,
  KIND_LIST,
  KIND_SAGA,
  KIND_SERIES,
  RESOLUTIONS,
  TYPE_LADDER,
  apply,
  bannedSet,
  completeValue,
  validBannedGroups,
  validThreshold,
} from '../modules/publish/gaps.js';
import { ImportError, importMissing, parseMissingExport } from '../modules/publish/import.js';
import { ListNotFoundError, MdbListClient, listPageUrl, parseListUrl } from '../modules/publish/mdblist.js';
import { publish } from '../modules/publish/service.js';
import { ListExistsError, PrismaGapStore } from '../modules/publish/store.js';
import { SettingsError, readSettings, saveSettings, settingsView } from '../modules/publish/settings.js';

const router = Router();
const store = () => new PrismaGapStore(db.client);

/** The path of the import, which takes a larger body than the rest of the API. */
export const IMPORT_PATH = '/api/publish/missing/import';

const fail = (res: Response, error: unknown, what: string) => {
  logger.error({ err: error instanceof Error ? error.message : error }, `Failed to ${what}`);
  res.status(500).json({ error: `Failed to ${what}` });
};

// Whether the module is on and what the check is doing: always answered, the sidebar reads it
router.get('/', (req: Request, res: Response) => {
  res.json(publish.status());
});

// The rest only with the module on
router.use((req: Request, res: Response, next: NextFunction) => {
  if (!publish.enabled()) {
    res.status(404).json({ error: 'Publishing is off (PUBLISH_ENABLED)' });
    return;
  }
  next();
});

// Settings

router.get('/settings', requireAdmin, async (req: Request, res: Response) => {
  try {
    res.json({ settings: await settingsView(db.client), tmdb: Boolean(process.env.TMDB_API_KEY?.trim()) });
  } catch (error) {
    fail(res, error, 'read the publishing settings');
  }
});

router.put('/settings', requireAdmin, async (req: Request, res: Response) => {
  try {
    await saveSettings(db.client, (req.body ?? {}) as Record<string, unknown>);
    await publish.reload();
    res.json({ settings: await settingsView(db.client), status: publish.status() });
  } catch (error) {
    if (error instanceof SettingsError) {
      res.status(400).json({ error: error.message });
      return;
    }
    fail(res, error, 'save the publishing settings');
  }
});

// Missing films

const KINDS: Record<string, string> = { series: KIND_SERIES, sagas: KIND_SAGA, lists: KIND_LIST };

const kindOf = (req: Request, res: Response): string | null => {
  const kind = KINDS[req.params.kind];
  if (!kind) res.status(404).json({ error: `unknown kind of check: ${req.params.kind}` });
  return kind ?? null;
};

/** Why the lists cannot be checked, "" if they can. */
const listsDisabled = async () => {
  const s = await readSettings(db.client);
  return s.MDBLIST_API_KEY ? '' : 'An MDBList key is needed (find it in your account preferences on mdblist.com): set it in the publishing settings.';
};

// GET the results of a kind of check, with the user's options and choices applied
router.get('/missing/:kind', async (req: Request, res: Response) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  try {
    const st = store();
    const [rows, checkedAt, prefs, marks, banned, settings] = await Promise.all([
      st.gapGroups(kind),
      st.gapsCheckedAt(kind),
      st.gapPrefs(kind),
      st.gapMarks(kind),
      st.bannedGroups(),
      readSettings(db.client),
    ]);
    const bySet = bannedSet(banned);
    const byGroup = new Map<string, GapMark[]>();
    for (const m of marks) byGroup.set(m.group, [...(byGroup.get(m.group) ?? []), m]);
    const groups: Group[] = [];
    for (const row of rows) {
      let g: Group;
      try {
        g = JSON.parse(row.data) as Group;
      } catch {
        logger.warn({ kind, key: row.key }, 'A stored result of the missing films is not JSON');
        continue;
      }
      apply(g, prefs, byGroup.get(g.key) ?? [], bySet);
      groups.push(g);
    }
    const status = publish.status();
    const out: Record<string, unknown> = {
      ready: publish.ready(),
      missingSettings: status.missing,
      state: status.check,
      checkedAt,
      checkAt: settings.PUBLISH_CHECK_AT,
      groups,
      prefs,
      bannedGroups: banned,
      types: TYPE_LADDER,
      resolutions: RESOLUTIONS,
    };
    if (kind === KIND_LIST) {
      const lists = await st.gapLists();
      out.sources = lists.map((l) => ({ ...l, url: listPageUrl(l.path) }));
      out.listsDisabledReason = await listsDisabled();
    }
    res.json(out);
  } catch (error) {
    fail(res, error, 'read the missing films');
  }
});

// POST check now: every kind, or those given
router.post('/missing/check', (req: Request, res: Response) => {
  const kinds = Array.isArray(req.body?.kinds) ? (req.body.kinds as unknown[]).map((k) => KINDS[String(k)]).filter(Boolean) : [];
  if (!publish.wake(kinds)) {
    res.status(409).json({ error: 'The check cannot run: complete the publishing settings first' });
    return;
  }
  res.status(202).json({ status: publish.status() });
});

router.put('/missing/banned-groups', async (req: Request, res: Response) => {
  let groups: string[];
  try {
    groups = validBannedGroups(Array.isArray(req.body?.groups) ? (req.body.groups as unknown[]).map(String) : []);
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  try {
    await store().saveBannedGroups(groups);
    res.json({ groups });
  } catch (error) {
    fail(res, error, 'save the banned groups');
  }
});

router.put('/missing/:kind/prefs', async (req: Request, res: Response) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  let prefs: GapPrefs;
  try {
    prefs = { ...validThreshold(req.body ?? {}), othersCount: req.body?.othersCount === true };
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  try {
    await store().saveGapPrefs(kind, prefs);
    res.json(prefs);
  } catch (error) {
    fail(res, error, 'save the minimum quality');
  }
});

/** A choice as the browser sends it, checked; null after answering 400. */
const readMark = (req: Request, res: Response, kind: string): (Omit<GapMark, 'createdAt'> & { threshold?: unknown }) | null => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? v : 0);
  const m = { kind, group: String(b.group ?? ''), action: String(b.action ?? ''), quality: String(b.quality ?? ''), unit: num(b.unit), torrent: num(b.torrent), value: '', threshold: b.threshold };
  let bad = '';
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
      if (m.unit === 0 || m.torrent === 0) bad = 'give the part and the torrent to accept';
      break;
    case ACTION_IGNORE:
      m.torrent = 0;
      if (m.unit === 0) bad = 'give the part to ignore';
      break;
    default:
      bad = `unknown action: ${m.action}`;
  }
  if (!m.group) bad = 'no series, saga or collection given';
  if (bad) {
    res.status(400).json({ error: bad });
    return null;
  }
  return m;
};

router.post('/missing/:kind/marks', async (req: Request, res: Response) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  const m = readMark(req, res, kind);
  if (!m) return;
  try {
    const st = store();
    const row = await st.gapGroup(kind, m.group);
    if (!row) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    if (m.action === ACTION_COMPLETE) {
      m.value = completeValue(JSON.parse(row.data) as Group);
    } else if (m.action === ACTION_THRESHOLD) {
      if (typeof m.threshold !== 'object' || m.threshold === null) {
        res.status(400).json({ error: 'no minimum quality given' });
        return;
      }
      try {
        m.value = JSON.stringify(validThreshold(m.threshold as Record<string, string>));
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
        return;
      }
    }
    const { threshold: _, ...mark } = m;
    await st.setGapMark(mark);
    res.json(mark);
  } catch (error) {
    fail(res, error, 'save the choice');
  }
});

router.delete('/missing/:kind/marks', async (req: Request, res: Response) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  const m = readMark(req, res, kind);
  if (!m) return;
  try {
    await store().deleteGapMark(m);
    res.status(204).end();
  } catch (error) {
    fail(res, error, 'remove the choice');
  }
});

// The lists of films the user follows

router.post('/missing/lists/sources', async (req: Request, res: Response) => {
  const settings = await readSettings(db.client);
  if (!settings.MDBLIST_API_KEY) {
    res.status(400).json({ error: await listsDisabled() });
    return;
  }
  let path: string;
  try {
    path = parseListUrl(String(req.body?.url ?? ''));
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  let name = '';
  try {
    name = (await new MdbListClient(settings.MDBLIST_API_KEY).list(path)).name;
  } catch (error) {
    if (error instanceof ListNotFoundError) {
      res.status(404).json({ error: 'list not found on MDBList: is it public?' });
      return;
    }
    res.status(502).json({ error: (error as Error).message });
    return;
  }
  try {
    const title = String(req.body?.title ?? '').trim() || name.trim();
    const l = await store().addGapList({ source: 'mdblist', path, title });
    publish.wake([KIND_LIST]);
    res.status(201).json({ ...l, url: listPageUrl(l.path) });
  } catch (error) {
    if (error instanceof ListExistsError) {
      res.status(409).json({ error: 'This list is already followed' });
      return;
    }
    fail(res, error, 'add the list');
  }
});

router.delete('/missing/lists/sources/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  try {
    const l = await store().deleteGapList(id, KIND_LIST);
    if (!l) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.status(204).end();
  } catch (error) {
    fail(res, error, 'remove the list');
  }
});

// The import of bookrr's export (GET /api/export/plan there): it replaces the missing films here
router.post('/missing/import', requireAdmin, express.json({ limit: '64mb' }), async (req: Request, res: Response) => {
  let data;
  try {
    data = parseMissingExport(req.body);
  } catch (error) {
    if (error instanceof ImportError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
  try {
    const counts = await importMissing(db.client, data);
    logger.info({ ...counts, bookrrVersion: data.bookrrVersion, exportedAt: data.exportedAt }, 'Missing films imported from bookrr');
    res.json(counts);
  } catch (error) {
    fail(res, error, 'import the missing films');
  }
});

export default router;
