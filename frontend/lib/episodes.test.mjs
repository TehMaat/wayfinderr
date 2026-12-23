// The episodes of a season in few words (issue #252)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodeRanges, seasonRanges } from './episodes.ts';

test('episodes: runs of three or more are ranges', () => {
  assert.equal(episodeRanges([]), '');
  assert.equal(episodeRanges([4]), 'E04');
  assert.equal(episodeRanges([1, 2]), 'E01, E02');
  assert.equal(episodeRanges([1, 2, 3, 5, 9, 10, 11]), 'E01–E03, E05, E09–E11');
  assert.equal(episodeRanges([1071]), 'E1071');
});

test('seasons: the same with their letter (issue #266)', () => {
  assert.equal(seasonRanges([1, 2, 3, 5]), 'S01–S03, S05');
  assert.equal(seasonRanges([4]), 'S04');
});
