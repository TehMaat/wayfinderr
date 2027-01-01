// The series of the plan (issue #236): from the file in the folder to its upload
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { MediaInfo } from '../../types/index.js';
import { packOf, packText, readPackFile } from '../../services/pack.js';
import { analyze } from '../../services/release/name.js';
import { PlanError } from './plan.js';
import { FakeRunner } from './doviRunner.fixture.js';
import { folderProblem } from './series.js';
import { SeriesService } from './seriesService.js';
import type { Episode, FoundShow } from './tmdb.js';

const SHOWS: FoundShow[] = [
  { id: 101, name: 'Il Faro Spento', original_name: 'The Dark Lighthouse', first_air_date: '2021-03-01', poster_path: '/faro.jpg' },
  { id: 102, name: 'La Costa Lunga', original_name: 'La Costa Lunga', first_air_date: '1998-09-01', poster_path: null },
  { id: 103, name: 'La Costa Lunga', original_name: 'La Costa Lunga', first_air_date: '2024-09-01', poster_path: null },
  { id: 104, name: 'Squadra F.A.R.O.', original_name: 'Team F.A.R.O.', first_air_date: '2019-01-01', poster_path: null },
];

const TODAY = '2026-12-22';
const SEASON: Episode[] = [
  { episode_number: 1, name: 'Nebbia', air_date: '2026-12-01' },
  { episode_number: 2, name: 'Marea', air_date: '2026-12-08' },
  { episode_number: 3, name: 'Alba', air_date: '2027-01-05' },
];

