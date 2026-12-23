import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTION_ACCEPT, ACTION_IGNORE, KIND_SERIES_LIST } from './gaps.js';
import { MarkError, readMark } from './marks.js';
import { MemoryGapStore } from './store.js';

const read = (body: unknown, removing = false) => readMark(body, KIND_SERIES_LIST, { removing });
const part = { group: 'mdblist:user/night-shift', quality: '', unit: 900301 };

test('accepting needs the part and the torrent', () => {
  assert.throws(() => read({ ...part, action: ACTION_ACCEPT }), new MarkError('give the part and the torrent to accept'));
  assert.throws(() => read({ ...part, unit: 0, action: ACTION_ACCEPT, torrent: 7 }), MarkError);
  assert.equal(read({ ...part, action: ACTION_ACCEPT, torrent: 7 }).torrent, 7);
});

test('the undo of a torrent accepted names only the part (issue #265)', async () => {
  const store = new MemoryGapStore();
  for (const quality of ['', '2160p Remux']) {
    const { threshold: _, ...mark } = read({ ...part, quality, action: ACTION_ACCEPT, torrent: 7 });
    await store.setGapMark(mark);
    assert.equal((await store.gapMarks(KIND_SERIES_LIST)).length, 1);
    // As the page sends it
    await store.deleteGapMark(read({ ...part, quality, action: ACTION_ACCEPT }, true));
    assert.deepEqual(await store.gapMarks(KIND_SERIES_LIST), []);
  }
  assert.throws(() => read({ ...part, unit: 0, action: ACTION_ACCEPT }, true), MarkError);
});

test('a choice without group, part or a known action is refused', () => {
  assert.throws(() => read(undefined), MarkError);
  assert.throws(() => read({ ...part, group: '', action: ACTION_IGNORE }), new MarkError('no series, saga or collection given'));
  assert.throws(() => read({ ...part, unit: 0, action: ACTION_IGNORE }), new MarkError('give the part to ignore'));
  assert.throws(() => read({ ...part, action: 'other' }), new MarkError('unknown action: other'));
});
