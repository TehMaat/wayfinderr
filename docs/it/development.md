# Sviluppo

[English](../en/development.md)

Come si lavora su Wayfinderr: avviarlo dal sorgente, provarlo, e tenere documentazione e screenshot
al passo con il codice. Le regole delle pull request sono in
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## Avvio dal sorgente

Node.js 20.19+ e ffmpeg/ffprobe nel `PATH`.

```bash
cd backend
cp .env.example .env        # WATCH_DIR: una cartella qualsiasi da osservare
npm install
npm run db:deploy
npm run dev                 # http://localhost:3001, si riavvia a ogni modifica

cd frontend                 # secondo terminale
npm install
npm run dev                 # http://localhost:3000
```

Una modifica a `backend/prisma/schema.prisma` vuole una migrazione: `npm run prisma:migrate` (da
`backend/`) la crea in `prisma/migrations`. Si committa insieme alla modifica.

## Controlli

```bash
cd backend
npm run typecheck
npm test                    # node:test, i file *.test.ts accanto ai servizi

cd frontend
npx tsc --noEmit
npm test                    # node:test, l'HTTPS integrato (https/https.test.js)
npm run build
```

Il workflow [`Tests`](../../.github/workflows/test.yml) esegue i tipi e i test del backend e del
frontend a ogni pull request e su `main`, con la versione di Node delle immagini e con `ffmpeg`:
senza, i test sui file veri vengono saltati. La build la fa il workflow `Docker images`.

