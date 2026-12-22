// The WEB-DL films (issue #237): from the file in the watch folder to its upload and its film of the plan
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { analyze } from '../../services/release/name.js';
import { MediaInfo } from '../../types/index.js';
import { PlanStore } from './plan.js';
import { KnownFilm, WEB_PAUSED_MESSAGE, WebFilmService } from './webFilmService.js';

const media = (over: object = {}) =>
  ({
    container: { encoder: 'libebml v1.4.5 + libmatroska v1.7.1', bitrate: 6_500_000 },
    videoTracks: [{ index: 0, codec: 'h264', width: 1920, height: 1080, hdr: null, bitrate: 6_000_000 }],
    audioTracks: [
      { index: 1, codec: 'eac3', language: 'ita', channels: 6 },
      { index: 2, codec: 'eac3', language: 'eng', channels: 6 },
    ],
    subtitles: [{ index: 3, codec: 'subrip', language: 'ita' }],
    ...over,
  }) as unknown as MediaInfo;
const DISC = media({ container: { encoder: 'libmakemkv v1.17.8' } });

const FARO: KnownFilm = { id: 201, title: 'Il Faro Spento', year: 2021 };
const movie = { tmdbId: 201, imdbId: 0, title: 'Il Faro Spento', originalTitle: 'The Dark Lighthouse', releaseDate: '2021-03-01', posterPath: '' };

