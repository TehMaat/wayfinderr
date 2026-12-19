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

export const fixedResponse = (url, method) => {
  if (method !== 'GET') return undefined;
  // The demo has no tracker, bookrr or TMDB to check with: the module looks set up
  if (url.pathname === '/api/publish') return { enabled: true, missing: [], lists: true, check: publishCheck() };
  if (url.pathname === '/api/publish/settings') {
    const setting = (key, value, { secret = false, locked = false } = {}) => ({ key, value: secret ? '' : value, secret, set: value !== '', locked });
    return {
      tmdb: true,
      settings: [
        setting('UNIT3D_URL', 'https://tracker.example.invalid', { locked: true }),
        setting('UNIT3D_API_KEY', 'set', { secret: true, locked: true }),
        setting('MDBLIST_API_KEY', 'set', { secret: true }),
        setting('BOOKRR_URL', 'http://192.0.2.10:8080'),
        setting('BOOKRR_USER', 'demo'),
        setting('BOOKRR_PASSWORD', 'set', { secret: true }),
        setting('PROWLARR_URL', ''),
        setting('PROWLARR_API_KEY', '', { secret: true }),
        setting('PUBLISH_CHECK_AT', '03:00'),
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
