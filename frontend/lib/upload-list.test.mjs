// The uploads kept in the store (issue #247): run by `npm test`, with Node's type stripping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeUploadList, putUpload } from './upload-list.ts';

const upload = (id, day, extra = {}) => ({ id, createdAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, ...extra });
const ids = (list) => list.map((u) => u.id);
const newest = [upload('c', 20), upload('b', 19)];

test('an upload older than the list, opened by its address, stays when the list arrives after it', () => {
  const opened = putUpload([], upload('old', 2));
  assert.deepEqual(ids(mergeUploadList(opened, newest, 3)), ['c', 'b', 'old']);
});

test('an upload the list should hold and does not was deleted', () => {
  const current = [upload('c', 20), upload('gone', 20), upload('b', 19)];
  assert.deepEqual(ids(mergeUploadList(current, newest, 40)), ['c', 'b']);
});

test('a list that holds every upload replaces the one before', () => {
  assert.deepEqual(ids(mergeUploadList([upload('old', 2)], newest, 2)), ['c', 'b']);
  assert.deepEqual(mergeUploadList([upload('old', 2)], [], 0), []);
});

test('the tracker output an upload page read is kept', () => {
  assert.equal(mergeUploadList([upload('b', 19, { releaseLog: 'done' })], newest, 2)[1].releaseLog, 'done');
});

test('an upload goes in its place, once', () => {
  assert.deepEqual(ids(putUpload(newest, upload('new', 21))), ['new', 'c', 'b']);
  assert.deepEqual(ids(putUpload(newest, upload('old', 2))), ['c', 'b', 'old']);
  const again = putUpload(newest, upload('b', 19, { progress: 50 }));
  assert.deepEqual([ids(again), again[1].progress], [['c', 'b'], 50]);
});
