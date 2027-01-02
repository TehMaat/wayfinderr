/**
 * What the screenshots show that the demo backend cannot have: the space of servers
 * that do not exist, the disks of a typical install, an upload and a rip running,
 * the MakeMKV and Dyadrr runners online. Everything else is the real API answer.
 *
 * Every name here is made up (see seed.ts).
 */

import { execFileSync } from 'node:child_process';

const GB = 1024 ** 3;
const TB = 1024 * GB;
const bytes = (n) => String(Math.round(n));

// The temporary folders of the demo, shown as the Docker install's folders
let folders = [];
export const configure = ({ tmp }) => {
  folders = [
    [`${tmp}/watch`, '/makemkv-output'],
    [`${tmp}/downloads`, '/downloads'],
    [`${tmp}/data`, '/app/data'],
  ];
};
const withDockerPaths = (json) => {
  let text = JSON.stringify(json);
  for (const [from, to] of folders) text = text.split(from).join(to);
  return JSON.parse(text);
};

// Server space by name: free and total
const space = {
  'Seedbox Alpha': { free: 1.21 * TB, total: 4 * TB, source: 'api' },
  'Seedbox Beta': { free: 612 * GB, total: 2 * TB, source: 'quota' },
  'Home NAS': { free: 3.4 * TB, total: 8 * TB, source: 'disk' },
};

// The upload shown as running, and the rip shown as ripping
const RUNNING_UPLOAD = 'Il Guardiano del Faro Spento (2021).mkv';
const RUNNING_RIP = 'Sabbia.e.Rame.2012.1080p.BluRay.AVC-DEMO';

const runningUpload = (upload) =>
  upload.filename === RUNNING_UPLOAD
    ? {
        ...upload,
        status: 'UPLOADING',
        progress: 63,
        progressBytes: bytes(Number(upload.size) * 0.63),
        startedAt: new Date(Date.now() - 9 * 60_000).toISOString(),
      }
    : upload;

/**
 * WebSocket messages for the running upload: two progress updates a second apart,
 * so the dashboard shows a speed and an ETA
 */
export const liveMessages = async (api) => {
  const { uploads } = await api('/api/uploads?limit=100');
  const upload = uploads.find((u) => u.filename === RUNNING_UPLOAD);
  if (!upload) return [];
  const start = Number(upload.size) * 0.63;
  const message = (bytes) => JSON.stringify({ type: 'progress', uploadId: upload.id, progress: 63, bytes });
  return [
    { after: 0, data: message(Math.round(start)) },
    { after: 1000, data: message(Math.round(start + 41.7 * 1024 ** 2)) },
  ];
};

/** A fixed answer for a request, or undefined to ask the backend */
/** The nightly check of the missing films (issue #205): it ran six hours ago, nothing missing to set up. */
const publishCheck = () => ({
  running: false,
  lastRunAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
  lastResult: '',
  lastError: '',
  nextRunAt: null,
  phase: '',
  done: 0,
  total: 0,
});

/** The searches on Prowlarr (issue #206): the last one 28 minutes ago. */
const publishSearch = () => ({
  running: false,
  lastRunAt: new Date(Date.now() - 28 * 60_000).toISOString(),
  lastResult: '48 films searched, 4 in a better version than yours, 6 of the release plan',
  lastError: '',
  nextRunAt: new Date(Date.now() + 20 * 3600_000).toISOString(),
  done: 0,
  total: 0,
  recheck: '7d',
  searching: [],
});

const WEB_DOUBT = 'The name says WEB-DL, but the file has the signs of a disc: MakeMKV, DTS-HD MA, PGS';
const TRACKER = 'https://tracker.example.invalid';
const hours = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const best = (resolution, type, better, extra = {}) => ({
  film: '',
  resolution,
  type,
  name: '',
  indexer: 'Indexer One',
  url: 'https://indexer.example.invalid/details/1',
  seeders: 21,
  results: 12,
  checkedAt: hours(0.5),
  mine: '',
  mineType: '',
  better,
  ...extra,
});
const torrent = (position, name, label, size, extra = {}) => ({
  position,
  infoHash: String(position).repeat(40),
  name,
  fileName: `${name}.torrent`,
  size: size * GB,
  label,
  missing: false,
  sentClientId: 'client-local',
  sentClientName: 'qBittorrent',
  sentAt: hours(5),
  downloads: [],
  rip: null,
  upload: null,
  ...extra,
});
const film = (id, title, year, status, extra = {}) => ({
  id,
  tmdbId: 900900 + Number(id.replace(/\D/g, '')),
  imdbId: 0,
  title,
  originalTitle: title,
  releaseDate: `${year}-04-12`,
  posterPath: '',
  status,
  source: '',
  sourceTitle: '',
  note: '',
  releaseId: null,
  version: null,
  mergePlanId: null,
  webDl: false,
  dv: false,
  createdAt: hours(240),
  doneAt: null,
  downloadedAt: null,
  torrents: [],
  released: true,
  best: null,
  searching: false,
  uploads: [],
  others: [],
  trackerUrl: `${TRACKER}/torrents?tmdbId=900900`,
  merge: null,
  web: null,
  suggestedVersion: '',
  ...extra,
});

/** The release plan of the demo: two films in progress (a merge and one source), three to do, two done, one dropped. */
const planFixture = () => ({
  enabled: true,
  disabledReason: '',
  searchEnabled: true,
  searchDisabledReason: '',
  mergeEnabled: true,
  search: publishSearch(),
  tracker: { readAt: hours(0.2), error: '', errorAt: null, uploads: 48 },
  downloads: { readAt: hours(0.01), problems: [] },
  send: { clientId: 'client-local', category: 'plan', tags: [], savePath: '', always: false },
  entries: [
    film('p1', 'Lantern Bay', 2019, 'doing', {
      version: 'Extended',
      note: 'Italian audio from the 2011 DVD, forced subtitles from the Blu-ray',
      best: best('1080p', 'Remux', true, { name: 'Lantern.Bay.2019.Extended.Cut.1080p.BluRay.REMUX.AVC-EXAMPLE' }),
      torrents: [
        torrent(1, 'Lantern.Bay.2019.Extended.Cut.1080p.BluRay.REMUX-EXAMPLE', 'video', 31.2, {
          downloads: [{ clientId: 'client-local', clientName: 'qBittorrent', state: 'downloading', progress: 0.37, speed: 2.1 * 1024 ** 2 }],
        }),
        torrent(2, 'Lantern.Bay.2019.DVD9.ITA-OLDIES', 'ITA', 7.9, {
          downloads: [{ clientId: 'client-local', clientName: 'qBittorrent', state: 'uploading', progress: 1, speed: 0 }],
          rip: { id: 'rip-1', status: 'DONE', progress: 100, reason: null },
        }),
      ],
      mergePlanId: 'mp-1',
      merge: { id: 'mp-1', status: 'WAITING', message: null, arrived: [false, true], pair: null, output: null, error: null },
    }),
    film('p2', 'Copper Lighthouse', 2016, 'downloaded', {
      source: 'saga',
      sourceTitle: 'Lighthouse Collection',
      best: best('2160p', 'Remux', false),
      torrents: [
        torrent(1, 'Copper.Lighthouse.2016.COMPLETE.UHD.BLURAY-EXAMPLE', 'video', 58.2, {
          downloads: [{ clientId: 'client-local', clientName: 'qBittorrent', state: 'uploading', progress: 1, speed: 0 }],
          rip: { id: 'rip-2', status: 'RIPPING', progress: 42, reason: null },
        }),
      ],
    }),
    film('p3', 'Starfall: Courier II', 2021, 'todo', {
      // Its id in the Starfall Collection of the missing films: there its "To the plan" is greyed out (issue #215)
      tmdbId: 900102,
      source: 'saga',
      sourceTitle: 'Starfall Collection',
      best: best('2160p', 'Remux', true, { name: 'Starfall.Courier.II.2021.2160p.UHD.BluRay.REMUX.HDR.HEVC-EXAMPLE' }),
      others: [{ id: 7003, name: 'Starfall.Courier.II.2021.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-EXAMPLE', url: `${TRACKER}/torrents/7003`, quality: '2160p Remux', mine: false }],
      createdAt: hours(20),
    }),
    film('p4', 'Iron Tide: Low Water', 2019, 'todo', {
      source: 'saga',
      sourceTitle: 'Iron Tide Collection',
      suggestedVersion: "Director's Cut",
      best: best('2160p', 'WEB-DL', true, { name: "Iron.Tide.Low.Water.2019.Directors.Cut.2160p.WEB-DL.DV-EXAMPLE" }),
      createdAt: hours(30),
    }),
    // Made from a WEB-DL (issue #237): one arrived and waits for the user, one still to arrive
    film('p9', 'Il Faro Spento', 2021, 'doing', {
      webDl: true,
      best: best('1080p', 'WEB-DL', true),
      web: { id: 'web-1', filename: 'Il Faro Spento_2021.Amazon.mkv', status: 'PAUSED', progress: 0, server: null, service: 'Amazon', message: WEB_DOUBT, toJoin: false, join: null },
      createdAt: hours(18),
    }),
    film('p5', 'The Long Thaw', 2027, 'todo', {
      webDl: true,
      releaseDate: '2027-02-12',
      released: false,
      source: 'list',
      sourceTitle: 'Long winters',
      createdAt: hours(40),
    }),
    film('p6', 'Harbor Bells', 2017, 'done', {
      doneAt: hours(72),
      releaseId: 7311,
      // Ripped and uploaded here: the card links to both (issue #212)
      torrents: [
        torrent(1, 'Harbor.Bells.2017.COMPLETE.UHD.BLURAY-EXAMPLE', 'video', 61.4, {
          rip: { id: 'rip-3', status: 'DONE', progress: 100, reason: null },
          upload: { id: 'upload-3', filename: 'Harbor.Bells.2017.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-NOVALUX.mkv', status: 'COMPLETED', progress: 100, server: 'Seedbox A' },
        }),
      ],
      best: best('2160p', 'Remux', false),
      uploads: [{ id: 7311, name: 'Harbor.Bells.2017.2160p.UHD.BluRay.REMUX.HDR.HEVC.ITA.ENG-NOVALUX', url: `${TRACKER}/torrents/7311`, quality: '2160p Remux · ITA ENG' }],
    }),
    film('p7', 'Paper Comet', 2020, 'done', {
      doneAt: hours(200),
      releaseId: 7299,
      best: best('1080p', 'Remux', false),
      uploads: [{ id: 7299, name: 'Paper.Comet.2020.1080p.BluRay.REMUX.AVC.ITA.ENG-NOVALUX', url: `${TRACKER}/torrents/7299`, quality: '1080p Remux · ITA ENG' }],
    }),
    film('p8', 'Northern Signal', 2018, 'dropped', { note: 'No Italian track anywhere' }),
  ],
});

