<p align="right"><a href="README.md">English</a> · <b>Italiano</b></p>

<p align="center"><img src="docs/img/banner.it.jpg" alt="Wayfinderr: fa il rip dei dischi dei film, controlla le tracce italiane e carica ogni MKV sul server con più spazio libero"></p>

<p align="center">
  <a href="https://github.com/TehMaat/wayfinderr/releases"><img src="https://img.shields.io/github/v/release/TehMaat/wayfinderr?label=versione&color=6d28d9" alt="Versione"></a>
  <a href="https://github.com/TehMaat/wayfinderr/actions/workflows/docker-publish.yml"><img src="https://github.com/TehMaat/wayfinderr/actions/workflows/docker-publish.yml/badge.svg" alt="CI"></a>
  <a href="docs/it/installation.md"><img src="https://img.shields.io/badge/ghcr.io-wayfinderr-2496ED?logo=docker&logoColor=white" alt="Immagini Docker"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licenza-AGPL--3.0-blue" alt="Licenza AGPL-3.0"></a>
  <a href="docs/it/how-its-made.md"><img src="https://img.shields.io/badge/Full-Vibe%20Coded-8a2be2" alt="Full Vibe Coded"></a>
</p>

> [!NOTE]
> **Full Vibe Coded.** Wayfinderr è scritto interamente con un assistente AI, guidato e controllato dal maintainer. [Come è fatto](docs/it/how-its-made.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/screenshot/it/dashboard-dark.png">
  <img src="docs/img/screenshot/it/dashboard-light.png" alt="La dashboard di Wayfinderr">
</picture>

<sub>Screenshot con dati inventati.</sub>

## Cosa fa

Wayfinderr osserva la cartella dove MakeMKV salva i suoi `.mkv`. Ogni file nuovo viene controllato
(audio e sottotitoli italiani, con ffprobe) e caricato via SFTP sul server con più spazio libero,
con nuovi tentativi se qualcosa va storto. Se vuoi, fa anche il rip dei dischi dei film appena
scaricati, toglie il torrent d'origine da qBittorrent, pubblica il file su un tracker e unisce due
rip dello stesso film.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/diagrams/workflow.it-dark.svg">
  <img src="docs/img/diagrams/workflow.it-light.svg" alt="Come passa un film in Wayfinderr: rip, controllo, caricamento">
</picture>

- 🎯 **Scelta del server**: quello con più spazio libero in cui il file ci sta. Slot Ultra.cc (Ultra-API, o SSH quando non risponde), altre seedbox e server SSH (quota dell'account, altrimenti il disco, via SSH)
- 🔍 **Controllo delle tracce**: audio e sottotitoli italiani letti con ffprobe; per ogni server si può saltare chi non li ha
- 📤 **Trasferimenti affidabili**: SFTP su un file temporaneo `.part`, controllo della dimensione, rinomina; nuovi tentativi con attese crescenti; i caricamenti interrotti ripartono dopo un riavvio
- 📊 **Dashboard dal vivo**: avanzamento, velocità e tempo mancante via WebSocket; spazio libero di ogni server e dei dischi locali
- 💿 **Rip automatico**: i dischi (ISO, Blu-ray, DVD, anche dentro archivi RAR) riconosciuti su TMDB e passati a MakeMKV, italiano + lingua originale; quando c'è un dubbio aspetta una scelta. I dischi non cifrati si possono fare anche senza MakeMKV (mkvmerge, ffmpeg)
- 🧲 **Pulizia dei torrent**: dopo il caricamento il torrent d'origine viene trovato (il suo download, o i nomi e i titoli TMDB in ogni lingua) e tolto da qBittorrent
- 🏷️ **Pubblicazione sul tracker**: rinomina sul server e lancia il tuo comando di upload in `tmux`, seguendone l'uscita; oppure pubblica su questa macchina, con ITTUP nel suo container: caricato e in seeding dal tuo qBittorrent, senza SSH. La versione (Extended, Director's Cut…) si può scegliere prima, sul rip o nel Piano
- 🧩 **Mancanti** (facoltativo): per ogni serie, saga e collezione che hai caricato su un tracker UNIT3D, le parti che lì mancano ancora e chi ha caricato le altre, rispetto a una qualità minima, con gruppi di release bannati e liste di film o di serie seguite su MDBList, film e serie separati; e i tuoi film che esistono in una versione migliore. Controllati in un loro thread, importati da bookrr
- 🗂️ **Piano** (facoltativo): i film che vuoi pubblicare, con la versione migliore di ognuno trovata con Prowlarr e i suoi dischi completi; carica i .torrent della sorgente (due per un merge), mandali a un client e segui il download, il rip, il merge e il caricamento finché la tua release è sul tracker; per ogni film aggiunto si chiama un webhook a tua scelta, e la lista su ListO di ogni utente può seguire quello che ha aggiunto; ci sono anche le **serie** che pubblichi da WEB-DL: gli episodi che arrivano nella loro cartella vengono rinominati e caricati, uno per uno o in un pack di stagione quando la stagione è completa, o aspettano te; un **film** che arriva già pronto come WEB-DL si riconosce dal nome, e viene rinominato e caricato allo stesso modo
- 🔀 **Merge** (in corso): due rip di un film, video migliore e audio italiano, uniti da [Dyadrr](https://github.com/TehMaat/dyadrr) senza ricodificare; il gemello può anche essere in seeding nel qBittorrent di un'altra macchina, solo cercato, e venire recuperato da lì via SSH
- ✨ **Dolby Vision 8.1**: Dyadrr può anche mettere il Dolby Vision di un WEB-DL nell'UHD in HDR10 di un disco, o nella versione HDR10 dello stesso WEB-DL, senza ricodificare; scegli tu i due file, o un film del Piano li aspetta tutti e due. Due file che non corrispondono vengono rifiutati, con il perché, e restano com'erano
- ⬇️ **Download dal browser**: un rip ancora sul disco, intero o un estratto di pochi minuti (i primi, gli ultimi, o da un punto) tagliato senza ricodificare, per guardarlo prima di un merge quando Wayfinderr gira in cloud; nel report di una coppia, i punti segnalati da Dyadrr (`SUBFRAME_JUMPS`, `MANY_INCONCLUSIVE`…) dai due file con un clic, e dal file unito dopo il merge; il finale del film, con i fotogrammi dove si ferma l'italiano e dove cominciano i titoli di coda
- 🔐 **Accesso**: utenti locali creati da un amministratore (tutti vedono tutto), sessioni della durata che scegli, una chiave API per utente per gli script, accesso con OIDC per gli utenti che collegano il loro account; basta una voce nel reverse proxy
- 🔒 **HTTPS integrato**: con un certificato copiato a mano, la porta dell'app parla HTTPS, senza altri container o porte; un certificato nuovo si usa senza riavviare
- ⚙️ **Impostazioni in un posto solo**: pubblicazione, webhook del Piano, ListO, merge ed esclusioni dei rip, una scheda ciascuna; un pallino rosso dice cosa manca da impostare
- 🌗 **Tema scuro e chiaro**, cinque colori d'accento
- 🌍 **Italiano e inglese**: la lingua del browser, o quella scelta in fondo alla barra laterale

**Tecnologie**: Node.js 20.19 · Express · Prisma + SQLite · Next.js 16 · WebSocket · Docker Compose (facoltativo)

## Screenshot

| | |
|---|---|
| ![Rip](docs/img/screenshot/it/rips-dark.png) **Rip**: i dischi trovati nei download, già fatti o in attesa di una scelta | ![Dettagli del caricamento](docs/img/screenshot/it/upload-details-dark.png) **Dettagli del caricamento**: trasferimento, tracce, torrent d'origine, pubblicazione |
| ![Merge](docs/img/screenshot/it/merge-dark.png) **Merge**: coppie in analisi e file tenuti per un merge, con i rifiutati e gli uniti nelle loro schede | ![Server](docs/img/screenshot/it/servers-dark.png) **Server**: spazio libero, tipo e stato di ogni server |

Altre nella [Guida all'uso](docs/it/usage.md).

## Avvio rapido

**Su Windows**, senza Docker: scarica `Wayfinderr-Setup.exe` dall'[ultima release](https://github.com/TehMaat/wayfinderr/releases/latest) e aprilo ([come funziona](docs/it/installation.md#d-windows-con-linstallatore)); per il rip dei dischi installa anche [MakeMKV](https://www.makemkv.com/download/). Con Docker:

1. Scarica il Compose e imposta la cartella che contiene i download e i film:
   ```bash
   git clone https://github.com/TehMaat/wayfinderr.git && cd wayfinderr
   cp .env.example .env        # imposta DATA_DIR (e WATCH_USE_POLLING=true su Windows/macOS)
   ```
2. Avvialo: `docker compose up -d`, poi apri http://localhost:3000.
3. Crea l'account amministratore con il codice di configurazione di `docker compose logs wayfinderr-backend | grep "setup code"`, poi **Server** → **Aggiungi server** → **Test**.

Da lì ogni `.mkv` nuovo nella cartella osservata (`rip` in `DATA_DIR`, o quella scelta in **Impostazioni** → *Cartelle*) viene caricato. Gli altri modi di installarlo
(compilato dal sorgente, in locale senza Docker), MakeMKV e Dyadrr in Docker, gli
aggiornamenti: **[Installazione](docs/it/installation.md)**.

## Documentazione

| | |
|---|---|
| [Installazione](docs/it/installation.md) | Docker Compose, avvio in locale, primo account e primo server |
| [Configurazione](docs/it/configuration.md) | Ogni variabile d'ambiente con il suo predefinito |
| [Guida all'uso](docs/it/usage.md) | Ogni pagina e funzione, con gli screenshot |
| [Messa in servizio](docs/it/deployment.md) | HTTPS integrato o reverse proxy, backup, log, aggiornamenti |
| [Problemi comuni](docs/it/troubleshooting.md) | Cosa fare quando qualcosa non va |
| [Architettura](docs/it/architecture.md) | Come è costruito |
| [API](docs/it/api.md) | Endpoint HTTP ed eventi WebSocket |
| [Sviluppo](docs/it/development.md) | Controlli, screenshot, diagrammi, branch |
| [Come è fatto](docs/it/how-its-made.md) | Full Vibe Coded: chi scrive cosa |
| [Changelog](CHANGELOG.md) | Cosa è cambiato in ogni versione (in inglese) |

## Come è fatto

Wayfinderr è **Full Vibe Coded**: codice, test e documentazione li scrive un assistente AI
(Claude Code), mentre il maintainer decide, controlla e approva. I dettagli sono in
[Come è fatto](docs/it/how-its-made.md). I contributi sono benvenuti: vedi [CONTRIBUTING.md](CONTRIBUTING.md).

## Licenza

[AGPL-3.0](LICENSE): puoi usare, studiare, modificare e condividere Wayfinderr; se distribuisci una versione modificata, o la offri come servizio in rete, ne condividi il codice sorgente con la stessa licenza.
