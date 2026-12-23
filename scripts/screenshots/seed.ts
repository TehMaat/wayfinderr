/**
 * Demo data for the documentation screenshots (scripts/screenshots/run.mjs).
 *
 * Every name here is made up: films, torrents, release groups, servers, trackers.
 * Never put real titles, torrent or tracker names in it (issue #41).
 *
 * Run by run.mjs from backend/ (npx tsx ../scripts/screenshots/seed.ts), with
 * DATABASE_URL pointing at a throwaway database.
 */
import { createHash } from 'crypto';
import { writeFileSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fromProbe, type ProbeData } from '../../backend/src/services/mediaInfo';
import { stored } from '../../backend/src/modules/publish/checker';
import { KIND_LIST, KIND_SAGA, KIND_SERIES, KIND_SERIES_LIST, STATUS_UNVERIFIABLE, buildRows, newGroup, type Group, type Item } from '../../backend/src/modules/publish/gaps';
import { parseEpisodes, qualityOf } from '../../backend/src/modules/publish/release';
import { PrismaGapStore, type StoredGroup } from '../../backend/src/modules/publish/store';

// @prisma/client lives in backend/node_modules
const backendRequire = createRequire(path.resolve(__dirname, '../../backend/package.json'));
const { PrismaClient } = backendRequire('@prisma/client') as typeof import('@prisma/client');
const prisma = new PrismaClient();

const GB = 1024 ** 3;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const watch = (name: string) => path.join(process.env.WATCH_DIR ?? '/makemkv-output', name);

/** A plausible ffprobe result: HEVC or AVC video, Italian first, the original language, subtitles */
const media = (opts: {
  uhd?: boolean;
  hdr?: boolean;
  minutes: number;
  original?: string;
  italian?: boolean;
  title: string;
}): string => {
  const audio = [
    ...(opts.italian === false ? [] : [{ lang: 'ita', codec: 'eac3', channels: 6, layout: '5.1(side)', title: 'Italiano' }]),
    ...(opts.original && opts.original !== 'ita'
      ? [{ lang: opts.original, codec: opts.uhd ? 'truehd' : 'dts', channels: 8, layout: '7.1', title: 'Original', profile: opts.uhd ? undefined : 'DTS-HD MA' }]
      : []),
  ];
  const subs = [
    ...(opts.italian === false ? [] : [{ lang: 'ita', forced: true, title: 'Forced' }, { lang: 'ita', forced: false, title: 'Italiano' }]),
    { lang: 'eng', forced: false, title: 'English SDH' },
  ];
  let index = 0;
  const probe: ProbeData = {
    streams: [
      {
        index: index++,
        codec_type: 'video',
        codec_name: opts.uhd ? 'hevc' : 'h264',
        profile: opts.uhd ? 'Main 10' : 'High',
        width: opts.uhd ? 3840 : 1920,
        height: opts.uhd ? 2160 : 1080,
        display_aspect_ratio: '16:9',
        avg_frame_rate: '24000/1001',
        pix_fmt: opts.uhd ? 'yuv420p10le' : 'yuv420p',
        color_space: opts.uhd ? 'bt2020nc' : 'bt709',
        color_transfer: opts.hdr ? 'smpte2084' : 'bt709',
        disposition: { default: 1 },
        tags: { language: 'und', BPS: String(opts.uhd ? 58_000_000 : 28_000_000) },
      },
      ...audio.map((a, i) => ({
        index: index++,
        codec_type: 'audio',
        codec_name: a.codec,
        profile: a.profile,
        channels: a.channels,
        channel_layout: a.layout,
        sample_rate: '48000',
        disposition: { default: i === 0 ? 1 : 0 },
        tags: { language: a.lang, title: a.title, BPS: '1536000' },
      })),
      ...subs.map((s) => ({
        index: index++,
        codec_type: 'subtitle',
        codec_name: 'hdmv_pgs_subtitle',
        disposition: { default: 0, forced: s.forced ? 1 : 0 },
        tags: { language: s.lang, title: s.title, NUMBER_OF_FRAMES: s.forced ? '42' : '1480' },
      })),
    ],
    chapters: new Array(24).fill({}),
    format: {
      format_name: 'matroska,webm',
      format_long_name: 'Matroska / WebM',
      duration: String(opts.minutes * 60),
      bit_rate: String(opts.uhd ? 62_000_000 : 32_000_000),
      tags: { title: opts.title },
    },
  };
  return JSON.stringify(fromProbe(probe));
};

/** The files of the demo: title, year, original language, size in GB, quality */
const films = [
  { title: 'Orbita Silenziosa', year: 2023, lang: 'eng', gb: 61.4, uhd: true, hdr: true, minutes: 128 },
  { title: 'Le Lanterne di Brenna', year: 2018, lang: 'fra', gb: 28.7, minutes: 112 },
  { title: 'Codice Aurora', year: 2016, lang: 'eng', gb: 33.9, minutes: 121 },
  { title: 'Il Guardiano del Faro Spento', year: 2021, lang: 'ita', gb: 24.2, minutes: 104 },
  { title: 'Notte sul Lago Ferro', year: 1998, lang: 'deu', gb: 19.6, minutes: 97 },
  { title: 'La Casa dei Gelsi', year: 2004, lang: 'ita', gb: 22.1, minutes: 109 },
  { title: 'Sabbia e Rame', year: 2012, lang: 'spa', gb: 27.3, minutes: 118 },
  { title: 'Il Mercante di Nuvole', year: 2010, lang: 'jpn', gb: 31.8, minutes: 126 },
  { title: 'Il Treno delle Sei', year: 1987, lang: 'ita', gb: 21.5, minutes: 101 },
  { title: 'Le Vele di Corallo', year: 1994, lang: 'eng', gb: 23.4, uhd: true, hdr: true, minutes: 115 },
];
const fileOf = (f: (typeof films)[number]) => `${f.title} (${f.year}).mkv`;
const torrentOf = (f: (typeof films)[number], tag = 'DEMO') =>
  `${f.title.replace(/ /g, '.')}.${f.year}.${f.uhd ? '2160p.UHD' : '1080p'}.BluRay.${f.uhd ? 'HEVC' : 'AVC'}-${tag}`;

/**
 * Dyadrr's report (format 1, 0.28.0) of a pair whose offset comes from the video (issue #138):
 * the checkpoints of the two English tracks are 0 to 117 ms from the video's offset, 3253 ms.
 */