/** The films to improve: four in a better version, one of them in the plan already. */
const improveFixture = () => {
  const row = (title, year, mine, mineType, resolution, type, indexer, seeders, plan = null) => ({
    ...best(resolution, type, true, { indexer, seeders, film: `tmdb:${year}` }),
    mine,
    mineType,
    tmdbId: 901000 + year,
    imdbId: 0,
    title,
    year: String(year),
    upload: { id: 7000 + year, name: `${title.replace(/ /g, '.')}.${year}.${mine.replace(' ', '.')}-NOVALUX`, detailsLink: `${TRACKER}/torrents/${7000 + year}` },
    plan,
    done: false,
  });
  return {
    enabled: true,
    search: publishSearch(),
    tracker: { readAt: hours(0.2), error: '' },
    ladder: '2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL',
    films: [
      row('Quiet Meridian', 2017, '1080p WEB-DL', 'WEB-DL', '2160p', 'Remux', 'Indexer One', 41),
      row('Velvet Static', 2020, '2160p WEB-DL', 'WEB-DL', '1080p', 'Remux', 'Indexer Two', 17),
      row('Glass Orchard', 2019, '1080p Remux', 'Remux', '2160p', 'Remux', 'Indexer One', 26, { id: 'p9', status: 'todo' }),
      row('Cinder Bridge', 2018, '1080p Encode', 'Encode', '1080p', 'Remux', 'Indexer Three', 8),
    ],
    counts: { best: 41, notFound: 2, top: 5 },
  };
};

/** The clients the sources can go to, with their free space. */
const planClientsFixture = () => ({
  clients: [
    { id: 'client-local', name: 'qBittorrent', searchOnly: false, localRelease: true, category: 'rip', free: 1.8 * TB },
    { id: 'client-host-b', name: 'Host B', searchOnly: true, localRelease: false, category: null, free: null },
  ],
  defaults: { clientId: 'client-local', category: 'plan', tags: ['plan'], savePath: '', always: false },
});

/** The full discs of a film, found four minutes ago. */
const discsFixture = () => {
  const disc = (n, title, indexer, size, seeders, resolution, loadable = true) => ({
    id: `disc${n}`,
    title,
    indexer,
    url: `https://indexer.example.invalid/details/${n}`,
    size: size * GB,
    seeders,
    resolution,
    quality: `${resolution} Full Disc`,
    loadable,
  });
  return {
    searching: false,
    checkedAt: hours(4 / 60),
    error: '',
    discs: [
      disc(1, 'Iron.Tide.Low.Water.2019.COMPLETE.UHD.BLURAY-EXAMPLE', 'Indexer One', 88.4, 21, '2160p'),
      disc(2, 'Iron.Tide.Low.Water.2019.2160p.UHD.BluRay.HEVC.DTS-HD.MA-EXAMPLE', 'Indexer Two', 61.0, 9, '2160p'),
      disc(3, 'Iron.Tide.Low.Water.2019.BD50.1080p.AVC-EXAMPLE', 'Indexer One', 44.7, 32, '1080p'),
      disc(4, 'Iron.Tide.Low.Water.2019.ITA.BD25-EXAMPLE', 'Indexer Three', 23.1, 5, '1080p'),
      disc(5, 'Iron.Tide.Low.Water.2019.COMPLETE.BLURAY-EXAMPLE', 'Indexer Two', 45.2, 2, '1080p', false),
    ],
  };
};

/** A film looked up before adding it. */
const lookupFixture = () => ({
  movie: { tmdbId: 900901, imdbId: 0, title: 'Lantern Bay', originalTitle: 'Lantern Bay', releaseDate: '2019-04-12', posterPath: '' },
  inPlan: null,
  best: best('1080p', 'Remux', true),
  uploads: [],
});

/** The series of the plan (issues #243 and #244): three followed, one in packs, one found in the folder, one ignored. */
const seriesFixture = () => {
  const show = (tmdbId, title, year) => ({ tmdbId, title, originalTitle: title, year });
  const episodes = (service, titles, states, messages = {}) =>
    titles.map((title, i) => {
      const state = states[i];
      const arrived = state !== 'missing' && state !== 'upcoming';
      return {
        episode: i + 1,
        title,
        airDate: `2031-0${1 + Math.floor(i / 4)}-${String(3 + (i % 4) * 7).padStart(2, '0')}`,
        state,
        message: messages[i + 1] ?? '',
        fileId: arrived ? `file-${service}-${i}` : null,
        filename: arrived ? `Episode ${i + 1}.mkv` : '',
        service: arrived ? service : '',
        upload: arrived ? { id: `episode-${service}-${i}`, status: 'COMPLETED', progress: 100, releaseStatus: null, releaseName: null } : null,
        join: null,
      };
    });
  // A season one by one, but for what is said otherwise
  const season = (n, service, list, over = {}) => ({ season: n, ownMethod: null, chosen: 'single', method: 'single', ownDv: null, dv: false, listed: true, pack: null, waitsFor: [], services: [service], episodes: list, ...over });
  const packed = (titles, id) => episodes('NF', titles, titles.map(() => 'released')).map((e) => ({ ...e, upload: { ...e.upload, id } }));
  const file = (filename, code, service) => ({ id: filename, filename, code, service, createdAt: hours(1) });
  return {
    series: [
      {
        id: 'series-1',
        ...show(900911, 'La Costa Lunga', '2029'),
        after: null,
        method: null,
        dv: false,
        createdAt: hours(960),
        seasons: [
          season(
            2,
            'NF',
            episodes(
              'NF',
              ['Ritorno', 'La secca', 'Il molo', 'Nebbia', 'Il relitto', 'Tre luci', 'La mareggiata', 'Terraferma'],
              ['released', 'released', 'uploaded', 'skipped', 'working', 'missing', 'upcoming', 'upcoming'],
              { 4: 'No Italian audio or subtitles found' }
            )
          ),
        ],
      },
      {
        id: 'series-2',
        ...show(900912, 'Squadra F.A.R.O.', '2030'),
        after: 'pause',
        method: null,
        dv: false,
        createdAt: hours(144),
        seasons: [
          season(
            1,
            'DSNP',
            episodes('DSNP', ['Pilota', 'La sirena', 'Codice blu', 'Alta tensione', 'Il faro cieco', 'Ultima chiamata'], ['uploaded', 'paused', 'paused', 'missing', 'upcoming', 'upcoming'], {
              2: 'The episode is ready: it waits for you',
              3: 'The episode is ready: it waits for you',
            })
          ),
        ],
      },
      {
        id: 'series-3',
        ...show(900915, 'Vento di Cava', '2029'),
        after: null,
        method: 'pack',
        dv: false,
        createdAt: hours(90),
        seasons: [
          season(1, 'NF', packed(['La cava', 'Polvere', 'Il turno di notte', 'Marmo'], 'pack-1'), {
            chosen: 'pack',
            method: 'pack',
            pack: {
              state: 'released',
              message: '',
              files: 4,
              upload: { id: 'pack-1', status: 'COMPLETED', progress: 100, releaseStatus: 'DONE', releaseName: 'Vento.di.Cava.S01.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG' },
            },
          }),
          season(
            2,
            'NF',
            episodes('NF', ['Il ritorno', 'La frana', 'Pietra viva', 'Il carico', 'Sotto il ponte', 'Vento forte'], ['waiting', 'waiting', 'waiting', 'missing', 'waiting', 'upcoming']).map((e) => ({ ...e, upload: null })),
            { chosen: 'pack', method: 'pack', waitsFor: [4, 6] }
          ),
        ],
      },
    ],
    found: [
      {
        key: 'ilfarospento',
        title: 'Il Faro Spento',
        tmdb: show(900913, 'Il Faro Spento', '2031'),
        files: [file('Il Faro Spento_S01E01_Nebbia.Amazon.mkv', 'S01E01', 'AMZN'), file('Il Faro Spento_S01E02_Marea.Amazon.mkv', 'S01E02', 'AMZN')],
      },
    ],
    ignored: [{ key: 'orbitabassa', title: 'Orbita Bassa', tmdb: show(900914, 'Orbita Bassa', '2028'), files: [] }],
    unread: [],
    template: '{serie}_{SxxExx}_{episodio}.{servizio}',
    after: 'upload',
    method: 'single',
    folder: { path: '/series', error: '' },
    disabled: '',
    joinDisabled: '',
  };
};

