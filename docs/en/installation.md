# Installation

[Italiano](../it/installation.md)

Four ways to run Wayfinderr. Pick one, then [create the account](#create-the-account)
and [add the servers](#add-the-servers).

| Method | For | Builds anything? |
|---|---|---|
| [A. Docker Compose, prebuilt images](#a-docker-compose-prebuilt-images) | a Linux server or NAS, Docker Desktop | no: images from `ghcr.io` |
| [B. Docker Compose, built from source](#b-docker-compose-built-from-source) | changes of your own, an architecture without images | yes, locally |
| [C. Local run, no Docker](#c-local-run-no-docker) | development, a PC without Docker | `npm` only |
| [D. Windows, with the installer](#d-windows-with-the-installer) | a Windows PC or server | no |

Every setting is listed in [Configuration](configuration.md). To publish it on a domain with
HTTPS, built into the frontend or behind a reverse proxy, see [Deployment](deployment.md#built-in-https).

## Requirements

- **Upload servers** reachable over SSH/SFTP: Ultra.cc slots, other seedboxes (Whatbox, Feral…) or
  any SSH server (VPS, NAS, a machine on the LAN). A password or an SSH key for each.
- **Docker** with Compose v2 (methods A and B), or **Node.js 20.19+** and **ffmpeg/ffprobe** on the
  `PATH` (method C).
- A recent browser: Chrome or Edge 111, Firefox 128, Safari 16.4, or later.
- Optional: **MakeMKV** (a registration key, or the free `BETA` key) to rip discs, **qBittorrent**
  with its WebUI to clean up torrents, a **TMDB** API key to name the rips, **Dyadrr** to merge two
  rips of a film.

## A. Docker Compose, prebuilt images

The images are built by GitHub Actions for `linux/amd64` and `linux/arm64` (Raspberry Pi 4/5, ARM
NAS) and published on `ghcr.io` (see [Docker images](#docker-images)).

```bash
git clone https://github.com/TehMaat/wayfinderr.git
cd wayfinderr
cp .env.example .env
```

Edit `.env`: at least `DATA_DIR`, the folder that holds the downloads and the films. Inside it
Wayfinderr uses these folders, made if missing; **Settings** → *Folders* changes their names:

```
DATA_DIR/
├── downloads/    full discs and RAR archives, from the torrent client
├── rip/          the .mkv files made from the discs: the watch folder
├── webdl/        the WEB-DL films and episodes
├── merge/        the films merged by Dyadrr
├── seeding/      the films released on this machine
└── .wayfinderr/  jobs and temporary files (always this name)
```

They must all be on the same disk. On Windows/macOS (Docker Desktop) or a network share also set
`WATCH_USE_POLLING=true`: file events do not reach the container from there.

```bash
docker compose pull
docker compose up -d
docker compose logs -f wayfinderr-backend
```

Open http://localhost:3000, or `http://<host-ip>:3000` from the LAN. The browser talks only to the
frontend, which proxies `/api`, `/health` and the `/ws` WebSocket to the backend over the compose
network; the backend publishes no port. Migrations run by themselves at every start.

The data (servers, history, login account, logs) lives in the `wayfinderr-data` volume and survives
updates. `./scripts/setup.sh`, `./scripts/start.sh` and `./scripts/stop.sh` wrap the same commands.

### Optional services

| Profile | Service | Start it with | What it does |
|---|---|---|---|
| `makemkv` | `makemkv` | `docker compose --profile makemkv up -d` | MakeMKV ([jlesage/makemkv](https://github.com/jlesage/docker-makemkv), web GUI on port 5800) plus the runner of the [automatic rips](usage.md#automatic-ripping) |
| `merge` | `dyadrr` | `docker compose --profile merge up -d` | [Dyadrr](https://github.com/TehMaat/dyadrr), for [merging](usage.md#merge-with-dyadrr) two rips of a film |
| `ittup` | `ittup` | `docker compose --profile ittup up -d` | [ITTUP](https://pypi.org/project/ittup/), for [releasing the films on this machine](#local-release-with-ittup) |

Or set `COMPOSE_PROFILES=makemkv,merge,ittup` in `.env` (those you want), and plain `docker compose up -d`
starts them too.
To rip a physical disc with the MakeMKV container (Linux host with an optical drive), uncomment the
`devices` section of the `makemkv` service. Set its `USER_ID`/`GROUP_ID` to the owner of `DATA_DIR`.
For the rips you start by hand in MakeMKV's own GUI, choose `/data/rip` as the output folder there:
`/output` is no longer a folder of the host.

### Local release with ITTUP

To upload the films to the tracker and seed them from this machine, without SSH:

1. Set `DATA_DIR`: with a compose of before 0.93.0, [go over to it](#one-folder-for-everything) first.
2. Start the container: `docker compose --profile ittup up -d`.
3. Mount `DATA_DIR` in qBittorrent at `/data`, the path Wayfinderr and ITTUP have: ITTUP tells qBittorrent
   where the file is, and qBittorrent looks for it there. In the compose of qBittorrent:

   ```yaml
   volumes:
     - /mnt/data:/data   # the DATA_DIR of Wayfinderr
   ```

   With qBittorrent installed on the Linux host, a link does the same: `sudo ln -s /mnt/data /data`.
4. Set its keys in **Settings** → *Local release*, and turn it on in the client
   ([User guide](usage.md#with-ittup)).

Its keys and its .torrent files are in the `ittup-config` volume.

### Update

```bash
docker compose pull
docker compose up -d
```

(with `--profile …` on both commands for the optional services, unless `COMPOSE_PROFILES` is set).
To stay on a release, set `WAYFINDERR_TAG=0.32.1` in `.env` instead of `latest`.

### One folder for everything

Since 0.93.0 the compose mounts one folder, `DATA_DIR`, instead of four (`MAKEMKV_OUTPUT_DIR`,
`SERIES_DIR`, `DOWNLOADS_DIR`, `SEEDING_DIR`). Your compose file of before keeps working: go over when
you like. With the new one and no `DATA_DIR`, Compose stops and says so, and nothing starts.

1. Your folders must be on the same disk, under a common folder: `/mnt/data/MakeMKV` and
   `/mnt/data/torrents` have `/mnt/data`. If they are not, move them there first.
2. Let the rips, the merges and the uploads in progress end, and copy the `wayfinderr-data` volume.
3. Take the new `docker-compose.yml`, set `DATA_DIR=/mnt/data` in `.env`, and Dyadrr 0.44.0 or later if
   you use it. Then `docker compose pull` and `docker compose up -d`, with your profiles.
4. Open **Settings** → *Folders*, say where each folder is (`MakeMKV`, `torrents`…) and confirm. Until
   then nothing runs: no rip, merge or upload.

The uploads, the rips and the pairs already in Wayfinderr follow the folders. A saved path that was in
none of them stays as it is, and the log counts them. The `.wayfinderr` folder left in the watch folder
and in the downloads can be deleted once nothing is being unpacked. To go back, put the old compose file
back: the paths return too.

With 0.94.0 the films Dyadrr merges go in a folder of their own, `merge`. An installation already on
`DATA_DIR` gets it at the first start, with nothing to confirm (`merge-2` if the name is taken); the films
merged before stay with the rips, and so does a WEB-DL film already there. Before going back to the old
compose file, move what is in `merge` into the folder of the rips: there it has no mount of its own.

The downloads and the films being seeded are no longer mounted read-only, since the compose does not know
their names: Wayfinderr itself refuses to change or delete anything in them, and only adds the films it
releases here to the ones being seeded.

## B. Docker Compose, built from source

Same as A, but the images are built on this machine:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

To reach the backend at another address than `http://wayfinderr-backend:3001`, the frontend image
needs the `BACKEND_URL` build argument (it is compiled in):

```bash
docker build --build-arg BACKEND_URL=http://my-backend:3001 -t wayfinderr-frontend:local ./frontend
```

## C. Local run (no Docker)

For who works on the code (on Windows there is [the installer](#d-windows-with-the-installer)). Requirements: [Node.js 20.19+](https://nodejs.org)
and ffmpeg/ffprobe on the `PATH`.

```bash
# 1. Backend
cd backend
cp .env.example .env        # then set DATA_DIR, or WATCH_DIR to your MakeMKV output folder
npm install
npm run db:deploy           # creates the SQLite database
npm run dev                 # API on http://localhost:3001

# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                 # http://localhost:3000
```

Open http://localhost:3000. The frontend proxies `/api`, `/health` and `/ws` to the backend on
`http://localhost:3001`; for another address set `BACKEND_URL` in `frontend/.env` (see
`frontend/.env.example`).

For an always-on install use `npm run build && npm start` in both folders instead of
`npm run dev`. `BACKEND_URL` is compiled in by `npm run build`: rebuild after changing it. After an
update (`git pull`), run `npm install`, `npm run db:deploy` (backend) and the build again.

The optional tools are not bundled here: install `unrar` for RAR archives, MKVToolNix, 7-Zip and
ffmpeg 7+ to rip without MakeMKV, or point `UNRAR_PATH`, `MKVMERGE_PATH`, `SEVENZIP_PATH`,
`FFMPEG_PATH`, `FFPROBE_PATH` at them ([Configuration](configuration.md#tools)).

## D. Windows, with the installer

For 64-bit Windows 11 (or Windows Server 2022 and later), without Docker, git or a terminal.

1. Download `Wayfinderr-Setup.exe` from the [latest release](https://github.com/TehMaat/wayfinderr/releases/latest)
   and open it. It is not signed: if Windows says "Windows protected your PC", choose **More info** →
   **Run anyway**.
2. Choose the folder of the films, on the disk with the most free space. The folders of the downloads,
   the rips, the WEB-DL files and the merged films go in it; their names change in **Settings** → *Folders*.
3. At the end the installer shows the setup code and opens http://localhost:3000:
   [create the account](#create-the-account).

4. To rip discs, install [MakeMKV](https://www.makemkv.com/download/) (before or after, it is the same) and
   write its key and TMDB's in **Settings** → *Rips*. MakeMKV is not included because it is proprietary.

It also installs Dyadrr, ffmpeg, MKVToolNix, 7-Zip and unrar, used by Wayfinderr only.

- **It starts with Windows**, even when nobody signs in: the three services `WayfinderrBackend`,
  `WayfinderrFrontend` and `WayfinderrDyadrr`, each with an account of its own without administrator rights.
- **It opens from that PC only.** To use it from elsewhere, put a reverse proxy with HTTPS in front of it
  ([Deployment](deployment.md)).
- **Where things are**: the programs in `C:\Program Files\Wayfinderr`; the settings (`.env`), the database,
  its copies and the logs in `C:\ProgramData\Wayfinderr`, which only administrators can read.
- **Updating**: open the installer of the new version. The folder, the account and the settings stay, and
  before it touches the database it saves a copy in `backups` (the last three).
- **Uninstalling**: from **Installed apps** in Windows. The films and `C:\ProgramData\Wayfinderr` stay.
- Network folders do not work: the services do not see the drives mapped by your user.

If something goes wrong, look at `setup.log` and the `services` folder in `C:\ProgramData\Wayfinderr`.

## Create the account

Wayfinderr stays closed until its first user, the administrator, exists.

1. Open the app: the first visit shows the setup screen.
2. Copy the one-time **setup code** from the backend log:
   ```bash
   docker compose logs wayfinderr-backend | grep "setup code"
   ```
   (for a local run, the backend terminal). To choose it yourself, set `WAYFINDERR_SETUP_CODE`.
3. Choose a username and a password (at least 8 characters).

Anyone with the setup code can create the administrator: create it **before** exposing the app
outside the LAN. Then add the other users on the **Users** page; forgotten password and the account
menu: see the [User guide](usage.md#users).

## Add the servers

**Servers** → **Add server**, pick the type (Ultra.cc, other seedbox, plain SSH server), fill in the
SSH login and the remote folder, then **Test**. Every field is explained in the
[User guide](usage.md#servers). From then on every new `.mkv` in the watch folder is uploaded.

## Check that it works

```bash
curl http://localhost:3000/health
# {"status":"ok","queue":0}
```

Then copy a small `.mkv` with an Italian audio track into the watch folder: within a minute it shows
on the dashboard and uploads. Something wrong? See [Troubleshooting](troubleshooting.md).

## Docker images

The [`Docker images`](../../.github/workflows/docker-publish.yml) workflow builds them on every push to
`main` and on every `v*` tag:

| Image | Tags |
|---|---|
| `ghcr.io/tehmaat/wayfinderr-backend` | `latest`, `sha-<commit>`, `1.2.3` / `1.2` for git tags `v1.2.3` |
| `ghcr.io/tehmaat/wayfinderr-frontend` | same |
| `ghcr.io/tehmaat/wayfinderr-makemkv` | same (jlesage/makemkv + the rip runner) |
| `ghcr.io/tehmaat/wayfinderr-ittup` | same (ITTUP from PyPI + its runner) |

**Private packages.** New packages on GitHub are private. To pull a private image, log in once with
a [personal access token (classic)](https://github.com/settings/tokens/new?scopes=read:packages) with
the `read:packages` scope:

```bash
docker login ghcr.io -u <github-user>
```

To make an image public: GitHub → your profile → **Packages** → the image → **Package settings** →
**Change visibility** → Public. This cannot be undone.
