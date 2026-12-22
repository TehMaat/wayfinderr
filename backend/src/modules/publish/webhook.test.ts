// The plan's webhook (issue #218): the placeholders, the checks, the calls and their tries
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import logger from '../../config/logger.js';
import { answerOf, PlanWebhook, requestOf, WebhookConfig } from './webhook.js';
import {
  checkBody,
  checkHeaders,
  fillBody,
  fillJson,
  fillUrl,
  parseHeaders,
  SAMPLE_VARS,
  varsOf,
  WebhookTemplateError,
} from './webhookTemplate.js';

const film = {
  tmdbId: 4242,
  imdbId: 98765,
  title: 'A "Quoted" Film',
  originalTitle: 'Un film',
  releaseDate: '1999-03-31',
  status: 'todo',
  source: 'saga',
  sourceTitle: 'Example saga',
  note: '',
};

test('webhook: the values of a film', () => {
  const v = varsOf('plan.added', film);
  assert.equal(v.imdb_id, 'tt0098765');
  assert.equal(v.year, 1999);
  assert.equal(v.source, 'Example saga');
  const none = varsOf('plan.added', { ...film, imdbId: 0, releaseDate: '' });
  assert.equal(none.imdb_id, '');
  assert.equal(none.year, null);
});

test('webhook: in JSON a placeholder is escaped inside a string and a JSON value outside', () => {
  const v = varsOf('plan.added', film);
  const out = fillJson('{"media_type":"movie","tmdb_id":{{tmdb_id}},"name":"{{ title }} ({{year}})","t":{{title}},"y":{{year}},"s":"todo"}', v);
  assert.deepEqual(JSON.parse(out), {
    media_type: 'movie',
    tmdb_id: 4242,
    name: 'A "Quoted" Film (1999)',
    t: 'A "Quoted" Film',
    y: 1999,
    s: 'todo',
  });
  assert.deepEqual(JSON.parse(fillJson('{"y":{{year}},"q":"a \\"{{year}}\\""}', { ...v, year: null })), { y: null, q: 'a ""' });
});

test('webhook: the body, empty, JSON or plain text', () => {
  const v = varsOf('plan.added', film);
  const empty = fillBody('', v);
  assert.equal(empty.contentType, 'application/json');
  assert.equal(JSON.parse(empty.body).tmdb_id, 4242);
  assert.equal(JSON.parse(empty.body).event, 'plan.added');
  const plain = fillBody('Added {{title}}', v);
  assert.deepEqual(plain, { body: 'Added A "Quoted" Film', contentType: 'text/plain; charset=utf-8' });
});

test('webhook: the address URL-encodes the values', () => {
  assert.equal(fillUrl('https://list.example.org/api/{{tmdb_id}}?q={{title}}', varsOf('plan.added', film)), 'https://list.example.org/api/4242?q=A%20%22Quoted%22%20Film');
});

test('webhook: headers and checks when saving', () => {
  assert.deepEqual(parseHeaders('Authorization: Bearer abc\n\nX-Kind: {{event}}'), [
    ['Authorization', 'Bearer abc'],
    ['X-Kind', '{{event}}'],
  ]);
  assert.deepEqual(parseHeaders('A: 1\\nB: 2'), [
    ['A', '1'],
    ['B', '2'],
  ]);
  assert.throws(() => parseHeaders('no colon'), WebhookTemplateError);
  assert.throws(() => checkHeaders('X: {{nope}}'), WebhookTemplateError);
  checkBody('{"tmdb_id":{{tmdb_id}},"imdb":"{{imdb_id}}","year":{{year}}}');
  checkBody('plain {{title}}');
  assert.throws(() => checkBody('{"tmdb_id":{{tmdb_id}}'), WebhookTemplateError);
  assert.throws(() => checkBody('{"a":"{{unknown}}"}'), WebhookTemplateError);
});

const cfg: WebhookConfig = {
  url: 'https://list.example.org/api/entries',
  method: 'POST',
  headers: 'Authorization: Bearer token-of-example',
  body: '{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}',
};

test('webhook: the request carries the method, the headers and the body', () => {
  const { url, init } = requestOf(cfg, SAMPLE_VARS);
  assert.equal(url, cfg.url);
  assert.equal(init.method, 'POST');
  const h = init.headers as Headers;
  assert.equal(h.get('authorization'), 'Bearer token-of-example');
  assert.equal(h.get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(init.body as string), { media_type: 'movie', tmdb_id: 123456, status: 'todo' });
  const get = requestOf({ ...cfg, method: 'GET', headers: 'Content-Type: text/x-mine' }, SAMPLE_VARS);
  assert.equal(get.init.body, undefined);
  assert.equal((get.init.headers as Headers).get('content-type'), 'text/x-mine');
});

