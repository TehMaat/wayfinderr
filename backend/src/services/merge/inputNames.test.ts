import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MediaInfo } from '../../types/index.js';
import path from 'node:path';
import {
  fileLabel,
  InputFile,
  InputNameTaken,
  labelledName,
  orderMoves,
  pairLabels,
  planInputTargets,
  resolutionLabel,
  sideMedia,
  withoutLabel,
} from './inputNames.js';

const media = (width: number, height: number, hasItalianAudio: boolean) =>
  ({ videoTracks: [{ width, height }], hasItalianAudio }) as unknown as MediaInfo;

test('the resolution reads like a file name, a film cropped to a wide ratio by its width', () => {
  assert.equal(resolutionLabel(media(3840, 2160, false)), '2160p');
  assert.equal(resolutionLabel(media(1920, 800, false)), '1080p');
  assert.equal(resolutionLabel(media(1280, 720, false)), '720p');
  assert.equal(resolutionLabel({ videoTracks: [] }), null);
  assert.equal(resolutionLabel(null), null);
});

test('a file on its own is ITA with Italian audio, else its resolution', () => {
  assert.equal(fileLabel(media(1920, 1080, true)), 'ITA');
  assert.equal(fileLabel(media(3840, 2160, false)), '2160p');
});

test('a pair: ITA for the Italian file, its resolution for the other', () => {
  const uhd = sideMedia(media(3840, 2160, false), 60e9);
  const ita = sideMedia(media(1920, 1080, true), 20e9);
  assert.deepEqual(pairLabels(uhd, ita), ['2160p', 'ITA']);
  assert.deepEqual(pairLabels(ita, uhd), ['ITA', '2160p']);
});

test('both with Italian audio: the lower resolution is the Italian one, the smaller file when the same', () => {
  const uhd = sideMedia(media(3840, 2160, true), 60e9);
  const hd = sideMedia(media(1920, 1080, true), 20e9);
  assert.deepEqual(pairLabels(uhd, hd), ['2160p', 'ITA']);
  const big = sideMedia(media(1920, 1080, true), 30e9);
  assert.deepEqual(pairLabels(big, hd), ['1080p', 'ITA']);
  assert.deepEqual(pairLabels(hd, big), ['ITA', '1080p']);
});

test('neither Italian, or no media info: the resolution, else "video"', () => {
  assert.deepEqual(pairLabels(sideMedia(media(3840, 2160, false), 1), sideMedia(media(1920, 1080, false), 1)), ['2160p', '1080p']);
  assert.deepEqual(pairLabels(sideMedia(null, 1), sideMedia(media(1920, 1080, true), 1)), ['video', 'ITA']);
});

test('the label goes after the film, and comes off again with its number', () => {
  assert.equal(labelledName('Sample Film (2014)', 'ITA'), 'Sample Film (2014) ITA');
  assert.equal(withoutLabel('Sample Film (2014) ITA'), 'Sample Film (2014)');
  assert.equal(withoutLabel('Sample Film (2014) 2160p (2)'), 'Sample Film (2014)');
  // The year is not a number a taken name gets
  assert.equal(withoutLabel('Sample Film (2014)'), 'Sample Film (2014)');
  assert.equal(withoutLabel('Sample Film Italia (2014)'), 'Sample Film Italia (2014)');
});

const W = '/watch';
const at = (name: string) => path.join(W, name);
const side = (name: string, label: string, fields: Partial<InputFile> = {}): InputFile => ({
  file: at(name),
  movable: true,
  label,
  given: null,
  ...fields,
});
const plan = (files: [InputFile, InputFile], there: string[] = []) => {
  const present = new Set([...files.map((f) => f.file), ...there.map(at)]);
  return planInputTargets('Sample Film (2014)', files, (f) => present.has(f), path.join, path.dirname);
};

test('two rips named by the ripper get the labels, and the usual name is left free', () => {
  const targets = plan([side('Sample Film (2014).mkv', '2160p'), side('Sample Film (2014) (2).mkv', 'ITA')]);
  assert.deepEqual(targets, [at('Sample Film (2014) 2160p.mkv'), at('Sample Film (2014) ITA.mkv')]);
});

