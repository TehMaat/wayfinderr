// MakeMKV on this machine (issue #198): the jobs of the container's runner, with a made-up makemkvcon
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { config } from '../../config/index.js';
import { findMakemkvcon, jobCommand, LocalRunner, WrongJob } from './localRunner.js';
import { cancelJob, jobOutputs, jobState, readJobLog, ripDir, runnerAlive, submitJob } from './runner.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr local runner '));
const saved = { data: config.DATA_DIR, source: config.RIP.SOURCE_DIR, work: config.RIP.WORK_DIR };
config.DATA_DIR = dir;
config.RIP.SOURCE_DIR = path.join(dir, 'downloads');
config.RIP.WORK_DIR = path.join(dir, '.wayfinderr');
after(() => {
  config.DATA_DIR = saved.data;
  config.RIP.SOURCE_DIR = saved.source;
  config.RIP.WORK_DIR = saved.work;
  fs.rmSync(dir, { recursive: true, force: true });
});

const windows = process.platform === 'win32' && 'the made-up makemkvcon is a script with a shebang';
const program = path.join(dir, 'makemkvcon');
/** Writes its arguments, makes the film, and stays there when its disc is called "slow". */
fs.writeFileSync(
  program,
  `#!${process.execPath}
const args = process.argv.slice(2);
console.log('ARGS:' + JSON.stringify(args));
if (args.includes('mkv')) require('fs').writeFileSync(args[args.length - 1] + '/title_t00.mkv', 'film');
if (args.some((a) => a.includes('slow'))) setInterval(() => {}, 1000);
if (args.some((a) => a.includes('broken'))) process.exitCode = 11;
`,
  { mode: 0o755 }
);

let running: LocalRunner | null = null;
const start = (options: ConstructorParameters<typeof LocalRunner>[0] = {}) => {
  const settings: [string, string | null][] = [];
  running = new LocalRunner({ find: () => program, setting: async (name, value) => void settings.push([name, value]), pollMs: 20, ...options });
  running.start();
  return settings;
};
afterEach(async () => {
  await running?.stop();
  running = null;
});

const until = async (what: string, check: () => Promise<boolean> | boolean) => {
  const end = Date.now() + 10_000;
  while (!(await check())) {
    assert.ok(Date.now() < end, `never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const exitCode = async (id: string) => {
  await until('the job ends', async () => (await jobState(id)).state === 'done');
  const state = await jobState(id);
  return state.state === 'done' ? state.exitCode : null;
};

test('a scan and a rip: arguments, settings and key of MakeMKV, files', { skip: windows }, async () => {
  const settings = start({ key: async () => 'T-made-up' });
  const info = await submitJob({ action: 'info', source: 'iso:Il Faro (1999)/disco.iso', minLength: 2700 });
  assert.equal(await exitCode(info), 0);
  const disc = `iso:${path.join(dir, 'downloads', 'Il Faro (1999)', 'disco.iso')}`;
  const common = ['-r', '--noscan', '--progress=-same', '--minlength=2700'];
  assert.deepEqual(JSON.parse((await readJobLog(info)).slice('ARGS:'.length)), [...common, 'info', disc]);
  assert.deepEqual(settings.splice(0), [['app_UpdateEnable', '0'], ['app_DefaultSelectionString', null], ['app_Key', 'T-made-up']]);
  assert.ok(await runnerAlive());

  const rip = await submitJob({ action: 'mkv', source: 'iso:Il Faro (1999)/disco.iso', minLength: 2700, title: 3, selection: '-sel:all,+sel:(ita|eng)' });
  assert.equal(await exitCode(rip), 0);
  assert.deepEqual(JSON.parse((await readJobLog(rip)).slice('ARGS:'.length)), [...common, '--cache=1024', 'mkv', disc, '3', ripDir(rip)]);
  assert.deepEqual(settings[1], ['app_DefaultSelectionString', '-sel:all,+sel:(ita|eng)']);
  assert.deepEqual(await jobOutputs(rip), [path.join(ripDir(rip), 'title_t00.mkv')]);

  const broken = await submitJob({ action: 'info', source: 'file:broken', minLength: 1 });
  assert.equal(await exitCode(broken), 11);
});

test('cancelling stops makemkvcon; so does stopping Wayfinderr, and the job ends as interrupted', { skip: windows }, async () => {
  start();
  const cancelled = await submitJob({ action: 'mkv', source: 'file:slow', minLength: 1, title: 0 });
  await until('it starts', async () => (await readJobLog(cancelled)).includes('ARGS'));
  await cancelJob(cancelled);
  assert.equal(await exitCode(cancelled), 130);

  const interrupted = await submitJob({ action: 'mkv', source: 'file:slow', minLength: 1, title: 0 });
  await until('it starts', async () => (await readJobLog(interrupted)).includes('ARGS'));
  await running!.stop();
  assert.deepEqual(await jobState(interrupted), { state: 'done', exitCode: 143 });
});

test('a job left half done by a crash ends as interrupted', { skip: windows }, async () => {
  const id = await submitJob({ action: 'info', source: 'file:disc', minLength: 1 });
  const file = path.join(config.RIP.WORK_DIR, 'jobs', id);
  fs.renameSync(`${file}.job`, `${file}.run`);
  start();
  assert.equal(await exitCode(id), 143);
});

test('without MakeMKV the jobs wait, and start once it is installed', { skip: windows }, async () => {
  fs.rmSync(path.join(config.RIP.WORK_DIR, 'runner.alive'), { force: true });
  let installed = false;
  start({ find: () => (installed ? program : null) });
  const id = await submitJob({ action: 'info', source: 'file:disc', minLength: 1 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(await jobState(id), { state: 'queued' });
  assert.equal(await runnerAlive(), false);
  installed = true;
  assert.equal(await exitCode(id), 0);
});

test('wrong jobs: nothing outside the folders, no quotes in the selection', () => {
  const wrong = (text: string) => assert.throws(() => jobCommand('x', text), WrongJob);
  wrong('action=info\nsource=disc:0\n');
  wrong('action=info\nsource=file:../secret\n');
  wrong(`action=info\nsource=file:${path.resolve('/etc')}\n`);
  wrong('action=info\nsource=file:a\nroot=elsewhere\n');
  wrong('action=mkv\nsource=file:a\ntitle=all\n');
  wrong('action=mkv\nsource=file:a\ntitle=1\nselection=+sel:"x"\n');
  wrong('action=backup\nsource=file:a\n');
  const unpacked = jobCommand('x', 'action=info\nsource=iso:unpack/r=1/a.iso\nroot=work\nminLength=abc\n');
  assert.deepEqual(unpacked.args.slice(-3), ['--minlength=0', 'info', `iso:${path.join(config.RIP.WORK_DIR, 'unpack', 'r=1', 'a.iso')}`]);
});

test('MakeMKV where it installs itself, or where MAKEMKVCON_PATH says', () => {
  const folder = path.join(dir, 'Program Files (x86)');
  const env = { 'ProgramFiles(x86)': folder, ProgramFiles: path.join(dir, 'Program Files') };
  assert.equal(findMakemkvcon(undefined, env), null);
  assert.equal(findMakemkvcon('auto', env), null);
  fs.mkdirSync(path.join(folder, 'MakeMKV'), { recursive: true });
  const exe = path.join(folder, 'MakeMKV', 'makemkvcon64.exe');
  fs.writeFileSync(exe, '');
  assert.equal(findMakemkvcon('auto', env), exe);
  assert.equal(findMakemkvcon(program, env), program);
  assert.equal(findMakemkvcon(path.join(dir, 'nowhere'), env), null);
});
