// The messages of the backend (#120): the texts it sends to the interface as errors of the API
// ({ error: '…' }), as message fields of what it returns (message, reason, holdMessage,
// torrentMessage, releaseMessage, reasonMessage…) or as errors (new Error('…')) that reach it
// through error.message. The interface translates them with tr() (lib/api.ts, lib/useRealtime.ts);
// scripts/i18n-check.mjs fails if one has no Italian translation in lib/i18n/it.ts. The values of a
// template (${…}) become the placeholders {a}, {b}, {c}… in the order they appear.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ts = createRequire(import.meta.url)('typescript');
const backend = path.resolve(here, '..', '..', 'backend', 'src');
const NAMES = 'abcdefghij';
const FIELDS = /^(error|message|reason|holdMessage|torrentMessage|releaseMessage|reasonMessage|mergeReasonMessage|spaceMessage|apiRestartError|lastError)$/;

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

/** A string literal, a template or a + of them, as a text with placeholders; null otherwise. */
function textOf(node) {
  let i = 0;
  const walk = (n) => {
    if (ts.isParenthesizedExpression(n)) return walk(n.expression);
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => `{${NAMES[i++]}}` + s.literal.text).join('');
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = walk(n.left);
      const r = walk(n.right);
      return l === null && r === null ? null : (l ?? `{${NAMES[i++]}}`) + (r ?? `{${NAMES[i++]}}`);
    }
    return null;
  };
  return walk(node);
}

/** Every message of the backend, with the file it comes from. */
export function serverMessages() {
  const out = new Map();
  const root = path.resolve(backend, '..', '..');
  const add = (text, file) => {
    if (text && /[A-Za-z]{2}/.test(text.replace(/\{\w\}/g, '')) && (/\s/.test(text.trim()) || /^[A-Z][a-z]+/.test(text)) && !out.has(text)) out.set(text, path.relative(root, file));
  };
  for (const file of files(backend)) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true);
    const visit = (n) => {
      if (ts.isPropertyAssignment(n) && FIELDS.test(n.name.getText(sf))) {
        const v = n.initializer;
        if (ts.isConditionalExpression(v)) [v.whenTrue, v.whenFalse].forEach((b) => add(textOf(b), file));
        else add(textOf(v), file);
        // The parts of a message built from other templates (`…${x ? `. Its twin may be ${y}` : ''}`)
        const inner = (m) => {
          if (m !== v && (ts.isTemplateExpression(m) || ts.isNoSubstitutionTemplateLiteral(m))) add(textOf(m), file);
          ts.forEachChild(m, inner);
        };
        inner(v);
      }
      if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText(sf)) && n.arguments?.length) add(textOf(n.arguments[0]), file);
      // Helpers that write parts of messages (describe…, why…): their templates
      if ((ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) && /^(describe\w*|why)$/.test(n.name?.getText(sf) ?? '')) {
        const inner = (m) => {
          if (ts.isTemplateExpression(m) || ts.isNoSubstitutionTemplateLiteral(m) || (ts.isStringLiteral(m) && /\s/.test(m.text))) add(textOf(m), file);
          ts.forEachChild(m, inner);
        };
        inner(n);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [text, file] of serverMessages()) console.log(`${file}\t${text}`);
}
