/**
 * The publishing module (issue #205): GET /api/publish says whether it is on, the rest answers
 * 404 while PUBLISH_ENABLED is off. The missing films are read here and checked in the worker
 * thread (modules/publish/service.ts); the plan of releases (issue #206) is in planService.ts.
 */
import express, { NextFunction, Request, Response, Router } from 'express';
import logger from '../config/logger.js';
import { authOf, requireAdmin } from '../middleware/security.js';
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
  KIND_SERIES_LIST,
  RESOLUTIONS,
  TYPE_LADDER,
  apply,
  bannedSet,
  completeValue,
  isSeriesKind,
  validBannedGroups,
  validThreshold,
  cleanThreshold,
} from '../modules/publish/gaps.js';
import { groupView, GroupView, partTorrents } from '../modules/publish/missingView.js';
import { ImportError, importMissing, parseMissingExport } from '../modules/publish/import.js';
import { laddersOf } from '../modules/publish/ladder.js';
import { NameTemplateError, parseServices } from '../modules/publish/episodeName.js';
import { checkFilmTemplate, parseFilmName } from '../modules/publish/filmName.js';
import { PlanError } from '../modules/publish/plan.js';
import { parsePlanExport } from '../modules/publish/planImport.js';
import { labelOf, MAX_TORRENT_FILE, planService } from '../modules/publish/planService.js';
import { ListNotFoundError, MdbListClient, listPageUrl, parseListUrl } from '../modules/publish/mdblist.js';
import { publish } from '../modules/publish/service.js';
import { GapList, ListExistsError, PrismaGapStore, isMediaType } from '../modules/publish/store.js';
import { LOGGED_SETTINGS as LOGGED, SettingsError, readSettings, saveSettings, settingsView } from '../modules/publish/settings.js';
import { changed, changesOf } from '../services/logs/changes.js';
import { listo } from '../modules/publish/listo.js';
import { seriesService } from '../modules/publish/series.js';
import { planWebhook } from '../modules/publish/webhook.js';
import listoRoutes from './listo.js';
import seriesRoutes from './series.js';

const router = Router();
const store = () => new PrismaGapStore(db.client);

/** The paths of the imports, which take a larger body than the rest of the API. */
export const IMPORT_PATHS = ['/api/publish/missing/import', '/api/publish/plan/import'];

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

// The series of the plan (issue #236)
router.use('/series', seriesRoutes);
// The list on ListO of each user (issue #234)
router.use('/listo', listoRoutes);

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
    const before = await readSettings(db.client);
    await saveSettings(db.client, (req.body ?? {}) as Record<string, unknown>);
    const changes = changesOf(before, await readSettings(db.client), LOGGED);
    if (changed(changes)) logger.info({ changes }, 'Publishing settings changed');
    await publish.reload();
    if ('LISTO_URL' in changes) listo.touch();
    // Files whose name was not understood may be now (issue #236)
    if ('SERIES_FILE_NAME' in changes || 'SERIES_SERVICES' in changes) {
      void seriesService.readAgain().catch((error) => logger.error({ error: (error as Error).message }, 'Failed to read the episodes again'));
    }
    // Episodes that wait for a pack may go on their own now, or the other way round (issue #244)
    if ('SERIES_METHOD' in changes) {
      void seriesService.methodChanged().catch((error) => logger.error({ error: (error as Error).message }, 'Failed to let the episodes go on'));
    }
    res.json({ settings: await settingsView(db.client), status: publish.status() });
  } catch (error) {
    if (error instanceof SettingsError) {
      res.status(400).json({ error: error.message });
      return;
    }
    fail(res, error, 'save the publishing settings');
  }
});

// POST a call of the plan's webhook with a made-up film, with the saved settings (issue #218)
router.post('/settings/webhook/test', requireAdmin, async (req: Request, res: Response) => {
  try {
    res.json(await planWebhook.test());
  } catch (error) {
    fail(res, error, 'try the webhook');
  }
});

// Missing films

const KINDS: Record<string, string> = { series: KIND_SERIES, sagas: KIND_SAGA, lists: KIND_LIST, 'series-lists': KIND_SERIES_LIST };

/** The kind of check of a list: its films, or its series (issue #229). */
const listKind = (mediatype: string) => (mediatype === 'show' ? KIND_SERIES_LIST : KIND_LIST);
const sourceOf = (l: GapList) => ({ ...l, url: listPageUrl(l.path) });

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