/** A series whose two versions of each episode are joined for Dolby Vision 8.1 (issue #238), alone on the page. */
const doviFixture = () => {
  const join = (status, over = {}) => ({ status, phase: null, progress: null, code: '', message: '', warnings: [], since: ago(37), job: 'dovi-job', ...over });
  const poor = [{ code: 'DOVI_POOR_RPU', message: 'the Dolby Vision has only L1 metadata' }];
  const upload = (n, status, releaseStatus, progress = 100) => ({ id: `dovi-${n}`, status, progress, releaseStatus, releaseName: null });
  const episode = (n, title, state, over = {}) => ({
    episode: n,
    title,
    airDate: `2031-0${1 + Math.floor((n - 1) / 4)}-${String(3 + ((n - 1) % 4) * 7).padStart(2, '0')}`,
    state,
    message: '',
    fileId: state === 'upcoming' ? null : `dovi-file-${n}`,
    filename: state === 'upcoming' ? '' : `Nove Maree_S01E0${n}_${title}.Netflix${over.join?.status === 'JOINED' ? ' - DV 8.1' : '_1'}.mkv`,
    service: state === 'upcoming' ? '' : 'NF',
    upload: null,
    join: null,
    ...over,
  });
  return {
    ...seriesFixture(),
    series: [
      {
        id: 'series-4',
        tmdbId: 900916,
        title: 'Nove Maree',
        originalTitle: 'Nove Maree',
        year: '2031',
        after: null,
        method: null,
        dv: true,
        createdAt: hours(70),
        seasons: [
          {
            season: 1,
            ownMethod: null,
            chosen: 'single',
            method: 'single',
            ownDv: null,
            dv: true,
            listed: true,
            pack: null,
            waitsFor: [],
            services: ['NF'],
            episodes: [
              episode(1, 'Bassa marea', 'released', { upload: upload(1, 'COMPLETED', 'DONE'), join: join('JOINED') }),
              episode(2, 'La boa', 'uploaded', { upload: upload(2, 'COMPLETED', null), join: join('JOINED', { warnings: poor }) }),
              episode(3, 'Corrente', 'joining', { join: join('JOINING', { phase: 'inject', progress: 42 }) }),
              episode(4, 'Il fondale', 'unjoined', { message: 'the offset changes along the video', join: join('REFUSED', { code: 'DOVI_FRAMES_DIFFER', message: 'the offset changes along the video' }) }),
              episode(5, 'Alta marea', 'half', { message: 'Only its Dolby Vision version is here: it waits for the HDR10 one' }),
              episode(6, 'La risacca', 'upcoming'),
            ],
          },
        ],
      },
    ],
    found: [],
    ignored: [],
  };
};

/** The id of its server, known once the servers are read */
let alphaId = '';

/** The upload of a season pack (issue #244), released on the tracker. */
const packFixture = () => {
  const name = (code) => `Vento.di.Cava.${code}.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`;
  const pack = [2.41, 2.26, 2.38, 2.52].map((gb, i) => ({ name: `${name(`S01E0${i + 1}`)}.mkv`, size: Math.round(gb * GB), code: `S01E0${i + 1}`, italian: true }));
  const size = String(pack.reduce((sum, f) => sum + f.size, 0));
  const audio = (index, language, title, isDefault) => ({ index, codec: 'eac3', language, channels: 6, channelLayout: '5.1(side)', sampleRate: 48000, bitrate: 640000, title, isDefault });
  const subtitle = (index, language, title, isForced) => ({ index, codec: 'subrip', language, title, isDefault: false, isForced });
  return {
    id: 'pack-1',
    filename: 'Vento di Cava S01',
    filepath: '/series/Vento di Cava_S01E01_La cava.Netflix.mkv',
    size,
    status: 'COMPLETED',
    progress: 100,
    progressBytes: size,
    hasItalianAudio: true,
    hasItalianSubtitles: true,
    mediaInfo: JSON.stringify({
      container: { format: 'Matroska / WebM', title: null, duration: 3120, bitrate: 6900000, chapters: 0 },
      videoTracks: [{ index: 0, codec: 'h264', profile: 'High', width: 1920, height: 1080, frameRate: 25, bitrate: 6000000 }],
      audioTracks: [audio(1, 'ita', 'Italiano', true), audio(2, 'eng', 'Original', false)],
      subtitles: [subtitle(3, 'ita', 'Forced', true), subtitle(4, 'ita', 'Italiano', false), subtitle(5, 'eng', 'English', false)],
      hasItalianAudio: true,
      hasItalianSubtitles: true,
    }),
    serverId: alphaId,
    server: { id: alphaId, name: 'Seedbox Alpha' },
    localClientId: null,
    localClient: null,
    currentRetryCount: 0,
    startedAt: hours(30),
    completedAt: hours(29.8),
    error: null,
    torrentStatus: null,
    torrentClientId: null,
    torrentHash: null,
    torrentName: null,
    torrentScore: null,
    torrentMessage: null,
    torrentTracker: null,
    torrentFileName: null,
    remotePath: `/home/demo/downloads/qbittorrent/${name('S01')}`,
    remoteFound: true,
    releaseStatus: 'DONE',
    releaseName: name('S01'),
    releasePrompt: null,
    releaseMessage: 'Uploaded to the tracker, seeding',
    releaseStartedAt: hours(29.8),
    releaseCompletedAt: hours(29.7),
    releaseTracker: 'DEMO',
    releaseTorrentName: `${name('S01')}.torrent`,
    releaseTorrentPath: null,
    releaseTorrentHash: 'c4f1d0a97b3e5268c4f1d0a97b3e5268c4f1d0a9',
    tmdbId: 900915,
    series: true,
    holdKind: null,
    holdMessage: null,
    version: null,
    pack,
    localFile: false,
    createdAt: hours(30.1),
    updatedAt: hours(29.7),
  };
};

/** The local release (issue #285): set up, with the films released here. */
const releaseFixture = () => ({
  destination: 'local',
  clients: [{ id: 'demo', name: 'qBittorrent', via: 'ITTUP' }],
  ittup: {
    available: true,
    seen: 3,
    alive: true,
    version: '1.14.0',
    options: {
      ...Object.fromEntries(['ITT_APIKEY', 'ITT_PID', 'TMDB_APIKEY', 'TVDB_APIKEY', 'PTSCREENS_KEY', 'IMGBB_KEY'].map((key) => [key, true])),
      ...Object.fromEntries(['LENSDUMP_KEY', 'FREE_IMAGE_KEY', 'ONLYIMAGE_KEY', 'PASSIMA_KEY', 'IMARIDE_KEY'].map((key) => [key, false])),
      NUMBER_OF_SCREENSHOTS: 4,
      ANON: false,
      CATEGORY_MOVIE: 'movie',
      CATEGORY_TV: 'tv',
      TAG: 'ADDED TORRENTS',
    },
    sharedTmdb: false,
    missing: [],
  },
});

