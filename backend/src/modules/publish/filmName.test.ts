// The name a WEB-DL film arrives with, and what the file says against it (issue #237)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MediaInfo } from '../../types/index.js';
import { DEFAULT_SERVICES, NameTemplateError, parseServices } from './episodeName.js';
import { checkFilmTemplate, DEFAULT_FILM_TEMPLATE, parseFilmName, strayService } from './filmName.js';
import { discSigns } from './webCheck.js';

const services = parseServices(DEFAULT_SERVICES);
const read = (name: string, template = DEFAULT_FILM_TEMPLATE) => parseFilmName(name, template, services);

describe('the name of a WEB-DL film', () => {
  it('is read with the default template', () => {
    assert.deepEqual(read('Il Faro Spento_2021.Amazon.mkv'), { title: 'Il Faro Spento', year: 2021, service: 'Amazon', tag: 'AMZN', suffix: '' });
    assert.equal(read('Il Faro Spento_2021.Disney+.mkv')?.tag, 'DSNP');
    assert.equal(read('Il Faro Spento_2021.NF.mkv')?.tag, 'NF');
    assert.equal(read('Il Faro Spento_2021.Amazon_1.mkv')?.suffix, '_1');
  });

  it('keeps the numbers and the signs of a title', () => {
    assert.deepEqual([read('Porto 2049_2017.Netflix.mkv')?.title, read('Porto 2049_2017.Netflix.mkv')?.year], ['Porto 2049', 2017]);
    assert.equal(read('Faro_ La marea_2021.Netflix.mkv')?.title, 'Faro La marea');
    assert.equal(read('1917_2019.Netflix.mkv')?.title, '1917');
  });

  it('takes a service that is not in the table, without its tag', () => {
    assert.deepEqual(read('Il Faro Spento_2021.Faro Play.mkv'), { title: 'Il Faro Spento', year: 2021, service: 'Faro Play', tag: '', suffix: '' });
  });

  it('is never the one of a rip or of a release', () => {
    for (const name of [
      'Il Faro Spento (2021).mkv',
      'Il Faro Spento (2021) ITA.mkv',
      'Il Faro Spento_2021.mkv',
      'Il Faro Spento_2021.1080p.mkv',
      'Il Faro Spento_2021.REMUX.mkv',
      "Il Faro Spento_2021.Director's Cut.mkv",
      'Il Faro Spento_2021.1080p.BluRay.x264-GRUPPO.mkv',
      'Il.Faro.Spento.2021.1080p.NF.WEB-DL.DDP5.1.H.264-GRUPPO.mkv',
      'Il.Faro.Spento.2021.REMUX.1080P.VU.DTSHD.MA.ITA-GRUPPO.mkv',
    ]) assert.equal(read(name), null, name);
  });

  it('follows another template', () => {
    assert.equal(read('Amazon - Il Faro Spento (2021).mkv', '{service} - {title} ({year})')?.year, 2021);
    assert.equal(read('Il.Faro.Spento.Netflix.mkv', '{titolo}.{servizio}')?.title, 'Il Faro Spento');
  });

  it('refuses a template without the title or the service', () => {
    assert.throws(() => checkFilmTemplate('{titolo}_{anno}'), /needs \{servizio\}/);
    assert.throws(() => checkFilmTemplate('{anno}.{servizio}'), /needs \{titolo\}/);
    assert.throws(() => checkFilmTemplate('{titolo}.{SxxExx}.{servizio}'), NameTemplateError);
  });

  it('is told apart from a name that only ends with a service', () => {
    assert.equal(strayService('Il Faro Spento.Amazon.mkv', services), 'Amazon');
    assert.equal(strayService('Il Faro Spento (2021).mkv', services), '');
  });
});

describe('the signs of a disc in a file', () => {
  const media = (over: object = {}) =>
    ({
      container: { encoder: 'libebml v1.4.5 + libmatroska v1.7.1', bitrate: 6_500_000 },
      videoTracks: [{ codec: 'h264', width: 1920, height: 1080, bitrate: 6_000_000 }],
      audioTracks: [{ codec: 'eac3', profile: null, language: 'ita' }],
      subtitles: [{ codec: 'subrip', language: 'ita' }],
      ...over,
    }) as unknown as MediaInfo;

  it('are none in a WEB-DL', () => {
    assert.equal(discSigns(media()), '');
    assert.equal(discSigns(media({ container: undefined })), '');
    assert.equal(discSigns(media({ videoTracks: [{ codec: 'hevc', width: 3840, height: 1600, bitrate: 28_000_000 }] })), '');
  });

  it('are the program, the tracks and the bitrate', () => {
    const disc = media({
      container: { encoder: 'libmakemkv v1.17.8 (1.3.10/1.5.2) x86_64-linux-gnu' },
      videoTracks: [{ codec: 'h264', width: 1920, height: 800, bitrate: 31_200_000 }],
      audioTracks: [{ codec: 'dts', profile: 'DTS-HD MA' }, { codec: 'truehd', profile: null }, { codec: 'dts', profile: 'DTS' }],
      subtitles: [{ codec: 'hdmv_pgs_subtitle' }, { codec: 'hdmv_pgs_subtitle' }],
    });
    assert.equal(discSigns(disc), 'MakeMKV, DTS-HD MA, TrueHD, DTS, PGS, 31 Mb/s');
    assert.equal(discSigns(media({ videoTracks: [{ codec: 'mpeg2video', width: 720, height: 576, bitrate: null }], subtitles: [{ codec: 'dvd_subtitle' }] })), 'VobSub, MPEG-2');
  });
});