const fakeFetch = (answers: (number | Error)[]) => {
  const calls: { url: string; body: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) });
    const a = answers.shift() ?? 200;
    if (a instanceof Error) throw a;
    return new Response(null, { status: a });
  }) as unknown as typeof fetch;
  return { f, calls };
};

test('webhook: a second try only when there is no answer or the service fails', async () => {
  let r = await new PlanWebhook(async () => cfg, fakeFetch([503, 201]).f, 1000, 0).call(cfg, SAMPLE_VARS);
  assert.deepEqual(r, { ok: true, status: 201, error: '' });

  const bad = fakeFetch([400, 200]);
  r = await new PlanWebhook(async () => cfg, bad.f, 1000, 0).call(cfg, SAMPLE_VARS);
  assert.deepEqual(r, { ok: false, status: 400, error: 'HTTP 400' });
  assert.equal(bad.calls.length, 1);

  const down = fakeFetch([new Error('connect refused'), new Error('connect refused')]);
  r = await new PlanWebhook(async () => cfg, down.f, 1000, 0).call(cfg, SAMPLE_VARS);
  assert.deepEqual(r, { ok: false, status: 0, error: 'connect refused' });
  assert.equal(down.calls.length, 2);
});

test('webhook: no answer in time', async () => {
  // AbortSignal.timeout does not keep the process alive: a timer of its own does, like a socket
  const slow = ((_: string, init: RequestInit) =>
    new Promise((_, reject) => {
      const alive = setTimeout(() => undefined, 5000);
      init.signal!.addEventListener('abort', () => {
        clearTimeout(alive);
        reject(init.signal!.reason);
      });
    })) as unknown as typeof fetch;
  const r = await new PlanWebhook(async () => cfg, slow, 20, 0).call(cfg, SAMPLE_VARS);
  assert.deepEqual(r, { ok: false, status: 0, error: 'no answer in time' });
});

test('webhook: one call per film, in order, and none without an address', async () => {
  const { f, calls } = fakeFetch([500, 500, 200, 200]);
  const hook = new PlanWebhook(async () => cfg, f, 1000, 0);
  hook.notify('plan.added', [film, { ...film, tmdbId: 7 }, { ...film, tmdbId: 8 }]);
  await hook.idle();
  assert.deepEqual(
    calls.map((c) => JSON.parse(c.body).tmdb_id),
    [4242, 4242, 7, 8]
  );

  const off = fakeFetch([]);
  const none = new PlanWebhook(async () => null, off.f, 1000, 0);
  none.notify('plan.added', [film]);
  await none.idle();
  assert.equal(off.calls.length, 0);
  assert.deepEqual(await none.test(), { ok: false, status: 0, error: 'Set the webhook address first' });
});

test('webhook: a refused call says why, with the start of the answer on one line (issue #233)', async () => {
  const answer = (body: string, status = 422) => (async () => new Response(body, { status })) as unknown as typeof fetch;
  let r = await new PlanWebhook(async () => cfg, answer('{"detail":\n  "tmdb_id not found"}'), 1000, 0).call(cfg, SAMPLE_VARS);
  assert.deepEqual(r, { ok: false, status: 422, error: 'HTTP 422: {"detail": "tmdb_id not found"}' });

  r = await new PlanWebhook(async () => cfg, answer('', 404), 1000, 0).call(cfg, SAMPLE_VARS);
  assert.equal(r.error, 'HTTP 404');

  const long = await answerOf(new Response('x'.repeat(10_000)));
  assert.equal(long.length, 301);
  assert.ok(long.endsWith('…'));
});

test('webhook: the "Test" button goes to the log, with the host only (issue #233)', async (t) => {
  const info = t.mock.method(logger, 'info', () => undefined);
  const warn = t.mock.method(logger, 'warn', () => undefined);
  const secret = { ...cfg, url: 'https://hooks.example.org/in?token=s3cret' };
  const ok = await new PlanWebhook(async () => secret, fakeFetch([200]).f, 1000, 0).test();
  assert.equal(ok.ok, true);
  assert.equal(info.mock.callCount(), 1);
  const [fields, message] = info.mock.calls[0].arguments as unknown as [Record<string, unknown>, string];
  assert.equal(message, 'Plan webhook called');
  assert.deepEqual(fields, { event: 'test', tmdbId: SAMPLE_VARS.tmdb_id, host: 'hooks.example.org', status: 200 });

  const bad = (async () => new Response('missing field', { status: 422 })) as unknown as typeof fetch;
  await new PlanWebhook(async () => secret, bad, 1000, 0).test();
  assert.equal(warn.mock.callCount(), 1);
  const [wf] = warn.mock.calls[0].arguments as unknown as [Record<string, unknown>];
  assert.equal(wf.error, 'HTTP 422: missing field');
  assert.ok(!JSON.stringify(warn.mock.calls[0].arguments).includes('s3cret'));
  mock.restoreAll();
});