const LOCAL_NAME = 'La.Cava.Grigia.2018.1080p.BluRay.AC3.ITA-DEMO';
/** A film released on this machine with ITTUP: on the tracker, but its torrent is not in the client. */
const localReleaseFixture = () => ({
  ...packFixture(),
  id: 'local-1',
  filename: 'La Cava Grigia (2018).mkv',
  filepath: '/data/rip/La Cava Grigia (2018).mkv',
  size: bytes(18.2 * GB),
  serverId: null,
  server: null,
  localClientId: 'demo',
  localClient: { id: 'demo', name: 'qBittorrent' },
  remotePath: `/data/seeding/${LOCAL_NAME}/${LOCAL_NAME}.mkv`,
  releaseName: `${LOCAL_NAME}.mkv`,
  releaseMessage: 'ITT: TORRENT UPLOADED SUCCESSFULLY.',
  releaseSeeding: 'MISSING',
  releaseTracker: 'ITT',
  releaseTorrentName: `${LOCAL_NAME}.mkv.torrent`,
  releaseLog: [
    "'TMDB TITLE'..... La Cava Grigia",
    "'TMDB ID'........ 900917",
    '[GENERATING IMAGES..] [HD ON]',
    '[STARTING IMAGE UPLOAD..]',
    'Done.',
    "[RESPONSE]-> 'ITT'.....TORRENT UPLOADED SUCCESSFULLY.",
    'Sending VIDEO torrents to the QBITTORRENT client ... Please wait',
    '<> qbittorrent failed to add the torrent',
    "Tracker 'ITT' Done.",
  ].join('\n'),
  tmdbId: 900917,
  series: false,
  pack: null,
  localFile: true,
});

/** The uploads of two WEB-DL films (issue #237): one in doubt, and one on its server whose service is asked. */
const webFixture = (id) => {
  const doubt = id === 'web-1';
  const filename = doubt ? 'Il Faro Spento_2021.Amazon.mkv' : 'La Baia Sommersa_2020.Faro Play.mkv';
  const track = (index, language, title, isDefault) => ({ index, codec: doubt ? 'dts' : 'eac3', profile: doubt ? 'DTS-HD MA' : null, language, channels: 6, channelLayout: '5.1(side)', sampleRate: 48000, bitrate: doubt ? 3900000 : 640000, title, isDefault });
  return {
    ...packFixture(),
    id,
    filename,
    filepath: `/makemkv-output/${filename}`,
    size: bytes((doubt ? 27.4 : 5.2) * GB),
    status: doubt ? 'PAUSED' : 'COMPLETED',
    holdMessage: doubt ? WEB_DOUBT : null,
    progress: doubt ? 0 : 100,
    mediaInfo: JSON.stringify({
      container: { format: 'Matroska / WebM', title: null, duration: 6540, bitrate: doubt ? 35900000 : 6800000, chapters: doubt ? 16 : 0 },
      videoTracks: [{ index: 0, codec: 'h264', profile: 'High', width: 1920, height: 1080, frameRate: 24, bitrate: doubt ? 24100000 : 6000000 }],
      audioTracks: [track(1, 'ita', 'Italiano', true), track(2, 'eng', 'Original', false)],
      subtitles: [{ index: 3, codec: doubt ? 'hdmv_pgs_subtitle' : 'subrip', language: 'ita', title: 'Forced', isDefault: false, isForced: true }],
      hasItalianAudio: true,
      hasItalianSubtitles: true,
    }),
    ...(doubt ? { serverId: null, server: null, startedAt: null, completedAt: null, remotePath: null, remoteFound: null } : { remotePath: `/home/demo/downloads/qbittorrent/${filename}` }),
    releaseStatus: doubt ? null : 'CONFIRM',
    releaseName: null,
    releaseMessage: doubt ? null : 'The release name lacks {servizio}: check it',
    releaseStartedAt: null,
    releaseCompletedAt: null,
    releaseTracker: null,
    releaseTorrentName: null,
    releaseTorrentHash: null,
    tmdbId: null,
    series: false,
    pack: null,
    web: doubt
      ? { title: 'Il Faro Spento', year: 2021, tmdbId: 900909, service: 'Amazon', tag: 'AMZN', signs: 'MakeMKV, DTS-HD MA, PGS', toJoin: false, join: null }
      : { title: 'La Baia Sommersa', year: 2020, tmdbId: 900910, service: 'Faro Play', tag: '', signs: '', toJoin: false, join: null },
    localFile: doubt,
  };
};

const DV5 = 'It is in Dolby Vision profile 5: where there is no Dolby Vision its colours are wrong. Wait for its HDR10 version, to join the two, or publish it as it is?';

/** A WEB-DL film in Dolby Vision profile 5, that asks what to do (issue #286). */
const dv5Upload = () => {
  const filename = 'Vetro Marino_2031.Netflix.mkv';
  const upload = webFixture('web-1');
  const media = JSON.parse(webFixture('web-2').mediaInfo);
  media.videoTracks = [{ index: 0, codec: 'hevc', profile: 'Main 10', width: 3840, height: 2160, frameRate: 24, bitrate: 15_200_000, hdr: 'Dolby Vision P5' }];
  return {
    ...upload,
    id: 'web-4',
    filename,
    filepath: `/data/webdl/${filename}`,
    size: bytes(12.6 * GB),
    holdMessage: DV5,
    mediaInfo: JSON.stringify(media),
    web: { title: 'Vetro Marino', year: 2031, tmdbId: 900918, service: 'Netflix', tag: 'NF', signs: '', toJoin: false, join: null, dv5: { problem: '' } },
  };
};

/** For their shots only: that film and a season, asked once for its episodes. */
export const withDv5 = async (route, url) => {
  if (route.request().method() !== 'GET') return false;
  if (url.pathname === '/api/uploads') {
    const response = await route.fetch();
    const json = patchResponse(url, await response.json());
    await route.fulfill({ response, json: { ...json, uploads: [dv5Upload(), ...json.uploads] } });
    return true;
  }
  if (url.pathname === '/api/publish/plan') {
    const { id, filename, holdMessage, web } = dv5Upload();
    const upload = { id, filename, status: 'PAUSED', progress: 0, server: null, service: web.service, message: holdMessage, toJoin: false, join: null, dv5: web.dv5 };
    await route.fulfill({ json: { ...planFixture(), entries: [film('p10', web.title, web.year, 'doing', { webDl: true, best: best('2160p', 'WEB-DL', true), web: upload, createdAt: hours(3) })] } });
    return true;
  }
  if (url.pathname !== '/api/publish/series') return false;
  const data = doviFixture();
  const [series] = data.series;
  const [season] = series.seasons;
  const asked = season.episodes.map((e) => ({ ...e, state: e.episode < 4 ? 'asked' : 'missing', message: '', join: null, upload: null, ...(e.episode < 4 ? {} : { fileId: null, filename: '', service: '' }) }));
  await route.fulfill({ json: { ...data, series: [{ ...series, dv: false, seasons: [{ ...season, dv: false, episodes: asked }] }] } });
  return true;
};

/** For their shots only: a series and a film joined for Dolby Vision 8.1 (issue #238). */
export const withJoins = async (route, url) => {
  if (route.request().method() !== 'GET') return false;
  if (url.pathname === '/api/publish/series') {
    await route.fulfill({ json: doviFixture() });
    return true;
  }
  if (url.pathname !== '/api/publish/plan') return false;
  const join = { status: 'JOINING', phase: 'inject', progress: 42, code: '', message: '', warnings: [], since: ago(37), job: 'dovi-job' };
  const web = { id: 'web-3', filename: 'Vetro Marino_2031.Netflix_2.mkv', status: 'PAUSED', progress: 0, server: null, service: 'Netflix', message: 'Being joined for Dolby Vision 8.1 with Vetro Marino_2031.Netflix_1.mkv', toJoin: true, join };
  await route.fulfill({ json: { ...planFixture(), entries: [film('p10', 'Vetro Marino', 2031, 'doing', { webDl: true, dv: true, best: best('2160p', 'WEB-DL', true), web, createdAt: hours(3) })] } });
  return true;
};

