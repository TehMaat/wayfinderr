/**
 * The models of the plan's webhook (issue #218), without sending anything: the placeholders
 * {{name}} filled in the address, the headers and the body, and the checks done when they are saved.
 *
 * A body that starts with { or [ is JSON: a placeholder inside a string is escaped for JSON, one
 * outside a string becomes a JSON value (a number, a quoted text or null). Any other body is plain
 * text, with the values as they are. In the address the values are URL-encoded.
 */

/** What happened: today only a film added to the plan. */
export const WEBHOOK_EVENTS = ['plan.added'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_METHODS = ['POST', 'PUT', 'PATCH', 'GET'] as const;
export type WebhookMethod = (typeof WEBHOOK_METHODS)[number];

/** The values of one call. A number is null when unknown. */
export interface WebhookVars {
  event: WebhookEvent;
  tmdb_id: number;
  /** "tt0000123", "" when unknown. */
  imdb_id: string;
  title: string;
  original_title: string;
  year: number | null;
  release_date: string;
  status: string;
  source: string;
  note: string;
}

export const WEBHOOK_PLACEHOLDERS = [
  'event',
  'tmdb_id',
  'imdb_id',
  'title',
  'original_title',
  'year',
  'release_date',
  'status',
  'source',
  'note',
] as const satisfies readonly (keyof WebhookVars)[];

/** The film of the "Test" button and of the checks when saving: made up. */
export const SAMPLE_VARS: WebhookVars = {
  event: 'plan.added',
  tmdb_id: 123456,
  imdb_id: 'tt0123456',
  title: 'The "Sample" Film',
  original_title: 'Le Film d\'exemple',
  year: 2001,
  release_date: '2001-02-03',
  status: 'todo',
  source: 'Example saga',
  note: 'a note\non two lines',
};

/** The variables of a film of the plan. */
export const varsOf = (
  event: WebhookEvent,
  e: { tmdbId: number; imdbId: number; title: string; originalTitle: string; releaseDate: string; status: string; sourceTitle?: string; source?: string; note: string }
): WebhookVars => {
  const year = Number.parseInt(e.releaseDate.slice(0, 4), 10);
  return {
    event,
    tmdb_id: e.tmdbId,
    imdb_id: e.imdbId > 0 ? `tt${String(e.imdbId).padStart(7, '0')}` : '',
    title: e.title,
    original_title: e.originalTitle,
    year: Number.isInteger(year) && year > 0 ? year : null,
    release_date: e.releaseDate,
    status: e.status,
    source: e.sourceTitle || e.source || '',
    note: e.note,
  };
};

export class WebhookTemplateError extends Error {}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

const valueOf = (vars: WebhookVars, name: string): string | number | null => {
  if (!(WEBHOOK_PLACEHOLDERS as readonly string[]).includes(name)) throw new WebhookTemplateError(`unknown placeholder: ${name}`);
  return vars[name as keyof WebhookVars];
};

/** Checks that every placeholder of a text is known. */
export const checkPlaceholders = (text: string) => {
  for (const m of text.matchAll(PLACEHOLDER)) valueOf(SAMPLE_VARS, m[1]);
};

const text = (v: string | number | null) => (v === null ? '' : String(v));

/** Fills a text as it is (plain text, header values). */
export const fillText = (template: string, vars: WebhookVars) => template.replace(PLACEHOLDER, (_, name: string) => text(valueOf(vars, name)));

/** Fills an address, URL-encoding the values. */
export const fillUrl = (template: string, vars: WebhookVars) =>
  template.replace(PLACEHOLDER, (_, name: string) => encodeURIComponent(text(valueOf(vars, name))));

/** Whether a body is a JSON model. */
export const isJsonBody = (template: string) => /^\s*[[{]/.test(template);

/** Fills a JSON model: inside a string the value is escaped, outside it is a JSON value. */
export const fillJson = (template: string, vars: WebhookVars): string => {
  let out = '';
  let inString = false;
  let i = 0;
  while (i < template.length) {
    const c = template[i];
    if (c === '{' && template[i + 1] === '{') {
      PLACEHOLDER.lastIndex = i;
      const m = PLACEHOLDER.exec(template);
      if (m && m.index === i) {
        const v = valueOf(vars, m[1]);
        out += inString ? JSON.stringify(text(v)).slice(1, -1) : JSON.stringify(v);
        i += m[0].length;
        continue;
      }
    }
    if (inString && c === '\\') {
      out += c + (template[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (c === '"') inString = !inString;
    out += c;
    i++;
  }
  return out;
};

/** The body sent when none is set: every value, as JSON. */
export const defaultBody = (vars: WebhookVars) => JSON.stringify(vars);

/** The body of a call and its type. */
export const fillBody = (template: string, vars: WebhookVars): { body: string; contentType: string } => {
  if (template.trim() === '') return { body: defaultBody(vars), contentType: 'application/json' };
  if (isJsonBody(template)) return { body: fillJson(template, vars), contentType: 'application/json' };
  return { body: fillText(template, vars), contentType: 'text/plain; charset=utf-8' };
};

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** The headers, one "Name: value" a line (also "\n" written as two characters, for the .env file). */
export const parseHeaders = (raw: string): [string, string][] =>
  raw
    .split(/\r?\n|\\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map((l) => {
      const at = l.indexOf(':');
      const name = at > 0 ? l.slice(0, at).trim() : '';
      if (!HEADER_NAME.test(name)) throw new WebhookTemplateError('a header is not "Name: value"');
      return [name, l.slice(at + 1).trim()];
    });

/** Checks a body model; throws WebhookTemplateError with the reason. */
export const checkBody = (template: string) => {
  checkPlaceholders(template);
  if (!isJsonBody(template)) return;
  for (const vars of [SAMPLE_VARS, { ...SAMPLE_VARS, imdb_id: '', year: null }]) {
    try {
      JSON.parse(fillJson(template, vars));
    } catch {
      throw new WebhookTemplateError('the body starts like JSON but is not valid JSON');
    }
  }
};

/** Checks the headers; throws WebhookTemplateError with the reason. */
export const checkHeaders = (raw: string) => {
  for (const [, value] of parseHeaders(raw)) checkPlaceholders(value);
};
