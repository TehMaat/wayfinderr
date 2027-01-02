# User guide

[Italiano](../it/usage.md)

What every page of Wayfinderr does, and how to set up each feature. To install it first, see
[Installation](installation.md); every setting is in [Configuration](configuration.md).

> The screenshots show made-up data (films, servers, torrents): they are taken by
> `scripts/screenshots/run.mjs` from the real app, and taken again whenever the UI changes.

- [How it works](#how-it-works)
- [Create the account](#create-the-account)
- [Users](#users)
- [Dashboard](#dashboard)
- [Uploads](#uploads)
- [Servers](#servers)
- [Automatic ripping](#automatic-ripping)
- [Remove the source torrent](#remove-the-source-torrent)
- [Source .torrent files](#source-torrent-files)
- [Release on the tracker](#release-on-the-tracker)
- [Release locally](#release-locally)
- [Merge with Dyadrr](#merge-with-dyadrr)
- [Missing](#missing)
- [Plan](#plan)
- [Logs](#logs)
- [Look and feel](#look-and-feel)

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/workflow.en-dark.svg">
  <img src="../img/diagrams/workflow.en-light.svg" alt="How a film goes through Wayfinderr">
</picture>

1. **Rip** (optional): a film disc (ISO, Blu-ray or DVD folder, or a RAR archive holding one) that finishes downloading is identified on TMDB and ripped with MakeMKV into the watch folder. MakeMKV used by hand saves there too.
2. **Check**: every new `.mkv` in the watch folder is read with ffprobe. With merging on, a file without Italian audio, or with a twin of the same film around, is held until you decide.
3. **Upload**: the server with the most free space that can hold the file gets it over SFTP, with retries. Then the source torrent can be removed from qBittorrent and the file released on the tracker.

The sidebar follows the same path, in three groups after the **Dashboard**:

| Group | Pages | What for |
|---|---|---|
| **Planning** | Missing, Plan | What is missing, what you are doing, what has arrived. Only with the publishing module on. |
| **Production** | Rips, Merge, Uploads | The files, in the order they go through. |
| **System** | Servers, Clients, Logs, Settings, Users and Access (administrators) | Where Wayfinderr sends the files, and how it is set up. |

The plan acts until a file exists (sources, .torrent files, sending them to a client); from then on the work is in Rips, Merge and Uploads. The list of servers stays at the bottom.

## Create the account

Wayfinderr stays closed until its first user, the administrator, exists.

1. Open http://localhost:3000: the first visit shows the setup screen.
2. Copy the one-time **setup code** from the backend log: `docker compose logs wayfinderr-backend | grep "setup code"` (`docker logs wayfinderr-backend` if the container has that name; the backend terminal for a local run). To choose the code yourself, set `WAYFINDERR_SETUP_CODE` for the backend.
3. Choose a username and a password (at least 8 characters).

Anyone with the setup code can create the administrator: treat that log line as a secret, and create it before exposing the app outside the LAN. Then add the other users on the **Users** page ([Users](#users)).

A sign-in lasts 7 days, renewed while you use Wayfinderr (HttpOnly cookie; the **Access** page changes both). The account menu at the bottom of the sidebar (your username) has **Change password** (signs out your other devices), **API key** (yours, for scripts and other services, sent as `X-Api-Key`), **ListO** (your list there, when an administrator set its address: [ListO](#listo)), **Link to …** your OIDC account when an administrator set it up ([Sign-in with OIDC](#sign-in-with-oidc)), **Sign out** and **Sign out everywhere** (your devices only). After 5 failed attempts in 15 minutes, a client has to wait before trying again.

![Sign-in screen](../img/screenshot/en/login-dark.png)

## Users

Each person has a user of their own, created by an administrator. Everyone sees and does everything (uploads, rips, merges, servers, clients); an **administrator** also has the **Users** and **Access** pages in the sidebar. Each user has their own password, sessions and API key, and the log says who did what (`user` field on the **Logs** page).

![Users](../img/screenshot/en/users-dark.png)

**Add a user**: **Users** → **Add user**, with a username, a first password and, if they should manage users too, **Administrator**. Give them the password: at their first sign-in they choose one of their own before anything else.

![Add user](../img/screenshot/en/user-add-dark.png)

![First sign-in: a password of their own](../img/screenshot/en/new-password-dark.png)

The **⋯** menu of a user has **New password…** (for a forgotten one: their sessions end, they choose a new one at the next sign-in), **Sign out everywhere…**, **New API key…** (the old one stops; they see the new one in their account menu), **Unlink from …** (their OIDC account, see below), **Make administrator** / **Remove administrator**, **Disable…** (signed out at once, no sign-in or API key until enabled again) and **Delete…**. At least one active administrator always remains, and nobody can disable or delete themselves.

### Access

The **Access** page (administrators) sets how long a sign-in lasts (**Session duration**: `30m`, `12h`, `7d`…, 7 days by default) and whether it is renewed while in use (**Renew while in use**, on by default: a device in use stays signed in; off, it counts from the sign-in). A shorter duration also ends the sessions already open that are older. Both can be set in compose instead (`SESSION_TTL`, `SESSION_SLIDING`, see [Configuration](configuration.md#access)): compose always wins, and the page shows the field as *Set in compose*, read only.

![Access](../img/screenshot/en/access-dark.png)

### Sign-in with OIDC

Users can also sign in with an OIDC provider (Authentik, Authelia, Keycloak, Pocket ID…), once they have linked their account. Every user is still created here by an administrator and keeps their password: the provider never creates users, and an account linked to no user never gets in.

**Set up the provider** (an administrator):

1. In the provider, add an OIDC application for Wayfinderr (*confidential* with a client secret, or *public* without one), with the **Redirect URI** shown on the **Access** page: the public address followed by `/api/auth/oidc/callback`, e.g. `https://wayfinderr.example.org/api/auth/oidc/callback`.
2. On the **Access** page, in **Sign-in with OIDC**: **Provider name** (shown on the buttons), **Issuer**, **Client ID**, **Client secret**, **Scopes** (`openid profile` is enough) and **Public address** (the address you open Wayfinderr at). **Save**, then **Test**: it reads the provider's discovery document with the settings saved.
![Sign-in with OIDC on the Access page](../img/screenshot/en/access-oidc-dark.png)

3. Turn on **Enabled** and save. All of these can be set in compose instead (`OIDC_ENABLED`, `OIDC_PROVIDER_NAME`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `PUBLIC_URL`, see [Configuration](configuration.md#access)); compose wins. The client secret is never shown again once saved.

**Link your account** (each user, administrators too): sign in with your password, open the account menu (your username at the bottom of the sidebar) → **Link to …**. Wayfinderr sends you to the provider; sign in there and you are back, linked. From then on the sign-in screen's **Sign in with …** works for you, and so does your password. **Unlink from …** in the same menu undoes it; an administrator can unlink anyone from the **⋯** menu on the **Users** page, where the **Linked account** column shows the name each user is linked as.

![Link to the provider](../img/screenshot/en/account-oidc-dark.png)

A session started with the provider lasts as one started with the password (the **Session duration** above). **Sign out** ends the Wayfinderr session only: you stay signed in to the provider, so the next **Sign in with …** may not even ask for a password.

### Locked out

From the backend's command line (servers and history are always kept):

```bash
docker compose exec wayfinderr-backend node dist/cli.js user-list                # the users, their role and state
docker compose exec wayfinderr-backend node dist/cli.js user-password <username> # a new random password, to change at the next sign-in
docker compose exec wayfinderr-backend node dist/cli.js user-enable <username>   # enable a disabled user
docker compose exec wayfinderr-backend node dist/cli.js user-admin <username>    # make them an administrator (and enable them)
docker compose exec wayfinderr-backend node dist/cli.js oidc-unlink <username> # unlink their OIDC account: password only
docker compose exec wayfinderr-backend node dist/cli.js oidc-off                 # turn off sign-in with OIDC (when set on the Access page)
docker compose exec wayfinderr-backend node dist/cli.js auth-status              # the access settings and where each comes from
docker compose exec wayfinderr-backend node dist/cli.js reset-auth               # delete every user and the settings of the Access page
# local run: cd backend && npm run build && node dist/cli.js <command>
```

After `reset-auth` reopen the page and create the administrator again with the new setup code from the log. A setting from compose is never changed by these commands: change it in `.env`.

## Dashboard

![Dashboard](../img/screenshot/en/dashboard-dark.png)

The first page: what is uploading now (progress, speed, time left), the counters (completed, uploading, queued, failed), the free space of every server and the disks of this machine (watch folder, downloads, database; one bar per disk). A banner shows the rips and merges waiting for a choice. The bar at the bottom shows the total speed, the queue, the servers online and whether live updates are connected.

## Uploads

![Uploads](../img/screenshot/en/uploads-dark.png)

Every file Wayfinderr has seen, newest first: its status, size, server, Italian tracks, source torrent and release. Search by file, release or torrent name or hash; filter by status; pick the columns to show. Select several uploads to retry, stop or delete them together.

A file is picked up once its size has been stable for 30 seconds. The watch folder, subfolders included, is also rescanned every 30 seconds, so files the watcher misses (Docker Desktop, network shares) are still picked up within a minute or two. Up to `MAX_CONCURRENT_UPLOADS` uploads run at once, one per server. An upload is written to a temporary `.part` file, its size checked, then renamed; a failed one is retried with backoff, and the uploads unfinished when Wayfinderr stops resume at the next start. With `DELETE_AFTER_UPLOAD=true` the local file is deleted once it is on the server.

Open an upload for its details: the transfer, the file and its media info (video, every audio and subtitle track), the source torrent and the tracker release.

![Upload details](../img/screenshot/en/upload-details-dark.png)

### Download a file or a clip

While an upload's file is still on this machine (in the folder it arrived in, or unpacked next to the downloads), it can be downloaded from the browser: handy when Wayfinderr runs on a server in the cloud and you want to look at a rip, or at the two files of a pair before merging them. **Download** on the upload's page and on every held file in **Merge**, and **Download file** / **Download a clip…** in an upload's menu:

- **Whole file**: the MKV as it is. An interrupted download resumes (the browser asks for the part still missing); a download paused for more than 5 minutes is cut by the frontend proxy, and resumes the same way.
- **A clip…**: a few minutes cut without re-encoding, to check the tracks, the sync or how the film opens and ends without downloading tens of GB. The first minutes, the last ones, or from a time (`1:52:30`), 5 minutes by default (up to 30); the dialog shows the part of the film and about how big it is. The first and the last minutes of the two files of a pair show where they open or end differently (the *edge mismatch* Dyadrr reports). The clip costs a few seconds of one CPU (no decoding, no GPU), reads only its part of the file, and goes straight to the browser with no temporary file. Every track is kept; copied as it is, the video starts on the keyframe before the start, a few seconds earlier, and the clip's time starts at 0: its name says where it comes from (`Film (2001) 2160p - 01.52.30-01.57.30.mkv`).

A film released locally, read where it seeds, is not downloaded from here: it has its .torrent. Downloading changes nothing: a held file stays held, and an upload or a merge does not wait for it.

![Download a clip](../img/screenshot/en/download-clip-dark.png)

#### Clips at the points of a report

Dyadrr's warnings and refusals say how many points of the film are off (`16 measure(s) match within a frame…`, `4 of 30 checkpoints are inconclusive`), not where. In a pair's report, under each of them that is about points of the film, **Clips at** lists those points with their time on the better video and, when they matched, how far from the offset S (`45:12 +26.9 ms`):

| Code | Points |
|---|---|
| `SUBFRAME_JUMPS` | anchors, checkpoints and searches past the edges less than a frame from S, beyond the tolerance |
| `MANY_INCONCLUSIVE` | the inconclusive checkpoints (silence, or a peak at S that is not unique) |
| `CHECKPOINT_CONTRADICTION` | the anchors and checkpoints at another offset; if there are none, the searches past the edges where the film continues at another offset |
| `CHECKPOINT_UNMATCHED` | the checkpoints that match nowhere |
| `VIDEO_OFFSET` | the checkpoints contradictory or without a match, where the offset comes from the video |
| `EDGE_CONTINUES_ELSEWHERE` | the searches past the edges at another offset |

A click on a time opens the point in **both files** side by side: the frame of the better video at the centre of the stretch Dyadrr measured, and the frame of the Italian file at the same moment of the film by the offset S, with the frames two seconds before and after (for scenes that hardly move). When the point matched more than half a frame away from S, a third column shows the Italian file where it matched. The same picture means that the video there is lined up with S (or with the offset of that point); another shot means a cut or a different scene there. A frame is an instant: it shows the video lined up within a few frames, not the audio in sync. The frames are read from the files with ffmpeg, without changing them (see `GET /api/uploads/:id/frame` in the [API](api.md)); once the Italian file is deleted only the better video (or the merged file) is shown.

The same dialog downloads that stretch from **both files** of the pair, cut as above: in the better video around the point, in the Italian file at the same moment of the film, moved by the offset where that point matched (by S when it matched nowhere), so the two clips show the same scene. 1 minute by default, up to 30, centred on the stretch Dyadrr measured; the dialog shows where each clip starts and about how big it is. The browser may ask once to allow downloading several files. A file no longer on this machine cannot be cut: the dialog says which.

In the report of a **merged** pair the dialog also offers **Download the merged file**: the same stretch of the merged file, at the same time as the better video (the merged file has its timeline), to hear the Italian audio over the better video, where a warning such as `SUBFRAME_JUMPS` says it is off by a few ms. The button is there while the merged file is still on this machine (in the watch folder, picked up as an upload), also when the two files of the pair have been deleted after the merge. At a point before the Italian starts, or after it ends, the dialog says that there the merged file has no Italian audio.

![The points behind the warnings of a report](../img/screenshot/en/report-spots-dark.png)

![A point seen in both files and downloaded from both](../img/screenshot/en/report-clips-dark.png)

![A point of a merged pair: the frames of the merged file, and its clip](../img/screenshot/en/report-merged-clips-dark.png)

### The end of the film

With Dyadrr 0.33.0 or later the report of a pair has a **Film ending** section: Dyadrr recognizes where the end credits of the better video start (from the end of the subtitles, the last chapter, the center channel that goes quiet and the dark frames with few cuts) and checks that the Italian does not stop before them (`ENDING_WITHOUT_ITALIAN`). The section shows:

- a bar of the last minutes of the film, with where the Italian stops and where the credits start, and the time of each of the four signals (those that agree highlighted). If the Italian stops before the credits, the stretch in between is red, with its minutes of film without Italian; when the credits are not recognized it says why;
- **frames around the start of the credits**, from the better video: 1 minute and 20 s before, at the start, 20 s and 1 minute after. Before it you should see the film, after it text on black;
- when the credits are not recognized, **frames at the signals Dyadrr found** instead, and where it started reading the video (for example on a MakeMKV rip whose index has only the video): look at them to see where the credits start;
- **frames where the Italian stops**, side by side: the better video, which goes on without Italian, and the Italian file at the same point of the film. If the Italian file shows another scene (or its own credits), its ending is different;
- **clips** of both files at the two points, ready to download as above (and of the merged file, for a merged pair).

Frames are read by Wayfinderr when the section is shown, from the files still on this machine (the better video, or the merged file once the two files are deleted), and kept in a cache. A frame of a 4K film takes a few seconds.

![The end of the film in a pair's report](../img/screenshot/en/report-ending-dark.png)

![The end of the film with the credits not recognized: frames at Dyadrr's signals](../img/screenshot/en/report-ending-unrecognized-dark.png)

### The timeline

The report of a pair has a **Timeline** section: **Show the timeline** shows the better video from the start to the end of the film, a frame every minute (or every 30 s or 5 minutes), to see where the end credits really start, or where something changes, without opening the file. Under the frames are the points of the report: where the film in common and the Italian start and stop, and where the end credits start. A click on a frame shows the same point in both files, with the clips to download, as for the points of a warning.

Nothing is read until the timeline is opened; then the frames are read a few at a time as they come into view, so a film of two hours (about 120 frames) fills in while you scroll. To be quick, each frame of the timeline is the nearest key frame before its time (on a Blu-ray, usually less than a second before); a click and the choice of a point show the exact frame instead. It needs the better video (or the merged file) still on this machine, like the other frames.

![The timeline of a pair's report, a frame every 5 minutes](../img/screenshot/en/report-timeline-dark.png)

### Marking the start of the end credits

When Dyadrr does not recognize the end credits, or recognizes them in the wrong place, you can mark where they start (with Dyadrr 0.35.0 or later, on a pair that is not being analyzed or merged). The small flag under a frame, in **Film ending** or in the timeline, opens the frames every 5 s from half a minute before to half a minute after it: choose the first frame of the credits and confirm. The start is saved on the pair ([see below](#points-marked-by-hand-saved-then-merged)) and Dyadrr gets it as `--credits-start`: the ending check (the Italian must not stop before the credits) and the coverage use it instead of the start Dyadrr measured, and the merge uses it too.

**Film ending** then says that the start was marked by hand, and where the signals put it (if they recognize the credits); **Use the start Dyadrr measured** takes it away.

![Choosing the first frame of the end credits, every 5 s](../img/screenshot/en/report-credits-start-dark.png)

![The end of the film checked from the start marked by hand](../img/screenshot/en/report-ending-by-hand-dark.png)

### Marking where the film in common starts and ends

When the two files are the same film only up to a point (another ending, an extra scene, a different intro) and Dyadrr does not find it by itself, you can tell it where the film in common starts or ends (with Dyadrr 0.36.0 or later, on a pair that is not being analyzed or merged). The flag under a frame of the timeline opens the frames every 5 s around it: choose **Film in common starts** or **Film in common ends**, then the frame, and confirm. The boundary is saved on the pair ([see below](#points-marked-by-hand-saved-then-merged)) and Dyadrr gets it as `--common-start` or `--common-end`: Dyadrr looks for the film in common only between the boundaries, does not read beyond them, and cuts the Italian there without asking; the merge uses them too. The coverage and the ending check stay: an end marked long before the end of the film, or before the end credits, can make the pair refused.

A boundary beyond the one Dyadrr measures widens the film in common up to it from Dyadrr 0.37.0 (`COMMON_BOUNDARY_EXTENDED`), unless Dyadrr finds the film going on at another offset in between (`COMMON_BOUNDARY_IGNORED`); before 0.37.0 it was never used. Above the timeline the report says which boundaries were marked by hand, whether Dyadrr used them and what it measured; the boundaries used are on the timeline as *(marked by hand)*. **Use the boundaries Dyadrr measured** takes both away.

### Points marked by hand: saved, then merged

The points marked by hand (the start of the end credits, where the film in common starts and ends) are saved on the pair, without an analysis each time (#175): mark all you need, change them or take them back, then merge.

- On an **eligible** pair each point is only saved. Above the report a box lists the points *not analyzed yet*, with what the last analysis used; on the timeline they are marked *(saved, not analyzed)*. **Merge…** uses them: `dyadrr merge` analyzes the pair again anyway before it builds the file, so it checks them there, once, and stops with the reason if with them the pair can no longer be merged (or a new choice is needed: then analyze again). **Analyze with these points** shows the report with them first, if you want to see it; **Take them back** goes back to the points of the last analysis.
- Each point saved is on the timeline. One not analyzed yet is marked *(saved, not analyzed)*; one the last analysis was given but did not use is marked *(marked by hand, not used by the last analysis)*: Dyadrr stopped before it (on a pair refused before the end credits, which are then not measured) or left it out, as a boundary outside the film in common it measured (#201). Saving a point says *Saved on the pair*, with whether there is something new to analyze; the outcome of a pair (*Pair refused by Dyadrr*, *Pair can be merged*) is said only when an analysis or a merge ends (#200).
- On a **merged** pair whose files are kept, the first point opens it again (as *Analyze and merge again*, without the analysis): eligible again, its files held, then the same as above.
- On a pair **refused**, failed or stopped each point is only saved too (#194): an analysis starts by itself only when the pair is made, then only when you ask. The same box lists the points not analyzed yet; **Analyze with these points** (or **Analyze again**) tries them, since only an eligible pair is merged and the points can be what makes it eligible.

With points not analyzed, the marks and the plan are no longer those confirmed, so Dyadrr only checks that the two files are still those analyzed (`--expect` with `--expect-scope inputs`, Dyadrr 0.38.0 or later): if they are not, the merge stops with `INPUT_CHANGED`, and the pair is to analyze again. With an older Dyadrr the merge runs without `--expect`, and Wayfinderr checks the files itself first (the same fingerprint Dyadrr computes: size, date, the first and last MiB), else **Merge…** says to analyze again.

![Points marked by hand, saved and not analyzed yet, above the report](../img/screenshot/en/report-saved-marks-dark.png)

![The start of the end credits saved on a refused pair, to analyze again by hand](../img/screenshot/en/report-saved-marks-refused-dark.png)

![A refused pair: the start of the end credits given to the analysis and not used, the end of the film in common saved after](../img/screenshot/en/report-timeline-saved-marks-dark.png)

![Choosing where the film in common ends, every 5 s](../img/screenshot/en/report-common-bounds-dark.png)

## Servers

![Servers](../img/screenshot/en/servers-dark.png)

1. **Servers** → **Add server**
2. Pick the **server type**:
   - **Ultra.cc**: its free space comes from the Ultra-API (over SSH while the API does not answer)
   - **Other seedbox** (Whatbox, Feral…) or **Plain server** (VPS, NAS, a machine on the LAN): no API, the free space is read over SSH (the account quota, else the disk of the remote folder)
3. Fill in:
   - **Ultra.cc only: Username and Host** (`demo` and `alpha` for `alpha.usbx.me`): they fill in the SSH login and the **Ultra-API endpoint**, `https://user.host.usbx.me/ultra-api/get_diskquota`; add the **Ultra-API token** from the Ultra.cc [Storage/Traffic API script](https://docs.ultra.cc/unofficial-ssh-utilities/storagetraffic-api-endpoint)
   - **SSH Host / Port / Username / Password**: the SSH login (leave the password blank to use the key in `SSH_PRIVATE_KEY_PATH`)
   - **Remote Folder**: where the files go, e.g. `/home/<user>/media/movies` (created if missing)
   - **Media Policy**: skip files without Italian audio/subs, or always upload
4. Click **Test**: it reads the free space (the API, or over SSH) and checks the SSH/SFTP login
5. Repeat for every server

From now on every new `.mkv` in the watch folder, subfolders included, is uploaded automatically. A file is picked up once its size has been stable for 30 seconds. The folder is also rescanned every 30 seconds, so files the watcher misses (it can happen on Docker Desktop and network shares) are still picked up, within a minute or two. With `DELETE_AFTER_UPLOAD=true` the local file is deleted once it is on the server.

![Add server dialog](../img/screenshot/en/server-dialog-dark.png)

**SSH host key:** at the first connection Wayfinderr keeps the server's host key (its `SHA256:…` fingerprint, shown under the SSH login when you edit the server) and checks it at every other one: a server answering with another key gets neither the password nor any file, and the upload, the test or the release fails with `SSH host key of … changed`. If the server was reinstalled, **Forget** the key there: the next connection keeps the new one. Changing the host or the port forgets it too. The same goes for the machine of a client's local release (**Clients** → edit the client).

Every server card shows its free space and where it was read (the API, or over SSH: the account quota or the disk), and, for an Ultra.cc slot, a **Restart Ultra-API** entry (it can also restart itself when the API stops answering).

## Automatic ripping

For films downloaded as discs: every `.iso`, Blu-ray folder (`BDMV`) or DVD folder (`VIDEO_TS`) that finishes downloading is ripped to MKV and uploaded.

1. In `.env`: `RIP_ENABLED=true`, `TMDB_API_KEY` ([themoviedb.org](https://www.themoviedb.org/settings/api) API key or read access token) and `MAKEMKV_KEY` (your registration key, or `BETA`).
2. Start the MakeMKV service too: `docker compose --profile makemkv up -d`. Its image, `wayfinderr-makemkv`, is [jlesage/makemkv](https://github.com/jlesage/docker-makemkv) (web GUI on port 5800) plus a runner that executes the rips Wayfinderr asks for.

**On Windows, with [the installer](installation.md#d-windows-with-the-installer)**, neither `.env` nor Docker is needed: install [MakeMKV](https://www.makemkv.com/download/) and write the two keys in **Settings** → *Rips*. The free key of MakeMKV's beta changes every month or two: update it there.

![The keys of the rips, on Windows](../img/screenshot/en/settings-rips-dark.png)

For each disc Wayfinderr:

1. waits until the download is complete (no `.!qB`/`.part` files, nothing changed for `RIP_QUIET_MINUTES`);
2. reads its titles (`makemkvcon info`);
3. finds the film on TMDB from the download name (title and year), or from the disc label;
4. picks the film's title: the only one at least `RIP_MIN_LENGTH` long (45 minutes; shorter extras are ignored);
5. rips it keeping video, audio and subtitles in Italian and in the film's original language (Italian first); when the disc has no audio in the original language but has some in another one (an anime dubbed in English), it asks which one to keep in its place;
6. moves it to the watch folder as `Title (Year).mkv`, with the Italian TMDB title: the upload follows.

With merging on (`MERGE_ENABLED`, see *Merge with Dyadrr*), a disc without Italian is ripped too, as the better video of a merge: it keeps the original language and English (Dyadrr measures the sync on a language both files have), and its file is held for the merge.

It never guesses: when a disc has more than one long title (several films or cuts) and more than one of them (or none) has Italian audio, many look-alike playlists, no Italian track (with merging off), no audio in the original language (*Choose…* → *Second language*), more discs in the same download, an unsure TMDB match, or there is not enough space, the rip stops on **Rips** → *Needs attention*: *Choose…* the title and/or the film there and it goes on. A film TMDB doesn't know can be ripped all the same: it keeps every language and is named after the download. When the backend starts, the rips still waiting for their film are looked up on TMDB again (and again 10 minutes later if TMDB does not answer), so an update that recognizes more titles also applies to them: the ones identified go on by themselves, or wait only for the title choice. Downloads already in the folder the first time are listed as skipped (*Rip anyway* from the page, or `RIP_EXISTING=true`).

A film already ripped can be ripped again while its disc is still in the downloads (after a change to the tracks kept, for instance): the rip's menu → *Rip again…* opens a dialog like *Choose…*, with the title, the film and the version of the last rip already chosen: change what was wrong (the title, when the one ripped was the wrong version of the film; the film on TMDB and its second language; the version for the release name) and *Rip again* rips it with the current settings. The earlier file in the watch folder is deleted right away. With the same film the new file gets the same name, and its upload replaces the copy on the server; with another film it is named after it, and the copy of the film before stays on the server. *Read the disc again* reads the disc anew (new titles, another scan) and then stops: the rip waits in **Rips** for you to choose the title. A film joined from several discs is ripped again from every disc and joined again, as it is, with a plain confirmation and no choice. Not while its upload is still running: the menu shows *Rip again…* greyed out, with why.

![Rip again: the title, the film and the version can be changed](../img/screenshot/en/rip-again-dark.png)

A film whose file is **held for a merge** can be ripped again too, and stays held. The dialog says what happens: the held file is deleted right away and stays in **Merge** without a file while the rip works (*Being ripped again*, with where the rip is); its pairs are stopped (in the **Refused** tab) without their analysis and the points marked by hand, and keep the original language. The new file keeps the held file's name (the one it got when it was paired too) and comes back to it: still held, with its reason, without a new twin search, and its pairs are analyzed again on their own. Ripped again as **another film**, it is renamed after it at once and its pairs are removed instead (they were of the film before): it stays held by hand, to pair again. Not while one of its pairs is being analyzed or merged: stop it, or wait for it to end. If the rip stops (failed, needs attention, skipped), the held file stays without a file and says why: *Retry* the rip in **Rips** and the file comes back; when its disc is no longer in the downloads it says so, and **Delete file…** removes it with its pairs.

![A held file being ripped again: its pair stopped until the new file is here](../img/screenshot/en/merge-ripping-again-dark.png)

If the torrent client keeps the downloads in progress in a folder inside the downloads (e.g. qBittorrent's *Keep incomplete torrents in* `/downloads/torrents`) and moves them to the downloads folder once complete, pick that folder in **Settings** → *Rips* → *Ignored folders*: it is never searched, and the discs listed from it leave the list. Tick *Downloads arrive complete* too: what appears in the downloads is then handled within a minute or two instead of waiting `RIP_QUIET_MINUTES` without changes.

To keep some discs from being ripped (TV series, extras discs...), add rules in **Settings** → *Rips*: a disc whose path in the downloads contains one of them (`Serie TV/`, `S0*E`; `*` matches any text, case doesn't matter) is listed as skipped. The dialog shows which discs each rule matches. A new rule also skips the discs not ripped yet; removing it puts back in the queue the discs it skipped.

The rips run one at a time inside the MakeMKV container; Wayfinderr only exchanges small job files with it in `.wayfinderr`, in the folder of `DATA_DIR`. Set the MakeMKV container's `USER_ID`/`GROUP_ID` to the owner of that folder.

### RAR archives

RAR archives in the downloads (`.rar`, `.part1.rar` + `.part2.rar`..., `.rar` + `.r00`...) are unpacked with `unrar` (included in the Docker image; for a local run install it, or set `UNRAR_PATH`, e.g. `C:/Program Files/WinRAR/UnRAR.exe`). Once the download is complete, Wayfinderr lists the archive without unpacking it:

- one film inside, a disc (ISO, `BDMV`, `VIDEO_TS`) or an `.mkv` (samples aside): it is unpacked;
- nothing else is handled: an archive without a film (subtitles, extras), with several films, password-protected or holding links is listed as skipped, with the reason.

**Where it is unpacked.** Wayfinderr checks the free space of the disk holding the downloads and of the one holding the watch folder, and unpacks the archive on the one with more space left afterwards (2 GB always stay free). A disc unpacked next to the watch folder counts twice there, since its rip goes there too. Without room on either disk the archive stops on *Needs attention* with the free space of each: free some space, then *Retry*.

- Next to the downloads: `<downloads>/.wayfinderr/unpack/`. With Docker the downloads are read-only for the backend except this folder, mounted writable by `docker-compose.yml`; without that line archives are only unpacked next to the watch folder (the Rips page tells which disks are used).
- Next to the watch folder: `<watch folder>/.wayfinderr/unpack/`.

**Then:**

- a disc is ripped like any other (MakeMKV reads it where it was unpacked); the unpacked copy is deleted once the rip is done;
- an `.mkv` is named `Title (Year).mkv` like a rip (TMDB title, or the download name). Unpacked next to the watch folder, it is moved there and uploaded like any other file. Unpacked next to the downloads, it is uploaded from there (moving it would mean copying it to the other disk) and deleted once on the server, or skipped by the server's media policy, or when its upload is deleted; until then a failed or stopped upload can be retried.

Archives are unpacked one at a time, between rips. *Skip* stops an unpacking and deletes what was unpacked. Archives already in the downloads when this was added are listed as skipped (*Rip anyway*, or `RIP_EXISTING=true`). To never unpack them, add the exclusion rule `.rar`.

### Rip without MakeMKV

When MakeMKV can't rip a disc (makemkvcon crashes, the `BETA` key expired, the runner is offline), **Rips** → the rip's menu → *Rip without MakeMKV* rips it with the backend's own tools instead, included in the Docker image:

| Disc | Tool | Notes |
|---|---|---|
| Blu-ray folder (`BDMV`) | `mkvmerge` on the film's playlist (`.mpls`) | joins its clips; languages from `CLIPINF` (from the playlist when a `.clpi` is missing or unreadable), chapters from the playlist |
| Blu-ray `.iso` | the playlist's files extracted with 7-Zip (`7zz`), then `mkvmerge` | needs twice the film's size free on the watch folder disk |
| DVD (`VIDEO_TS` or `.iso`) | `ffmpeg` (`dvdvideo` input, ffmpeg 7+ built with libdvdnav) | languages, subtitles (VobSub) and chapters from the IFO files |

The disc's titles are read again without MakeMKV (a Blu-ray title is its playlist number, e.g. *Title 800* is `00800.mpls`; a DVD title is the DVD's own), then the rip goes on as usual: the film's title is picked automatically or chosen in *Choose…* (a Blu-ray title already chosen on MakeMKV's scan is kept), the tracks kept are the same (Italian first and default, plus the original language) and the file is moved to the watch folder as `Title (Year).mkv`. *Retry with MakeMKV* goes back to MakeMKV.

Limits: nothing is decrypted, so only unencrypted discs work (as downloaded discs usually are); a Blu-ray played through several angles keeps the first one, 3D keeps only the 2D picture, and forced subtitles are not told apart. Neither tool reports a damaged download, so the playlist's clips must all be there and whole, and the ripped file must be as long as the title: a missing or cut clip fails the rip with the reason. A damaged chunk inside a clip goes unnoticed (that part of the film is skipped). Running locally (no Docker), install MKVToolNix, 7-Zip and ffmpeg 7+, or set `MKVMERGE_PATH`, `SEVENZIP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`; the Rips page shows which discs can be ripped without MakeMKV.

![Rips](../img/screenshot/en/rips-dark.png)

![Choose what to rip](../img/screenshot/en/rip-choose-dark.png)

## Remove the source torrent

If the films come from qBittorrent, Wayfinderr can remove each torrent once its MKV is uploaded.

1. In qBittorrent enable the WebUI (Tools → Options → WebUI). Optional: put the disc torrents in a category such as `rip`
2. Open **Clients** → **Add client**: URL (`http://localhost:8080`; from Docker `http://host.docker.internal:8080`), username/password (or an API key on qBittorrent 5.2+, or blank if the WebUI skips login for this host), category, and whether to keep or delete the downloaded files
3. Click **Test connection**
4. For MKVs not ripped by Wayfinderr, set `TMDB_API_KEY` (the ripper's key, see above) so that `LA_CITTA_SOMMERSA_t00.mkv` matches `The.Sunken.City.2019.1080p.BluRay`

How a torrent is matched and removed:

- **Its .torrent sent beforehand** (by the [Plan](#plan), by a script, or added in **Clients** → *Source .torrent files*): copied into the upload as soon as the rip of its download is done, the torrent is the one with that very info hash, whatever client it is in. See below
- **Ripped by Wayfinderr** (automatic ripping above): the torrent is the one whose folder or file is the rip's download, an exact match whatever the names. With several discs in one download, it waits for all of them
- **Any other MKV**: the MKV name and its folders inside the watch folder (`_t00`, `DISC_1`, release tags and the leading article are ignored) are compared with every finished torrent's name, content folder and TMDB titles. Generic names such as `title_t00.mkv` never match: rename the file or rip into a folder named after the movie
- **Automatic** only when it is 100% the torrent: the rip's download, or for a name match the very same title (score 100) with a year in both the MKV name (file or folder, e.g. `La città sommersa (2019)`) and the torrent (its name, or its TMDB film) that agrees, and no other torrent matching at all. Anything less (`Sunken City` vs `Sunken City 2`, `LA_CITTA_SOMMERSA_t00.mkv` with no year, the title spelled differently, two torrents of the same movie) only shows a suggestion and a **Remove torrent now** button on the upload page
- The removal waits 5 minutes, then until no other rip or upload of the same download is still running (for an MKV matched by name: no other MKV of the same film queued or uploading, and no MKV in the watch folder written in the last 2 minutes, since MakeMKV may still be ripping the other titles from that ISO)
- Only finished torrents are ever considered. Note that removing a torrent stops seeding: on private trackers check your ratio rules, or leave **When matched** on "Only suggest"

## Source .torrent files

The upload of a film keeps the .torrent of its source (to download it again) without adding it by hand. It comes from the [Plan](#plan), which keeps the .torrent files of each film and sends them to the client; or from a script, with `POST /api/source-torrents` and your API key (account menu, your username at the bottom of the sidebar → **API key**); or by hand.

Wayfinderr keeps it and copies it into the upload as soon as the rip of that download is done (the rip's download has the torrent's name), or when a file in the watch folder sits under that name. **Clients** → *Source .torrent files* lists them (with the ones still waiting for their rip), downloads and deletes them, and takes .torrent files by hand too. They are kept for good. With a merge, each of the two files gets its own; the merged file's page shows both. The film's version (*Extended*, *Director's Cut*…) chosen in the Plan comes with it and prefills the rename (see [The version](#the-version-extended-directors-cut)).

The API key works for every API: keep it secret, and regenerate it from the same dialog if it leaks.

## Release on the tracker

A completed upload can be released on a tracker from the server it is on: the **Tracker** card of the upload proposes a release name from its media info (`NAME.YEAR.RESOLUTION.AUDIO.SUBS-TAG`, editable), renames the file on the server into `<release folder>/<name>/<name>.mkv`, then runs the server's **tracker command** there over SSH inside `tmux`, so it survives a dropped connection or a restart of Wayfinderr. The card follows its output live and answers its questions (the TMDB id, a duplicate, a trailer); once it is done it keeps the `.torrent` the tracker gave back.

Once the tracker accepts it (on a server or locally, the first run or a run again), Wayfinderr checks where the file is now, by its exact size: where it was released, else in the release and upload folders (as **Link** does). If the tracker command moved it, the **Remote path** follows it and the log says `Release moved by the tracker command: <old> → <new>`; if it is nowhere, the path is kept and the file shows as missing. An SSH error changes nothing. Besides the rename and **Link**, which set the path where they just moved or found the file, this is the only time it is checked: never at start, never on a timer.

Set it per server in **Servers** → edit: the release folder, the release tag (`-TAG` at the end of the name) and the tracker command (e.g. `uploader -u {path}`; `{path}`, `{folder}` and `{name}` are replaced). With **After each upload** → *Ask for the release name right away*, the card asks right after every upload. The server needs `tmux` and `bash`. See the [Release API](api.md#release-api) for every detail.

### The version: Extended, Director's Cut…

The release name has the film's version after the year (`NAME.YEAR.EXTENDED…`). It can be chosen in the rename dialog, or **beforehand**, so the dialog opens with it:

- on the rip: **Version…** in its menu, or *Version* in its *Choose…* dialog (handy when the disc has several cuts of the same length), any time, also once it is done; it shows as a badge next to the disc;
- on the file: **Version…** in the upload's menu, or *Change…* on its **Tracker** card;
- from the [Plan](#plan): the version chosen on the film comes with the source .torrent and with the merge plan.

Each choice (the rip's menu and *Choose…* dialog, the upload, the rename dialog) offers the usual versions, *None (standard version)* and *Other…* for any text up to 60 characters: `US Version` gives `….1997.US.VERSION.…`. The upload list shows the version that will be used as a badge, with where it comes from in its tooltip.

When those places do not agree (the rip says *Extended*, the Plan says *Theatrical*), none of them wins: the upload shows **Version to choose**, and the rename dialog opens with no version selected, says what each one says, and cannot rename until you pick one. The one you pick stays on the file. Changing the version of a rip, or of the film in the Plan, later is followed by its file (unless the file is already renamed: the new version is for the next rename).

What the file name says (`…Extended.Cut…`, `…Directors.Cut…`) is only offered: *The file name says Extended: use it* under the version, never chosen on its own.

**Theatrical** is the standard cut, and some releases write it while others leave the name without a version: when the version is *Theatrical*, the dialog asks every time whether to write `THEATRICAL` in the name, and renames only once you answered.

![Rename dialog with a version to choose](../img/screenshot/en/release-version-dark.png)

## Release locally

With room on this machine, a film can be released from the qBittorrent here instead of being uploaded to a server: it gets its release name, goes into the seeding folder, is uploaded to the tracker and seeds here. There are two ways, chosen in the client (**Clients** → edit the client → **Local release** → **How**):

- **ITTUP in its container**: everything is set in Wayfinderr, with no SSH and nothing to install on the machine. For a qBittorrent on this same machine.
- **A command over SSH**: the same as on a server, with an uploader of yours on the machine qBittorrent runs on.

### With ITTUP

[ITTUP](https://pypi.org/project/ittup/) is the program that takes the screenshots, makes the .torrent, uploads it to the tracker and adds it to qBittorrent. Wayfinderr runs the published one, unchanged, in a container of its own.

1. Start its container: `docker compose --profile ittup up -d` ([Installation](installation.md#local-release-with-ittup)). It needs the single folder, `DATA_DIR`
2. qBittorrent must see that folder at the same path as Wayfinderr, `/data`: with qBittorrent in Docker, add `- /mnt/data:/data` to its volumes (with your `DATA_DIR`)
3. **Settings** → *Local release* (administrators): the API key and the PID of the tracker, the keys of TMDB and TheTVDB (ITTUP signs in there for every upload, the films too) and the key of at least one image host. Or **Import ittup.json…**, if you already use ITTUP elsewhere (it takes the place of what is set here)
4. **Clients** → edit the client → **Local release** on, **How**: *ITTUP in its container*, and the release tag. ITTUP signs in to qBittorrent by itself, with the address, the username and the password of the client: an API key is not enough
5. **Test connection** also checks the container, the keys and that qBittorrent sees the seeding folder

![The settings of the local release, with ITTUP running](../img/screenshot/en/settings-release-dark.png)

The keys are kept in a volume of their own, `ittup-config`, never in `/data`, in the database or in the logs; they are not shown again. A field left blank keeps its key.

**Where the films go.** In the same tab, **When a film is ready** says where a ripped or merged film goes: to the server with the most free space (the default), or released on this machine. In the second case it waits for its release name to be confirmed (**Release locally…**), and **Upload it to a server instead** sends it the other way. The WEB-DL films and the series have a choice of their own, in their tabs; those with a complete name start by themselves.

ITTUP works on one file at a time; the others wait in a queue. Its output, its questions (a duplicate, a film it does not recognise) and its **Stop** are in the **Tracker** card, as on a server.

**Is it seeding?** After the upload Wayfinderr looks for the torrent in qBittorrent. If it is not there, is stopped or does not find its file, the upload says *Not seeding* and what to do; **Check again** looks once more.

![A film on the tracker whose torrent is not in the client](../img/screenshot/en/upload-local-release-dark.png)

### Over SSH

The same rename and tracker command as on a server (the **Tracker** card), run over SSH on the machine qBittorrent runs on.

1. On that machine: an SSH login, `tmux`, and the tracker upload command set up to seed in this qBittorrent. The command gives qBittorrent the folder of the file as it sees it, so qBittorrent must see the release folder at the same path: with qBittorrent in Docker, mount it there too (e.g. `- /mnt/data/downloads/releases:/mnt/data/downloads/releases`); if the uploader can put every release in one fixed folder (`SHARED_QBIT_PATH` in Unit3Dup-style uploaders), turn that off (`no_path`)
2. **Clients** → edit the client → **Local release** on, **How**: *A command over SSH*: SSH host (from Docker, the host's address on the Docker network) and login, the **watch folder** as that machine sees it (e.g. `/mnt/data/rip` for a container's `/data/rip`), the **WEB-DL folder** to release the episodes of the plan and the WEB-DL films there too (blank: next to the watch folder, as it is here; the merged films are looked for there too, so the watch folder must end as its name in **Settings** → *Folders*), the **release folder** (e.g. `/mnt/data/downloads/releases`, a folder qBittorrent sees too), the release tag and the tracker command (e.g. `uploader -u {path}`). The watch folder and the release folder must be on the same disk: the file is moved, not copied
3. **Test connection** also checks the SSH login, both folders, tmux and the command

### A release made here

**Release locally…** shows in the menu of an upload not on a server yet (queued, uploading, waiting, failed, skipped or stopped) and in its **Tracker** card: the upload stops, the file is moved into `<seeding folder>/<name>/<name>.mkv` (over SSH, the release folder of the client) and uploaded to the tracker from there. The upload then counts as completed (on the client, "qBittorrent (local)"), and its source torrent is cleaned up as after an upload (for a merged file, the source torrents of its two files).

The torrent of a release, local or on a server, seeds for good: the torrent cleanup never takes it for a source torrent and never removes it, not even by hand. A film released locally can still be merged later, when a better video arrives; without `DATA_DIR`, mount the release folder with `SEEDING_DIR`.

## Merge with Dyadrr

[Dyadrr](https://github.com/TehMaat/dyadrr) merges two rips of the same film into one file: the better video (a foreign UHD, say) with the Italian audio and subtitles of the other (the Italian Blu-ray), lined up and added without re-encoding. It runs in its own container; Wayfinderr hands it jobs through the watch folder.

1. In `.env`: `MERGE_ENABLED=true` (needs `RIP_LANGUAGE=it`: Dyadrr only works with Italian).
2. Start the Dyadrr service too: `docker compose --profile merge up -d`. Its image is `ghcr.io/tehmaat/dyadrr` (`DYADRR_TAG`, `latest` by default).

With merging on, a new file in the watch folder can be **held** instead of uploaded, so both files of a pair are still on the disk when they are merged:

- a file **without Italian audio** is always held: it may be the better video of a merge (it would otherwise be skipped, or uploaded without Italian);
- a file **with Italian audio** is held when a **twin** of the same film is around, certain or doubtful: a held file without Italian, a rip not finished yet, or a torrent of the download clients (downloading or not; the one the file was ripped from left out). Names are compared against every TMDB title of the film (translations, alternative titles), so the Italian Blu-ray of *Notte sul Lago Ferro* finds the German UHD `Nacht.am.Eisensee.1998`. A download client that cannot be reached counts as a doubt too;
- with no twin it is uploaded as before.

A twin torrent that is the **release of a film Wayfinderr already sent** (by its info hash, or for a local release by its name on that client) is that film: the hold names it, says whether it has the Italian audio, and whether it can be paired where it seeds. That is the usual upgrade: the 1080p disc with Italian was ripped and released locally, now the UHD without Italian arrives, *Its twin may be the file "Notte sul Lago Ferro (1998).mkv" (with Italian audio), released locally and seeding as "Lago.Ferro.1998.1080p.REMUX-NOI.mkv" in qBittorrent: it can be paired where it seeds*.

**A twin on another machine.** With two Wayfinderr on two machines, each with its qBittorrent, the twin often seeds on the other one: the Italian 1080p of *Notte sul Lago Ferro* seeds on host A, the UHD without Italian arrives on host B, where Dyadrr cannot read a file of host A. Add host A's qBittorrent on the **Clients** page of host B with the role **Another machine: search only**: its torrents are searched for twins by the same rules (same TMDB film, titles in every language), and it is never changed (no cleanup, no pause for low space, no local release). With its **SSH login** (and, when its qBittorrent runs in a container, its downloads folder as qBittorrent sees it and the same folder over SSH, e.g. `/downloads` and `/srv/torrents`) the twin found there is looked at over SSH: the torrent must be complete, with an MKV (a disc image has to be ripped on that machine first), at the path qBittorrent gives with the same size, and its first 16 MB say whether it has the Italian audio (a twin without Italian for a file without Italian is no pair). The held file says so: *Its twin may be the file "Il.Mercante.di.Nuvole.2010.1080p.BluRay.REMUX.ITA-NOI.mkv" (with Italian audio, 31.8 GB), seeding as "…" in Host B, on another machine: it can be fetched to pair it (Fetch twin…)*, or why it cannot be fetched.

**Fetch twin…** on the held file looks at the twin again and shows where it is, where the copy goes (its own name in the watch folder) and the free space there (the file and 2 GB of margin). **Fetch** copies it over SFTP into the watch folder as a hidden `.part` file, renamed when complete with the size of the original; the held file shows how far it is, with **Stop** (what was written is deleted). One copy at a time, and it waits while a rip writes, as merges do. A copy cut off (network, restart) resumes from what is there with **Fetch twin…** → **Resume the copy**. The copy arrives like any other file and is held as the twin of the file it was fetched for (*Twin of the held file "…", fetched from Host B: pair them*): pair them with **Pair…**; after the merge it is deleted, or kept, like the other inputs (**Settings** → *Merge*). The file on the other machine is only read: never moved, renamed or deleted, and its torrent keeps seeding. The whole file is copied, not only its Italian tracks: Dyadrr measures the sync on the whole film.

![A client of another machine, only searched for twins](../img/screenshot/en/client-search-only-dark.png)

![Fetch twin…: the twin on another machine, copied into the watch folder](../img/screenshot/en/merge-fetch-twin-dark.png)

**Holding by hand.** When Wayfinderr cannot tell on its own (the other torrent is not in the client yet, its name says nothing, the second disc is ripped later), say it yourself:

- **Hold for merge** in an upload's menu, or on its page, for a file not on a server yet (pending, queued, failed, skipped or stopped): it leaves the upload queue and is held (*Held by hand*). Once it is uploading, stop it first;
- **Hold for merge** in a rip's menu, at any time before it is done (also while the torrent is still downloading): its file is held as it arrives, without looking for a twin, every part of a join and the `.mkv` of an archive included. The rip shows a *Hold* badge;
- **Hold every new file**, the switch on the **Merge** page: while on, everything that arrives is held. Rough, but handy while many films to merge come in;
- **Plan a pair…** on the **Merge** page: two downloads, among the rips not finished, the torrents of the clients and the files not uploaded yet, that will become a pair. Each file is held as it arrives (*Planned pair*); once both are there the pair is created and analyzed on its own. The confirmation before the merge stays. The rip of a planned download arrives already named after what it brings (see *File names* below): `Le Vele di Corallo (1994) ITA.mkv` when it has Italian audio, else its resolution, `Le Vele di Corallo (1994) 2160p.mkv`, never `Le Vele di Corallo (1994).mkv`, which stays free for the merged file. When the ripper cannot read its tracks, it gets the usual name and is renamed when paired. The [Plan](#plan) does the same when it sends the two torrents of a merge, and a script can through the API (`POST /api/merge/plans`, with the API key, see [API.md](api.md#planned-pairs)), by their info hashes.

A held file is never uploaded, deleted, released locally, cleaned up with its archive or its torrent, until you choose on the **Merge** page, or on its upload page: **Pair…**, **Upload as it is** (the server's media policy still applies) or **Delete file…**. Leaving it there waits for the twin, with no time limit. The page and the upload say why it was held, and which twin was found. **Held for a merge** (and the count next to **Merge** in the sidebar) lists only the held files not in a pair: once paired, a file is followed on its pair's card, and comes back to the list when the pair is removed (trash icon). The held files of a refused, failed or stopped pair are on its card in the **Refused** tab (see *The page* below). Deleting a held file removes its pairs too, except a merged one.

**Pairing and analysis.** **Pair…** on a held file (or **Pair files…** at the top of the page) pairs it with its twin: any two files still on the disk and not being uploaded, held or not; the likely twin is listed first.

**File names.** Pairing renames the two files, where they are, after what each brings, so that the merged file can have the film's usual name: two rips named `Le Vele di Corallo (1994).mkv` and `Le Vele di Corallo (1994) (2).mkv` by the ripper become `Le Vele di Corallo (1994) 2160p.mkv` (the better video: its resolution, `2160p`, `1080p`, `720p`…) and `Le Vele di Corallo (1994) ITA.mkv` (the Italian audio). When both have Italian audio, the one with the lower resolution is `ITA` (the smaller file when the resolution is the same); a name already taken gets ` (2)`. The dialog shows the names once both files are chosen, and they can be changed; the planned pairs get the proposed ones. Files already named that way stay as they are, and two files that got the same label on their own (two rips of a planned pair both with Italian audio: `… ITA` and `… ITA (2)`) are corrected. The film's name is the one of the merged file (the rip's `Title (Year)`, else its TMDB title, else the file's name). A file read where it seeds, or in the downloads, keeps its name; two files already a pair (**Analyze again**) are not renamed again, and removing or refusing a pair leaves the new names. The upload, its rip and its pairs follow the new path; an upload already on a server keeps the name it has there.

![Pairing two files: the names they get](../img/screenshot/en/merge-pair-dark.png)
 A film **released locally** is there too, with a *seeding* badge, when its release folder is the **Seeding** one ([Folders](#folders)): Dyadrr reads it where it seeds, read only. It is never moved or deleted, its upload stays completed after the merge, and its torrent keeps seeding. Dyadrr tells which one is the better video and which one the Italian file (the card and the report mark them: **Video** with a screen icon on blue, **Italian** with the Italian flag on grey), and runs its analysis in its container: it measures how the Italian lines up with the video along the whole film, without writing anything. The page follows it live, then shows what it found: the offset, how much of the film the two files have in common, where the Italian audio goes, the Italian tracks, the warnings, and the choices still to make with what each value would do; or why the pair was refused (`CHECKPOINT_CONTRADICTION`, `LOW_COVERAGE`...), with Dyadrr's full report a click away. On a pair Dyadrr is not running (ready, refused, failed or stopped), each held file of it has its own line at the bottom of the card, with what it could do in the list: **Pair with another…**, **Upload as it is**, **Delete file…**. In **Pair…**, a file already paired with the first one is marked: *Refused* with Dyadrr's code (and listed last), or the pair's status. Choosing it does not pair the two files twice: their pair is analyzed again (**Analyze again**), with the original language typed in, or the one it had. The original language (the sync is measured on it when both files have it, else on English) comes from the rip or TMDB, or is typed in. A file being analyzed cannot be uploaded or deleted until it ends or is stopped.

**In plain words.** From Dyadrr 0.39.0, a refusal and each warning come with a sentence that says what it means for the film, in the interface language: *Between 0:41:10 and 0:43:20 the Italian file has 1 min more: from there the same frame comes 1 min later in it. Probably another edition (a longer or added scene).* When there is something to do, an advice follows (the lightbulb), such as marking where the end credits start or looking for the same edition. Dyadrr's code and technical message stay in **Technical detail**, which opens under the sentence. A pair that can be merged has a summary on top of its result: *Same cut: the Italian is moved 1.5 s later; 97% of the film in common, 30 of 30 points agree.* With an older Dyadrr the card shows the code and the message as before.

**Look before merging.** Every held file, and so both files of a pair, has **Download**: the whole file, or a clip of a few minutes (the first and the last ones show a different opening or ending), to look at on your computer before **Merge…** (see [Download a file or a clip](#download-a-file-or-a-clip)).

**Merge.** **Merge…** on a pair that can be merged asks the choices left pending (each with what it does) and the merged file's name: the film's usual name (the rip's `Title (Year)`, else its TMDB title, else the better video's file name without its label and ` (2)`), in the folder of the merged films (**Settings** → *Folders*), free since the two files were renamed when paired. When a file with that name is already there, in the watch folder or on a server, it asks whether to replace it (the local file is deleted, the upload replaces the one on the server) or stop to check. Dyadrr then checks that nothing changed since the analysis (`--expect`), merges without re-encoding and verifies the result; the page follows it live. The merged file is held until you upload it: **Upload the merged file** in the **Merged** tab (or **Upload as it is** on its upload), so you can look at it first and a merge gone wrong never reaches a server; with *Upload it at once* in **Settings** → *Merge* it goes to the upload queue like any rip. It is never searched for a twin, nor offered for a pair. The two files become **Merged**, and are kept or deleted as set in **Settings** → *Merge* (never one in the downloads or being seeded: the downloads belong to the torrent client, and a film released locally seeds on); kept ones can be deleted later with **Delete files…** (see *Deleting the two files* below); once the merged file is on a server or released locally, the source torrents of both are cleaned up. A merge stopped or failed (`NO_SPACE`, `INPUT_CHANGED`, `VERIFY_FAILED`...) is not a refusal: the pair stays mergeable, with the reason, to merge again. Only one thing writes a film at a time: a merge waits for the rip, unpacking or join in progress to end (*Waiting for the rip in progress to end*), and the next rip waits for the merge, since neither counts the space the other is about to use.

**Tracks.** Dyadrr keeps everything of the better video (**Video**) and takes only the Italian audio and subtitles of the other file (**Italian**). To change it for one merge, open **Tracks** in **Merge…**: it lists the audio and subtitle tracks the analysis found in the two files, with the ones of the automatic choice ticked. On a wide screen the two files are side by side. Tick others to add them (a commentary, English subtitles…), untick those you don't want; **Back to the automatic choice** undoes everything. Left closed, nothing changes.

![Merge…: the tracks of the merged file](../img/screenshot/en/merge-tracks-dark.png)

- The video always stays, and so does at least one Italian audio track. From the Italian file only PGS and text subtitles can be taken: the others (VobSub…) can't be ticked.
- The tracks added are moved like the Italian and cut where it is cut. One that goes on longer than the Italian is kept up to the end of the film in common, or of the video; with *Keep it* chosen for the ending or for what goes past the end of the video, it is kept there too. Dyadrr does not check the sync of each one. They are never the default.
- Choosing the tracks of a file by hand answers its question too (*Italian audio tracks*, *Italian PGS subtitles already in the better video*), which is no longer asked. It holds for that merge only.
- It needs a pair analyzed by Dyadrr 0.41.0 or later; otherwise **Tracks** is not there: update the Dyadrr image and analyze again.

**Choices.** Some pairs need a decision (Dyadrr's *scelte*): the Italian past the end of the video (cut or keep), which Italian audio tracks (all or the main one), Italian PGS already in the better video (keep or drop), the Italian over a different intro or ending (leave out or keep). **Settings** → *Merge* sets each one to a fixed value, passed to every analysis, or to *Ask each time* (the default): the analysis then leaves it pending and shows what each value does, and the merge asks it. It also sets what happens to the two files after a merge: kept (the default, to check the merged file first; deleted later with **Delete files…**) or deleted; and the merged file: *Upload it by hand* (the default) or *Upload it at once*. Every value has an **(i)** next to it that says what it does to the merged file (*Leave it out*: the Italian track is silent where the two files differ): on hover with a mouse, on a tap on a phone, with Enter from the keyboard. The same (i) is next to each value in **Merge…** and in the pair card's *To choose before the merge*.

![Merge choices, with the (i) of a value open](../img/screenshot/en/merge-choices-dark.png)

**Video check.** Dyadrr lines up the two files on an audio track both have. Sometimes those tracks disagree with each other while the film is the same: two English tracks a few frames apart in some stretches, and the pair is refused with `CHECKPOINT_CONTRADICTION`. Analyzing it again does not help. **Video check** in **Settings** → *Merge* (`MERGE_VIDEO_CHECK` in `.env` gives the starting value) lets Dyadrr read the scene cuts of the two videos when that happens:

- *Off* (the default): the video is never read, as before;
- *Explain refusals*: the refusal says whether the video is at a constant offset (*the video is at a constant 3253 ms (78 frames) in 12 windows*), changes too, or has too few cuts. The pair stays refused;
- *Merge at the video offset*: when the video is at a constant offset and the checkpoints are within ±200 ms of it, the pair can be merged there. Its card shows the offset *(from the video)*, the warning `VIDEO_OFFSET`, and **Merge…** asks *Merge at the offset of the video* every time: the merge starts only once you choose it. It is never a fixed choice.

It decodes the video in 12 windows of a minute, only for the pairs whose checkpoints disagree: minutes more on a machine with few CPUs and no hardware decoding (a seedbox with 2 vCPU), so it is off until you turn it on. With *Off* nothing new reaches Dyadrr, so an older Dyadrr image (before 0.28.0) keeps working; the other two values need Dyadrr 0.28.0 or later. A pair refused before the change is not analyzed again by itself: use **Analyze again**. The merge reads the video as the analysis you confirmed did, even if **Video check** was changed since: Dyadrr measures again before merging, and without the video a pair eligible at the video's offset would be refused. The report shows what the video check found in **Measure** (result, the video's offset, every window).

![Merge…: the offset of the video to confirm](../img/screenshot/en/merge-video-offset-dark.png)

![The report: the offset from the video, and the video check](../img/screenshot/en/merge-video-report-dark.png)

**The page.** The **Merge** page has three tabs, each with its count:

- **Active**, the one that opens: the pairs Dyadrr is analyzing or merging (or waiting their turn), the ones ready to merge, the planned pairs and the files held for a merge;
- **Refused**: the pairs refused, failed or stopped, with the reason, *Analyze again*, and their held files with what each can do. Its count is in amber while there is one, so a pair stuck there is not missed from the other tabs;
- **Merged**: a table of every merged pair, newest first: the film, the two files it was merged from, the upload of the merged file (its status, a click away), whether the two files were kept or deleted (a deleted one struck through), when, and the merge report, the analysis report, the logs, **Delete files…** and remove. A row opens the pair's page.

A pair moves to its tab by itself when its status changes (*Analyze again* on a refused pair brings it back to Active).

**Merge again.** A merged pair can be analyzed and merged again while both its files are kept (not deleted, still on the disk): *Analyze and merge again* in the **Merged** tab, or a point marked on the timeline of its report (the end of the film in common, the start of the end credits), which opens it again without an analysis ([Points marked by hand](#points-marked-by-hand-saved-then-merged)). The two files are held again and the pair goes back to Active; the merged file and its report stay until a new merge replaces them: **Merge…** then asks to replace the file with the same name (the local one is deleted, the upload replaces the one on the server). With a file deleted the action is not offered.

![Analyze and merge again: the confirmation](../img/screenshot/en/merge-again-dark.png) The tab is in the address (`/merge?tab=refused`, `/merge?tab=merged`), and **← Merge** on a pair's page goes back to the pair's tab.

The `dyadrr` service mounts the same `/data` as the backend: the job files are in `/data/.wayfinderr/dyadrr/jobs`, the two films are read where they are, the merged one and Dyadrr's temporary files are written in the folder of the merged films (`merge`): the two files never move. Any other file put in that folder is left alone. It keeps the fixed host name `dyadrr`: Dyadrr recognizes its own temporary files by host name, so the ones left by a job stopped abruptly are removed by the next job only if the name stays the same. Only one Dyadrr container per `DATA_DIR`.

![Merge: the Active tab](../img/screenshot/en/merge-dark.png)

![Merge: the Refused tab](../img/screenshot/en/merge-refused-dark.png)

![Merge: the Merged tab](../img/screenshot/en/merge-merged-dark.png)

**The history of the reports.** **Reports**, at the top of the page (`/merge/reports`), lists every report Dyadrr wrote for Wayfinderr, newest first: the analyses, the merges, and the joins for Dolby Vision 8.1 of films and episodes, eligible or refused. Filter by kind or by the name of a file; a report opens in full, with its log, and can be downloaded. The pair's page keeps only its last analysis and its last merge: here the earlier ones stay too, also once the pair is removed. The reports the pairs had when Wayfinderr was updated are there already; those of the joins made before are not, they were not kept.

![The history of the reports](../img/screenshot/en/merge-reports-dark.png)

**Deleting the two files.** Two files kept after a merge are deleted with **Delete files…**, as soon as the merge is done: on the pair's card, in its row of the **Merged** tab (the file icon) and on the page of either file (**Delete file…** in its **Merge** card, that file ticked). It lists the two files: tick one, the other or both. Only a file in the folders of the rips, of the WEB-DL and of the merged films can go; the others are greyed out with the reason: a film released locally seeds from it (never deleted), it is in the downloads (they belong to the torrent client), it was deleted already, or its upload was removed from the history. A file already on a server before the merge loses only its copy here; one already gone is only recorded as deleted. The merged file is never touched. The card and the table then show which files were deleted.

![Delete files…: which of the two files to delete](../img/screenshot/en/merge-delete-files-dark.png)

## Missing

The **Missing** page (under *Planning* in the sidebar) is for those who upload to a UNIT3D tracker: for every series, saga and collection you uploaded something of, it tells which parts are still missing on the tracker and whether others uploaded them. It came from bookrr, which keeps only the archive ([Moving from bookrr](#moving-from-bookrr)).

Turn it on with `PUBLISH_ENABLED=true`, then fill in its settings (**Settings** → *Publishing*, administrators only, or the variables in [Configuration](configuration.md#publishing)): the tracker (`UNIT3D_URL`, `UNIT3D_API_KEY`) and `TMDB_API_KEY`, the same of the rips. Your uploads and the torrents of each one are read from the tracker; the seasons of a series and the films of a saga from TMDB; the torrents of each one from the tracker. The chips at the top say what is set; while something is missing the page says what and links to the settings, **Settings** in the sidebar has a red dot, and the check does not run.

**The check.** It runs every night at `PUBLISH_CHECK_AT` (04:00 by default) and with **Check now**, one at a time, in a thread of its own: the rest of Wayfinderr goes on as usual. The requests to TMDB, the tracker and MDBList are spaced out and wait when a site asks to; a failed check keeps the last results. The sidebar shows a spinner while it runs, and the page how far it is.

**The page.** Films and series are two halves of the page, **Films** and **Series** at the top, each with how many have something missing and its own tabs:

- **Films** → **Sagas**: the sagas on TMDB of the films you uploaded, in order of release; a film not out yet does not count;
- **Films** → **Collections**: the lists of films you follow on MDBList ([Lists](#collections-from-mdblist));
- **Films** → **To improve**, with Prowlarr ([To improve](#to-improve));
- **Series** → **Series**: the series you uploaded a season pack (`S01`, `S01-S05`, `Complete`) or an episode (`S01E02`) of; a season is there with a pack, or with every episode out one by one;
- **Series** → **Collections**: the lists of series you follow on MDBList, a series a part.

On the left, one card each, the most missing first and the complete ones at the bottom, with how many parts are missing and a bar of its parts coloured by how each stands: **Mine** (you uploaded it at least in the minimum quality), **By others** (others did), **Below the minimum** (on the tracker only below it), **Banned groups only** (in the minimum quality only from banned groups), **Absent** (not on the tracker), in grey what you accepted, ignored or marked complete. In a collection of series a series counts as there when its season packs and episodes, together, hold every season out: **Some seasons only** when the tracker has only some of them. In the same way a season of which the tracker has only some episodes is **Some episodes only**, and its line says which: yours, of others, missing. The episodes that count are those out on TMDB so far, so a season on air is complete until the next one; specials never count, and a season with a pack needs no episodes. The ones that cannot be checked (no TMDB id on the tracker, not on TMDB) are listed apart, with the reason.

With more than 40 parts (a filmography of hundreds of films) the bar becomes a grid of squares, one per part in the same order, that wraps: small in the card, larger on the right, with the count of each colour in the legend; a square opens its part in the list below.

On the right the one chosen, part by part: its state, its best version on the tracker, and, opened, every torrent that holds it with its quality, group and who uploaded it. A part by others counts as missing too, unless the minimum quality says otherwise (*What others uploaded counts as present*).

![Missing: a saga, a film opened on its torrents](../img/screenshot/en/publish-missing-dark.png)

![A collection of 268 films: a square per film](../img/screenshot/en/publish-missing-collection-dark.png)

**Minimum quality.** Below it a release does not count, neither yours nor of others: a type (WEB-DL or Remux, a Full Disc counting as a Remux: the only acceptable ones), a resolution and an audio language (a release with unknown languages, or only MULTI, counts as having it). **Minimum quality** at the top sets the one of the tab, with the switch *What others uploaded counts as present*; the *Minimum* badge of a saga sets one of its own for it, and **Minimum quality of this film…** one for a single part. It comes on top of the [ladder of the qualities](#ladder-of-the-qualities): a release on no step of the ladder is below the minimum anyway.

![Minimum quality of the sagas](../img/screenshot/en/publish-minimum-quality-dark.png)

**Choices.** On a part: **Accept as is** on a torrent of others (that one is fine: the part is not missing), **Ignore** (it does not count), each with its undo. On the whole: **Mark complete** (nothing is missing as it is now; a part out later counts again) and **Hide** (out of the list; **Show the hidden ones** at the bottom brings it back).

In a collection of series a torrent is accepted **for the seasons it holds**: one for each season, or a pack for several at once. Accepting another one for a season takes the place of the first for that season only, and *Undo* takes away that torrent and leaves the others. The series stops being missing when every season out is yours or accepted (or by others, with *What others uploaded counts as present*); until then its line says how the seasons stand, *yours S01 · accepted S02 · missing S03, S04*, and a season out later counts again. Only a torrent that holds a whole season can be accepted, not single episodes. One accepted before version 0.89.0 stays good for the whole series, until you undo it or accept another in that series: then it counts for the seasons it holds.

**To the plan.** In sagas and collections, **To the plan (N)** at the top adds to the [Plan](#plan) every missing film not there yet; the list icon on the row of a missing film adds that one only. Either way the film keeps the saga or the collection it came from. A film already in the plan has a grey tick instead.

**Banned groups.** A release of a banned group does not count: a part found only from them stays missing as *Banned groups only*. **Banned groups** at the top lists them; the shield next to a torrent bans its group, or lets it back. The group is the part after the last dash of the name, whatever the case, for series, sagas and collections alike.

![Banned groups](../img/screenshot/en/publish-banned-groups-dark.png)

**By quality.** **By quality** shows, instead of the parts, a row for each quality you uploaded the collection in, with a cell per part: *Mine*, *By others*, *Other qualities* (on the tracker only in other ones), *Banned groups only*, *Absent*. A cell opens on its torrents, with *Accept as is* and *Ignore* for that quality only; the eye hides a whole row. The choice is kept by the browser, for each tab. Series checked before this version are shown only this way until the next check.

![A series by quality](../img/screenshot/en/publish-missing-series-dark.png)

![A series uploaded one episode at a time: a season has only some](../img/screenshot/en/publish-missing-episodes-dark.png)

### Ladder of the qualities

What counts, and in what order, is set by two ladders, one for the films (sagas, collections, **To improve**) and one for the series: steps "resolution type", best first. A step holds that type from that resolution up (*1080p Remux* holds a 2160p Remux too, if no step above takes it), a Full Disc counts as a Remux. A release on no step does not count: in the missing films it is *below the minimum*, in **To improve** it is never the best. On the same step, the higher resolution wins.

| | Default |
|---|---|
| Films (`QUALITY_LADDER_MOVIES`) | 2160p Remux → 1080p Remux → 2160p WEB-DL → 1080p WEB-DL |
| Series (`QUALITY_LADDER_SERIES`) | 2160p WEB-DL → 1080p WEB-DL |

So with the default ones a 1080p Remux beats every WEB-DL, and a Remux or a WEB-DL below 1080p does not count. A step is only Remux or WEB-DL: an Encode (even in 2160p), a WEBRip or an HDTV never counts. Change them in **Settings** → **Publishing**, *Ladders of the qualities* (administrators only): the arrows move a step, the cross removes it, a resolution and a type add one, *Back to the default* puts the default ladder back; **Save** keeps the change. Or set them in `.env` ([Configuration](configuration.md#publishing)), for example `QUALITY_LADDER_SERIES=2160p WEB-DL, 1080p WEB-DL, 720p WEB-DL`: then they are locked in the page. The films already searched are searched again with the new ladder.

![The ladders of the qualities in the settings](../img/screenshot/en/settings-quality-ladders-dark.png)

### To improve

With Prowlarr set (`PROWLARR_URL`, `PROWLARR_API_KEY`), a fourth tab, **To improve**, lists the films you uploaded that exist in a better version: on the left the film (its title on TMDB, in `TMDB_LANGUAGE`, asked when the film is searched; until then, the title of your upload), then **Yours** (your best upload of it) → **The best** found on your indexers, with the indexer and its seeders. What counts is the films' [ladder of the qualities](#ladder-of-the-qualities), in any language: the Italian you add with a merge. Upscales do not count. **To the plan** adds the film to the [Plan](#plan); a film already there says so. At the bottom, how many films you have in the best version found, how many Prowlarr did not find, and how many are not searched because nothing can beat them (on the first step of the ladder: a 2160p Remux or Full Disc by default).

The search runs in the thread of the checks, once a day, 15 minutes after the start the first time: each film is searched again after `PROWLARR_RECHECK` (7 days by default), one request every 30 seconds, so the indexers are never flooded.

![To improve: your films in a better version](../img/screenshot/en/publish-improve-dark.png)

### Collections from MDBList

With an MDBList key (`MDBLIST_API_KEY`, from your account preferences on mdblist.com) the two **Collections** tabs follow lists on MDBList: **Lists** → paste the link of a public list (`https://mdblist.com/lists/user/list-name`; an IMDb or Trakt list copied there works too) → **Read**. Wayfinderr tells how many films and how many series the list holds and proposes to follow it as what it holds most: **List of films** (a collection under **Films**, the series of the list left out) or **List of series** (a collection under **Series**, the films left out); change it if it is wrong, then **Follow**. A list with both can be followed twice, once per kind. In the lists you follow, each says **Films** or **Series**.

A new list is checked at once, the others every night, a request or two to MDBList each, a few more to read it before following it. **Unfollow** removes the collection and the choices on its films or series; the list on MDBList does not change. The lists followed before this version are lists of films.

![The lists followed on MDBList, and a list read before following it](../img/screenshot/en/publish-lists-dark.png)

![A collection of series: one has only some seasons on the tracker, with a torrent accepted for the second](../img/screenshot/en/publish-missing-series-lists-dark.png)

### Moving from bookrr

bookrr exports its missing films with **Settings → Plan → Export plan and missing films** (bookrr 0.46 or later). In Wayfinderr, **Settings** → *Publishing* → **Import from bookrr** → **Choose the file**: the results, your choices, the minimum qualities, the banned groups and the lists followed replace those here. The films of the plan come too, with their .torrent files (they become Wayfinderr's source .torrent files), the client they were sent to, the best version found of each and the client the plan sends to. The import can be repeated until the move: a film is found again by its id in bookrr (or its TMDB id), and the pairs bookrr already planned in Merge are linked again by the hashes of their two files, never planned twice. A .torrent file bookrr no longer had and Wayfinderr does not have either is listed as one to load again. Then switch on **Plan moved** in bookrr: it stops checking and its pages become read only.

![The publishing settings, with the import from bookrr](../img/screenshot/en/publish-settings-dark.png)

## Plan

The **Plan** page (under *Planning*) holds the films you want to release, from the choice of the source to your release on the tracker. It came from bookrr with the missing films ([Moving from bookrr](#moving-from-bookrr)) and needs the same settings, plus `TMDB_API_KEY` to add films and Prowlarr for the best version of each.

![The plan: two films in progress and three to do](../img/screenshot/en/publish-plan-dark.png)

**Tabs.** **To release** (to do, in progress, downloaded), **Found better** (those whose best version found is better than yours on the tracker), **Finished** (on the tracker), **Dropped** and **All**. In *To release* the films in progress come first, then those to do.

**A film to do.** Its card says where it comes from (a saga, a collection, your note), the best version found on Prowlarr (the badge; the tooltip names the release, its indexer and seeders), what you have on the tracker already and whether others uploaded it in a good quality. A film not out yet says when it comes out: it is searched once it is. **Load .torrent…** loads the source (the first is the video); a second .torrent makes it a merge, the Italian one. **Full Disc** lists the Blu-ray and UHD Blu-ray discs of the film on your indexers. **Download** sends its .torrent files to a client.

**A film in progress.** With one source, four steps: **Downloaded** (the client and how far it is, read from the clients every minute), **Rip** (when the source is a disc), **Upload** (to the server with more free space) and **On the tracker**. With two sources (a merge), a card for each .torrent with its role and how far it is, and the planned pair in Merge: each file is held as it arrives until the other one has, then the pair is analysed and merged; **Open in Merge** goes there. A film whose .torrent files are complete on a client becomes *Downloaded* by itself; once your upload of it is on the tracker, *Finished* (Wayfinderr reads your uploads from the tracker every hour and with the refresh button at the top (*Read again*): if the tracker does not answer, the chip at the top says so and the last ones read are kept).

**Where it is in Wayfinderr.** A film that went through here links to it: **Rip** and **Upload**, in the steps or under the card of each .torrent, open the rip (the Rips page, on its row, highlighted) and the upload; for a merge, **Open in Merge** opens the pair and **Open the upload** the merged file. A finished film keeps the same links next to when it was done.

![A finished film, with its rip and its upload](../img/screenshot/en/publish-plan-done-dark.png)

**The … menu** of a film: **Version…**, **Search on Prowlarr now**, the tracker and the best version on its indexer, **Mark downloaded**, **Mark done**, **Drop it**, **Back to do**, **Remove from the plan** (its .torrent files stay in Wayfinderr; its pair still waiting in Merge goes). The … of a .torrent sets its role (**It is the video**, **It is the Italian**), downloads the file or removes it from the film.

**Add a film.** **Add film…** takes a TMDB id, a themoviedb.org link or an IMDb id: the film is shown with its best version found and what you have on the tracker. You can load its sources at once (the video, and the Italian for a merge), choose its version and send it to a client. From **Missing**, **To the plan** adds the missing films of a saga or a collection, or one of them only ([how](#missing)).

![Add a film to the plan](../img/screenshot/en/publish-plan-add-dark.png)

**Download the sources.** The .torrent files of the film, the clients with their free space (a client *search only* cannot be chosen) and, under **Advanced**, the category, the tags and the folder. **Always send to … without asking** makes that client the one of the Add dialog too. With two .torrent files the pair is planned in Merge at once.

![Download the sources on a client](../img/screenshot/en/publish-plan-send-dark.png)

**Full Disc.** The full discs of the film found with Prowlarr, the best first (2160p before 1080p, then the seeders); **As the video** loads the .torrent (downloaded by the server: the Prowlarr key never reaches the browser). A release Prowlarr has only as a magnet link cannot be loaded.

![The full discs of a film](../img/screenshot/en/publish-plan-full-disc-dark.png)

**The version.** Extended, Director's Cut… for the release name ([The version](#the-version-extended-directors-cut)): the version chosen goes to the film's .torrent files, to its pair in Merge and to the uploads made from them. A dashed chip next to the title is the version the names of the .torrent files say: click it to choose it.

![The version of a film of the plan](../img/screenshot/en/publish-plan-version-dark.png)

### Films from a WEB-DL

A film can also arrive ready, as a WEB-DL, instead of being ripped. With the publishing module on, put its file in the folder of the WEB-DL, the same as the episodes (`webdl`, **Settings** → *Folders*): Wayfinderr tells it by its name, `Title_year.Service.mkv` (`Il Faro Spento_2021.Amazon.mkv`), renames it with a WEB-DL release name and sends it. The ripped films do not change.

In that folder a name with the template of the episodes is an episode, one with the template of the films is a film; any other, or one with `S01E02` in it, shows under *Names not understood* of the series. A film already there when Wayfinderr starts is left alone. One put in the folder of the rips is still taken, as before.

**In the plan.** A film with no .torrent has **Make it from a WEB-DL** in its … menu: the .torrent files, the rip and the merge go away, and the film waits for its file (**Make it from a disc** goes back). It is not needed: when a WEB-DL of a film of the plan arrives, the film is marked by itself, unless it already has a .torrent. From there three steps: **Arrived**, **Upload** and **On the tracker**; it is *Finished* once your upload is on the tracker, as the others. A film that is not in the plan goes on all the same.

**Name and file must agree.** Nothing in a file says it is a WEB-DL, but a disc leaves its signs: written by MakeMKV, TrueHD, DTS, PCM, PGS or VobSub subtitles, MPEG-2 or VC-1 video, a video above 25 Mb/s (60 in 2160p). A file with the name of a WEB-DL and one of these signs waits for you, and says which: **Upload it** if it is a WEB-DL after all, **It is a rip** to let it go on as the others.

![A film with the name of a WEB-DL and the signs of a disc](../img/screenshot/en/upload-web-film-dark.png)

A service that is not in the table is taken for a WEB-DL only when the file has no sign of a disc; then the service is asked in the rename dialog. A second WEB-DL of a film already here is paused.

**When a film is ready**, as the settings say: **Upload to the servers** (to the one with more free space), **Release locally** ([Release locally](#release-locally); if it does not work the film waits, with the reason) or **Wait for me** (*Waits for you* in **Uploads** and in the plan, until **Upload it** or **Release locally…**). A server that skips the files without Italian audio or subtitles skips it as any other. It is not held for a merge on its own; *Hold every new file* and a planned pair still hold it.

**The release name** comes from its template, for example `Il.Faro.Spento.2021.1080p.AMZN.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`: title and year from TMDB, the version of the film of the plan, the service from the table, the rest read from the file. As for the series it is not asked when nothing is missing, on a server with the release after each upload and for a local release.

![The service of a WEB-DL film, asked with its release name](../img/screenshot/en/release-web-film-dark.png)

**Settings** → *WEB-DL films* (administrators) has the name of the files, with a box to try one, the services (the same table as the series), the release name and what a film does once ready.

![The settings of the WEB-DL films](../img/screenshot/en/settings-films-dark.png)

### Two versions joined for Dolby Vision 8.1

Some services give an episode or a film twice: one file with Dolby Vision, which looks wrong on a screen without it (profile 5), and one in HDR10 or HDR10+. Wayfinderr can wait for both and have [Dyadrr](#merge-with-dyadrr) make them into one, without re-encoding: the video, the audio and the subtitles of the HDR10 file with the Dolby Vision of the other, as profile 8.1. It plays in Dolby Vision where there is, in HDR10 or HDR10+ elsewhere.

It needs Dyadrr on (`MERGE_ENABLED` and its service), at version 0.42.0 or later. Off until you choose it:

- **a series**: **Join for Dolby Vision 8.1** when you add it, or … → **Change how it goes…**; there each season can do otherwise;
- **a film of the plan** with no .torrent: … → **Join two WEB-DL for DV 8.1**. It counts as made from a WEB-DL too.

**The names.** The two files have the name of the template, with something after the service that keeps them apart: `La Costa Lunga_S02E03_Il molo.Netflix_1.mkv` and `…Netflix_2.mkv`. Which is which is read from the video, and they can arrive in any order. The joined file is next to the HDR10 one, `… - DV 8.1.mkv`, and goes on as a single file would: alone or in the season pack, with a release name that has both (`…2160p.NF.WEB-DL.DV.HDR10.DDP5.1…`).

**Until they are joined nothing is sent.** An episode with one of the two *Waits for its other version*; with both it is *Being joined*, one at a time: which step of the seven, how far, for how long Dyadrr has been at work, and **Its log**, which opens the [Logs](#logs) on that job alone. A film shows it in the plan, as a step of its own, and in its upload. A file that has already both (profile 8 with HDR10) goes on without waiting.

![A season whose versions are joined for Dolby Vision 8.1: some joined, one at work, one that waits, one that could not be joined](../img/screenshot/en/publish-plan-series-dv-dark.png)

![A film whose two versions are being joined](../img/screenshot/en/publish-plan-dv-dark.png)

**Once it ended**, joined or not, **Its report** opens what Dyadrr measured: the scene changes compared, the frames, the black bars, the brightness and the checks of the file. It stays in the [history of the reports](#merge-with-dyadrr).

![The report of two versions joined for Dolby Vision 8.1](../img/screenshot/en/merge-report-dovi-dark.png)

**When they cannot be joined** (another edit, other black bars, frames that do not match) the episode is *Not joined* and says why. Then:

- **Go on without DV 8.1** sends the HDR10 file alone, or the only one there is. For a film it is **Upload it without DV 8.1**, on the file you choose; the other one is left out;
- **Try joining again**, after an update of Dyadrr for example;
- or put another file in the folder, in the place of the one that did not fit.

Some joined files have a warning worth a look: a Dolby Vision that has only the brightness of the scenes adds little to the HDR10; one whose brightness is far from the video is to be compared on the TV with the original.

**The two files stay** next to the joined one. With `DELETE_AFTER_UPLOAD` they are deleted with it, once it is on the server; after a local release they stay.

**A WEB-DL in Dolby Vision profile 5, with the join off**, does not go on its own: where there is no Dolby Vision its colours are wrong, so Wayfinderr stops and asks what to do with it.

- **Wait for the HDR10 version** turns the join on, and the file waits for the other one. With the HDR10 one already waiting here, they are joined at once. A film that is not in the plan is put there;
- **Publish it as it is** sends it where the settings say, as the others.

For a film it is asked in its upload and in the plan. For a series it is asked in the plan, once a season: the answer holds for the next episodes too, and is changed from … → **Change how it goes…**. Until the answer the episodes in profile 5 wait, with their HDR10 version if it arrives meanwhile, and so does the season pack; the others go on. Of an episode that has both versions, **Publish it as it is** sends the HDR10 one. Without Dyadrr, or for a film that was not found on TMDB, it can only be published as it is, and the reason is written there.

![A film in Dolby Vision profile 5, with the two answers](../img/screenshot/en/upload-dv5-dark.png)

![A season with three episodes in Dolby Vision profile 5: it is asked only once](../img/screenshot/en/publish-plan-series-dv5-dark.png)

### The Dolby Vision of a WEB-DL into a disc

The UHD of a disc is often only in HDR10, while the WEB-DL of the same film has Dolby Vision. [Dyadrr](#merge-with-dyadrr) can keep the video and the tracks of the disc and put the Dolby Vision of the WEB-DL in them, without re-encoding. The WEB-DL must be in Dolby Vision profile 5 or 8, the file of the disc in HDR10 or HDR10+.

**It often cannot be done.** With other black bars or another edit in the WEB-DL, Dyadrr refuses the two files: worth knowing before you download the second one. Nobody can tell beforehand, so Wayfinderr never does it on its own. It is asked for in two ways:

- **on the Merge page**: **Dolby Vision from a WEB-DL…**, then choose the video to keep and the file its Dolby Vision is taken from;
- **on a film of the plan**: … → **Take the Dolby Vision from a WEB-DL**. The file of the disc waits as it arrives; once the one with Dolby Vision is in the WEB-DL folder too, the two are joined by themselves. It works the other way round as well, with the WEB-DL first. It is one or the other: two WEB-DL, or a disc and a WEB-DL.

![The choice of the two files](../img/screenshot/en/merge-disc-dv-pick-dark.png)

![In the plan: a film that waits for the WEB-DL, one being joined, one refused](../img/screenshot/en/publish-plan-disc-dv-dark.png)

**The folders.** The two files stay where they are (`rip` and `webdl`) and are only read. Only the joined file is new: it is in the folder of the merged films (`merge`), with the name of the film and ` - DV 8.1`. From there it goes the way of a [merged file](#merge-with-dyadrr): it waits for you or goes on its own, as the merge settings say; they also decide whether the two files are kept or deleted after the join. A file already on a server, or released locally, stays as it is.

**The name** of the release always says `HYBRID`, since the Dolby Vision is not the disc's. The version of the film is the one of the disc's file.

**When the Italian audio is needed too**, the merge comes first, then the Dolby Vision goes into the merged file. With a film of the plan this happens by itself: the file without Italian waits for its merge, and the merged one waits for the WEB-DL.

**When Dyadrr refuses them**, the *Refused* tab of the Merge page and the film in the plan say why, with the report. The two files are as they were: **Try joining again**, or put another WEB-DL in the folder (a film of the plan tries it by itself), or upload the disc's file as it is. With the option turned off on the film, the file of the disc that waited goes on.

![Two files refused, on the Merge page](../img/screenshot/en/merge-disc-dv-refused-dark.png)

With a WEB-DL from another master Dyadrr joins the two all the same, and leaves a warning about the brightness: compare the file on the TV with the original.

![A join at work, on the Merge page](../img/screenshot/en/merge-disc-dv-dark.png)

### Series in the Plan

The **Series** half of the Plan (the switch at the top) follows the series you release from WEB-DL, one episode at a time or a season at a time. The files arrive on their own, from a program of yours, in a folder apart (**WEB-DL episodes**, [Folders](#folders)); Wayfinderr recognises them by name, renames them and sends them.

![The series of the plan: a series found in the folder, the episodes of the seasons, and a pack that waits for two of them](../img/screenshot/en/publish-plan-series-dark.png)

**The name of the files.** `{serie}_{SxxExx}_{episodio}.{servizio}`, for example `La Costa Lunga_S02E03_Il molo.Netflix.mkv`. Change it in **Settings** → *Series*, where **Try it with a file name** shows how a name is read before saving. The table there gives each service its tag (`Netflix = NF`). A title with the characters a file name cannot have written as `_` is found all the same (`Squadra F_A_R_O_`). A file whose name is not understood is listed under **Names not understood**, and read again when the template changes.

**Add a series.** A file of a series that is not in the plan is left alone: the series shows under **Found in the WEB-DL folder**, with **Add to the plan…** and **Ignore** (its files are no longer shown, whatever arrives, until **Stop ignoring** in the settings). **Add series…** adds one before its episodes arrive. The series is found on TMDB by its title; when more have the same one you choose it, and the choice is kept for the next files. The episodes already in the folder start as soon as it is added (with season packs, once their season is complete). A file is taken once it has not changed for 30 seconds (up to a minute and a half for those that arrived while Wayfinderr was off).

![Add a series to the plan](../img/screenshot/en/publish-plan-series-add-dark.png)

**One by one or in packs.** *Single episodes* send each episode as soon as it is ready; a *Season pack* waits for every episode of the season and sends them together, as one release. The settings have the default (*Single episodes*), each series can go another way and each of its seasons too: … on the card → **Change how it goes…**

![How a series goes, and one season of it](../img/screenshot/en/publish-plan-series-change-dark.png)

**The season pack** is made once every episode that TMDB gives the season is in the folder, also those not out yet. Until then the card says which ones it waits for, and **Go on with single episodes** sends at once those already there: nothing changes way on its own. From then on:

- it is one upload, with its files listed on its page: they go one after the other into a folder of the pack, and no file is deleted (`DELETE_AFTER_UPLOAD`) before all of them are on the server. Stopped halfway, what was sent is removed from the server;
- if one episode has no Italian audio or subtitles the whole pack is skipped, and says which. Put a new file of that episode in the folder and the pack is made again;
- its name has the season alone, `La.Costa.Lunga.S02.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`, and each file its own with the episode. When the episodes are not all alike (one in 720p, one with other audio) the name is asked, with what differs;
- it needs its own tracker command, **Tracker command for the season packs**, in the server and in the client of the local release: `{path}` is the folder. With Unit3Dup it is `-f {path}`; its `-u` would upload the files of a folder one by one. Without it the pack is only renamed. [With ITTUP](#with-ittup) there is nothing to set.

A season some of whose episodes already went on their own goes on that way, and cannot become a pack. The specials (season 0) go one by one unless you say otherwise for them. A pack cannot be held for a merge.

![The upload of a season pack](../img/screenshot/en/upload-pack-dark.png)

**When an episode or a pack is ready.** Each file is read as any other: without Italian audio or subtitles it is skipped, and the card says so. Then, as the settings say or as you choose for the series (the … of its card):

- **Upload to the servers**: into the upload queue, to the server with more free space;
- **Release locally**: into the release folder of the client on this machine ([Release locally](#release-locally)); over SSH the client needs its *WEB-DL folder* set, on the **Clients** page. If it does not work the episode waits, with the reason;
- **Wait for me**: it stays paused (*Waits for you* in **Uploads** and in the plan) until **Upload it** (**Upload the pack**) or **Release locally…**.

**The release name** comes from its template, for example `La.Costa.Lunga.S02E03.1080p.NF.WEB-DL.DDP5.1.ITA.ENG.H.264-TAG`: the service from the table, the rest read from the file. On a server with the release after each upload, and for a local release, the name is not asked: the tracker command starts at once. When something is missing (a service not in the table, a file without a readable track) it is asked, as for the films. To look at every name first, choose *Wait for me*, or leave that option of the server off.

**The squares** are the episodes of the season on TMDB, coloured by how they stand; the legend has those shown. Click one for its title, its file, why it stopped and its upload. A second file of an episode already on its way is paused, never uploaded twice. An uploaded file is deleted with `DELETE_AFTER_UPLOAD`, as the films.

**Settings** → *Series* (administrators) has the folder, the name of the files, the services, the release name, how the episodes go (one by one or in packs), what they do once ready and the ignored series.

![The settings of the series](../img/screenshot/en/settings-series-dark.png)

### Plan webhook

Wayfinderr can call an address of yours each time a film is added to the plan, by hand or in bulk from *Missing*: to keep another list in step, or to be notified (ntfy, Gotify, Home Assistant…). The import from bookrr calls nothing. Set it in **Settings** → *Webhook* (administrators), or in compose ([Configuration](configuration.md#publishing)): the address, the method, the headers (one `Name: value` a line, kept like a key) and the body. **Try it** saves and calls it with a made-up film.

![The webhook of the plan in the settings](../img/screenshot/en/publish-settings-webhook-dark.png)

The placeholders `{{event}}` (`plan.added`), `{{tmdb_id}}`, `{{imdb_id}}` (`tt0123456`), `{{title}}`, `{{original_title}}`, `{{year}}`, `{{release_date}}`, `{{status}}`, `{{source}}` (the saga or the list it comes from) and `{{note}}` are filled in the address (URL-encoded), the headers and the body. A body that starts with `{` or `[` is JSON: inside a string a value is escaped, outside it becomes a JSON value (a number, a text in quotes, `null` when unknown). Any other body is plain text. An empty body sends every value as JSON. For example, to add the film to another list as to do:

```
POST https://list.example.org/api/entries
Authorization: Bearer your-token

{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}
```

One call per film, one after the other, after the film is saved: a webhook that is slow or down never holds up the plan. Without an answer in 10 seconds, or with a 5xx or 429, it is tried once more; the outcome goes to the backend log with the host, never the headers. **Try it** goes to the log too (`event: test`). When the service refuses a call, the log and the message of **Try it** show the start of its answer, which usually says why: with **Try it** a 4xx may only mean that the service does not know the made-up film.

### ListO

ListO is a list of films and series, one per user, each entry with its status and the details of its release. Wayfinderr can keep your list in step with the plan: what you add gets its entry, and the entry follows it up to the tracker.

An administrator writes ListO's address in **Settings** → *ListO* (or `LISTO_URL` in compose). Then each user connects their own list: sign in on ListO, make a token under *Token API*, and paste it in the account menu (your username, at the bottom of the sidebar) → **ListO** → **Connect**. Wayfinderr asks ListO whose the token is before it saves it, and never shows it back.

![ListO's address in the settings](../img/screenshot/en/settings-listo-dark.png)

![ListO in the account menu: the list connected, with its entries](../img/screenshot/en/account-listo-dark.png)

A film or a series goes to the list of **who added it** to the plan, by hand or from Missing, one or many at a time; the import from bookrr sends nothing. An entry already on your list is taken over, never doubled.

| In Wayfinderr | Status on ListO |
| --- | --- |
| Film to do, with nothing on the server | `todo` |
| Film in progress or downloaded, up to its upload | `wip` |
| Film uploaded to a server, not yet on the tracker | `ready` |
| Film done: your release is on the tracker | `done` |
| Film dropped or removed from the plan | its entry stays as it is |
| Series added, no episode here yet | `todo` (the series) |
| Series with episodes | `wip` (the series); it never becomes `done` by itself |
| Episode, or season pack: here, working or waiting for you | `wip`, in an entry of its own |
| Episode, or season pack: uploaded, not yet released | `ready` |
| Episode, or season pack: released | `done` |

The details are filled as they are known, and only those: what Wayfinderr does not know never empties what you wrote.

| Field on ListO | From | Values |
| --- | --- | --- |
| Resolution | The tracker, the file, the names | `480p`, `576p`, `720p`, `1080p`, `2160p` |
| Dynamic range | The file, the names (a plain `HDR` is `hdr10`; an unnamed one stays empty until the file is read) | `sdr`, `hdr10`, `hdr10plus`, `hlg`, `dv`, `dv_hdr10`, `dv_hdr10plus` |
| Source | The type on the tracker, how the film is made (the rip of a disc is a remux, a file that arrives ready a WEB-DL), the names; an encode or a WEBRip has no value there | `webdl`, `remux` |
| Video codec | The names, else the file, written as the source does (`hevc` for a remux, `h265` for a WEB-DL) | `avc`, `h264`, `x264`, `hevc`, `h265`, `x265`, `av1`, `vp9`, `vc1`, `mpeg2` |

For a merge, the details are those of the video, never of the file that gives the Italian audio.

- Only what changed is sent, a few seconds after the change and never while you wait: a ListO that is slow or down holds nothing up. What did not go is tried again every 15 minutes, and the dialog says why.
- What you change by hand on ListO stays, until that same field changes in Wayfinderr. An entry you delete there comes back only when its film moves on.
- **Send the whole plan** sends everything again, also over what you changed by hand. The films and series nobody is known to have added (those in the plan before this version, or from bookrr) become yours: with more than one user, whoever should have them presses it.
- **Disconnect** forgets the token; the entries stay on ListO.
- If an administrator changes the address, each user connects again: a token never goes to an address its user did not see.
- On ListO everyone signed in can read everyone's list.

If the [Plan webhook](#plan-webhook) calls ListO already, empty its address: with both, the second one finds the entry already there.

## Settings

**Settings** in the sidebar holds the settings of each part of Wayfinderr, a tab each: **Publishing** (tracker, MDBList, Prowlarr, the nightly check and the import from bookrr), **Series** ([their names and what they do](#series-in-the-plan)), **Webhook** (the [Plan webhook](#plan-webhook)) and **ListO** ([its address](#listo)), for administrators and with the publishing module on; **Merge** (the [merge choices](#merge-with-dyadrr)) with merging on; **Rips** (the [exclusions](#automatic-ripping) and, for administrators, the TMDB key and on Windows MakeMKV's) with ripping on; **Local release** ([where the films go and ITTUP](#with-ittup)), **Folders** and **Compose** ([below](#folders)) for administrators. The pages of the modules have no settings button: when something must be set before a module works, its tab and **Settings** in the sidebar have a red dot, and the page links to the tab. A tab can be opened from a link (`/settings?tab=webhook`). **Access** stays a page of its own, with a button at the top of Settings for administrators. Each tab has **Save** and **Undo the changes**; a setting given in compose wins and is locked there.

![The Settings page, on the Rips tab](../img/screenshot/en/settings-rips-dark.png)

### Folders

**Settings** → *Folders* (administrators) says where each folder is, inside the one mounted as `/data` (`DATA_DIR`, [Configuration](configuration.md#docker-compose)):

| Folder | By default | What is in it |
|---|---|---|
| **Downloads** | `downloads` | The full discs and the RAR archives, from the torrent client |
| **Rips** | `rip` | The watch folder: the `.mkv` files made from the discs |
| **WEB-DL** | `webdl` | The [films](#films-from-a-web-dl) that arrive as a WEB-DL and the episodes of the [series of the plan](#series-in-the-plan). Two versions joined for Dolby Vision 8.1 stay here, and so does the joined file |
| **Merged films** | `merge` | The films Dyadrr merges, and its temporary files while it works. The two files of a pair stay where they are. A disc joined with [the Dolby Vision of a WEB-DL](#the-dolby-vision-of-a-web-dl-into-a-disc) goes here too |
| **Seeding** | `seeding` | The films released on this machine, where they seed |

They must be on the same disk, none inside another. A folder can be deeper (`media/rip`), and one that is missing is created. Changing a folder does not move its files: rename it on the disk first, then here. The uploads, the rips and the pairs follow it; a file still in the folder of before stays there and is read from there. Nothing can be changed while a rip, a merge or an upload is running. With another downloads folder the discs already in it are listed but not ripped, as the first time.

Wayfinderr never writes, moves or deletes anything in the downloads. Into the seeding folder it only moves the files it [releases here with ITTUP](#with-ittup); what is already there stays, unless you confirm to replace a release with the same name.

The download client of a [local release over SSH](#over-ssh) has its own paths, as its machine sees them: if you rename the watch folder or the one of the WEB-DL, change them there too.

With a compose from before 0.93.0, which mounts each folder on its own, the page only shows them, and the merged films go with the rips. After going over to `DATA_DIR`, it asks to confirm them, and nothing runs until then ([Installation](installation.md#one-folder-for-everything)).

![The folders, inside the one mounted for everything](../img/screenshot/en/settings-folders-dark.png)

### Variables of the compose

**Settings** → *Compose* (administrators) lists the variables that are set only in `.env` or in the compose ([Configuration](configuration.md#backend)), with the value in use. Next to each one, *From the compose* or *Default*: a variable to which the compose gives the default value counts as *Default*. If a value is not understood (`RIP_ENABLED=True`: only `true` turns it on), the row says so and shows the one in use instead.

It is read only: change the variables in `.env`, then recreate the backend (`docker compose up -d`). Keys and codes are never shown, only whether they are set. The variables that can also be set in the web UI are in their own tab, or in **Access**.

![The variables of the compose, with their value and where it comes from](../img/screenshot/en/settings-compose-dark.png)

## Logs

What Wayfinderr and Dyadrr did, kept on disk in the data volume (`/app/data/logs`, one file a day): the backend, the Dyadrr runner, and every analysis, merge and join for Dolby Vision 8.1, phase by phase: each phase shows up as it starts, while Dyadrr works, with how long the one before took (at the `debug` level, also how far it is). Filter by source, level, text and day, and download what you see. A merge pair's page shows its own lines. With merging on, the backend also says at start whether the release folder of the local releases is mounted and how many films released locally it finds there, and why a film released locally is left out of **Pair…** (see [Troubleshooting](troubleshooting.md#torrent-cleanup-and-release)). The **Test** of a client or a server goes to the log, passed or failed and at which step; so do what the interface refuses with an error (an MDBList list that cannot be read, a full disc Prowlarr does not give, a release that cannot be done, an upload that cannot be matched to its torrent again), a client that stops answering to the plan (once, and again when it answers), and on the access side a refused API key, too many sign-in attempts, a request from another site and an OIDC sign-in not completed. Never a password, a key, a token or the query of an address.

Every change to the settings leaves an `info` line with the user who made it and what changed (`changes`): adding, changing or removing a client or a server (`Client changed`, `Server added`…), and saving **Settings** → *Publishing*, *Webhook*, *Merge* and *Rips* (`Publishing settings changed`, `Merge settings changed`, `Rip exclusions changed`). Only the fields that changed, each with its new value; a list shows what was added and removed. A password, a key, a token, the tracker command, the headers and the body of the webhook show only `set`, `changed` or `removed`; the address of the webhook shows only its host. A save that changes nothing writes nothing.

How long they are kept: `LOG_RETENTION_DAYS` and `LOG_MAX_SIZE_MB` ([Configuration](configuration.md#logs)).

## Look and feel

The sun/moon button at the bottom of the sidebar switches between the dark and the light theme; the palette button picks one of five accent colors (violet, red, blue, green, amber), also used for the browser tab icon. Both are kept in this browser.

![Dashboard, light theme](../img/screenshot/en/dashboard-light.png)
