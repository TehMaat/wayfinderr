/**
 * The plan's webhook (issue #218): when films are added to the plan, by hand or in bulk, a call per
 * film goes to the address of the settings, one after the other and never in the way of the
 * addition. Not when the plan is imported from bookrr. At most two tries, each with a timeout; the
 * outcome goes to the log with the host only, never the headers or the address with its query.
 */
import logger from '../../config/logger.js';
import { db } from '../../services/database.js';
import { sleep } from './http.js';
import { readSettings } from './settings.js';
import {
  fillBody,
  fillText,
  fillUrl,
  parseHeaders,
  SAMPLE_VARS,
  varsOf,
  WebhookEvent,
  WebhookMethod,
  WebhookTemplateError,
  WebhookVars,
} from './webhookTemplate.js';

export const WEBHOOK_TIMEOUT_MS = 10_000;
const TRIES = 2;
const RETRY_AFTER_MS = 5_000;
/** How much of the answer of a refused call is read, and how much of it is kept (issue #233). */
const ANSWER_BYTES = 4096;
const ANSWER_CHARS = 300;

export interface WebhookConfig {
  url: string;
  method: WebhookMethod;
  headers: string;
  body: string;
}

export interface WebhookResult {
  ok: boolean;
  /** The HTTP status of the last try, 0 when there was no answer. */
  status: number;
  /** Why it failed, "" when ok. */
  error: string;
}

type Fetch = typeof fetch;
type Film = Parameters<typeof varsOf>[1];

/** The webhook of the settings, null while its address is empty. */
export const webhookConfig = async (): Promise<WebhookConfig | null> => {
  const s = await readSettings(db.client);
  if (!s.PLAN_WEBHOOK_URL) return null;
  return { url: s.PLAN_WEBHOOK_URL, method: s.PLAN_WEBHOOK_METHOD as WebhookMethod, headers: s.PLAN_WEBHOOK_HEADERS, body: s.PLAN_WEBHOOK_BODY };
};

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '?';
  }
};

/**
 * The start of the answer of a refused call, on one line: the service usually says there why (a 422
 * names the field it did not like). At most ANSWER_BYTES are read, so a huge answer is not kept.
 */
export const answerOf = async (res: Response): Promise<string> => {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < ANSWER_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.length;
    }
  } catch {
    // what was read so far is enough
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const text = Buffer.concat(chunks).subarray(0, ANSWER_BYTES).toString('utf8').replace(/\s+/g, ' ').trim();
  return text.length > ANSWER_CHARS ? `${text.slice(0, ANSWER_CHARS)}…` : text;
};

/** The request of a call. */
export const requestOf = (cfg: WebhookConfig, vars: WebhookVars): { url: string; init: RequestInit } => {
  const headers = new Headers();
  for (const [name, value] of parseHeaders(cfg.headers)) headers.set(name, fillText(value, vars));
  const init: RequestInit = { method: cfg.method, headers };
  if (cfg.method !== 'GET') {
    const { body, contentType } = fillBody(cfg.body, vars);
    if (!headers.has('content-type')) headers.set('content-type', contentType);
    init.body = body;
  }
  return { url: fillUrl(cfg.url, vars), init };
};

export class PlanWebhook {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private config: () => Promise<WebhookConfig | null> = webhookConfig,
    private fetchFn: Fetch = (...a) => fetch(...a),
    private timeoutMs = WEBHOOK_TIMEOUT_MS,
    private retryAfterMs = RETRY_AFTER_MS
  ) {}

  /** Makes a call, with a second try when there is no answer or the service fails (5xx, 429). */
  async call(cfg: WebhookConfig, vars: WebhookVars): Promise<WebhookResult> {
    let last: WebhookResult = { ok: false, status: 0, error: '' };
    for (let n = 1; n <= TRIES; n++) {
      try {
        const { url, init } = requestOf(cfg, vars);
        const res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
        if (res.ok) {
          await res.body?.cancel().catch(() => undefined);
          return { ok: true, status: res.status, error: '' };
        }
        const answer = await answerOf(res);
        last = { ok: false, status: res.status, error: answer ? `HTTP ${res.status}: ${answer}` : `HTTP ${res.status}` };
        if (res.status < 500 && res.status !== 429) break;
      } catch (err) {
        const e = err as Error;
        last = { ok: false, status: 0, error: e.name === 'TimeoutError' ? 'no answer in time' : e.message };
        if (err instanceof WebhookTemplateError) break;
      }
      if (n < TRIES) await sleep(this.retryAfterMs);
    }
    return last;
  }

  /** Queues a call per film, after those already queued. */
  notify(event: WebhookEvent, films: Film[]) {
    for (const film of films) {
      this.queue = this.queue.then(() => this.send(event, film)).catch(() => undefined);
    }
  }

  /** Resolves when the queued calls are done (for the tests). */
  idle() {
    return this.queue;
  }

  /** The call of the "Test" button, with a made-up film; it goes to the log like the others (issue #233). */
  async test(): Promise<WebhookResult> {
    const cfg = await this.config();
    if (!cfg) return { ok: false, status: 0, error: 'Set the webhook address first' };
    const r = await this.call(cfg, SAMPLE_VARS);
    this.log({ event: 'test', tmdbId: SAMPLE_VARS.tmdb_id, host: hostOf(cfg.url) }, r);
    return r;
  }

  private async send(event: WebhookEvent, film: Film) {
    const cfg = await this.config();
    if (!cfg) return;
    const r = await this.call(cfg, varsOf(event, film));
    this.log({ event, tmdbId: film.tmdbId, host: hostOf(cfg.url) }, r);
  }

  private log(where: { event: string; tmdbId: number | string; host: string }, r: WebhookResult) {
    if (r.ok) logger.info({ ...where, status: r.status }, 'Plan webhook called');
    else logger.warn({ ...where, status: r.status, error: r.error }, 'Plan webhook failed');
  }
}

export const planWebhook = new PlanWebhook();