/** For their shots only: the Dolby Vision of a WEB-DL into the UHD of a disc (issue #272), on the Merge page and in the plan. */
export const withDiscDv = async (route, url) => {
  if (route.request().method() !== 'GET') return false;
  const at = (status, extra = {}) => ({ status, phase: null, progress: null, code: '', message: '', warnings: [], since: null, job: 'dovi-job', ...extra });
  const joining = at('JOINING', { phase: 'inject', progress: 42, since: ago(21) });
  const refused = at('REFUSED', { code: 'DOVI_FRAMING_DIFFERS', message: 'The two videos have different black bars' });
  const file = (id, filename, hdr, size, status = 'HELD', hasItalianAudio = true) => ({ id, filename, hdr, size: bytes(size * GB), status, hasItalianAudio });
  const FARO = [file('d1', 'Il Faro Spento (2021).mkv', 'HDR10', 61.8), file('w1', 'Il Faro Spento_2021.Amazon.mkv', 'Dolby Vision P5', 17.9, 'PAUSED')];
  const BAIA = [file('d2', 'La Baia Sommersa (2020).mkv', 'HDR10+', 54.2), file('w2', 'La Baia Sommersa_2020.Faro Play.mkv', 'Dolby Vision P8 + HDR10', 19.3, 'PAUSED')];
  const MOLO = file('d3', 'Il Molo Sud (2019).mkv', 'HDR10', 58.6);
  const side = (f) => ({ uploadId: f.id, filename: f.filename, status: f.status });
  const pair = (id, title, [base, dv], join, h) => ({ id, title, tmdbId: null, base: side(base), dv: side(dv), join, output: null, createdAt: hours(h) });
  const json = {
    '/api/merge/dv': () => [pair('dv1', 'Il Faro Spento (2021)', FARO, joining, 1), pair('dv2', 'La Baia Sommersa (2020)', BAIA, refused, 5)],
    '/api/merge/dv/candidates': () => ({ video: [MOLO, BAIA[0]], dv: [file('w3', 'Il Molo Sud_2019.Netflix.mkv', 'Dolby Vision P5', 15.4, 'PAUSED'), BAIA[1]], problem: '' }),
    '/api/publish/plan': () => {
      const entry = (id, title, year, h, disc) =>
        film(id, title, year, 'doing', { discDv: true, best: best('2160p', 'Full Disc', true), createdAt: hours(h), disc: { base: null, dv: null, pairId: null, join: null, output: null, ...disc } });
      return {
        ...planFixture(),
        entries: [
          entry('p20', 'Il Molo Sud', 2019, 1, { base: MOLO }),
          entry('p21', 'Il Faro Spento', 2021, 2, { base: FARO[0], dv: FARO[1], pairId: 'dv1', join: joining }),
          entry('p22', 'La Baia Sommersa', 2020, 3, { base: BAIA[0], dv: BAIA[1], pairId: 'dv2', join: refused }),
        ],
      };
    },
  }[url.pathname];
  if (!json) return false;
  await route.fulfill({ json: json() });
  return true;
};

const reportRow = (job, command, decision, files, h, code = '') => ({ job, command, decision, code, files, pairId: command === 'dovi' ? null : 'demo', dyadrr: '0.43.0', createdAt: hours(h) });
const REPORTS = [
  reportRow('r1', 'dovi', 'eligible', ['Vetro Marino_2031.Netflix_1.mkv', 'Vetro Marino_2031.Netflix_2.mkv'], 2),
  reportRow('r2', 'dovi', 'refused', ['Maree_S01E04_Il fondale.Netflix_1.mkv', 'Maree_S01E04_Il fondale.Netflix_2.mkv'], 5, 'DOVI_FRAMES_DIFFER'),
  reportRow('r3', 'merge', 'eligible', ['Codice Aurora (2019) [UHD].mkv', 'Codice Aurora (2019) [ITA].mkv'], 26),
  reportRow('r4', 'analyze', 'eligible', ['Codice Aurora (2019) [UHD].mkv', 'Codice Aurora (2019) [ITA].mkv'], 27),
  reportRow('r5', 'analyze', 'refused', ['La Baia Sommersa (2020) [UHD].mkv', 'La Baia Sommersa (2020) [ITA].mkv'], 50, 'NO_MATCH'),
];
const doviReport = () => ({
  format: 1,
  dyadrr: '0.43.0',
  mode: 'dovi',
  startedAt: hours(3),
  finishedAt: hours(2),
  durationMs: 3_412_600,
  tools: { mkvmerge: '82.0', ffmpeg: '6.1', dovi_tool: '2.3.2' },
  decision: 'eligible',
  reasons: [],
  output: { path: '/data/watch/Vetro Marino (2031) - DV 8.1.mkv', delivered: true, sizeBytes: 19_812_004_113, durationMs: 6_423_000, build: null, verification: null, inputs: null },
  dovi: {
    source: { profile: 5, frames: 153_998, cmVersion: '4.0', levels: [1, 2, 5, 6, 8] },
    videoFrames: 153_998,
    offsetFrames: 0,
    windows: Array.from({ length: 12 }, (_, i) => ({ startMs: 190_000 + i * 500_000, endMs: 235_000 + i * 500_000, cuts: 11 + (i % 5), matched: 11 + (i % 5), secondBest: 2, offsetFrames: 0, valid: true, bars: { top: 276, bottom: 276, left: 0, right: 0 } })),
    added: { start: 0, end: 0 },
    removed: { start: 0, end: 0 },
    bars: { video: { top: 276, bottom: 276, left: 0, right: 0 }, source: { top: 276, bottom: 276, left: 0, right: 0 }, sourceFrom: 'level5', vary: false },
    luminance: { scenes: 84, meanDifference: 12.4, spread: 8.1, correlation: 0.994, maxDifference: -31.5 },
    space: { requiredBytes: 41_200_000_000, availableBytes: 96_500_000_000 },
    commands: [],
    checks: ['layout', 'video', 'rpu', 'other-tracks', 'duration'].map((name) => ({ name, result: 'pass', details: [] })),
  },
  warnings: [],
});

/** For their shots only: the history of the reports, and the one of a join (issue #271). */
export const withReports = async (route, url) => {
  if (route.request().method() !== 'GET' || !url.pathname.startsWith('/api/merge/reports')) return false;
  await route.fulfill({ json: url.pathname === '/api/merge/reports' ? { reports: REPORTS, next: null } : { row: REPORTS[0], report: doviReport() } });
  return true;
};

/** For their shots only: the list of the uploads with one of them, so its page finds it. */
export const withLocalRelease = async (route, url) => {
  if (url.pathname !== '/api/uploads' || route.request().method() !== 'GET') return false;
  const response = await route.fetch();
  const json = patchResponse(url, await response.json());
  await route.fulfill({ response, json: { ...json, uploads: [localReleaseFixture(), ...json.uploads] } });
  return true;
};

export const withWebFilm = (id) => async (route, url) => {
  if (url.pathname !== '/api/uploads' || route.request().method() !== 'GET') return false;
  const response = await route.fetch();
  const json = patchResponse(url, await response.json());
  await route.fulfill({ response, json: { ...json, uploads: [webFixture(id), ...json.uploads] } });
  return true;
};

const WEB_NAME = 'La.Baia.Sommersa.2020.1080p.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG';

/** The rename dialog of the WEB-DL film whose service is not in the table. */
const webProposal = () => ({
  analysis: {
    video: { resolution: '1080P', width: 1920, height: 1080, codec: 'H264', dv: false, dvProfile: null, hdr: null },
    audio: [{ codec: 'EAC3', language: 'ITA' }, { codec: 'EAC3', language: 'ENG' }],
    audioStreams: [],
    subtitles: ['ITA'],
    extraLanguages: { audio: [], subtitles: [] },
  },
  defaults: { title: 'La Baia Sommersa', year: '2020', version: '', remux: false },
  versions: [],
  version: { version: null, origin: null, from: null, toChoose: false, sources: [] },
  suggestedVersion: null,
  rip: null,
  remotePath: '/home/demo/downloads/qbittorrent/La Baia Sommersa_2020.Faro Play.mkv',
  releaseDir: 'downloads/qbittorrent',
  releaseTag: 'TAG',
  hasTrackerCommand: true,
  target: { name: 'Seedbox Alpha', local: false },
  episode: {
    name: WEB_NAME,
    missing: ['{servizio}'],
    film: { service: '', services: [['Amazon', 'AMZN'], ['Netflix', 'NF'], ['Disney+', 'DSNP']].map(([name, tag]) => ({ name, tag })) },
  },
});

