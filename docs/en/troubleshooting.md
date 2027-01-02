# Troubleshooting

[Italiano](../it/troubleshooting.md)

Common problems and what to do. The commands are for Docker Compose; in a local run read the
backend terminal instead of `docker compose logs`. The **Logs** page shows the same log, with
filters, without a terminal.

- [Install and start](#install-and-start)
- [Login](#login)
- [Servers](#servers)
- [Uploads](#uploads)
- [Rips](#rips)
- [Torrent cleanup and release](#torrent-cleanup-and-release)
- [Merge](#merge)
- [Missing](#missing)
- [Plan](#plan)
- [Database](#database)
- [Asking for help](#asking-for-help)

## Install and start

### Port 3000 or 5800 already in use

Something else listens there (the backend's 3001 too, in a local run). Find it (`lsof -i :3000`,
on Windows `netstat -ano | findstr :3000`) or publish another port in `docker-compose.yml`:

```yaml
services:
  wayfinderr-frontend:
    ports:
      - "3100:3000"
```

### The page is blank, or "The backend is not reachable right now"

The browser only talks to the frontend, which proxies `/api`, `/health` and `/ws` to the backend at
`BACKEND_URL`, compiled into the image (default `http://wayfinderr-backend:3001`).

```bash
docker compose ps
docker compose logs --tail 50 wayfinderr-backend
curl http://localhost:3000/health
docker compose exec wayfinderr-frontend wget -qO- http://wayfinderr-backend:3001/health
```

Both containers must share a Docker network, and the backend must be reachable as
`wayfinderr-backend`. For another address rebuild the frontend with `--build-arg BACKEND_URL=...`;
in a local run set `BACKEND_URL` in `frontend/.env` and restart `npm run dev` (rebuild for
`npm start`). Then a hard refresh (Ctrl+Shift+R).

### The backend stops at start

```bash
docker compose logs --tail 50 wayfinderr-backend
```

Usually the data volume is not writable, the watch folder is not mounted, or a migration failed (the
log says which). In a local run, `npm run db:deploy` creates or updates the database.

## Login

### Where is the setup code?

It is printed in the backend log while no user exists:

```bash
docker compose logs wayfinderr-backend | grep "setup code"
```

It is logged as a warning (hidden with `LOG_LEVEL=error`). Every start without a user prints a
new random code: use the latest one, or fix it with `WAYFINDERR_SETUP_CODE`. Whoever has it can
create the administrator.

### Forgotten password

An administrator gives the user a new password: **Users** → **⋯** → **New password…**. If no
administrator can sign in, from the command line:

```bash
docker compose exec wayfinderr-backend node dist/cli.js user-password <username>
```

It prints a new random password, to be changed at the next sign-in, and signs that user out
everywhere. `user-list` lists the users; `user-enable` and `user-admin` enable a disabled user or
make them an administrator. As a last resort `reset-auth` deletes every user and the settings of
the **Access** page (servers and history are kept): reopen the page, the setup screen is back with a
new setup code in the log. Local run: `cd backend && npm run build && node dist/cli.js <command>`.
See [Locked out](usage.md#locked-out).

### "This user is disabled: ask an administrator"

The password is right, but an administrator disabled the user: enable it again (**Users** → **⋯** →
**Enable**, or `node dist/cli.js user-enable <username>`).

### Signed out sooner (or later) than expected

A sign-in lasts the **Session duration** of the **Access** page (7 days by default), renewed while
in use unless **Renew while in use** is off. A shorter duration also ends older sessions at once.
`SESSION_TTL` and `SESSION_SLIDING` in `.env` win over the page; an invalid value is ignored with
`Invalid value in compose: ignored` in the log. `node dist/cli.js auth-status` shows what applies
and where it comes from.

### Sign-in with OIDC

**No "Sign in with …" button.** It shows once **Enabled** is on and the issuer, the client ID and
the public address are set (Access page, or `OIDC_*` and `PUBLIC_URL` in `.env`). `node dist/cli.js
auth-status` shows what applies.

**The provider says the redirect URI is not allowed** (`redirect_uri mismatch`, `Invalid
redirect URI`…). The provider must have exactly the **Redirect URI** of the Access page: the
**Public address** followed by `/api/auth/oidc/callback`. The public address is the one in the
browser's address bar (scheme, host and port), behind a reverse proxy too.

**"This … account is not linked to any user".** Sign in with your password and link it from the
account menu (**Link to …**). Each user links their own; an administrator cannot link it for them.

**"This … account is already linked to another user".** One provider account goes with one user:
unlink it there first (account menu, **Users** → **⋯** → **Unlink from …**, or
`node dist/cli.js oidc-unlink <username>`).

**"The sign-in took too long or was started in another browser".** The sign-in must come back
within 10 minutes, in the same browser that started it. Try again.

**"… did not confirm who you are"**, or **Test** fails. The provider is unreachable from the
backend, the issuer is not exactly the one in its discovery document (a trailing `/` counts), or
the client ID or secret are wrong: the backend log has `OIDC provider unreachable` or `OIDC sign-in
refused` with the reason. The password always works meanwhile; `node dist/cli.js oidc-off` turns
OIDC off when it was set on the Access page.

### "Too many attempts: try again in N min"

5 failed logins (or setup codes, or current passwords) in 15 minutes from the same client block it
until the oldest failure is 15 minutes old. Wait, or restart the backend (the count is in memory).
The client is the address the reverse proxy forwards in `X-Forwarded-For` (with the built-in HTTPS,
the address the frontend sees); without either every device shares one count.

### Signed out on every device

Expected after **Change password** (signs out every other device) or **Sign out everywhere**.
Sessions also end after 30 days.

### "Cross-site request refused" behind a reverse proxy

The reverse proxy must pass the original `Host` header: the backend compares it with the page's
`Origin` when the browser sends no `Sec-Fetch-Site`. Traefik and Pangolin do by default; in nginx
use `proxy_set_header Host $host;`. Point the proxy at the frontend, never at the backend. See
[Deployment](deployment.md#reverse-proxy-https). With the built-in HTTPS, open the app at the
address the browser shows for it, not at another name of the same machine.

### No live updates behind a reverse proxy

The WebSocket is `/ws` on the same address as the page. Traefik and Pangolin need no extra settings;
nginx needs `proxy_http_version 1.1` and the `Upgrade`/`Connection` headers for `/ws` (example in
[Deployment](deployment.md#nginx)). The status bar at the bottom says *Live* when it is connected.

## HTTPS

These are about the [built-in HTTPS](deployment.md#built-in-https). Its state is in the frontend log:
`docker compose logs wayfinderr-frontend | grep https`.

### The frontend stops at start: `HTTPS_DOMAIN must be a host name` (or `not a wildcard`)

`HTTPS_DOMAIN` is the app's address alone: `wayfinderr.example.com`, without `https://`, a port or a
`*`. A wildcard certificate is fine; the domain is the name it covers.

### The page does not open, and the log says `HTTPS on port 3000 not started yet: no certificate yet`

With `HTTPS_DOMAIN` the port answers only once the certificate is in the volume: copy `fullchain.pem`
and `privkey.pem` (step 4 of [Built-in HTTPS](deployment.md#built-in-https)). HTTPS starts within
seconds, without a restart.

### The browser says the connection was reset, or `ERR_SSL_PROTOCOL_ERROR` on `http://`

With `HTTPS_DOMAIN` the port speaks HTTPS only, with no redirect: open `https://<domain>:<port>`.

### `certificate … not used (…)`

The new files were refused, and the certificate in use stays:

- `the certificate is for …, not wayfinderr.example.com`: another domain, or a wildcard of another
  level (`*.example.com` does not cover `a.wayfinderr.example.com`).
- `privkey.pem is not the key of the certificate`: the key of another certificate; or the two files
  were copied one at a time and the second is not there yet (it fixes itself once it is).
- `the certificate expired on …`, `valid only from …`: out of its dates (check the clock too).
- `not a PEM certificate` / `not a PEM private key`: another format (DER, PKCS#12): convert it to PEM.

### The browser says the certificate is not valid

The certificate is self-signed or of another domain, or the chain is missing: `fullchain.pem` must
hold the certificate **and** the intermediate ones (certbot's `fullchain.pem`, not `cert.pem`).

### `the certificate expires in N days and no new one has arrived`

Renew the certificate where you got it and copy the two new files in: they are taken up without a
restart.

### `… no longer used (Let's Encrypt and the ports 443 and 80 were removed)`

A setting of 0.38–0.41 is still in `.env` (`HTTPS_CERT_SOURCE`, `ACME_*`, `HTTPS_PORT`, `HTTP_PORT`;
in the backend log, `HTTPS_CERT_SSH_HOST is no longer supported`): remove it, and `COMPOSE_FILE` too.
The app's port now speaks HTTPS: see [Built-in HTTPS](deployment.md#built-in-https).

## Servers

### The test fails

**Test** checks the free space (Ultra-API, or over SSH) and the SSH/SFTP login, and says which
part failed.

- SSH: try the same login from the machine Wayfinderr runs on (`ssh -p <port> <user>@<host>`). A
  server saved without a password uses the key in `SSH_PRIVATE_KEY_PATH`: with Docker the key file
  must be mounted in the backend container and readable by it.
- Ultra-API: check the endpoint (`https://<user>.<host>.usbx.me/ultra-api/get_diskquota`) and the
  token, by hand:
  ```bash
  curl -H "Authorization: Bearer <token>" https://<user>.<host>.usbx.me/ultra-api/get_diskquota
  ```
- The remote folder is created if missing: the SSH user must be allowed to.

### `SSH host key of … changed: expected SHA256:…, got SHA256:…`

The server (or the machine of a local release) answered with another SSH host key than the one kept
at the first connection, so Wayfinderr sent nothing to it. Either the server was reinstalled or
moved, or something between Wayfinderr and the server is pretending to be it.

Compare the new key with the server's own, from a console or the provider's panel:
`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` (or the `ecdsa`/`rsa` one). If it matches,
**Servers** → edit the server → **Host key** → **Forget**, then **Test**: the new key is kept. For a
local release: **Clients** → edit the client. If it does not match, forget nothing.

### A server shows "Online via SSH", or "Unreachable"

**Online via SSH**: the storage API did not answer, so the free space was read over SSH (the user's
quota, else the disk of the upload folder) and the server still takes uploads. **Unreachable**:
neither the API nor SSH answered; the server takes no uploads.

The Ultra-API service on the server may have stopped. **Restart API** on the **Servers** page runs
Ultra's Ultra-API script over SSH and picks *Restart*, the same as doing it by hand:

```bash
bash <(wget -qO- https://scripts.ultra.cc/util-v2/Ultra-API/main.sh)
```

(then `3` for *Restart*). Turn on **Restart automatically when unreachable** to have it done by
itself, at most once every 15 minutes per server. If the restart works but the API stays
unreachable, check the endpoint and the token.

## Folders

### "Nothing runs until the folders are confirmed"

The compose now mounts one folder (`DATA_DIR`) and Wayfinderr had files from before. Open **Settings** →
*Folders*, say where each folder is and confirm ([Installation](installation.md#one-folder-for-everything)).

### A folder is refused

- *must be apart*: no folder can be another one, or be inside it: its files would be taken twice.
- *is on another disk*: a folder mounted inside `DATA_DIR` from another disk (or a btrfs or ZFS volume of
  its own) cannot be used: moving a file there would be a copy.
- *cannot be created*, *cannot be written*: check the owner and the permissions on the host.
- *… is running: change the folders once it is done*: nothing changes under a rip, a merge or an upload.

## Uploads

### A file is not picked up

- It must be a `.mkv` inside the folder of the rips or, for a WEB-DL, in its own (subfolders included),
  and its size must have been stable for 30 seconds: MakeMKV may still be writing it. In `merge` only
  the films Dyadrr merges are picked up.
- Docker Desktop (Windows/macOS) and network shares do not forward file events: set
  `WATCH_USE_POLLING=true`. The rescan every 30 seconds picks files up anyway, within a minute or two.
- Check in **Settings** → *Folders* that the **Rips** folder is the one the files arrive in:
  ```bash
  docker compose exec wayfinderr-backend ls -la /data/rip/
  ```

### Skipped: "No Italian audio or subtitles"

The server's media policy skips files without Italian. Check the tracks:

```bash
docker compose exec wayfinderr-backend ffprobe -v error -show_entries stream=codec_type:stream_tags=language "/data/rip/<file>.mkv"
```

If Italian is missing the skip is right. To upload such files anyway, set the server's **Media
policy** to *Always upload*, then **Retry** the upload. With merging on, such a file is held for a
merge instead (see [Merge](usage.md#merge-with-dyadrr)).

### Stuck in queue, or failing

- Every server that could hold the file may be busy (one upload per server) or full: the dashboard
  shows their free space.
- Failed uploads show the error on their page; **Retry** queues them again. Check the SSH login with
  **Test** on the server.
- "Permission denied" writing the local file (moving a rip, `DELETE_AFTER_UPLOAD`): the backend
  container must be able to write the watch folder (no `:ro` on its mount).

### A page is slow to open

With `LOG_LEVEL=debug` the backend log writes *Slow request* for each request over half a second,
with its address (`path`) and its time (`ms`): put those lines in the issue.

### Slow uploads

The upload runs over SFTP from the machine Wayfinderr runs on: its upload bandwidth is the limit.
`MAX_CONCURRENT_UPLOADS` uploads run at once, at most one per server.

### A download from the browser stops, or comes out short

- **Download** sends the file as it is read from the disk. The frontend proxy closes a connection
  where nothing has moved for 5 minutes: a download paused in the browser for longer stops. Resume
  it: the browser asks for the part still missing (`Range`), it does not start over.
- A reverse proxy in front of Wayfinderr can cut it sooner, or hold the whole file before sending
  it: switch off response buffering and raise its read timeout for `/api/uploads/`
  (nginx: `proxy_buffering off; proxy_read_timeout 1h;`).
- **Download** is not offered: the file is no longer on this machine (uploaded with
  `DELETE_AFTER_UPLOAD=true`, deleted after a merge), or it is a film released locally, read where
  it seeds (download its .torrent instead).
- A clip fails with `The length of the film is not known`: the file was probed before the length was
  stored. **Read again** on its page, or cut the clip from a time.
- **Download both** in the report gives only one clip: the browser blocked the second download.
  Allow the site to download several files (Chrome asks once, in the address bar) and click again.
- A clip shows a few seconds before the time asked: the video is copied without re-encoding, so it
  starts on the keyframe before. Its time starts at 0; its name says where it comes from.

## Rips

### Nothing is ripped

The **Rips** page says what is missing at the top: the MakeMKV runner offline (start the service with
`--profile makemkv`, `WAYFINDERR_RUNNER=1`), TMDB not configured, the downloads folder not mounted.
A download is ripped only once nothing in it changed for `RIP_QUIET_MINUTES`; the downloads already
there when ripping was turned on are listed as skipped (*Rip anyway*). A path matching an
exclusion rule is skipped on purpose (**Settings** → *Rips*).

On Windows with the installer, "MakeMKV not found" means that MakeMKV is not installed in its usual
folder (`C:\Program Files (x86)\MakeMKV`): as soon as you install it the waiting rips start.

### "Needs attention"

The rip did not guess: several long titles, an unsure TMDB match, no Italian track, several discs.
*Choose…* the title and/or the film, and it goes on. See
[Automatic ripping](usage.md#automatic-ripping).

### MakeMKV fails

An expired `BETA` key, a crash, a damaged download. The rip's menu → *Rip without MakeMKV* rips an
unencrypted disc with mkvmerge or ffmpeg instead (see [Rip without MakeMKV](usage.md#rip-without-makemkv)).
The MakeMKV GUI on port 5800 shows its own log.

On Windows the key to renew is the one in **Settings** → *Rips*: the service has an account of its own
and does not see the one typed in MakeMKV's window.

### A Blu-ray ripped without MakeMKV has every track `und`

Before 0.62.2, a Blu-ray missing its `BDMV/CLIPINF/*.clpi` files ripped without MakeMKV came out
with no language on any track (mkvmerge reads them only from there), so no Italian track was found
and the merge refused it. Now the languages come from the playlist: rip the disc again. The log
says `Languages of N tracks taken from the playlist`.

### The MakeMKV container cannot write the watch folder

Set its `USER_ID`/`GROUP_ID` to the owner of `DATA_DIR`. The automatic rips are written in
`/data/.wayfinderr` and moved by the backend; a rip started by hand in its GUI needs `/data/rip` as the
output folder.

## Torrent cleanup and release

- **The torrent is not removed**: only a 100% match is removed by itself; anything less shows a
  suggestion and **Remove torrent now** on the upload page. Generic names (`title_t00.mkv`) never
  match: rename the file, or rip into a folder named after the film. Set `TMDB_API_KEY` to match
  names in different languages. See [Remove the source torrent](usage.md#remove-the-source-torrent).
- **Test connection** on the client fails: enable qBittorrent's WebUI; from Docker use
  `http://host.docker.internal:8080` (the compose file maps it on Linux too).
- **A release's torrent is never removed**: by design, the torrent of a film Wayfinderr released
  (on a server or locally) seeds for good. The upload says *seeds the release of …: it is never
  removed*; remove it from qBittorrent yourself if you mean to.
- **"mount its release folder (LOCAL_RELEASE_DIR) to pair it"**, or a film released locally missing
  from **Pair…**: choose the client's release folder on this machine as **Seeding** in **Settings** →
  *Folders* (without `DATA_DIR`: `SEEDING_DIR` in `.env`, then recreate the containers). If it is set, the
  file seeding there must have the size of the uploaded one: a file changed or moved by hand is
  not taken. The backend log says which (`docker logs wayfinderr-backend`, or **Logs**, source
  *backend*): at start, `Release folder /seeding: N entries, X of Y films released locally found
  there`, or why the folder cannot be read; then one line per film left out, `Released locally, not
  offered for a merge: <file>: <reason>` with the path it looked at:
  - `NOT_MOUNTED`: neither `DATA_DIR` nor `LOCAL_RELEASE_DIR` is set in the backend;
  - `NO_REMOTE_PATH`: Wayfinderr does not know where the release moved the file;
  - `NOT_FOUND`: no file at `<release folder>/<name>/<name>.mkv` (moved or renamed after the release,
    or the client's release folder is not the one mounted);
  - `SIZE_MISMATCH`: a file is there, with another size than the uploaded one;
  - `UNREADABLE`: the folder or the file cannot be read by the backend's user (`EACCES`).
- **The Remote path of a release is wrong, or the file shows as missing**: once the tracker command
  ends with `DONE`, Wayfinderr looks for the file by its exact size, where it was released, else
  within 3 levels of the release and upload folders. A file the command moved there is followed
  (`Release moved by the tracker command: <old> → <new>` in the backend log); one moved anywhere
  else (a fixed seeding folder such as `SHARED_QBIT_PATH`) is not found: the old path is kept, the
  file shows as missing and the log says `Release not found after the tracker command`. Point the
  uploader at the release folder, or move the file back and press **Link**. `Cannot check where the
  release is` is an SSH or SFTP error: nothing was changed.
- **The tracker command does not start**: the server (or the client's machine, for a local release)
  needs `tmux` and `bash`, and the command must work in a login shell there. The **Tracker** card
  shows its output.

### A local release with ITTUP does not start

**Test connection** on the client, and **Settings** → *Local release*, say what is missing:

- **"The ITTUP container is not running"**: `docker compose --profile ittup up -d`, or add `ittup` to
  `COMPOSE_PROFILES`; then `docker compose logs ittup`.
- **"The volume of ITTUP is not mounted"**: the compose is from before 0.95.0. Take the new one: the
  backend mounts `ittup-config` too.
- **"ITTUP lacks some of its keys"**: the tab marks them. TheTVDB's is needed for the films too.
- **"… has only an API key"**: ITTUP signs in to qBittorrent with a username and a password.
- **"… does not see /data/seeding"**: qBittorrent does not have the single folder at the same path. Mount
  it there ([Installation](installation.md#local-release-with-ittup)).

### A film is on the tracker, but "Not seeding"

ITTUP uploaded it, but its torrent is not seeding in qBittorrent. The **Tracker** card says why:

- *not in the download client*: ITTUP could not add it (the lines of its output say so). Download the
  .torrent from the card and add it to qBittorrent, with `/data/seeding/<name>` as save path, and
  let it check the file;
- *does not find the file*: qBittorrent does not see `/data` at the same path;
- *stopped*: start it in qBittorrent.

Then press **Check again**. Nothing has to be uploaded again.

## Merge

### Refused with `CHECKPOINT_CONTRADICTION`, but it is the same film

The two files are lined up on an audio track both have (usually English), and those two tracks
can disagree with each other by a few frames in some stretches while the picture is the same.
**Analyze again** gives the same result. Set **Video check** in **Settings** → *Merge*
(or `MERGE_VIDEO_CHECK` in `.env`) to *Explain refusals* and analyze the pair again: the refusal
then says whether the video is at a constant offset. With *Merge at the video offset* such a pair
can be merged at the video's offset, after you choose it in **Merge…** (see
[Video check](usage.md#merge-with-dyadrr)). It decodes the video: on a machine with few CPUs the
analysis of that pair takes minutes more.

### Eligible at the video's offset, refused at the merge with `CHECKPOINT_CONTRADICTION`

Before 0.58.1 the merge did not pass the video check to Dyadrr, which measures again before merging:
without the video, a pair that was eligible only at the video's offset was refused (#167). Update
Wayfinderr, then on the pair (now *Refused*) use **Analyze again**, with **Video check** still on
*Merge at the video offset*, and **Merge…** once it is eligible.

### `BAD_ARGUMENTS` after turning on the video check

The Dyadrr image is older than 0.28.0 and does not know `--video-check`: update it (`DYADRR_TAG`,
`docker compose --profile merge pull`), or set **Video check** back to *Off*.

### The Italian ends a little before the end credits

Where the two discs differ just before the credits (another mix of the dialogue, credits on black
with no scene cut), Dyadrr could not check that stretch and cut the Italian before it. From Dyadrr
0.37.0 the stretch up to the end is checked with the music of the credits, and with the pictures
when the music is not enough. When it still stops early, mark on the timeline of the report where
the film in common ends (where the credits start): a mark beyond the end Dyadrr measured widens it
there (`COMMON_BOUNDARY_EXTENDED`), unless Dyadrr finds the film going on at another offset in
between. The mark is saved on the pair, without an analysis: **Merge…** uses it and checks it
(see *Points marked by hand* in the [User guide](usage.md#points-marked-by-hand-saved-then-merged));
on a pair already merged it opens it again. The merged file is held until you upload it, unless
the merge settings say *Upload it at once*.

### A twin on another machine "cannot be fetched"

The held file says why, after *it cannot be fetched:*; **Fetch twin…** looks at it again.

- *the client has no SSH login*: set **SSH host** and **SSH username** on the search-only client
  (**Clients** page), then **Test**.
- *not found over SSH at …*: qBittorrent runs in a container and sees its downloads under another
  path. Set **Downloads folder in qBittorrent** (`/downloads`) and **The same folder over SSH**
  (`/srv/torrents`) on the client.
- *still downloading*: wait for the torrent to complete, then **Fetch twin…** again.
- *no MKV in the torrent*: a disc image (ISO, BDMV) has to be ripped on that machine first.
- *it has no Italian audio either* / *it has Italian audio too*: the two files would not make a
  pair (one needs the Italian audio, the other not).
- A copy that stopped (network, restart) resumes from where it was: **Fetch twin…** → **Resume the
  copy**.

## Missing

### The page says what the check needs, and **Check now** is greyed out

The check runs only once the tracker (`UNIT3D_URL`, `UNIT3D_API_KEY`) and `TMDB_API_KEY` are set: in `.env` or in **Settings** → *Publishing* ([Configuration](configuration.md#publishing)). A variable set in the environment wins over the GUI, where its field is locked: change it in `.env` and recreate the backend.

### "access denied by the tracker" or "the tracker did not give the username"

Your uploads and the torrents of each film are read from the tracker with `UNIT3D_API_KEY`: check the key in your settings on the tracker, and that `UNIT3D_URL` is its address. `BOOKRR_URL`, `BOOKRR_USER` and `BOOKRR_PASSWORD` are no longer used since 0.71.0: remove them from `.env`. The *The last check failed* chip at the top of the page shows the message; the **Logs** page has every step (`module: publish`).

### A series or a film is under *Not checkable*

Its torrent on the tracker has no TMDB id (and no TVDB or IMDb id that leads to one), or TMDB does not know it: the reason is next to it. Fix the ids on the tracker and wait for the next check.

### A release does not count, or is *below the minimum*

It is on no step of the [ladder of the qualities](usage.md#ladder-of-the-qualities): by default the films count only 2160p and 1080p Remux and WEB-DL, the series only 2160p and 1080p WEB-DL, so a 720p does not count: add its step (for example `720p WEB-DL`) in **Settings** → **Publishing** or to `QUALITY_LADDER_MOVIES` or `QUALITY_LADDER_SERIES`. An Encode, a WEBRip or an HDTV never counts: only Remux and WEB-DL are acceptable. A ladder that cannot be read is said in the log at the start ("is not a ladder of qualities"), and the default one is used.

### A series is *Some seasons only*, or a season *Some episodes only*, but it is all on the tracker

A series of a collection of series counts as there when its season packs and episodes, together, hold every season out on TMDB; a season without a pack, when its episodes hold every one out on TMDB. A pack is read by its name: `S01`, `S01-S03`, `Season 2`; a `Complete` pack holds the seasons out when it was uploaded, not those that came after. Episodes are read as `S01E02`, `S01E01E02` or `S01E01-E03`, with the numbers of TMDB: a season numbered another way on the tracker stays in part. A name without the season (only the date, or `E12`) does not count, nor do the specials (`S00`). Open the part to see its torrents.

### A list I follow has no series, or no films

A list is followed as a list of films or as a list of series, and the other kind in it is left out. Open **Lists**, paste the link again and **Read** it: it says how many films and series the list holds; follow it as the other kind as well.

### The nightly check runs at the wrong hour

`PUBLISH_CHECK_AT` is in the backend's time zone, UTC in Docker: add `TZ` (e.g. `TZ=Europe/Rome`) to the backend's `environment`.

### "The worker thread stopped, starting it again" in the log

The thread of the checks stopped (an error at start, the database not reachable): it is started again after 5 s, then 10 s, 20 s…, at most every 30 minutes. The line before it says why.

## Plan

### "A TMDB key is needed (TMDB_API_KEY) to add films"

The films are added by their TMDB id: set `TMDB_API_KEY`, the same of the rips and of the check.

### No best version, and the Prowlarr chip is grey

Set `PROWLARR_URL` and `PROWLARR_API_KEY` (in `.env` or in **Settings** → *Publishing*). The first round runs 15 minutes after the start, then once a day; **Search on Prowlarr now** in the … of a film searches it at once. "Prowlarr rejected the key" is a wrong `PROWLARR_API_KEY`; the Logs page has every search (`module: publish`).

### The chip says "The tracker does not answer"

Your uploads are read from the tracker every hour, and with the refresh button of the page: until it answers again the plan keeps the last ones read, and a film you uploaded in the meantime becomes *Finished* at the next reading. Check the tracker and its key, as for the [missing films](#access-denied-by-the-tracker-or-the-tracker-did-not-give-the-username).

### An episode does not show in the plan

Under **Plan** → *Series*:

- "No episode arrives": the folder is not there, is not set or is inside the watch folder (or the other way round). Choose a folder of its own in **Settings** → *Folders* (without `DATA_DIR`: `SERIES_DIR` in `.env`, then `docker compose up -d`).
- Under **Names not understood**: the name does not follow the template. Try it in **Settings** → *Series*; the files are read again on **Save**.
- Not even there: on Windows, macOS or a network share set `WATCH_USE_POLLING=true`. An ignored series is named at the bottom of the page.

### A season pack does not start

The card of the season says what it waits for: every episode TMDB gives the season must be in the folder, also those not out yet. **Go on with single episodes** sends the ones already there. If TMDB lists episodes that will never come (a special counted in the season), single episodes are the way out. "for TMDB to say which episodes the season has": check `TMDB_API_KEY` and that the season is on TMDB.

"It goes on one by one": some of its episodes already went on their own, and a pack without them would not be the season.

### "… has no tracker command for the packs"

The pack is on the server with its name, but nothing uploaded it to the tracker: a pack is a folder and has its own command. Fill in **Tracker command for the season packs** in the server (or in the client, for a local release), with Unit3Dup `-f {path}` in place of `-u {path}`, then **Upload to the tracker again** in the **Tracker** card of the upload.

### A WEB-DL film is treated as a rip, or waits for you

- It goes on as a rip: its name does not follow the template of **Settings** → *WEB-DL films*, or its service is not in the table and the file has the signs of a disc. Try the name there; the log says when a file ends with a known service but is written otherwise.
- "The name says WEB-DL, but the file has the signs of a disc": see [Films from a WEB-DL](usage.md#films-from-a-web-dl). **Upload it** or **It is a rip**.
- "Another WEB-DL of this film is already here": delete one of the two, or **Upload it** all the same.

### A film or an episode is stopped because it is in Dolby Vision profile 5

It waits for your answer, in its upload or in the plan: **Wait for the HDR10 version** or **Publish it as it is** ([Two versions joined for Dolby Vision 8.1](usage.md#two-versions-joined-for-dolby-vision-81)). When the first one is off, the reason is written under the question: usually Dyadrr is off (`MERGE_ENABLED`).

### Two versions are not joined for Dolby Vision 8.1

- "Waits for its other version": only one of the two is in the folder, or both are the same kind (two HDR10, for example). The square of the episode says which one is missing. **Go on without DV 8.1** sends it as it is.
- "Dyadrr 0.42.0 or later is needed": `docker compose pull dyadrr && docker compose --profile merge up -d`, then **Try joining again**.
- It stays at "waits for Dyadrr": the `dyadrr` container is not running, or it is at work on something else (one job at a time).
- Dyadrr does not find an episode: its container needs the same `DATA_DIR` as the backend (with a compose from before 0.93.0: the folder of the series, `SERIES_DIR`, on `/data/series`). Update your `docker-compose.yml` and start the containers again.
- "The dyadrr container is not running, or is older than 0.44.0": with `DATA_DIR` an older Dyadrr stops at start (`/data/watch is missing`). Update its image.
- "The scene changes of the two videos do not match", "The two videos do not have the same frames all along": the services gave two different edits. It cannot be joined without risking a Dolby Vision on the wrong scenes.
- A [disc and a WEB-DL](usage.md#the-dolby-vision-of-a-web-dl-into-a-disc) refused is a common case: "another resolution or other black bars" means the WEB-DL has another crop of the picture. Try the WEB-DL of another service, or upload the disc's file as it is.
- The file of a disc stays held "For Dolby Vision 8.1": in the plan its film takes the Dolby Vision from a WEB-DL, which has not arrived yet or is not in profile 5 or 8. … → **Do not take the Dolby Vision from a WEB-DL** lets it go on.

### An episode asks for its name

"The release name lacks {servizio}": the service in the file name is not in the table of **Settings** → *Series*. Add it there and complete this name by hand: the next episodes no longer ask. The same for a track that the file does not name.

### "… has no series folder: set it in its local release (Clients page)"

A local release over SSH moves the file on the client's machine: it must know where that machine sees the folder of the WEB-DL. Set **WEB-DL folder on that machine** in the client, on the same disk as the release folder.

### "…: where its machine sees the merged films is not known"

The merged films are looked for next to the watch folder, as on this machine: with `rip` and `merge` in **Settings** → *Folders* and `/mnt/data/rip` as **Watch folder on that machine**, in `/mnt/data/merge`. The one in the client must end with the name of the **Rips** folder.

### A film stays in progress though its download is complete

The downloads are read every minute from the enabled clients, by the info hash of the .torrent: a client that does not answer is named on the chip at the top. A film put back by hand is not made *Downloaded* again by itself until its .torrent files are sent again; **Mark downloaded** in its … does it.

### "The .torrent file is no longer here: load it again"

The source .torrent was deleted (on the source .torrent list), or the import from bookrr found a file bookrr had already dropped and Wayfinderr never received: load it again on the film.

### "Prowlarr has only a magnet link of this release"

Some indexers give no .torrent file: Wayfinderr does not take magnet links. Load the .torrent by hand if you have it, or choose another disc.

### **Try it** of the webhook fails with a 4xx

The message, and the line `Plan webhook failed` in the Logs page (`event: test`), show the start of the service's answer: it usually names what it did not like. **Try it** sends a made-up film (TMDB `123456`): a service that looks the film up may refuse it though a real film would go through. Add a film to the plan to try with a real one.

### My list on ListO does not follow the plan

Open the account menu → **ListO**: it says why the last sending stopped. *ListO refused the token*: it was revoked there, make a new one and connect again. *The address of ListO changed*: connect again. With no error, look at who added the film: it goes to that user's list, and one in the plan from before ListO was there goes to nobody until someone presses **Send the whole plan**. A single entry ListO does not take is in the Logs page as `ListO refused an entry`, with the reason.

## Database

### Database errors, or a corrupted file

Stop the backend, keep a copy of `wayfinderr.db`, then start again: migrations run at every start.
To start from scratch (servers, history and account lost), remove the volume:

```bash
docker compose down
docker volume rm wayfinderr_wayfinderr-data
docker compose up -d
```

(the volume name is `<folder>_wayfinderr-data`; `docker volume ls` shows it). Backups and restore:
[Deployment](deployment.md#backups).

## Asking for help

1. Look at the **Logs** page (level *debug* with `LOG_LEVEL=debug`) or
   `docker compose logs --tail 200 wayfinderr-backend`.
2. Search the [issues](https://github.com/TehMaat/wayfinderr/issues), closed ones too.
3. Open a new issue with the log lines, the steps to reproduce, your install method, OS and Docker
   version. Remove passwords, hosts and file names you do not want to share.
