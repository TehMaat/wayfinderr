# Development

[Italiano](../it/development.md)

How to work on Wayfinderr: run it from source, test it, and keep the documentation and the
screenshots in step with the code. The rules for pull requests are in
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## Run from source

Node.js 20.19+ and ffmpeg/ffprobe on the `PATH`.

```bash
cd backend
cp .env.example .env        # WATCH_DIR: any folder to watch
npm install
npm run db:deploy
npm run dev                 # http://localhost:3001, restarts on changes

cd frontend                 # second terminal
npm install
npm run dev                 # http://localhost:3000
```

A change to `backend/prisma/schema.prisma` needs a migration: `npm run prisma:migrate` (from
`backend/`) creates it in `prisma/migrations`. Commit it with the change.

## Checks

```bash
cd backend
npm run typecheck
npm test                    # node:test, the *.test.ts files next to the services

cd frontend
npx tsc --noEmit
npm test                    # node:test, the built-in HTTPS (https/https.test.js)
npm run build
```

The [`Tests`](../../.github/workflows/test.yml) workflow runs the types and the tests of the backend
and of the frontend on every pull request and on `main`, with the Node version of the images and with
`ffmpeg`: without it the tests on real files are skipped. The build is done by the `Docker images` workflow.

`npm start` runs `server.js`: `next start`, plus the [built-in HTTPS](deployment.md#built-in-https)
when `HTTPS_DOMAIN` is set. To try it locally, with a self-signed
certificate for a made-up name (the app's port then speaks HTTPS):

```bash
cd frontend
mkdir -p certs
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 \
  -subj /CN=wayfinderr.example.com -addext subjectAltName=DNS:wayfinderr.example.com \
  -keyout certs/privkey.pem -out certs/fullchain.pem
npm run build
HTTPS_DOMAIN=wayfinderr.example.com PORT=8443 npm start
curl --resolve wayfinderr.example.com:8443:127.0.0.1 --cacert certs/fullchain.pem \
  https://wayfinderr.example.com:8443/health
```

`frontend/certs` is ignored by git and by the Docker build.

The [`Docker images`](../../.github/workflows/docker-publish.yml) workflow builds the three images on
every pull request to `main`.

The [`Windows installer`](../../.github/workflows/windows-installer.yml) workflow builds
`Wayfinderr-Setup.exe` with `windows/build.ps1` when `windows/`, the backend or the frontend change,
then installs, updates and uninstalls it on a clean Windows (`windows/test-installer.ps1`). The versions
and the checksums of the programs in it, Dyadrr included, are in `windows/components.json`. On a release
tag it is attached to the release.

## Documentation and screenshots

**Every change updates the documentation and the screenshots it touches, in the same pull
request.** A pull request that changes what the user sees or does is not done until:

- the pages in `docs/en/` and `docs/it/` (and the two READMEs) that describe it say what the code
  now does, in English and Italian: a new or changed setting in [Configuration](configuration.md),
  `.env.example` and the compose file; a new or changed endpoint in [API](api.md); a feature or
  behavior in the [User guide](usage.md); a new service or module in
  [Architecture](architecture.md) (and its diagram); a fix worth knowing in
  [Troubleshooting](troubleshooting.md);
- the screenshots are taken again when the UI changed (below), and a new page or dialog gets its
  own shot in `scripts/screenshots/shots.mjs` and its place in the docs;
- [CHANGELOG.md](../../CHANGELOG.md) has the change under `## [Unreleased]`.

Names in the docs, the screenshots and the demo data are made up: never real films, torrents,
release groups or trackers (`example.invalid` hosts, invented titles).

### Screenshots

`docs/img/screenshot/<lang>/<name>-<theme>.png` (`en` or `it`, `dark` or `light`) are taken from the real app, filled with made-up data:

```bash
node scripts/screenshots/run.mjs              # all of them
node scripts/screenshots/run.mjs rips         # only the ones whose name contains "rips"
```

It needs the backend and frontend dependencies installed and Playwright with Chromium
(`npm i -g playwright && npx playwright install chromium`, or the Chromium already on the machine).
It then:

1. creates a throwaway database in a temporary folder, migrates it and fills it with
   [`seed.ts`](../../scripts/screenshots/seed.ts) (servers, uploads, rips, clients, merge pairs);
2. starts the backend and a production build of the frontend (in `frontend/.next-screenshots`,
   removed at the end) on free ports;
3. signs in with Chromium (1440×900, dark theme unless a shot says otherwise) and saves every page
   listed in [`shots.mjs`](../../scripts/screenshots/shots.mjs).

What only a live setup has (server space, the disks of the machine, an upload or rip running, the
MakeMKV and Dyadrr runners online) comes from [`fixtures.mjs`](../../scripts/screenshots/fixtures.mjs).
When the API changes shape, update the seed and the fixtures with it; look at every PNG before
committing it.

### Diagrams

The diagrams are Mermaid sources in `docs/diagrams/<name>.<lang>.mmd`, one per language (no ASCII
art in the docs). `node scripts/docs-diagrams.mjs` draws the changed ones into
`docs/img/diagrams/<name>.<lang>-light.svg` and `-dark.svg` (it needs a Chromium: Puppeteer's, or
`CHROME_PATH`); `--check` only tells whether an SVG is older than its source. The pages show them
with `<picture>`, the dark one for the dark theme. Change the source in both languages when the
flow or the architecture changes.

## Translations

The interface is in English and Italian (#120). Every visible text goes through a function of
[`frontend/lib/i18n.ts`](../../frontend/lib/i18n.ts): `t('English text')`, with `{name}` placeholders
(`t('Moved on {name}', { name })`), and `tn(n, '{n} disc', '{n} discs')` for singular and plural.
Dates and numbers use `locale()`. The English text is the key: the Italian translation lives in
[`frontend/lib/i18n/it.ts`](../../frontend/lib/i18n/it.ts). The language is the one chosen at the
bottom of the sidebar (kept in the browser, `wayfinderr-lang`), else the browser's; choosing another
one reloads the page.

The messages of the backend stay in English in its code and are translated in the browser by
`tr()`: the API client (`frontend/lib/api.ts`) translates the `error`, `message`, `reason` and
`…Message` fields of every response, and the WebSocket events do the same.
[`frontend/scripts/server-messages.mjs`](../../frontend/scripts/server-messages.mjs) finds them in
`backend/src` with their values as `{a}`, `{b}`…. `npm test` in `frontend` runs
`scripts/i18n-check.mjs`, which fails if a text of the interface or a message of the backend has no
Italian translation, or if the placeholders differ.

## Versioning

Every pull request that changes Wayfinderr raises the version in `VERSION`, `backend/package.json`
and `frontend/package.json`: see [CONTRIBUTING.md](../../CONTRIBUTING.md#versioning).

## Branches

The **Standard** workflow (`.github/workflows/standard.yml`), shared by all the maintainer's
projects through [TehMaat/unified-docs](https://github.com/TehMaat/unified-docs), deletes:

- the branch of a pull request as soon as it is merged (unless it got new commits after);
- every Monday: branches already in `main`, branches whose pull request was closed without merging
  more than 14 days ago, and work branches (`claude/`, `feature/`, `fix/`, `docs/`, `chore/`,
  `standard/`) with no pull request and no commit for 30 days.

It never deletes the default branch, protected branches, branches with an open pull request or a
commit in the last 7 days, or `keep/…` branches. Run it by hand from **Actions** → **Standard** →
**Run workflow**: by default the branch cleanup only lists what it would delete (*dry run*). The
same workflow checks the shared files, keeps the issue labels in sync and opens a pull request when
a new version of the standard is out. Dependabot opens a pull request a month to update the
dependencies (`.github/dependabot.yml`).
