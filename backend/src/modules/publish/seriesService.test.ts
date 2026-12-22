// The series of the plan (issue #236): from the file in the folder to its upload
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { MediaInfo } from '../../types/index.js';
import { analyze } from '../../services/release/name.js';
import { PlanError } from './plan.js';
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
          return SEASON;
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
      },
      env
    );

  beforeEach(async () => {
    folder = fs.mkdtempSync(path.join(dir, 'series-'));
    calls = [];
    env = {};
    tmdbDown = false;
    localError = '';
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
