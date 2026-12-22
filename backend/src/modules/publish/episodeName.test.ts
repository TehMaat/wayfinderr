import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeTitle } from '../../services/ripper/tmdb.js';
import {
  checkEpisodeTemplate,
  DEFAULT_EPISODE_TEMPLATE,
  DEFAULT_SERVICES,
  episodeCode,
  NameTemplateError,
  parseEpisodeName,
  parseServices,
  readable,
  seriesQueries,
  serviceTag,
  servicesText,
} from './episodeName.js';

const services = parseServices(DEFAULT_SERVICES);
const read = (name: string, template = DEFAULT_EPISODE_TEMPLATE) => parseEpisodeName(name, template, services);

describe('the name of an episode', () => {
  it('follows the default template', () => {
    assert.deepEqual(read('La Costa Lunga_S11E24_Riposo al faro.Amazon.mkv'), {
      series: 'La Costa Lunga',
      year: null,
      season: 11,
      episode: 24,
      episodeEnd: null,
      title: 'Riposo al faro',
      service: 'Amazon',
      suffix: '',
    });
  });

  it('takes underscores in the title of the series', () => {
    const e = read('Squadra F_A_R_O__S01E01_Pilota.Disney+.mkv')!;
    assert.equal(e.series, 'Squadra F_A_R_O');
    assert.equal(normalizeTitle(e.series), normalizeTitle('Squadra F.A.R.O.'));
    assert.deepEqual([e.season, e.episode, e.title, e.service], [1, 1, 'Pilota', 'Disney+']);
  });

  it('takes any suffix after the service: the two videos of a pair', () => {
    for (const [name, suffix] of [
      ['Il Faro Spento_S02E03_Nebbia.Disney+_1.mkv', '_1'],
      ['Il Faro Spento_S02E03_Nebbia.Disney+_2.mkv', '_2'],
      ['Il Faro Spento_S02E03_Nebbia.Apple TV+ DV.mkv', ' DV'],
    ]) {
      const e = read(name)!;
      assert.equal(e.title, 'Nebbia');
      assert.equal(e.suffix, suffix);
      assert.notEqual(serviceTag(e.service, services), '');
    }
  });

  it('takes a service that is not in the table, without a tag', () => {
    const e = read('Il Faro Spento_S02E03_Nebbia.Faro Play_1.mkv')!;
    assert.deepEqual([e.title, e.service, e.suffix], ['Nebbia', 'Faro Play', '_1']);
    assert.equal(serviceTag(e.service, services), '');
    assert.equal(read('Il Faro Spento_S02E03_Adesso.Now.Faro Play.mkv')!.service, 'Faro Play');
  });

  it('takes a title of the episode with dots, underscores, or none', () => {
    assert.equal(read('Il Faro Spento_S02E03_Sig. Nebbia... parte 1.Amazon.mkv')!.title, 'Sig. Nebbia... parte 1');
    assert.equal(read('Il Faro Spento_S02E03_Notte_ e giorno.Amazon.mkv')!.title, 'Notte e giorno');
    const none = read('Il Faro Spento_S02E03.Amazon.mkv')!;
    assert.deepEqual([none.title, none.service], ['', 'Amazon']);
  });

  it('takes a file with two episodes', () => {
    const e = read('Il Faro Spento_S02E03E04_Nebbia.Amazon.mkv')!;
    assert.deepEqual([e.episode, e.episodeEnd, episodeCode(e)], [3, 4, 'S02E03E04']);
    assert.equal(read('Il Faro Spento_S02E03-E04_Nebbia.Amazon.mkv')!.episodeEnd, 4);
  });

  it('refuses a name without the season and the episode', () => {
    for (const name of ['Il Faro Spento_2x03_Nebbia.Amazon.mkv', 'Il Faro Spento_2021.Amazon.mkv', '_S01E01_Nebbia.Amazon.mkv']) {
      assert.equal(read(name), null, name);
    }
  });

  it('follows another template', () => {
    const e = read('[Netflix] Il.Faro.Spento.(2021).S02E03 - Nebbia.mkv', '[{service}] {series}.{year}.{SxxExx} - {episode}')!;
    assert.deepEqual([e.service, e.series, e.year, e.season, e.episode, e.title], ['Netflix', 'Il.Faro.Spento', 2021, 2, 3, 'Nebbia']);
  });

  it('says what is wrong in a template', () => {
    for (const [template, why] of [
      ['{SxxExx}_{episodio}', /\{serie\} is missing/],
      ['{serie}_{episodio}', /\{SxxExx\} is missing/],
      ['{serie}_{SxxExx}_{regista}', /unknown part/],
      ['{serie}{SxxExx}', /something must split/],
      ['{serie}_{SxxExx}_{series}', /twice/],
      ['x/{serie}_{SxxExx}', /without folders/],
    ] as const) {
      assert.throws(() => checkEpisodeTemplate(template), (e: Error) => e instanceof NameTemplateError && why.test(e.message), template);
    }
  });
});

describe('the services', () => {
  it('are a name and a tag a line', () => {
    assert.equal(servicesText(parseServices('Faro Play=fpl, Amazon = AMZN')), 'Faro Play = FPL\nAmazon = AMZN');
    assert.equal(serviceTag('faro play', parseServices('Faro Play = FPL')), 'FPL');
    assert.equal(serviceTag('AMZN', services), 'AMZN');
    assert.throws(() => parseServices('Amazon'), NameTemplateError);
    assert.throws(() => parseServices('Amazon = A\namazon = B'), NameTemplateError);
  });
});

describe('the title of a series', () => {
  it('is written as a person does', () => {
    assert.equal(readable('Squadra F_A_R_O_'), 'Squadra F.A.R.O.');
    assert.equal(readable('Il.Faro.Spento'), 'Il Faro Spento');
    assert.equal(readable('Il Faro_ Spento'), 'Il Faro Spento');
    assert.deepEqual(seriesQueries('Squadra F_A_R_O'), ['Squadra F.A.R.O.', 'Squadra FARO', 'Squadra F A R O']);
    assert.deepEqual(seriesQueries('Il Faro Spento'), ['Il Faro Spento']);
  });
});