describe('the series of the plan', () => {
  let dir: string;
  let prisma: PrismaClient;
  let folder: string;
  let service: SeriesService;
  let calls: string[];
  let env: NodeJS.ProcessEnv;
  let tmdbDown: boolean;
  let localError: string;
  let season: Episode[];
  let hdr: Record<string, string | Error>;
  let runner: FakeRunner;
  let films: string[];
  let filmName: RegExp;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-series-'));
    const url = `file:${path.join(dir, 'test.db')}`;
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '../../..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url } } });
  });
  after(async () => {
    await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const make = () =>
    new SeriesService(
      prisma,
      () => ({
        async tv(id) {
          return SHOWS.find((s) => s.id === id)!;
        },
        async searchTv(query) {
          if (tmdbDown) throw new Error('TMDB does not answer');
          const words = query.toLowerCase().split(' ');
          return SHOWS.filter((s) => words.some((w) => s.name.toLowerCase().includes(w)));
        },
        async season() {
          return season;
        },
      }),
      {
        async read(uploadId) {
          calls.push('read');
          await prisma.upload.update({ where: { id: uploadId }, data: { hasItalianAudio: true } });
        },
        async enqueue(uploadId) {
          calls.push('upload');
          await prisma.upload.update({ where: { id: uploadId }, data: { status: 'QUEUED', holdMessage: null } });
        },
        async releaseLocally(uploadId) {
          calls.push('local');
          if (localError) throw new Error(localError);
          await prisma.upload.update({ where: { id: uploadId }, data: { status: 'COMPLETED' } });
        },
        async film({ filepath, filename, existing }) {
          if (!filmName.test(filename)) return false;
          films.push(`${path.basename(filepath)}${existing ? ' (existing)' : ''}`);
          return true;
        },
        async hdrOf(filepath) {
          const of = hdr[path.basename(filepath)] ?? '';
          if (of instanceof Error) throw of;
          return of;
        },
      },
      runner.joins,
      env
    );

  beforeEach(async () => {
    films = [];
    filmName = /_\d{4}\./;
    folder = fs.mkdtempSync(path.join(dir, 'series-'));
    calls = [];
    env = {};
    tmdbDown = false;
    localError = '';
    season = SEASON;
    hdr = {};
    runner = new FakeRunner(prisma, dir, folder);
    await prisma.publishDoviJoin.deleteMany();
    await prisma.publishSeriesFile.deleteMany();
    await prisma.publishSeriesName.deleteMany();
    await prisma.publishSeries.deleteMany();
    await prisma.upload.deleteMany();
    await prisma.setting.deleteMany();
    service = make();
  });

  const arrive = (filename: string, content = 'x') => {
    const filepath = path.join(folder, filename);
    fs.writeFileSync(filepath, content);
    return service.arrived({ filepath, filename });
  };
  /** Until the episodes started in the background are done. */
  const settled = () => service.readAgain();
  const uploads = async () => (await prisma.upload.findMany({ orderBy: { filename: 'asc' } })).map((u) => `${u.filename}: ${u.status}`);

  it('leaves a file alone while its series is not in the plan, also after a restart', async () => {
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    assert.deepEqual(await uploads(), []);
    const view = await service.view(TODAY);
    assert.deepEqual(view.series, []);
    assert.equal(view.found.length, 1);
    assert.equal(view.found[0].tmdb!.tmdbId, 101);
    assert.deepEqual(view.found[0].files.map((f) => [f.code, f.service]), [['S01E01', 'NF']]);

    service = make();
    await service.arrived({ filepath: path.join(folder, 'Il Faro Spento_S01E01_Nebbia.Netflix.mkv'), filename: 'Il Faro Spento_S01E01_Nebbia.Netflix.mkv' });
    assert.equal((await service.view(TODAY)).found[0].files.length, 1);
    assert.deepEqual(calls, []);
  });

  it('starts the episodes already in the folder once the series is added, then each one that arrives', async () => {
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    await service.add(101, null, 'ilfarospento');
    await settled();
    await arrive('Il Faro Spento_S01E02_Marea.Netflix.mkv');
    assert.deepEqual(await uploads(), ['Il Faro Spento_S01E01_Nebbia.Netflix.mkv: QUEUED', 'Il Faro Spento_S01E02_Marea.Netflix.mkv: QUEUED']);
    const view = await service.view(TODAY);
    assert.equal(view.found.length, 0);
    assert.deepEqual(
      view.series[0].seasons[0].episodes.map((e) => [e.episode, e.title, e.state]),
      [
        [1, 'Nebbia', 'working'],
        [2, 'Marea', 'working'],
        [3, 'Alba', 'upcoming'],
      ]
    );
    assert.deepEqual(calls, ['read', 'upload', 'read', 'upload']);
  });

  it('pauses, releases here or uploads as the series says, else as the setting says', async () => {
    const series = await service.add(101, 'pause', undefined);
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    assert.deepEqual(await uploads(), ['Il Faro Spento_S01E01_Nebbia.Netflix.mkv: PAUSED']);

    env.SERIES_AFTER = 'local';
    await service.update(series.id, { after: null });
    await arrive('Il Faro Spento_S01E02_Marea.Netflix.mkv');
    localError = 'no release folder';
    await arrive('Il Faro Spento_S01E03_Alba.Netflix.mkv');
    const [one, two, three] = await prisma.upload.findMany({ orderBy: { filename: 'asc' } });
    assert.deepEqual([one.status, two.status, three.status], ['PAUSED', 'COMPLETED', 'PAUSED']);
    assert.match(three.holdMessage!, /Not released locally: no release folder/);

    await service.upload(one.id);
    assert.equal((await prisma.upload.findUnique({ where: { id: one.id } }))!.status, 'QUEUED');
    await assert.rejects(service.upload(one.id), PlanError);
    await assert.rejects(service.update(series.id, { after: 'tomorrow' }), PlanError);
  });

  it('asks which series it is when more have the title, and remembers the answer', async () => {
    await arrive('La Costa Lunga_S11E24_Riposo al faro.Amazon.mkv');
    assert.equal((await service.view(TODAY)).found[0].tmdb, null);
    await service.add(103, null, 'lacostalunga');
    await settled();
    await arrive('La Costa Lunga_S11E25_Il molo.Amazon.mkv');
    assert.equal((await uploads()).length, 2);
    assert.equal((await service.view(TODAY)).series[0].year, '2024');
  });

  it('finds a title written with underscores for the dots', async () => {
    await arrive('Squadra F_A_R_O__S01E01_Pilota.Disney+.mkv');
    assert.equal((await service.view(TODAY)).found[0].tmdb!.tmdbId, 104);
  });

  it('ignores a series until it is taken off the list, also with a new season', async () => {
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    await service.ignore('ilfarospento', true);
    await arrive('Il Faro Spento_S02E01_Ritorno.Netflix.mkv');
    const view = await service.view(TODAY);
    assert.deepEqual([view.found.length, view.ignored.length, view.ignored[0].files.length], [0, 1, 2]);
    await service.ignore('ilfarospento', false);
    assert.equal((await service.view(TODAY)).found.length, 1);
  });

  it('shows a file whose name does not follow the template, and reads it again when that changes', async () => {
    await arrive('Netflix - Il Faro Spento 1x01.mkv');
    await arrive('[Netflix] Il Faro Spento S01E01.mkv');
    assert.equal((await service.view(TODAY)).unread.length, 2);
    env.SERIES_FILE_NAME = '[{servizio}] {serie} {SxxExx}';
    await service.readAgain();
    const view = await service.view(TODAY);
    assert.deepEqual([view.unread.length, view.found.length], [1, 1]);
  });

  it('hands over the films of the same folder, also once their template reads them (#284)', async () => {
    await arrive('La Diga_2021.Netflix.mkv');
    assert.deepEqual(films, ['La Diga_2021.Netflix.mkv']);
    assert.equal(await prisma.publishSeriesFile.count(), 0);
    // An episode is never asked about, a name nobody reads is shown
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    await arrive('Netflix - La Diga 2021.mkv');
    assert.equal(films.length, 1);
    assert.equal((await service.view(TODAY)).unread.length, 1);
    filmName = /^Netflix - /;
    await service.readAgain();
    assert.deepEqual(films.slice(1), ['Netflix - La Diga 2021.mkv']);
    assert.equal((await service.view(TODAY)).unread.length, 0);
  });

  it('pauses a second file of an episode already on its way', async () => {
    await service.add(101, null, undefined);
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix_1.mkv');
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix_2.mkv');
    const second = (await prisma.upload.findMany({ orderBy: { filename: 'asc' } }))[1];
    assert.equal(second.status, 'PAUSED');
    assert.match(second.holdMessage!, /Another file of S01E01 is already here: .*_1\.mkv/);
    assert.equal((await service.view(TODAY)).series[0].seasons[0].episodes[0].state, 'working');
  });

  it('shows why an episode was skipped, and lets another file take its place', async () => {
    await service.add(101, null, undefined);
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    await prisma.upload.updateMany({ data: { status: 'SKIPPED', error: 'No Italian audio or subtitles found' } });
    const e = (await service.view(TODAY)).series[0].seasons[0].episodes[0];
    assert.deepEqual([e.state, e.message], ['skipped', 'No Italian audio or subtitles found']);
    await arrive('Il Faro Spento_S01E01_Nebbia.Amazon.mkv');
    assert.equal((await service.view(TODAY)).series[0].seasons[0].episodes[0].state, 'working');
  });

  it('does not start again an episode whose upload left the history, but on request', async () => {
    await service.add(101, null, undefined);
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    await prisma.upload.deleteMany();
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    assert.deepEqual(await uploads(), []);
    const e = (await service.view(TODAY)).series[0].seasons[0].episodes[0];
    assert.equal(e.state, 'gone');
    await service.startFile(e.fileId!);
    assert.equal((await uploads()).length, 1);
    await assert.rejects(service.startFile(e.fileId!), PlanError);
  });

  it('asks TMDB again later when it did not answer', async () => {
    tmdbDown = true;
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    assert.equal((await service.view(TODAY)).found[0].tmdb, null);
    tmdbDown = false;
    await service.refresh();
    assert.equal((await service.view(TODAY)).found[0].tmdb!.tmdbId, 101);
  });

  it('sends again where its series says an episode being read when Wayfinderr stopped', async () => {
    const series = await service.add(101, 'pause', undefined);
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    await prisma.upload.updateMany({ data: { status: 'PENDING' } });
    await prisma.upload.create({ data: { filename: 'Un film.mkv', filepath: '/x/Un film.mkv', size: 1n } });
    await make().resumePending();
    assert.deepEqual(await uploads(), ['Il Faro Spento_S01E01_Nebbia.Netflix.mkv: PAUSED', 'Un film.mkv: PENDING']);
    await service.remove(series.id);
    assert.equal((await service.view(TODAY)).series.length, 0);
  });

  it('names an episode with the template, and a film not at all', async () => {
    await service.add(101, 'pause', undefined);
    await arrive('Il Faro Spento_S01E01_Nebbia.Netflix.mkv');
    const film = await prisma.upload.create({ data: { filename: 'Un film.mkv', filepath: '/x/Un film.mkv', size: 1n } });
    const episode = (await prisma.upload.findFirst({ where: { status: 'PAUSED' } }))!;
    const analysis = analyze({
      videoTracks: [{ index: 0, codec: 'h264', width: 1920, height: 1080, hdr: null }],
      audioTracks: [{ index: 1, codec: 'eac3', language: 'ita', channels: 6 }],
      subtitles: [],
    } as unknown as MediaInfo);
    assert.deepEqual(await service.releaseName(episode.id, analysis, 'TAG'), { name: 'Il.Faro.Spento.S01E01.1080p.NF.WEB-DL.DDP5.1.ITA.H.264-TAG', missing: [] });
    assert.equal(await service.releaseName(film.id, analysis, 'TAG'), null);
    assert.deepEqual([await service.isEpisode(episode.id), await service.isEpisode(film.id)], [true, false]);
    assert.deepEqual([...(await service.episodesOf([episode.id, film.id]))], [episode.id]);
  });

  // Season packs (issue #244)
  const file = (n: number, title = 'Nebbia', service = 'Netflix') => `Il Faro Spento_S01E0${n}_${title}.${service}.mkv`;
  const season1 = async () => (await service.view(TODAY)).series[0].seasons.find((s) => s.season === 1)!;
  /** What was started in the background, also after a change of the method. */
  const quiet = async () => {
    for (let i = 0; i < 6; i++) await settled();
  };

  it('makes the pack once every episode of the season is here, also those not out yet', async () => {
    await service.add(101, null, undefined, 'pack');
    await arrive(file(1));
    await arrive(file(3, 'Alba'), 'xxx');
    assert.deepEqual(await uploads(), []);
    const s = await season1();
    assert.deepEqual([s.method, s.pack, s.waitsFor, s.listed], ['pack', null, [2], true]);
    assert.deepEqual(s.episodes.map((e) => e.state), ['waiting', 'missing', 'waiting']);

    await arrive(file(2, 'Marea'), 'xx');
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: QUEUED']);
    const upload = (await prisma.upload.findFirst())!;
    assert.equal(upload.size, 6n);
    assert.deepEqual(packOf(upload)!.map((f) => [f.code, f.name, f.size]), [
      ['S01E01', file(1), 1],
      ['S01E02', file(2, 'Marea'), 2],
      ['S01E03', file(3, 'Alba'), 3],
    ]);
    const went = await season1();
    assert.deepEqual([went.pack!.state, went.pack!.files, went.waitsFor], ['working', 3, []]);
    assert.deepEqual(went.episodes.map((e) => e.state), ['working', 'working', 'working']);
    assert.equal(await service.isEpisode(upload.id), true);
  });

  it('waits for an episode TMDB added since, and goes when TMDB drops it', async () => {
    const series = await service.add(101, null, undefined, 'pack');
    await arrive(file(1));
    await arrive(file(2, 'Marea'));
    // Read a while ago: asked again before the pack is made
    await prisma.publishSeriesSeason.updateMany({ data: { checkedAt: new Date(Date.now() - 2 * 3_600_000) } });
    season = [...SEASON, { episode_number: 4, name: 'Notte', air_date: '2027-01-12' }];
    await arrive(file(3, 'Alba'));
    assert.deepEqual([await uploads(), (await season1()).waitsFor], [[], [4]]);

    await prisma.publishSeriesSeason.updateMany({ where: { seriesId: series.id }, data: { checkedAt: new Date(0) } });
    season = SEASON;
    await service.refresh();
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: QUEUED']);
  });

  it('goes one by one again when the season says so, and nothing starts before', async () => {
    const series = await service.add(101, null, undefined, 'pack');
    await arrive(file(1));
    await arrive(file(2, 'Marea'));
    await service.refresh();
    assert.deepEqual(await uploads(), []);
    await service.updateSeason(series.id, 1, { method: 'single' });
    await quiet();
    assert.deepEqual(await uploads(), [`${file(1)}: QUEUED`, `${file(2, 'Marea')}: QUEUED`]);
    const s = await season1();
    assert.deepEqual([s.ownMethod, s.method], ['single', 'single']);
    // Another season keeps the method of the series
    await arrive('Il Faro Spento_S02E01_Ritorno.Netflix.mkv');
    assert.equal((await uploads()).length, 2);
    await assert.rejects(service.updateSeason(series.id, 1, { method: 'pack' }), /Already on their own, no pack can be made: S01E01, S01E02/);
    await assert.rejects(service.updateSeason(series.id, 1, { method: 'all' }), PlanError);
    await assert.rejects(service.updateSeason(series.id, 1, {}), PlanError);
  });

  it('undoes a paused pack, and gathers paused episodes in one', async () => {
    const series = await service.add(101, 'pause', undefined, 'pack');
    for (const n of [1, 2, 3]) await arrive(file(n));
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: PAUSED']);
    assert.equal((await prisma.upload.findFirst())!.holdMessage, 'The pack is ready: it waits for you');
    await service.updateSeason(series.id, 1, { method: 'single' });
    await quiet();
    assert.deepEqual(await uploads(), [1, 2, 3].map((n) => `${file(n)}: PAUSED`));
    await service.updateSeason(series.id, 1, { method: null });
    await quiet();
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: PAUSED']);
    // One gone meanwhile stays in the pack that went
    await service.upload((await prisma.upload.findFirst())!.id);
    await service.updateSeason(series.id, 1, { method: 'single' });
    await quiet();
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: QUEUED']);
  });

  it('leaves as it is a season already gone one by one when the series or the setting change', async () => {
    const series = await service.add(101, null, undefined);
    await arrive(file(1));
    env.SERIES_METHOD = 'pack';
    await service.methodChanged();
    await arrive(file(2, 'Marea'));
    await service.update(series.id, { method: 'pack' });
    await quiet();
    await arrive(file(3, 'Alba'));
    assert.equal((await uploads()).length, 3);
    const s = await season1();
    assert.deepEqual([s.chosen, s.method], ['pack', 'single']);
  });

  it('lets the files that wait for a pack go when the setting changes', async () => {
    env.SERIES_METHOD = 'pack';
    await service.add(101, null, undefined);
    await arrive(file(1));
    assert.deepEqual(await uploads(), []);
    delete env.SERIES_METHOD;
    await service.methodChanged();
    assert.deepEqual(await uploads(), [`${file(1)}: QUEUED`]);
  });

  it('sends the specials one by one, but when their season says otherwise', async () => {
    const series = await service.add(101, null, undefined, 'pack');
    await arrive('Il Faro Spento_S00E01_Dietro la lampada.Netflix.mkv');
    assert.equal((await uploads()).length, 1);
    assert.equal((await service.view(TODAY)).series[0].seasons[0].method, 'single');
    assert.equal((await service.updateSeason(series.id, 2, { method: 'single' })) ?? 'done', 'done');
  });

  it('puts the first file of an episode in the pack, and says of the other', async () => {
    await service.add(101, null, undefined, 'pack');
    await arrive(file(1));
    await arrive(file(1, 'Nebbia', 'Amazon'));
    assert.match((await season1()).episodes[0].message, /Another file of S01E01 is here too.*Amazon\.mkv/);
    await arrive(file(2, 'Marea'));
    await arrive(file(3, 'Alba'));
    assert.deepEqual(packOf((await prisma.upload.findFirst())!)!.map((f) => f.name), [file(1), file(2, 'Marea'), file(3, 'Alba')]);
  });

  it('makes a pack again only with a new file, when it came to nothing', async () => {
    await service.add(101, null, undefined, 'pack');
    for (const n of [1, 2, 3]) await arrive(file(n));
    const first = (await prisma.upload.findFirst())!;
    await prisma.upload.update({ where: { id: first.id }, data: { status: 'SKIPPED', error: 'No Italian audio or subtitles in S01E02' } });
    await prisma.publishSeriesSeason.updateMany({ data: { checkedAt: new Date(0) } });
    await service.refresh();
    assert.equal((await uploads()).length, 1);
    assert.deepEqual([(await season1()).pack!.state, (await season1()).pack!.message], ['skipped', 'No Italian audio or subtitles in S01E02']);

    await arrive(file(2, 'Marea', 'Amazon'));
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: SKIPPED', 'Il Faro Spento S01: QUEUED']);
    const second = (await prisma.upload.findFirst({ where: { status: 'QUEUED' } }))!;
    assert.deepEqual(packOf(second)!.map((f) => f.name), [file(1), file(2, 'Marea', 'Amazon'), file(3)]);
    assert.deepEqual([await service.replaced(first.id), await service.replaced(second.id)], [true, false]);
  });

  it('starts again the whole pack once its upload left the history', async () => {
    await service.add(101, 'pause', undefined, 'pack');
    for (const n of [1, 2, 3]) await arrive(file(n));
    await prisma.upload.deleteMany();
    const s = await season1();
    assert.deepEqual([s.pack, s.waitsFor, s.episodes[1].state], [null, [1, 2, 3], 'gone']);
    await service.startFile(s.episodes[1].fileId!);
    assert.deepEqual(await uploads(), ['Il Faro Spento S01: PAUSED']);
  });

  it('does not send a paused pack that lost a file', async () => {
    await service.add(101, 'pause', undefined, 'pack');
    for (const n of [1, 2, 3]) await arrive(file(n));
    fs.rmSync(path.join(folder, file(2)));
    await assert.rejects(service.upload((await prisma.upload.findFirst())!.id), /no longer here: .*S01E02/);
  });

  it('names the pack by its season, its files by their episode, and says which ones differ', async () => {
    await service.add(101, 'pause', undefined, 'pack');
    for (const n of [1, 2, 3]) await arrive(file(n));
    const media = (codec: string) =>
      ({
        videoTracks: [{ index: 0, codec: 'h264', width: 1920, height: 1080, hdr: null }],
        audioTracks: [{ index: 1, codec, language: 'ita', channels: 6 }],
        subtitles: [],
        hasItalianAudio: true,
      }) as unknown as MediaInfo;
    const upload = (await prisma.upload.findFirst())!;
    const pack = packOf(upload)!;
    const read = (codecs: string[]) => prisma.upload.update({ where: { id: upload.id }, data: { packFiles: packText(pack.map((f, i) => readPackFile(f, media(codecs[i])))) } });
    await read(['eac3', 'eac3', 'eac3']);
    assert.deepEqual(await service.releaseName(upload.id, analyze(media('eac3')), 'TAG'), {
      name: 'Il.Faro.Spento.S01.1080p.NF.WEB-DL.DDP5.1.ITA.H.264-TAG',
      missing: [],
      files: [1, 2, 3].map((n) => `Il.Faro.Spento.S01E0${n}.1080p.NF.WEB-DL.DDP5.1.ITA.H.264-TAG`),
      others: [],
    });
    await read(['eac3', 'ac3', 'eac3']);
    const mixed = (await service.releaseName(upload.id, analyze(media('eac3')), 'TAG'))!;
    assert.deepEqual([mixed.name, mixed.others], ['Il.Faro.Spento.S01.1080p.NF.WEB-DL.DDP5.1.ITA.H.264-TAG', ['S01E02: Il.Faro.Spento.S01.1080p.NF.WEB-DL.DD5.1.ITA.H.264-TAG']]);
  });

  describe('joined for Dolby Vision 8.1 (issue #238)', () => {
    const DV = 'Il Faro Spento_S01E01_Nebbia.Netflix_1.mkv';
    const HDR = 'Il Faro Spento_S01E01_Nebbia.Netflix_2.mkv';
    const JOINED = 'Il Faro Spento_S01E01_Nebbia.Netflix - DV 8.1.mkv';
    beforeEach(() => {
      hdr = { [DV]: 'Dolby Vision P5', [HDR]: 'HDR10+', [JOINED]: 'Dolby Vision P8 + HDR10+' };
    });
    const add = (after = 'upload', method?: string, dv = true) => service.add(101, after, undefined, method, dv);
    const e1 = async () => (await service.view(TODAY)).series[0].seasons[0].episodes[0];
    const ended = async (...args: Parameters<FakeRunner['end']>) => {
      const output = await runner.end(...args);
      await settled();
      return output;
    };

    it('waits for the two versions, joins them and uploads the joined file', async () => {
      const series = await add();
      await arrive(DV);
      let e = await e1();
      assert.deepEqual([e.state, e.message], ['half', 'Only its Dolby Vision version is here: it waits for the HDR10 one']);
      assert.deepEqual([await uploads(), runner.jobs()], [[], []]);

      await arrive(HDR);
      // The HDR10 one first, whatever the order they arrived in
      assert.deepEqual(runner.jobs(), [['command=dovi', `input=series/${HDR}`, `input=series/${DV}`, `output=series/${JOINED}`]]);
      e = await e1();
      // In line: no start yet, but its job is known (issue #271)
      assert.deepEqual([e.state, e.join!.since], ['joining', null]);
      const job = e.join!.job;
      await runner.start([{ event: 'phase', phase: 'inject' }, { event: 'progress', phase: 'inject', done: 1, total: 4 }]);
      e = await e1();
      assert.deepEqual([e.join!.phase, e.join!.progress, e.join!.job], ['inject', 25, job]);
      const since = e.join!.since;
      assert.ok(since);
      assert.deepEqual((await runner.joins.atWork()).map((j) => [j.job, j.files.map((f) => path.basename(f))]), [[job, [HDR, DV]]]);
      // Dyadrr writes it in the folder: it is not an episode that arrived
      await arrive(JOINED);
      assert.deepEqual(await uploads(), []);

      await ended({ decision: 'eligible', warnings: [{ code: 'DOVI_POOR_RPU', message: 'only L1' }] });
      assert.deepEqual(await uploads(), [`${JOINED}: QUEUED`]);
      e = await e1();
      assert.deepEqual([e.state, e.filename, e.service, e.join!.status, e.join!.warnings], ['working', JOINED, 'NF', 'JOINED', [{ code: 'DOVI_POOR_RPU', message: 'only L1' }]]);
      assert.deepEqual([runner.left(), runner.kept], [[], [{ job, decision: 'eligible', code: null, report: true }]]);
      // It ended: its log and its report are still found
      assert.deepEqual([e.join!.job, e.join!.since, await runner.joins.atWork()], [job, since, []]);
      assert.equal(series.dv, true);

      // The two stay until the joined one is on the server
      const [upload] = await prisma.upload.findMany();
      const [join] = await service.joinsOf(upload.id);
      assert.ok(fs.existsSync(path.join(folder, DV)) && fs.existsSync(path.join(folder, HDR)));
      await runner.joins.deleteSources(join);
      assert.deepEqual(fs.readdirSync(folder), [JOINED]);
      const media = { videoTracks: [{ index: 0, codec: 'hevc', width: 3840, height: 2160, hdr: hdr[JOINED] }], audioTracks: [{ index: 1, codec: 'eac3', language: 'ita', channels: 6 }], subtitles: [] } as unknown as MediaInfo;
      assert.equal((await service.releaseName(upload.id, analyze(media), 'TAG'))!.name, 'Il.Faro.Spento.S01E01.2160p.NF.WEB-DL.DV.HDR10P.DDP5.1.ITA.H.265-TAG');
    });

    it('waits for the pack with the joined files', async () => {
      season = SEASON.slice(0, 1);
      await add('pause', 'pack');
      await arrive(HDR);
      assert.deepEqual((await service.view(TODAY)).series[0].seasons[0].waitsFor, [1]);
      await arrive(DV);
      assert.deepEqual(await uploads(), []);
      await ended({ decision: 'eligible' });
      const [upload] = await prisma.upload.findMany();
      assert.deepEqual([upload.status, packOf(upload)!.map((f) => path.basename(f.path))], ['PAUSED', [JOINED]]);
    });

    it('does not go on with two that cannot be joined, and says why; by hand the HDR10 one goes', async () => {
      await add();
      await arrive(DV);
      await arrive(HDR);
      await ended({ decision: 'refused', reasons: [{ code: 'DOVI_FRAMES_DIFFER', message: 'the offset changes' }] });
      const e = await e1();
      assert.deepEqual([e.state, e.message, e.join!.code], ['unjoined', 'the offset changes', 'DOVI_FRAMES_DIFFER']);
      assert.deepEqual(await uploads(), []);
      await service.refresh();
      assert.deepEqual([await uploads(), runner.jobs()], [[], []]);

      await service.goAlone((await prisma.publishSeriesFile.findFirstOrThrow({ where: { filename: DV } })).id);
      assert.deepEqual(await uploads(), [`${HDR}: QUEUED`]);
      assert.equal((await e1()).state, 'working');
      await assert.rejects(service.goAlone(e.fileId!), PlanError);
    });

    it('tries again two that were not joined, and says when Dyadrr is too old', async () => {
      await add();
      await arrive(HDR);
      await arrive(DV);
      await ended({ decision: 'error', reasons: [{ code: 'BAD_ARGUMENTS', message: 'job: unknown command' }], dyadrr: '0.41.0' }, 30);
      let e = await e1();
      assert.deepEqual([e.state, e.message], ['unjoined', 'Dyadrr 0.42.0 or later is needed, this one is 0.41.0: update its image']);
      await service.retryJoin(e.fileId!);
      assert.equal((await e1()).state, 'joining');
      await ended({ decision: 'eligible' });
      e = await e1();
      assert.deepEqual([e.state, e.filename], ['working', JOINED]);
    });

    it('takes a version that comes again in the place of the one refused', async () => {
      await add();
      await arrive(HDR);
      await arrive(DV);
      await ended({ decision: 'refused', reasons: [{ code: 'DOVI_NOT_ALIGNED', message: 'another edit' }] });
      const other = 'Il Faro Spento_S01E01_Nebbia.Netflix_3.mkv';
      hdr[other] = 'Dolby Vision P5';
      await arrive(other);
      assert.deepEqual(runner.jobs()[0].slice(1, 3), [`input=series/${HDR}`, `input=series/${other}`]);
      await ended({ decision: 'eligible' });
      assert.deepEqual(await uploads(), [`${JOINED}: QUEUED`]);
    });

    it('goes on without by hand: with one version only, or taking the job back', async () => {
      await add('upload', 'pack');
      season = SEASON.slice(0, 1);
      await arrive(DV);
      await service.goAlone((await e1()).fileId!);
      assert.deepEqual(await uploads(), ['Il Faro Spento S01: QUEUED']);

      const two = ['Il Faro Spento_S02E01_Nebbia.Netflix_1.mkv', 'Il Faro Spento_S02E01_Nebbia.Netflix_2.mkv'];
      [hdr[two[0]], hdr[two[1]]] = ['Dolby Vision P5', 'HDR10'];
      for (const f of two) await arrive(f);
      assert.equal(runner.jobs().length, 1);
      const waiting = await prisma.publishSeriesFile.findFirstOrThrow({ where: { filename: two[0] } });
      await runner.start();
      await service.goAlone(waiting.id);
      assert.equal(runner.cancelled(), true);
      await ended({ decision: 'cancelled', reasons: [{ code: 'CANCELLED', message: 'stopped' }] }, 50);
      assert.deepEqual(runner.left(), []);
      assert.deepEqual(packOf((await prisma.upload.findMany({ orderBy: { createdAt: 'asc' } }))[1])!.map((f) => path.basename(f.path)), [two[1]]);
    });

    it('sends on as it is a file that is 8.1 already', async () => {
      await add();
      hdr[DV] = 'Dolby Vision P8 + HDR10';
      await arrive(DV);
      assert.deepEqual(await uploads(), [`${DV}: QUEUED`]);
    });

    it('says what cannot be joined, and tells a third file apart', async () => {
      await add();
      hdr[DV] = '';
      await arrive(DV);
      assert.equal((await e1()).message, 'Its video is neither Dolby Vision nor HDR10: there is nothing to join');
      hdr[DV] = new Error('broken');
      await prisma.publishSeriesFile.updateMany({ data: { hdr: null } });
      assert.equal((await e1()).message, 'Its video could not be read: it is tried again within the hour');
      hdr[DV] = 'Dolby Vision P5';
      await arrive(HDR);
      assert.equal(runner.jobs().length, 1);
      const third = 'Il Faro Spento_S01E01_Nebbia.Netflix_3.mkv';
      hdr[third] = 'HDR10';
      await arrive(third);
      assert.equal(runner.jobs().length, 1);
      await ended({ decision: 'eligible' });
      assert.deepEqual(await uploads(), [`${JOINED}: QUEUED`, `${third}: PAUSED`]);
    });

    it('follows the choice of the season and its change by hand', async () => {
      const series = await add('pause', undefined, false);
      await service.updateSeason(series.id, 1, { dv: false });
      await arrive(DV);
      await arrive(HDR);
      assert.deepEqual(await uploads(), [`${DV}: PAUSED`, `${HDR}: PAUSED`]);
      await service.updateSeason(series.id, 1, { dv: true });
      await settled();
      await settled();
      assert.deepEqual([await uploads(), runner.jobs().length], [[], 1]);
      const s = (await service.view(TODAY)).series[0];
      assert.deepEqual([s.dv, s.seasons[0].ownDv, s.seasons[0].dv], [false, true, true]);
      await ended({ decision: 'refused', reasons: [{ code: 'DOVI_NOT_ALIGNED', message: 'another edit' }] });
      await service.updateSeason(series.id, 1, { dv: false });
      await settled();
      await settled();
      assert.equal((await prisma.upload.findMany()).length, 2);
    });

    describe('in Dolby Vision profile 5, without the join (issue #286)', () => {
      const DV2 = 'Il Faro Spento_S01E02_Marea.Netflix.mkv';
      const states = async () => (await service.view(TODAY)).series[0].seasons[0].episodes.map((e) => e.state);
      const answer = async (id: string, dv: boolean) => {
        await service.updateSeason(id, 1, { dv });
        await settled();
        await settled();
      };
      beforeEach(() => {
        hdr[DV2] = 'Dolby Vision P5';
      });

      it('asks once a season, and joins the two versions when told to wait', async () => {
        const series = await add('upload', undefined, false);
        await arrive(DV);
        await arrive(HDR);
        assert.deepEqual([await uploads(), (await states()).slice(0, 2)], [[], ['asked', 'missing']]);
        await answer(series.id, true);
        assert.deepEqual([runner.jobs().length, (await states())[0]], [1, 'joining']);
        await arrive(DV2);
        assert.deepEqual([(await states())[1], await uploads()], ['half', []]);
      });

      it('goes on as it is, the next episodes too', async () => {
        const series = await add('upload', undefined, false);
        await arrive(DV);
        await answer(series.id, false);
        assert.deepEqual(await uploads(), [`${DV}: QUEUED`]);
        await arrive(DV2);
        assert.deepEqual(await uploads(), [`${DV}: QUEUED`, `${DV2}: QUEUED`]);
        assert.deepEqual((await states()).slice(0, 2), ['working', 'working']);
      });

      it('sends the HDR10 version of an episode that has both', async () => {
        await arrive(DV);
        await arrive(HDR);
        const series = await add('upload', undefined, false);
        await settled();
        assert.deepEqual([await uploads(), (await states())[0]], [[], 'asked']);
        await answer(series.id, false);
        assert.deepEqual(await uploads(), [`${DV}: PAUSED`, `${HDR}: QUEUED`]);
      });

      it('holds the pack until the answer', async () => {
        season = SEASON.slice(0, 2);
        const series = await add('upload', 'pack', false);
        hdr[DV] = 'HDR10';
        await arrive(DV2);
        await arrive(DV);
        const [s] = (await service.view(TODAY)).series[0].seasons;
        assert.deepEqual([await uploads(), s.waitsFor, s.episodes.map((e) => e.state)], [[], [2], ['waiting', 'asked']]);
        await service.refresh();
        assert.deepEqual(await uploads(), []);
        await answer(series.id, false);
        assert.deepEqual(await uploads(), ['Il Faro Spento S01: QUEUED']);
      });

      it('asks nothing of another HDR, nor of an episode that already went', async () => {
        await add('upload', undefined, false);
        await arrive(HDR);
        await arrive(DV);
        assert.deepEqual(await uploads(), [`${DV}: PAUSED`, `${HDR}: QUEUED`]);
        hdr[DV2] = 'Dolby Vision P8 + HDR10';
        await arrive(DV2);
        assert.deepEqual((await states()).slice(0, 2), ['working', 'working']);
      });
    });

    it('does not start without Dyadrr', async () => {
      runner.problem = 'Dyadrr is off: turn it on with MERGE_ENABLED';
      await assert.rejects(add(), /Dyadrr is off/);
      runner.problem = '';
      await add();
      runner.problem = 'Dyadrr is off: turn it on with MERGE_ENABLED';
      await arrive(DV);
      await arrive(HDR);
      assert.deepEqual([(await e1()).message, runner.jobs()], [runner.problem, []]);
      runner.problem = '';
      await service.refresh();
      assert.equal(runner.jobs().length, 1);
    });

    it('sends again a file Dyadrr finds still being written, and a join never sent', async (t) => {
      await add();
      await arrive(DV);
      await arrive(HDR);
      await ended({ decision: 'error', reasons: [{ code: 'INPUT_BUSY', message: 'modified 1 s ago' }] }, 30);
      assert.deepEqual([(await e1()).state, runner.jobs()], ['joining', []]);
      await runner.joins.poll();
      assert.deepEqual(runner.jobs(), []);
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31_000 });
      await runner.joins.poll();
      t.mock.timers.reset();
      assert.equal(runner.jobs().length, 1);
      // A stop between the two: it has no job, and is not being sent
      await prisma.publishDoviJoin.updateMany({ data: { jobId: null } });
      const [before] = runner.left();
      fs.rmSync(path.join(runner.dir, before));
      await runner.joins.poll();
      assert.equal(runner.jobs().length, 1);
      await ended({ decision: 'eligible' });
      assert.deepEqual(await uploads(), [`${JOINED}: QUEUED`]);
    });

    it('takes the joined file once, also after a stop in the middle', async () => {
      await add();
      await arrive(DV);
      await arrive(HDR);
      const join = await prisma.publishDoviJoin.findFirstOrThrow();
      fs.writeFileSync(join.outputPath, 'joined');
      await service.take(join);
      await service.take(join);
      await ended({ decision: 'eligible' });
      assert.deepEqual(await uploads(), [`${JOINED}: QUEUED`]);
    });
  });

  it('refuses a series twice, one that is not there and a wrong choice', async () => {
    await service.add(101, null, undefined);
    await assert.rejects(service.add(101, null, undefined), /already in the plan/);
    await assert.rejects(service.add(102, null, 'nessuno'), /no longer among the found ones/);
    await assert.rejects(service.add('102', null, undefined), PlanError);
    await assert.rejects(service.add(102, 'domani', undefined), PlanError);
  });
});

describe('the folder of the series', () => {
  it('is apart from the one of the films', () => {
    assert.equal(folderProblem('/series', '/makemkv-output'), '');
    assert.equal(folderProblem('/makemkv-output-series', '/makemkv-output'), '');
    assert.match(folderProblem('/makemkv-output/series', '/makemkv-output'), /must be apart/);
    assert.match(folderProblem('/data', '/data/films'), /must be apart/);
    assert.match(folderProblem('', '/makemkv-output'), /not set/);
  });
});
