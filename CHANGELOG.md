# Changelog

Every version of Wayfinderr, newest first. Versions follow [semver](https://semver.org).

## [Unreleased]

## [0.99.0] - 2027-01-02

### New

- **Automatic ripping on Windows, without Docker**: with the installer, Wayfinderr rips the downloaded discs with the MakeMKV installed on the PC. Install MakeMKV whenever you like: the waiting rips start by themselves. `unrar` is now in the installer, for the discs in RAR archives (#198).
- **Settings** → *Rips*: the TMDB key, for who does not set `TMDB_API_KEY`, and on Windows the MakeMKV key (#198).

## [0.98.0] - 2027-01-02

### New

- **An installer for Windows, without Docker**: `Wayfinderr-Setup.exe`, attached to every release, installs Wayfinderr, Dyadrr and the programs they need. You choose one folder for the films; it starts with Windows and opens from that PC only. Updating is opening the new installer: the settings stay and the database is copied first. Automatic ripping with MakeMKV is not there yet on Windows (#199).
- `LISTEN_HOST`: the address the backend and the web interface answer on; empty, every one, as before (#199).

## [0.97.0] - 2027-01-02

### New

- **The Dolby Vision of a WEB-DL into the UHD of a disc**: a disc in HDR10 keeps its video and its tracks and takes the Dolby Vision of a WEB-DL of the same film, without re-encoding. Choose the two files with **Dolby Vision from a WEB-DL…** on the Merge page, or turn on **Take the Dolby Vision from a WEB-DL** on a film of the plan: its disc waits for the WEB-DL and the two are joined by themselves. The release name says `HYBRID`. When Dyadrr refuses the two it says why, and both files stay as they were (#272).

## [0.96.0] - 2027-01-01

### New

- **A WEB-DL in Dolby Vision profile 5 asks before it goes**: where there is no Dolby Vision its colours are wrong. Choose **Wait for the HDR10 version**, which joins the two for Dolby Vision 8.1, or **Publish it as it is**. For a film it is asked in its upload and in the plan, for a series once a season (#286).

### Upgrade notes

- The films and the seasons whose join for Dolby Vision 8.1 is off now stop at a file in profile 5. For a season the answer, **Do not join** included, is kept for its next episodes (#286).

## [0.95.0] - 2027-01-01

### New

- **Release on this machine with ITTUP, without SSH**: ITTUP runs in a container of its own (profile `ittup`), uploads the film or the season pack to the tracker and adds the torrent to your qBittorrent. Its output, its questions and its stop are in the **Tracker** card, as on a server (#285).
- **Settings** → *Local release*: the keys of ITTUP, or the import of an `ittup.json`, and where a ripped or merged film goes once ready, to a server or released here once you confirm its name (#285).
- After a local release Wayfinderr checks that the torrent is seeding, and says so when it is not (#285).

### Upgrade notes

- Nothing changes by itself: the films still go to the servers, and a local release over SSH keeps working as it is set (#285).
- To use ITTUP take the new `docker-compose.yml`, with the `ittup` service and the `ittup-config` volume, mount `DATA_DIR` at `/data` in qBittorrent too, and choose *ITTUP in its container* in the client. It needs `DATA_DIR`, the keys of the tracker, TMDB, TheTVDB and an image host, and the username and password of qBittorrent (#285).
- The keys of ITTUP are in the `ittup-config` volume, not in the database: add it to your backups (#285).

## [0.94.0] - 2027-01-01

### New

- **Merged films in their own folder**: Dyadrr writes the film it merges, and its temporary files, in `merge`, a new folder of **Settings** → *Folders*. The two files of a pair stay where they are (#284).
- **WEB-DL films in the folder of the WEB-DL**, with the episodes: Wayfinderr tells them apart by their name. Those put in the folder of the rips are still taken (#284).
- **Local release** of a film in one of these two folders: with `DATA_DIR`, its folder is looked for next to the watch folder of the client, so nothing more has to be set (#284).

### Upgrade notes

- With `DATA_DIR` the `merge` folder is made at the first start, with nothing to confirm (`merge-2` if the name is taken). The films already merged stay where they are (#284).
- With a compose from before 0.93.0, which mounts each folder on its own, the merged films are still written with the rips (#284).
- For a local release, the watch folder of the client must end with the name of the **Rips** folder (`/mnt/data/rip` for `rip`), or the merged films are not found on its machine (#284).

## [0.93.0] - 2027-01-01

### New

- **One folder for everything**: the compose mounts a single folder, `DATA_DIR`, and the new **Settings** → *Folders* says where the downloads, the rips, the WEB-DL episodes and the films being seeded are in it. They can be changed there without recreating the containers; the uploads, the rips and the pairs follow (#284).
- Nothing in the downloads and where the films seed is ever written, moved or deleted: one place in Wayfinderr now checks every change to a file (#284).

### Upgrade notes

- Your `docker-compose.yml` of before keeps working, with its variables: to change nothing, keep it. The new one needs `DATA_DIR` in `.env`, and does not start without it. All your folders must be on the same disk, under it (#284).
- After going over to it, open **Settings** → *Folders* and confirm where each folder is: until then no rip, merge or upload runs. Let the work in progress end first. Steps in [Installation](docs/en/installation.md#one-folder-for-everything) (#284).
- With `DATA_DIR`, Dyadrr 0.44.0 or later is needed, and a rip started by hand in MakeMKV's own GUI must be saved in `/data/rip`: `/output` is no longer a folder of the host (#284).

## [0.92.0] - 2026-12-24

### New

- **Joins for Dolby Vision 8.1**: while Dyadrr works, the plan and the page of the upload say which step it is at, for how long it has been at work, and link to its log (#271).
- **Logs**: the phases of an analysis, a merge or a join show up as they start, not only at the end, each with how long the one before took (#271).
- **Merge** → **Reports**: the history of every report of Dyadrr, analyses, merges and joins for Dolby Vision 8.1 of films and episodes, to filter, read in full and download. The report of a join is no longer deleted. The reports the pairs have now are already there; those of the joins made before were not kept (#271).

### Upgrade notes

- With Dyadrr 0.43.0 or later, the reading of the Dolby Vision has a percentage too. Older versions work as before, without it.

## [0.91.0] - 2026-12-23

### New

- **Plan**: two WEB-DL versions of an episode or of a film, one with Dolby Vision (profile 5 or 8) and one in HDR10 or HDR10+, joined into one file with Dolby Vision 8.1, without re-encoding: it plays in Dolby Vision where there is, in HDR10 elsewhere. Off until you choose it, for a series, a season or a film of the plan. Until the two are joined nothing is sent; when they cannot be, the page says why and you can go on without (#238).
- HDR10+ is told apart from HDR10 in the media information and in the names of the WEB-DL releases (#238).

### Upgrade notes

- To join the versions of the series, Dyadrr must see their folder: update `docker-compose.yml` (the `dyadrr` service now mounts `SERIES_DIR` on `/data/series`) and update Dyadrr to 0.42.0 or later (0.42.2 recommended): `docker compose --profile merge pull`, then `docker compose --profile merge up -d` (#238).

## [0.90.0] - 2026-12-23

### New

- **Settings**: a *Compose* tab, for administrators, with the variables set only in `.env` or in the compose (folders, modules, uploads, rips, TMDB, logs): the value in use, and whether it comes from the compose or is the default. A value that is not understood (`RIP_ENABLED=True`) is pointed out. Read only; keys only say whether they are set (#224).

## [0.89.0] - 2026-12-23

### New

- **Missing**, collections of series: a torrent is accepted for the seasons it holds, one for each season or a pack for several, instead of a single one for the whole series. The series stays missing until every season is yours or accepted, and its line says which ones are left; *Undo* takes away one torrent and leaves the others (#266).

### Upgrade notes

- A torrent accepted before still counts for the whole series, until you undo it or accept another one in that series: from then on it counts only for the seasons it holds (#266).

## [0.88.2] - 2026-12-23

### Fixed

- **Missing**: *Undo* on a torrent accepted as is works again; it always failed with "give the part and the torrent to accept" (#265).

## [0.88.1] - 2026-12-23

### Fixed

- The sidebar scrolls as a whole when the window is not tall enough: on a laptop the list of the servers was cut off and could not be reached (#263).

## [0.88.0] - 2026-12-22

### New

- **Merge**: in *Merge…*, **Tracks** shows the two files side by side on a wide screen, the better video on the left and the Italian file on the right; one above the other on a narrow one, as before (#261).

## [0.87.0] - 2026-12-22

### New

- The web interface is built with Tailwind CSS 4, in place of 3: nothing changes in how it looks or works (#136).

### Upgrade notes

- On Firefox the interface now needs version 128 (July 2024) or later; Chrome, Edge and Safari as in 0.86.0 (#136).

## [0.86.1] - 2026-12-22

### Fixed

- The frontend container stops within about 3 seconds with a Wayfinderr page open too: it used to wait for the page, until Docker killed it after 10 seconds (#257).

## [0.86.0] - 2026-12-22

### New

- **The web interface runs on React 19 and Next.js 16**, in place of React 18 and Next.js 14: nothing changes in how it looks or works (#136).

### Upgrade notes

- The interface now needs Chrome or Edge 111, Firefox 111 or Safari 16.4, or later (all from March 2023) (#136).

## [0.85.0] - 2026-12-22

### New

- **Merge**: *Merge…* has **Tracks**, where you can choose the audio and subtitle tracks of the merged file after the analysis: add others from the Italian file (a commentary, English subtitles…) or leave some of the better video out. Left closed, the choice is the automatic one as before (#253).

### Upgrade notes

- Choosing the tracks needs Dyadrr 0.41.0 or later: update its image too (`docker compose pull dyadrr`), then analyze again the pairs already analyzed (#253).

## [0.84.0] - 2026-12-22

### New

- **Missing**: single episodes count too, not only season packs. A season is complete with a pack or with every episode out one by one, also in the collections of series; one of which the tracker has only some is *Some episodes only*, and says which are yours, which others uploaded and which are missing. A series you uploaded only episodes of now shows up (#252).

### Fixed

- **Missing**, by quality: a series of a collection that is whole only with the seasons of a banned group is *Banned groups only*, no longer *By others* (#252).

### Upgrade notes

- The missing films and series are checked again about ten minutes after the start, and the episodes show from then. The first check asks TMDB for the seasons with single episodes, so it may take a little longer. Series you uploaded only an episode or two of now show up among the missing: hide those you do not follow (#252).

## [0.83.0] - 2026-12-22

### New

- **ListO**: each user can connect their own list on ListO, with a token, from the account menu. What they add to the plan, films and series, gets its entry there and the entry follows it: to do, in progress, ready once uploaded to a server, done once on the tracker, with the resolution, dynamic range, source and codec as they are known. *Send the whole plan* brings over what is already in the plan. Nothing is ever deleted on ListO, and a ListO that is slow or down never holds up the plan (#234).
- **Settings**: a *ListO* tab with its address, also `LISTO_URL` (#234).

### Upgrade notes

- A migration adds two tables, and to the films and series of the plan who added them: for those already there it is not known, and they go to whoever presses *Send the whole plan*. To set `LISTO_URL` in `.env` take the new `docker-compose.yml`. If the plan's webhook called ListO, empty its address (#234).

## [0.82.0] - 2026-12-22

### Fixed

- **Missing** and **Plan** open in about half the time, much less over a slow connection: the torrents of a part are read when you open it, the answers go compressed, and the plan reads its films together. With 255 collections and 400 films in the plan the data of Missing goes from 36 MB to 65 KB, that of the Plan from 4.5 MB to 44 KB (#213).
- **Missing**: accepting, ignoring, hiding or a minimum quality of its own changes only the group it is about, at once, instead of reading the whole tab again; the group shown stays the one chosen even where the list puts it elsewhere (#213).
- **Plan**: *Already on the tracker in…, uploaded by others* names each quality once (#213).
- **Logs**: at `debug`, *Slow request* with the time of each request over half a second (#213).

### Upgrade notes

- API: `GET /api/publish/missing/:kind` no longer has the torrents of each part (`GET /api/publish/missing/:kind/torrents` does), its choices answer with the group changed, and `others` in `GET /api/publish/plan` is the list of the qualities (#213).

## [0.81.1] - 2026-12-22

### Fixed

- **Uploads**: the page of an old upload, opened from its address or reloaded, could say *Upload not found* although it was there: it no longer disappears when the list of the newest uploads arrives after it (#247).

## [0.81.0] - 2026-12-22

### New

- **Films from a WEB-DL**: a film that arrives ready in the watch folder, named `Title_year.Service.mkv` (a template you can change), is told from the ripped ones, renamed with a WEB-DL release name (`Title.2021.1080p.NF.WEB-DL…-TAG`, a template too) and then uploaded, released locally or kept for you. If the file has the signs of a disc (MakeMKV, TrueHD, DTS, PGS, a very high bitrate) it waits and says which; a service that is not in the table is asked with the release name. The ripped films do not change (#237).
- **Plan**: a film can be marked *Make it from a WEB-DL*: no .torrent, rip or merge, only its arrival, its upload and the tracker. A film of the plan is marked by itself when its WEB-DL arrives (#237).
- **Settings**: a *WEB-DL films* tab with the names, the services (the same table as the series) and what a film does once ready; a file name can be tried before saving. Also `FILM_WEB_FILE_NAME`, `FILM_WEB_RELEASE_NAME` and `FILM_WEB_AFTER` (#237).

### Upgrade notes

- With the publishing module on, a file of the watch folder that ends with a streaming service (`….Amazon.mkv`) is now taken for a WEB-DL. To set the new options in `.env` take the new `docker-compose.yml`. A migration adds a table and a column (#237).

## [0.80.0] - 2026-12-22

### New

- **Plan**: season packs of the series. A series, or one season of it, can go as a *Season pack*: it waits for every episode of the season on TMDB, then goes as one release, a folder with its files (`Series.S01.1080p.NF.WEB-DL…-TAG`), uploaded, released locally or kept for you. The card says which episodes it waits for, with a button to go on with single episodes; no file is deleted before the whole pack is on the server. *Single episodes* stays the default, in **Settings** → *Series* or with `SERIES_METHOD` (#244).
- **Servers** and **Clients**: a tracker command of its own for the season packs (#244).

### Upgrade notes

- To upload the season packs to the tracker fill in **Tracker command for the season packs** in the servers, and in the client of the local release: `{path}` is the folder, with Unit3Dup `-f {path}` (`-u` uploads the files of a folder one by one). Without it a pack is only renamed. A migration adds the fields (#244).

## [0.79.0] - 2026-12-22

### New

- **Plan**: series released episode by episode from WEB-DL. The Plan has two halves, *Films* and *Series*; the episodes arrive in a folder of their own (`SERIES_DIR`), are recognised by name (`{serie}_{SxxExx}_{episodio}.{servizio}`, a template you can change, with a table of the services and their tags), renamed with a release template (`Series.S01E01.1080p.NF.WEB-DL…-TAG`) and then uploaded, released locally or kept for you, by default or for each series. A series not in the plan is only listed, to add or to ignore; each season shows its episodes, coloured by how they stand, and why one was skipped (#243).
- **Settings**: a *Series* tab with the folder, the names, the services, what an episode does once ready and the ignored series; a file name can be tried before saving (#243).

### Upgrade notes

- Compose mounts a new folder, `SERIES_DIR` (`./series` by default), as `/series`: take the new `docker-compose.yml`. It must not be inside the watch folder, nor the other way round. To release episodes locally set also the *Series folder* of the client. A migration adds the tables of the series (#243).
## [0.78.0] - 2026-12-22

### New

- **Menu**: the sidebar is in three groups after the Dashboard: *Planning* (Missing and Plan, with the publishing module on), *Production* (Rips, Merge and Uploads, in the order the files go through) and *System* (Servers, Clients, Logs, Settings, and Users and Access for administrators) (#239).

### Upgrade notes

- **Menu**: Uploads moved below Rips and Merge, in *Production*; Missing and Plan are under *Planning*, no longer *Publishing* (#239).
## [0.77.0] - 2026-12-22

### New

- **Logs**: every change to the settings leaves a line with the user and what changed: clients and servers added, changed or removed, and the *Publishing*, *Webhook*, *Merge* and *Rips* settings. Only the fields that changed; passwords, keys, tokens, the tracker command and the webhook's headers and body show only that they changed, the webhook's address only its host (#235).

## [0.76.1] - 2026-12-22

### Fixed

- **Logs**: more of what happens reaches the Logs page. **Try it** of the plan webhook goes to the log like the other calls, and a refused call shows the start of the service's answer, in the log and in the message, with a hint that the test film is made up. The **Test** of a client or a server goes to the log, passed or failed. So do the errors the interface shows for an MDBList list, a full disc from Prowlarr, a release and matching an upload to its torrent again; a client the plan cannot read (once, and when it answers again); a refused API key, too many sign-in attempts, a cross-site request and an OIDC sign-in not completed (#233).

## [0.76.0] - 2026-12-21

### New

- **Missing**: the *Missing films* page is now *Missing*, in two halves, *Films* (sagas, collections, to improve) and *Series* (series, collections), each with how many have something missing. A list on MDBList is read before following it (how many films and series it holds) and followed as a list of films or as a list of series; a list with both can be followed twice. A collection of series checks each series: there when its season packs hold every season out, *Some seasons only* when the tracker has only some (#229).

### Fixed

- **Missing**: the bar of a saga or collection with more than 40 parts (a filmography of hundreds of films) was a row of thin lines; it is now a grid of squares, one per part, that wraps, with the count of each state in the legend, and a square opens its part (#230).

### Upgrade notes

- The lists already followed on MDBList become lists of films, as before. A migration adds the kind of each list to the database (#229).

## [0.75.1] - 2026-12-21

### Fixed

- **Missing films and Settings**: only Remux and WEB-DL are acceptable types. The *Minimum quality* no longer lists the old order with Encode above WEB-DL and offers only Remux and WEB-DL as the type; the ladders of the qualities accept only Remux and WEB-DL steps (#228).

### Upgrade notes

- A minimum quality saved with an Encode, WEBRip or HDTV type keeps its resolution and language but no longer has a type (the ladders leave those releases out anyway); one saved as Full Disc becomes Remux. A ladder in `.env` with another type is not read: the log says so and the default ladder is used (#228).

## [0.75.0] - 2026-12-20

### New

- **Missing films and To improve**: two ladders of the qualities, one for the films and one for the series (`QUALITY_LADDER_MOVIES`, `QUALITY_LADDER_SERIES`): steps such as `2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL`, best first. Only what is on a step counts: in *To improve* it decides the best version (a 1080p Remux beats every WEB-DL, an Encode is never the best), in the missing films the order of the versions, and what is off the ladder is *below the minimum*. *To improve* shows the ladder in use. They are edited in *Settings* → *Publishing* (*Ladders of the qualities*: steps to move, remove and add), or set in `.env` (#219).

### Upgrade notes

- With the default ladders, Encodes (even 2160p), WEBRips, HDTVs and Remuxes below 1080p no longer count, and the series count only 2160p and 1080p WEB-DL: some parts of the missing films become *below the minimum*. Add their steps to `QUALITY_LADDER_MOVIES` or `QUALITY_LADDER_SERIES` to keep them. Every film is searched again on Prowlarr with the ladder, the ones searched longest ago first (#219).

## [0.74.1] - 2026-12-20

### Fixed

- **Missing films**: in *To improve*, the films not in the plan show their title on TMDB (in `TMDB_LANGUAGE`) instead of the title of the release all in lower case. The title is asked to TMDB when the film is searched on Prowlarr; until then, the title of your upload, with its capitals (#221).

## [0.74.0] - 2026-12-20

### New

- **Settings**: a new *Settings* page in the sidebar holds the settings that were in dialogs on several pages, a tab each: *Publishing* (tracker, MDBList, Prowlarr, nightly check, import from bookrr) and *Webhook* for administrators, *Merge* (the merge choices) and *Rips* (the rip exclusions). A red dot on the tab and on *Settings* in the sidebar says when something must be set; a tab opens from a link (`/settings?tab=webhook`). *Access* stays a page of its own (#223).

### Upgrade notes

- The settings buttons are gone from *Missing films*, *Plan*, *Merge* (*Choices*) and *Rips* (*Exclusions*): the same settings are in *Settings* (#223).

## [0.73.0] - 2026-12-20

### New

- **Plan**: a webhook called for each film added to the plan, by hand or in bulk (not by the import from bookrr), to keep another list in step or to get a notification. Address, method, headers and body are set in the publishing settings or with `PLAN_WEBHOOK_URL`, `PLAN_WEBHOOK_METHOD`, `PLAN_WEBHOOK_HEADERS` and `PLAN_WEBHOOK_BODY`, with placeholders such as `{{tmdb_id}}` and `{{title}}`; *Try it* calls it with a made-up film. New endpoint `POST /api/publish/settings/webhook/test` (#218).

## [0.72.1] - 2026-12-20

### Fixed

- **Rips**: in *Choose…* and *Rip again…*, the tracks kept above the disc's titles name the film's original language (for example *Italian and English tracks are kept*) instead of `original-language`, or say *original language* when the film is not recognized yet (#191).

## [0.72.0] - 2026-12-20

### New

- **Missing films**: each missing film of a saga or a collection has its own *To the plan* (the list icon on its row), to add that one only, with the saga or the collection it comes from. A film already in the plan shows a grey tick, and *To the plan (N)* counts only the films not there yet. New endpoint `GET /api/publish/plan/films` (#215).

## [0.71.0] - 2026-12-20

### New

- **Missing films** and **Plan**: your uploads are read straight from the tracker (UNIT3D API, every hour and with *Read again*), so bookrr is no longer needed. When the tracker does not answer, the last uploads read stay (#211).
- **Plan**: the phases of a film link to where it is in Wayfinderr: *Rip* opens the Rips page on its rip, *Upload* its upload, *Merge* the pair in Merge, and the finished films keep these links. The merge banner opens the merged upload (#212).
- **Source .torrent files**, **Merge** and **Release**: what the plan sends shows as *Plan* (*from the Plan*) instead of bookrr (#207).

### Upgrade notes

- `BOOKRR_URL`, `BOOKRR_USER` and `BOOKRR_PASSWORD` are no longer used: remove them from `.env` and the compose file (the backend warns at start while one is set). The ones saved in the publishing settings are deleted at start. The import of bookrr's export file stays (#211).
- Source .torrent files, planned pairs and versions sent with origin `bookrr` become `plan`; the API takes `origin=plan` (#207).

## [0.70.0] - 2026-12-19

### New

- **Plan**: a new page, under *Publishing* in the sidebar, moved from bookrr: the films you want to release, from the source to your release on the tracker. Add a film by its TMDB id, a themoviedb.org link or an IMDb id (or the missing films of a saga or a collection with *To the plan*), load the .torrent files of its source (a second one makes it a merge, the Italian one), choose its version and send them to a client with its free space in view. Each film then follows its phases by itself: downloaded (read from the clients every minute), rip, merge (the pair is planned in Merge as soon as the film has two .torrent files), upload, and on the tracker (your uploads read from bookrr every 15 minutes) (#206).
- **Plan**: the best version of each film is searched on Prowlarr, in the worker thread, one request every 30 seconds; *Full Disc* lists the Blu-ray and UHD Blu-ray discs of a film and loads one as its source, downloaded by the server. The Italian flag and the video icon mark the role of each .torrent, as in Merge (#206).
- **Missing films**: a fourth tab, *To improve*, lists the films you uploaded that exist in a better version on your indexers (type first, then resolution), with *To the plan* (#206).
- **Missing films**: the import from bookrr now brings the plan too: its films, their .torrent files (kept as source .torrent files), the best versions found and the client the plan sends to. The pairs bookrr already planned in Merge are linked again by the hashes of their files, so the import can be repeated until the move (#206).

### Upgrade notes

- The plan needs the same settings as *Missing films*; the best versions and the full discs need `PROWLARR_URL` and `PROWLARR_API_KEY`. `PROWLARR_RECHECK` (default `7d`) says how often each film is searched again. All three can be set in `.env` or in the publishing settings (#206).
- Import bookrr's export file again to bring its plan over, then switch on *Plan moved* in bookrr (#206).

## [0.69.0] - 2026-12-19

### New

- **Missing films**: a new page, under *Publishing* in the sidebar, moved from bookrr. For every series, saga and collection you uploaded to a UNIT3D tracker it shows the parts still missing there, whether others uploaded them, and their torrents: on the left the list with a bar of how each part stands, on the right the one chosen part by part, or by quality. Minimum quality (of a tab, of a saga, of one film), banned release groups, *Accept as is*, *Ignore*, *Mark complete*, *Hide*, and collections from the lists you follow on MDBList. The check runs every night (`PUBLISH_CHECK_AT`) and with *Check now*, in a worker thread of the backend, so uploads and the API never wait for it. The results, choices and lists of bookrr are imported from its export file (#205).

### Upgrade notes

- **Missing films** is off until `PUBLISH_ENABLED=true`. It needs `UNIT3D_URL`, `UNIT3D_API_KEY`, `BOOKRR_URL` (with `BOOKRR_USER` and `BOOKRR_PASSWORD` when bookrr asks for them) and `TMDB_API_KEY`; `MDBLIST_API_KEY` only for the collections. They can be set in `.env` (they then win and are locked in the GUI) or in the page's settings. See *Publishing* in the configuration docs (#205).
- With the module on, the database switches to WAL mode at start (`wayfinderr.db-wal` and `-shm` appear next to it): back up the three files together, or with the backend stopped (#205).

## [0.68.0] - 2026-12-19

### New

- **Merge**: the two files of a pair are marked at a glance, on the card, the pair's page and the report: **Video** with a screen icon on blue, **Italian** with the Italian flag on grey instead of green, so it no longer looks like a finished state (#204).

## [0.67.3] - 2026-12-16

### Fixed

- **Merge**: a point marked by hand is always on the timeline. One the last analysis was given but did not use, because it stopped before the end credits (a refused pair) or left the point out, used to show nowhere: it is now marked *(marked by hand, not used by the last analysis)* (#201).
- **Merge**: saving a point marked by hand no longer shows *Pair refused by Dyadrr* (or *Pair can be merged*, *Dyadrr analysis failed*) as if an analysis had just ended: those come only when an analysis or a merge ends. Saving says *Saved on the pair*, with whether the points are new to analyze, and the same for a file deleted or the merged file picked up (#200).

## [0.67.2] - 2026-12-16

### Fixed

- **Merge**: Dyadrr 0.40.0's new advice, given when the picture has too few scene cuts at the end to check the offset there (usually the end credits), now shows in English and Italian on the pair's card and in its report, instead of Dyadrr's English text (#196).

## [0.67.1] - 2026-12-16

### Fixed

- **Merge**: a point marked by hand (the start of the end credits, the boundaries of the film in common) on a refused, failed or stopped pair is now only saved, as on an eligible pair: an analysis starts by itself only when the pair is made, then only from **Analyze with these points** or **Analyze again**. The box of the points not analyzed yet shows on those pairs too (#194).

## [0.67.0] - 2026-12-15

### New

- **Dyadrr's refusals and warnings in plain words**: with Dyadrr 0.39.0 or later, the pair's card and its report say what a refusal or a warning means for the film, in English or Italian (*Between 0:41:10 and 0:43:20 the Italian file has 1 min more…*), with an advice when there is something to do, such as marking where the end credits start. Dyadrr's code and technical message are in *Technical detail*, which opens under the sentence. A pair that can be merged has a one-line summary of what Dyadrr found (#192).

## [0.66.0] - 2026-12-15

### New

- **Rip again with another title, film or version**: *Rip again…* now opens a dialog like *Choose…*, with the last rip's title, film and version already picked, so a wrong version of the film can be fixed: pick another title of the disc, another TMDB film (and second language) or another version. With another film the new file is named after it; a held file is renamed at once, its pairs are removed (they were of the film before) and it stays held by hand. **Read the disc again** reads the disc anew and then waits in Rips for you to choose the title. A film joined from several discs is ripped again as before, without a choice (#189).

## [0.65.0] - 2026-12-15

### New

- **Rip again a film held for a merge**: *Rip again…* now works on a film whose file is held for a merge, and the dialog says what happens. The held file is deleted and stays held without a file while the rip works (the Merge page shows where the rip is); its pairs stop, dropping their analysis and the points marked by hand. The new file keeps the held file's name, comes back to the same held upload, and its pairs are analyzed again on their own. If the rip stops, the held file stays and says why: *Retry* the rip, or delete it when its disc is gone. While a pair of it is being analyzed or merged, or its upload is running, *Rip again…* is greyed out with the reason (#184).

## [0.64.0] - 2026-12-14

### New

- **Sign-in with OIDC** (Authentik, Authelia, Keycloak…): an administrator sets up the provider on the **Access** page (provider name, issuer, client ID and secret, scopes, public address, with a **Test** button and the redirect URI to copy) or in compose (`OIDC_ENABLED`, `OIDC_PROVIDER_NAME`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `PUBLIC_URL`; compose wins). Each user, administrators too, links their own provider account from the account menu (**Link to …**) and can then use **Sign in with …** on the sign-in screen as well as their password. The provider never creates users: an account linked to no user never gets in. Signing out ends the Wayfinderr session only. Administrators see who is linked on the **Users** page and can unlink anyone; `oidc-unlink <username>` and `oidc-off` do the same from the command line (#185).

### Upgrade notes

- Running without Docker now needs Node.js 20.19 or later (the OIDC library); the Docker images are unchanged (#185).

## [0.63.0] - 2026-12-14

### New

- **Local users**: an administrator adds a user for each person on the new **Users** page, with a first password they change at their first sign-in. Everyone sees and does everything; administrators also manage the users (new password, disable, make or remove administrator, sign out everywhere, new API key, delete) and the access settings. The last active administrator is always kept, and the log says who did what (`user` field) (#183).
- **An API key per user**: each user sees and regenerates their own in the account menu; it stops working when the user is disabled or deleted. **Sign out everywhere** now signs out only your own devices (#183).
- **Session duration you choose**: the new **Access** page (administrators) sets how long a sign-in lasts (7 days by default, from 5 minutes to a year) and whether it is renewed while in use (on by default). `SESSION_TTL` and `SESSION_SLIDING` set them in compose instead: compose always wins, and the page shows those fields read only (#183).
- **Back in from the command line**: `user-list`, `user-password <username>` (a new random password), `user-enable`, `user-admin` and `auth-status` next to `reset-auth`, which now also deletes every user and the settings of the Access page (#183).

### Upgrade notes

- The account you sign in with becomes the first administrator, with its password and its API key: bookrr and your scripts keep working, and so do the sessions already open. Sessions now last 7 days, renewed while in use, instead of 30 fixed days: set `SESSION_TTL=30d` and `SESSION_SLIDING=false` to keep the old behavior (#183).

## [0.62.2] - 2026-12-14

### Fixed

- **A Blu-ray ripped without MakeMKV keeps its languages when `CLIPINF` is missing**: mkvmerge reads the track languages only from the disc's `BDMV/CLIPINF/*.clpi` files, so a disc missing them came out with every track `und`: no Italian track was found, every language was kept and the merge refused the file with `NO_ITALIAN_AUDIO`. The languages mkvmerge doesn't find now come from the film's playlist, matched by PID, and are written in the file; the rip's log says how many. A file already ripped this way needs ripping again (#181).

## [0.62.1] - 2026-12-13

### Fixed

- **A point marked by hand is saved from any frame**: on a film whose video does not start exactly at 0 (Dyadrr gives its start with decimals, such as 41.708 ms), choosing a frame in **Where the end credits start**, or where the film in common starts or ends, failed with `creditsStartMs must be a time in ms on the better video, or null`. The point is now saved rounded to the ms, and the message says a whole number of ms is expected (#179).

## [0.62.0] - 2026-12-13

### New

- **The merge with points marked by hand not analyzed is checked by Dyadrr again**: with a pair analyzed by Dyadrr 0.38.0 or later, the merge passes `--expect` with `--expect-scope inputs`, so Dyadrr checks that the two files are those analyzed and the points saved since are used as they are; a file changed stops the merge with `INPUT_CHANGED`. The merge report says when only the files were compared. With an older Dyadrr nothing changes: no `--expect`, and Wayfinderr checks the files itself (#175, TehMaat/dyadrr#89).

## [0.61.0] - 2026-12-13

### New

- **Points marked by hand without an analysis each time**: the start of the end credits and where the film in common starts and ends are saved on the pair. Mark all you need, change them or take them back, then **Merge…**: Dyadrr analyzes the pair again anyway before it merges, so it checks them there, once. Above the report a box lists the points not analyzed yet, with **Analyze with these points** to see the report with them first, and **Take them back**; on the timeline they are marked *(saved, not analyzed)*. A merged pair is opened again by the first point, without an analysis; a refused pair is still analyzed again with it (#175).

### Fixed

- **The timeline of a report loads much faster**: each of its frames is the key frame at or just before its time (on a Blu-ray, usually less than a second before), so only that frame is decoded; the HDR to SDR conversion runs after the frame is scaled down instead of on the 4K frame; three frames are read at a time instead of two. About three times quicker on a 4K HDR test file; the frames of a point you click, and those to choose a point from, stay exact (#176).

### Upgrade notes

- With points marked by hand and not analyzed, the merge runs without Dyadrr's `--expect`: Wayfinderr checks first that the two files are still those analyzed (the same fingerprint Dyadrr computes), and Dyadrr checks the points in the analysis it makes before merging (#175).

## [0.60.0] - 2026-12-13

### New

- **The merged file is uploaded by hand**: a merged file is now held until you upload it, so you can look at it first and a merge gone wrong never reaches a server. The **Merged** tab shows it held, with **Upload the merged file**. **Choices** on the **Merge** page has *The merged file*: *Upload it by hand* (the default) or *Upload it at once*, as before. A merged file is never searched for a twin, nor offered for a pair (#172).
- **Merge a merged pair again**: *Analyze and merge again* in the **Merged** tab, on a merged pair whose two files are both kept, or a point marked on the timeline of its report, analyzes it again. The two files are held again; the merged file and its report stay until the new merge replaces them (#173).
- **The end of the film in common beyond the one measured**: with Dyadrr 0.37.0, a mark on the timeline after the end Dyadrr measured (or before its start) widens the film in common there, and the report says so. Dyadrr 0.37.0 also checks the end credits with their music and pictures, so the Italian no longer stops a few seconds before them. The report explains the new warning `COMMON_BOUNDARY_EXTENDED` (#172, #173; TehMaat/dyadrr#87).

### Upgrade notes

- Merged files are no longer uploaded at once: set *Upload it at once* in **Choices** on the **Merge** page to keep the old behavior (#172).

## [0.59.0] - 2026-12-12

### New

- **Mark where the film in common starts and ends**: the flag under the frames of the timeline can now also mark where the two files stop being the same film, at the start or at the end, among the frames every 5 s around it. The boundary is passed to Dyadrr (`--common-start`, `--common-end`, Dyadrr 0.36.0 or later) and the pair is analyzed again: Dyadrr looks for the film in common only between the boundaries and cuts the Italian there; a boundary outside the film in common it measures is not used. Above the timeline the report says which boundaries were marked and whether they were used; **Use the boundaries Dyadrr measured** takes them away. `POST /api/merge/pairs/:id/analyze` takes `commonStartMs` and `commonEndMs` (#168).
- The report explains the warnings `CREDITS_START_DIFFERS` and `COMMON_BOUNDARY_IGNORED` (#168).

### Upgrade notes

- A database migration adds the pair's `commonStartMs` and `commonEndMs`; it runs at start. Marking the boundaries needs Dyadrr 0.36.0 or later (#168).

## [0.58.1] - 2026-12-12

### Fixed

- A pair eligible at the video's offset (**Video check** set to *Merge at the video offset*) is no longer refused at the merge with `CHECKPOINT_CONTRADICTION`: the merge now gets the video check its confirmed analysis ran with, not the current setting, so Dyadrr reads the video again when it measures before merging (#167).

## [0.58.0] - 2026-12-11

### New

- **Mark the start of the end credits by hand**: a flag under the frames of **Film ending** and of the timeline opens the frames every 5 s around it; the first frame of the credits chosen there is passed to Dyadrr (`--credits-start`, Dyadrr 0.35.0 or later) and the pair is analyzed again: the ending check, the coverage and the merge use it instead of the start Dyadrr measured. **Use the start Dyadrr measured** takes it away. `POST /api/merge/pairs/:id/analyze` takes `creditsStartMs` (#164).

### Upgrade notes

- A database migration adds the pair's `creditsStartMs`; it runs at start. Marking the start needs Dyadrr 0.35.0 or later (#164).

## [0.57.0] - 2026-12-11

### New

- **Timeline** in a pair's report: on request, a frame of the better video every 30 s, 1 minute or 5 minutes from the start to the end of the film, with where the film in common and the Italian start and stop and where the end credits start. A click on a frame shows the same point in both files, with the clips to download. Frames are read a few at a time as they come into view (#163).

## [0.56.0] - 2026-12-11

### New

- When Dyadrr does not recognize the end credits, the **Film ending** section of a pair's report shows the better video at each of its signals and where it started reading the video, to see where the credits start (#161).

## [0.55.0] - 2026-12-11

### New

- A qBittorrent client of another machine can be added as **search only**: its torrents are searched for the twin of a held file, and it is never changed (no cleanup, no pause for low space, no local release). With its SSH login the twin found there is looked at over SSH (complete, an MKV, its Italian audio) and named in the hold message, and **Fetch twin…** copies it into the watch folder over SFTP, resuming a copy cut off; the copy is held as the twin of that file, to pair them. The file on the other machine is only read (#85)

### Upgrade notes

- A database migration adds the search-only role to the clients and the twin on another machine to the held files: it runs by itself at start (#85)

## [0.54.0] - 2026-12-11

### New

- A point of a report opens in both files side by side: the frame of the better video and the frame of the Italian file at the same moment by the offset S, two seconds before and after, and also where the point matched when that is more than half a frame away, to see a cut or a different scene without downloading anything; the clips are in the same dialog (#153)

## [0.53.0] - 2026-12-11

### New
- **Film ending in a pair's report** (#152): with Dyadrr 0.33.0 or later, a *Film ending* section shows where the Italian stops and where the end credits start (with the time of each of Dyadrr's four signals), the minutes of film left without Italian when it stops before them (`ENDING_WITHOUT_ITALIAN`), frames of the better video around the start of the credits, the better video and the Italian file side by side where the Italian stops, and the clips of both files at those two points.
- **Frames of a file** (#152): `GET /api/uploads/:id/frame?at=<seconds>&width=<px>` answers with one JPEG of the film at that time, read on the file's index without touching the file (HDR converted to SDR when ffmpeg can), kept in a cache.

## [0.52.0] - 2026-12-11

### New
- **Clip of the merged file at the points of a report** (#149): in the report of a merged pair, the dialog of a point also downloads the same stretch of the merged file (**Download the merged file**), at the time of the better video, to hear the Italian over the better video where a warning such as `SUBFRAME_JUMPS` says it is off. Offered while the merged file is on this machine, also when the two files of the pair were deleted after the merge.

## [0.51.2] - 2026-12-11

### Fixed
- **Report**: the title of the warnings section (*Warnings (N)*) is now translated in Italian (#151).

## [0.51.1] - 2026-12-11

### Fixed
- **Merge**: the *Pair with another…* button on the held files of a pair is now translated in Italian (#146).

## [0.51.0] - 2026-12-09

### New
- **Clips at the points of a report** (#148): under each refusal or warning of Dyadrr about points of the film (`SUBFRAME_JUMPS`, `MANY_INCONCLUSIVE`, `CHECKPOINT_CONTRADICTION`, `CHECKPOINT_UNMATCHED`, `VIDEO_OFFSET`, `EDGE_CONTINUES_ELSEWHERE`), the report lists those points with their time and how far they are from the offset. A click downloads that stretch from both files of the pair, each at the same moment of the film (the Italian file moved by the offset), 1 minute by default and up to 30, cut without re-encoding.

## [0.50.0] - 2026-12-09

### New
- **Delete files…** (#144): the two files of a merge kept after it (*Keep* in **Choices**, the default) can be deleted later from the GUI, as soon as the merge is done: on the pair's card, in the **Merged** tab and on the page of either file. Tick one or both; only files in the watch folder go (never one a film released locally seeds from, nor the downloads, nor the merged file), and a file already on a server loses only its copy here. The card and the **Merged** tab show which files were deleted.

## [0.49.1] - 2026-12-09

### Fixed
- **Torrent cleanup after a merge** (#141): a merged file released locally now cleans up the source torrents of its two files too, as when it is uploaded to a server. Before, they stayed in the download client.

## [0.49.0] - 2026-12-09

### New
- **Download a file** (#142): while an upload's file is still on this machine, **Download** on its page, on every held file in **Merge** and in its menu sends it to the browser, to look at a rip or the two files of a pair before merging them when Wayfinderr runs in the cloud. An interrupted download resumes. Films released locally are not offered (they have their .torrent).
- **Download a clip** (#142): a few minutes of the file cut without re-encoding (the first, the last, or from a time; 5 by default, up to 30), with every track, to check the tracks, the sync or a different opening or ending without downloading the whole film. It costs a few seconds of one CPU and needs no temporary space.

## [0.48.0] - 2026-12-07

### New
- **Video check** (#138): **Choices** on the **Merge** page, and `MERGE_VIDEO_CHECK` in `.env` for the starting value, set Dyadrr's video check: *Off* (the default), *Explain refusals* (a pair whose checkpoints disagree is refused with what the scene cuts of the two videos say) or *Merge at the video offset* (such a pair can be merged at the video's offset when it is constant). It decodes the video, so it stays off until turned on.
- **Merge at the offset of the video** (#138): a pair whose offset comes from the video shows it *(from the video)* with the `VIDEO_OFFSET` warning, and **Merge…** always asks to confirm it; it is never a fixed choice.
- **Report** (#138): **Measure** shows where the offset comes from and the video check (result, the video's offset, every window).

### Upgrade notes
- *Explain refusals* and *Merge at the video offset* need Dyadrr 0.28.0 or later (TehMaat/dyadrr#59; 0.27.0 does not have the video check); with *Off* nothing changes for an older image.

## [0.47.0] - 2026-12-02

### New
- **Italian**: Wayfinderr is in English and Italian (#120). It opens in the browser's language; another one can be chosen at the bottom of the sidebar (the language icon) and is kept in the browser. The messages of the backend (errors, holds, torrent cleanup, rips) are translated too.

### New
- **Documentation in English and Italian**: `README.md` and `docs/en/` in English, `README.it.md` and `docs/it/` in Italian, with banner, badges and the diagrams drawn from Mermaid sources in both languages; images moved to `docs/img/` (#120).

## [0.46.0] - 2026-11-30

The changes collected up to 0.46.0, the first version released with its own tag and images.

### New
- **License**: Wayfinderr is released under the [AGPL-3.0](LICENSE) (issue #119).
- **Releases**: every version merged on `main` gets its tag, its release notes and its images (`X.Y.Z`, `X.Y`, `latest`) by itself (issue #119).

### Changed
- The **Merge** page in three tabs (issue #115), like the filters of the Rips page, each with its count: **Active** (in progress, ready to merge, planned, held for a merge; the one that opens), **Refused** (refused, failed or stopped, as cards with their held files; its count in amber while there is one) and **Merged**, now a table of every merged pair, newest first (no more *Show all*): the film, the two files it was merged from, the merged file's upload, whether the two files were kept or deleted, when, and the reports, logs and remove. A row opens the pair's page. The tab is in the address (`/merge?tab=refused`, `/merge?tab=merged`), and **← Merge** on a pair's page goes back to the pair's tab
- An (i) next to every merge choice (issue #113): in **Choices**, in **Merge…** and in the pair card's *To choose before the merge*, each value (and *Ask each time*, and keeping or deleting the two files) says what it does to the merged file. It opens on hover with a mouse, on a tap on a phone and with Enter from the keyboard; the texts live with the choices in `frontend/lib/merge.ts`

### Fixed
- The merged file's default name drawn from a file's own name (no rip, no TMDB film) lost the year: only the ` (2)` of a name already taken comes off, not `(2014)`
- The *Version* of the rip's *Choose…* dialog takes any text too (issue #110): **Other…** with a field, as in the other version choices; a version typed by hand opens there as *Other…* with its text

### Added
- The two files of a merge named after what each brings (issue #112), so that the merged file can have the film's usual name: pairing renames `Le Vele di Corallo (1994).mkv` and `Le Vele di Corallo (1994) (2).mkv` in the watch folder to `Le Vele di Corallo (1994) 2160p.mkv` (the better video, its resolution) and `Le Vele di Corallo (1994) ITA.mkv` (the Italian audio), and the merge proposes `Le Vele di Corallo (1994).mkv` instead of a name to make up. **Pair…** shows the names once both files are chosen, editable; files already named stay, two that got the same label are corrected, a name taken is numbered, a file where it seeds or in the downloads keeps its name, and removing or refusing the pair leaves the new names. The upload, its rip and its pairs follow (an upload already on a server keeps the name it has there). The rip of a download in a planned pair (bookrr, *Plan a pair…*) arrives already named `<film> ITA` (Italian audio) or `<film> 2160p` (its resolution), never with the usual name. `GET /api/merge/input-names`, `inputNames` in `POST /api/merge/pairs`, `upload-renamed` WebSocket event
- The version of the release (*Extended*, *Director's Cut*…) chosen beforehand (issue #108): **Version…** in the menu of a rip (and *Version* in its *Choose…* dialog) and of an upload, *Change…* on its **Tracker** card; bookrr sends the film's version with the source .torrent and with the merge plan. The rename dialog opens with it and says where it comes from; the upload list shows it as a badge. When the rip, bookrr and the merge plan disagree, the upload shows **Version to choose** and the dialog selects none and cannot rename until one is picked; the one picked (or any version confirmed by a rename) stays on the file. A rip, a source .torrent or a plan changing its version later is followed by its file. The edition in a name (`Extended`, `Director's Cut`, `Unrated`, `IMAX`, `Theatrical`…) is offered in the dialog, never chosen on its own. A **Theatrical** version is asked every time: write `THEATRICAL` in the name, or leave it without a version. `version` on uploads, rips, source torrents and merge plans, `releaseVersion` on uploads, `PUT /api/uploads/:id/version`, `PUT /api/rips/:id/version`, `version` in `POST /api/source-torrents` and `POST /api/merge/plans`, `version`/`suggestedVersion` in the rename proposal, `theatrical` in the preview and the rename
- SSH host keys of the servers and of the local release machines (issue #102): the first key a server shows is kept (its `SHA256:…` fingerprint) and checked at every other connection, uploads, space, Ultra-API restart, release and local release alike. A server answering with another key gets neither the password nor any file or command: the connection fails with `SSH host key of … changed: expected …, got …`, in the log, the upload's error and the Test toast. **Host key** under the SSH login of the server and client dialogs shows the key kept, with **Forget** for a reinstalled machine (the next connection keeps the new key); changing the host or the port forgets it too. Servers and clients already set up keep their key at their next connection, with nothing to do. `sshHostKey` (read only) on servers and clients, `DELETE /api/servers/:id/ssh-host-key`, `DELETE /api/clients/:id/ssh-host-key`
- Let's Encrypt for the built-in HTTPS (issue #97, part of #95): with `HTTPS_CERT_SOURCE=acme`, the frontend gets the certificate of `HTTPS_DOMAIN` from Let's Encrypt by itself (`acme-client`, HTTP-01 answered on port 80, a new ECDSA key each time) and writes it in the `wayfinderr-certs` volume, where it is taken up without a restart. Renewed when needed: in the window Let's Encrypt gives for each certificate (ARI, RFC 9773: a moment picked at random and kept, asked again every 6 hours or as `Retry-After` says, the new order naming the certificate it replaces), else when a third of its life is left. A failure keeps the certificate in use and is tried again after 15 minutes, doubled up to 12 hours (under the limit of 5 failed validations an hour), with Let's Encrypt's reason in the log. The account key stays in the volume (`acme/`), a lock keeps one order at a time. `ACME_EMAIL`, `ACME_STAGING` (staging, for tries), `ACME_DIRECTORY_URL` (another ACME server). The default stays `files` (by hand, or the wildcard from Pangolin): with both `acme` and `HTTPS_CERT_SSH_HOST` the backend fetches nothing and says why
- The built-in HTTPS takes Pangolin's wildcard by itself (issue #98, part of #95): with `HTTPS_CERT_SSH_HOST`, the backend fetches over SSH the wildcard that Pangolin (Traefik) keeps in `acme.json` on another host, checks it (it covers `HTTPS_DOMAIN`, matches its key, is in its dates) and writes it in the `wayfinderr-certs` volume only when it changed; the frontend serves it without a restart. At start and every 6 hours, a failure retried after 15 minutes up to every 6 hours, a daily warning from 21 days before the end when Pangolin has no newer one. Wayfinderr makes its own SSH key at the first start (`/app/data/https`) and logs the line to set up the host. `scripts/https/pangolin-cert-setup.sh`, run once as root on Pangolin's host with that key, finds `acme.json` and the wildcard by itself, writes the command that prints that certificate only (with `jq`, or `python3`), creates the user `wayfinderr-cert` whose key may run that command alone (`restrict,command=…`, a sudo rule for it), checks it and prints the host key fingerprints; `--dry-run` changes nothing. The host key is kept at the first connection and checked afterwards, or pinned with `HTTPS_CERT_SSH_HOST_KEY`. State in the backend log only. `HTTPS_CERT_SSH_HOST`, `HTTPS_CERT_SSH_PORT`, `HTTPS_CERT_SSH_USER`, `HTTPS_CERT_SSH_HOST_KEY`, `HTTPS_CERT_DIR` (backend)
- Built-in HTTPS (issue #96, part of #95): with `HTTPS_DOMAIN` set, the frontend serves the app on HTTPS itself, with no reverse proxy and no other container. `docker-compose.https.yml` (turned on with `COMPOSE_FILE` in `.env`, Docker Compose 2.24.4+) publishes 443 and 80, binds 3000 to `127.0.0.1` and mounts the `wayfinderr-certs` volume, where `fullchain.pem` and `privkey.pem` are read. A new certificate is taken up within seconds, without a restart and without closing open connections; one that does not cover the domain (by name or a one-level wildcard), does not match its key or is out of its dates is refused, and the one in use stays. Port 80 redirects to `https://<HTTPS_DOMAIN>`. The client's own `X-Forwarded-*`, `Forwarded` and `X-Real-IP` are dropped and set from the connection, so the login limiter, the `Secure` cookie and the cross-site check hold. The state is in the frontend log only (`[https]` lines, a daily warning from 14 days before the end); no HSTS. `npm start` (and the image) now runs `server.js`, which starts `next start` unchanged and, with HTTPS, a thin layer in front of it; without `HTTPS_DOMAIN` nothing changes. `HTTPS_DOMAIN`, `HTTPS_CERT_DIR`, `HTTPS_PORT`, `HTTP_PORT`; `npm test` in the frontend
- The held side of a pair on the pair's card (issue #91): on a pair Dyadrr is not running (ready, refused, failed or stopped), each held file has a line at the bottom of the card with **Pair with another…**, **Upload as it is** and **Delete file…**, what it could do in *Held for a merge*. In **Pair…**, a file already paired with the first one is marked (*Refused: CHECKPOINT_CONTRADICTION*, or the pair's status), a refused one listed last, and the button reads **Analyze again**
- The remote path of a release follows the file (issue #89): once the tracker command ends with `DONE` (on a server or locally, first run or run again), Wayfinderr checks where the file is, by its exact size: where it was released, else in the release and upload folders as **Link** does. Moved by the command, `remotePath` takes the new path and the log says `Release moved by the tracker command: <old> → <new>`; found nowhere, the path is kept, the file shows as missing (`remoteFound: false`) and it is logged; an SSH or SFTP error is logged and changes nothing. *Read again*, a run again, the .torrent made before and the merge of a film released locally then find the file. Only when a release changes: never at start, never on a timer
- Logs of the films released locally (issue #87): with merging on, the backend says at start whether the release folder (`LOCAL_RELEASE_DIR`) is set and readable and how many films released locally it finds there, and logs once, with the reason (`NOT_MOUNTED`, `NO_REMOTE_PATH`, `NOT_FOUND`, `SIZE_MISMATCH`, `UNREADABLE`) and the path, each one left out of **Pair…** or refused when paired. The twin search log says whether a released twin can be paired and why not, and the hold message gives the reason instead of always asking to mount the folder. In `docker logs` and on the **Logs** page
- A film released locally can be merged where it seeds (issue #86): the upgrade of a film already sent (the 1080p with Italian released locally, the UHD without Italian arriving later). The hold names the twin torrent as the film it is the release of, with or without Italian audio, and says whether it can be paired now; **Pair…** lists it with a *seeding* badge and Dyadrr reads it in the release folder, read only, never moved or deleted (its upload stays completed after the merge). `SEEDING_DIR` (compose) and `LOCAL_RELEASE_DIR` (backend), mounted as `/seeding` in the backend and `/data/seeding` in Dyadrr; `seeding` in `GET /api/merge/candidates`
- Branch cleanup (issue #42): the **Branch cleanup** workflow deletes a pull request's branch once it is merged, and every Monday the branches already merged, those whose pull request was closed more than 14 days ago and those with no pull request and no commit for 90 days; never the default, protected or `KEEP` branches, nor one with an open pull request. Run by hand it only lists them unless *dry run* is unticked; the run summary keeps the last commit of every deleted branch to restore it
- Screenshots of the docs taken from the real app with made-up data (issue #41): `node scripts/screenshots/run.mjs` seeds a throwaway database, starts the backend and a build of the frontend, and saves every page to `docs/assets/screenshots`. `NEXT_DIST_DIR` sets the frontend build folder
- **Save film** in the *Choose…* dialog of a rip (issue #76), next to *Rip this title*: the film picked on TMDB (and the title and second language) is saved without ripping now. The rip stays where it is (*Needs attention*, *Failed*, *Skipped*), its reason says the film is saved (and what is still unsure about the title), and *Choose…* opens on it later. On a disc in a join the film goes on every disc, none of them queued. A film chosen by hand (*Choose…*, *Join discs…*) is now kept on **Retry**, which only redoes the automatic choices. `queue` in `POST /api/rips/:id/choose`, `filmChosen` rip field
- Server types (issue #68: #71, #72, #73, #74): a server is an **Ultra.cc** slot, **another seedbox** (Whatbox, Feral…) or a **plain server** (VPS, NAS, a machine on the LAN). Only Ultra.cc needs the Ultra-API endpoint and token: its space comes from the API (over SSH while it is unreachable) and it keeps the Ultra-API restart; the other types read the space over SSH, from the account quota, else from the disk of the remote folder. **Add server** starts with the type, then shows only what it needs: for Ultra.cc, the username and the host fill in the SSH login and the endpoint. Changing a server's type checks it again and drops the Ultra-API settings it no longer uses. The server card, the dashboard's Storage card and the Test toast show the type; the Ultra-API block and the *Online via SSH* state are Ultra.cc only. Existing servers become Ultra.cc. `type` server field (`ULTRA`, `SEEDBOX`, `SSH`), `apiEndpoint`/`apiToken` optional, `400` with what is missing on create and update, `apiReachable: null` in `/api/space` for the types without an API
- Server space over SSH when the storage API is unreachable (issue #68): instead of leaving the server out of the uploads, the free space is read over SSH, from the user's disk quota (`quota -w`, the soft limit, else the hard one) or else from the disk of the upload folder (SFTP `statvfs@openssh.com`). The server shows **Online via SSH** (amber) on its card, in the menu and on the uploads filter, its card says how the space was read, the dashboard says *via SSH*, and **Test** warns that the API is unreachable while uploads go on. The Ultra-API restart (by hand or automatic) still runs, and its check reads the API only. `spaceSource` and `apiReachable` in `/api/space`, `spaceSource` in `POST /api/servers/:id/test`
- Hold for merge by hand (issue #53), for when Wayfinderr cannot tell on its own (the other torrent is not in the client yet, its name says nothing, the second disc is ripped later): **Hold for merge** in an upload's menu and on its page, for a file not on a server yet (pending, queued, failed, skipped or stopped): taken out of the upload queue, then held (`holdKind: MANUAL`, "Held by hand"). **Hold for merge** in a rip's menu, at any time before it is done: its file is held as it arrives, without looking for a twin (every part of a join, the `.mkv` of an archive), with a *Hold* badge in the list. **Hold every new file**, a switch on the Merge page: while on, every file that arrives is held. `POST /api/uploads/:id/hold`, `PUT /api/rips/:id/hold`, `holdForMerge` rip field, `holdAll` in `/api/merge/settings`, `MANUAL` hold kind
- Planned pairs (issue #53, step 3): **Plan a pair…** on the Merge page picks two downloads, among the rips not finished, the torrents of the clients and the files not uploaded, that will become a pair. Each file is held as it arrives (`holdKind: PLANNED`), and once both are there the pair is created and analyzed on its own; the merge still waits for a confirmation. bookrr can plan the pair through the API when it sends the two torrents, by their info hashes (and/or the downloads' names): a file is a side when its upload has the hash (its .torrent sent beforehand) or its download has the name of that torrent in a client. The same pair sent again gives the plan already there. The page lists the planned pairs still waiting, with each side's state (rip, arrived), *Pair again* after an error and remove. `MergePlan` model, `/api/merge/plans`, `merge-plan-updated`/`merge-plan-removed` WebSocket events
- **Logs** page (issue #54): the log history of Wayfinderr and Dyadrr, kept on disk in the data volume (`/app/data/logs`, one JSON Lines file a day per source) instead of stdout only. The backend's own log goes to the file as well as stdout; the Dyadrr runner's log (`dyadrr.runner.jsonl`, read by offset across its rotation and across restarts) is copied in; and the log of every Dyadrr analysis and merge is kept before its job files are removed, with the pair it was for. Filters by source, lowest level, text and period (today, 7 days, 30 days, all, custom), older lines on scrolling, new ones live while the period includes today (with a pause), each line expandable to its fields, and downloads of the filtered lines or of a whole day. Retention by `LOG_RETENTION_DAYS` (30) and `LOG_MAX_SIZE_MB` (500), at the start and once a day, whole days, oldest first, said in the log; the page shows it with the space taken and the oldest day kept. `GET /api/logs`, `/api/logs/info`, `/api/logs/download`
- Dyadrr's report as a page (issue #58): the report and merge report icons of a pair open `/merge/pairs/:id/report` and `/merge-report` instead of the raw JSON, with the outcome and its reason (each code with what it means), the two files with their tracks, the checks (failed ones first), a chart of the checkpoints along the film (deviation from the offset S, or NCC, colored by outcome, over the film, the material in common and the Italian of the plan, with each point's energy, NCC, ratio and local and wide peaks on hover), the measure (anchors, offset, drift, coverage, transfer), the plan, the choices, the warnings by source and, for a merge, the build, the tracks of the merged file, the verification and the commands. Raw JSON and download stay one click away (`?download=1`); a report of another format is shown with a warning. The pair's page also has its **Logs** tab
- **Merge** page reworked: pairs grouped by what they wait for (in progress, ready to merge, refused/errors/stopped, merged, with the older merged ones folded), the held files between the pairs to act on and the rest; each pair's files open its page, and its card shows the checkpoints as a strip along the film with how many went how (a lone unmatched point shows at a glance, with its time), and the time of a reason given in ms (`first at 3761412 ms (1:02:41.412)`). The upload page lists the pairs a file is in, with their report and logs. `checkpoints` in a pair's `summary`
- Ultra-API restart (issue #59): when a server's storage API is unreachable, **Restart API** on its card logs in over SSH and runs Ultra's (unofficial) Ultra-API script, `bash <(wget -qO- https://scripts.ultra.cc/util-v2/Ultra-API/main.sh)`, picking the *Restart* entry (its number is read from the menu, nothing is typed if there is none), then checks the API again for up to 30 seconds. The switch under it, **Restart automatically when unreachable**, does the same by itself when the API cannot be reached (not on a 401/403, a wrong token), at most once every 15 minutes per server; a toast says when it runs and how it went. The card shows when the last restart ran and why it failed. `POST /api/servers/:id/restart-api`, `autoRestartApi`/`apiRestartAt`/`apiRestartError` server fields, `apiRestarting` in the server list, `server-api-restart` WebSocket event
- **Join discs…** in the *Choose…* dialog of a disc that can be joined (issue #62), next to *Rip this title*: the film picked in the dialog goes with the join, so the discs start with it. The join dialog shows the film every disc gets, or says that it is chosen once for all of them. On a disc already in a join, *Choose…* says which part it is and that the film and second language are every disc's, and its button reads *Rip this part*. `tmdbId` in `POST /api/rips/join`
- TMDB: a release named with two titles, `<localized title> - <original title>` ("Die versunkene Stadt - The Sunken City (2019)"), is identified when the whole name matches no film: each side is matched as a title (same year rule), and it is automatic when they give exactly one film (issue #62)
- Source .torrent files sent before their upload exists (issue #60): by bookrr, once the download is complete, or by hand (**Clients** page, *Source .torrent files*, which lists them, downloads and deletes them). Each one is kept for good and copied into its upload as soon as the rip of its download is done (the rip's download has the torrent's name), or when a file of the watch folder sits under that name, or when the upload is matched to its hash; the torrent cleanup then looks for that very hash in the clients, a certain match. A torrent cleanup that finds no torrent no longer drops the .torrent kept. `SourceTorrent` model, `/api/source-torrents`
- API key (issue #60), for bookrr and scripts: sent in the `X-Api-Key` header it works like a login on every API and on the WebSocket. Shown, copied and regenerated from the account menu (**API key**). `GET/POST /api/auth/api-key`
- Merge: a source .torrent for each of the two files (issue #60). The **Source torrent** card now shows on files held for a merge and on merged inputs too, and "Add .torrent…" works on them; the merged file has no source torrent of its own (no more name match on it, which found one of the two at random or none) and its page shows the two inputs' source torrents instead
- **Read again** button over the media info of an upload page: reads the file's tracks again with ffprobe, after it changed on the disk (track languages fixed with `mkvpropedit`, a disc whose English is tagged as Italian), so the page shows them (Dyadrr always reads the file itself). Uses `POST /api/uploads/:id/media`, so a file already on a server is read there

### Removed
- Let's Encrypt and the ports 443 and 80 of the built-in HTTPS (issue #107, added in #96 and #97): no more `acme-client`, `HTTPS_CERT_SOURCE`, `ACME_EMAIL`, `ACME_STAGING`, `ACME_DIRECTORY_URL`, `HTTPS_PORT`, `HTTP_PORT`, redirect from HTTP, nor `docker-compose.https.yml` and its `COMPOSE_FILE` (and so no Docker Compose 2.24.4 requirement). The certificate is copied in by hand; one still set of these settings is said in the log and ignored
- Fetching the built-in HTTPS certificate from Pangolin's host (issue #105, added in #98): the backend's SSH fetch, `scripts/https/pangolin-cert-setup.sh` and `HTTPS_CERT_SSH_HOST`, `HTTPS_CERT_SSH_PORT`, `HTTPS_CERT_SSH_USER`, `HTTPS_CERT_SSH_HOST_KEY` are gone: it spread the wildcard's private key to another machine for a case Let's Encrypt covers (`HTTPS_CERT_SOURCE=acme`), and on the LAN only Wayfinderr can stay behind Pangolin itself. With `HTTPS_CERT_SSH_HOST` still set, the backend says so in its log at start; the certificate already in the volume is served until it expires. The SSH host keys of the servers (#102) are checked as before

### Changed
- The built-in HTTPS is on the app's own port (issue #107): with `HTTPS_DOMAIN`, port 3000 of the frontend speaks HTTPS only (published on the host port you like in `docker-compose.yml`, e.g. `"8443:3000"`), with the certificate copied by hand into the `wayfinderr-certs` volume, now always mounted; Next.js runs behind it on 3100, on `127.0.0.1` only. Before the certificate is there the port does not answer. From 0.38–0.41: remove `COMPOSE_FILE` and the settings above from `.env` and set the port
- A held file in a pair is no longer listed twice (issue #91): *Held for a merge*, and its count in the sidebar, lists only the held files not in a pair still on the Merge page; a file comes back there when its pair is removed. Two files already paired are not paired twice: `POST /api/merge/pairs` analyzes their pair again (keeping its original language unless one is given). Deleting a held file (`POST /api/uploads/:id/hold/delete`) also removes its pairs not running and not merged, which could no longer be analyzed
- Merge: a Dyadrr report saved from a pair is named after the film, the step, the outcome and the day (issue #92), e.g. `Sample Film (2004) - analyze - refused - 2026-11-17.json` or `… - merge - merged - 2026-11-18.json`, instead of `dyadrr-analyze-<pair id>.json`. The film is the merged file's name (else its default name), the outcome the analysis's decision or, for a merge, `merged`, `cancelled` or `failed`, the day the report's end in UTC. Accented titles keep their accents in the browsers that read `filename*`, the others get an ASCII name. The job files in the watch folder keep their names
- The torrent of any release made by Wayfinderr (on a server, or locally) is never a source torrent (issue #86) and is never removed, by the cleanup or by hand: before, only a file's own release was left out, so the merged file of an upgrade could match the release of its older version by name
- Every proposal gets a GitHub issue (issue #82), opened before the work starts or kept for later, so nothing proposed is lost and every pull request closes one (CLAUDE.md, CONTRIBUTING.md)
- A proposal is analyzed in its issue (what it touches, how, what changes, acceptance points, open questions), and the work starts only at the maintainer's go-ahead (CLAUDE.md, CONTRIBUTING.md)
- Documentation rewritten (issues #40, #41): a shorter README with screenshots and the **Full Vibe Coded** note; new [Installation](docs/INSTALLATION.md) (every way to install), [Configuration](docs/CONFIGURATION.md) (every variable), [User guide](docs/USAGE.md) (every page, with screenshots) and [Development](docs/DEVELOPMENT.md) pages; the architecture and the workflow drawn as SVG diagrams instead of ASCII art; Deployment and Troubleshooting brought up to date; QUICK-START, SETUP, FRONTEND and TESTING, out of date, removed. Every film, torrent and tracker name in the docs and the UI examples is made up. The docs and the screenshots are now updated with every change (CONTRIBUTING.md, CLAUDE.md, pull request template)
- Every request (`Request received`) and WebSocket connection is logged at `debug` instead of `info`: the pages poll, and they filled the log
- Passwords, keys and the headers and body of failed HTTP requests (an axios error carries the qBittorrent cookie) are redacted from the log

### Fixed
- Deployment, nginx (issue #96): the certificate is taken before the site is enabled (`nginx -t` failed on the missing files), and certbot reloads nginx after every renewal (`--deploy-hook`), so a renewed certificate is served
- Join discs stopped at the film choice (issue #62): with no disc identified on TMDB, the join went back to *Choose…* on every disc, and choosing the film on one of them only ripped that one, the others staying in *Needs attention* with the old "choose the right one" reason (and the film already set), so the join waited for each disc to be confirmed by hand. A film chosen on a part, or found on TMDB for one of them, now queues the other parts waiting for a choice again, with their title picked as usual
- Merge: pairing two files never started their analysis. The new pair was saved as already analyzing (the column's default), so the analysis refused to start ("already being analyzed"): the pair stayed *Queued* for good, with no Dyadrr job, and Stop could not stop it. A new pair now starts as not analyzed and goes to analyzing once its job is written; pairs left stuck that way end as *Error* (`NOT_STARTED`) on their own, to analyze again, and Stop works on them too
- Merge: stopping an analysis or a merge still queued in the Dyadrr container (which runs one job at a time, so a job can wait behind a long one) did nothing until its turn came. The queued job is now withdrawn at once and the pair is stopped right away; a running one gets SIGTERM as before. The card says the job is queued behind another one

### Added
- Merge with Dyadrr, fifth part: with merging on, a disc without Italian is ripped instead of waiting for a choice, keeping the original language and English (never offered as the language in place of a missing original one), and its file is held for the merge. One writer at a time: a merge waits for the rip, unpacking or join in progress (a waiting merge can be stopped before it starts), and the rips wait for a running merge
- Merge with Dyadrr, fourth part: the merge. **Merge…** on a pair that can be merged asks the choices left pending (with what each value does) and the merged file's name, the film's usual one (rip, TMDB, or the better video's name), in the watch folder; a file with that name already there (locally or on a server) is replaced only once confirmed, else the merge stops to let you check. Dyadrr merges with `--expect` on the confirmed analysis, followed live; the merged file is uploaded as it is (never held), the two inputs become `MERGED` and are kept or deleted (new setting in **Choices**; files in the downloads are never deleted), and once the merged file is on a server the source torrents of both inputs are cleaned up. A merge stopped or failed leaves the pair mergeable, with the reason. `POST /api/merge/pairs/:id/merge`, `GET /api/merge/pairs/:id/merge-preview`, `GET /api/merge/pairs/:id/merge-report`, `inputs` in `/api/merge/settings`, `MERGING`/`MERGED` pair statuses, `MERGED` upload status, `upload-merged` WebSocket event
- Merge with Dyadrr, third part: pairing and analysis. **Pair…** on a held file, or **Pair files…** on the **Merge** page, pairs two files of the same film (any two still on the disk and not uploading, the likely twin listed first); Dyadrr runs `dyadrr analyze` on them in its container, followed live on the page (phase and progress), then the page shows what it found: which file is the better video and which the Italian one, the offset, the share in common, where the Italian goes, the Italian tracks, the warnings, the choices still to make with what each value does, or why it was refused, with the full report one click away. Analyze again, stop, remove the pair (never the files). The original language comes from the rip or TMDB, or is typed in. **Choices** sets Dyadrr's four choices to a fixed value or *Ask each time*. A file being analyzed cannot be uploaded, retried or deleted. `MergePair` model, `/api/merge/candidates`, `/api/merge/pairs`, `/api/merge/settings`, `merge-pair-*` WebSocket events
- Merge with Dyadrr, second part: files held for a merge (with `MERGE_ENABLED`). A new file without Italian audio is always held instead of uploaded; one with Italian audio is held when a twin of the same film is around, certain or doubtful: a held file without Italian, a rip not finished, or a torrent of the download clients (downloading or not, its own source torrent left out), compared on every TMDB title of the film, so an Italian disc finds the German release of the same film. An unreachable client counts as a doubt. Held files (`HELD` upload status, `holdKind`/`holdMessage` fields, `upload-held` WebSocket event) are never uploaded, deleted, released locally, removed from the history, cleaned up with their archive, ripped again over, and they keep their source torrent; the **Merge** page lists them (with a count in the menu) and, like their upload page, says why and offers **Upload as it is** and **Delete file…**. `POST /api/uploads/:id/hold/upload`, `POST /api/uploads/:id/hold/delete`, `held` in `GET /api/merge`. The film's TMDB titles lookup is shared with the torrent cleanup (`services/filmLookup.ts`)
- Merge with Dyadrr, first part (off by default, `MERGE_ENABLED`): [Dyadrr](https://github.com/TehMaat/dyadrr) merges two rips of the same film, the better video and the Italian audio, into one file without re-encoding. The optional `dyadrr` service in `docker-compose.yml` (profile `merge`, image `ghcr.io/tehmaat/dyadrr`, `DYADRR_TAG`) gets its jobs through the watch folder (`.wayfinderr/dyadrr/jobs`), with the backend side of its file job protocol in `services/merge`. A **Merge** page, always in the menu, says how to turn it on, or whether the Dyadrr container is running and the language is Italian (`RIP_LANGUAGE=it`). Holding the files of a pair, the analysis and the merge come next. `GET /api/merge`
- Second language when the original one is missing on the disc: a film whose disc has no audio in its original language (by TMDB) but has it in another one besides Italian (an anime like *Resident Evil: Death Island*, Japanese, on a Blu-ray with only Italian and English) no longer rips with Italian only on its own: it stops in *Needs attention*, and *Choose…* shows a **Second language** choice for the chosen title (one of the disc's other audio languages, or only Italian). That language is kept like the original one (audio and subtitles, after Italian), on every part of a join too. `secondLanguage` rip field and `POST /api/rips/:id/choose` body field
- Table columns (issue #45): drag the right edge of a column header to resize it, in the Uploads and Rips tables (double-click goes back to the starting widths). The Uploads list also has a **Columns** menu in its toolbar to pick the columns shown. Both are kept in the browser
- TMDB link on the upload page: the film the tracker command went on with, read from Unit3Dup's `'TMDB ID'........ 238` line whether it found the film on its own or the id was typed in, else the rip's. Earlier releases get it from their kept output at start. `tmdbId` upload field
- Re-upload with the .torrent already made (issue #43): "Upload to the tracker again" after a tracker error that came after the hashing (HTTP 403, 404...) no longer waits for the other tracker uploads of the server. When the .torrent of the file is still in the uploader’s .torrent archive (in the folder of the tracker the earlier output says it was hashed for), the command reuses it without hashing the file again, so it goes into a second queue, of these re-uploads only, beside the server's one. The **Tracker** card and the toast say so; without the .torrent it is queued as before. After a restart the queued ones are checked again
- Local release (issue #37): with room on this machine, a file is released from the local qBittorrent instead of uploaded to a server. A client with **Local release** on (SSH login to the machine it runs on, the watch folder as that machine sees it, a release folder, release tag and tracker command such as `uploader -u {path}`) adds "Release locally…" to the menu and the **Tracker** card of an upload not on a server yet: its upload stops, the file is moved over SSH into `<release folder>/<name>/<name>.mkv` with the usual name dialog, then the tracker command uploads it and seeds it from that client, in tmux as on a server. The upload then counts as completed on the client ("qBittorrent (local)") and its source torrent is cleaned up as after an upload; that cleanup never takes the release's own torrent. **Test connection** also checks the SSH login, the folders, tmux and the command. `?local=1` on `/api/uploads/:id/release`, `localClientId` upload field, `localRelease`/`sshHost`/`sshPort`/`sshUsername`/`sshPassword`/`hostWatchDir`/`releaseDir`/`releaseTag`/`trackerCommand` client fields
- Unit3Dup forks: their .torrent archive is also looked for in the fork's own config folder (`~/ittup_config`: `ittup.json`, `torrent_archive_path`)
- Accent color: violet, red, blue, green or amber, from the palette button next to the theme toggle in the sidebar. It colors the dashboard, the logo and the browser tab icon, and is kept in the browser like the theme
- The source torrent's .torrent added by hand is kept: the **Source torrent** card downloads it (and offers "Replace .torrent…"), next to the tracker's .torrent in the **Tracker** card. Matched to another torrent later, it is dropped. `GET /api/uploads/:id/torrent/file`, `torrentFileName` upload field
- Source torrent by hand when it was not found: "Add .torrent…" in the **Source torrent** card now also shows for a source torrent not checked, not matched (`NO_MATCH`), to review or in error. The .torrent becomes the upload's source torrent (name, hash, tracker); still in a download client, it is left there to remove by hand, else it counts as removed
- The tracker's .torrent: once Unit3Dup uploads a file, its .torrent (the one it downloaded back from the tracker) is read from the Unit3Dup archive on the server and kept with its info hash; the **Tracker** card of the upload page shows the hash and the tracker and downloads the .torrent. `GET /api/uploads/:id/release/torrent`, `releaseTracker`/`releaseTorrentName`/`releaseTorrentPath`/`releaseTorrentHash` upload fields
- Add the .torrent by hand ("Add .torrent…" / "Replace .torrent…" in the **Tracker** card), when it is not in the Unit3Dup archive: kept once one of its files has the upload's size, its tracker read from its announce URL (host only). `PUT /api/uploads/:id/release/torrent`
- Link a release made before ("Link existing release" in the **Tracker** card, "Check on the server" once renamed): finds the file on the server by its exact size, its .torrent in the Unit3Dup archive, and reads its media info again there. `POST /api/uploads/:id/release/link`, `remoteFound` upload field
- The source torrent keeps its tracker (host only, never the passkey) with its hash once it is removed; the upload page shows both. `torrentTracker` upload field
- Source tracker by hand, for torrents removed before it was kept: "Add .torrent…" in the **Source torrent** card of an upload reads the tracker (and the hash, when unknown) from the source torrent's .torrent; the upload list's "Add source .torrents" button takes several at once, each going to the removed source torrents with its info hash. Only the tracker host is kept, never the file or its passkey. `POST /api/uploads/:id/torrent/file`, `POST /api/uploads/torrent-file`
- **Missing …** badge in the upload list, and a warning on the upload page, for what could not be found: the file on the server, the .torrent, the media info, the source torrent's hash, tracker or .torrent
- Rename and upload to the tracker, from the upload history ("Rename & upload to tracker…" in an upload's menu, or the **Tracker** card of its page): the file on the server is renamed as moverr.py does (`NAME.YEAR.{VERSION}.{HYBRID}.{REMUX}.RESOLUTION.{VU}.{DV}.{P#}.{HDR}.AUDIO.SUBS-TAG.mkv`, moved into `<release folder>/<name>/`) after a confirmation that shows the analysis, the extra-language warning, the questions (film name and year prefilled from the rip's TMDB match or the file name, version, REMUX, auto-HYBRID for Dolby Vision profile 8) and the result. Then the server's tracker command (`unit3dup -u {path}`) runs over SSH inside tmux, with its output live on the page. Unit3Dup's questions (TMDB id, duplicate found, trailer id) are recognised and answered from the page (Continue/Skip/Quit buttons for a duplicate), with a toast; the TMDB question is answered on its own with the rip's id; the outcome is read from the tracker's answer. Survives a dropped connection or a restart (followed again from tmux); one command at a time per server. Server settings: release folder, release tag, tracker command, and "After each upload: ask for the release name right away" (off by default). `/api/uploads/:id/release`, `remotePath`/`release*` upload fields, `releaseDir`/`releaseTag`/`trackerCommand`/`releaseAuto` server fields, `release-updated`/`release-output` WebSocket events; needs tmux and bash on the server
- Low disk space guard, per client ("Pause all torrents below (GB free)" in the client dialog, blank = off): when a disk of this machine (watch folder, downloads, database) drops below that, every torrent of the qBittorrent client is paused and tagged `wayfinderr-low-space`; with 10% more free space (at least 1 GB) only those are resumed. Checked every 30 seconds; torrents started meanwhile are paused again. The client card shows the pause, a toast says when it happens. `minFreeGB`/`spacePausedAt`/`spaceMessage` client fields, `client-updated` WebSocket event
- Torrent cleanup while uploading: the upload page shows the source torrent card during the upload too, with "Find torrent" and "Remove torrent now". Removal is by hand only until the upload completes (a match is only suggested, `REVIEW`); the confirmation warns when the client deletes the downloaded files. `POST /api/uploads/:id/torrent/check` accepts uploads in progress
- Rip again: a film already ripped is ripped again from its disc, while that is still in the downloads, with the current settings (same film and title): the rip's menu → "Rip again…". The earlier file in the watch folder is deleted, the new one keeps its name and its upload replaces the copy on the server; a joined film is ripped again from every disc. `POST /api/rips/:id/rip-again`, `canRipAgain` rip field
- Join discs: the discs of a film split over several discs ("Disc 1", "Disc 2") are joined by hand from a rip's menu ("Join discs…": tick the discs, set their order). Each disc is ripped as usual, with MakeMKV or without, and waits as `JOINING`; once every part is ripped mkvmerge appends them into one film in the watch folder, named after the film. Refused, with the reason, when the parts' tracks differ or the joined file comes out short; Retry joins again, Skip on a part skips the whole film. `POST /api/rips/join`, `joinId`/`joinPart` rip fields, `JOINING` rip status
- Rip exclusions: ignored folders, picked by browsing the downloads, are never searched (the torrent client's folder for the downloads in progress), and the rips listed from them are removed; "Downloads arrive complete" handles what appears in the downloads after a minute instead of `RIP_QUIET_MINUTES`. `folders`/`arriveComplete` in `PUT /api/rips/exclusions`, `GET /api/rips/folders`
- Rip without MakeMKV: when MakeMKV fails (crash, expired key, runner offline), "Rip without MakeMKV" in a rip's menu rips the disc in the backend: Blu-ray folders with mkvmerge on the film's playlist (languages from CLIPINF, chapters from the playlist), Blu-ray ISOs extracted with 7-Zip first, DVDs (folder or ISO) with ffmpeg's dvdvideo input. Titles read without MakeMKV, same track choice (Italian first and default, plus the original language), missing or cut clips and short results fail with the reason. `engine` rip field, `POST /api/rips/:id/remux`, `status.remux` in `GET /api/rips`, `MKVMERGE_PATH`/`SEVENZIP_PATH`/`FFMPEG_PATH`/`FFPROBE_PATH`; mkvtoolnix and 7-Zip in the backend image
- Torrent cleanup, **Clients** page: qBittorrent WebUI clients (login, API key or auth bypass; category filter; automatic or suggest-only removal; keep or delete the downloaded files) with a connection test. Once an upload completes, its source torrent is removed: found exactly for a rip of the downloads folder (the torrent holding that download), otherwise by name, the MKV file and folder names against each finished torrent's name, folder and, with `TMDB_API_KEY`, every TMDB title of its film (translations, alternative titles), so Italian disc names match English release names. Automatic only for a certain, unambiguous match, 5 minutes after the upload and once no rip or upload of the same download is still running; otherwise the upload page shows the suggested torrent and a "Remove torrent now" button. `torrentStatus`/`torrentHash`/... upload fields, `/api/clients`, `POST /api/uploads/:id/torrent/check|remove`, `torrent-updated` WebSocket event; `host.docker.internal` mapped in Docker Compose
- Rips page: remove skipped rips from the list, one at a time ("Remove from list" in its menu) or all at once ("Clear skipped" in the Skipped tab); they stay known (`hidden` rip field), so the downloads scan doesn't list them again. `DELETE /api/rips/:id`, `POST /api/rips/clear-skipped`
- RAR archives in the downloads (`.rar`, `.partN.rar`, `.rNN` volumes) are listed once downloaded and, when they hold one film, unpacked with unrar on the disk with more free space left afterwards, the downloads one or the watch folder one (a disc next to the watch folder counts twice, for its rip): a disc inside is ripped, an `.mkv` is named like a rip and uploaded (from the downloads disk directly, deleted once on the server). `UNPACKING` rip status, `contentType`/`contentPath`/`unpackBytes`/`unpackedTo` rip fields, `status.unpack` in `GET /api/rips`, `UNRAR_PATH`; unrar in the backend image; the backend mounts `<downloads>/.wayfinderr` writable. Archives already in the downloads are listed as skipped
- The MakeMKV runner reads discs from the work folder too (`root=work` in a job): update the `wayfinderr-makemkv` image with the backend
- "This machine" card: the downloads disk too, with ripping on
- Login: one account created on a setup screen with a one-time setup code from the backend log (or `WAYFINDERR_SETUP_CODE`); scrypt password hashes; 30-day sessions in an HttpOnly cookie
- Account menu: change password (signs out other devices), sign out, sign out everywhere
- Failed login limit: 5 per 15 minutes per client
- `node dist/cli.js reset-auth` (`npm run reset-auth`) for a forgotten password
- Dashboard "This machine" card: free/used space of the disks holding the watch folder and the database, one bar per disk when they are on different filesystems (with device, filesystem type and network/host-share detection)
- "This machine" card: refresh button to recheck the disk space right away (it is otherwise refreshed every minute)
- `GET /api/system/disks` endpoint
- Rip exclusions, edited from the Rips page: discs whose path in the downloads contains a rule (`*` wildcard, case-insensitive) are skipped instead of ripped; `PUT /api/rips/exclusions`
- Automatic ripping of film discs (ISO, BDMV, VIDEO_TS) from the downloads folder: `RIP_*` and `TMDB_*` variables, Rips page, `wayfinderr-makemkv` image (jlesage/makemkv plus the rip runner)
- `DELETE_AFTER_UPLOAD`: delete the local file once it is on the server
- Stop a queued or running upload (`POST /api/uploads/:id/cancel`, `CANCELLED` status, `upload-cancelled` WebSocket event, Stop button): the partial file on the server is deleted
- The watch folder, subfolders included, is also rescanned every 30 seconds for files the watcher misses
- Docker images for linux/arm64 too

### Changed
- Rips page: the list takes the whole width and the height left under the setup, scrolling under its header
- Upload list: the progress bar without the percentage
- New logo, a glass pyramid with a glowing core inspired by the Star Wars wayfinder: in the sidebar, on the login screen, as the browser tab icon and in the README. In five colors (violet, red, blue, green, amber: `docs/assets/logo-<color>.svg|png`, written by `scripts/logos.mjs`)
- Renamed uploads show their release name in the list and on their page (the uploaded name below it); the search matches the file and release names, the torrent names and the hashes
- "Read media info again" (and the upload page's automatic probe) reads the copy on the server when the local file is gone
- Torrent cleanup removes a torrent without asking only when it is 100% the one: the rip's download, or a name match on the very same title with the same year in both names and no other torrent matching. Titles spelled differently (score 95), names without a year and runner-up matches now wait for "Remove torrent now"
- Backend image on Node 22 and Alpine 3.24 (`node:22-alpine3.24`): Node 20 is end of life, and Alpine 3.24's ffmpeg reads DVDs
- The browser only talks to the frontend, which proxies `/api`, `/health` and the `/ws` WebSocket to the backend; the backend port is no longer published. `BACKEND_URL` (frontend build arg, default `http://wayfinderr-backend:3001`) replaces `NEXT_PUBLIC_API_URL`
- WebSocket only on `/ws` (session cookie required, same site only)
- `/api/servers` returns `hasApiToken` instead of the API token; a blank token on edit keeps the saved one
- Unsafe cross-site requests are refused (403 `cross_site_request`); error responses use fixed messages
- Uploads keep 64 SFTP writes of 32 KiB in flight, like OpenSSH: no longer capped at chunk size / round trip time (~2 MiB/s)

### Fixed
- Upload list: the horizontal scrollbar was below the last row, out of sight with many uploads; the table now scrolls both ways under a header that stays on top, and the scrollbars are visible in the dark theme
- The tracker's .torrent was not found in the Unit3Dup archive: Unit3Dup names it after the file without its extension (`<name>.torrent`, not `<name>.mkv.torrent`). It is now looked for under the file name with and without the extension and the folder name, and a .torrent of the whole folder counts too
- Linking a release showed "Uploaded to the tracker" as well as "Release linked"
- An upload no longer hangs forever when the SSH connection drops: the attempt fails and is retried
- An upload fails (and is retried) when the local file changed while it was sent
- A rip never takes the name of a file uploaded before: with `DELETE_AFTER_UPLOAD` it would have replaced that film on the server
- Unfinished uploads are resumed once after a restart (PENDING ones were queued twice)
- Rips waiting for their film are looked up on TMDB again when the backend starts (retried after 10 minutes when TMDB does not answer): after an update, or a TMDB key added later, the ones now identified go on by themselves with their scan, without a rescan, or wait only for the title; the others get an up-to-date reason. A Skip or a choice made meanwhile is never overwritten
- TMDB match: apostrophe look-alikes (′ ＇ ʼ ‛...) and ordinal signs (º ª) in TMDB titles, ordinals and "$" spelled out or left out (`La 25a ora` and `La 25 ora` for *La 25ª ora*, `Cash` for *Ca$h*), the release year first and then the same words over the same letters ("I.T." is not "It"; it asks when the two disagree), the film found past the first ten search results
- Release names: tags joined by signs (`[ITA-ENG]`, `ITA/ENG`, `[SUB-ITA]`, `-ITA-`, `Director’s Cut`), dashes left at the end and brackets glued to words (`La Città Sommersa(2019)[BDRip]`) and years between dashes (`-2019-`) no longer end up in the title or hide the year
- `docs/DEPLOYMENT.md` update steps: `docker compose pull`, since `docker-compose build` builds nothing with the published images; `--profile makemkv` for the MakeMKV image
- The TMDB match ignores every sign and space in the title, however the download name writes it: apostrophes and a possessive 's with or without the s ("Bridget.Jones.Baby" is *Bridget Jones's Baby*), `&`/`+` as "and", "e" or left out, hyphens, dots, colons, superscripts ("Alien 3" is *Alien³*)

## [1.0.0] - 2026-10-04

### Added - Phase 1: Backend Foundation
- Express.js API server with TypeScript
- Chokidar file watcher for MKV detection
- FFprobe media information extraction
- Prisma ORM with SQLite database
- Database schema for Servers and Uploads
- Pino logger with development/production modes

### Added - Phase 2: Core Features
- Ultra.cc API integration for server space monitoring
- SSH/SCP file transfer with ssh2 library
- Job queue with p-queue for concurrency control (max 2 global, max 1 per server)
- Automatic retry logic with exponential/linear backoff (max 3 attempts)
- WebSocket real-time progress updates
- Server space caching (60-second TTL)
- Italian media verification (audio/subtitle detection)

### Added - Phase 3: Frontend UI
- Next.js 14 frontend with React
- Zustand state management
- WebSocket integration for real-time updates
- Dashboard page with stats and current upload
- Upload history page with filtering
- Upload detail page with retry functionality
- Server management page with CRUD operations
- Modal forms for server configuration
- Responsive dark theme with Tailwind CSS
- API client utilities for backend communication

### Added - Phase 3: Enhancements
- ServerForm component for add/edit operations
- Modal component for dialogs
- API utilities (servers, uploads, space)
- Error handling and loading states
- Retry mechanism for failed uploads
- Complete documentation

### Added - Project Setup
- Comprehensive README.md
- Docker & Docker Compose configuration
- Multiple Dockerfile for multi-stage builds
- Helper scripts (start.sh, stop.sh, setup.sh)
- .gitignore and .env.example
- MIT License
- Contributing guidelines

### Added - Documentation
- QUICK-START.md - 5-minute setup guide
- SETUP.md - Detailed installation
- ARCHITECTURE.md - System design
- API.md - REST API documentation
- TESTING.md - Testing procedures
- DEPLOYMENT.md - Production deployment
- TROUBLESHOOTING.md - Common issues
- CONTRIBUTING.md - Contribution guidelines
- This CHANGELOG.md

## Future Releases

### [1.1.0] - Planned
- [x] User authentication (username/password, see Unreleased)
- [ ] Email/webhook notifications
- [ ] Advanced analytics and charts
- [ ] Multi-language support (i18n)
- [ ] Server health indicators
- [ ] Upload preview functionality
- [ ] Scheduled uploads
- [ ] Database migration to PostgreSQL

### [1.2.0] - Planned
- [ ] Kubernetes deployment
- [ ] Helm charts
- [ ] CI/CD pipeline (GitHub Actions)
- [ ] Automated tests (Jest/Playwright)
- [ ] API rate limiting
- [ ] Database encryption
- [ ] Log aggregation integration

### [2.0.0] - Planned
- [ ] Horizontal scaling support
- [ ] Multi-node deployment
- [ ] Admin dashboard
- [ ] User roles and permissions
- [ ] API v2 with versioning
- [ ] Mobile app support
- [ ] Webhook integrations

## Version History

### v1.0.0
**Release Date:** October 4, 2026

Complete implementation of core functionality:
- Automated MKV detection and upload
- Intelligent server selection
- Real-time web dashboard
- Full API and WebSocket support
- Production-ready Docker setup

**What's Included:**
- Backend (Express, Prisma, TypeScript)
- Frontend (Next.js, React, Zustand)
- Database (SQLite with migrations)
- Docker Compose orchestration
- Comprehensive documentation

**Known Limitations:**
- No authentication layer
- SQLite limited to ~100k records
- Single-process deployment
- No horizontal scaling

## Contributing

When adding changes:

1. Update version number in `package.json` files
2. Add entry to this CHANGELOG.md
3. Follow commit message conventions
4. Update documentation if needed

## Versioning

This project follows [Semantic Versioning](https://semver.org/):
- MAJOR.MINOR.PATCH
- MAJOR: Breaking changes
- MINOR: New features (backward compatible)
- PATCH: Bug fixes

## Release Process

1. Update version in package.json files
2. Update CHANGELOG.md with changes
3. Commit with message: "release: v1.x.x"
4. Create git tag: `git tag v1.x.x`
5. Push tag: `git push origin v1.x.x`
6. Create release on GitHub

---

For detailed information about releases, see GitHub Releases.