describe('the WEB-DL films', () => {
  let dir: string;
  let prisma: PrismaClient;
  let service: WebFilmService;
  let store: PlanStore;
  let calls: string[];
  let env: NodeJS.ProcessEnv;
  let found: KnownFilm | null;
  let localError: string;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-web-'));
    const url = `file:${path.join(dir, 'test.db')}`;
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '../../..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url } } });
    store = new PlanStore(prisma);
  });
  after(async () => {
    await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    calls = [];
    env = {};
    found = FARO;
    localError = '';
    await prisma.upload.deleteMany();
    await prisma.publishPlanEntry.deleteMany();
    await prisma.setting.deleteMany();
    service = new WebFilmService(
      prisma,
      async () => {
        calls.push('tmdb');
        return found;
      },
      {
        async enqueue(uploadId) {
          calls.push('upload');
          await prisma.upload.update({ where: { id: uploadId }, data: { status: 'QUEUED' } });
        },
        async releaseLocally(uploadId) {
          calls.push('local');
          if (localError) throw new Error(localError);
          await prisma.upload.update({ where: { id: uploadId }, data: { status: 'COMPLETED' } });
        },
      },
      env
    );
  });

  const arrive = async (filename: string, m = media()) => {
    const { id } = await prisma.upload.create({ data: { filename, filepath: `/films/${filename}`, size: 1n } });
    const web = await service.recognize(id, filename, m);
    if (web) await service.decide(id);
    const { status, holdMessage } = await prisma.upload.findUniqueOrThrow({ where: { id } });
    return { id, web, status, holdMessage };
  };

  it('are uploaded, with the release name of a WEB-DL', async () => {
    const film = await arrive('Il Faro Spento_2021.Netflix.mkv');
    assert.equal(film.status, 'QUEUED');
    const name = await service.releaseName(film.id, analyze(media()), 'TAG', '');
    assert.equal(name?.name, 'Il.Faro.Spento.2021.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG');
    assert.equal(name?.film?.service, 'NF');
    assert.equal(await service.tmdbIdOf(film.id), 201);
  });

  it('leave the rips alone', async () => {
    for (const [name, m] of [['Il Faro Spento (2021).mkv', media()], ['Il Faro Spento.Amazon.mkv', media()], ['Il Faro Spento_2021.Gruppo.mkv', DISC]] as const) {
      const file = await arrive(name, m);
      assert.deepEqual([file.web, file.status], [false, 'PENDING'], name);
      assert.equal(await service.releaseName(file.id, analyze(media()), 'TAG', ''), null);
    }
    assert.deepEqual(calls, []);
  });

  it('wait for the user when the file looks like a disc', async () => {
    const film = await arrive('Il Faro Spento_2021.Amazon.mkv', DISC);
    assert.equal(film.status, 'PAUSED');
    assert.equal(film.holdMessage, 'The name says WEB-DL, but the file has the signs of a disc: MakeMKV');
    await service.upload(film.id);
    assert.deepEqual(calls, ['tmdb', 'upload']);
    assert.equal((await service.viewsOf([film.id])).get(film.id)?.signs, '');
    await assert.rejects(service.upload(film.id), /QUEUED, not paused/);
  });

  it('go on as a rip when the user says so', async () => {
    const film = await arrive('Il Faro Spento_2021.Amazon.mkv', DISC);
    const sent: unknown[] = [];
    service.on('rip', (e) => sent.push(e));
    await service.notWebDl(film.id);
    assert.deepEqual(sent, [{ uploadId: film.id, filepath: '/films/Il Faro Spento_2021.Amazon.mkv' }]);
    assert.equal(await service.isWebFilm(film.id), false);
    assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: film.id } })).status, 'PENDING');
  });

  it('are paused or released on this machine as the setting says', async () => {
    env.FILM_WEB_AFTER = 'pause';
    assert.deepEqual([(await arrive('Il Faro Spento_2021.Amazon.mkv')).holdMessage], [WEB_PAUSED_MESSAGE]);
    await prisma.upload.deleteMany();
    env.FILM_WEB_AFTER = 'local';
    assert.equal((await arrive('Il Faro Spento_2021.Amazon.mkv')).status, 'COMPLETED');
    await prisma.upload.deleteMany();
    localError = 'no client';
    const film = await arrive('Il Faro Spento_2021.Amazon.mkv');
    assert.deepEqual([film.status, film.holdMessage], ['PAUSED', 'Not released locally: no client']);
  });

  it('go once: a second file of the same film waits', async () => {
    const first = await arrive('Il Faro Spento_2021.Amazon.mkv');
    const second = await arrive('Il Faro Spento_2021.Netflix.mkv');
    assert.equal(second.holdMessage, 'Another WEB-DL of this film is already here: Il Faro Spento_2021.Amazon.mkv');
    await prisma.upload.update({ where: { id: first.id }, data: { status: 'FAILED' } });
    await prisma.upload.delete({ where: { id: second.id } });
    assert.equal((await arrive('Il Faro Spento_2021.Netflix.mkv')).status, 'QUEUED');
  });

  it('ask for a service that is not in the table', async () => {
    const film = await arrive('Il Faro Spento_2021.Faro Play.mkv');
    assert.equal(film.status, 'QUEUED');
    assert.deepEqual((await service.releaseName(film.id, analyze(media()), 'TAG', ''))?.missing, ['{servizio}']);
    await assert.rejects(service.setService(film.id, 'Faro Play'), /not in the table/);
    await service.setService(film.id, 'Netflix');
    assert.deepEqual((await service.releaseName(film.id, analyze(media()), 'TAG', ''))?.missing, []);
  });

  it('keep the title of the file when TMDB does not know them', async () => {
    found = null;
    const film = await arrive('Faro_ La marea_2022.Netflix.mkv');
    const { title, year, tmdbId } = (await service.viewsOf([film.id])).get(film.id)!;
    assert.deepEqual([title, year, tmdbId], ['Faro La marea', 2022, null]);
  });

  it('put their film of the plan in progress, made from a WEB-DL', async () => {
    const entry = await store.add(movie);
    await arrive('The Dark Lighthouse_2021.Amazon.mkv');
    const { status, webDl } = await store.find(entry.id);
    assert.deepEqual([status, webDl], ['doing', true]);
    // Found in the plan: TMDB is not asked
    assert.deepEqual(calls, ['upload']);
    await assert.rejects(store.setTorrent(entry.id, 0, 'a'.repeat(40)), /WEB-DL/);
  });

  it('leave a film of the plan with its .torrent as it is', async () => {
    const entry = await store.add(movie);
    await store.setTorrent(entry.id, 0, 'a'.repeat(40));
    await assert.rejects(store.update(entry.id, { webDl: true }), /Remove its .torrent files/);
    await arrive('Il Faro Spento_2021.Amazon.mkv');
    const { status, webDl } = await store.find(entry.id);
    assert.deepEqual([status, webDl], ['todo', false]);
  });

  it('go with their upload', async () => {
    const film = await arrive('Il Faro Spento_2021.Amazon.mkv');
    await prisma.upload.delete({ where: { id: film.id } });
    assert.equal(await prisma.publishWebFilm.count(), 0);
  });
});