const videoOffsetReport = (fileA: string, fileB: string) => {
  const S = 3253;
  const endMs = 6_700_000;
  // Two stretches where the English of the Italian file is 117 ms later than the video
  const late = (p: number) => (p > 1_900_000 && p < 2_600_000) || (p > 4_800_000 && p < 5_300_000);
  // Four silent stretches: inconclusive, a warning with its points to download (issue #148)
  const silent = [3, 14, 17, 27];
  const checkpoints = Array.from({ length: 30 }, (_, i) => {
    const positionMs = Math.round(110_000 + i * 216_000);
    if (silent.includes(i)) {
      return {
        requestedMs: positionMs,
        positionMs,
        energyDbfs: -68,
        outcome: 'inconclusive',
        offsetMs: null,
        deviationMs: null,
        ncc: null,
        ratio: null,
        local: null,
        wide: null,
        alternates: [],
      };
    }
    const deviationMs = late(positionMs) ? 117 : [0, 1, -1, 0, 2][i % 5];
    return {
      requestedMs: positionMs,
      positionMs,
      energyDbfs: -24 - (i % 7),
      outcome: Math.abs(deviationMs) >= 1000 / 23.976 ? 'contradictory' : 'consistent',
      offsetMs: S + deviationMs,
      deviationMs,
      ncc: 0.82 + (i % 4) * 0.03,
      ratio: 2.4 + (i % 3) * 0.4,
      local: null,
      wide: null,
      alternates: [],
    };
  });
  const windows = Array.from({ length: 12 }, (_, i) => ({
    positionMs: Math.round(250_000 + i * 558_333),
    durationMs: 60_000,
    referenceCuts: 14 + (i % 5),
    donorCuts: 15 + (i % 4),
    matched: i === 11 ? 2 : 11 + (i % 4),
    offsetMs: i === 11 ? null : S + [0.1, -0.2, 0.3, 0][i % 4],
  }));
  const audioTrack = (id: number, language: string, codec: string, name: string, channels = 6) => ({
    id,
    type: 'audio',
    codec,
    language,
    channels,
    name,
    default: id === 1,
    forced: false,
  });
  const subtitles = (id: number, language: string, name = '', codec = 'HDMV PGS') => ({
    id,
    type: 'subtitles',
    codec,
    codecId: codec === 'VobSub' ? 'S_VOBSUB' : 'S_HDMV/PGS',
    language,
    name,
    default: false,
    forced: name === 'Forced',
  });
  return {
    format: 1,
    dyadrr: '0.41.0',
    mode: 'analyze',
    startedAt: ago(40).toISOString(),
    finishedAt: ago(21).toISOString(),
    durationMs: 1_140_000,
    tools: { mkvmerge: '82.0', ffprobe: '7.1', ffmpeg: '7.1' },
    arguments: { files: [fileA, fileB], originalLanguage: 'en', videoCheck: { value: 'merge', origin: 'option' }, choices: {} },
    calibration: { version: 6, values: { toleranceMs: 10, videoAudioBandMs: 200 }, provisional: ['videoAudioBandMs'] },
    decision: 'eligible',
    reasons: [],
    inputs: [
      {
        path: fileA,
        durationMs: 6_720_000,
        video: { codec: 'HEVC', width: 3840, height: 2160, fps: 23.976, hdr: 'HDR10', bitrate: 58_000_000 },
        tracks: [{ id: 0, type: 'video', codec: 'HEVC', language: null, name: null }, audioTrack(1, 'eng', 'TrueHD Atmos', 'English', 8), audioTrack(2, 'fre', 'AC-3', ''), subtitles(3, 'eng'), subtitles(4, 'fre')],
        italianAudio: false,
        italianSubtitles: false,
      },
      {
        path: fileB,
        durationMs: 6_716_000,
        video: { codec: 'AVC', width: 1920, height: 1080, fps: 23.976, hdr: 'SDR', bitrate: 28_000_000 },
        tracks: [
          { id: 0, type: 'video', codec: 'AVC', language: null, name: null },
          audioTrack(1, 'ita', 'E-AC-3', 'Italiano'),
          audioTrack(2, 'eng', 'DTS-HD MA', 'English'),
          audioTrack(3, 'ita', 'AC-3', 'Commento del regista', 2),
          subtitles(4, 'ita', 'Forced'),
          subtitles(5, 'ita'),
          subtitles(6, 'eng'),
          subtitles(7, 'spa', '', 'VobSub'),
        ],
        italianAudio: true,
        italianSubtitles: true,
      },
    ],
    roles: { reference: 0, donor: 1, reason: 'better video: 2160p HDR10 against 1080p SDR' },
    measurement: {
      language: 'eng',
      pair: { referenceTrackId: 1, donorTrackId: 2, mix: 'center' },
      anchors: [0.15, 0.25, 0.35, 0.5].map((f, i) => ({
        positionMs: Math.round(6_720_000 * f),
        outcome: i === 0 ? 'accepted' : i === 2 ? 'shifted' : 'agrees',
        offsetMs: S + (i === 2 ? 117 : 0),
        ncc: 0.9,
        ratio: 3.1,
      })),
      speedRatio: 1,
      offset: { source: 'video', anchorMs: S, medianMs: 3253.1, offsetMs: S, dispersionMs: 1 },
      drift: null,
      contradiction: null,
      checkpoints,
      commonMaterial: {
        startMs: 0,
        endMs: endMs,
        continuesElsewhere: { start: false, end: false },
        verifiedStartMs: windows[0].positionMs,
        verifiedEndMs: windows[10].positionMs + 60_000,
        coverage: 0.99,
      },
      edgeProbes: [],
      transfer: { measureTrackId: 2, italianTrackId: 1, sameFormat: false, offsetMs: 0.4, confident: 5 },
      video: { mode: 'merge', result: 'constant', offsetMs: S, frames: 78, medianMs: 3253.1, windows },
    },
    checks: [
      { name: 'checkpoints', result: 'pass', blocking: true, detail: '26 consistent or within the band of the video' },
      { name: 'distribution', result: 'pass', blocking: true, detail: 'replaced by the video: 11 valid windows' },
      { name: 'transfer', result: 'pass', blocking: false },
    ],
    choices: [
      { name: 'tail', needed: false, status: 'not-needed' },
      { name: 'italian', needed: false, status: 'not-needed' },
      { name: 'referenceItalianSubs', needed: false, status: 'not-needed' },
      { name: 'edgeMismatch', needed: false, status: 'not-needed' },
      {
        name: 'videoOffset',
        needed: true,
        status: 'pending',
        effects: [{ value: 'accept', italianStartMs: 0, italianEndMs: endMs, audioTrackIds: [1, 3], warnings: [] }],
      },
    ],
    plan: {
      offsetMs: S,
      film: { startMs: 0, endMs: 6_720_000 },
      commonMaterial: { startMs: 0, endMs: endMs },
      start: { case: 'aligned', amountMs: 0, mismatchMs: 0, cutMs: null, gapMs: null },
      end: { case: 'reference-longer', amountMs: 20_000, mismatchMs: 0, cutMs: null, gapMs: 20_000 },
      italian: { startMs: 0, endMs: endMs },
      audio: [
        { id: 1, name: 'Italiano', role: 'main', reason: 'default flag set in the donor', taken: true, startMs: 0, endMs: endMs },
        { id: 3, name: 'Commento del regista', role: 'commentary', reason: 'the name says commentary', taken: true, startMs: 0, endMs: endMs },
      ],
      subtitles: [
        { id: 4, language: 'ita', name: 'Forced', pgs: true, text: false, forced: true, taken: true, reason: 'forced flag set' },
        { id: 5, language: 'ita', name: null, pgs: true, text: false, forced: false, taken: true, reason: 'the largest ita PGS track' },
      ],
      referenceItalianSubtitles: [],
      pending: ['videoOffset'],
    },
    expect: null,
    output: null,
    warnings: [
      {
        code: 'VIDEO_OFFSET',
        message: `the offset comes from the video, ${S} ms (78 frames): the measure tracks are between -1 and +117 ms from it: the Italian audio keeps the sync it has on the donor`,
        value: 117,
        source: 'analysis',
        explanation: { kind: 'offset-from-video', text: 'The audio tracks disagree, the picture does not: the offset comes from the picture (3.3 s). The measuring tracks are up to 117 ms away from it; the Italian keeps the sync it has on its own disc.', facts: { offsetMs: S, largestMs: 117, lipSync: 'noticed' }, advice: null },
      },
      {
        code: 'MANY_INCONCLUSIVE',
        message: '4 of 30 checkpoints are inconclusive (silence, or a similar but not unique peak at the offset)',
        value: 0.1333,
        source: 'analysis',
        explanation: { kind: 'many-inconclusive', text: '13.3% of the points (4 of 30) fall on silence or music: the check covers less of the film than usual.', facts: { count: 4, total: 30 }, advice: null },
      },
    ],
    // Dyadrr's summary in plain words, from 0.39.0 (#192)
    summary: { kind: 'same-picture', text: 'Same picture: the Italian is moved 3.3 s later, at the offset of the video; 99% of the film in common.', facts: { source: 'video', offsetMs: S, coverage: 0.99, confirming: 20, checkpoints: 30, creditsExcluded: false }, advice: null },
  };
};

/** The made-up ending of "Codice Aurora" (issue #152): the fake frames of fixtures.mjs use the same times */
// The twin of "Il Mercante di Nuvole" in the search-only client Host B (issue #85); the same in fixtures.mjs
const REMOTE_TWIN_DEMO = {
  torrent: 'Il.Mercante.di.Nuvole.2010.1080p.BluRay.REMUX.ITA-NOI',
  file: 'Il.Mercante.di.Nuvole.2010.1080p.BluRay.REMUX.ITA-NOI.mkv',
  size: Math.round(31.8 * 1024 ** 3),
};

