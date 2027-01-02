/**
 * The plan on ListO (issue #234): each user connects their own list with a token, and what they add
 * to the plan has its entry there, which follows it. Nothing is told by who changes the plan: what
 * each entry should be is worked out from the plan and compared with what was sent last, and only
 * the difference goes. So a change made by the worker thread, a call that failed or Wayfinderr
 * stopped meanwhile are all caught up at the next round, and what the user writes on ListO stays
 * until the plan has something new to say about that very field.
 *
 * An entry is never deleted: a film dropped or taken out of the plan leaves it as it is.
 */
import type { ListoAccount, PrismaClient } from '@prisma/client';
import logger from '../../config/logger.js';
import { hostOf } from '../../services/logs/changes.js';
import { analyze, type ReleaseAnalysis } from '../../services/release/name.js';
import type { MediaInfo } from '../../types/index.js';
import { networkError, retryAfter } from './http.js';
import { detailsOf, filmStatus, ListoItem, ListoValues, PlannedSeries, seriesItems } from './listoMap.js';
import { MAX_PLAN_TORRENTS, PLAN_DROPPED, PlanEntryWithTorrents, PlanError } from './plan.js';
import { readTracker } from './planData.js';
import { inChunks, linkedTo } from './planLinks.js';
import { readSettings } from './settings.js';
import { answerOf } from './webhook.js';

const TIMEOUT_MS = 15_000;
/** Changes come in bursts: they go together. */
const SETTLE_MS = 5_000;
/** What failed, and what nobody told, is caught up this often. */
const EVERY_MS = 15 * 60_000;
/** An entry ListO refuses is tried again when it changes, or after this. */
const REFUSED_MS = 24 * 60 * 60_000;
const MAX_TOKEN = 500;
const NONE = -1;

/** ListO, or the way to it, does not work now: the whole round of the user stops. */
class ListoDown extends Error {
  constructor(message: string, public waitMs = EVERY_MS) {
    super(message);
  }
}
/** ListO refuses this entry only. */
class ListoRefused extends Error {}

export interface ListoUser {
  id: number;
  username: string;
}

type Fetch = typeof fetch;

/** The calls to ListO of one user. The token goes only in the header. */
export class ListoClient {
  constructor(private url: string, private token: string, private fetchFn: Fetch = (...a) => fetch(...a), private timeoutMs = TIMEOUT_MS) {}

  private async call(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown; res: Response }> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.url}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // Never sent on to another address
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.ok || res.status === 409) return { status: res.status, data: await res.json().catch(() => null), res };
    } catch (err) {
      const e = err as Error;
      throw new ListoDown(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'ListO did not answer in time' : networkError('ListO', err).message);
    }
    if (res.status === 401) throw new ListoDown('ListO refused the token: connect again with a new one');
    const answer = await answerOf(res);
    const message = `ListO answered HTTP ${res.status}${answer ? `: ${answer}` : ''}`;
    if (res.status === 429) throw new ListoDown(message, retryAfter(res.headers.get('retry-after'), EVERY_MS));
    if (res.status >= 500 || res.status < 400) throw new ListoDown(message);
    // The entry is not there any more, or it is of another user
    if (method === 'PATCH' && (res.status === 404 || res.status === 403)) return { status: res.status, data: null, res };
    throw new ListoRefused(message);
  }

  async me(): Promise<ListoUser> {
    const { data } = await this.call('GET', '/api/me');
    const u = data as Partial<ListoUser> | null;
    if (!Number.isInteger(u?.id) || typeof u?.username !== 'string') throw new ListoRefused('This address does not answer as ListO');
    return { id: u!.id!, username: u!.username };
  }

  /** Adds an entry; when it is there already, its id, not changed. */
  async create(item: ListoItem): Promise<{ id: number; existed: boolean }> {
    const { status, data } = await this.call('POST', '/api/entries', {
      media_type: item.mediaType,
      tmdb_id: item.tmdbId,
      ...(item.season === null ? {} : { season_number: item.season }),
      ...(item.episode === null ? {} : { episode_number: item.episode }),
      ...item.values,
    });
    const existed = status === 409;
    const id = existed ? (data as { detail?: { entry_id?: unknown } } | null)?.detail?.entry_id : (data as { id?: unknown } | null)?.id;
    if (!Number.isInteger(id)) throw new ListoRefused('ListO did not say the id of the entry');
    return { id: id as number, existed };
  }

  /** Changes these fields only; false when the entry is not there any more. */
  async update(id: number, values: ListoValues): Promise<boolean> {
    return (await this.call('PATCH', `/api/entries/${id}`, values)).status === 200;
  }
}

