import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MediaInfo } from '../../types/index.js';
import { analyze } from './name.js';
import { buildPackName, buildWebName, checkWebName, cleanName, DEFAULT_FILM_WEB_NAME, DEFAULT_WEB_NAME, FilmNameOf, packFileName, WebNameError, WebNameOf, webNameProblem } from './webName.js';

const media = (over: { hdr?: string; codec?: string; width?: number; height?: number; audio?: object[]; subtitles?: string[] } = {}) =>
  ({
    videoTracks: [{ index: 0, codec: over.codec ?? 'h264', width: over.width ?? 1920, height: over.height ?? 1080, hdr: over.hdr ?? null }],
    audioTracks: over.audio ?? [
      { index: 1, codec: 'eac3', language: 'eng', channels: 6, bitrate: 640000 },
      { index: 2, codec: 'eac3', language: 'ita', channels: 6, bitrate: 640000 },
    ],
    subtitles: (over.subtitles ?? []).map((language, i) => ({ index: 10 + i, codec: 'subrip', language })),
  }) as unknown as MediaInfo;

const of: WebNameOf = { series: 'Il Faro Spento', code: 'S01E02', episode: "L'ultima nebbia", year: '2021', service: 'NF', tag: 'TAG' };
const name = (m: MediaInfo, over: Partial<WebNameOf> = {}, template = DEFAULT_WEB_NAME) => buildWebName(template, { ...of, ...over }, analyze(m));

describe('the release name of a WEB-DL', () => {
  it('follows the default template', () => {
    assert.deepEqual(name(media()), { name: 'Il.Faro.Spento.S01E02.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG', missing: [] });
  });

  it('says Dolby Vision, HDR10+ and Atmos', () => {
    const m = media({
      codec: 'hevc',
      width: 3840,
      height: 2160,
      hdr: 'Dolby Vision P8 (HDR10+)',
      audio: [{ index: 1, codec: 'eac3', language: 'ita', channels: 6, title: 'Dolby Atmos' }],
    });
    assert.equal(name(m).name, 'Il.Faro.Spento.S01E02.2160p.NF.WEB-DL.DV.HDR10P.DDP5.1.Atmos.ITA.H.265-TAG');
  });

  it('leaves out what is not there, with its separator', () => {
    assert.equal(name(media(), { tag: '' }).name, 'Il.Faro.Spento.S01E02.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264');
    assert.equal(name(media(), {}, '{serie} {SxxExx} {DV} - {tag}').name, 'Il.Faro.Spento.S01E02-TAG');
  });

  it('names the Italian audio, and more than two languages as MULTI', () => {
    const m = media({
      audio: [
        { index: 1, codec: 'eac3', language: 'eng', channels: 8 },
        { index: 2, codec: 'aac', language: 'ita', channels: 2 },
        { index: 3, codec: 'eac3', language: 'fra', channels: 6 },
      ],
    });
    assert.equal(name(m).name, 'Il.Faro.Spento.S01E02.1080p.NF.WEB-DL.AAC2.0.ITA.ENG.MULTI.H.264-TAG');
  });

  it('says which needed parts are missing', () => {
    const r = name(media({ audio: [] }), { service: '' });
    assert.deepEqual(r.missing, ['{servizio}', '{audio}', '{lingue}']);
    assert.equal(r.name, 'Il.Faro.Spento.S01E02.1080p.WEB-DL.H.264-TAG');
  });

  it('writes the episode, the year and the subtitles in a template that asks for them', () => {
    const r = name(media({ subtitles: ['ita', 'eng'] }), {}, '{series}.{year}.{SxxExx}.{episode}.{resolution}.{subtitles}-{tag}');
    assert.equal(r.name, 'Il.Faro.Spento.2021.S01E02.L.ultima.nebbia.1080p.SUBS.ITA.ENG-TAG');
  });

  it('refuses a template that gives no name', () => {
    checkWebName(DEFAULT_WEB_NAME);
    for (const t of ['{SxxExx}', '{serie}', '{serie}.{SxxExx}.{regista}', '{serie}/{SxxExx}', '{serie}.{SxxExx}.{']) {
      assert.throws(() => checkWebName(t), WebNameError, t);
    }
  });

  it('cleans and checks a name typed by hand', () => {
    assert.equal(cleanName(' Il Faro: Spento/S01E02 .-TAG. '), 'Il.Faro.SpentoS01E02-TAG');
    assert.equal(cleanName('Il.Faro.S01E01.WEB-DL.H.264-TAG'), 'Il.Faro.S01E01.WEB-DL.H.264-TAG');
    assert.equal(webNameProblem('Il.Faro.Spento.S01E02-TAG'), null);
    assert.match(webNameProblem('Il.Faro.Spento-TAG')!, /season and the episode/);
    assert.match(webNameProblem(' .-')!, /missing/);
  });
});

