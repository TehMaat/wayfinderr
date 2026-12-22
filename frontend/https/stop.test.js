'use strict';

// The stop of the frontend (issue #257), on the real server.js with a stand-in for Next.js:
// node --test https/

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');

const DOMAIN = 'wayfinderr.example.com';
const LIMIT = { timeout: 15_000 }; // a stop that never ends fails, instead of hanging the tests

// Like Next.js 16: after the signal it waits for the connections still open, then exits with 143
const NEXT = `
const http = require('node:http');
const server = http.createServer((req, res) => res.end('ok'));
server.on('upgrade', (req, socket) => {
  socket.on('error', () => {});
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nupgrade: websocket\\r\\nconnection: Upgrade\\r\\n\\r\\n');
});
server.listen(Number(process.env.PORT), '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(143)));
if (process.env.CRASH) setTimeout(() => process.exit(7), 200);
`;

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** server.js in a folder of its own, where "next" is the stand-in. */
async function app(t, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-stop-'));
  fs.cpSync(path.join(__dirname, '../server.js'), path.join(dir, 'server.js'));
  fs.cpSync(__dirname, path.join(dir, 'https'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules/next/dist/bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules/next/dist/bin/next'), NEXT);
  const certs = path.join(dir, 'certs');
  fs.mkdirSync(certs);
  fs.copyFileSync(path.join(__dirname, 'fixtures/site.crt'), path.join(certs, 'fullchain.pem'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/site.key'), path.join(certs, 'privkey.pem'));
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: dir,
    stdio: 'ignore',
    env: { ...process.env, HTTPS_DOMAIN: '', HTTPS_CERT_DIR: certs, PORT: String(port), ...env },
  });
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  t.after(() => {
    child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { child, port, ended };
}

/** An open WebSocket, once the server answers it. */
async function openPage(port, https) {
  for (let i = 0; i < 100; i++) {
    const socket = https
      ? tls.connect({ host: '127.0.0.1', port, servername: DOMAIN, rejectUnauthorized: false })
      : net.connect(port, '127.0.0.1');
    socket.write(`GET /ws HTTP/1.1\r\nhost: ${DOMAIN}\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n`);
    const answer = await new Promise((resolve) => {
      socket.once('data', (d) => resolve(String(d)));
      socket.on('error', () => resolve(''));
      socket.on('close', () => resolve(''));
    });
    if (answer.startsWith('HTTP/1.1 101')) return socket;
    socket.destroy();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('no WebSocket');
}

const stopTime = async ({ child, ended }) => {
  const from = Date.now();
  child.kill('SIGTERM');
  const end = await ended;
  return { ...end, ms: Date.now() - from };
};

test('without open pages the frontend stops at once, with code 0', LIMIT, async (t) => {
  const a = await app(t);
  (await openPage(a.port, false)).destroy();
  const end = await stopTime(a);
  assert.deepEqual([end.code, end.signal], [0, null]);
  assert.ok(end.ms < 2000, `${end.ms} ms`);
});

for (const https of [false, true]) {
  test(`with a page open${https ? ', over HTTPS' : ''}, it stops within 5 seconds, with code 0`, LIMIT, async (t) => {
    const a = await app(t, https ? { HTTPS_DOMAIN: DOMAIN } : {});
    const page = await openPage(a.port, https);
    t.after(() => page.destroy());
    const end = await stopTime(a);
    assert.deepEqual([end.code, end.signal], [0, null]);
    assert.ok(end.ms < 5000, `${end.ms} ms`);
  });
}

test('Next.js ending by itself is still an error', LIMIT, async (t) => {
  const { ended } = await app(t, { CRASH: '1' });
  assert.equal((await ended).code, 7);
});