/** What the user chose for a kind of check: how its stored groups are read. */
const choicesOf = async (st: PrismaGapStore, kind: string) => {
  const [prefs, marks, banned, settings] = await Promise.all([st.gapPrefs(kind), st.gapMarks(kind), st.bannedGroups(), readSettings(db.client)]);
  const byGroup = new Map<string, GapMark[]>();
  for (const m of marks) {
    const list = byGroup.get(m.group);
    if (list) list.push(m);
    else byGroup.set(m.group, [m]);
  }
  const bySet = bannedSet(banned);
  const ladders = laddersOf(settings);
  /** A stored group with the choices applied, null when it cannot be read. */
  const read = (row: { key: string; data: string }): Group | null => {
    let g: Group;
    try {
      g = JSON.parse(row.data) as Group;
    } catch {
      logger.warn({ kind, key: row.key }, 'A stored result of the missing films is not JSON');
      return null;
    }
    apply(g, prefs, byGroup.get(g.key) ?? [], bySet, isSeriesKind(g.kind) ? ladders.series : ladders.movies);
    return g;
  };
  return { prefs, banned, settings, read };
};

/** One group as the page lists it, after a choice on it: the page changes that one only (issue #213). */
const groupNow = async (st: PrismaGapStore, kind: string, key: string) => {
  const [row, { read }] = await Promise.all([st.gapGroup(kind, key), choicesOf(st, kind)]);
  const g = row && read(row);
  return g ? groupView(g) : null;
};

// GET the results of a kind of check, with the user's options and choices applied; the torrents of
// each part are asked for apart, when it is opened (issue #213)
router.get('/missing/:kind', async (req: Request, res: Response) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  try {
    const st = store();
    const [rows, checkedAt, { prefs, banned, settings, read }] = await Promise.all([st.gapGroups(kind), st.gapsCheckedAt(kind), choicesOf(st, kind)]);
    const groups: GroupView[] = [];
    for (const row of rows) {
      const g = read(row);
      if (g) groups.push(groupView(g));
    }
    const status = publish.status();
    const out: Record<string, unknown> = {
      ready: publish.ready(),
      missingSettings: status.missing,
      state: status.check,
      checkedAt,
      checkAt: settings.PUBLISH_CHECK_AT,
      groups,
      prefs: cleanThreshold(prefs),
      bannedGroups: banned,
      types: TYPE_LADDER,
      resolutions: RESOLUTIONS,
    };
    if (kind === KIND_LIST || kind === KIND_SERIES_LIST) {
      const lists = await st.gapLists();
      out.sources = lists.filter((l) => listKind(l.mediatype) === kind).map(sourceOf);
      out.listsDisabledReason = await listsDisabled();
    }
    res.json(out);
  } catch (error) {
    fail(res, error, 'read the missing films');
  }
});

// GET the torrents of a part of a group, with the user's options and choices applied
router.get('/missing/:kind/torrents', async (req: Request, res: Response) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  try {
    const st = store();
    const [row, { read }] = await Promise.all([st.gapGroup(kind, String(req.query.group ?? '')), choicesOf(st, kind)]);
    const g = row && read(row);
    const torrents = g && partTorrents(g, Number(req.query.unit));
    if (!torrents) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json(torrents);
  } catch (error) {
    fail(res, error, 'read the torrents of a part');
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
    res.json({ mark, group: await groupNow(st, kind, m.group) });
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
    const st = store();
    await st.deleteGapMark(m);
    res.json({ group: await groupNow(st, kind, m.group) });
  } catch (error) {
    fail(res, error, 'remove the choice');
  }
});

// The lists the user follows, of films or of series (issue #229)

/** The list of an address, with the MDBList client; null after answering an error. */
const readList = async (req: Request, res: Response, url: unknown): Promise<{ path: string; client: MdbListClient } | null> => {
  const settings = await readSettings(db.client);
  if (!settings.MDBLIST_API_KEY) {
    res.status(400).json({ error: await listsDisabled() });
    return null;
  }
  try {
    return { path: parseListUrl(String(url ?? '')), client: new MdbListClient(settings.MDBLIST_API_KEY) };
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return null;
  }
};

/** Answers an error of MDBList, and writes it to the log (issue #233). */
const listFail = (res: Response, error: unknown, path: string) => {
  if (error instanceof ListNotFoundError) {
    logger.warn({ path }, 'MDBList list not found');
    res.status(404).json({ error: 'list not found on MDBList: is it public?' });
    return;
  }
  logger.warn({ path, err: (error as Error).message }, 'MDBList list could not be read');
  res.status(502).json({ error: (error as Error).message });
};

// GET a list before following it: its name and how many films and series it holds
router.get('/missing/lists/preview', async (req: Request, res: Response) => {
  const r = await readList(req, res, req.query.url);
  if (!r) return;
  try {
    const name = (await r.client.list(r.path)).name;
    const { movies, shows } = await r.client.counts(r.path);
    const followed = (await store().gapLists()).filter((l) => l.source === 'mdblist' && l.path === r.path).map((l) => l.mediatype);
    res.json({ path: r.path, name: name.trim(), url: listPageUrl(r.path), movies, shows, followed });
  } catch (error) {
    listFail(res, error, r.path);
  }
});