`npm start` lancia `server.js`: `next start`, più l'[HTTPS integrato](deployment.md#https-integrato)
quando `HTTPS_DOMAIN` è impostata. Per provarlo in locale, con un certificato autofirmato per un
nome inventato (la porta dell'app parla allora HTTPS):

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

`frontend/certs` è ignorata da git e dalla build Docker.

Il workflow [`Docker images`](../../.github/workflows/docker-publish.yml) costruisce le tre immagini a
ogni pull request verso `main`.

Il workflow [`Windows installer`](../../.github/workflows/windows-installer.yml) costruisce
`Wayfinderr-Setup.exe` con `windows/build.ps1` quando cambiano `windows/`, il backend o il frontend, poi lo
installa, lo aggiorna e lo disinstalla su un Windows pulito (`windows/test-installer.ps1`). Versioni e
impronte dei programmi che contiene, Dyadrr compreso, sono in `windows/components.json`. Sul tag di una
release lo allega alla release.

## Documentazione e screenshot

**Ogni modifica aggiorna, nella stessa pull request, la documentazione e gli screenshot che tocca.**
Una pull request che cambia quello che l'utente vede o fa non è finita finché:

- le pagine di `docs/en/` e `docs/it/` (e i due README) che ne parlano dicono quello che il codice
  fa adesso, in inglese e in italiano: un'impostazione nuova o cambiata in
  [Configurazione](configuration.md), `.env.example` e il compose; un endpoint nuovo o cambiato in
  [API](api.md); una funzione o un comportamento nella [Guida all'uso](usage.md); un servizio o un
  modulo nuovo in [Architettura](architecture.md) (e nel suo diagramma); una correzione utile da
  sapere in [Problemi comuni](troubleshooting.md);
- gli screenshot sono rifatti se l'interfaccia è cambiata (sotto), e una pagina o un dialogo nuovo
  ha il suo scatto in `scripts/screenshots/shots.mjs` e il suo posto nelle docs;
- [CHANGELOG.md](../../CHANGELOG.md) ha la modifica sotto `## [Unreleased]`, in inglese.

I nomi nelle docs, negli screenshot e nei dati demo sono inventati: mai film, torrent, gruppi di
release o tracker veri (host `example.invalid`, titoli di fantasia).

### Screenshot

`docs/img/screenshot/<lingua>/<nome>-<tema>.png` (`dark` o `light`) si prendono dall'app vera, riempita
di dati inventati:

```bash
node scripts/screenshots/run.mjs              # tutti
node scripts/screenshots/run.mjs rips         # solo quelli che hanno "rips" nel nome
```

Servono le dipendenze del backend e del frontend e Playwright con Chromium
(`npm i -g playwright && npx playwright install chromium`, o il Chromium già sulla macchina).
Lo script:

1. crea un database usa e getta in una cartella temporanea, lo migra e lo riempie con
   [`seed.ts`](../../scripts/screenshots/seed.ts) (server, caricamenti, rip, client, coppie da unire);
2. avvia il backend e una build di produzione del frontend (in `frontend/.next-screenshots`,
   tolta alla fine) su porte libere;
3. entra con Chromium (1440×900, tema scuro se lo scatto non dice altro) e salva ogni pagina
   elencata in [`shots.mjs`](../../scripts/screenshots/shots.mjs).

Quello che ha solo un'installazione vera (spazio dei server, dischi della macchina, un caricamento
o un rip in corso, i runner di MakeMKV e Dyadrr collegati) arriva da
[`fixtures.mjs`](../../scripts/screenshots/fixtures.mjs). Quando l'API cambia forma, si aggiornano
anche il seed e le fixture; ogni PNG si guarda prima di committarlo.

Lo script fa gli screenshot in tutte e due le lingue, in `docs/img/screenshot/en/` e `it/`
(`node scripts/screenshots/run.mjs '' it` per una sola), e preme i pulsanti con il loro nome nella
lingua dello scatto.

### Diagrammi

I diagrammi sono sorgenti Mermaid in `docs/diagrams/<nome>.<lingua>.mmd`, uno per lingua (mai
schemi ASCII nelle docs). `node scripts/docs-diagrams.mjs` disegna quelli cambiati in
`docs/img/diagrams/<nome>.<lingua>-light.svg` e `-dark.svg` (serve un Chromium: quello di
Puppeteer, oppure `CHROME_PATH`); `--check` dice solo se un SVG è più vecchio del suo sorgente. Le
pagine li mostrano con `<picture>`, quello scuro per il tema scuro. Quando cambiano il flusso o
l'architettura si cambia il sorgente nelle due lingue.

## Traduzioni

L'interfaccia è in inglese e in italiano (#120). Ogni testo visibile passa da una funzione di
[`frontend/lib/i18n.ts`](../../frontend/lib/i18n.ts): `t('testo inglese')`, con i segnaposto
`{nome}` (`t('Moved on {name}', { name })`), e `tn(n, '{n} disc', '{n} discs')` per singolare e
plurale. Date e numeri usano `locale()`. Il testo inglese fa da chiave: la traduzione italiana sta in
[`frontend/lib/i18n/it.ts`](../../frontend/lib/i18n/it.ts). La lingua è quella scelta in fondo alla
barra laterale (tenuta nel browser, `wayfinderr-lang`), altrimenti quella del browser; sceglierne
un'altra ricarica la pagina.

I messaggi del backend restano in inglese nel suo codice e si traducono nel browser con `tr()`: il
client dell'API (`frontend/lib/api.ts`) traduce i campi `error`, `message`, `reason` e `…Message` di
ogni risposta, e lo stesso fanno gli eventi del WebSocket.
[`frontend/scripts/server-messages.mjs`](../../frontend/scripts/server-messages.mjs) li trova in
`backend/src` con i loro valori come `{a}`, `{b}`…. `npm test` in `frontend` lancia
`scripts/i18n-check.mjs`, che fallisce se un testo dell'interfaccia o un messaggio del backend non
ha la traduzione italiana, o se i segnaposto non coincidono.

## Versioni

Ogni pull request che cambia Wayfinderr alza la versione in `VERSION`, `backend/package.json` e
`frontend/package.json`: vedi [CONTRIBUTING.md](../../CONTRIBUTING.md#versioning).

## Branch

Il workflow **Standard** (`.github/workflows/standard.yml`), comune a tutti i progetti del
maintainer tramite [TehMaat/unified-docs](https://github.com/TehMaat/unified-docs), cancella:

- il branch di una pull request appena viene unita (a meno che non abbia commit più recenti);
- ogni lunedì: i branch già in `main`, quelli la cui pull request è stata chiusa senza merge da più
  di 14 giorni, e i branch di lavoro (`claude/`, `feature/`, `fix/`, `docs/`, `chore/`,
  `standard/`) senza pull request e senza commit da 30 giorni.

Non cancella mai il branch predefinito, i branch protetti, quelli con una pull request aperta o un
commit negli ultimi 7 giorni, né i branch `keep/…`. Si lancia a mano da **Azioni** → **Standard** →
**Run workflow**: di base la pulizia dei branch elenca soltanto cosa cancellerebbe (*dry run*). Lo
stesso workflow controlla i file comuni, tiene allineate le etichette delle issue e apre una pull
request quando esce una versione nuova dello standard. Dependabot apre una pull request al mese per
aggiornare le dipendenze (`.github/dependabot.yml`).
