#!/usr/bin/env node
// The diagrams of the documentation, in English and Italian: from docs/diagrams/<name>.<lang>.mmd
// (Mermaid) to docs/img/diagrams/<name>.<lang>-light.svg (light theme) and -dark.svg (dark theme).
//
// Every SVG starts with a comment holding the SHA-256 of its source, so --check can tell, without
// a browser, whether a diagram was redrawn after its source changed.
//
// Usage:
//   node scripts/docs-diagrams.mjs           redraws the changed diagrams (--all: every one)
//   node scripts/docs-diagrams.mjs --check   only compares the hashes
//
// It renders with @mermaid-js/mermaid-cli (pinned below) through npx, and a Chromium: Puppeteer's,
// or CHROME_PATH.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = join(ROOT, 'docs', 'diagrams');
const OUT = join(ROOT, 'docs', 'img', 'diagrams');
export const MERMAID_CLI = '@mermaid-js/mermaid-cli@11.4.2';

/** The variants of every diagram: file suffix and Mermaid theme. */
export const VARIANTS = [
  { suffix: '-light', theme: 'default' },
  { suffix: '-dark', theme: 'dark' },
];

export const sourceHash = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
export const hashComment = (name, hash) => `<!-- docs/diagrams/${name}.mmd sha256:${hash} -->`;

/** The SHA-256 at the top of an SVG, or null. */
export function svgHash(svg) {
  return /^<!-- docs\/diagrams\/[\w.-]+\.mmd sha256:([0-9a-f]{64}) -->/.exec(svg)?.[1] ?? null;
}

export function diagramNames(dir = SOURCES) {
  return readdirSync(dir).filter((f) => f.endsWith('.mmd')).map((f) => f.slice(0, -4)).sort();
}

/** The diagrams whose SVG is missing or does not match the source. */
export function stale(root = ROOT) {
  const out = [];
  for (const name of diagramNames(join(root, 'docs', 'diagrams'))) {
    const hash = sourceHash(readFileSync(join(root, 'docs', 'diagrams', `${name}.mmd`), 'utf8'));
    for (const { suffix } of VARIANTS) {
      const svg = join(root, 'docs', 'img', 'diagrams', `${name}${suffix}.svg`);
      if (!existsSync(svg) || svgHash(readFileSync(svg, 'utf8')) !== hash) out.push(`${name}${suffix}.svg`);
    }
  }
  return out;
}

function chrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const p of ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(p)) return p;
  }
  return null;
}

function render(name, all) {
  const source = readFileSync(join(SOURCES, `${name}.mmd`), 'utf8');
  const hash = sourceHash(source);
  const work = mkdtempSync(join(tmpdir(), 'wayfinderr-diagrams-'));
  try {
    const browser = chrome();
    const puppeteer = join(work, 'puppeteer.json');
    writeFileSync(puppeteer, JSON.stringify({ ...(browser ? { executablePath: browser } : {}), args: ['--no-sandbox'] }));
    const config = join(work, 'mermaid.json');
    writeFileSync(config, JSON.stringify({ flowchart: { htmlLabels: true, curve: 'basis' }, fontFamily: 'Helvetica, Arial, sans-serif' }));
    for (const { suffix, theme } of VARIANTS) {
      const target = join(OUT, `${name}${suffix}.svg`);
      if (!all && existsSync(target) && svgHash(readFileSync(target, 'utf8')) === hash) continue;
      const raw = join(work, `${name}${suffix}.svg`);
      const [cmd, args] = process.env.MMDC ? [process.env.MMDC, []] : ['npx', ['--yes', '-p', MERMAID_CLI, 'mmdc']];
      const r = spawnSync(cmd, [...args, '-q', '-p', puppeteer, '-c', config, '-t', theme, '-b', 'transparent', '-i', join(SOURCES, `${name}.mmd`), '-o', raw], {
        stdio: 'inherit',
        env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: browser ? '1' : (process.env.PUPPETEER_SKIP_DOWNLOAD ?? '') },
      });
      if (r.status !== 0) throw new Error(`mmdc failed on ${name}.mmd (${theme})`);
      writeFileSync(target, `${hashComment(name, hash)}\n${readFileSync(raw, 'utf8')}`);
      console.log(`docs/img/diagrams/${name}${suffix}.svg`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const bad = stale();
    if (bad.length > 0) {
      console.error(`Diagrams out of date (run node scripts/docs-diagrams.mjs): ${bad.join(', ')}`);
      process.exitCode = 1;
    } else console.log('Diagrams up to date');
    return;
  }
  mkdirSync(OUT, { recursive: true });
  const names = diagramNames();
  for (const name of names) render(name, args.includes('--all'));
  // SVGs left without a source are removed
  const expected = new Set(names.flatMap((n) => VARIANTS.map((v) => `${n}${v.suffix}.svg`)));
  for (const f of readdirSync(OUT)) {
    if (f.endsWith('.svg') && !expected.has(f)) {
      rmSync(join(OUT, f));
      console.log(`removed docs/img/diagrams/${f}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