export const fixedResponse = (url, method) => {
  if (url.pathname === '/api/uploads/web-2/release/preview') {
    return { filename: `${WEB_NAME}.mkv`, folder: WEB_NAME, path: `downloads/qbittorrent/${WEB_NAME}/${WEB_NAME}.mkv`, autoHybrid: false, error: null };
  }
  if (url.pathname === '/api/publish/web-films/try') return { film: { title: 'Il Faro Spento', year: 2021, service: 'Amazon', tag: 'AMZN', suffix: '' }, error: '' };
  if (method !== 'GET') return undefined;
  // MakeMKV installed on this PC, as on Windows (issue #198)
  if (url.pathname === '/api/rips/keys') return { tmdb: { isSet: true, fromEnv: false }, makemkv: { isSet: true, installed: true } };
  // ITTUP in its container (issue #285): the demo has none
  if (url.pathname === '/api/system/release') return releaseFixture();
  if (url.pathname === '/api/uploads/local-1') return localReleaseFixture();
  const web = /^\/api\/uploads\/(web-\d)(\/release)?$/.exec(url.pathname);
  if (web) return web[2] ? webProposal() : webFixture(web[1]);
  // The demo has no tracker, TMDB or Prowlarr to check with: the module looks set up
  if (url.pathname === '/api/publish') return { enabled: true, missing: [], lists: true, check: publishCheck(), prowlarr: true, search: publishSearch(), listo: true };
  // The user's list on ListO (issue #234)
  if (url.pathname === '/api/publish/listo') {
    return { url: 'https://list.example.org', connected: true, username: 'faro', error: '', syncedAt: hours(0.07), entries: 23, sending: false, unclaimed: 6 };
  }
  // The plan (issue #206): downloads, rips and searches the demo cannot have
  if (url.pathname === '/api/publish/plan') return planFixture();
  if (url.pathname === '/api/publish/series') return seriesFixture();
  if (url.pathname === '/api/uploads/pack-1') return packFixture();
  if (url.pathname === '/api/publish/series/try') {
    return { episode: { series: 'La Costa Lunga', season: 2, episode: 3, title: 'Il molo', service: 'Netflix', code: 'S02E03', tag: 'NF' }, error: '' };
  }
  if (url.pathname === '/api/publish/plan/films') return { tmdbIds: planFixture().entries.map((e) => e.tmdbId) };
  if (url.pathname === '/api/publish/improve') return improveFixture();
  if (url.pathname === '/api/publish/plan/clients') return planClientsFixture();
  if (url.pathname === '/api/publish/plan/lookup') return lookupFixture();
  // A list read before following it (issue #229): the demo has no MDBList
  if (url.pathname === '/api/publish/missing/lists/preview') {
    return { path: 'demo/night-shift', name: 'Night shift', url: 'https://mdblist.com/lists/demo/night-shift', movies: 9, shows: 31, followed: [] };
  }
  if (/^\/api\/publish\/plan\/[^/]+\/discs$/.test(url.pathname)) return discsFixture();
  if (url.pathname === '/api/publish/settings') {
    const setting = (key, value, { secret = false, locked = false } = {}) => ({ key, value: secret ? '' : value, secret, set: value !== '', locked });
    return {
      tmdb: true,
      settings: [
        setting('UNIT3D_URL', 'https://tracker.example.invalid', { locked: true }),
        setting('UNIT3D_API_KEY', 'set', { secret: true, locked: true }),
        setting('MDBLIST_API_KEY', 'set', { secret: true }),
        setting('PROWLARR_URL', 'http://192.0.2.10:9696'),
        setting('PROWLARR_API_KEY', 'set', { secret: true }),
        setting('PROWLARR_RECHECK', '7d'),
        setting('PUBLISH_CHECK_AT', '03:00'),
        // The ladders of the qualities (issue #219)
        setting('QUALITY_LADDER_MOVIES', '2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL'),
        setting('QUALITY_LADDER_SERIES', '2160p WEB-DL, 1080p WEB-DL'),
        // The series of the plan (issue #243)
        setting('SERIES_FILE_NAME', '{serie}_{SxxExx}_{episodio}.{servizio}'),
        setting('SERIES_SERVICES', 'Amazon = AMZN\nNetflix = NF\nDisney+ = DSNP\nApple TV+ = ATVP\nHBO Max = HMAX'),
        setting('SERIES_RELEASE_NAME', '{serie}.{SxxExx}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}'),
        setting('SERIES_METHOD', 'single'),
        setting('SERIES_AFTER', 'upload'),
        // The WEB-DL films (issue #237)
        setting('FILM_WEB_FILE_NAME', '{titolo}_{anno}.{servizio}'),
        setting('FILM_WEB_RELEASE_NAME', '{titolo}.{anno}.{versione}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}'),
        setting('FILM_WEB_AFTER', 'upload'),
        // The plan's webhook (issue #218)
        setting('PLAN_WEBHOOK_URL', 'https://list.example.invalid/api/entries'),
        setting('PLAN_WEBHOOK_METHOD', 'POST'),
        setting('PLAN_WEBHOOK_HEADERS', 'set', { secret: true }),
        setting('PLAN_WEBHOOK_BODY', '{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}'),
        // ListO's address (issue #234)
        setting('LISTO_URL', 'https://list.example.org'),
      ],
    };
  }
  if (url.pathname === '/api/system/disks') {
    return {
      sameDisk: false,
      disks: [
        {
          id: 'disk-media',
          mountPoint: '/makemkv-output',
          device: '/dev/sdb1',
          fsType: 'ext4',
          kind: 'disk',
          totalBytes: bytes(4 * TB),
          freeBytes: bytes(1.62 * TB),
          usedBytes: bytes(2.38 * TB),
          folders: [
            { key: 'watch', label: 'Watch folder', path: '/makemkv-output' },
            { key: 'downloads', label: 'Downloads', path: '/downloads' },
          ],
        },
        {
          id: 'disk-system',
          mountPoint: '/',
          device: '/dev/nvme0n1p2',
          fsType: 'ext4',
          kind: 'disk',
          totalBytes: bytes(476 * GB),
          freeBytes: bytes(301 * GB),
          usedBytes: bytes(175 * GB),
          folders: [
            { key: 'data', label: 'Database', path: '/app/data' },
            { key: 'logs', label: 'Logs', path: '/app/data/logs' },
          ],
        },
      ],
      missing: [],
    };
  }
  return undefined;
};

/** The backend's answer, adjusted */
export const patchResponse = (url, body) => {
  const json = withDockerPaths(body);
  const p = url.pathname;

  if (p === '/api/space') {
    return json.map((s) => {
      const known = space[s.name];
      if (!known) return s;
      return {
        ...s,
        reachable: true,
        spaceSource: known.source,
        apiReachable: known.source === 'api' ? true : null,
        freeSpaceBytes: bytes(known.free),
        usedSpaceBytes: bytes(known.total - known.free),
        totalSpaceBytes: bytes(known.total),
        freeSpaceGB: (known.free / GB).toFixed(2),
        lastSpaceCheckAt: new Date().toISOString(),
      };
    });
  }

  if (p.startsWith('/api/publish/missing/') && json.groups) {
    return { ...json, ready: true, missingSettings: [], state: publishCheck(), checkAt: '03:00', listsDisabledReason: json.sources ? '' : undefined };
  }
  if (p === '/api/servers' && Array.isArray(json)) alphaId = json.find((s) => s.name === 'Seedbox Alpha')?.id ?? '';
  if (p === '/api/uploads') return { ...json, uploads: json.uploads.map(runningUpload) };
  if (/^\/api\/uploads\/[^/]+$/.test(p) && json.filename) return runningUpload(json);
  if (p === '/api/uploads/stats') {
    const byStatus = { ...json.byStatus, UPLOADING: 1 };
    delete byStatus.CANCELLED;
    return { ...json, byStatus, queueSize: 1 };
  }

  if (p === '/api/rips') {
    return {
      status: {
        ...json.status,
        runnerAlive: true,
        tmdbConfigured: true,
        exclusions: ['Serie TV/', 'S0*E'],
        unpack: json.status.unpack && { ...json.status.unpack, unrar: true },
        remux: { mkvmerge: true, sevenZip: true, dvd: true },
      },
      rips: json.rips.map((rip) =>
        rip.downloadName === RUNNING_RIP
          ? { ...rip, status: 'RIPPING', progress: 64, completedAt: null, outputFile: null, upload: null, canRipAgain: false }
          : { ...rip, canRipAgain: rip.status === 'DONE' }
      ),
    };
  }

  // Shown as analyzing: there is no Dyadrr behind the demo, so the backend calls it not started
  // (a refused, eligible or merged pair stays as seeded)
  if (p === '/api/merge/pairs') {
    return json.map((pair) =>
      pair.status === 'REFUSED' || pair.status === 'ELIGIBLE' || pair.status === 'MERGED'
        ? pair
        : {
            ...pair,
            status: 'ANALYZING',
            phase: 'checkpoints',
            progress: 58,
            reasonCode: null,
            reasonMessage: null,
            completedAt: null,
          }
    );
  }

  if (p === '/api/merge') return { ...json, status: { ...json.status, runnerAlive: true, runnerLastSeen: 2 } };

  if (p === '/api/clients') return json.map((c) => ({ ...c, spaceMessage: null, spacePausedAt: null }));

  return json;
};