const ENDING_DEMO = { offsetMs: 1834, italianEndMs: 6_700_000, creditsStartMs: 7_005_000, filmEndMs: 7_260_000 };

/**
 * Dyadrr's report (0.33.0) of a pair refused because the Italian stops before the end credits
 * (TehMaat/dyadrr#69): the Italian disc is a shorter version, its credits start 5 minutes earlier.
 */
const endingReport = (fileA: string, fileB: string) => {
  const { offsetMs: S, italianEndMs, creditsStartMs, filmEndMs } = ENDING_DEMO;
  const base = videoOffsetReport(fileA, fileB);
  const checkpoints = Array.from({ length: 30 }, (_, i) => {
    const positionMs = Math.round(110_000 + i * 216_000);
    const deviationMs = [0, 1, -1, 0, 2][i % 5];
    return { ...base.measurement.checkpoints[0], requestedMs: positionMs, positionMs, energyDbfs: -24 - (i % 7), outcome: 'consistent', offsetMs: S + deviationMs, deviationMs, ncc: 0.84 + (i % 4) * 0.03, ratio: 2.6 + (i % 3) * 0.4 };
  });
  const missingMs = creditsStartMs - italianEndMs;
  const reason = {
    code: 'ENDING_WITHOUT_ITALIAN',
    message: `the Italian audio stops at ${italianEndMs} ms, ${(missingMs / 60_000).toFixed(1)} min before the end credits start (${creditsStartMs} ms): the end of the film would have no Italian`,

    explanation: { kind: 'ending-without-italian', text: 'The Italian stops at 1:51:40, 5 min 5 s before the end credits start (1:56:45): the end of the film would have no Italian.', facts: { italianEndMs, creditsStartMs, missingMs, choice: null }, advice: { code: 'set-credits-start', text: 'If the end credits start elsewhere, mark where with --credits-start.' } },
  };
  return {
    ...base,
    dyadrr: '0.39.0',
    arguments: { ...base.arguments, videoCheck: { value: 'off', origin: 'default' } },
    calibration: { version: 9, values: { toleranceMs: 10, endingToleranceMs: 60_000 }, provisional: ['endingToleranceMs'] },
    decision: 'refused',
    reasons: [reason],
    inputs: [
      { ...base.inputs[0], durationMs: filmEndMs },
      { ...base.inputs[1], durationMs: italianEndMs - S + 255_000 },
    ],
    roles: { ...base.roles },
    measurement: {
      ...base.measurement,
      anchors: base.measurement.anchors.map((a) => ({ ...a, positionMs: Math.round(filmEndMs * (a.positionMs / 6_720_000)), outcome: a.outcome === 'shifted' ? 'agrees' : a.outcome, offsetMs: S })),
      offset: { source: 'audio', anchorMs: S, medianMs: S + 0.2, offsetMs: S, dispersionMs: 1 },
      checkpoints,
      commonMaterial: {
        startMs: 0,
        endMs: italianEndMs,
        continuesElsewhere: { start: false, end: true },
        verifiedStartMs: 110_000,
        verifiedEndMs: checkpoints[29].positionMs + 10_000,
        coverage: 0.957,
        creditsExcluded: true,
      },
      video: null,
      credits: {
        filmStartMs: 0,
        filmEndMs,
        windowStartMs: filmEndMs - 900_000,
        signals: { subtitles: 6_995_000, chapters: 6_990_000, audio: creditsStartMs, video: 7_000_000 },
        subtitles: [
          { file: 'reference', trackId: 2, endMs: 6_995_000 },
          { file: 'donor', trackId: 3, endMs: italianEndMs - 6_000 },
        ],
        lastChapterMs: 6_990_000,
        audio: { trackId: 1, samples: [] },
        video: [{ startMs: 6_870_000, endMs: 7_125_000, kind: 'stretch', frames: 255, darkFraction: 0.98, cuts: 1 }],
        agreeing: ['subtitles', 'chapters', 'audio', 'video'],
        startMs: creditsStartMs,
        reason: null,
        ending: { creditsStartMs, italianEndMs, missingMs, result: 'fail', refusedValues: [] },
      },
    },
    checks: [
      { name: 'checkpoints', result: 'pass', blocking: true, detail: '30 consistent' },
      { name: 'coverage', result: 'pass', blocking: true, measured: 0.957, threshold: 0.9, detail: 'without the end credits' },
      { name: 'transfer', result: 'pass', blocking: false },
      { name: 'ending', result: 'fail', blocking: true, code: 'ENDING_WITHOUT_ITALIAN', measured: missingMs, threshold: 60_000 },
    ],
    choices: base.choices.map((c) => ({ name: c.name, needed: false, status: 'not-needed' })),
    plan: {
      ...base.plan,
      offsetMs: S,
      film: { startMs: 0, endMs: filmEndMs },
      commonMaterial: { startMs: 0, endMs: italianEndMs },
      end: { case: 'reference-longer', amountMs: filmEndMs - italianEndMs, mismatchMs: 0, cutMs: italianEndMs, gapMs: filmEndMs - italianEndMs },
      italian: { startMs: 0, endMs: italianEndMs },
      audio: [{ id: 1, name: 'Italiano', role: 'main', reason: 'the only Italian audio track', taken: true, startMs: 0, endMs: italianEndMs }],
      pending: [],
    },
    warnings: [
      {
        code: 'EDGE_CONTINUES_ELSEWHERE',
        message: 'beyond the end of the common material the film continues at another offset: the Italian is cut there',
        source: 'analysis',
        explanation: { kind: 'italian-cut-at-end', text: 'After 1:51:40 the two files differ (other credits, outro or logos): the Italian stops there, and the last 9 min 20 s have none.', facts: { side: 'end', boundaryMs: italianEndMs, outsideMs: filmEndMs - italianEndMs, what: 'film' }, advice: null },
      },
    ],
    summary: null,
  };
};

// The missing films of the publishing module (issue #205): sagas, lists of films and of series (issue #229) and series, made up
const SITE = 'https://tracker.example.invalid';

type DemoTorrent = { id: number; name: string; type: string; resolution: string; mine?: boolean; units: number[]; seasons?: number[] };
/** aired: how many episodes of the season are out, when the tracker has them one by one (issue #252). */
type DemoUnit = { name: string; date: string; tmdbId?: number; seasons?: number[]; aired?: number };