/** The fields to send: those whose value is not the one sent last. */
export const differences = (wanted: ListoValues, sent: ListoValues): ListoValues =>
  Object.fromEntries(Object.entries(wanted).filter(([k, v]) => v !== undefined && v !== sent[k as keyof ListoValues]));

const parse = <T>(text: string | null | undefined): T | null => {
  try {
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
};

const analysisOf = (mediaInfo: string | null | undefined): ReleaseAnalysis | null => {
  const media = parse<MediaInfo>(mediaInfo);
  try {
    return media ? analyze(media) : null;
  } catch {
    return null;
  }
};

/** What the page of the account shows: never the token. */
export interface ListoView {
  /** ListO's address, "" while an administrator has not set it. */
  url: string;
  connected: boolean;
  username: string;
  error: string;
  syncedAt: Date | null;
  /** Entries of the plan on the user's list. */
  entries: number;
  sending: boolean;
  /** Films and series of the plan nobody is known to have added. */
  unclaimed: number;
}

export interface ListoSources {
  /** The series of the plan as the page shows them (seriesService.view). */
  series: () => Promise<PlannedSeries[]>;
}

export class ListoService {
  private timer: NodeJS.Timeout | null = null;
  private settle: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  /** The user whose list is being written now. */
  private sendingTo: string | null = null;
  /** Users whose list does not answer: not before this time. */
  private waitUntil = new Map<string, number>();
  /** Entries ListO refused, with what was refused. */
  private refused = new Map<string, { values: string; until: number }>();

  constructor(
    private prisma: PrismaClient,
    private sources: ListoSources,
    private env: NodeJS.ProcessEnv = process.env,
    private fetchFn: Fetch = (...a) => fetch(...a),
    private settleMs = SETTLE_MS
  ) {}

  start() {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => this.touch(), EVERY_MS);
    this.timer.unref();
    this.touch();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.settle) clearTimeout(this.settle);
    this.timer = this.settle = null;
  }

  /** Something of the plan may have changed: the lists are brought in step shortly. */
  touch() {
    if (this.settle || this.stopped) return;
    this.settle = setTimeout(() => {
      this.settle = null;
      void this.sync();
    }, this.settleMs);
    this.settle.unref();
  }

  /** Without the last slash, which the one from compose may have. */
  private async url() {
    return (await readSettings(this.prisma, this.env)).LISTO_URL.trim().replace(/\/+$/, '');
  }

  // The account

  async view(userId: string): Promise<ListoView> {
    const [url, account, films, series] = await Promise.all([
      this.url(),
      this.prisma.listoAccount.findUnique({ where: { userId }, include: { _count: { select: { entries: true } } } }),
      this.prisma.publishPlanEntry.count({ where: { addedById: null, status: { not: PLAN_DROPPED } } }),
      this.prisma.publishSeries.count({ where: { addedById: null } }),
    ]);
    const moved = Boolean(account && url && account.url !== url);
    return {
      url,
      connected: Boolean(account) && !moved,
      username: account?.listoName ?? '',
      error: moved ? 'The address of ListO changed: connect again' : (account?.error ?? ''),
      syncedAt: account?.syncedAt ?? null,
      entries: account?._count.entries ?? 0,
      sending: this.sendingTo === userId,
      unclaimed: films + series,
    };
  }

  /** Saves the token of a user once ListO says whose it is; what they added to the plan goes there. */
  async connect(userId: string, token: unknown): Promise<ListoView> {
    const t = typeof token === 'string' ? token.trim() : '';
    // A header takes no spaces, line breaks nor other alphabets
    if (!t || t.length > MAX_TOKEN || !/^[\x21-\x7e]+$/.test(t)) throw new PlanError('Enter the token of ListO', 400);
    const url = await this.url();
    if (!url) throw new PlanError('An administrator must set the address of ListO first', 400);
    const me = await this.ask(new ListoClient(url, t, this.fetchFn));
    const before = await this.prisma.listoAccount.findUnique({ where: { userId } });
    // Another list: the ids of the old one say nothing there
    if (before && (before.url !== url || before.listoUserId !== me.id)) await this.prisma.listoEntry.deleteMany({ where: { userId } });
    const data = { token: t, url, listoUserId: me.id, listoName: me.username, error: '' };
    await this.prisma.listoAccount.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    this.forget(userId);
    logger.info({ host: hostOf(url) }, 'ListO connected');
    this.touch();
    return this.view(userId);
  }

  /** Asks ListO whose the saved token is. */
  async test(userId: string): Promise<ListoView> {
    const account = await this.connected(userId);
    const me = await this.ask(new ListoClient(account.url, account.token, this.fetchFn));
    await this.prisma.listoAccount.update({ where: { userId }, data: { listoName: me.username, error: '' } });
    this.waitUntil.delete(userId);
    this.touch();
    return this.view(userId);
  }

  async disconnect(userId: string): Promise<void> {
    const { count } = await this.prisma.listoAccount.deleteMany({ where: { userId } });
    this.forget(userId);
    if (count) logger.info('ListO disconnected: its entries stay there');
  }

  /**
   * The whole plan on the list of a user: what nobody is known to have added becomes theirs, and
   * every entry of theirs is sent again in full, also over what was changed by hand on ListO.
   */
  async sendAll(userId: string): Promise<ListoView> {
    await this.connected(userId);
    const [films, series] = await this.prisma.$transaction([
      this.prisma.publishPlanEntry.updateMany({ where: { addedById: null, status: { not: PLAN_DROPPED } }, data: { addedById: userId } }),
      this.prisma.publishSeries.updateMany({ where: { addedById: null }, data: { addedById: userId } }),
      this.prisma.listoEntry.updateMany({ where: { userId }, data: { sent: '{}' } }),
    ]);
    this.forget(userId);
    logger.info({ films: films.count, series: series.count }, 'ListO: the whole plan is sent');
    void this.sync();
    return { ...(await this.view(userId)), sending: true };
  }

  private async connected(userId: string): Promise<ListoAccount> {
    const account = await this.prisma.listoAccount.findUnique({ where: { userId } });
    if (!account) throw new PlanError('Connect ListO first', 400);
    if (account.url !== (await this.url())) throw new PlanError('The address of ListO changed: connect again', 400);
    return account;
  }

  private async ask(client: ListoClient): Promise<ListoUser> {
    try {
      return await client.me();
    } catch (err) {
      logger.warn({ error: (err as Error).message }, 'ListO did not say whose the token is');
      if (err instanceof ListoDown || err instanceof ListoRefused) throw new PlanError(err.message, 502);
      throw err;
    }
  }

  private forget(userId: string) {
    this.waitUntil.delete(userId);
    for (const key of this.refused.keys()) if (key.startsWith(`${userId}|`)) this.refused.delete(key);
  }

  // The sending

  /** Brings every list in step; one round at a time, another one after it if something changed meanwhile. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.round();
      } while (this.again && !this.stopped);
    })()
      .catch((err: Error) => logger.error({ error: err.message }, 'ListO: the plan could not be sent'))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async round() {
    const url = await this.url();
    if (!url) return;
    const accounts = (await this.prisma.listoAccount.findMany({ where: { url, user: { disabled: false } } })).filter((a) => (this.waitUntil.get(a.userId) ?? 0) <= Date.now());
    if (accounts.length === 0) return;
    const items = await this.items(accounts.map((a) => a.userId));
    for (const account of accounts) {
      if (this.stopped) return;
      this.sendingTo = account.userId;
      try {
        await this.send(account, items.get(account.userId) ?? []);
      } finally {
        this.sendingTo = null;
      }
    }
  }

  private async send(account: ListoAccount, items: ListoItem[]) {
    const { userId } = account;
    const client = new ListoClient(account.url, account.token, this.fetchFn);
    const keyOf = (x: { mediaType: string; tmdbId: number; season: number | null; episode: number | null }) =>
      [userId, x.mediaType, x.tmdbId, x.season ?? NONE, x.episode ?? NONE].join('|');
    const known = new Map((await this.prisma.listoEntry.findMany({ where: { userId } })).map((e) => [keyOf(e), e]));
    const host = hostOf(account.url);
    let sent = 0;
    let error = '';
    for (const item of items) {
      if (this.stopped) return;
      const key = keyOf(item);
      const entry = known.get(key);
      const before = parse<ListoValues>(entry?.sent) ?? {};
      const change = differences(item.values, before);
      if (entry && Object.keys(change).length === 0) continue;
      const values = JSON.stringify(item.values);
      const no = this.refused.get(key);
      if (no && no.values === values && no.until > Date.now()) continue;
      // Disconnected, or on another list, while this round was going on
      const now = await this.prisma.listoAccount.findUnique({ where: { userId }, select: { token: true } });
      if (now?.token !== account.token) return;
      try {
        await this.put(client, userId, item, entry?.entryId ?? null, change, before);
        this.refused.delete(key);
        sent++;
        logger.debug({ host, title: item.title, mediaType: item.mediaType, tmdbId: item.tmdbId, season: item.season, episode: item.episode, change }, 'ListO: entry sent');
      } catch (err) {
        if (err instanceof ListoRefused) {
          this.refused.set(key, { values, until: Date.now() + REFUSED_MS });
          logger.warn({ host, title: item.title, mediaType: item.mediaType, tmdbId: item.tmdbId, season: item.season, episode: item.episode, error: err.message }, 'ListO refused an entry');
          continue;
        }
        if (!(err instanceof ListoDown)) throw err;
        error = err.message;
        this.waitUntil.set(userId, Date.now() + err.waitMs);
        break;
      }
    }
    if (sent > 0) logger.info({ host, sent }, 'ListO: entries of the plan sent');
    // Said once, until it works again
    if (error && error !== account.error) logger.warn({ host, error }, 'ListO: the plan is not sent for now');
    await this.prisma.listoAccount.updateMany({ where: { userId, token: account.token }, data: { error, ...(error ? {} : { syncedAt: new Date() }) } });
  }

  /** Creates an entry, or changes the one there is; what went is kept at once. */
  private async put(client: ListoClient, userId: string, item: ListoItem, entryId: number | null, change: ListoValues, before: ListoValues) {
    const id = { userId, mediaType: item.mediaType as string, tmdbId: item.tmdbId, season: item.season ?? NONE, episode: item.episode ?? NONE };
    const where = { userId_mediaType_tmdbId_season_episode: id };
    const values = JSON.stringify(item.values);
    if (entryId !== null) {
      if (await client.update(entryId, change)) {
        // Also what is no longer known: it was sent, and it is still there
        await this.prisma.listoEntry.updateMany({ where: id, data: { sent: JSON.stringify({ ...before, ...change }) } });
        return;
      }
      // Deleted on ListO: the plan has something new to say, so it comes back
      await this.prisma.listoEntry.deleteMany({ where: id });
    }
    const made = await client.create(item);
    // Kept before the change below: if that fails the next round changes this same entry
    await this.prisma.listoEntry.upsert({ where, create: { ...id, entryId: made.id, sent: made.existed ? '{}' : values }, update: { entryId: made.id, sent: made.existed ? '{}' : values } });
    if (!made.existed) return;
    if (!(await client.update(made.id, item.values))) throw new ListoRefused('ListO says the entry is there, but does not let it be changed');
    await this.prisma.listoEntry.updateMany({ where: id, data: { sent: values } });
  }

  // What each entry should be

  /** The entries of what these users added to the plan. */
  private async items(userIds: string[]): Promise<Map<string, ListoItem[]>> {
    const out = new Map<string, ListoItem[]>(userIds.map((id) => [id, []]));
    const films = await this.prisma.publishPlanEntry.findMany({
      where: { addedById: { in: userIds }, status: { not: PLAN_DROPPED } },
      include: { torrents: { orderBy: { position: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
    const byFilm = await this.films(films);
    for (const f of films) {
      const item = byFilm.get(f.id);
      if (item) out.get(f.addedById!)!.push(item);
    }
    const owners = new Map(
      (await this.prisma.publishSeries.findMany({ where: { addedById: { in: userIds } }, select: { tmdbId: true, addedById: true } })).map((s) => [s.tmdbId, s.addedById!])
    );
    if (owners.size > 0) {
      const series = (await this.sources.series()).filter((s) => owners.has(s.tmdbId));
      const ids = series.flatMap((s) => s.seasons.flatMap((x) => [x.pack?.upload.id, ...x.episodes.map((e) => e.upload?.id)]));
      const uploads = await this.uploads(ids);
      for (const s of series) {
        out.get(owners.get(s.tmdbId)!)!.push(
          ...seriesItems(s, (id) => {
            const u = uploads.get(id);
            return u ? detailsOf({ names: [u.releaseName, u.filename].filter((n): n is string => Boolean(n)), analysis: analysisOf(u.mediaInfo), made: 'webdl' }) : {};
          })
        );
      }
    }
    return out;
  }

  private async uploads(ids: Iterable<string | null | undefined>) {
    const rows = await inChunks(ids, (id) => this.prisma.upload.findMany({ where: { id: { in: id } }, select: { id: true, status: true, filename: true, releaseName: true, mediaInfo: true } }));
    return new Map(rows.map((u) => [u.id, u]));
  }

  private async films(films: PlanEntryWithTorrents[]): Promise<Map<string, ListoItem>> {
    const [tracker, linked, web] = await Promise.all([
      readTracker(this.prisma),
      linkedTo(this.prisma, films),
      this.prisma.publishWebFilm.findMany({ where: { tmdbId: { not: null } }, select: { tmdbId: true, uploadId: true, upload: { select: { status: true } } }, orderBy: { createdAt: 'asc' } }),
    ]);
    const released = new Map(tracker.uploads.map((u) => [u.id, u]));
    // One joined into another file or left out for it (issue #238) counts only when it is alone
    const leftOut = (w: (typeof web)[number]) => ['MERGED', 'SKIPPED'].includes(w.upload.status);
    const webOf = new Map([...web.filter(leftOut), ...web.filter((w) => !leftOut(w))].map((w) => [w.tmdbId!, w.uploadId]));

    const pairs = await this.prisma.publishDvPair.findMany({ where: { tmdbId: { not: null }, outputUploadId: { not: null } }, select: { tmdbId: true, outputUploadId: true }, orderBy: { createdAt: 'asc' } });
    const joined = new Map(pairs.map((p) => [p.tmdbId!, p.outputUploadId!]));

    /** The file of a film: the WEB-DL that arrived, the merged one, or the one of its .torrent. */
    const fileOf = (f: PlanEntryWithTorrents): string | null => {
      // With the Dolby Vision of a WEB-DL (issue #272): the joined file, else the disc's, never the WEB-DL
      if (f.discDv && (joined.get(f.tmdbId) || f.torrents.length === 0)) return joined.get(f.tmdbId) ?? null;
      if (f.webDl || f.torrents.length === 0) return webOf.get(f.tmdbId) ?? null;
      if (f.torrents.length < MAX_PLAN_TORRENTS && !f.mergePlanId) return linked.uploads.get(f.torrents[0].infoHash)?.id ?? null;
      const pairId = f.mergePlanId ? linked.mergePlans.get(f.mergePlanId)?.pairId : null;
      return (pairId && linked.pairs.get(pairId)?.outputUploadId) || null;
    };
    const files = new Map(films.map((f) => [f.id, fileOf(f)]));
    const uploads = await this.uploads(files.values());

    const out = new Map<string, ListoItem>();
    for (const f of films) {
      const uploadId = files.get(f.id);
      const upload = uploadId ? uploads.get(uploadId) : undefined;
      const status = filmStatus(f.status, upload?.status ?? null);
      if (!status) continue;
      const mine = f.releaseId ? released.get(f.releaseId) : undefined;
      // Of a merge the video counts, never the one that gives the Italian audio
      const sources = f.torrents.map((t) => linked.sources.get(t.infoHash)).filter((s) => s !== undefined);
      const video = sources.find((s) => (s.label ?? '').toUpperCase() !== 'ITA') ?? sources[0];
      const web = f.webDl || (f.torrents.length === 0 && Boolean(upload));
      const made = web ? 'webdl' : video && linked.rips.has(video.name) ? 'remux' : null;
      const names = [mine?.name, upload?.releaseName, upload?.filename, video?.name].filter((n): n is string => Boolean(n));
      out.set(f.id, {
        mediaType: 'movie',
        tmdbId: f.tmdbId,
        season: null,
        episode: null,
        title: f.title,
        values: { status, ...detailsOf({ names, type: mine?.type, resolution: mine?.resolution, analysis: analysisOf(upload?.mediaInfo), made }) },
      });
    }
    return out;
  }
}
