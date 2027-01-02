# Configuration

[Italiano](../it/configuration.md)

Wayfinderr is configured with environment variables, and everything else (servers, download clients,
rip exclusions, merge choices) from the web UI.

Where they go:

- **Docker Compose**: in `.env` next to `docker-compose.yml` (copy `.env.example`). The compose file
  passes them to the containers; the ones marked *fixed in compose* are set there and should stay as
  they are, since they are paths inside the containers.
- **Local run**: the backend reads `backend/.env` (copy `backend/.env.example`), the frontend
  `frontend/.env` (copy `frontend/.env.example`).

Restart the backend after a change (`docker compose up -d` recreates the containers whose settings
changed). The frontend settings are compiled in by `npm run build`: rebuild it after a change; only
its [HTTPS settings](#frontend-https) are read at start.

## Docker Compose

| Variable | Default | Description |
|---|---|---|
| `DATA_DIR` | – (`./data` in `.env.example`) | **Required.** Host folder that holds all the others, mounted as `/data` in the backend, MakeMKV, Dyadrr and ITTUP. Which folder is which is chosen in **Settings** → *Folders* ([User guide](usage.md#folders)) |
| `WAYFINDERR_TAG` | `latest` | Image version: `latest` (last commit on `main`), a release like `0.32.1`, or `sha-<commit>` |
| `WAYFINDERR_REGISTRY` | `ghcr.io/tehmaat` | Where the Wayfinderr images come from (a fork's registry, a mirror) |
| `DYADRR_TAG` | `latest` | Dyadrr image version: `latest`, a release like `0.21.0`, or `sha-<commit>` |
| `DYADRR_REGISTRY` | `ghcr.io/tehmaat` | Where the Dyadrr image comes from |
| `COMPOSE_PROFILES` | – | Optional services started by plain `docker compose up -d`: `makemkv`, `merge` and `ittup`, separated by commas (`makemkv,merge,ittup`) |
| `HTTPS_DOMAIN` | – | The app's domain, passed to the frontend: its port speaks HTTPS with the certificate copied in ([Frontend (HTTPS)](#frontend-https)). Empty: plain HTTP |

### Separate mounts

Up to 0.92.0 the compose mounted each folder on its own. A compose file from then keeps working as it
is, with these variables, until the next major version; the folders are then only shown in
**Settings** → *Folders*. To go over to `DATA_DIR`: [Installation](installation.md#one-folder-for-everything).

| Variable | Default | Description |
|---|---|---|
| `MAKEMKV_OUTPUT_DIR` | `./makemkv-output` | Host folder with the `.mkv` files (the watch folder), mounted as `/makemkv-output` in the backend, `/output` in MakeMKV, `/data/watch` in Dyadrr |
| `SERIES_DIR` | `./series` | Host folder where the WEB-DL [films](usage.md#films-from-a-web-dl) and the episodes of the [series of the plan](usage.md#series-in-the-plan) arrive, mounted as `/series` in the backend, `/data/series` in Dyadrr. Apart from the watch folder: neither inside the other |
| `DOWNLOADS_DIR` | `./downloads` | Host folder with the downloads (discs, RAR archives): read-only in the backend (`/downloads`, but for its `.wayfinderr` folder where archives are unpacked), MakeMKV (`/storage`) and Dyadrr (`/data/downloads`) |
| `SEEDING_DIR` | `./seeding` | Host folder where the films released locally seed (the **release folder** of the download client on this machine, **Clients** page): read-only in the backend (`/seeding`) and Dyadrr (`/data/seeding`), so a film released locally can still be merged where it seeds. Wayfinderr never writes or deletes there |

## Backend

| Variable | Default | Description |
|---|---|---|
| `DATA_DIR` | – | The folder that holds all the others, as the backend sees it. With it, `WATCH_DIR`, `SERIES_WATCH_DIR`, `RIP_SOURCE_DIR`, `RIP_WORK_DIR` and `LOCAL_RELEASE_DIR` are not read: the folders are chosen in **Settings** → *Folders*, and the jobs are in `<DATA_DIR>/.wayfinderr`. *Fixed in compose* (`/data`) |
| `WATCH_DIR` | `/makemkv-output` | Without `DATA_DIR`: folder watched for new `.mkv` files, subfolders included. The merged films are written there too |
| `SERIES_WATCH_DIR` | – | Without `DATA_DIR`: folder watched for the WEB-DL films and the episodes of the series of the plan, with `PUBLISH_ENABLED`; empty: none |
| `WATCH_USE_POLLING` | `false` | Poll the folder instead of using file events: needed on Docker Desktop (Windows/macOS) and network shares |
| `DATABASE_URL` | `file:./data/wayfinderr.db` | SQLite file, relative to `backend/prisma/` (`file:../data/wayfinderr.db` in `backend/.env.example`). *Fixed in compose*: `/app/data`, the `wayfinderr-data` volume |
| `PORT` | `3001` | Backend port. *Fixed in compose* (not published) |
| `LISTEN_HOST` | – | The address the backend answers on, for example `127.0.0.1` for this machine only; empty: every one. The Windows installer sets it. *Not in compose* |
| `NODE_ENV` | `development` | `production` in the Docker image |
| `MAX_CONCURRENT_UPLOADS` | `2` | Uploads running at the same time (never more than one per server) |
| `DELETE_AFTER_UPLOAD` | `false` | Delete the local `.mkv` once it is on the server |
| `SSH_PRIVATE_KEY_PATH` | – | SSH private key for the servers and download clients saved without a password. With Docker, add it to the backend's `environment` and mount the key file read-only |
| `WAYFINDERR_SETUP_CODE` | random | Fixed setup code for creating the first user (the administrator), instead of the one printed in the log |

### Access

The same settings are on the **Access** page of the web UI (administrators only). A variable set here always wins: the page shows the field as *Set in compose* and read only. Left out (or empty), the value saved on the page applies, else the default. A variable with an invalid value is ignored, with a warning in the log.

| Variable | Default | Description |
|---|---|---|
| `SESSION_TTL` | `7d` | How long a sign-in lasts: a number and `m`, `h` or `d` (`30m`, `12h`, `7d`), from `5m` to `365d`. A shorter one also ends the sessions already open that are older. API keys never expire |
| `SESSION_SLIDING` | `true` | `true`: the duration counts from the last use, so a device in use stays signed in; `false`: from the sign-in |
| `OIDC_ENABLED` | `false` | `true`: sign-in with OIDC for the users who link their account ([User guide](usage.md#sign-in-with-oidc)). Works once `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `PUBLIC_URL` are set; the password always works |
| `OIDC_PROVIDER_NAME` | `OIDC` | The name on the buttons: *Sign in with …*, *Link to …* |
| `OIDC_ISSUER` | – | The provider's issuer, as in its discovery document (`…/.well-known/openid-configuration`), e.g. `https://auth.example.org/application/o/wayfinderr/` |
| `OIDC_CLIENT_ID` | – | The client ID given by the provider |
| `OIDC_CLIENT_SECRET` | – | The client secret; empty for a public client (PKCE only). Never shown on the Access page |
| `OIDC_SCOPES` | `openid profile` | Separated by spaces, with `openid` |
| `PUBLIC_URL` | – | The address users open Wayfinderr at, without a path, e.g. `https://wayfinderr.example.org`. The redirect URI to give the provider is this followed by `/api/auth/oidc/callback` |

### Logs

| Variable | Default | Description |
|---|---|---|
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` |
| `LOG_RETENTION_DAYS` | `30` | Days of log history kept on disk (the **Logs** page), today included. `0`: forever |
| `LOG_MAX_SIZE_MB` | `500` | Most space of the whole log folder; past it the oldest days go first. `0`: no limit |
| `LOG_DIR` | `<database folder>/logs` | Where the log history is kept |

### Automatic ripping

See [Automatic ripping](usage.md#automatic-ripping). Needs the `makemkv` service.

| Variable | Default | Description |
|---|---|---|
| `RIP_ENABLED` | `false` | Rip the film discs that finish downloading in the downloads folder |
| `RIP_SOURCE_DIR` | `/downloads` | Without `DATA_DIR`: the downloads folder, as the backend sees it |
| `RIP_WORK_DIR` | `<WATCH_DIR>/.wayfinderr` | Without `DATA_DIR`: folder shared with the MakeMKV runner (jobs, rips in progress) |
| `RIP_EXISTING` | `false` | Also rip the downloads already there when ripping is first turned on |
| `RIP_QUIET_MINUTES` | `10` | A download is complete when nothing in it changed for this long |
| `RIP_MIN_LENGTH` | `2700` | Seconds: shorter titles are never the film |
| `RIP_LANGUAGE` | `it` | Language always kept (ISO 639-1), besides the film's original one. Merging needs `it` |
| `TMDB_API_KEY` | – | themoviedb.org API key (v3) or read access token. Empty, it is set in **Settings** → *Rips*. Without it every rip waits for a choice, and torrents are matched only by names in the same language |
| `TMDB_LANGUAGE` | `it-IT` | Language of the title used for the file name |
| `TMDB_API_URL` | `https://api.themoviedb.org/3` | TMDB API address (a proxy, tests) |

### Tools

All of them are in the Docker image; for a local run install them, or point these at them.

| Variable | Default | Description |
|---|---|---|
| `UNRAR_PATH` | `unrar` | unrar, for RAR archives (Windows: `C:/Program Files/WinRAR/UnRAR.exe`) |
| `MAKEMKVCON_PATH` | – | Only for the Windows service, which sets it by itself: the `makemkvcon` of MakeMKV installed on this PC, instead of the container; `auto` looks where it installs itself. It changes the MakeMKV settings of the user Wayfinderr runs as |
| `MKVMERGE_PATH` | `mkvmerge` | mkvmerge (MKVToolNix): rip a Blu-ray without MakeMKV, join discs |
| `SEVENZIP_PATH` | `7zz` | 7-Zip: read an ISO without MakeMKV |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg 7+ with the `dvdvideo` input: rip a DVD without MakeMKV |
| `FFPROBE_PATH` | `ffprobe` | ffprobe: the tracks of every file |

### Merge

| Variable | Default | Description |
|---|---|---|
| `MERGE_ENABLED` | `false` | Merge two rips of a film with Dyadrr (needs the `dyadrr` service and `RIP_LANGUAGE=it`). See [Merge with Dyadrr](usage.md#merge-with-dyadrr) |
| `MERGE_VIDEO_CHECK` | `off` | Dyadrr's video check when the checkpoints of a pair disagree: `off`, `diagnose` (the refusal says whether the video is at a constant offset) or `merge` (the pair can be merged at the video's offset, after you confirm it). It decodes the video: minutes more with few CPUs. The starting value: **Settings** → *Merge* changes it. See [Video check](usage.md#merge-with-dyadrr) |
| `LOCAL_RELEASE_DIR` | – | Without `DATA_DIR`: the release folder of a local release, as the backend sees it: a film released locally is paired where it seeds, and Dyadrr reads it there. Empty: not mounted |

### Publishing

The publishing module (the **Missing** and **Plan** pages): the series, sagas and collections you uploaded to a UNIT3D tracker and the parts of them still missing there, and the plan of the films to release. See [Missing](usage.md#missing) and [Plan](usage.md#plan). It runs inside the backend, in a thread of its own, on the same database.

Only `PUBLISH_ENABLED` is read just from the environment. The other settings are also in the web UI (**Settings** → *Publishing*, *Webhook* and *ListO*, administrators only): a variable set here always wins and the field is locked there; left out (or empty), the value saved in the GUI applies, else the default. Keys are never shown back.

| Variable | Default | Description |
|---|---|---|
| `PUBLISH_ENABLED` | `false` | Turns the module on: the **Missing** and **Plan** pages, the nightly check and the searches on Prowlarr |
| `UNIT3D_URL` | – | The tracker's address, e.g. `https://tracker.example.org` |
| `UNIT3D_API_KEY` | – | Your API key on the tracker (its settings → API key): your uploads and the torrents of a series, a saga, a film |
| `MDBLIST_API_KEY` | – | mdblist.com key (account preferences): only for the collections of films or of series from MDBList lists |
| `PROWLARR_URL` | – | Prowlarr's address, e.g. `http://192.0.2.10:9696`: the best version of each film, and the full discs of the plan |
| `PROWLARR_API_KEY` | – | Prowlarr's API key (Settings → General) |
| `PROWLARR_RECHECK` | `7d` | How often each film is searched again on Prowlarr: days (`7d`) or hours (`36h`) |
| `QUALITY_LADDER_MOVIES` | `2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL` | The [ladder of the qualities](usage.md#ladder-of-the-qualities) of the films: steps "resolution type" (Remux or WEB-DL, the only acceptable types), best first, separated by commas; a step holds that type from that resolution up, a Full Disc counts as a Remux; what is on no step does not count. Also in *Settings* → *Publishing*, *Ladders of the qualities* |
| `QUALITY_LADDER_SERIES` | `2160p WEB-DL, 1080p WEB-DL` | The ladder of the series, written the same way |
| `PUBLISH_CHECK_AT` | `04:00` | Time of the nightly check, in the backend's time zone: UTC in Docker, unless you add `TZ` (e.g. `TZ=Europe/Rome`) to the backend's `environment` |
| `SERIES_FILE_NAME` | `{serie}_{SxxExx}_{episodio}.{servizio}` | How the files of the [series](usage.md#series-in-the-plan) are named, without the extension: `{serie}` and `{SxxExx}` are needed, `{episodio}`, `{servizio}` and `{anno}` are not (`{series}`, `{episode}`, `{service}`, `{year}` in English) |
| `SERIES_SERVICES` | Netflix, Amazon, Disney+… | The streaming services, `Name = TAG`, one a line (in `.env`, split by commas): the name in the file, the tag in the release name. The list replaces the default one |
| `SERIES_RELEASE_NAME` | `{serie}.{SxxExx}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}` | The release name of an episode, and of a pack, where `{SxxExx}` is the season alone; an empty part goes with its dot |
| `SERIES_METHOD` | `single` | How the episodes go: `single` each on its own, `pack` a whole season at a time, once every episode is there. Each series of the plan, and each season, can go another way |
| `SERIES_AFTER` | `upload` | What an episode or a pack does once ready: `upload` to the servers, `local` release on this machine, `pause` until you say. Each series of the plan can do otherwise |
| `FILM_WEB_FILE_NAME` | `{titolo}_{anno}.{servizio}` | How the files of the [WEB-DL films](usage.md#films-from-a-web-dl) are named, without the extension: `{titolo}` and `{servizio}` are needed, `{anno}` is not (`{title}`, `{service}`, `{year}` in English). The services are the ones of `SERIES_SERVICES` |
| `FILM_WEB_RELEASE_NAME` | `{titolo}.{anno}.{versione}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}` | The release name of a WEB-DL film: `{titolo}` and `{anno}` are needed; an empty part goes with its dot. The ripped films keep theirs |
| `FILM_WEB_AFTER` | `upload` | What a WEB-DL film does once ready: `upload` to the servers, `local` release on this machine, `pause` until you say |
| `PLAN_WEBHOOK_URL` | – | Address called when a film is added to the plan ([Plan webhook](usage.md#plan-webhook)); empty: no call |
| `PLAN_WEBHOOK_METHOD` | `POST` | `POST`, `PUT`, `PATCH` or `GET` (sent without a body) |
| `PLAN_WEBHOOK_HEADERS` | – | Headers of the call, one `Name: value` a line (in `.env`, split them with `\n`), e.g. `Authorization: Bearer …`; kept like a key, never shown back |
| `PLAN_WEBHOOK_BODY` | – | Model of the body with placeholders, e.g. `{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}`; empty: every value as JSON |
| `LISTO_URL` | – | Address of [ListO](usage.md#listo), e.g. `https://list.example.org`; empty: off. Each user connects their own list with a token, from the account menu: there is no variable for it |

The check also needs `TMDB_API_KEY` (above): the seasons of a series, the films of a saga, and the films added to the plan.

## Frontend (build time)

Compiled in by `next build` (`npm run build`, or the Docker build arguments): changing them means
rebuilding.

| Variable | Default | Description |
|---|---|---|
| `BACKEND_URL` | `http://wayfinderr-backend:3001` (Docker image), `http://localhost:3001` (local run) | Where the frontend server proxies `/api`, `/health` and `/ws` |
| `APP_VERSION` | `package.json` version | Version shown in the sidebar (CI passes the release tag) |
| `GIT_COMMIT` | `git rev-parse HEAD` | Commit shown next to the version |
| `NEXT_DIST_DIR` | `.next` | Build folder (the screenshots script builds into its own) |

## Frontend (HTTPS)

Read when the frontend starts (`npm start`, the Docker image). Without `HTTPS_DOMAIN` the frontend
serves the app on its port over plain HTTP, as always; with it, the same port speaks HTTPS only, with
the certificate copied in by hand. See [Built-in HTTPS](deployment.md#built-in-https).

| Variable | Default | Description |
|---|---|---|
| `HTTPS_DOMAIN` | – | The app's domain, e.g. `wayfinderr.example.com` (a host name, no wildcard, no port): turns HTTPS on. The certificate must cover it. A wrong value stops the frontend with the reason in the log |
| `HTTPS_CERT_DIR` | `certs` in the frontend folder (`/app/certs`, the `wayfinderr-certs` volume, in the image) | Folder with `fullchain.pem` and `privkey.pem`, reloaded when they change |
| `PORT` | `3000` | The app's port: plain HTTP, or HTTPS with `HTTPS_DOMAIN` (Next.js then runs on 3100, on `127.0.0.1` only). In Docker, publish it on the host port you like (`"8443:3000"`) |
| `LISTEN_HOST` | – | The address the app answers on over plain HTTP; empty: every one |

`HTTPS_CERT_SOURCE`, `ACME_*`, `HTTPS_PORT` and `HTTP_PORT` (Let's Encrypt and the ports 443 and 80,
up to 0.41) are no longer read: the log says so when one is still set.

## MakeMKV container

The `makemkv` service: [jlesage/makemkv](https://github.com/jlesage/docker-makemkv) plus the rip
runner. Its own settings (`USER_ID`, `GROUP_ID`, `TZ`, the GUI password…) are in jlesage's
documentation; set `USER_ID`/`GROUP_ID` to the owner of the watch folder.

| Variable | Default | Description |
|---|---|---|
| `MAKEMKV_KEY` | `BETA` | Registration key, or `BETA` for the free beta key |
| `WAYFINDERR_RUNNER` | `1` | `0` turns the rip runner off (MakeMKV's GUI only) |
| `WAYFINDERR_CACHE_MB` | `1024` | Read cache of a rip |
| `WAYFINDERR_POLL_SECONDS` | `3` | How often the runner looks for new jobs |

## ITTUP container

The `ittup` service: [ITTUP](https://pypi.org/project/ittup/) as published, plus the runner of the
[local release](usage.md#with-ittup). Its keys are set in **Settings** → *Local release*, not here.

| Variable | Default | Description |
|---|---|---|
| `ITTUP_CONFIG_DIR` | `/ittup` | In the **backend**: where it sees ITTUP's volume (`ittup-config`), with `ittup_config/ittup.json` in it. *Fixed in compose*, at the same path in the two containers |
| `WAYFINDERR_DATA_DIR` | `/data` | The single folder, as ITTUP sees it: the same path as in the backend and in qBittorrent. *Fixed in compose* |
| `WAYFINDERR_POLL_SECONDS` | `1` | How often the runner looks for new jobs |

## In the web UI

| Where | What |
|---|---|
| **Servers** | Upload servers: type, SSH login, remote folder, media policy (skip files without Italian, or always upload), Ultra-API token, tracker release settings |
| **Clients** | qBittorrent clients: WebUI login, category, removal rules, low-space pause, local release; a client of another machine has the role *search only*: only searched for twins, with an SSH login and its downloads folder to fetch them ([User guide](usage.md#merge-with-dyadrr)) |
| **Settings** → *Rips* | Paths never ripped, folders never searched, "downloads arrive complete" |
| **Settings** → *Merge* | Dyadrr's choices (fixed or asked each time), what happens to the two files after a merge, the merged file uploaded by hand (the default) or at once |
| **Settings** → *Local release* (administrators) | Where a ripped or merged film goes once ready, ITTUP's keys (tracker, TMDB, TheTVDB, image hosts), screenshots, categories and tag in qBittorrent ([User guide](usage.md#with-ittup)) |
| **Settings** → *Compose* (administrators) | Nothing to change: the variables set only here, with the value in use ([User guide](usage.md#variables-of-the-compose)) |
| **Users** (administrators) | The users: add, new password, enable/disable, make or remove administrator, sign out everywhere, new API key, delete ([User guide](usage.md#users)) |
| **Access** (administrators) | Session duration and renewal while in use, sign-in with OIDC and its **Test** (`SESSION_TTL`, `SESSION_SLIDING`, `OIDC_*`, `PUBLIC_URL`: compose wins) |
| **Settings** → *Publishing*, *Webhook* and *ListO* (administrators) | Tracker, MDBList and Prowlarr settings (`UNIT3D_*`, `MDBLIST_API_KEY`, `PROWLARR_*`, `PUBLISH_CHECK_AT`, `PLAN_WEBHOOK_*`, `LISTO_URL`: compose wins), and the import from bookrr ([User guide](usage.md#missing)) |
| **Missing** | Minimum quality, banned release groups, lists of films or of series followed on MDBList, the choices on each part |
| **Plan** | The films to release, their version and .torrent files; in **Download**, the client, category, tags and folder the sources go to by default ([User guide](usage.md#plan)) |
| Account menu | Change password, your API key (`X-Api-Key`), your list on [ListO](usage.md#listo), link or unlink your OIDC account, sign out everywhere (your devices) |
| Sidebar | Theme and accent color (kept in the browser) |
