<p align="right"><b>English</b> · <a href="README.it.md">Italiano</a></p>

<p align="center"><img src="docs/img/banner.en.jpg" alt="Wayfinderr: rips your film discs, checks the Italian tracks and uploads every MKV to the server with the most free space"></p>

<p align="center">
  <a href="https://github.com/TehMaat/wayfinderr/releases"><img src="https://img.shields.io/github/v/release/TehMaat/wayfinderr?label=version&color=6d28d9" alt="Version"></a>
  <a href="https://github.com/TehMaat/wayfinderr/actions/workflows/docker-publish.yml"><img src="https://github.com/TehMaat/wayfinderr/actions/workflows/docker-publish.yml/badge.svg" alt="CI"></a>
  <a href="docs/en/installation.md"><img src="https://img.shields.io/badge/ghcr.io-wayfinderr-2496ED?logo=docker&logoColor=white" alt="Docker images"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License AGPL-3.0"></a>
  <a href="docs/en/how-its-made.md"><img src="https://img.shields.io/badge/Full-Vibe%20Coded-8a2be2" alt="Full Vibe Coded"></a>
</p>

> [!NOTE]
> **Full Vibe Coded.** Wayfinderr is written entirely with an AI coding assistant, directed and reviewed by its maintainer. [How it's made](docs/en/how-its-made.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/screenshot/en/dashboard-dark.png">
  <img src="docs/img/screenshot/en/dashboard-light.png" alt="Wayfinderr dashboard">
</picture>

<sub>Screenshots with made-up data.</sub>

## What it does

Wayfinderr watches the folder where MakeMKV saves its `.mkv` files. Every new file is checked for
Italian audio and subtitles (ffprobe) and uploaded over SFTP to the server with the most free
space, with retries. Optionally it also rips the film discs that finish downloading, removes the
source torrent from qBittorrent, releases the file on a tracker and merges two rips of the same
film.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/diagrams/workflow.en-dark.svg">
  <img src="docs/img/diagrams/workflow.en-light.svg" alt="How a film goes through Wayfinderr: rip, check, upload">
</picture>

- 🎯 **Smart server choice**: the server with the most free space that can hold the file. Ultra.cc slots (Ultra-API, or SSH while it is down), other seedboxes and plain SSH servers (account quota, else the disk, over SSH)
- 🔍 **Media check**: Italian audio and subtitles read with ffprobe; a per-server policy skips files without them
- 📤 **Reliable transfers**: SFTP to a temporary `.part` file, size check, rename; retries with backoff; unfinished uploads resume after a restart
- 📊 **Live dashboard**: progress, speed and time left over WebSocket; free space of every server and of the local disks
- 💿 **Automatic ripping**: discs (ISO, Blu-ray, DVD, also inside RAR archives) identified on TMDB and ripped with MakeMKV, Italian + original language; anything unsure waits for a choice. Unencrypted discs can be ripped without MakeMKV (mkvmerge, ffmpeg)
- 🧲 **Torrent cleanup**: once uploaded, the source torrent is found (its download, or names and TMDB titles in every language) and removed from qBittorrent
- 🏷️ **Tracker release**: rename on the server and run your tracker upload command in `tmux`, following its output; or release on this machine, with ITTUP in its own container: uploaded and seeding from your qBittorrent, no SSH. The version (Extended, Director's Cut…) can be chosen beforehand, on the rip or in the Plan
- 🔀 **Merge** (in progress): two rips of a film, better video and Italian audio, merged by [Dyadrr](https://github.com/TehMaat/dyadrr) without re-encoding; the twin can also seed in the qBittorrent of another machine, searched only, and be fetched from there over SSH
- ✨ **Dolby Vision 8.1**: Dyadrr can also put the Dolby Vision of a WEB-DL into the HDR10 UHD of a disc, or into the HDR10 version of the same WEB-DL, without re-encoding; you choose the two files, or a film of the Plan waits for both. Two that do not match are refused, with the reason, and stay as they were
- 🧩 **Missing** (optional): for every series, saga and collection you uploaded to a UNIT3D tracker, the parts still missing there and who uploaded the others, against a minimum quality, with banned release groups and lists of films or of series followed on MDBList, films and series apart; and your films that exist in a better version. Checked in a thread of its own, imported from bookrr
- 🗂️ **Plan** (optional): the films you want to release, with the best version of each found with Prowlarr and its full discs; load the .torrent files of the source (two for a merge), send them to a client and follow the download, the rip, the merge and the upload until your release is on the tracker; a webhook of your choice is called for each film added, and each user's list on ListO can follow what they added; the **series** you release from WEB-DL are followed there too: the episodes that arrive in their folder are renamed and uploaded, one by one or as a season pack once the season is complete, or wait for you; a **film** that arrives ready as a WEB-DL is told from the ripped ones by its name, renamed and uploaded the same way
- ⬇️ **Download from the browser**: a rip still on the disk, whole or a clip of a few minutes (the first, the last, or from a time) cut without re-encoding, to look at it before a merge when Wayfinderr runs in the cloud; in a pair's report, the points Dyadrr flags (`SUBFRAME_JUMPS`, `MANY_INCONCLUSIVE`…) from both files with a click, and from the merged file after the merge; the end of the film, with frames where the Italian stops and where the end credits start
- 🔐 **Login**: local users created by an administrator (everyone sees everything), sessions of a duration you choose, an API key per user for scripts, sign-in with OIDC for the users who link their account; one reverse proxy entry is enough
- 🔒 **Built-in HTTPS**: with a certificate you copy in, the app's own port speaks HTTPS, no other container or port; a new certificate is taken up without a restart
- ⚙️ **Settings in one place**: publishing, the plan's webhook, ListO, merge and rip exclusions, a tab each; a red dot says what still has to be set
- 🌗 **Dark and light theme**, five accent colors
- 🌍 **English and Italian**: the browser's language, or the one chosen at the bottom of the sidebar

**Stack**: Node.js 20.19 · Express · Prisma + SQLite · Next.js 16 · WebSocket · Docker Compose (optional)

## Screenshots

| | |
|---|---|
| ![Rips](docs/img/screenshot/en/rips-dark.png) **Rips**: discs found in the downloads, ripped or waiting for a choice | ![Upload details](docs/img/screenshot/en/upload-details-dark.png) **Upload details**: transfer, media info, source torrent, release |
| ![Merge](docs/img/screenshot/en/merge-dark.png) **Merge**: pairs being analyzed and files held for a merge, the refused and the merged ones in their own tabs | ![Servers](docs/img/screenshot/en/servers-dark.png) **Servers**: free space, type and status of every server |

More in the [User guide](docs/en/usage.md).

## Quick start

**On Windows**, without Docker: download `Wayfinderr-Setup.exe` from the [latest release](https://github.com/TehMaat/wayfinderr/releases/latest) and open it ([how it works](docs/en/installation.md#d-windows-with-the-installer)); to rip discs, install [MakeMKV](https://www.makemkv.com/download/) too. With Docker:

1. Get the Compose file and set the folder that holds your downloads and your films:
   ```bash
   git clone https://github.com/TehMaat/wayfinderr.git && cd wayfinderr
   cp .env.example .env        # set DATA_DIR (and WATCH_USE_POLLING=true on Windows/macOS)
   ```
2. Start it: `docker compose up -d`, then open http://localhost:3000.
3. Create the administrator account with the setup code from `docker compose logs wayfinderr-backend | grep "setup code"`, then **Servers** → **Add server** → **Test**.

Every new `.mkv` in the watch folder (`rip` in `DATA_DIR`, or the one chosen in **Settings** → *Folders*) is then uploaded. Other ways to install it (built from
source, locally without Docker), MakeMKV and Dyadrr in Docker, updates:
**[Installation](docs/en/installation.md)**.

## Documentation

| | |
|---|---|
| [Installation](docs/en/installation.md) | Docker Compose, local run, first account and server |
| [Configuration](docs/en/configuration.md) | Every environment variable with its default |
| [User guide](docs/en/usage.md) | Every page and feature, with screenshots |
| [Deployment](docs/en/deployment.md) | Built-in HTTPS or a reverse proxy, backups, logs, updates |
| [Troubleshooting](docs/en/troubleshooting.md) | Common problems |
| [Architecture](docs/en/architecture.md) | How it is built |
| [API](docs/en/api.md) | HTTP endpoints and WebSocket events |
| [Development](docs/en/development.md) | Checks, screenshots, diagrams, branches |
| [How it's made](docs/en/how-its-made.md) | Full Vibe Coded: who writes what |
| [Changelog](CHANGELOG.md) | What changed in every version |

## How it's made

Wayfinderr is **Full Vibe Coded**: code, tests and documentation are written by an AI coding
assistant (Claude Code), while the maintainer decides, checks and approves. The details are in
[How it's made](docs/en/how-its-made.md). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[AGPL-3.0](LICENSE): you can use, study, change and share Wayfinderr; if you distribute a changed version, or offer it as a service over a network, you share its source code under the same license.
