// The Dolby Vision of a WEB-DL into the UHD of a disc (issue #272): chosen by hand, and by the release plan
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { PrismaClient, Upload } from '@prisma/client';
import { analyze, buildReleaseName } from '../../services/release/name.js';
import { MediaInfo } from '../../types/index.js';
import { DiscDvService, WAITS_DISC, WAITS_WEB_DL } from './discDvService.js';
import { FakeRunner } from './doviRunner.fixture.js';
import { PlanStore } from './plan.js';
import { WebFilmService } from './webFilmService.js';

const media = (hdr: string | null, italian = true) =>
  ({
    container: { encoder: 'libebml v1.4.5 + libmatroska v1.7.1', bitrate: 60_000_000 },
    videoTracks: [{ index: 0, codec: 'hevc', width: 3840, height: 2160, hdr, bitrate: 55_000_000 }],
    audioTracks: [{ index: 1, codec: 'truehd', language: italian ? 'ita' : 'eng', channels: 8 }],
    subtitles: [],
    hasItalianAudio: italian,
    hasItalianSubtitles: false,
  }) as unknown as MediaInfo;
const film = { tmdbId: 201, imdbId: 0, title: 'Il Faro Spento', originalTitle: 'The Dark Lighthouse', releaseDate: '2021-03-01', posterPath: '' };
const REFUSED = { decision: 'refused', reasons: [{ code: 'DOVI_FRAMING_DIFFERS', message: 'The black bars differ' }] };

