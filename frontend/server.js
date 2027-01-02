'use strict';

// Starts the frontend: `next start` on PORT (3000) as always. With HTTPS_DOMAIN set, PORT
// speaks HTTPS instead (issues #96, #107): the certificate copied by hand into
// HTTPS_CERT_DIR, reloaded without a restart when it changes; Next.js then runs on an
// inner port, on 127.0.0.1 only. See docs/en/deployment.md, "Built-in HTTPS".
//
// Next.js runs unchanged in its own process: a custom Next.js server does not proxy
// the /ws WebSocket by itself, so HTTPS stays a thin layer in front of it.

const { spawn } = require('node:child_process');
const { readConfig } = require('./https/config');
const { startHttps } = require('./https/server');

function line(level, message) {
  const text = `${new Date().toISOString()} [https] ${level}: ${message}`;
  if (level === 'info') console.log(text);
  else console.error(text);
}
const log = {
  info: (m) => line('info', m),
  warn: (m) => line('warn', m),
  error: (m) => line('error', m),
};

let config;
try {
  config = readConfig(process.env, __dirname);
} catch (err) {
  log.error(err.message);
  process.exit(1);
}
if (config.ignored.length) {
  log.warn(
    `${config.ignored.join(', ')}: no longer used (Let's Encrypt and the ports 443 and 80 were removed). With HTTPS_DOMAIN the app's port, ${config.port}, speaks HTTPS with the certificate copied in`,
  );
}

// With HTTPS, Next.js listens on its inner port, from this container only
const nextArgs = config.https ? ['start', '-H', '127.0.0.1', '-p', String(config.https.nextPort)] : ['start', ...(config.host ? ['-H', config.host] : [])];
const next = spawn(process.execPath, [require.resolve('next/dist/bin/next'), ...nextArgs], {
  stdio: 'inherit',
  env: config.https ? { ...process.env, PORT: String(config.https.nextPort) } : process.env,
});

// How long the connections still open get when the container stops: an open page keeps its
// WebSocket, and Next.js would wait for it until docker stop kills everything (10 seconds)
const STOP_GRACE_MS = 3000;

let httpsLayer = null;
let stopping = false;
let closed = null; // the HTTPS layer closing, or its time running out
let exitCode = null; // 1 when HTTPS failed: the container stops and restarts

function stop(signal) {
  if (stopping) return;
  stopping = true;
  const graceOver = new Promise((resolve) => setTimeout(resolve, STOP_GRACE_MS));
  // Both at once: no new connections, and the requests under way end
  if (httpsLayer) closed = Promise.race([httpsLayer.close(), graceOver]);
  next.kill(signal);
  graceOver.then(() => next.kill('SIGKILL'));
}

function fail(message) {
  log.error(message);
  exitCode = 1;
  stop('SIGTERM');
}

next.on('exit', async (code, signal) => {
  // Asked to stop: a clean end, whatever Next.js says (16 exits with 143, or it was killed after the grace)
  const asked = stopping;
  if (!stopping) {
    stopping = true;
    if (httpsLayer) closed = httpsLayer.close();
  }
  await closed;
  const stopped = asked || signal === 'SIGTERM' || signal === 'SIGINT' || code === 143 || code === 130;
  process.exit(exitCode ?? (stopped ? 0 : (code ?? 1)));
});
next.on('error', (err) => fail(`cannot start Next.js: ${err.message}`));

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stop(signal));

if (config.https) {
  startHttps({
    domain: config.https.domain,
    certDir: config.https.certDir,
    port: config.port,
    target: { host: '127.0.0.1', port: config.https.nextPort },
    log,
    onFatal: (err) => fail(err.message),
  })
    .then((layer) => {
      httpsLayer = layer;
      if (stopping) layer.close();
    })
    .catch((err) => fail(`HTTPS not started: ${err.message}`));
}