router.post('/missing/lists/sources', async (req: Request, res: Response) => {
  const mediatype = req.body?.mediatype ?? 'movie';
  if (!isMediaType(mediatype)) {
    res.status(400).json({ error: `unknown kind of list: ${String(mediatype)} (movie or show)` });
    return;
  }
  const r = await readList(req, res, req.body?.url);
  if (!r) return;
  let name = '';
  try {
    name = (await r.client.list(r.path)).name;
  } catch (error) {
    listFail(res, error, r.path);
    return;
  }
  try {
    const title = String(req.body?.title ?? '').trim() || name.trim();
    const l = await store().addGapList({ source: 'mdblist', path: r.path, mediatype, title });
    publish.wake([listKind(l.mediatype)]);
    res.status(201).json(sourceOf(l));
  } catch (error) {
    if (error instanceof ListExistsError) {
      res.status(409).json({ error: mediatype === 'show' ? 'This list is already followed as a list of series' : 'This list is already followed as a list of films' });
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
    const l = await store().deleteGapList(id, (x) => listKind(x.mediatype));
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

// The release plan (issue #206)

/** Answers an error of the plan: its own message for a PlanError, else 500. */
const planFail = (res: Response, error: unknown, what: string) => {
  if (error instanceof PlanError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  fail(res, error, what);
};

const position = (req: Request, res: Response): number | null => {
  const p = Number(req.params.position);
  if (p !== 1 && p !== 2) {
    res.status(404).json({ error: 'No .torrent at this position' });
    return null;
  }
  return p;
};

router.get('/plan', async (req: Request, res: Response) => {
  try {
    res.json(await planService.list());
  } catch (error) {
    planFail(res, error, 'read the plan');
  }
});

// GET a film before adding it: ?q= a TMDB id or link, or an IMDb id
router.get('/plan/lookup', async (req: Request, res: Response) => {
  try {
    res.json(await planService.lookup(typeof req.query.q === 'string' ? req.query.q : ''));
  } catch (error) {
    planFail(res, error, 'look up the film');
  }
});

// GET the TMDB ids of the films in the plan, for the Missing films page (issue #215)
router.get('/plan/films', async (req: Request, res: Response) => {
  try {
    res.json(await planService.films());
  } catch (error) {
    planFail(res, error, 'read the plan');
  }
});

router.post('/plan', async (req: Request, res: Response) => {
  try {
    res.status(201).json(await planService.add(req.body ?? {}, authOf(res).user.id));
  } catch (error) {
    planFail(res, error, 'add the film');
  }
});

// POST the missing films of a saga or of a list: { tmdbIds, source, sourceTitle }
router.post('/plan/bulk', async (req: Request, res: Response) => {
  try {
    res.json(await planService.addBulk(req.body ?? {}, authOf(res).user.id));
  } catch (error) {
    planFail(res, error, 'add the films');
  }
});

// GET the clients the sources can go to, with their free space; GET/PUT where they go by default
router.get('/plan/clients', async (req: Request, res: Response) => {
  try {
    res.json({ clients: await planService.clients(), defaults: await planService.sendDefaults() });
  } catch (error) {
    planFail(res, error, 'read the clients');
  }
});

router.put('/plan/send-defaults', async (req: Request, res: Response) => {
  try {
    res.json(await planService.setSendDefaults((req.body ?? {}) as Record<string, unknown>));
  } catch (error) {
    planFail(res, error, 'save where the sources go');
  }
});

// POST read the user's uploads from the tracker now, and where the downloads are on the clients
router.post('/plan/refresh', async (req: Request, res: Response) => {
  publish.readTracker();
  try {
    await planService.readDownloads();
    res.status(202).json({ ok: true });
  } catch (error) {
    planFail(res, error, 'read the downloads');
  }
});

// POST read a file name as the one of a WEB-DL film with the settings being typed, nothing saved
// (issue #237): { template, services, name }
router.post('/web-films/try', requireAdmin, (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  try {
    checkFilmTemplate(text(req.body?.template));
    const film = parseFilmName(text(req.body?.name).trim(), text(req.body?.template), parseServices(text(req.body?.services)));
    res.json({ film, error: film ? '' : 'The name does not follow the template' });
  } catch (error) {
    if (!(error instanceof NameTemplateError)) throw error;
    res.json({ film: null, error: error.message });
  }
});

// The import of bookrr's plan (GET /api/export/plan there): it can be done again until the move
router.post('/plan/import', requireAdmin, express.json({ limit: '256mb' }), async (req: Request, res: Response) => {
  let data;
  try {
    data = parsePlanExport(req.body);
  } catch (error) {
    if (error instanceof ImportError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
  try {
    const counts = await planService.importFromBookrr(data);
    logger.info({ ...counts, toPair: counts.toPair.length }, 'Plan imported from bookrr');
    res.json({ ...counts, toPair: counts.toPair.length });
  } catch (error) {
    planFail(res, error, 'import the plan');
  }
});

router.put('/plan/:id', async (req: Request, res: Response) => {
  try {
    res.json(await planService.update(req.params.id, req.body ?? {}));
  } catch (error) {
    planFail(res, error, 'change the film');
  }
});

router.delete('/plan/:id', async (req: Request, res: Response) => {
  try {
    await planService.remove(req.params.id);
    res.status(204).end();
  } catch (error) {
    planFail(res, error, 'remove the film');
  }
});

// POST search the best version of the film on Prowlarr now
router.post('/plan/:id/search', async (req: Request, res: Response) => {
  try {
    await planService.searchNow(req.params.id);
    res.status(202).json({ status: publish.status() });
  } catch (error) {
    planFail(res, error, 'search the film');
  }
});

// POST a .torrent on a film: the body is the file; ?position= 1 or 2 (the first free one if none),
// ?name= its file name, ?label= its role in a merge
router.post('/plan/:id/torrents', express.raw({ type: 'application/x-bittorrent', limit: MAX_TORRENT_FILE }), async (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(415).json({ error: 'Send the .torrent file as application/x-bittorrent' });
    return;
  }
  const p = req.query.position === undefined ? 0 : Number(req.query.position);
  if (p !== 0 && p !== 1 && p !== 2) {
    res.status(400).json({ error: 'The position is 1 or 2' });
    return;
  }
  try {
    const name = typeof req.query.name === 'string' ? req.query.name : undefined;
    res.status(201).json(await planService.loadTorrent(req.params.id, p, req.body, name, labelOf(req.query.label)));
  } catch (error) {
    planFail(res, error, 'load the .torrent');
  }
});

router.put('/plan/:id/torrents/:position', async (req: Request, res: Response) => {
  const p = position(req, res);
  if (!p) return;
  try {
    await planService.setLabel(req.params.id, p, req.body?.label);
    res.status(204).end();
  } catch (error) {
    planFail(res, error, 'change the .torrent');
  }
});

router.delete('/plan/:id/torrents/:position', async (req: Request, res: Response) => {
  const p = position(req, res);
  if (!p) return;
  try {
    await planService.removeTorrent(req.params.id, p);
    res.status(204).end();
  } catch (error) {
    planFail(res, error, 'remove the .torrent');
  }
});

router.get('/plan/:id/torrents/:position/file', async (req: Request, res: Response) => {
  const p = position(req, res);
  if (!p) return;
  try {
    const file = await planService.torrentFile(req.params.id, p);
    res.attachment(file.name).type('application/x-bittorrent').send(file.data);
  } catch (error) {
    planFail(res, error, 'send the .torrent');
  }
});

// POST send the .torrent files to a client: { clientId, positions, category, tags, savePath }
router.post('/plan/:id/send', async (req: Request, res: Response) => {
  try {
    res.json(await planService.send(req.params.id, req.body ?? {}));
  } catch (error) {
    planFail(res, error, 'send the sources');
  }
});

// POST plan the pair of the film in Merge again (after an error)
router.post('/plan/:id/merge', async (req: Request, res: Response) => {
  try {
    await planService.planMerge(req.params.id);
    res.status(204).end();
  } catch (error) {
    planFail(res, error, 'plan the pair');
  }
});

// The full discs of a film on Prowlarr: GET the last search, POST search again, POST /:disc load one
router.get('/plan/:id/discs', async (req: Request, res: Response) => {
  try {
    res.json(await planService.discs(req.params.id));
  } catch (error) {
    planFail(res, error, 'read the full discs');
  }
});

router.post('/plan/:id/discs', async (req: Request, res: Response) => {
  try {
    res.status(202).json(await planService.searchDiscs(req.params.id));
  } catch (error) {
    planFail(res, error, 'search the full discs');
  }
});

router.post('/plan/:id/discs/:disc', async (req: Request, res: Response) => {
  try {
    res.status(201).json(await planService.loadDisc(req.params.id, req.params.disc, req.body?.label));
  } catch (error) {
    planFail(res, error, 'load the full disc');
  }
});

// The user's films that exist in a better version: the tab "To improve" of the missing films
router.get('/improve', async (req: Request, res: Response) => {
  try {
    res.json(await planService.improve());
  } catch (error) {
    planFail(res, error, 'read the films to improve');
  }
});

export default router;