describe('the Dolby Vision of a WEB-DL into a disc', () => {
  let dir: string;
  let prisma: PrismaClient;
  let store: PlanStore;
  let folder: string;
  let runner: FakeRunner;
  let service: DiscDvService;
  let web: WebFilmService;
  let ready: string[];
  let wentOn: string[];
  let deleteInputs: boolean;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-disc-dv-'));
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
    ready = [];
    wentOn = [];
    deleteInputs = false;
    folder = fs.mkdtempSync(path.join(dir, 'data-'));
    for (const sub of ['rip', 'webdl', 'merge']) fs.mkdirSync(path.join(folder, sub));
    runner = new FakeRunner(prisma, dir, folder);
    await prisma.publishDoviJoin.deleteMany();
    await prisma.upload.deleteMany();
    await prisma.publishPlanEntry.deleteMany();
    await prisma.setting.deleteMany();
    service = new DiscDvService(prisma, runner.joins, {
      fileOf: (u) => (fs.existsSync(u.filepath) ? u.filepath : null),
      read: async () => media('Dolby Vision P8 + HDR10'),
      filmOf: async (u) => (u.filename.startsWith('Il Faro Spento') ? 201 : u.filename.startsWith('Altro') ? 202 : null),
      nameOf: async () => 'Il Faro Spento (2021)',
      outputDir: () => path.join(folder, 'merge'),
      needsMerge: (u) => !u.hasItalianAudio,
      inMerge: async () => false,
      cleanUp: async (uploads, files) => {
        if (!deleteInputs) return [];
        files.forEach((f) => fs.rmSync(f));
        return uploads.map((u) => u.id);
      },
      ready: async (id) => {
        ready.push(id);
        await prisma.upload.update({ where: { id }, data: { status: 'HELD', holdKind: 'MANUAL' } });
      },
    });
    service.on('go-on', ({ uploadId }) => wentOn.push(uploadId));
    web = new WebFilmService(
      prisma,
      async () => ({ id: 201, title: 'Il Faro Spento', year: 2021 }),
      { enqueue: async (id) => void (await prisma.upload.update({ where: { id }, data: { status: 'QUEUED' } })), releaseLocally: async () => undefined, read: async () => media('Dolby Vision P8 + HDR10') },
      runner.joins,
      async () => undefined,
      {}
    );
    web.on('for-disc', ({ tmdbId }) => void service.match(tmdbId));
  });

  const upload = async (sub: string, filename: string, hdr: string | null, data: Partial<Upload> = {}) => {
    const filepath = path.join(folder, sub, filename);
    fs.writeFileSync(filepath, filename);
    const { hasItalianAudio = true, ...rest } = data;
    return prisma.upload.create({ data: { filename, filepath, size: 10n, status: 'PENDING', mediaInfo: JSON.stringify(media(hdr, hasItalianAudio)), hasItalianAudio, ...(rest as object) } });
  };
  const disc = (data: Partial<Upload> = {}, hdr: string | null = 'HDR10', name = 'Il Faro Spento (2021).mkv') => upload('rip', name, hdr, data);
  const arrives = async (hdr = 'Dolby Vision P5', name = 'Il Faro Spento (2021) - Amazon.mkv') => {
    const u = await upload('webdl', name, hdr);
    await prisma.publishWebFilm.create({ data: { uploadId: u.id, title: 'Il Faro Spento', year: 2021, tmdbId: 201, service: 'Amazon' } });
    await web.decide(u.id);
    // What it set off ends
    await service.match(201);
    return u;
  };
  const planned = async (discDv = true) => {
    const e = await store.add(film);
    return (await store.update(e.id, { discDv })).entry;
  };
  const get = (id: string) => prisma.upload.findUniqueOrThrow({ where: { id } });

  it('joins two files chosen by hand, and the joined one goes on as a merged one', async () => {
    const base = await disc({ status: 'HELD', holdKind: 'MANUAL', holdMessage: 'Held by hand' });
    const dv = await upload('webdl', 'faro.dv.mkv', 'Dolby Vision P8 + HDR10', { status: 'PAUSED', holdMessage: 'ready' });
    const choice = await service.candidates();
    assert.deepEqual([choice.video, choice.dv].map((l) => l.map((u) => (u as Upload).id)), [[base.id], [dv.id]]);

    const pair = await service.create(base.id, dv.id);
    assert.equal(pair.join.status, 'JOINING');
    const [job] = runner.jobs();
    assert.ok(job.includes('command=dovi'));
    // The disc's file first: its video and its tracks are kept
    assert.ok(job.findIndex((l) => l.endsWith('rip/Il Faro Spento (2021).mkv')) < job.findIndex((l) => l.endsWith('webdl/faro.dv.mkv')));
    assert.ok(job.includes('output=series/merge/Il Faro Spento (2021) - DV 8.1.mkv'));
    // As they were, and not to be touched
    assert.deepEqual([(await get(base.id)).holdMessage, (await get(dv.id)).holdMessage], ['Held by hand', 'ready']);
    assert.deepEqual([await service.holds(base.id), await service.holds(dv.id)], [true, true]);
    assert.deepEqual((await service.candidates()).video, []);
    await assert.rejects(service.create(base.id, dv.id), /already being joined/);
    await assert.rejects(service.remove(pair.id), /stop it first/);

    await runner.end({ decision: 'eligible' });
    const [{ output, join }] = await service.list();
    assert.equal(join.status, 'JOINED');
    assert.deepEqual(ready, [output!.id]);
    assert.equal((await get(output!.id)).filepath, path.join(folder, 'merge', 'Il Faro Spento (2021) - DV 8.1.mkv'));
    for (const u of [base, dv]) {
      assert.equal((await get(u.id)).status, 'MERGED');
      assert.ok(fs.existsSync(u.filepath));
    }
    assert.equal(await service.holds(base.id), false);
    // A second look does nothing more
    assert.equal(await service.goOn(output!.id), true);
    assert.equal(ready.length, 1);
  });

  it('leaves two refused files as they were, says why, and tries again', async () => {
    const base = await disc({ status: 'HELD', holdKind: 'TWIN', holdMessage: 'Twin' });
    const dv = await upload('webdl', 'faro.dv.mkv', 'Dolby Vision P5', { status: 'PAUSED', holdMessage: 'ready' });
    const { id } = await service.create(base.id, dv.id);
    await runner.end(REFUSED);
    const [pair] = await service.list();
    assert.deepEqual([pair.join.status, pair.join.code, pair.join.message], ['REFUSED', 'DOVI_FRAMING_DIFFERS', 'The black bars differ']);
    assert.deepEqual([(await get(base.id)).status, (await get(base.id)).holdMessage, (await get(dv.id)).status, (await get(dv.id)).holdMessage], ['HELD', 'Twin', 'PAUSED', 'ready']);
    assert.ok(fs.existsSync(base.filepath) && fs.existsSync(dv.filepath));

    const again = await service.retry(id);
    assert.deepEqual([again.id, again.join.status], [id, 'JOINING']);
    await service.stop(id);
    assert.equal((await service.list())[0].join.status, 'STOPPED');
    await service.remove(id);
    assert.deepEqual(await service.list(), []);
  });

  it('refuses what cannot be joined before Dyadrr', async () => {
    const base = await disc({ status: 'HELD' });
    const sdr = await upload('rip', 'sdr.mkv', null, { status: 'HELD' });
    const p7 = await upload('rip', 'p7.mkv', 'Dolby Vision P7 + HDR10', { status: 'HELD' });
    const dv = await upload('webdl', 'dv.mkv', 'Dolby Vision P5', { status: 'QUEUED' });
    await assert.rejects(service.create(base.id, base.id), /two different files/);
    await assert.rejects(service.create(base.id, p7.id), /no Dolby Vision in profile 5 or 8/);
    await assert.rejects(service.create(base.id, dv.id), /is QUEUED/);
    await prisma.upload.update({ where: { id: dv.id }, data: { status: 'PAUSED' } });
    await assert.rejects(service.create(sdr.id, dv.id), /not in HDR10/);
    runner.problem = 'Dyadrr is off';
    await assert.rejects(service.create(base.id, dv.id), /Dyadrr is off/);
    runner.problem = '';
    fs.rmSync(dv.filepath);
    await assert.rejects(service.create(base.id, dv.id), /no longer on the disk/);
    assert.deepEqual(await service.list(), []);
    assert.equal(await prisma.publishDoviJoin.count(), 0);
  });

  it('a file already published only gives its Dolby Vision', async () => {
    const base = await disc({ status: 'HELD' });
    const dv = await upload('webdl', 'dv.mkv', 'Dolby Vision P5', { status: 'COMPLETED' });
    await service.create(base.id, dv.id);
    assert.equal(await service.holds(dv.id), false);
    await runner.end({ decision: 'eligible' });
    assert.deepEqual([(await get(base.id)).status, (await get(dv.id)).status], ['MERGED', 'COMPLETED']);
  });

  it('a film of the plan holds its disc until the WEB-DL is here, whichever comes first', async () => {
    for (const first of ['disc', 'web']) {
      await prisma.publishDoviJoin.deleteMany();
      await prisma.upload.deleteMany();
      await prisma.publishPlanEntry.deleteMany();
      await planned();
      let base: Upload;
      if (first === 'disc') {
        base = await disc();
        assert.equal(await service.arrived(base.id), true);
        const held = await get(base.id);
        assert.deepEqual([held.status, held.holdKind, held.holdMessage], ['HELD', 'DV', WAITS_WEB_DL]);
        // An HDR10 version has nothing to give, and goes where the WEB-DL go
        const hdr = await arrives('HDR10', 'Il Faro Spento (2021) - Netflix.mkv');
        assert.notEqual((await get(hdr.id)).holdMessage, WAITS_DISC);
        assert.equal(runner.jobs().length, 0);
        await prisma.upload.delete({ where: { id: hdr.id } });
      }
      const dv = await arrives();
      if (first === 'web') {
        assert.deepEqual([(await get(dv.id)).status, (await get(dv.id)).holdMessage], ['PAUSED', WAITS_DISC]);
        base = await disc();
        assert.equal(await service.arrived(base.id), true);
      }
      assert.equal(runner.jobs().length, 1, first);
      assert.equal((await get(base!.id)).holdMessage, `Being joined for Dolby Vision 8.1 with ${dv.filename}`);
      assert.equal((await service.viewsOf([201])).get(201)?.join?.status, 'JOINING');
      await runner.end({ decision: 'eligible' });
      const view = (await service.viewsOf([201])).get(201)!;
      assert.deepEqual([view.join?.status, view.output?.filename, view.base, view.dv], ['JOINED', 'Il Faro Spento (2021) - DV 8.1.mkv', null, null]);
      fs.rmSync(path.join(folder, 'merge', 'Il Faro Spento (2021) - DV 8.1.mkv'));
      // Done: another file of the film is not held any more
      assert.equal(await service.arrived((await disc({}, 'HDR10', 'Il Faro Spento (2021) (2).mkv')).id), false);
    }
  });

  it('a film of the plan refused waits for another WEB-DL, and the same two are not tried again', async () => {
    await planned();
    const base = await disc();
    await service.arrived(base.id);
    const dv = await arrives();
    await runner.end(REFUSED);
    const why = 'Not joined for Dolby Vision 8.1: The black bars differ';
    assert.deepEqual([(await get(base.id)).holdMessage, (await get(dv.id)).holdMessage], [why, why]);
    assert.deepEqual([(await get(base.id)).status, (await get(dv.id)).status], ['HELD', 'PAUSED']);
    await service.match(201);
    assert.equal(runner.jobs().length, 0);
    await arrives('Dolby Vision P8 + HDR10', 'Il Faro Spento (2021) - Disney+.mkv');
    assert.equal(runner.jobs().length, 1);
  });

  it('only the right file waits: of that film, in HDR10 and with its Italian audio', async () => {
    await planned();
    assert.equal(await service.arrived((await disc({}, 'HDR10', 'Altro Film (2020).mkv')).id), false);
    assert.equal(await service.arrived((await disc({}, null)).id), false);
    assert.equal(await service.arrived((await disc({}, 'Dolby Vision P7 + HDR10')).id), false);
    assert.equal(await service.arrived((await disc({ hasItalianAudio: false })).id), false);
    await prisma.publishPlanEntry.updateMany({ data: { status: 'dropped' } });
    assert.equal(await service.arrived((await disc()).id), false);
  });

  it('turned on and off for a film whose file is here', async () => {
    const entry = await planned(false);
    const base = await disc({ status: 'PAUSED', releaseStatus: 'CONFIRM' });
    const other = await disc({ status: 'HELD', holdKind: 'MANUAL' }, 'HDR10', 'Altro Film (2020).mkv');
    await store.update(entry.id, { discDv: true });
    await service.planChanged(201);
    assert.deepEqual([(await get(base.id)).status, (await get(base.id)).holdKind, (await get(base.id)).releaseStatus], ['HELD', 'DV', null]);
    assert.equal((await get(other.id)).holdKind, 'MANUAL');
    await store.update(entry.id, { discDv: false });
    await service.planChanged(201);
    assert.deepEqual(wentOn, [base.id]);
    assert.deepEqual([(await get(base.id)).status, (await get(base.id)).holdKind], ['PENDING', null]);
  });

  it('a film is made from two WEB-DL, or from a disc and a WEB-DL', async () => {
    const { id } = await planned();
    const two = (await store.update(id, { dv: true })).entry;
    assert.deepEqual([two.discDv, two.dv, two.webDl], [false, true, true]);
    const one = await store.update(id, { discDv: true });
    assert.deepEqual([one.entry.discDv, one.entry.dv, one.entry.webDl, one.discDvChanged, one.dvChanged], [true, false, false, true, true]);
  });

  it('deletes the two files when the merge settings say so', async () => {
    deleteInputs = true;
    const base = await disc({ status: 'HELD' });
    const dv = await upload('webdl', 'dv.mkv', 'Dolby Vision P5', { status: 'PAUSED' });
    await service.create(base.id, dv.id);
    await runner.end({ decision: 'eligible' });
    assert.ok(!fs.existsSync(base.filepath) && !fs.existsSync(dv.filepath));
    assert.match((await get(base.id)).holdMessage ?? '', /\(file deleted\)$/);
  });

  it('a disc ripped again is tried again with the same WEB-DL', async () => {
    await planned();
    const base = await disc();
    await service.arrived(base.id);
    await arrives();
    await runner.end(REFUSED);
    await service.forgetUpload(base.id);
    await service.backAgain(base.id);
    assert.equal(runner.jobs().length, 1);
  });

  it('the release name says it is a hybrid, with or without REMUX', () => {
    const flags = { title: 'Il Faro Spento', year: '2021', version: '', remux: true };
    const analysis = analyze(media('Dolby Vision P8 + HDR10'));
    assert.equal(buildReleaseName(flags, analysis, 'mkv', 'TAG', true), 'Il.Faro.Spento.2021.HYBRID.REMUX.2160P.DV.P8.HDR10.TRUEHD.ITA-TAG.mkv');
    assert.match(buildReleaseName({ ...flags, remux: false }, analysis, 'mkv', 'TAG', true), /2021\.HYBRID\.2160P\.DV/);
    assert.doesNotMatch(buildReleaseName({ ...flags, remux: false }, analysis, 'mkv', 'TAG'), /HYBRID/);
  });
});
