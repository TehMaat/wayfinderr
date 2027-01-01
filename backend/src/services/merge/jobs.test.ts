import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { currentProgress, DyadrrJobs, jobOutcome, parseLog, type DyadrrReport } from './jobs.js';

const withJobs = async (run: (jobs: DyadrrJobs, root: string) => Promise<void>) => {
  const root = await mkdtemp(path.join(tmpdir(), 'wayfinderr-dyadrr-'));
  try {
    const watch = path.join(root, 'watch');
    const jobs = new DyadrrJobs(path.join(watch, '.wayfinderr', 'dyadrr', 'jobs'), [
      { name: 'watch', dir: watch },
      { name: 'downloads', dir: path.join(root, 'downloads') },
    ]);
    await run(jobs, root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const fakeJobs = (watch = '/makemkv-output', downloads = '/downloads') =>
  new DyadrrJobs('/unused', [
    { name: 'watch', dir: watch },
    { name: 'downloads', dir: downloads },
  ]);

test('paths become relative to /data, starting with the folder name', () => {
  const jobs = fakeJobs();
  assert.equal(jobs.toJobPath('/makemkv-output/Film (2).mkv'), 'watch/Film (2).mkv');
  assert.equal(jobs.toJobPath('/makemkv-output/Sub/Film = 2.mkv'), 'watch/Sub/Film = 2.mkv');
  assert.equal(jobs.toJobPath('/downloads/Film/Film.mkv'), 'downloads/Film/Film.mkv');
  assert.equal(jobs.toJobPath('/downloads/.wayfinderr/Film/Film.mkv'), 'downloads/.wayfinderr/Film/Film.mkv');
});

test('one folder for everything (DATA_DIR): the paths start with the name of the folder in it', () => {
  const jobs = new DyadrrJobs('/unused', [{ name: '', dir: '/data' }]);
  assert.equal(jobs.toJobPath('/data/media/rip/Film (2).mkv'), 'media/rip/Film (2).mkv');
  assert.equal(jobs.fromJobPath('/data/media/rip/Film (2).mkv'), '/data/media/rip/Film (2).mkv');
  assert.equal(jobs.fromJobPath('merge/Film.mkv'), '/data/merge/Film.mkv');
  assert.equal(jobs.fromJobPath('merge/../../etc/x'), null);
  assert.throws(() => jobs.toJobPath('/data'), /Not in a folder shared/);
  assert.throws(() => jobs.toJobPath('/database/Film.mkv'), /Not in a folder shared/);
});

test('a path outside the shared folders, or a folder itself, is refused', () => {
  const jobs = fakeJobs();
  assert.throws(() => jobs.toJobPath('/tmp/Film.mkv'), /Not in a folder shared/);
  assert.throws(() => jobs.toJobPath('/makemkv-output'), /Not in a folder shared/);
  assert.throws(() => jobs.toJobPath('/makemkv-output-2/Film.mkv'), /Not in a folder shared/);
  assert.throws(() => jobs.toJobPath('/makemkv-output/a\nb.mkv'), /line break/);
});

test('the most specific folder wins when one is inside the other', () => {
  const jobs = fakeJobs('/media', '/media/downloads');
  assert.equal(jobs.toJobPath('/media/downloads/Film.mkv'), 'downloads/Film.mkv');
  assert.equal(jobs.toJobPath('/media/Film.mkv'), 'watch/Film.mkv');
});

test("the report's container paths map back to this container's", () => {
  const jobs = fakeJobs();
  assert.equal(jobs.fromJobPath('/data/watch/Film (2001).mkv'), path.join('/makemkv-output', 'Film (2001).mkv'));
  assert.equal(jobs.fromJobPath('downloads/Film/Film.mkv'), path.join('/downloads', 'Film', 'Film.mkv'));
  assert.equal(jobs.fromJobPath('/data/other/Film.mkv'), null);
  assert.equal(jobs.fromJobPath('/data/watch'), null);
  assert.equal(jobs.fromJobPath('/data/watch/../etc/passwd'), null);
});

test('an analyze job has the command, the two inputs and the given options', () => {
  const lines = fakeJobs().jobLines({
    command: 'analyze',
    inputs: ['/makemkv-output/Film (2).mkv', '/downloads/Film/Film.mkv'],
    originalLanguage: 'en',
  });
  assert.deepEqual(lines, [
    'command=analyze',
    'input=watch/Film (2).mkv',
    'input=downloads/Film/Film.mkv',
    'original-language=en',
  ]);
});

test('the video check is passed only when not off; the video offset only when confirmed (#138)', () => {
  const job = { command: 'analyze' as const, inputs: ['/makemkv-output/A.mkv', '/makemkv-output/B.mkv'] as [string, string] };
  // Off: nothing new reaches Dyadrr, so an older image without --video-check still works
  assert.deepEqual(fakeJobs().jobLines({ ...job, videoCheck: 'off' }), fakeJobs().jobLines(job));
  assert.deepEqual(fakeJobs().jobLines({ ...job, videoCheck: 'merge' }).slice(3), ['video-check=merge']);
  assert.deepEqual(fakeJobs().jobLines({ ...job, videoCheck: 'diagnose' }).slice(3), ['video-check=diagnose']);
  const merge = fakeJobs().jobLines({ ...job, command: 'merge', output: '/makemkv-output/Film.mkv', videoOffset: 'accept' });
  assert.deepEqual(merge.slice(4), ['video-offset=accept', 'inputs=keep']);
  // The merge of a pair confirmed at the video's offset reads the video as its analysis did (#167)
  const atVideo = fakeJobs().jobLines({ ...job, command: 'merge', output: '/makemkv-output/Film.mkv', videoOffset: 'accept', videoCheck: 'merge' });
  assert.deepEqual(atVideo.slice(4), ['video-offset=accept', 'video-check=merge', 'inputs=keep']);
});

test('the start of the end credits marked by hand is passed in ms, only when there is one (#164)', () => {
  const job = { command: 'analyze' as const, inputs: ['/makemkv-output/A.mkv', '/makemkv-output/B.mkv'] as [string, string] };
  // Without it nothing new reaches Dyadrr: an image older than 0.35.0 still works
  assert.ok(!fakeJobs().jobLines(job).some((l) => l.startsWith('credits-start=')));
  assert.deepEqual(fakeJobs().jobLines({ ...job, creditsStartMs: 7_110_000 }).slice(3), ['credits-start=7110000']);
  const merge = fakeJobs().jobLines({ ...job, command: 'merge', output: '/makemkv-output/Film.mkv', creditsStartMs: 7_110_000.4 });
  assert.deepEqual(merge.slice(4), ['credits-start=7110000', 'inputs=keep']);
});

test('the boundaries of the film in common marked by hand are passed in ms, only when there are some (#168)', () => {
  const job = { command: 'analyze' as const, inputs: ['/makemkv-output/A.mkv', '/makemkv-output/B.mkv'] as [string, string] };
  // Without them nothing new reaches Dyadrr: an image older than 0.36.0 still works
  assert.ok(!fakeJobs().jobLines(job).some((l) => l.startsWith('common-')));
  assert.deepEqual(fakeJobs().jobLines({ ...job, commonEndMs: 6_900_000 }).slice(3), ['common-end=6900000']);
  const merge = fakeJobs().jobLines({ ...job, command: 'merge', output: '/makemkv-output/Film.mkv', commonStartMs: 0, commonEndMs: 6_900_000.4, creditsStartMs: 7_110_000 });
  assert.deepEqual(merge.slice(4), ['credits-start=7110000', 'common-start=0', 'common-end=6900000', 'inputs=keep']);
});

test('the merge with marks not analyzed compares only the files with --expect-scope inputs (#175, TehMaat/dyadrr#89)', () => {
  const job = { command: 'merge' as const, inputs: ['/makemkv-output/A.mkv', '/makemkv-output/B.mkv'] as [string, string], output: '/makemkv-output/Film.mkv', expect: '/makemkv-output/p.json' };
  // Without it nothing new reaches Dyadrr: an image older than 0.38.0 still works
  assert.ok(!fakeJobs().jobLines(job).some((l) => l.startsWith('expect-scope=')));
  const lines = fakeJobs().jobLines({ ...job, expectScope: 'inputs', commonEndMs: 6_900_000 });
  assert.deepEqual(lines.slice(3), ['output=watch/Film.mkv', 'expect=watch/p.json', 'expect-scope=inputs', 'common-end=6900000', 'inputs=keep']);
});

test('the tracks chosen by hand are passed as lists of ids, only when there are some (#253, TehMaat/dyadrr#101)', () => {
  const job = { command: 'merge' as const, inputs: ['/makemkv-output/A.mkv', '/makemkv-output/B.mkv'] as [string, string], output: '/makemkv-output/Film.mkv' };
  // Without them nothing new reaches Dyadrr: an image older than 0.41.0 still works
  assert.ok(!fakeJobs().jobLines(job).some((l) => l.includes('-tracks=')));
  assert.deepEqual(fakeJobs().jobLines({ ...job, donorTracks: [1, 4], referenceTracks: [1, 3] }).slice(4), ['donor-tracks=1,4', 'reference-tracks=1,3', 'inputs=keep']);
  // Nothing kept of the better video but the picture
  assert.deepEqual(fakeJobs().jobLines({ ...job, referenceTracks: [] }).slice(4), ['reference-tracks=none', 'inputs=keep']);
});

test('a merge job always keeps the inputs: Wayfinderr deletes them itself', () => {
  const lines = fakeJobs().jobLines({
    command: 'merge',
    inputs: ['/makemkv-output/A.mkv', '/makemkv-output/B.mkv'],
    output: '/makemkv-output/Film (2001).mkv',
    expect: '/makemkv-output/.wayfinderr/dyadrr/jobs/3f2a.json',
    tail: 'trim',
    italian: 'main',
    referenceItalianSubs: 'drop',
    edgeMismatch: 'drop',
  });
  assert.deepEqual(lines, [
    'command=merge',
    'input=watch/A.mkv',
    'input=watch/B.mkv',
    'output=watch/Film (2001).mkv',
    'expect=watch/.wayfinderr/dyadrr/jobs/3f2a.json',
    'tail=trim',
    'italian=main',
    'reference-italian-subs=drop',
    'edge-mismatch=drop',
    'inputs=keep',
  ]);
});

test('a job is written under a dot name and renamed, with a UUID id', async () => {
  await withJobs(async (jobs, root) => {
    const id = await jobs.submit({
      command: 'analyze',
      inputs: [path.join(root, 'watch', 'A.mkv'), path.join(root, 'downloads', 'B.mkv')],
    });
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.deepEqual(await readdir(jobs.jobsDir), [`${id}.job`]);
    assert.equal(
      await readFile(path.join(jobs.jobsDir, `${id}.job`), 'utf8'),
      'command=analyze\ninput=watch/A.mkv\ninput=downloads/B.mkv\n'
    );
    assert.deepEqual(await jobs.state(id), { state: 'queued' });
  });
});

test('the job state follows the files the runner writes', async () => {
  await withJobs(async (jobs, root) => {
    const id = await jobs.submit({ command: 'analyze', inputs: [path.join(root, 'watch', 'A.mkv'), path.join(root, 'watch', 'B.mkv')] });
    const file = (ext: string) => path.join(jobs.jobsDir, `${id}.${ext}`);

    await rm(file('job'));
    await writeFile(file('run'), '');
    assert.deepEqual(await jobs.state(id), { state: 'running' });
    // The report alone is not the end: .exit is always written last
    await writeFile(file('json'), '{"decision":"refused"}');
    assert.deepEqual(await jobs.state(id), { state: 'running' });

    await writeFile(file('exit'), '20\n');
    assert.deepEqual(await jobs.state(id), { state: 'done', exitCode: 20 });
    assert.equal((await jobs.report(id))?.decision, 'refused');

    await writeFile(file('exit'), 'garbage\n');
    assert.deepEqual(await jobs.state(id), { state: 'done', exitCode: 255 });
    await writeFile(file('exit'), '');
    assert.deepEqual(await jobs.state(id), { state: 'done', exitCode: 255 });

    await jobs.cancel(id);
    await writeFile(file('log'), '');
    await jobs.remove(id);
    assert.deepEqual(await readdir(jobs.jobsDir), []);
    assert.deepEqual(await jobs.state(id), { state: 'missing' });
  });
});

test('an unreadable report is null, and its outcome an error', async () => {
  await withJobs(async (jobs) => {
    await jobs.ensureJobsDir();
    const id = 'job-1';
    assert.equal(await jobs.report(id), null);
    await writeFile(path.join(jobs.jobsDir, `${id}.json`), '{"decision":');
    assert.equal(await jobs.report(id), null);
  });
  assert.equal(jobOutcome(null), 'error');
  assert.equal(jobOutcome({ decision: 'eligible' } as DyadrrReport), 'eligible');
  assert.equal(jobOutcome({ decision: 'cancelled' } as DyadrrReport), 'cancelled');
  assert.equal(jobOutcome({ decision: 'maybe' } as unknown as DyadrrReport), 'error');
});

test('job ids that the runner would ignore are refused', async () => {
  const jobs = fakeJobs();
  await assert.rejects(() => jobs.state('../x'), /Invalid job id/);
  await assert.rejects(() => jobs.state('.hidden'), /Invalid job id/);
  await assert.rejects(() => jobs.state('x'.repeat(65)), /Invalid job id/);
});

test('the log gives the progress events and the lines that are not JSON', () => {
  const { events, messages } = parseLog(
    [
      '{"event":"phase","phase":"read","elapsedMs":1}',
      '{"event":"phase","phase":"checkpoints","elapsedMs":900}',
      '{"event":"progress","phase":"checkpoints","done":3,"total":30,"elapsedMs":1200}\r',
      'Error: cannot write the report',
      '',
      '[1,2]',
    ].join('\n')
  );
  assert.equal(events.length, 3);
  assert.deepEqual(messages, ['Error: cannot write the report', '[1,2]']);
  const now = currentProgress(events);
  assert.equal(now.phase, 'checkpoints');
  assert.equal(now.progress?.done, 3);
  assert.equal(now.end, null);
});

test('a new phase clears the progress of the one before', () => {
  const now = currentProgress(
    parseLog(
      [
        '{"event":"progress","phase":"intermediate","step":1,"steps":2,"percent":40}',
        '{"event":"phase","phase":"merge"}',
        '{"event":"end","decision":"eligible","exitCode":0}',
      ].join('\n')
    ).events
  );
  assert.equal(now.phase, 'merge');
  assert.equal(now.progress, null);
  assert.equal(now.end?.decision, 'eligible');
});

test('the container is alive when dyadrr.alive is at most 30 s old', async () => {
  await withJobs(async (jobs) => {
    assert.equal(await jobs.lastSeen(), null);
    assert.equal(await jobs.alive(), false);
    await jobs.ensureJobsDir();
    const now = 1_800_000_000_000;
    await writeFile(path.join(jobs.jobsDir, 'dyadrr.alive'), `${now / 1000 - 12}\n`);
    assert.equal(await jobs.lastSeen(now), 12);
    assert.equal(await jobs.alive(now), true);
    assert.equal(await jobs.alive(now + 18_000), true);
    assert.equal(await jobs.alive(now + 19_000), false);
    await writeFile(path.join(jobs.jobsDir, 'dyadrr.alive'), 'nothing\n');
    assert.equal(await jobs.lastSeen(now), null);
  });
});

test('a job still queued is withdrawn; one the runner claimed is not', async () => {
  await withJobs(async (jobs, root) => {
    const inputs: [string, string] = [path.join(root, 'watch', 'A.mkv'), path.join(root, 'watch', 'B.mkv')];
    const queued = await jobs.submit({ command: 'analyze', inputs });
    assert.equal(await jobs.withdraw(queued), true);
    assert.deepEqual(await jobs.state(queued), { state: 'missing' });

    const claimed = await jobs.submit({ command: 'analyze', inputs });
    const file = (ext: string) => path.join(jobs.jobsDir, `${claimed}.${ext}`);
    await rm(file('job'));
    await writeFile(file('run'), '');
    assert.equal(await jobs.withdraw(claimed), false);
    assert.deepEqual(await jobs.state(claimed), { state: 'running' });
    assert.deepEqual(await readdir(jobs.jobsDir), [`${claimed}.run`]);
  });
});

test('a dovi job has the HDR10 file, the Dolby Vision one and the output (#238)', () => {
  assert.deepEqual(
    fakeJobs().jobLines({ command: 'dovi', inputs: ['/makemkv-output/Film_2.mkv', '/makemkv-output/Film_1.mkv'], output: '/makemkv-output/Film - DV 8.1.mkv' }),
    ['command=dovi', 'input=watch/Film_2.mkv', 'input=watch/Film_1.mkv', 'output=watch/Film - DV 8.1.mkv']
  );
});