describe('the release name of a season pack (issue #244)', () => {
  const episode = (n: number, m: MediaInfo, over: Partial<WebNameOf> = {}) => ({ of: { ...of, code: `S01E0${n}`, episode: `Parte ${n}`, ...over }, analysis: analyze(m) });

  it('has the season alone, and leaves out the title of the episodes', () => {
    const r = buildPackName('{serie}.{SxxExx}.{episodio}.{risoluzione}.{servizio}-{tag}', 'S01', [episode(1, media()), episode(2, media())]);
    assert.equal(r.name, 'Il.Faro.Spento.S01.1080p.NF-TAG');
    assert.deepEqual(r.files, ['Il.Faro.Spento.S01E01.Parte.1.1080p.NF-TAG', 'Il.Faro.Spento.S01E02.Parte.2.1080p.NF-TAG']);
    assert.deepEqual([r.missing, r.others], [[], []]);
  });

  it('takes the name of most episodes, and tells the others and what lacks', () => {
    const r = buildPackName(DEFAULT_WEB_NAME, 'S01', [episode(1, media({ codec: 'hevc' })), episode(2, media()), episode(3, media()), episode(4, media(), { service: '' })]);
    assert.equal(r.name, 'Il.Faro.Spento.S01.1080p.NF.WEB-DL.DDP5.1.ENG.ITA.H.264-TAG'.replace('ENG.ITA', 'ITA.ENG'));
    assert.deepEqual(r.others!.map((o) => o.slice(0, 7)), ['S01E01:', 'S01E04:']);
    assert.deepEqual(r.missing, ['{servizio}']);
  });

  it('checks a name typed by hand, and gives it to the files with their episode', () => {
    const typed = 'Il.Faro.Spento.S01.2160p.NF.WEB-DL-TAG';
    assert.equal(webNameProblem(typed, 'pack'), null);
    assert.match(webNameProblem('Il.Faro.Spento.S01E02.2160p-TAG', 'pack')!, /season alone/);
    assert.match(webNameProblem('Il.Faro.Spento.2160p-TAG', 'pack')!, /season alone/);
    assert.match(webNameProblem(typed)!, /season and the episode/);
    assert.equal(packFileName(typed, 'S01E02'), 'Il.Faro.Spento.S01E02.2160p.NF.WEB-DL-TAG');
  });
});

describe('the release name of a WEB-DL film', () => {
  const film: FilmNameOf = { title: 'Il Faro Spento', year: '2021', version: '', service: 'NF', tag: 'TAG' };
  const filmName = (over: Partial<FilmNameOf> = {}, m = media(), template = DEFAULT_FILM_WEB_NAME) => buildWebName(template, { ...film, ...over }, analyze(m));

  it('follows the default template', () => {
    assert.deepEqual(filmName(), { name: 'Il.Faro.Spento.2021.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG', missing: [] });
  });

  it('says the version, never Theatrical', () => {
    assert.equal(filmName({ version: "Director's Cut" }).name, 'Il.Faro.Spento.2021.DIRECTORS.CUT.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG');
    assert.equal(filmName({ version: 'Theatrical' }).name, filmName().name);
  });

  it('says that the service or the year is missing', () => {
    const r = filmName({ service: '', year: '' });
    assert.deepEqual(r.missing, ['{anno}', '{servizio}']);
    assert.equal(r.name, 'Il.Faro.Spento.1080p.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG');
  });

  it('has its own parts, and an episode its own', () => {
    assert.doesNotThrow(() => checkWebName(DEFAULT_FILM_WEB_NAME, 'film'));
    assert.doesNotThrow(() => checkWebName('{title} {year} {version}', 'film'));
    assert.throws(() => checkWebName('{titolo}.{servizio}', 'film'), /needs \{anno\}/);
    assert.throws(() => checkWebName('{anno}.{servizio}', 'film'), /needs \{titolo\}/);
    assert.throws(() => checkWebName('{titolo}.{anno}.{SxxExx}', 'film'), /unknown part: \{SxxExx\}/);
    assert.throws(() => checkWebName('{serie}.{SxxExx}.{titolo}'), /unknown part: \{titolo\}/);
  });

  it('needs a year in a name typed by hand', () => {
    assert.equal(webNameProblem('Il.Faro.Spento.2021.1080p-TAG', 'film'), null);
    assert.match(webNameProblem('Il.Faro.Spento.1080p-TAG', 'film')!, /the year/);
  });
});