const demoGroup = (
  kind: string,
  key: string,
  title: string,
  units: DemoUnit[],
  torrents: DemoTorrent[],
  extra: Partial<Group> = {}
): StoredGroup => {
  const g = newGroup({ kind, key, title, ...extra });
  g.units = units.map((u, i) => ({
    number: i + 1,
    name: u.name,
    airDate: u.date,
    episodes: kind === KIND_SERIES ? 8 : 0,
    tmdbId: u.tmdbId,
    ...(u.seasons ? { seasons: u.seasons } : {}),
    ...(u.aired ? { aired: { [i + 1]: Array.from({ length: u.aired }, (_, n) => n + 1) } } : {}),
    versions: [],
    id: 0,
  }));
  const items: Item[] = torrents.map((tr) => {
    const quality = qualityOf(tr.name, tr.type, tr.resolution);
    const part = parseEpisodes(tr.name);
    return {
      ref: { id: tr.id, name: tr.name, url: `${SITE}/torrents/${tr.id}`, quality: quality.label, mine: !!tr.mine, ...(part ? { part } : {}) },
      quality,
      units: new Set(tr.units),
      ...(tr.seasons ? { seasons: new Set(tr.seasons) } : {}),
    };
  });
  buildRows(g, items);
  g.mine = items.filter((it) => it.ref.mine).map((it) => it.ref);
  g.checkedAt = new Date(Date.now() - 6 * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z');
  return { key: g.key, title: g.title, missing: g.missing, data: JSON.stringify(stored(g)), checkedAt: g.checkedAt };
};

async function seedPublish() {
  const store = new PrismaGapStore(prisma);
  const at = new Date(Date.now() - 6 * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z');
  let id = 7000;
  const tor = (name: string, type: string, resolution: string, units: number[], mine = false, seasons?: number[]): DemoTorrent => ({ id: ++id, name, type, resolution, units, mine, seasons });

  const sagas = [
    demoGroup(
      KIND_SAGA,
      'collection:900100',
      'Starfall Collection',
      [
        { name: 'Starfall', date: '2017-03-10', tmdbId: 900101 },
        { name: 'Starfall: Courier II', date: '2021-06-18', tmdbId: 900102 },
        { name: 'Starfall: Ashfall', date: '2023-02-24', tmdbId: 900103 },
        { name: 'Starfall: Short Tales', date: '2024-05-03', tmdbId: 900104 },
        { name: 'Starfall: Origins', date: '2025-10-17', tmdbId: 900105 },
      ],
      [
        tor('Starfall.2017.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.7.1.ITA.ENG-NOVALUX', 'Remux', '2160p', [1], true),
        tor('Starfall.2017.1080p.BluRay.x264.ITA.ENG-EXAMPLE', 'Encode', '1080p', [1]),
        tor('Starfall.Courier.II.2021.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-EXAMPLE', 'Remux', '2160p', [2]),
        tor('Starfall.Ashfall.2023.1080p.WEB-DL.DDP5.1.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [3]),
        tor('Starfall.Ashfall.2023.720p.WEBRip.ITA-EXAMPLE', 'WEBRip', '720p', [3]),
        tor('Starfall.Ashfall.2023.1080p.WEB-DL.ENG-PIXELMOTH', 'WEB-DL', '1080p', [3]),
        tor('Starfall.Short.Tales.2024.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-EXAMPLEBAN', 'Remux', '2160p', [4]),
      ],
      { tmdbId: 900100, searchUrl: `${SITE}/torrents?collectionId=900100` }
    ),
    demoGroup(
      KIND_SAGA,
      'collection:900200',
      'Iron Tide Collection',
      [
        { name: 'Iron Tide', date: '2012-09-14', tmdbId: 900201 },
        { name: 'Iron Tide: Undertow', date: '2015-11-20', tmdbId: 900202 },
        { name: 'Iron Tide: Low Water', date: '2019-04-12', tmdbId: 900203 },
      ],
      [
        tor('Iron.Tide.2012.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-NOVALUX', 'Remux', '2160p', [1], true),
        tor('Iron.Tide.Undertow.2015.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-EXAMPLE', 'Remux', '2160p', [2]),
      ],
      { tmdbId: 900200, searchUrl: `${SITE}/torrents?collectionId=900200` }
    ),
    demoGroup(
      KIND_SAGA,
      'collection:900300',
      'Ember Road Collection',
      [
        { name: 'Ember Road', date: '2008-01-25', tmdbId: 900301 },
        { name: 'Ember Road: Second Mile', date: '2010-07-09', tmdbId: 900302 },
        { name: 'Ember Road: Crossing', date: '2013-12-06', tmdbId: 900303 },
        { name: 'Ember Road: Last Light', date: '2016-03-18', tmdbId: 900304 },
      ],
      [
        tor('Ember.Road.2008.2160p.WEB-DL.DV.HDR.ITA.ENG-NOVALUX', 'WEB-DL', '2160p', [1], true),
        tor('Ember.Road.Second.Mile.2010.2160p.WEB-DL.HDR.ITA.ENG-NOVALUX', 'WEB-DL', '2160p', [2], true),
        tor('Ember.Road.Crossing.2013.2160p.WEB-DL.ITA.ENG-EXAMPLE', 'WEB-DL', '2160p', [3]),
      ],
      { tmdbId: 900300, searchUrl: `${SITE}/torrents?collectionId=900300` }
    ),
    demoGroup(
      KIND_SAGA,
      'collection:900400',
      'Lighthouse Collection',
      [
        { name: 'Lighthouse', date: '2004-10-01', tmdbId: 900401 },
        { name: 'Lighthouse Returns', date: '2007-10-05', tmdbId: 900402 },
      ],
      [
        tor('Lighthouse.2004.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-NOVALUX', 'Remux', '2160p', [1], true),
        tor('Lighthouse.Returns.2007.2160p.UHD.BluRay.x265.HDR.ITA.ENG-EXAMPLE', 'Encode', '2160p', [2]),
      ],
      { tmdbId: 900400, searchUrl: `${SITE}/torrents?collectionId=900400` }
    ),
    demoGroup(
      KIND_SAGA,
      'collection:900500',
      'Paper Kites Collection',
      ['Paper Kites', 'Paper Kites II', 'Paper Kites III'].map((name, i) => ({ name, date: `${2001 + i * 3}-05-11`, tmdbId: 900501 + i })),
      [tor('Paper.Kites.Trilogy.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-NOVALUX', 'Remux', '2160p', [1, 2, 3], true)],
      { tmdbId: 900500, searchUrl: `${SITE}/torrents?collectionId=900500` }
    ),
    demoGroup(KIND_SAGA, 'title:silent harbor', 'Silent Harbor', [], [], { status: STATUS_UNVERIFIABLE, note: 'no TMDB or IMDb id on the tracker' }),
  ];
  // Silent Harbor: the user's upload it comes from
  const silent = JSON.parse(sagas[5].data);
  silent.mine = [{ id: 7900, name: 'Silent.Harbor.1999.1080p.BluRay.REMUX.AVC.ITA.ENG-NOVALUX', url: `${SITE}/torrents/7900`, quality: '1080p Remux · ITA ENG', mine: true }];
  sagas[5].data = JSON.stringify(silent);
  await store.saveGapGroups(KIND_SAGA, sagas, at);
  await store.saveGapPrefs(KIND_SAGA, { type: 'Remux', resolution: '2160p', lang: 'ITA', othersCount: false });

  const list = await store.addGapList({ source: 'mdblist', path: 'demo/space-operas', title: 'Space operas' });
  await store.saveGapGroups(
    KIND_LIST,
    [
      demoGroup(
        KIND_LIST,
        `mdblist:${list.path}`,
        list.title,
        [
          { name: 'Hollow Orbit', date: '1986-07-18', tmdbId: 900601 },
          { name: 'The Glass Fleet', date: '1994-12-09', tmdbId: 900602 },
          { name: 'Quiet Meridian', date: '2009-02-27', tmdbId: 900603 },
          { name: 'Beacon of Tarn', date: '2018-08-31', tmdbId: 900604 },
        ],
        [
          tor('Hollow.Orbit.1986.1080p.BluRay.REMUX.AVC.ITA.ENG-NOVALUX', 'Remux', '1080p', [1], true),
          tor('The.Glass.Fleet.1994.1080p.BluRay.REMUX.AVC.ITA.ENG-EXAMPLE', 'Remux', '1080p', [2]),
          tor('Beacon.of.Tarn.2018.1080p.WEB-DL.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [4]),
        ],
        { sourceUrl: 'https://mdblist.com/lists/demo/space-operas' }
      ),
    ],
    at
  );
  await store.saveGapPrefs(KIND_LIST, { type: 'Remux', resolution: '1080p', lang: 'ITA', othersCount: false });

  // A filmography of 268 films (issue #230): too many parts for a bar, a grid of squares. Made-up titles.
  const big = await store.addGapList({ source: 'mdblist', path: 'demo/rex-calder', title: 'Rex Calder' });
  const words = ['Harbor', 'Iron', 'Paper', 'Granite', 'Night', 'Copper', 'Silver', 'Hollow', 'Amber', 'Quiet', 'Lantern', 'Salt', 'Ember', 'Glass', 'North', 'Cinder', 'Velvet'];
  const nouns = ['Lights', 'Orchard', 'Comet', 'Coast', 'Ferry', 'Line', 'Road', 'Signal', 'Garden', 'Tide', 'Bridge', 'Season', 'Letter', 'Run', 'Hour', 'Field'];
  const bigUnits = Array.from({ length: 268 }, (_, i) => ({
    name: `${words[i % words.length]} ${nouns[(i * 7) % nouns.length]}${i >= words.length * nouns.length ? ' II' : ''}`,
    date: `${1996 + Math.floor((i * 29) / 268)}-${String((i % 12) + 1).padStart(2, '0')}-15`,
    tmdbId: 910000 + i,
  }));
  const bigTorrents: DemoTorrent[] = [];
  bigUnits.forEach((u, i) => {
    const n = i + 1;
    const slug = u.name.replace(/ /g, '.');
    const year = u.date.slice(0, 4);
    const h = (i * 37 + 11) % 101;
    if (i > 90 && i < 200) {
      if (h < 6) bigTorrents.push(tor(`${slug}.${year}.1080p.BluRay.REMUX.AVC.ITA.ENG-NOVALUX`, 'Remux', '1080p', [n], true));
      else if (h < 11) bigTorrents.push(tor(`${slug}.${year}.1080p.BluRay.REMUX.AVC.ITA.ENG-EXAMPLE`, 'Remux', '1080p', [n]));
      else if (h < 38) bigTorrents.push(tor(`${slug}.${year}.1080p.WEB-DL.ITA.ENG-EXAMPLE`, 'WEB-DL', '1080p', [n]));
      else if (h < 40) bigTorrents.push(tor(`${slug}.${year}.1080p.BluRay.REMUX.AVC.ITA-EXAMPLEBAN`, 'Remux', '1080p', [n]));
    } else if (h < 4) bigTorrents.push(tor(`${slug}.${year}.720p.WEBRip.ITA-EXAMPLE`, 'WEBRip', '720p', [n]));
  });
  await store.saveGapGroups(
    KIND_LIST,
    [
      JSON.parse(JSON.stringify((await store.gapGroups(KIND_LIST))[0])),
      demoGroup(KIND_LIST, `mdblist:${big.path}`, big.title, bigUnits, bigTorrents, { year: '1996', sourceUrl: 'https://mdblist.com/lists/demo/rex-calder' }),
    ],
    at
  );

  // A list of series (issue #229): a series counts when its packs hold every season
  const drama = await store.addGapList({ source: 'mdblist', path: 'demo/slow-burn', mediatype: 'show', title: 'Slow-burn thrillers' });
  await store.saveGapGroups(
    KIND_SERIES_LIST,
    [
      demoGroup(
        KIND_SERIES_LIST,
        `mdblist:${drama.path}`,
        drama.title,
        [
          { name: 'Copper Valley', date: '2017-02-10', tmdbId: 920001, seasons: [1, 2, 3, 4] },
          { name: 'Lantern Street', date: '2019-09-20', tmdbId: 920002, seasons: [1, 2] },
          { name: 'The Quiet Ledger', date: '2020-01-17', tmdbId: 920003, seasons: [1, 2] },
          { name: 'Saltmarsh', date: '2021-04-02', tmdbId: 920004, seasons: [1, 2, 3, 4] },
          { name: 'Northwind Station', date: '2022-10-07', tmdbId: 920005, seasons: [1, 2, 3] },
        ],
        [
          tor('Copper.Valley.S01-S04.1080p.WEB-DL.DDP5.1.ITA.ENG-NOVALUX', 'WEB-DL', '1080p', [1], true, [1, 2, 3, 4]),
          tor('Lantern.Street.S01-S02.1080p.WEB-DL.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [2], false, [1, 2]),
          tor('The.Quiet.Ledger.S01-S02.720p.WEBRip.ITA-EXAMPLE', 'WEBRip', '720p', [3], false, [1, 2]),
          tor('Saltmarsh.S01.1080p.WEB-DL.ITA.ENG-NOVALUX', 'WEB-DL', '1080p', [4], true, [1]),
          tor('Saltmarsh.S02.1080p.WEB-DL.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [4], false, [2]),
          tor('Saltmarsh.S03.720p.WEB-DL.ITA.ENG-OTHERLUX', 'WEB-DL', '720p', [4], false, [3]),
        ],
        { year: '2017', sourceUrl: 'https://mdblist.com/lists/demo/slow-burn' }
      ),
    ],
    at
  );
  await store.saveGapPrefs(KIND_SERIES_LIST, { type: 'WEB-DL', resolution: '1080p', lang: 'ITA', othersCount: false });

  await store.saveGapGroups(
    KIND_SERIES,
    [
      demoGroup(
        KIND_SERIES,
        'tmdb:900700',
        'Lanterns of Vael',
        [1, 2, 3, 4].map((n) => ({ name: `Season ${n}`, date: `${2018 + n}-09-0${n}` })),
        [
          tor('Lanterns.of.Vael.S01-S02.1080p.WEB-DL.DDP5.1.ITA.ENG-NOVALUX', 'WEB-DL', '1080p', [1, 2], true),
          tor('Lanterns.of.Vael.S01.2160p.WEB-DL.DV.HDR.ITA.ENG-NOVALUX', 'WEB-DL', '2160p', [1], true),
          tor('Lanterns.of.Vael.S03.1080p.WEB-DL.DDP5.1.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [3]),
          tor('Lanterns.of.Vael.S04.720p.WEBRip.ITA-EXAMPLE', 'WEBRip', '720p', [4]),
        ],
        { year: '2019', tmdbId: 900700, searchUrl: `${SITE}/torrents?tmdbId=900700` }
      ),
      demoGroup(
        KIND_SERIES,
        'tmdb:900800',
        'Northwind Station',
        [1, 2].map((n) => ({ name: `Season ${n}`, date: `${2020 + n}-03-1${n}` })),
        [tor('Northwind.Station.S01-S02.1080p.WEB-DL.ITA.ENG-NOVALUX', 'WEB-DL', '1080p', [1, 2], true)],
        { year: '2021', tmdbId: 900800, searchUrl: `${SITE}/torrents?tmdbId=900800` }
      ),
      // Uploaded one episode at a time (issue #252): a season whole, one in part, one others complete, one not there
      demoGroup(
        KIND_SERIES,
        'tmdb:900900',
        'The Tin Orchard',
        [6, 8, 4, 0].map((aired, i) => ({ name: `Season ${i + 1}`, date: `${2021 + i}-01-1${i + 1}`, aired })),
        [
          ...[1, 2, 3, 4, 5, 6].map((n) => tor(`The.Tin.Orchard.S01E0${n}.1080p.WEB-DL.DDP5.1.ITA.ENG-NOVALUX`, 'WEB-DL', '1080p', [1], true)),
          ...[1, 2, 3].map((n) => tor(`The.Tin.Orchard.S02E0${n}.1080p.WEB-DL.DDP5.1.ITA.ENG-NOVALUX`, 'WEB-DL', '1080p', [2], true)),
          tor('The.Tin.Orchard.S02E05.1080p.WEB-DL.DDP5.1.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [2]),
          ...[1, 2].map((n) => tor(`The.Tin.Orchard.S03E0${n}.1080p.WEB-DL.DDP5.1.ITA.ENG-NOVALUX`, 'WEB-DL', '1080p', [3], true)),
          tor('The.Tin.Orchard.S03E03-E04.1080p.WEB-DL.DDP5.1.ITA.ENG-EXAMPLE', 'WEB-DL', '1080p', [3]),
        ],
        { year: '2021', tmdbId: 900900, searchUrl: `${SITE}/torrents?tmdbId=900900` }
      ),
    ],
    at
  );
  await store.saveGapPrefs(KIND_SERIES, { type: 'WEB-DL', resolution: '1080p', lang: 'ITA', othersCount: false });

  // The user's choices: a group banned, a torrent of others accepted, a minimum of its own
  await store.saveBannedGroups(['EXAMPLEBAN']);
  // One torrent per season in a list of series (issue #266)
  const saltmarsh = (JSON.parse((await store.gapGroups(KIND_SERIES_LIST))[0].data) as Group).units[3];
  const second = saltmarsh.versions.find((v) => v.name.includes('.S02.'))!;
  await store.setGapMark(
    { kind: KIND_SERIES_LIST, group: `mdblist:${drama.path}`, action: 'accept', quality: '', unit: saltmarsh.tmdbId!, torrent: second.id, value: '' },
    [{ season: 2, torrent: second.id }]
  );
  const lighthouse = JSON.parse(sagas[3].data) as Group;
  const returns = lighthouse.units[1];
  await store.setGapMark({ kind: KIND_SAGA, group: lighthouse.key, action: 'accept', quality: '', unit: 900402, torrent: returns.versions[0].id, value: '' });
  await store.setGapMark({
    kind: KIND_SAGA,
    group: 'collection:900300',
    action: 'threshold',
    quality: '',
    unit: 0,
    torrent: 0,
    value: JSON.stringify({ type: 'WEB-DL', resolution: '2160p', lang: 'ITA' }),
  });
}

async function main() {
  const alpha = await prisma.server.create({
    data: {
      name: 'Seedbox Alpha',
      type: 'ULTRA',
      apiEndpoint: 'https://demo.alpha.example.invalid/ultra-api/get_diskquota',
      apiToken: 'demo-token',
      sshHost: 'alpha.example.invalid',
      sshHostKey: 'SHA256:Xb3Kc0lYw1AqEnmz0ZcVpT9u7oRfX2gD4hJ8sLkQaM0',
      sshUsername: 'demo',
      sshPassword: 'demo',
      sshPath: '/home/demo/media/movies',
      releaseDir: 'downloads/qbittorrent',
      releaseTag: '-DEMO',
      trackerCommand: 'release-tool -u {path}',
      packCommand: 'release-tool -f {path}',
      lastSpaceCheckAt: ago(0),
      cachedFreeSpaceBytes: BigInt(Math.round(1240 * GB)),
    },
  });
  const beta = await prisma.server.create({
    data: {
      name: 'Seedbox Beta',
      type: 'SEEDBOX',
      sshHost: 'beta.example.invalid',
      sshUsername: 'demo',
      sshPassword: 'demo',
      sshPath: '/home/demo/files/movies',
      lastSpaceCheckAt: ago(0),
      cachedFreeSpaceBytes: BigInt(Math.round(612 * GB)),
    },
  });
  await prisma.server.create({
    data: {
      name: 'Home NAS',
      type: 'SSH',
      sshHost: 'nas.example.invalid',
      sshUsername: 'media',
      sshPassword: 'demo',
      sshPath: '/volume1/movies',
      mediaCheckPolicy: 'ALWAYS_UPLOAD',
      lastSpaceCheckAt: ago(0),
      cachedFreeSpaceBytes: BigInt(Math.round(3480 * GB)),
    },
  });

  const client = await prisma.torrentClient.create({
    data: {
      name: 'qBittorrent',
      url: 'http://qbittorrent.example.invalid:8080',
      username: 'admin',
      password: 'demo',
      category: 'rip',
      autoRemove: true,
      minFreeGB: 50,
      localRelease: true,
      sshHost: 'downloads.example.invalid',
      sshUsername: 'demo',
      hostWatchDir: '/mnt/data/extracted-mkv',
      releaseDir: '/mnt/data/downloads/releases',
      releaseTag: '-DEMO',
      trackerCommand: 'release-tool -u {path}',
      packCommand: 'release-tool -f {path}',
    },
  });

  // A client of another machine, only searched for twins (issue #85): its twin can be fetched over SSH
  const hostB = await prisma.torrentClient.create({
    data: {
      name: 'Host B',
      url: 'http://host-b.example.invalid:8080',
      username: 'admin',
      password: 'demo',
      autoRemove: false,
      searchOnly: true,
      sshHost: 'host-b.example.invalid',
      sshUsername: 'demo',
      qbitDir: '/downloads',
      sshDir: '/srv/torrents',
    },
  });

  const [orbita, lanterne, aurora, faro, lago, gelsi, sabbia, mercante, treno, vele] = films;
  const hash = (seed: number) => createHash('sha1').update(`wayfinderr-demo-${seed}`).digest('hex');

  // Uploaded, torrent removed, released on the tracker
  const done = async (f: (typeof films)[number], server: string, minutesAgo: number, seed: number, extra = {}) =>
    prisma.upload.create({
      data: {
        filename: fileOf(f),
        filepath: watch(fileOf(f)),
        size: BigInt(Math.round(f.gb * GB)),
        progress: 100,
        progressBytes: BigInt(Math.round(f.gb * GB)),
        mediaInfo: media({ ...f, original: f.lang, title: f.title }),
        hasItalianAudio: true,
        hasItalianSubtitles: true,
        serverId: server,
        status: 'COMPLETED',
        startedAt: ago(minutesAgo + 25),
        completedAt: ago(minutesAgo),
        remotePath: `/home/demo/media/movies/${fileOf(f)}`,
        remoteFound: true,
        torrentStatus: 'REMOVED',
        torrentClientId: client.id,
        torrentHash: hash(seed),
        torrentName: torrentOf(f),
        torrentScore: 100,
        torrentMessage: 'Removed: the rip of its download is uploaded',
        torrentTracker: 'tracker.example.invalid',
        torrentFileName: `${torrentOf(f)}.torrent`,
        torrentFileData: Buffer.from('d4:infod4:name4:demoee'),
        createdAt: ago(minutesAgo + 40),
        ...extra,
      },
    });

  const orbitaUpload = await done(orbita, alpha.id, 35, 1, {
    releaseStatus: 'DONE',
    releaseName: `${torrentOf(orbita)}`,
    releaseMessage: 'Uploaded to the tracker, seeding',
    releaseStartedAt: ago(30),
    releaseCompletedAt: ago(22),
    releaseTracker: 'DEMO',
    releaseTorrentName: `${torrentOf(orbita)}.torrent`,
    releaseTorrentHash: hash(11),
    tmdbId: 900001,
  });
  const lanterneUpload = await done(lanterne, beta.id, 180, 2);
  const auroraUpload = await done(aurora, alpha.id, 420, 3);
  await done(gelsi, beta.id, 1500, 4, { torrentStatus: 'REVIEW', torrentScore: 82, torrentMessage: 'Two torrents could be its source: choose one' });
  await prisma.upload.create({
    data: {
      filename: fileOf(treno),
      filepath: watch(fileOf(treno)),
      size: BigInt(Math.round(treno.gb * GB)),
      mediaInfo: media({ ...treno, original: treno.lang, title: treno.title }),
      hasItalianAudio: true,
      hasItalianSubtitles: true,
      serverId: beta.id,
      status: 'FAILED',
      currentRetryCount: 3,
      startedAt: ago(95),
      error: 'SSH connection timed out after 3 attempts',
      createdAt: ago(100),
    },
  });
  await prisma.upload.create({
    data: {
      filename: 'Promo Trailer Collection.mkv',
      filepath: watch('Promo Trailer Collection.mkv'),
      size: BigInt(Math.round(4.2 * GB)),
      mediaInfo: media({ minutes: 14, original: 'eng', italian: false, title: 'Promo Trailer Collection' }),
      status: 'SKIPPED',
      error: 'No Italian audio or subtitles',
      createdAt: ago(2600),
    },
  });

  // Held for a merge: the UHD without Italian and the Italian Blu-ray of the same film, paired
  // and so renamed after what each brings (issue #112)
  const lagoUhdName = `${lago.title} (${lago.year}) 2160p.mkv`;
  const lagoItaName = `${lago.title} (${lago.year}) ITA.mkv`;
  const lagoUhd = await prisma.upload.create({
    data: {
      filename: lagoUhdName,
      filepath: watch(lagoUhdName),
      size: BigInt(Math.round(58.3 * GB)),
      mediaInfo: media({ ...lago, uhd: true, hdr: true, original: 'deu', italian: false, title: lago.title }),
      status: 'HELD',
      holdKind: 'NO_ITALIAN',
      holdMessage: 'No Italian audio: it may be the better video of a merge',
      createdAt: ago(55),
    },
  });
  const lagoIta = await prisma.upload.create({
    data: {
      filename: lagoItaName,
      filepath: watch(lagoItaName),
      size: BigInt(Math.round(lago.gb * GB)),
      mediaInfo: media({ ...lago, original: 'deu', title: lago.title }),
      hasItalianAudio: true,
      hasItalianSubtitles: true,
      status: 'HELD',
      holdKind: 'TWIN',
      holdMessage: `Twin found: ${lagoUhd.filename}`,
      createdAt: ago(50),
    },
  });
  await prisma.mergePair.create({
    data: {
      uploadAId: lagoUhd.id,
      uploadBId: lagoIta.id,
      fileA: lagoUhd.filepath,
      fileB: lagoIta.filepath,
      originalLanguage: 'de',
      status: 'ANALYZING',
      phase: 'checkpoints',
      progress: 58,
      startedAt: ago(4),
    },
  });

  // A refused pair: its held UHD is followed on the pair's card (not listed twice), with what it can still do
  const auroraUhdName = `${aurora.title.replace(/ /g, '.')}.${aurora.year}.2160p.UHD.BluRay.HEVC-EXAMPLE.mkv`;
  const auroraUhd = await prisma.upload.create({
    data: {
      // A fixed id: the screenshot of its report's ending tells its frames from the Italian file's (#152)
      id: 'demo-ending-video',
      filename: auroraUhdName,
      filepath: watch(auroraUhdName),
      size: BigInt(Math.round(64.8 * GB)),
      mediaInfo: media({ ...aurora, uhd: true, hdr: true, original: 'eng', italian: false, title: aurora.title }),
      status: 'HELD',
      holdKind: 'NO_ITALIAN',
      holdMessage: `No Italian audio: kept as the better video of a merge. Its twin may be the file "${fileOf(aurora)}"`,
      createdAt: ago(140),
    },
  });
  await prisma.mergePair.create({
    data: {
      uploadAId: auroraUhd.id,
      uploadBId: auroraUpload.id,
      fileA: auroraUhd.filepath,
      fileB: auroraUpload.filepath,
      originalLanguage: 'en',
      // Refused for its ending: the Italian disc is a shorter version (issue #152)
      id: 'demo-ending',
      status: 'REFUSED',
      reasonCode: 'ENDING_WITHOUT_ITALIAN',
      reasonMessage: endingReport(auroraUhd.filepath, auroraUpload.filepath).reasons[0].message,
      report: JSON.stringify(endingReport(auroraUhd.filepath, auroraUpload.filepath)),
      dyadrrVersion: '0.39.0',
      startedAt: ago(130),
      completedAt: ago(118),
    },
  });

  // Merged pairs, for the Merged tab, their two files named after what each brings: one on a server (the two files
  // deleted after the merge), one held until uploaded by hand (#172), its two files kept (Delete files…, issue #144;
  // Analyze and merge again, #173)
  writeFileSync(watch(fileOf(sabbia)), '');
  const sabbiaMerged = await prisma.upload.create({
    data: {
      filename: fileOf(sabbia),
      filepath: watch(fileOf(sabbia)),
      size: BigInt(Math.round(sabbia.gb * 2.4 * GB)),
      mediaInfo: media({ ...sabbia, uhd: true, hdr: true, original: sabbia.lang, title: sabbia.title }),
      hasItalianAudio: true,
      hasItalianSubtitles: true,
      status: 'HELD',
      holdKind: 'MANUAL',
      holdMessage: 'Held by hand: a merged file is uploaded by hand (merge settings)',
      createdAt: ago(1),
    },
  });
  const uhdName = (f: (typeof films)[number]) => `${f.title} (${f.year}) 2160p.mkv`;
  const itaName = (f: (typeof films)[number]) => `${f.title} (${f.year}) ITA.mkv`;
  for (const [f, upload, minutesAgo, inputsAfter] of [
    [lanterne, lanterneUpload, 230, 'delete'],
    [sabbia, sabbiaMerged, 2, 'keep'],
  ] as const) {
    const kept = inputsAfter === 'keep';
    // Kept: the two files are still there, one merged, the other already on a server before the merge
    const inputs = kept
      ? await Promise.all(
          [
            { name: uhdName(f), status: 'MERGED', share: 2.4, uhd: true, minutesAgo: 90 },
            { name: itaName(f), status: 'COMPLETED', share: 1, uhd: false, minutesAgo: 60 * 24 * 12 },
          ].map(({ name, status, share, uhd, minutesAgo: created }) => {
            writeFileSync(watch(name), '');
            const size = BigInt(Math.round(f.gb * share * GB));
            return prisma.upload.create({
              data: {
                filename: name,
                filepath: watch(name),
                size,
                status,
                mediaInfo: media({ ...f, uhd, hdr: uhd, original: f.lang, italian: !uhd, title: f.title }),
                hasItalianAudio: !uhd,
                hasItalianSubtitles: !uhd,
                createdAt: ago(created),
                holdMessage: status === 'MERGED' ? `Merged into ${fileOf(f)}` : null,
                ...(status === 'COMPLETED'
                  ? { serverId: beta.id, progress: 100, progressBytes: size, startedAt: ago(created - 20), completedAt: ago(created - 40) }
                  : {}),
              },
            });
          })
        )
      : null;
    // Deleted: the two uploads are gone (removed from the history); their paths stay on the pair.
    // Its merged file is still in the watch folder, uploaded: the clips at the points of its
    // report come from it alone (issue #149)
    if (!kept) writeFileSync(watch(fileOf(f)), '');
    await prisma.mergePair.create({
      data: {
        ...(kept ? {} : { id: 'demo-merged', report: JSON.stringify(videoOffsetReport(watch(uhdName(f)), watch(itaName(f)))) }),
        uploadAId: inputs?.[0].id ?? `demo-merged-${f.year}-a`,
        uploadBId: inputs?.[1].id ?? `demo-merged-${f.year}-b`,
        fileA: watch(uhdName(f)),
        fileB: watch(itaName(f)),
        originalLanguage: f.lang.slice(0, 2),
        status: 'MERGED',
        dyadrrVersion: '0.21.1',
        outputPath: watch(fileOf(f)),
        outputUploadId: upload?.id ?? null,
        inputsAfter,
        fileADeletedAt: kept ? null : ago(minutesAgo),
        fileBDeletedAt: kept ? null : ago(minutesAgo),
        mergedAt: ago(minutesAgo),
        startedAt: ago(minutesAgo + 40),
        completedAt: ago(minutesAgo + 25),
      },
    });
  }

  // A pair whose offset comes from the video (issue #138): the two English tracks disagree by
  // up to 117 ms in some stretches, the scene cuts of the two videos are at a constant 78 frames.
  // Eligible with MERGE_VIDEO_CHECK=merge, the merge at the video's offset still to confirm
  const grigia = { title: 'Lanterna Grigia', year: 2009, minutes: 112 };
  const grigiaUhdName = `${grigia.title} (${grigia.year}) 2160p.mkv`;
  const grigiaItaName = `${grigia.title} (${grigia.year}) ITA.mkv`;
  const grigiaUhd = await prisma.upload.create({
    data: {
      filename: grigiaUhdName,
      filepath: watch(grigiaUhdName),
      size: BigInt(Math.round(66.1 * GB)),
      mediaInfo: media({ ...grigia, uhd: true, hdr: true, original: 'eng', italian: false, title: grigia.title }),
      status: 'HELD',
      holdKind: 'NO_ITALIAN',
      holdMessage: 'No Italian audio: it may be the better video of a merge',
      createdAt: ago(95),
    },
  });
  const grigiaIta = await prisma.upload.create({
    data: {
      filename: grigiaItaName,
      filepath: watch(grigiaItaName),
      size: BigInt(Math.round(29.4 * GB)),
      mediaInfo: media({ ...grigia, original: 'eng', title: grigia.title }),
      hasItalianAudio: true,
      hasItalianSubtitles: true,
      status: 'HELD',
      holdKind: 'TWIN',
      holdMessage: `Twin found: ${grigiaUhdName}`,
      createdAt: ago(90),
    },
  });
  await prisma.mergePair.create({
    data: {
      id: 'demo-video-offset',
      uploadAId: grigiaUhd.id,
      uploadBId: grigiaIta.id,
      fileA: grigiaUhd.filepath,
      fileB: grigiaIta.filepath,
      originalLanguage: 'en',
      status: 'ELIGIBLE',
      dyadrrVersion: '0.41.0',
      report: JSON.stringify(videoOffsetReport(grigiaUhd.filepath, grigiaIta.filepath)),
      startedAt: ago(40),
      completedAt: ago(21),
    },
  });

  // Held and not paired yet: its twin seeds on another machine, in a search-only client (issue #85)
  const mercanteUhdName = `${mercante.title.replace(/ /g, '.')}.${mercante.year}.2160p.UHD.BluRay.HEVC-EXAMPLE.mkv`;
  const twin = REMOTE_TWIN_DEMO;
  await prisma.upload.create({
    data: {
      filename: mercanteUhdName,
      filepath: watch(mercanteUhdName),
      size: BigInt(Math.round(71.2 * GB)),
      mediaInfo: media({ ...mercante, uhd: true, hdr: true, original: 'jpn', italian: false, title: mercante.title }),
      status: 'HELD',
      holdKind: 'NO_ITALIAN',
      holdMessage: `No Italian audio: kept as the better video of a merge. Its twin may be the file "${twin.file}" (with Italian audio, ${(twin.size / GB).toFixed(1)} GB), seeding as "${twin.torrent}" in Host B, on another machine: it can be fetched to pair it (Fetch twin…) (TMDB: ${mercante.title} (${mercante.year}))`,
      holdTwin: JSON.stringify({
        clientId: hostB.id,
        clientName: 'Host B',
        hash: createHash('sha1').update('wayfinderr-demo-twin').digest('hex'),
        torrent: twin.torrent,
        filename: `${twin.torrent}/${twin.file}`,
        path: `/srv/torrents/films/${twin.torrent}/${twin.file}`,
        size: String(twin.size),
        hasItalianAudio: true,
        fetchable: true,
        reason: null,
      }),
      createdAt: ago(20),
    },
  });

  // Two rips of one film held and not paired yet, named by the ripper ("(2)" for the second):
  // the pairing dialog proposes "<film> 2160p" and "<film> ITA" (issue #112). Their files are
  // on the disk (empty), so that they can be paired
  const veleUhdName = fileOf(vele);
  const veleItaName = `${vele.title} (${vele.year}) (2).mkv`;
  for (const name of [veleUhdName, veleItaName]) writeFileSync(watch(name), '');
  const veleUhd = await prisma.upload.create({
    data: {
      filename: veleUhdName,
      filepath: watch(veleUhdName),
      size: BigInt(Math.round(66.2 * GB)),
      mediaInfo: media({ ...vele, uhd: true, hdr: true, original: 'eng', italian: false, title: vele.title }),
      status: 'HELD',
      holdKind: 'NO_ITALIAN',
      holdMessage: `No Italian audio: kept as the better video of a merge. Its twin may be the file "${veleItaName}"`,
      createdAt: ago(35),
    },
  });
  await prisma.upload.create({
    data: {
      filename: veleItaName,
      filepath: watch(veleItaName),
      size: BigInt(Math.round(vele.gb * GB)),
      mediaInfo: media({ ...vele, uhd: false, hdr: false, original: 'eng', title: vele.title }),
      hasItalianAudio: true,
      hasItalianSubtitles: true,
      status: 'HELD',
      holdKind: 'TWIN',
      holdMessage: `Twin found: ${veleUhd.filename}`,
      createdAt: ago(25),
    },
  });

  // Rips: done (their uploads above), one waiting for a choice, one skipped by a rule
  const rip = (f: (typeof films)[number], data: Record<string, unknown>) =>
    prisma.rip.create({
      data: {
        sourcePath: `${torrentOf(f)}/${torrentOf(f)}.iso`,
        sourceType: 'ISO',
        downloadName: torrentOf(f),
        tmdbId: 900000 + f.year,
        title: f.title,
        originalTitle: f.title,
        originalLanguage: ({ eng: 'en', fra: 'fr', ita: 'it', deu: 'de', spa: 'es', jpn: 'ja' } as Record<string, string>)[f.lang],
        year: f.year,
        discName: f.title.toUpperCase().replace(/ /g, '_'),
        ...data,
      },
    });
  const titles = (f: (typeof films)[number]) =>
    JSON.stringify([
      { index: 0, name: f.title, durationSec: f.minutes * 60, sizeBytes: Math.round(f.gb * GB), chapters: 24, streams: [
        { type: 'video', forced: false, commentary: false },
        { type: 'audio', lang: 'ita', langName: 'Italian', codec: 'DD', channels: 6, forced: false, commentary: false },
        { type: 'audio', lang: f.lang, codec: 'DTS-HD MA', channels: 8, forced: false, commentary: false },
        { type: 'subtitle', lang: 'ita', forced: false, commentary: false },
      ] },
      { index: 1, name: `${f.title} (extended)`, durationSec: f.minutes * 60 + 780, sizeBytes: Math.round((f.gb + 3.1) * GB), chapters: 26, streams: [
        { type: 'video', forced: false, commentary: false },
        { type: 'audio', lang: 'ita', langName: 'Italian', codec: 'DD', channels: 6, forced: false, commentary: false },
        { type: 'audio', lang: f.lang, codec: 'DTS-HD MA', channels: 8, forced: false, commentary: false },
      ] },
      { index: 2, name: 'Extras', durationSec: 1260, sizeBytes: Math.round(2.4 * GB), chapters: 4, streams: [{ type: 'video', forced: false, commentary: false }] },
    ]);
  await rip(orbita, { status: 'DONE', titles: titles(orbita), titleIndex: 0, progress: 100, outputFile: orbitaUpload.filepath, startedAt: ago(110), completedAt: ago(75) });
  // Its version disagrees with the plan's (below): the rename waits for a choice
  await rip(aurora, { status: 'DONE', titles: titles(aurora), titleIndex: 1, progress: 100, outputFile: watch(fileOf(aurora)), startedAt: ago(520), completedAt: ago(470), version: 'Extended' });
  await rip(faro, { status: 'DONE', titles: titles(faro), titleIndex: 0, progress: 100, outputFile: watch(fileOf(faro)), startedAt: ago(30), completedAt: ago(3), version: "Director's Cut" });
  await rip(vele, { status: 'DONE', titles: titles(vele), titleIndex: 0, progress: 100, outputFile: veleUhd.filepath, startedAt: ago(80), completedAt: ago(35) });
  // Shown as ripping by the screenshots (fixtures.mjs)
  await rip(sabbia, { status: 'DONE', titles: titles(sabbia), titleIndex: 0, progress: 100, startedAt: ago(12), completedAt: ago(1) });
  await rip(mercante, {
    status: 'NEEDS_ATTENTION',
    titles: titles(mercante),
    reason: 'Two long titles with Italian audio: choose the film’s one',
    // A version typed by hand (Other…)
    version: 'US Version',
  });
  await prisma.rip.create({
    data: {
      sourcePath: 'Serie TV/Demo.Series.S01.COMPLETE.BluRay-EXAMPLE/DISC_1/BDMV',
      sourceType: 'BDMV',
      downloadName: 'Serie TV',
      status: 'SKIPPED',
      reason: 'Excluded by the rule “Serie TV/”',
    },
  });

  // The file of the last rip, still waiting for its upload
  await prisma.upload.create({
    data: {
      filename: fileOf(faro),
      filepath: watch(fileOf(faro)),
      size: BigInt(Math.round(faro.gb * GB)),
      mediaInfo: media({ ...faro, original: 'ita', title: faro.title }),
      hasItalianAudio: true,
      hasItalianSubtitles: true,
      serverId: alpha.id,
      status: 'CANCELLED',
      createdAt: ago(3),
    },
  });

  // .torrent files sent by the plan, with the film's version
  const versions = ['', 'Extended', 'Theatrical'];
  for (const [i, f] of [orbita, lago, aurora].entries()) {
    await prisma.sourceTorrent.create({
      data: {
        infoHash: hash(i + 1),
        name: torrentOf(f),
        fileName: `${torrentOf(f)}.torrent`,
        data: Buffer.from('d4:infod4:name4:demoee'),
        size: BigInt(Math.round(f.gb * GB)),
        tracker: 'tracker.example.invalid',
        tmdbId: 900000 + f.year,
        label: i === 1 ? 'audio ITA' : null,
        version: versions[i],
        origin: 'plan',
        attachedAt: i === 1 ? null : ago(75),
      },
    });
  }

  // The files not uploaded yet are on the disk (empty), so that they can be downloaded (issue #142)
  for (const upload of await prisma.upload.findMany({ where: { status: { notIn: ['COMPLETED', 'MERGED'] } } })) {
    if (upload.filepath.startsWith(watch(''))) writeFileSync(upload.filepath, '', { flag: 'a' });
  }

  await seedPublish();

  console.log('Demo data seeded');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