test('files already named stay; a label to correct takes the name of the file that moves away', () => {
  assert.deepEqual(plan([side('Sample Film (2014) 2160p.mkv', '2160p'), side('Sample Film (2014) ITA.mkv', 'ITA')]), [
    at('Sample Film (2014) 2160p.mkv'),
    at('Sample Film (2014) ITA.mkv'),
  ]);
  // Both ITA on their own: the second one becomes the video
  assert.deepEqual(plan([side('Sample Film (2014) ITA.mkv', 'ITA'), side('Sample Film (2014) ITA (2).mkv', '1080p')]), [
    at('Sample Film (2014) ITA.mkv'),
    at('Sample Film (2014) 1080p.mkv'),
  ]);
  // Labels the other way round: the two names swap
  assert.deepEqual(plan([side('Sample Film (2014) ITA.mkv', '2160p'), side('Sample Film (2014) 2160p.mkv', 'ITA')]), [
    at('Sample Film (2014) 2160p.mkv'),
    at('Sample Film (2014) ITA.mkv'),
  ]);
});

test('a name taken by another file is numbered; the same label twice too', () => {
  assert.deepEqual(plan([side('a.mkv', '2160p'), side('b.mkv', 'ITA')], ['Sample Film (2014) ITA.mkv']), [
    at('Sample Film (2014) 2160p.mkv'),
    at('Sample Film (2014) ITA (2).mkv'),
  ]);
  assert.deepEqual(plan([side('a.mkv', '1080p'), side('b.mkv', '1080p')]), [
    at('Sample Film (2014) 1080p.mkv'),
    at('Sample Film (2014) 1080p (2).mkv'),
  ]);
});

test('a file that already has its name keeps it, whichever of the two it is', () => {
  // Neither Italian, same resolution: the one already named stays, the other is numbered
  assert.deepEqual(plan([side('other.mkv', '1080p'), side('Sample Film (2014) 1080p.mkv', '1080p')]), [
    at('Sample Film (2014) 1080p (2).mkv'),
    at('Sample Film (2014) 1080p.mkv'),
  ]);
});

test('a file where it seeds or in the downloads stays; its name still counts as taken', () => {
  const seeding = side('Sample Film (2014) ITA.mkv', 'ITA', { movable: false });
  assert.deepEqual(plan([side('a.mkv', '2160p'), seeding]), [at('Sample Film (2014) 2160p.mkv'), null]);
  assert.deepEqual(plan([side('a.mkv', 'ITA'), seeding]), [at('Sample Film (2014) ITA (2).mkv'), null]);
});

test('a name given by hand is used as it is, refused when taken', () => {
  assert.deepEqual(plan([side('a.mkv', '2160p', { given: 'Video' }), side('b.mkv', 'ITA')]), [at('Video.mkv'), at('Sample Film (2014) ITA.mkv')]);
  // Its own name: it stays
  assert.deepEqual(plan([side('a.mkv', '2160p', { given: 'a' }), side('b.mkv', 'ITA')]), [at('a.mkv'), at('Sample Film (2014) ITA.mkv')]);
  assert.throws(() => plan([side('a.mkv', '2160p', { given: 'other' }), side('b.mkv', 'ITA')], ['other.mkv']), InputNameTaken);
  assert.throws(() => plan([side('a.mkv', '2160p', { given: 'same' }), side('b.mkv', 'ITA', { given: 'same' })]), InputNameTaken);
});

test('the renames in order: the one taking the other\'s name goes second, a swap is said', () => {
  const files = [at('A.mkv'), at('B.mkv')];
  assert.deepEqual(orderMoves(files, [at('A.mkv'), null]), { moves: [], swapped: false });
  assert.deepEqual(orderMoves(files, [at('C.mkv'), at('B.mkv')]), { moves: [{ index: 0, to: at('C.mkv') }], swapped: false });
  assert.deepEqual(orderMoves(files, [at('B.mkv'), at('C.mkv')]), {
    moves: [
      { index: 1, to: at('C.mkv') },
      { index: 0, to: at('B.mkv') },
    ],
    swapped: false,
  });
  assert.equal(orderMoves(files, [at('B.mkv'), at('A.mkv')]).swapped, true);
});