// ---- The ending of "Codice Aurora" (issue #152) ----------------------------

// The same times as ENDING_DEMO in seed.ts: S, where the Italian stops, where the credits start
const ENDING = { offsetMs: 1834, italianEndMs: 6_700_000, creditsStartMs: 7_005_000 };
const ENDING_VIDEO_ID = 'demo-ending-video';

/**
 * A made-up frame, drawn by ffmpeg: the film is a gradient with a few shapes that move with the
 * time, the credits are lines of "text" on black. The Italian file is a shorter version: its
 * credits start where its Italian stops.
 */
const fakeFrame = (uploadId, atMs, width) => {
  const video = uploadId === ENDING_VIDEO_ID;
  const credits = video ? atMs >= ENDING.creditsStartMs : atMs >= ENDING.italianEndMs - ENDING.offsetMs;
  const h = Math.round((width * 9) / 16 / 2) * 2;
  const k = Math.floor(atMs / 20_000);
  const filter = credits
    ? [`color=c=black:s=${width}x${h}`, ...[0.3, 0.42, 0.54, 0.66].map((y, i) =>
        `drawbox=x=${Math.round(width * (0.3 + (i % 2) * 0.05))}:y=${Math.round(h * y)}:w=${Math.round(width * (0.4 - (i % 2) * 0.1))}:h=${Math.max(2, Math.round(h * 0.035))}:color=white@0.85:t=fill`)].join(',')
    : [`gradients=s=${width}x${h}:c0=0x1d3557:c1=0x${['e9c46a', 'f4a261', 'a8dadc', '90be6d'][k % 4]}:x0=0:y0=0:x1=${width}:y1=${h}:seed=${k}`,
        `drawbox=x=${Math.round(width * (0.1 + (k % 5) * 0.12))}:y=${Math.round(h * 0.45)}:w=${Math.round(width * 0.18)}:h=${Math.round(h * 0.45)}:color=0x264653:t=fill`,
        `drawbox=x=${Math.round(width * 0.62)}:y=${Math.round(h * (0.2 + (k % 3) * 0.1))}:w=${Math.round(width * 0.12)}:h=${Math.round(h * 0.6)}:color=0x2a9d8f:t=fill`].join(',');
  return execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', filter, '-frames:v', '1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1']);
};

/**
 * The shots with frames (#152, #153): the frames are made up, and the two files of the ending
 * count as still on this machine (the demo has no MKV to read a frame from). Any other file of
 * the demo shows the film. True when the request was answered here.
 */
export const framesRoute = async (route, url) => {
  const frame = /^\/api\/uploads\/([^/]+)\/frame$/.exec(url.pathname);
  if (frame) {
    const jpeg = fakeFrame(frame[1], Number(url.searchParams.get('at')) * 1000, Number(url.searchParams.get('width') ?? 320));
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: jpeg });
    return true;
  }
  // Its two files, in the list and one by one
  const local = (u) => (/^Codice[ .]Aurora/.test(u?.filename ?? '') ? { ...u, localFile: true } : u);
  if (route.request().method() === 'GET' && /^\/api\/uploads(\/[^/]+)?$/.test(url.pathname) && url.pathname !== '/api/uploads/stats') {
    const response = await route.fetch();
    const json = patchResponse(url, await response.json());
    await route.fulfill({ response, json: Array.isArray(json.uploads) ? { ...json, uploads: json.uploads.map(local) } : local(json) });
    return true;
  }
  return false;
};

/**
 * The same ending with the end credits not recognized (#161), as on a rip whose index has only
 * the video: no subtitles, the video read only near the end and dark throughout, the audio
 * signal in the last seconds. The frames at the signals stand in for those of the credits.
 */
export const unrecognizedEndingRoute = async (route, url) => {
  if (route.request().method() === 'GET' && url.pathname === '/api/merge/pairs/demo-ending/report') {
    const response = await route.fetch();
    const report = await response.json();
    const credits = report.measurement.credits;
    report.measurement.credits = {
      ...credits,
      signals: { subtitles: null, chapters: 6_990_000, audio: 7_245_000, video: null },
      video: [{ startMs: 7_125_000, endMs: 7_260_000, kind: 'stretch', frames: 135, darkFraction: 1, cuts: 0 }],
      agreeing: [],
      startMs: null,
      reason: 'no video signal (dark frames with few cuts until the end)',
      ending: { ...credits.ending, creditsStartMs: null, missingMs: null, result: 'not-recognized' },
    };
    await route.fulfill({ response, json: report });
    return true;
  }
  return framesRoute(route, url);
};

/**
 * The report of the ending as a Dyadrr that takes the start of the end credits marked by hand
 * would write it (0.35.0, #164): `credits` changes its measurement.credits.
 */
const creditsReportRoute = (credits) => async (route, url) => {
  if (route.request().method() === 'GET' && url.pathname === '/api/merge/pairs/demo-ending/report') {
    const response = await route.fetch();
    const report = await response.json();
    report.dyadrr = '0.35.0';
    report.measurement.credits = credits(report.measurement.credits);
    await route.fulfill({ response, json: report });
    return true;
  }
  return framesRoute(route, url);
};

/** The credits not recognized, with Dyadrr 0.35.0: the flags under the frames mark their start (#164) */
export const markCreditsRoute = creditsReportRoute((credits) => ({
  ...credits,
  signals: { subtitles: null, chapters: 6_990_000, audio: 7_245_000, video: null },
  video: [{ startMs: 7_125_000, endMs: 7_260_000, kind: 'stretch', frames: 135, darkFraction: 1, cuts: 0 }],
  agreeing: [],
  startMs: null,
  origin: 'measured',
  measuredStartMs: null,
  reason: 'no video signal (dark frames with few cuts until the end)',
  ending: { ...credits.ending, creditsStartMs: null, missingMs: null, result: 'not-recognized' },
}));

/** The same credits with their start marked by hand at 1:56:45: the ending is checked from there (#164) */
export const creditsByHandRoute = creditsReportRoute((credits) => ({
  ...credits,
  signals: { subtitles: null, chapters: 6_990_000, audio: 7_245_000, video: null },
  video: [{ startMs: 7_125_000, endMs: 7_260_000, kind: 'stretch', frames: 135, darkFraction: 1, cuts: 0 }],
  agreeing: [],
  origin: 'option',
  measuredStartMs: null,
  reason: 'no video signal (dark frames with few cuts until the end)',
}));

/**
 * The report of the ending as Dyadrr 0.36.0 writes it: the flags under the frames of the timeline
 * also mark where the film in common starts and ends (#168).
 */
export const commonBoundsRoute = async (route, url) => {
  if (route.request().method() === 'GET' && url.pathname === '/api/merge/pairs/demo-ending/report') {
    const response = await route.fetch();
    const report = await response.json();
    report.dyadrr = '0.36.0';
    await route.fulfill({ response, json: report });
    return true;
  }
  return framesRoute(route, url);
};

// ---- Points marked by hand, saved and not analyzed (issue #175) ------------

/** demo-video-offset with the end of the film in common and the start of the credits saved, not analyzed yet */
const SAVED_MARKS = { commonEndMs: 6_617_000, creditsStartMs: 6_590_000 };
const withSavedMarks = (pair) =>
  pair?.id === 'demo-video-offset'
    ? {
        ...pair,
        ...SAVED_MARKS,
        analyzedMarks: { creditsStartMs: null, commonStartMs: null, commonEndMs: pair.analyzedMarks?.commonEndMs ?? null },
        marksPending: true,
      }
    : pair;

