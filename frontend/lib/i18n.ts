// Interface languages (#120). The English text is the key, as in gettext: t('Servers') returns the
// English text or, with Italian, the translation in i18n/it.ts. `npm test` runs
// scripts/i18n-check.mjs, which fails if a text passed to t(), tn() or tk(), or a message of the
// backend, has no translation. The language is read once, when the page loads in the browser (the
// server renders only the loading screen): changing it reloads the page.

import it from '@/lib/i18n/it';

export type Lang = 'en' | 'it';
export const LANGS: Lang[] = ['en', 'it'];
const DICTIONARIES: Partial<Record<Lang, Record<string, string>>> = { it };
const STORAGE_KEY = 'wayfinderr-lang';

/** The language chosen on this device, if any. */
export function savedLang(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return LANGS.includes(v as Lang) ? (v as Lang) : null;
  } catch {
    return null; // storage unavailable
  }
}

/** The browser language, if the app knows it; English otherwise. */
export function browserLang(languages: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : []): Lang {
  for (const l of languages) {
    const short = String(l || '').slice(0, 2).toLowerCase();
    if (LANGS.includes(short as Lang)) return short as Lang;
  }
  return 'en';
}

let current: Lang = typeof window !== 'undefined' ? (savedLang() ?? browserLang()) : 'en';
if (typeof document !== 'undefined') document.documentElement.lang = current;

export function lang(): Lang {
  return current;
}

/** Saves the choice and reloads the page in the new language. */
export function chooseLang(value: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // storage unavailable: the language lasts for this page only
  }
  location.reload();
}

type Params = Record<string, string | number | null | undefined>;

function fill(text: string, params?: Params): string {
  return params ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k] ?? '') : m)) : text;
}

/** The text in the current language, with the {name} placeholders filled in. */
export function t(text: string, params?: Params): string {
  const dict = DICTIONARIES[current];
  return fill(dict ? (dict[text] ?? text) : text, params);
}

/** Singular or plural depending on n; {n} is n. */
export function tn(n: number, one: string, other: string, params?: Params): string {
  return t(n === 1 ? one : other, { n, ...params });
}

/**
 * A text that is the same in English as another with a different meaning (issue #229: "Missing", the
 * page, and "Missing", a value not set): the Italian is under the key "context|text".
 */
export function tx(context: string, text: string, params?: Params): string {
  const dict = DICTIONARIES[current];
  return fill(dict?.[`${context}|${text}`] ?? text, params);
}

/** Marks a text to translate later with t(), without translating it now. */
export const tk = (text: string) => text;

/** The locale for Intl and toLocaleString. */
export function locale(): string {
  return current === 'it' ? 'it-IT' : 'en-GB';
}

let patterns: [RegExp, string][] | null = null;

/**
 * Translates a message that is already filled in, such as an error from the backend ("Server 3 not
 * found"): first the exact text, then the keys with placeholders, whose values are translated in
 * turn; a message made of known parts joined with ", ", " · " or "; " is translated part by part.
 * Unknown messages stay as they are.
 */
export function tr(message: string | null | undefined): string {
  if (!message) return message ?? '';
  return (DICTIONARIES[current] && known(message, 0)) || message;
}

function known(message: string, depth: number): string | null {
  const dict = DICTIONARIES[current]!;
  if (message in dict) return dict[message];
  if (depth > 4) return null;
  if (depth === 0 && /, | · |; /.test(message)) {
    const parts = message.split(/(, | · |; )/);
    const out = parts.map((p, i) => (i % 2 ? p : known(p, 1)));
    if (out.every((p) => p !== null)) return out.join('');
  }
  patterns ??= Object.entries(dict)
    // a key made only of placeholders and punctuation would match anything
    .filter(([k]) => k.includes('{') && /[A-Za-z]{3}/.test(k.replace(/\{\w+\}/g, '')))
    .map(([k, v]): [RegExp, string] => {
      // a placeholder used twice must match the same text: a named group can be defined only once
      const seen = new Set<string>();
      const re = k
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\\\{(\w+)\\\}/g, (_, name: string) => (seen.has(name) ? `\\k<${name}>` : (seen.add(name), `(?<${name}>.+?)`)));
      return [new RegExp(`^${re}$`, 's'), v];
    })
    .sort((a, b) => b[0].source.length - a[0].source.length);
  for (const [re, value] of patterns) {
    const m = re.exec(message);
    if (m) {
      const groups: Params = {};
      for (const [k, v] of Object.entries(m.groups ?? {})) groups[k] = known(v, depth + 1) ?? v;
      return fill(value, groups);
    }
  }
  return null;
}
