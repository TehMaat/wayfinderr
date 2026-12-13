import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { analyzedMarks, changedInputs, fingerprint, marksPending } from './marks.js';

// The marks saved without an analysis (#175)

const none = { creditsStartMs: null, commonStartMs: null, commonEndMs: null };

test('the marks of the last analysis, from its report, and those not analyzed yet', () => {
  assert.equal(analyzedMarks(null), null);
  assert.deepEqual(analyzedMarks({}), none);
  assert.deepEqual(analyzedMarks({ arguments: { creditsStartMs: 7_110_000, commonEndMs: null } }), { ...none, creditsStartMs: 7_110_000 });
  assert.equal(marksPending(none, null), false);
  assert.equal(marksPending(none, none), false);
  assert.equal(marksPending({ ...none, commonEndMs: 7_157_000 }, none), true);
  assert.equal(marksPending(none, { ...none, creditsStartMs: 7_110_000 }), true);
});

test("a file's fingerprint as Dyadrr computes it; a file not among the report's inputs", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wf-marks-'));
  try {
    const big = path.join(dir, 'Film A.mkv');
    const small = path.join(dir, 'Film B.mkv');
    const content = Buffer.alloc(3 * 1024 * 1024 + 7, 1);
    content.write('fine', content.length - 4);
    await writeFile(big, content);
    await writeFile(small, 'pochi byte');
    const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    const f = await fingerprint(big);
    assert.equal(f.size, content.length);
    assert.equal(f.firstMiBSha256, sha(content.subarray(0, 1024 * 1024)));
    assert.equal(f.lastMiBSha256, sha(content.subarray(content.length - 1024 * 1024)));
    assert.match(f.modifiedAt, /^\d{4}-\d\d-\d\dT.*Z$/);
    // A file under 1 MiB: both hashes of the whole file
    const s = await fingerprint(small);
    assert.equal(s.firstMiBSha256, s.lastMiBSha256);

    // In any order, as --expect compares them
    const report = { inputs: [{ fingerprint: s }, { fingerprint: f }] };
    assert.deepEqual(await changedInputs(report, [big, small]), []);
    await writeFile(small, 'altri byte');
    assert.deepEqual(await changedInputs(report, [big, small]), [small]);
    assert.deepEqual(await changedInputs(report, [big, path.join(dir, 'sparito.mkv')]), [path.join(dir, 'sparito.mkv')]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
