'use strict';

// The backend as a Windows service (issue #199): its settings are in the .env of the working folder
// (ProgramData\Wayfinderr), read by the backend itself. Before a new version touches the database,
// a copy of it is kept.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const KEPT = 3;
const backend = path.join(__dirname, '..', 'backend');
const home = process.cwd();
const data = path.join(home, 'data');
const backups = path.join(home, 'backups');
const file = path.join(data, 'wayfinderr.db');
const last = path.join(data, 'version.txt');

process.env.DATABASE_URL = `file:${file.replace(/\\/g, '/')}`;
const { version } = require(path.join(backend, 'package.json'));
const read = (name) => {
  try {
    return fs.readFileSync(name, 'utf8').trim();
  } catch {
    return '';
  }
};

fs.mkdirSync(data, { recursive: true });
const before = read(last);
if (before !== version) {
  if (fs.existsSync(file)) {
    const copy = path.join(backups, `${new Date().toISOString().replace(/[:.]/g, '-')}-${before || 'unknown'}`);
    fs.mkdirSync(copy, { recursive: true });
    // The write-ahead log too: without it the last changes would be missing
    for (const end of ['', '-wal', '-shm']) if (fs.existsSync(file + end)) fs.copyFileSync(file + end, path.join(copy, path.basename(file) + end));
    for (const old of fs.readdirSync(backups).sort().slice(0, -KEPT)) fs.rmSync(path.join(backups, old), { recursive: true, force: true });
  }
  execFileSync(process.execPath, [path.join(backend, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: backend, stdio: 'inherit' });
  fs.writeFileSync(last, `${version}\n`);
}

require(path.join(backend, 'dist', 'index.js'));
