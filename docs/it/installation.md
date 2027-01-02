# Installazione

[English](../en/installation.md)

Quattro modi di avviare Wayfinderr. Scegline uno, poi [crea l'account](#creare-laccount)
e [aggiungi i server](#aggiungere-i-server).

| Modo | Per | Compila qualcosa? |
|---|---|---|
| [A. Docker Compose, immagini pronte](#a-docker-compose-immagini-pronte) | un server Linux o un NAS, Docker Desktop | no: immagini da `ghcr.io` |
| [B. Docker Compose, dal sorgente](#b-docker-compose-dal-sorgente) | modifiche tue, un'architettura senza immagini | sì, in locale |
| [C. In locale, senza Docker](#c-in-locale-senza-docker) | lo sviluppo, un PC senza Docker | solo `npm` |
| [D. Windows, con l'installatore](#d-windows-con-linstallatore) | un PC o un server Windows | no |

Ogni impostazione è in [Configurazione](configuration.md). Per pubblicarlo su un dominio con
HTTPS, integrato nel frontend o dietro un reverse proxy, vedi [Messa in servizio](deployment.md#https-integrato).

## Requisiti

- **Server di destinazione** raggiungibili via SSH/SFTP: slot Ultra.cc, altre seedbox (Whatbox,
  Feral…) o un server SSH qualsiasi (VPS, NAS, una macchina della LAN). Una password o una chiave
  SSH per ciascuno.
- **Docker** con Compose v2 (modi A e B), oppure **Node.js 20.19+** e **ffmpeg/ffprobe** nel `PATH`
  (modo C).
- Un browser recente: Chrome o Edge 111, Firefox 128, Safari 16.4, o più nuovi.
- Facoltativi: **MakeMKV** (una chiave di registrazione, o la chiave gratuita `BETA`) per il rip dei
  dischi, **qBittorrent** con la sua WebUI per la pulizia dei torrent, una chiave API di **TMDB**
  per dare un nome ai rip, **Dyadrr** per unire due rip di un film.

## A. Docker Compose, immagini pronte

Le immagini le costruisce GitHub Actions per `linux/amd64` e `linux/arm64` (Raspberry Pi 4/5, NAS
ARM) e le pubblica su `ghcr.io` (vedi [Immagini Docker](#immagini-docker)).

```bash
git clone https://github.com/TehMaat/wayfinderr.git
cd wayfinderr
cp .env.example .env
```

Modifica `.env`: almeno `DATA_DIR`, la cartella che contiene i download e i film. Lì dentro
Wayfinderr usa queste cartelle, e crea quelle che mancano; i nomi si cambiano in **Impostazioni** →
*Cartelle*:

```
DATA_DIR/
├── downloads/    full disc e archivi RAR, dal client torrent
├── rip/          gli .mkv fatti dai dischi: la cartella osservata
├── webdl/        i film e gli episodi WEB-DL
├── merge/        i film uniti da Dyadrr
├── seeding/      i film pubblicati su questa macchina
└── .wayfinderr/  lavori e file temporanei (sempre questo nome)
```

Devono stare tutte sullo stesso disco. Su Windows/macOS (Docker Desktop) o su una condivisione di
rete imposta anche `WATCH_USE_POLLING=true`: da lì gli eventi sui file non arrivano al container.

```bash
docker compose pull
docker compose up -d
docker compose logs -f wayfinderr-backend
```

Apri http://localhost:3000, o `http://<ip-dell-host>:3000` dalla LAN. Il browser parla solo con il
frontend, che inoltra `/api`, `/health` e il WebSocket `/ws` al backend sulla rete del compose; il
backend non pubblica nessuna porta. Le migrazioni partono da sole a ogni avvio.

I dati (server, cronologia, account, log) stanno nel volume `wayfinderr-data` e restano dopo gli
aggiornamenti. `./scripts/setup.sh`, `./scripts/start.sh` e `./scripts/stop.sh` lanciano gli stessi
comandi.

### Servizi facoltativi

| Profilo | Servizio | Si avvia con | Cosa fa |
|---|---|---|---|
| `makemkv` | `makemkv` | `docker compose --profile makemkv up -d` | MakeMKV ([jlesage/makemkv](https://github.com/jlesage/docker-makemkv), interfaccia web sulla porta 5800) più il runner dei [rip automatici](usage.md#rip-automatico) |
| `merge` | `dyadrr` | `docker compose --profile merge up -d` | [Dyadrr](https://github.com/TehMaat/dyadrr), per [unire](usage.md#merge-con-dyadrr) due rip di un film |
| `ittup` | `ittup` | `docker compose --profile ittup up -d` | [ITTUP](https://pypi.org/project/ittup/), per [pubblicare i film su questa macchina](#pubblicazione-locale-con-ittup) |

Oppure imposta `COMPOSE_PROFILES=makemkv,merge,ittup` in `.env` (quelli che vuoi), e basta `docker
compose up -d` per avviare anche loro. Per fare il rip di un disco fisico con il container di MakeMKV (host Linux con
un lettore ottico), togli il commento alla sezione `devices` del servizio `makemkv`. Imposta i suoi
`USER_ID`/`GROUP_ID` sul proprietario di `DATA_DIR`. Per i rip che avvii a mano nell'interfaccia di
MakeMKV, lì scegli `/data/rip` come cartella di uscita: `/output` non è più una cartella dell'host.

### Pubblicazione locale con ITTUP

Per caricare i film sul tracker e tenerli in seeding da questa macchina, senza SSH:

1. Imposta `DATA_DIR`: con un compose di prima della 0.93.0, prima [passa a quella](#una-cartella-per-tutto).
2. Avvia il container: `docker compose --profile ittup up -d`.
3. Monta `DATA_DIR` in qBittorrent in `/data`, il percorso che hanno Wayfinderr e ITTUP: ITTUP dice a
   qBittorrent dov'è il file, e qBittorrent lo cerca lì. Nel compose di qBittorrent:

   ```yaml
   volumes:
     - /mnt/data:/data   # la DATA_DIR di Wayfinderr
   ```

   Con qBittorrent installato sull'host Linux basta un link: `sudo ln -s /mnt/data /data`.
4. Imposta le sue chiavi in **Impostazioni** → *Pubblicazione locale*, e accendila nel client
   ([Guida all'uso](usage.md#con-ittup)).

Le sue chiavi e i suoi .torrent stanno nel volume `ittup-config`.

### Aggiornare

```bash
docker compose pull
docker compose up -d
```

(con `--profile …` in tutti e due i comandi per i servizi facoltativi, se `COMPOSE_PROFILES` non è
impostata). Per restare su una versione, metti `WAYFINDERR_TAG=0.32.1` in `.env` invece di `latest`.

### Una cartella per tutto

Dalla 0.93.0 il compose monta una sola cartella, `DATA_DIR`, invece di quattro (`MAKEMKV_OUTPUT_DIR`,
`SERIES_DIR`, `DOWNLOADS_DIR`, `SEEDING_DIR`). Il tuo compose di prima funziona ancora: passa quando
vuoi. Con quello nuovo e senza `DATA_DIR`, Compose si ferma e lo dice, e non parte niente.

1. Le tue cartelle devono stare sullo stesso disco, sotto una cartella comune: `/mnt/data/MakeMKV` e
   `/mnt/data/torrents` hanno `/mnt/data`. Se non è così, prima spostale lì.
2. Lascia finire i rip, i merge e i caricamenti in corso, e fai una copia del volume `wayfinderr-data`.
3. Prendi il nuovo `docker-compose.yml`, metti `DATA_DIR=/mnt/data` in `.env`, e Dyadrr 0.44.0 o più
   nuovo se lo usi. Poi `docker compose pull` e `docker compose up -d`, con i tuoi profili.
4. Apri **Impostazioni** → *Cartelle*, indica dov'è ogni cartella (`MakeMKV`, `torrents`…) e conferma.
   Fino ad allora è tutto fermo: niente rip, merge o caricamenti.

I caricamenti, i rip e le coppie già in Wayfinderr seguono le cartelle. Un percorso salvato che non era
in nessuna resta com'è, e il log dice quanti sono. La cartella `.wayfinderr` rimasta nella cartella
osservata e nei download si può cancellare quando non c'è niente in estrazione. Per tornare indietro
rimetti il compose di prima: tornano anche i percorsi.

Con la 0.94.0 i film che unisce Dyadrr vanno in una cartella tutta loro, `merge`. Un'installazione già su
`DATA_DIR` la riceve al primo avvio, senza niente da confermare (`merge-2` se il nome è preso); i film
uniti prima restano con i rip, e così un film WEB-DL che è già lì. Prima di tornare al compose di prima
sposta quello che c'è in `merge` nella cartella dei rip: lì non ha un mount suo.

I download e i film in seeding non sono più montati in sola lettura, perché il compose non ne conosce i
nomi: è Wayfinderr che si rifiuta di modificarci o cancellarci qualcosa.

## B. Docker Compose, dal sorgente

Come A, ma le immagini si costruiscono su questa macchina:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Per raggiungere il backend a un indirizzo diverso da `http://wayfinderr-backend:3001`, l'immagine
del frontend vuole l'argomento di build `BACKEND_URL` (viene compilato dentro):

```bash
docker build --build-arg BACKEND_URL=http://my-backend:3001 -t wayfinderr-frontend:local ./frontend
```

## C. In locale, senza Docker

Per chi lavora sul codice (su Windows c'è [l'installatore](#d-windows-con-linstallatore)). Requisiti: [Node.js 20.19+](https://nodejs.org)
e ffmpeg/ffprobe nel `PATH`.

```bash
# 1. Backend
cd backend
cp .env.example .env        # poi imposta DATA_DIR, o WATCH_DIR sulla cartella di uscita di MakeMKV
npm install
npm run db:deploy           # crea il database SQLite
npm run dev                 # API su http://localhost:3001

# 2. Frontend (secondo terminale)
cd frontend
npm install
npm run dev                 # http://localhost:3000
```

Apri http://localhost:3000. Il frontend inoltra `/api`, `/health` e `/ws` al backend su
`http://localhost:3001`; per un altro indirizzo imposta `BACKEND_URL` in `frontend/.env` (vedi
`frontend/.env.example`).

Per un'installazione sempre accesa usa `npm run build && npm start` nelle due cartelle invece di
`npm run dev`. `BACKEND_URL` viene compilato da `npm run build`: dopo averlo cambiato, rifai la
build. Dopo un aggiornamento (`git pull`), lancia `npm install`, `npm run db:deploy` (backend) e di
nuovo la build.

Gli strumenti facoltativi qui non sono inclusi: installa `unrar` per gli archivi RAR, MKVToolNix,
7-Zip e ffmpeg 7+ per il rip senza MakeMKV, oppure indica dove stanno con `UNRAR_PATH`,
`MKVMERGE_PATH`, `SEVENZIP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH` ([Configurazione](configuration.md#strumenti)).

## D. Windows, con l'installatore

Per Windows 11 (o Windows Server 2022 e successivi) a 64 bit, senza Docker, git o terminale.

1. Scarica `Wayfinderr-Setup.exe` dall'[ultima release](https://github.com/TehMaat/wayfinderr/releases/latest)
   e aprilo. Non è firmato: se Windows dice «PC protetto da Windows», scegli **Ulteriori informazioni**
   → **Esegui comunque**.
2. Scegli la cartella dei film, sul disco con più spazio libero. Dentro ci vanno le cartelle dei
   download, dei rip, dei WEB-DL e dei film uniti; i nomi si cambiano in **Impostazioni** → *Cartelle*.
3. Alla fine l'installatore mostra il codice di configurazione e apre http://localhost:3000:
   [crea l'account](#creare-laccount).

4. Per il rip dei dischi installa [MakeMKV](https://www.makemkv.com/download/) (prima o dopo, è uguale) e
   scrivi la sua chiave e quella di TMDB in **Impostazioni** → *Rip*. MakeMKV non è incluso perché è
   proprietario.

Installa anche Dyadrr, ffmpeg, MKVToolNix, 7-Zip e unrar, usati solo da Wayfinderr.

- **Parte con Windows**, anche se nessuno fa l'accesso: sono i tre servizi `WayfinderrBackend`,
  `WayfinderrFrontend` e `WayfinderrDyadrr`, ognuno con un account suo senza diritti da amministratore.
- **Si apre solo da quel PC.** Per usarlo da fuori mettici davanti un reverse proxy con HTTPS
  ([Messa in servizio](deployment.md)).
- **Dove sono le cose**: i programmi in `C:\Program Files\Wayfinderr`; impostazioni (`.env`), database,
  copie del database e log in `C:\ProgramData\Wayfinderr`, leggibili solo dagli amministratori.
- **Aggiornare**: apri l'installatore della versione nuova. Cartella, account e impostazioni restano, e
  prima di toccare il database ne salva una copia in `backups` (le ultime tre).
- **Disinstallare**: da **App installate** di Windows. I film e `C:\ProgramData\Wayfinderr` restano.
- Le cartelle di rete non vanno bene: i servizi non vedono le unità collegate dal tuo utente.

Se qualcosa va storto, guarda `setup.log` e la cartella `services` in `C:\ProgramData\Wayfinderr`.

## Creare l'account

Wayfinderr resta chiuso finché non esiste il suo primo utente, l'amministratore.

1. Apri l'app: alla prima visita compare la schermata di configurazione.
2. Copia il **codice di configurazione** (valido una volta) dal log del backend:
   ```bash
   docker compose logs wayfinderr-backend | grep "setup code"
   ```
   (in locale, dal terminale del backend). Per sceglierlo tu, imposta `WAYFINDERR_SETUP_CODE`.
3. Scegli un nome utente e una password (almeno 8 caratteri).

Chiunque abbia il codice può creare l'amministratore: crealo **prima** di rendere l'app raggiungibile
da fuori della LAN. Poi aggiungi gli altri utenti nella pagina **Utenti**; password dimenticata e menu
dell'account: vedi la [Guida all'uso](usage.md#utenti).

## Aggiungere i server

**Server** → **Aggiungi server**, scegli il tipo (Ultra.cc, altra seedbox, server SSH), compila
l'accesso SSH e la cartella remota, poi **Test**. Ogni campo è spiegato nella
[Guida all'uso](usage.md#server). Da quel momento ogni `.mkv` nuovo nella cartella osservata viene
caricato.

## Controllare che funzioni

```bash
curl http://localhost:3000/health
# {"status":"ok","queue":0}
```

Poi copia un `.mkv` piccolo con una traccia audio italiana nella cartella osservata: entro un minuto
compare nella dashboard e parte il caricamento. Qualcosa non va? Vedi [Problemi comuni](troubleshooting.md).

## Immagini Docker

Il workflow [`Docker images`](../../.github/workflows/docker-publish.yml) le costruisce a ogni push su
`main` e a ogni tag `v*`:

| Immagine | Tag |
|---|---|
| `ghcr.io/tehmaat/wayfinderr-backend` | `latest`, `sha-<commit>`, `1.2.3` / `1.2` per i tag git `v1.2.3` |
| `ghcr.io/tehmaat/wayfinderr-frontend` | gli stessi |
| `ghcr.io/tehmaat/wayfinderr-makemkv` | gli stessi (jlesage/makemkv + il runner dei rip) |
| `ghcr.io/tehmaat/wayfinderr-ittup` | gli stessi (ITTUP da PyPI + il suo runner) |

**Pacchetti privati.** Su GitHub i pacchetti nuovi sono privati. Per scaricare un'immagine privata,
accedi una volta con un [personal access token (classic)](https://github.com/settings/tokens/new?scopes=read:packages)
con il permesso `read:packages`:

```bash
docker login ghcr.io -u <utente-github>
```

Per rendere pubblica un'immagine: GitHub → il tuo profilo → **Packages** → l'immagine → **Package
settings** → **Change visibility** → Public. Non si torna indietro.