export const savedMarksRoute = async (route, url) => {
  if (route.request().method() !== 'GET' || !/^\/api\/merge\/pairs(\/demo-video-offset)?$/.test(url.pathname)) return false;
  const response = await route.fetch();
  const json = patchResponse(url, await response.json());
  await route.fulfill({ response, json: Array.isArray(json) ? json.map(withSavedMarks) : withSavedMarks(json) });
  return true;
};

/** demo-ending, refused, with the start of the end credits saved where the Italian stops: no analysis (issue #194) */
const REFUSED_MARKS = { creditsStartMs: 6_720_000 };
const withRefusedMarks = (pair) =>
  pair?.id === 'demo-ending'
    ? { ...pair, ...REFUSED_MARKS, analyzedMarks: { creditsStartMs: null, commonStartMs: null, commonEndMs: null }, marksPending: true }
    : pair;

export const savedMarksRefusedRoute = async (route, url) => {
  if (route.request().method() !== 'GET' || !/^\/api\/merge\/pairs(\/demo-ending)?$/.test(url.pathname)) return false;
  const response = await route.fetch();
  const json = patchResponse(url, await response.json());
  await route.fulfill({ response, json: Array.isArray(json) ? json.map(withRefusedMarks) : withRefusedMarks(json) });
  return true;
};

/**
 * demo-ending refused before the end credits (issue #201): the start of the credits marked by
 * hand was given to the analysis, which stopped before measuring the credits, so the report does
 * not show it; the end of the film in common saved after, not analyzed. Both on the timeline.
 */
const UNUSED_MARKS = { creditsStartMs: 6_720_000, commonStartMs: null, commonEndMs: 6_615_000 };
const withUnusedMarks = (pair) =>
  pair?.id === 'demo-ending'
    ? { ...pair, ...UNUSED_MARKS, analyzedMarks: { creditsStartMs: UNUSED_MARKS.creditsStartMs, commonStartMs: null, commonEndMs: null }, marksPending: true }
    : pair;

export const unusedMarksRoute = async (route, url) => {
  if (route.request().method() === 'GET' && url.pathname === '/api/merge/pairs/demo-ending/report') {
    const response = await route.fetch();
    const report = await response.json();
    report.dyadrr = '0.36.0';
    report.arguments = { ...report.arguments, creditsStartMs: UNUSED_MARKS.creditsStartMs };
    if (report.measurement) report.measurement.credits = null;
    await route.fulfill({ response, json: report });
    return true;
  }
  if (route.request().method() === 'GET' && /^\/api\/merge\/pairs(\/demo-ending)?$/.test(url.pathname)) {
    const response = await route.fetch();
    const json = patchResponse(url, await response.json());
    await route.fulfill({ response, json: Array.isArray(json) ? json.map(withUnusedMarks) : withUnusedMarks(json) });
    return true;
  }
  return framesRoute(route, url);
};

// ---- The twin on another machine (issue #85) -------------------------------

// The same as REMOTE_TWIN_DEMO in seed.ts
const REMOTE_TWIN = {
  torrent: 'Il.Mercante.di.Nuvole.2010.1080p.BluRay.REMUX.ITA-NOI',
  file: 'Il.Mercante.di.Nuvole.2010.1080p.BluRay.REMUX.ITA-NOI.mkv',
  size: Math.round(31.8 * 1024 ** 3),
};

/**
 * The shot of "Fetch twin…": what fetching it would do, as the backend would answer after
 * looking at the twin on Host B (the demo has no other machine). True when answered here.
 */
export const twinRoute = async (route, url) => {
  if (route.request().method() !== 'GET' || !/^\/api\/uploads\/[^/]+\/twin$/.test(url.pathname)) return false;
  const GB = 1024 ** 3;
  await route.fulfill({
    status: 200,
    json: {
      twin: {
        clientId: 'demo-host-b',
        clientName: 'Host B',
        hash: '0'.repeat(40),
        torrent: REMOTE_TWIN.torrent,
        filename: `${REMOTE_TWIN.torrent}/${REMOTE_TWIN.file}`,
        path: `/srv/torrents/films/${REMOTE_TWIN.torrent}/${REMOTE_TWIN.file}`,
        size: String(REMOTE_TWIN.size),
        hasItalianAudio: true,
        fetchable: true,
        reason: null,
      },
      target: `/makemkv-output/${REMOTE_TWIN.file}`,
      exists: false,
      partBytes: '0',
      freeBytes: String(Math.round(412.6 * GB)),
      needBytes: String(REMOTE_TWIN.size + 2 * GB),
      state: null,
    },
  });
  return true;
};

// ---- A held file ripped again (issue #184) ----------------------------------

/**
 * The refused pair demo-ending while its held UHD is ripped again: the pair stopped, waiting for
 * the new file, and the held file without its file, its rip at work (the demo has no rip running).
 */
const RIPPING_AGAIN = 'demo-ending-video';
const withRippingAgain = (upload) =>
  upload?.id === RIPPING_AGAIN
    ? { ...upload, ripAgainId: 'demo-rip-again', ripAgain: { ripId: 'demo-rip-again', ripStatus: 'RIPPING', reason: null, discPresent: true }, localFile: false }
    : upload;
const withPairWaiting = (pair, filename) =>
  pair?.id === 'demo-ending'
    ? {
        ...pair,
        status: 'CANCELLED',
        reasonCode: 'RIPPED_AGAIN',
        reasonMessage: `${filename} is being ripped again: the pair is analyzed again once its new file is here`,
        summary: null,
        creditsStartMs: null,
        commonStartMs: null,
        commonEndMs: null,
      }
    : pair;

export const rippingAgainRoute = async (route, url) => {
  if (route.request().method() !== 'GET') return false;
  const p = url.pathname;
  if (p !== '/api/uploads' && p !== `/api/uploads/${RIPPING_AGAIN}` && p !== '/api/merge/pairs') return false;
  const response = await route.fetch();
  const json = patchResponse(url, await response.json());
  if (p === '/api/uploads') json.uploads = json.uploads.map(withRippingAgain);
  else if (p === '/api/merge/pairs') {
    const pair = json.find((x) => x.id === 'demo-ending');
    const filename = pair ? (pair.fileA ?? '').split('/').pop() : '';
    await route.fulfill({ response, json: json.map((x) => withPairWaiting(x, filename)) });
    return true;
  }
  await route.fulfill({ response, json: p === '/api/uploads' ? json : withRippingAgain(json) });
  return true;
};

/** The variables of the compose (issue #224) as in Docker: the demo runs on folders and ports of its own. */
export const composeRoute = async (route, url) => {
  if (url.pathname !== '/api/system/compose') return false;
  const docker = {
    DATA_DIR: '/data',
    DATABASE_URL: 'file:/app/data/wayfinderr.db',
    MAX_CONCURRENT_UPLOADS: '3',
    TMDB_API_URL: 'https://api.themoviedb.org/3',
    LOG_LEVEL: 'info',
    LOG_DIR: '/app/data/logs',
    PORT: '3001',
  };
  const given = ['DATA_DIR', 'DATABASE_URL', 'MAX_CONCURRENT_UPLOADS'];
  const response = await route.fetch();
  // With DATA_DIR the variables of the single folders are not read, nor listed
  const unread = ['WATCH_DIR', 'SERIES_WATCH_DIR', 'RIP_SOURCE_DIR', 'RIP_WORK_DIR', 'LOCAL_RELEASE_DIR'];
  const json = (await response.json()).filter((s) => !unread.includes(s.key)).map((s) => {
    if (s.key in docker) return { ...s, value: docker[s.key], source: given.includes(s.key) ? 'compose' : 'default' };
    if (s.key === 'TMDB_API_KEY') return { ...s, isSet: true, source: 'compose' };
    if (s.key === 'WAYFINDERR_SETUP_CODE') return { ...s, isSet: false, source: 'default' };
    return s;
  });
  await route.fulfill({ response, json });
  return true;
};

/** The folders (issue #284) as with the compose: the demo has no DATA_DIR, its folders are in a temporary one. */
export const foldersRoute = async (route, url) => {
  if (url.pathname !== '/api/system/folders' || route.request().method() !== 'GET') return false;
  const folder = (key, value, preset = key) => ({ key, value, default: preset, exists: true });
  await route.fulfill({
    json: {
      root: '/data',
      pending: false,
      folders: [folder('downloads', 'torrents'), folder('rip', 'media/rip'), folder('webdl', 'webdl'), folder('merge', 'merge'), folder('seeding', 'seeding')],
      available: ['media', 'media/rip', 'merge', 'seeding', 'torrents', 'webdl'],
    },
  });
  return true;
};
