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
import { FakeRunner } from './doviRunner.fixture.js';
import { DV5_MESSAGE } from './doviJoins.js';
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
const hevc = (hdr: string | null) => media({ videoTracks: [{ index: 0, codec: 'hevc', width: 3840, height: 2160, hdr, bitrate: 15_000_000 }] });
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
  let folder: string;
  let runner: FakeRunner;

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
    folder = fs.mkdtempSync(path.join(dir, 'films-'));
    runner = new FakeRunner(prisma, dir, folder);
    await prisma.publishDoviJoin.deleteMany();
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
        async read() {
          return hevc('Dolby Vision P8 + HDR10+');
        },
      },
      runner.joins,
      async (tmdbId) => {
        calls.push(`plan ${tmdbId}`);
        const entry = (await store.byTmdb(tmdbId)) ?? (await store.add({ ...movie, tmdbId }));
        await store.update(entry.id, { dv: true });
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

  it('are told from the episodes by their name, in the folder they share', async () => {
    for (const name of ['Il Faro Spento_2021.Netflix.mkv', 'Il Faro Spento_2021.Amazon_1.mkv', 'Il Faro Spento_2021.Gruppo.mkv']) assert.equal(await service.namesFilm(name), true, name);
    for (const name of ['Il Faro Spento_S01E01_Nebbia.Netflix.mkv', 'Il Faro Spento (2021).mkv', 'Il Faro Spento_2021.1080p.mkv']) assert.equal(await service.namesFilm(name), false, name);
    // A template without the year would read an episode written badly too
    env.FILM_WEB_FILE_NAME = '{titolo}.{servizio}';
    assert.equal(await service.namesFilm('Il Faro Spento.Netflix.mkv'), true);
    assert.equal(await service.namesFilm('Il Faro Spento - S01E01.Netflix.mkv'), false);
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

  describe('joined for Dolby Vision 8.1 (issue #238)', () => {
    const DV = 'Il Faro Spento_2021.Netflix_1.mkv';
    const HDR = 'Il Faro Spento_2021.Netflix_2.mkv';
    const JOINED = 'Il Faro Spento (2021) - DV 8.1.mkv';
    const lands = async (filename: string, hdr: string) => {
      const filepath = path.join(folder, filename);
      fs.writeFileSync(filepath, 'x');
      const { id } = await prisma.upload.create({ data: { filename, filepath, size: 1n, mediaInfo: JSON.stringify(hevc(hdr)) } });
      assert.equal(await service.recognize(id, filename, hevc(hdr)), true);
      await service.decide(id);
      return id;
    };
    const all = async () => (await prisma.upload.findMany({ orderBy: { filename: 'asc' } })).map((u) => [u.filename, u.status, u.holdMessage]);
    const planned = async () => store.update((await store.add(movie)).id, { dv: true });

    it('waits for the two versions, and the joined one goes on', async () => {
      const { entry } = await planned();
      assert.deepEqual([entry.webDl, entry.dv], [true, true]);
      const dv = await lands(DV, 'Dolby Vision P5');
      assert.deepEqual(await all(), [[DV, 'PAUSED', 'Only its Dolby Vision version is here: it waits for the HDR10 one']]);
      assert.equal((await service.viewsOf([dv])).get(dv)!.toJoin, true);
      await lands(HDR, 'HDR10+');
      assert.deepEqual(runner.jobs()[0].slice(1), [`input=series/${HDR}`, `input=series/${DV}`, `output=series/${JOINED}`]);
      assert.deepEqual((await all()).map((u) => u[2]), [`Being joined for Dolby Vision 8.1 with ${HDR}`, `Being joined for Dolby Vision 8.1 with ${DV}`]);
      await runner.end({ decision: 'eligible', warnings: [{ code: 'DOVI_POOR_RPU', message: 'only L1' }] });
      assert.deepEqual(await all(), [[JOINED, 'QUEUED', null], [DV, 'MERGED', null], [HDR, 'MERGED', null]]);
      const joined = await prisma.upload.findFirstOrThrow({ where: { filename: JOINED } });
      assert.equal((await service.viewsOf([joined.id])).get(joined.id)!.join!.warnings[0].code, 'DOVI_POOR_RPU');
      assert.equal(await service.recognize(joined.id, JOINED, hevc(null)), true);
      const media = { ...hevc('Dolby Vision P8 + HDR10'), subtitles: [] };
      assert.equal((await service.releaseName(joined.id, analyze(media), 'TAG', ''))!.name, 'Il.Faro.Spento.2021.2160p.NF.WEB-DL.DV.HDR10.DDP5.1.ITA.ENG.H.265-TAG');
      const [join] = await service.joinsOf(joined.id);
      await runner.joins.deleteSources(join);
      assert.deepEqual(fs.readdirSync(folder), [JOINED]);
    });

    it('waits with the reason when they cannot be joined; tried again, or sent on without', async () => {
      await planned();
      const dv = await lands(DV, 'Dolby Vision P5');
      const hdr = await lands(HDR, 'HDR10');
      const refused = { decision: 'refused', reasons: [{ code: 'DOVI_FRAMING_DIFFERS', message: 'other bars' }] };
      await runner.end(refused);
      assert.deepEqual((await all()).map((u) => [u[1], u[2]]), Array(2).fill(['PAUSED', 'Not joined for Dolby Vision 8.1: other bars']));
      await service.retryJoin(dv);
      assert.equal(runner.jobs().length, 1);
      await runner.end(refused);
      await service.upload(hdr);
      assert.deepEqual((await all()).map((u) => u[1]), ['SKIPPED', 'QUEUED']);
      assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: dv } })).error, `Left out: the film goes on with ${HDR}`);
    });

    it('sends on as it is a film that is 8.1 already, without waiting', async () => {
      env.FILM_WEB_AFTER = 'pause';
      await planned();
      const id = await lands(DV, 'Dolby Vision P8 + HDR10');
      assert.deepEqual((await all())[0].slice(1), ['PAUSED', WEB_PAUSED_MESSAGE]);
      assert.equal((await service.viewsOf([id])).get(id)!.toJoin, false);
    });

    it('takes its job back when a version is sent on by hand meanwhile', async () => {
      await planned();
      await lands(DV, 'Dolby Vision P5');
      const hdr = await lands(HDR, 'HDR10');
      await service.upload(hdr);
      assert.deepEqual([runner.jobs(), (await all()).map((u) => u[1])], [[], ['SKIPPED', 'QUEUED']]);
    });

    it('follows a change of the plan: on it looks for the other version, off it goes on', async () => {
      env.FILM_WEB_AFTER = 'pause';
      const entry = await store.add(movie);
      await lands(DV, 'Dolby Vision P5');
      await lands(HDR, 'HDR10');
      assert.equal(runner.jobs().length, 0);
      assert.equal((await store.update(entry.id, { dv: true })).dvChanged, true);
      await service.dvChanged(201);
      assert.equal(runner.jobs().length, 1);
      await runner.end({ decision: 'refused', reasons: [{ code: 'DOVI_NOT_ALIGNED', message: 'another edit' }] });
      const { entry: after } = await store.update(entry.id, { webDl: false });
      assert.deepEqual([after.webDl, after.dv], [false, false]);
      await service.dvChanged(201);
      assert.deepEqual((await all()).map((u) => u[2]), [DV5_MESSAGE, WEB_PAUSED_MESSAGE]);
    });

    describe('in Dolby Vision profile 5, without the join (issue #286)', () => {
      const dv5 = async (id: string) => (await service.viewsOf([id])).get(id)!.dv5;
      const plan = async () => (await store.list()).map((e) => [e.tmdbId, e.status, e.webDl, e.dv]);

      it('waits and is asked about; told to wait, it goes in the plan and is joined once its HDR10 version arrives', async () => {
        const id = await lands(DV, 'Dolby Vision P5');
        assert.deepEqual(await all(), [[DV, 'PAUSED', DV5_MESSAGE]]);
        assert.deepEqual([await dv5(id), await plan()], [{ problem: '' }, []]);
        await service.answerDv5(id, true);
        assert.deepEqual(await plan(), [[201, 'doing', true, true]]);
        assert.deepEqual(await all(), [[DV, 'PAUSED', 'Only its Dolby Vision version is here: it waits for the HDR10 one']]);
        assert.equal(await dv5(id), null);
        await lands(HDR, 'HDR10');
        assert.equal(runner.jobs().length, 1);
        await assert.rejects(service.answerDv5(id, false), /does not wait for this answer any more/);
      });

      it('is joined at once when its HDR10 version is here already', async () => {
        await store.add(movie);
        const id = await lands(DV, 'Dolby Vision P5');
        await lands(HDR, 'HDR10+');
        assert.deepEqual([(await all()).map((u) => u[1]), runner.jobs()], [['PAUSED', 'PAUSED'], []]);
        await service.answerDv5(id, true);
        assert.deepEqual(runner.jobs()[0].slice(1, 3), [`input=series/${HDR}`, `input=series/${DV}`]);
      });

      it('goes on as it is where the setting says, and leaves alone an HDR10 version that waits', async () => {
        const id = await lands(DV, 'Dolby Vision P5');
        await lands(HDR, 'HDR10');
        env.FILM_WEB_AFTER = 'local';
        await service.answerDv5(id, false);
        assert.deepEqual([calls.filter((c) => c !== 'tmdb'), (await all()).map((u) => u[1])], [['local'], ['COMPLETED', 'PAUSED']]);
        assert.deepEqual(await plan(), []);
      });

      it('can only go on as it is without Dyadrr, or not found on TMDB', async () => {
        runner.problem = 'Dyadrr is off: turn it on with MERGE_ENABLED';
        const id = await lands(DV, 'Dolby Vision P5');
        assert.deepEqual(await dv5(id), { problem: runner.problem });
        await assert.rejects(service.answerDv5(id, true), /Dyadrr is off/);
        await assert.rejects(service.answerDv5(id, 'yes'), /wait must be true or false/);
        await service.answerDv5(id, false);
        assert.deepEqual((await all())[0].slice(1), ['QUEUED', null]);
        runner.problem = '';
        found = null;
        const other = await lands('La Costa Lunga_1998.Netflix.mkv', 'Dolby Vision P5');
        assert.match((await dv5(other))!.problem, /not found on TMDB/);
        await assert.rejects(service.answerDv5(other, true), /not found on TMDB/);
      });

      it('is asked about nothing in another HDR, nor when another file of the film went already', async () => {
        for (const [n, hdr] of ['Dolby Vision P8 + HDR10', 'Dolby Vision P7 + HDR10', 'HDR10', 'HDR10+', ''].entries()) {
          found = { id: 300 + n, title: `Prova ${n}`, year: 2021 };
          assert.equal((await prisma.upload.findUniqueOrThrow({ where: { id: await lands(`Prova ${n}_2021.Netflix.mkv`, hdr) } })).status, 'QUEUED', hdr);
        }
        found = { id: 302, title: 'Prova 2', year: 2021 };
        const late = await lands('Prova 2_2021.Netflix_2.mkv', 'Dolby Vision P5');
        assert.equal(await dv5(late), null);
        assert.match((await prisma.upload.findUniqueOrThrow({ where: { id: late } })).holdMessage!, /Another WEB-DL of this film/);
      });
    });
  });

  it('go with their upload', async () => {
    const film = await arrive('Il Faro Spento_2021.Amazon.mkv');
    await prisma.upload.delete({ where: { id: film.id } });
    assert.equal(await prisma.publishWebFilm.count(), 0);
  });
});
