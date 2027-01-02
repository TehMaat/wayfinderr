# Architecture

[Italiano](../it/architecture.md)

How Wayfinderr is built: the pieces, how a file goes through them, the data and the security model.
For the HTTP API see [API.md](api.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/architecture.en-dark.svg">
  <img src="../img/diagrams/architecture.en-light.svg" alt="Wayfinderr architecture">
</picture>

## Components

| Piece | Technology | Role |
|---|---|---|
| **Frontend** | Next.js 16, React 19, Tailwind 4, Zustand | The web UI, and a same-origin proxy: `/api`, `/health` and the `/ws` WebSocket go to the backend (`next.config.js` rewrites, `BACKEND_URL` compiled in). The only container with published ports |
| **Built-in HTTPS** (optional) | Node.js `https`, in the frontend container (`server.js`, `https/`) | With `HTTPS_DOMAIN`: the app's port (3000) speaks HTTPS only, with the certificate copied by hand into the `wayfinderr-certs` volume (reloaded when it changes); requests and the WebSocket go to Next.js on 3100 (`127.0.0.1`) with `X-Forwarded-*` set from the connection ([Deployment](deployment.md#built-in-https)) |
| **Backend** | Node.js 20.19+, Express, `ws`, Prisma | Watches the watch folder, reads the tracks (ffprobe), queues and runs the uploads (SFTP), rips, merges, torrent cleanup, releases; REST API and live events |
| **Publishing module** (optional) | A `worker_threads` worker in the backend (`modules/publish`) | With `PUBLISH_ENABLED`: the missing films of what was uploaded to a UNIT3D tracker, and the plan of the films to release. The checks (TMDB, the tracker, MDBList) and the searches on Prowlarr run in a thread of their own with its own Prisma client, so the uploads and the API never wait for them; the routes read the results from the database. The plan reads its phases from what Wayfinderr already has: source .torrent files, the clients, the rips, the planned pairs, the uploads ([Missing](usage.md#missing), [Plan](usage.md#plan)) |
| **Database** | SQLite (Prisma, migrations in `backend/prisma/migrations`) | Servers, uploads, rips, clients, merge pairs, settings, the users. In the `wayfinderr-data` volume |
| **MakeMKV container** (optional) | jlesage/makemkv + a shell runner | Rips the discs. Shares `/data` with the backend: the backend writes a job file in `/data/.wayfinderr`, the runner claims it, runs `makemkvcon` and writes back its progress and result. On Windows, without containers, the backend runs the same jobs with MakeMKV installed on the PC (`ripper/localRunner.ts`) |
| **Dyadrr container** (optional) | [Dyadrr](https://github.com/TehMaat/dyadrr) | Analyzes and merges two rips of a film. Same file-job protocol, in `/data/.wayfinderr/dyadrr/jobs` ([Dyadrr's CONTAINER.md](https://github.com/TehMaat/dyadrr/blob/main/docs/en/container.md)) |
| **ITTUP container** (optional) | [ITTUP](https://pypi.org/project/ittup/) as published + a Python runner (`ittup/runner.py`) | Uploads a film released on this machine to the tracker and adds its torrent to qBittorrent. Same kind of file jobs, in `/data/.wayfinderr/ittup`; its keys are in the `ittup-config` volume, which only it and the backend mount |

The backend never calls these containers over the network: they only share `/data` (`DATA_DIR`), and
each one writes an *alive* file there so the UI can tell whether it is running. The browser only
talks to the frontend, so a reverse proxy needs a single entry, and the built-in HTTPS sits in the
frontend container: `server.js` starts `next start` and, with `HTTPS_DOMAIN`, HTTPS in front of it on the app's port.

## How a file goes through it

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/workflow.en-dark.svg">
  <img src="../img/diagrams/workflow.en-light.svg" alt="How a film goes through Wayfinderr">
</picture>

1. **Detection** (`services/fileWatcher.ts`): chokidar watches the folders of the rips, of the WEB-DL
   (films and episodes, told by their name) and of the merged films, subfolders included; a file counts once its size has been stable for 30 seconds. A rescan every 30 seconds
   catches what the watcher misses (Docker Desktop, network shares).
2. **Media info** (`services/mediaInfo.ts`): ffprobe reads every video, audio and subtitle track;
   the upload records whether there is Italian audio or subtitles.
3. **Hold for a merge** (`services/merge/hold.ts`, only with `MERGE_ENABLED`): a file without
   Italian audio, or with a twin of the same film around (a held file, a rip not done, a torrent of
   the clients, matched by every TMDB title), is held instead of queued. A torrent of a client of
   another machine (*search only*) is looked at there over SSH (`merge/remoteTwin.ts`) and can be
   copied into the watch folder over SFTP (`merge/twinFetch.ts`), where it arrives as a new file.
4. **Server choice** (`services/serverManager.ts`): the free space of every server (Ultra-API for
   Ultra.cc, else over SSH: the account quota or the disk; cached 60 seconds); the reachable server
   with the most free space that can hold the file and is not busy gets it. Its media policy can
   skip a file without Italian.
5. **Upload** (`services/jobQueue.ts`, `services/uploadManager.ts`): SFTP into `<name>.part`, size
   check, rename. On error, up to the server's retries (3) with backoff: exponential 5 s, 10 s, 20 s…
   or linear 10 s, 20 s, 30 s. Uploads unfinished at a stop resume at the next start.
6. **Afterwards**: the source torrent is matched and removed (`services/torrentCleanup.ts`), and
   the file can be released on the tracker (`services/release`).
7. **Or released here** (`services/release/destination.ts`, `thisMachine.ts`, `ittup.ts`): instead of 4
   and 5, the file waits for its name, is moved into the seeding folder and given to the ITTUP container;
   then `seedingCheck.ts` looks for its torrent in qBittorrent.

Every step broadcasts an event on the WebSocket (`upload-started`, `progress`, `upload-completed`,
`rip-updated`, `merge-pair-progress`…): the UI updates without polling.

## Concurrency

- One upload queue (p-queue): at most `MAX_CONCURRENT_UPLOADS` (2) uploads at a time, and one per
  server; a file waits while every server that could hold it is busy.
- Rips run one at a time in the MakeMKV container; RAR unpacking, rips without MakeMKV and joins one
  at a time in the backend, between rips.
- One thing writes a film at a time: a merge waits for the rip, unpacking or join in progress, and
  the next rip waits for the merge.
- One tracker command at a time per server.
- One check of the missing films at a time, in the publishing worker thread. It writes the same SQLite
  file as the main thread: the database is in WAL mode (switched on at start) and a write waits up to
  5 seconds for the other (Prisma's busy timeout). A worker that stops is started again after 5 s,
  10 s, 20 s… (at most 30 minutes), back to 5 s once it works.
- One round of searches on Prowlarr at a time, in the same thread: one request every 30 seconds
  (also for a film searched by hand or its full discs), so the indexers are never flooded. Your
  uploads are read from the tracker every hour there too; the main thread reads the downloads of
  the plan from the clients every minute.

## Code layout

```
backend/
├── prisma/                   schema.prisma + migrations (applied at start in Docker)
└── src/
    ├── index.ts              Express app, WebSocket (/ws), start-up and shutdown
    ├── cli.ts                reset-auth, user-list, user-password, oidc-off… (locked out)
    ├── config/               environment variables, pino logger
    ├── middleware/           cross-site guard, session / API key check, administrators only
    ├── routes/               REST API: auth (and its oidc), users, access, servers, space, uploads, release, clients,
    │                         source-torrents, rips, merge, system, logs, publish
    ├── modules/publish/      the publishing module: service.ts (main thread) starts worker.ts (the
    │                         checks: checker.ts, gaps.ts; clients tmdb.ts, unit3d.ts,
    │                         mdblist.ts), store.ts, settings.ts, import.ts (from bookrr); the
    │                         plan: plan.ts, planService.ts (main thread), finder.ts, prowlarr.ts,
    │                         best.ts, planData.ts, planImport.ts
    └── services/
        ├── fileWatcher.ts    the folders watched: rips, WEB-DL, merged films
        ├── folders.ts        where the folders are in DATA_DIR, and the saved paths that follow them
        ├── localFiles.ts     every change to a file here: never in the downloads; where films seed, only a release
        ├── mediaInfo.ts      ffprobe
        ├── serverManager.ts  server space (ultraApi.ts, sshSpace.ts, serverTypes.ts)
        ├── jobQueue.ts       the upload queue
        ├── uploadManager.ts  SFTP upload, retries
        ├── torrentCleanup.ts qBittorrent matching and removal (qbittorrent.ts, nameMatch.ts)
        ├── sourceTorrents.ts .torrent files sent beforehand (the plan, scripts)
        ├── seeding.ts        released films: where they seed, their torrents never removed
        ├── spaceGuard.ts     pauses the torrents when this machine runs out of space
        ├── diskUsage.ts      the disks of this machine
        ├── filmLookup.ts     a film's TMDB titles in every language
        ├── auth.ts           users, sessions, setup code, API keys (loginLimiter.ts)
        ├── accessSettings.ts the access settings: compose, else the Access page, else the default
        ├── oidc.ts           sign-in and link with OIDC (openid-client): discovery, PKCE, the ID token
        ├── database.ts       Prisma queries
        ├── ripper/           downloads scan, RAR, TMDB, title choice, MakeMKV jobs, remux, joins
        ├── merge/            holding, pairs, planned pairs, names of the paired files, Dyadrr jobs
        ├── release/          release name and its version, tracker command in tmux or ITTUP in its
        │                     container, its output and .torrent
        └── logs/             log history on disk, retention, Dyadrr logs

frontend/
├── server.js                 starts next start, and the built-in HTTPS with HTTPS_DOMAIN
├── https/                    built-in HTTPS: settings, certificate checks, the proxy to Next.js,
│                             reload on change (tests: node --test)
├── app/                      pages: dashboard, uploads (+ details), servers, rips, clients,
│                             merge (+ pair, report, logs), logs, publish (missing, plan), settings
├── components/               UI pieces (dialogs, tables, cards; ui/ = base components)
└── lib/                      API client, Zustand store, WebSocket hook, helpers

makemkv/                      the wayfinderr-makemkv image: jlesage/makemkv + the rip runner
windows/                      Wayfinderr-Setup.exe: its build, the services, the versions of the programs in it
ittup/                        the wayfinderr-ittup image: ITTUP + the runner of the local release
scripts/                      Docker helpers, logos, screenshots of the docs
```

## Data model

| Model | What it holds |
|---|---|
| `Server` | An upload server: type (`ULTRA`, `SEEDBOX`, `SSH`), SSH login and host key, remote folder, Ultra-API, retries, media policy, release settings, cached free space |
| `Upload` | A file: path, size, media info, status (`PENDING`, `QUEUED`, `UPLOADING`, `COMPLETED`, `FAILED`, `SKIPPED`, `CANCELLED`, `HELD`, `MERGED`), progress, server, source torrent, release, hold reason |
| `Rip` | A disc or archive in the downloads: status (`WAITING` … `DONE`, `NEEDS_ATTENTION`, `FAILED`, `SKIPPED`), scanned titles, the chosen title and TMDB film, progress, the output file |
| `TorrentClient` | A qBittorrent client: WebUI login, category, removal rules, low-space pause, local release (with ITTUP, or the SSH login and host key) |
| `SourceTorrent` | A .torrent sent before its upload exists, kept for good |
| `MergePair` / `MergePlan` | Two files merged with Dyadrr (analysis, report, merge), and pairs planned before their files arrive |
| `JobReport` | The report of every Dyadrr job, analysis, merge or join: what it was of, its outcome, the whole report (JSON); it stays when its pair is removed |
| `User` | A local user: username, scrypt hash, role (`ADMIN`, `USER`), token version (its sessions), API key, disabled, must change password, the OIDC account linked (issuer + subject, unique, and its name) |
| `PublishGapGroup` / `PublishGapMark` / `PublishGapList` | The missing parts: the result of each series, saga and collection (JSON, as in bookrr), the choices on them, the lists followed on MDBList, each as a list of films or of series (`mediatype`) |
| `PublishPlanEntry` / `PublishPlanTorrent` | The plan: a film to release (TMDB id, status, version, note, its id in bookrr) and its .torrent files, by position (1 video, 2 Italian), each a `SourceTorrent` by info hash; its pair is a `MergePlan` |
| `PublishSeries` / `PublishSeriesSeason` | The series of the plan (TMDB id, one by one or in packs, what its episodes do once ready) and the episodes of each season on TMDB (JSON), with its own choice between the two and whether its versions are joined for Dolby Vision 8.1 |
| `PublishSeriesName` / `PublishSeriesFile` | The titles read in the file names, each tied to its TMDB series or ignored, and the files of the WEB-DL folder that are episodes: episode, service, their `Upload` once started; the files of a season pack share one, which lists them in `packFiles` (JSON) |
| `PublishWebFilm` | The films that arrived as a WEB-DL, each with its `Upload`: title, year and TMDB id, the service of the file name, the signs of a disc found in the file |
| `PublishDoviJoin` | Two versions joined into one with Dolby Vision 8.1 (`dyadrr dovi`), of an episode or of a WEB-DL film: the two files, the joined one, how far it is, why it did not go, Dyadrr's warnings |
| `PublishDvPair` | A disc that takes the Dolby Vision of a WEB-DL (#272): the two `Upload`s, chosen on the Merge page or by the plan, their join (`PublishDoviJoin`) and the `Upload` of the joined file |
| `PublishBestResolution` / `PublishDiscSearch` | The best version found on Prowlarr of each film, and the last search of the full discs of a film |
| `ListoAccount` / `ListoEntry` | The list on ListO of each user: its address, the token, whose it is and the last error; and each entry there with what was sent last (JSON), so that only the changes go. `addedById` of a film or a series of the plan says whose list it goes to |
| `Setting` | Key/value: the session key, the access settings saved on the Access page, rip exclusions, merge choices, the publishing settings and options (`publish_*`) |

Full schema: [`backend/prisma/schema.prisma`](../../backend/prisma/schema.prisma).

## Security

- **Local users** (username + scrypt hash) in `User`; everyone sees everything, an `ADMIN` also manages
  users and access settings (`/api/users`, `/api/access`). Until the first user exists every other
  `/api` route answers 401 `auth_setup_required`, and creating it (an administrator) takes the
  one-time setup code printed in the backend log (or `WAYFINDERR_SETUP_CODE`). The last active
  administrator cannot be removed. A user created or reset by an administrator must choose a new
  password before any other route.
- **Sessions**: an HMAC-signed token (user id, token version, issue and expiry time) in the HttpOnly,
  SameSite=Lax cookie `wayfinderr_session` (`Secure` on HTTPS, from `X-Forwarded-Proto`). It lasts
  `SESSION_TTL` (7 days) and, with `SESSION_SLIDING`, is renewed while in use; compose wins over the
  Access page. A user's password change, "sign out everywhere", disabling or deletion invalidates
  their older sessions and closes their WebSockets.
- **Sign-in with OIDC** (optional): authorization code with PKCE, `state` and `nonce` in a signed
  cookie for 10 minutes; the ID token is checked by `openid-client`. It only signs in a user who linked
  that account (issuer + `sub`) from their own session; the provider never creates users, and the
  password always works. Its session is the same token, marked `oidc`.
- **API keys** (`X-Api-Key`), one per user, for scripts and other services, regenerated from the account menu
  or by an administrator; they never expire and stop with a disabled user.
- **Who did what**: every log line written while handling a request has the user in `user`.
- A session or the key is needed for every `/api` route except `/api/auth`, and for `/ws`.
- **Cross-site requests** (unsafe methods and the WebSocket) are refused: `Sec-Fetch-Site`, else
  `Origin` against `X-Forwarded-Host`/`Host`.
- **Login limiter**: 5 failures per 15 minutes per client (`X-Forwarded-For` from the reverse proxy).
- **Built-in HTTPS**: the frontend is the first hop, so it drops the client's own `X-Forwarded-*`,
  `Forwarded` and `X-Real-IP` and sets `X-Forwarded-For`, `-Proto` and `-Host` from the connection;
  the app's port speaks HTTPS only and Next.js listens on `127.0.0.1`. A certificate is used only if
  it covers `HTTPS_DOMAIN`, matches its key and is in its dates. No HSTS.
- **SSH host keys**: the first key a server (or a local release machine) shows is kept
  (`sshHostKey`, SHA256 fingerprint) and checked at every connection (`uploadManager.connect`);
  another one is refused before the password, a file or a command is sent. Emptied when the host or
  the port changes, or by **Forget** in the UI.
- **Secrets** (SSH passwords, API tokens, qBittorrent passwords) are stored in the database and never
  returned by the API (`hasSshPassword`, `hasApiToken`…); logs redact them.
- **ITTUP's keys** are only in its volume (`ittup.json`, readable by its owner): the API says which are
  set, never their value, and the runner takes them out of ITTUP's output before writing it in `/data`.
- Database backups contain the password hash and the session key: keep them private.

## Limits

- One backend process and SQLite: fine for a home setup and tens of thousands of uploads, not meant
  to scale out.
- One Dyadrr container and one ITTUP container per `DATA_DIR`.
- Only `services/localFiles.ts` writes, moves or deletes files on this machine, and never in the
  downloads; in the seeding folder only a release does, for its own file. A test checks that no other file does.
