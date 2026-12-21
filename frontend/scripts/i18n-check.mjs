// Translation check (#120), run by `npm test`: every text passed to t(), tk(), tn() or tx() in app/,
// components/ and lib/, and every message of the backend (scripts/server-messages.mjs, translated
// by tr()), must have its Italian translation in lib/i18n/it.ts, with the same {placeholders}.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serverMessages } from './server-messages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STR = String.raw`'((?:[^'\\]|\\.)*)'`;
const CALLS = [
  new RegExp(String.raw`(?<![\w.])(?:t|tk)\(\s*${STR}`, 'g'),
  new RegExp(String.raw`(?<![\w.])tn\([^']*?,\s*${STR}\s*,\s*${STR}`, 'g'),
];
const TX = new RegExp(String.raw`(?<![\w.])tx\(\s*${STR}\s*,\s*${STR}`, 'g');
const unquote = (s) => s.replace(/\\(.)/g, (m, c) => (c === 'n' ? '\n' : c));

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'i18n' ? [] : files(p);
    return /\.(ts|tsx)$/.test(e.name) && !p.endsWith(path.join('lib', 'i18n.ts')) ? [p] : [];
  });
}

export function used() {
  const out = new Map();
  for (const f of ['app', 'components', 'lib'].flatMap((d) => files(path.join(root, d)))) {
    const text = fs.readFileSync(f, 'utf8');
    for (const re of CALLS) {
      for (const m of text.matchAll(re)) for (const s of m.slice(1)) if (s !== undefined) out.set(unquote(s), path.relative(root, f));
    }
    // tx('context', 'text'): the key is "context|text" (#229)
    for (const m of text.matchAll(TX)) out.set(`${unquote(m[1])}|${unquote(m[2])}`, path.relative(root, f));
  }
  return out;
}

export function dictionary() {
  const text = fs.readFileSync(path.join(root, 'lib', 'i18n', 'it.ts'), 'utf8');
  const out = new Map();
  for (const m of text.matchAll(new RegExp(String.raw`^\s*${STR}\s*:\s*${STR},?\s*$`, 'gm'))) out.set(unquote(m[1]), unquote(m[2]));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const it = dictionary();
  const missing = [...used(), ...serverMessages()].filter(([k]) => !it.has(k)).map(([k, f]) => `${f}: ${k}`);
  const wrong = [...it].filter(([k, v]) => ph(k) !== ph(v)).map(([k]) => k);
  // tr() of lib/i18n.ts reads a backend message with each key as a pattern, built the same way:
  // a key it cannot compile would break the translation of every message (a placeholder used twice, #192)
  const broken = [...it.keys()].filter((k) => {
    if (!k.includes('{')) return false;
    const seen = new Set();
    const re = k
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\\{(\w+)\\\}/g, (_, name) => (seen.has(name) ? `\\k<${name}>` : (seen.add(name), `(?<${name}>.+?)`)));
    try {
      new RegExp(`^${re}$`, 's');
      return false;
    } catch {
      return true;
    }
  });
  for (const m of missing) console.error(`missing Italian translation · ${m}`);
  for (const w of wrong) console.error(`placeholders differ · ${w}`);
  for (const b of broken) console.error(`not a valid pattern for tr() · ${b}`);
  if (missing.length || wrong.length || broken.length) process.exit(1);
  console.log(`i18n: ${it.size} Italian translations, none missing.`);
}
