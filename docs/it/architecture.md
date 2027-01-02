# Architettura

[English](../en/architecture.md)

Come è costruito Wayfinderr: i pezzi, come li attraversa un file, i dati e la sicurezza. Per l'API
HTTP vedi [API](api.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/architecture.it-dark.svg">
  <img src="../img/diagrams/architecture.it-light.svg" alt="Architettura di Wayfinderr">
</picture>

## Componenti

| Pezzo | Tecnologia | Ruolo |
|---|---|---|
| **Frontend** | Next.js 16, React 19, Tailwind 4, Zustand | L'interfaccia web, e un proxy sulla stessa origine: `/api`, `/health` e il WebSocket `/ws` vanno al backend (rewrite di `next.config.js`, `BACKEND_URL` compilato dentro). L'unico container con porte pubblicate |
| **HTTPS integrato** (facoltativo) | `https` di Node.js, nel container del frontend (`server.js`, `https/`) | Con `HTTPS_DOMAIN`: la porta dell'app (3000) parla solo HTTPS, con il certificato copiato a mano nel volume `wayfinderr-certs` (ricaricato quando cambia); le richieste e il WebSocket vanno a Next.js sulla 3100 (`127.0.0.1`) con gli `X-Forwarded-*` presi dalla connessione ([Messa in servizio](deployment.md#https-integrato)) |
| **Backend** | Node.js 20.19+, Express, `ws`, Prisma | Osserva la cartella, legge le tracce (ffprobe), mette in coda e fa i caricamenti (SFTP), i rip, i merge, la pulizia dei torrent, le pubblicazioni; API REST ed eventi dal vivo |
| **Modulo della pubblicazione** (facoltativo) | Un worker `worker_threads` nel backend (`modules/publish`) | Con `PUBLISH_ENABLED`: i film mancanti di quello che è stato caricato su un tracker UNIT3D, e il piano dei film da pubblicare. I controlli (TMDB, il tracker, MDBList) e le ricerche su Prowlarr girano in un loro thread con un suo client Prisma, così i caricamenti e l'API non li aspettano mai; le route leggono i risultati dal database. Il piano legge le sue fasi da quello che Wayfinderr ha già: i .torrent sorgente, i client, i rip, le coppie previste, i caricamenti ([Mancanti](usage.md#mancanti), [Piano](usage.md#piano)) |
| **Database** | SQLite (Prisma, migrazioni in `backend/prisma/migrations`) | Server, caricamenti, rip, client, coppie da unire, impostazioni, gli utenti. Nel volume `wayfinderr-data` |
| **Container di MakeMKV** (facoltativo) | jlesage/makemkv + un runner in shell | Fa il rip dei dischi. Condivide `/data` con il backend: il backend scrive un file di lavoro in `/data/.wayfinderr`, il runner lo prende, lancia `makemkvcon` e riscrive avanzamento e risultato. Su Windows, senza container, gli stessi lavori li esegue il backend con MakeMKV installato sul PC (`ripper/localRunner.ts`) |
| **Container di Dyadrr** (facoltativo) | [Dyadrr](https://github.com/TehMaat/dyadrr) | Analizza e unisce due rip di un film. Stesso protocollo a file, in `/data/.wayfinderr/dyadrr/jobs` ([container.md di Dyadrr](https://github.com/TehMaat/dyadrr/blob/main/docs/it/container.md)) |
| **Container di ITTUP** (facoltativo) | [ITTUP](https://pypi.org/project/ittup/) come è pubblicato + un runner in Python (`ittup/runner.py`) | Carica sul tracker un film pubblicato su questa macchina e aggiunge il suo torrent a qBittorrent. Lavori a file dello stesso tipo, in `/data/.wayfinderr/ittup`; le sue chiavi sono nel volume `ittup-config`, che montano solo lui e il backend |

Il backend non chiama mai questi container in rete: condividono solo `/data` (`DATA_DIR`), e
ciascuno ci scrive un file *alive* perché l'interfaccia sappia se è in funzione. Il browser parla
solo con il frontend, quindi a un reverse proxy basta una voce, e l'HTTPS integrato sta nel
container del frontend: `server.js` avvia `next start` e, con `HTTPS_DOMAIN`, l'HTTPS davanti a lui
sulla porta dell'app.

## Come lo attraversa un file

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/diagrams/workflow.it-dark.svg">
  <img src="../img/diagrams/workflow.it-light.svg" alt="Come passa un film in Wayfinderr">
</picture>

1. **Rilevamento** (`services/fileWatcher.ts`): chokidar osserva le cartelle dei rip, dei WEB-DL
   (film ed episodi, distinti dal nome) e dei film uniti, sottocartelle comprese; un file conta quando la sua dimensione è ferma da 30 secondi. Una nuova scansione ogni
   30 secondi prende quello che l'osservatore perde (Docker Desktop, condivisioni di rete).
2. **Tracce** (`services/mediaInfo.ts`): ffprobe legge ogni traccia video, audio e di sottotitoli;
   il caricamento registra se ci sono audio o sottotitoli italiani.
3. **Tenuto per un merge** (`services/merge/hold.ts`, solo con `MERGE_ENABLED`): un file senza
   audio italiano, o con un gemello dello stesso film in giro (un file tenuto, un rip non fatto, un
   torrent dei client, riconosciuto da ogni titolo TMDB), viene tenuto invece di andare in coda. Un
   torrent di un client di un'altra macchina (*solo ricerca*) si controlla lì via SSH
   (`merge/remoteTwin.ts`) e si può copiare via SFTP nella cartella osservata (`merge/twinFetch.ts`),
   dove arriva come un file nuovo.
4. **Scelta del server** (`services/serverManager.ts`): lo spazio libero di ogni server (Ultra-API
   per Ultra.cc, altrimenti via SSH: la quota dell'account o il disco; tenuto in cache 60 secondi);
   lo prende il server raggiungibile con più spazio libero in cui il file ci sta e che non è
   occupato. La sua regola sulle tracce può saltare un file senza italiano.
5. **Caricamento** (`services/jobQueue.ts`, `services/uploadManager.ts`): SFTP in `<nome>.part`,
   controllo della dimensione, rinomina. Se c'è un errore, fino ai tentativi del server (3) con
   attese crescenti: esponenziali 5 s, 10 s, 20 s… o lineari 10 s, 20 s, 30 s. I caricamenti
   interrotti da uno stop ripartono all'avvio successivo.
6. **Dopo**: il torrent d'origine viene riconosciuto e tolto (`services/torrentCleanup.ts`), e il
   file si può pubblicare sul tracker (`services/release`).
7. **O pubblicato qui** (`services/release/destination.ts`, `thisMachine.ts`, `ittup.ts`): invece di 4 e 5,
   il file aspetta il suo nome, si sposta nella cartella del seeding e passa al container di ITTUP; poi
   `seedingCheck.ts` cerca il suo torrent in qBittorrent.

Ogni passo manda un evento sul WebSocket (`upload-started`, `progress`, `upload-completed`,
`rip-updated`, `merge-pair-progress`…): l'interfaccia si aggiorna senza interrogare il server.

## Concorrenza

- Una sola coda dei caricamenti (p-queue): al massimo `MAX_CONCURRENT_UPLOADS` (2) caricamenti
  insieme, e uno per server; un file aspetta mentre ogni server che potrebbe tenerlo è occupato.
- I rip girano uno alla volta nel container di MakeMKV; l'estrazione dei RAR, i rip senza MakeMKV e
  le unioni dei dischi uno alla volta nel backend, tra un rip e l'altro.
- Un film lo scrive una cosa alla volta: un merge aspetta il rip, l'estrazione o l'unione in corso,
  e il rip successivo aspetta il merge.
- Un comando del tracker alla volta per server.
- Un controllo dei mancanti alla volta, nel thread del worker della pubblicazione. Scrive lo stesso
  file SQLite del thread principale: il database è in modalità WAL (accesa all'avvio) e una scrittura
  aspetta l'altra fino a 5 secondi (il busy timeout di Prisma). Un worker che si ferma riparte dopo
  5 s, 10 s, 20 s… (al massimo 30 minuti), di nuovo 5 s quando funziona.
- Un giro di ricerche su Prowlarr alla volta, nello stesso thread: una richiesta ogni 30 secondi
  (anche per un film cercato a mano o per i suoi dischi completi), così gli indexer non vengono mai
  sommersi. Lì si leggono anche i tuoi upload dal tracker, ogni ora; il thread principale legge
  dai client i download del piano ogni minuto.

## Struttura del codice

```
backend/
├── prisma/                   schema.prisma + migrazioni (applicate all'avvio in Docker)
└── src/
    ├── index.ts              app Express, WebSocket (/ws), avvio e arresto
    ├── cli.ts                reset-auth, user-list, user-password, oidc-off… (nessuno riesce a entrare)
    ├── config/               variabili d'ambiente, logger pino
    ├── middleware/           blocco delle richieste cross-site, controllo di sessione / chiave API, solo amministratori
    ├── routes/               API REST: auth (e il suo oidc), users, access, servers, space, uploads, release, clients,
    │                         source-torrents, rips, merge, system, logs, publish
    ├── modules/publish/      il modulo della pubblicazione: service.ts (thread principale) avvia worker.ts
    │                         (i controlli: checker.ts, gaps.ts; i client tmdb.ts, unit3d.ts,
    │                         mdblist.ts), store.ts, settings.ts, import.ts (da bookrr); il piano:
    │                         plan.ts, planService.ts (thread principale), finder.ts, prowlarr.ts,
    │                         best.ts, planData.ts, planImport.ts
    └── services/
        ├── fileWatcher.ts    le cartelle osservate: rip, WEB-DL, film uniti
        ├── folders.ts        dove sono le cartelle in DATA_DIR, e i percorsi salvati che le seguono
        ├── localFiles.ts     ogni modifica ai file di qui: mai nei download; dove i film sono in seeding, solo una pubblicazione
        ├── mediaInfo.ts      ffprobe
        ├── serverManager.ts  spazio dei server (ultraApi.ts, sshSpace.ts, serverTypes.ts)
        ├── jobQueue.ts       la coda dei caricamenti
        ├── uploadManager.ts  caricamento SFTP, nuovi tentativi
        ├── torrentCleanup.ts riconoscimento e rimozione in qBittorrent (qbittorrent.ts, nameMatch.ts)
        ├── sourceTorrents.ts file .torrent mandati prima (il piano, gli script)
        ├── seeding.ts        film pubblicati: dove sono in seeding, i loro torrent mai tolti
        ├── spaceGuard.ts     mette in pausa i torrent quando questa macchina resta senza spazio
        ├── diskUsage.ts      i dischi di questa macchina
        ├── filmLookup.ts     i titoli TMDB di un film in ogni lingua
        ├── auth.ts           utenti, sessioni, codice di configurazione, chiavi API (loginLimiter.ts)
        ├── accessSettings.ts le impostazioni di accesso: compose, altrimenti la pagina Accesso, altrimenti il predefinito
        ├── oidc.ts           accesso e collegamento con OIDC (openid-client): discovery, PKCE, l'ID token
        ├── database.ts       query Prisma
        ├── ripper/           scansione dei download, RAR, TMDB, scelta del titolo, lavori MakeMKV, remux, unioni
        ├── merge/            file tenuti, coppie, coppie previste, nomi dei file in coppia, lavori Dyadrr
        ├── release/          nome della pubblicazione e sua versione, comando del tracker in tmux o ITTUP nel
        │                     suo container, uscita e .torrent
        └── logs/             storico dei log su disco, conservazione, log di Dyadrr

frontend/
├── server.js                 avvia next start, e l'HTTPS integrato con HTTPS_DOMAIN
├── https/                    HTTPS integrato: impostazioni, controlli del certificato, proxy verso
│                             Next.js, ricarica quando cambia (test: node --test)
├── app/                      pagine: dashboard, uploads (+ dettagli), servers, rips, clients,
│                             merge (+ coppia, report, log), logs, publish (missing, plan), settings
├── components/               pezzi dell'interfaccia (dialoghi, tabelle, schede; ui/ = componenti di base)
└── lib/                      client dell'API, store Zustand, hook del WebSocket, funzioni di supporto

makemkv/                      l'immagine wayfinderr-makemkv: jlesage/makemkv + il runner dei rip
windows/                      Wayfinderr-Setup.exe: come si costruisce, i servizi, le versioni dei programmi dentro
ittup/                        l'immagine wayfinderr-ittup: ITTUP + il runner della pubblicazione locale
scripts/                      aiuti per Docker, loghi, diagrammi e screenshot delle docs
```

## Modello dei dati

| Modello | Cosa contiene |
|---|---|
| `Server` | Un server di destinazione: tipo (`ULTRA`, `SEEDBOX`, `SSH`), accesso SSH e chiave dell'host, cartella remota, Ultra-API, tentativi, regola sulle tracce, impostazioni di pubblicazione, spazio libero in cache |
| `Upload` | Un file: percorso, dimensione, tracce, stato (`PENDING`, `QUEUED`, `UPLOADING`, `COMPLETED`, `FAILED`, `SKIPPED`, `CANCELLED`, `HELD`, `MERGED`), avanzamento, server, torrent d'origine, pubblicazione, motivo per cui è tenuto |
| `Rip` | Un disco o un archivio nei download: stato (`WAITING` … `DONE`, `NEEDS_ATTENTION`, `FAILED`, `SKIPPED`), titoli letti, il titolo e il film TMDB scelti, avanzamento, il file d'uscita |
| `TorrentClient` | Un client qBittorrent: accesso alla WebUI, categoria, regole di rimozione, pausa con poco spazio, pubblicazione locale (con ITTUP, o accesso SSH e chiave dell'host) |
| `SourceTorrent` | Un .torrent mandato prima che esista il suo caricamento, tenuto per sempre |
| `MergePair` / `MergePlan` | Due file uniti con Dyadrr (analisi, report, merge), e coppie previste prima che arrivino i loro file |
| `JobReport` | Il report di ogni lavoro di Dyadrr, analisi, merge o unione: di cosa era, il suo esito, il report intero (JSON); resta quando la sua coppia viene rimossa |
| `User` | Un utente locale: nome utente, hash scrypt, ruolo (`ADMIN`, `USER`), versione dei token (le sue sessioni), chiave API, disattivato, password da cambiare, l'account OIDC collegato (issuer + subject, unico, e il suo nome) |
| `PublishGapGroup` / `PublishGapMark` / `PublishGapList` | I mancanti: il risultato di ogni serie, saga e collezione (JSON, come in bookrr), le scelte fatte, le liste seguite su MDBList, ognuna come lista di film o di serie (`mediatype`) |
| `PublishPlanEntry` / `PublishPlanTorrent` | Il piano: un film da pubblicare (id TMDB, stato, versione, nota, il suo id in bookrr) e i suoi .torrent, per posizione (1 video, 2 italiano), ognuno un `SourceTorrent` dall'info hash; la sua coppia è un `MergePlan` |
| `PublishSeries` / `PublishSeriesSeason` | Le serie del Piano (id TMDB, uno per uno o in pack, cosa fanno i loro episodi quando sono pronti) e gli episodi di ogni stagione su TMDB (JSON), con la sua scelta tra i due modi e se le sue versioni si uniscono per il Dolby Vision 8.1 |
| `PublishSeriesName` / `PublishSeriesFile` | I titoli letti nei nomi dei file, ognuno legato alla sua serie TMDB o ignorato, e i file della cartella dei WEB-DL che sono episodi: episodio, servizio, il loro `Upload` una volta partiti; i file di un pack di stagione ne hanno uno solo, che li elenca in `packFiles` (JSON) |
| `PublishWebFilm` | I film arrivati come WEB-DL, ognuno con il suo `Upload`: titolo, anno e id TMDB, il servizio nel nome del file, i segni di un disco trovati nel file |
| `PublishDoviJoin` | Due versioni unite in una con Dolby Vision 8.1 (`dyadrr dovi`), di un episodio o di un film WEB-DL: i due file, quello unito, a che punto è, perché non è andata, gli avvisi di Dyadrr |
| `PublishDvPair` | Un disco che prende il Dolby Vision di un WEB-DL (#272): i due `Upload`, scelti nella pagina Merge o dal Piano, la loro unione (`PublishDoviJoin`) e l'`Upload` del file unito |
| `PublishBestResolution` / `PublishDiscSearch` | La versione migliore trovata su Prowlarr di ogni film, e l'ultima ricerca dei dischi completi di un film |
| `ListoAccount` / `ListoEntry` | La lista su ListO di ogni utente: il suo indirizzo, il token, di chi è e l'ultimo errore; e ogni voce lì con l'ultima cosa mandata (JSON), così partono solo i cambi. `addedById` di un film o di una serie del Piano dice in quale lista va |
| `Setting` | Chiave/valore: la chiave delle sessioni, le impostazioni di accesso salvate nella pagina Accesso, le esclusioni dei rip, le scelte del merge, le impostazioni e le opzioni della pubblicazione (`publish_*`) |

Schema completo: [`backend/prisma/schema.prisma`](../../backend/prisma/schema.prisma).

## Sicurezza

- **Utenti locali** (nome utente + hash scrypt) in `User`; tutti vedono tutto, un `ADMIN` gestisce
  anche gli utenti e le impostazioni di accesso (`/api/users`, `/api/access`). Finché non esiste il
  primo utente, ogni altra rotta `/api` risponde 401 `auth_setup_required`, e per crearlo (un
  amministratore) serve il codice di configurazione (valido una volta) scritto nel log del backend
  (o `WAYFINDERR_SETUP_CODE`). L'ultimo amministratore attivo non si può togliere. Un utente creato
  o reimpostato da un amministratore deve scegliere una password nuova prima di ogni altra rotta.
- **Sessioni**: un token firmato HMAC (id dell'utente, versione dei token, ora di emissione e di
  scadenza) nel cookie HttpOnly, SameSite=Lax `wayfinderr_session` (`Secure` in HTTPS, da
  `X-Forwarded-Proto`). Dura `SESSION_TTL` (7 giorni) e, con `SESSION_SLIDING`, si rinnova durante
  l'uso; il compose vince sulla pagina Accesso. Il cambio della password di un utente, "esci ovunque",
  la disattivazione o l'eliminazione invalidano le sue sessioni più vecchie e chiudono i suoi WebSocket.
- **Accesso con OIDC** (facoltativo): authorization code con PKCE, `state` e `nonce` in un cookie
  firmato per 10 minuti; l'ID token lo controlla `openid-client`. Fa entrare solo un utente che ha
  collegato quell'account (issuer + `sub`) dalla sua sessione; il provider non crea mai utenti, e la
  password funziona sempre. La sua sessione è lo stesso token, segnato `oidc`.
- **Chiavi API** (`X-Api-Key`), una per utente, per gli script e gli altri servizi, rigenerabili dal menu
  dell'account o da un amministratore; non scadono e si fermano con un utente disattivato.
- **Chi ha fatto cosa**: ogni riga del log scritta mentre si gestisce una richiesta ha l'utente in `user`.
- Serve una sessione o la chiave per ogni rotta `/api` tranne `/api/auth`, e per `/ws`.
- Le **richieste cross-site** (metodi non sicuri e WebSocket) sono rifiutate: `Sec-Fetch-Site`,
  altrimenti `Origin` confrontato con `X-Forwarded-Host`/`Host`.
- **Limite degli accessi**: 5 errori ogni 15 minuti per client (`X-Forwarded-For` dal reverse proxy).
- **HTTPS integrato**: il frontend è il primo passaggio, quindi scarta gli `X-Forwarded-*`,
  `Forwarded` e `X-Real-IP` mandati dal client e imposta `X-Forwarded-For`, `-Proto` e `-Host` dalla
  connessione; la porta dell'app parla solo HTTPS e Next.js ascolta su `127.0.0.1`. Un certificato
  si usa solo se copre `HTTPS_DOMAIN`, corrisponde alla sua chiave ed è nelle sue date. Niente HSTS.
- **Chiavi degli host SSH**: la prima chiave che mostra un server (o una macchina di pubblicazione
  locale) viene tenuta (`sshHostKey`, impronta SHA256) e controllata a ogni connessione
  (`uploadManager.connect`); un'altra viene rifiutata prima di mandare la password, un file o un
  comando. Si svuota quando cambiano host o porta, o con **Dimentica** nell'interfaccia.
- I **segreti** (password SSH, token delle API, password di qBittorrent) stanno nel database e l'API
  non li restituisce mai (`hasSshPassword`, `hasApiToken`…); i log li oscurano.
- Le **chiavi di ITTUP** stanno solo nel suo volume (`ittup.json`, leggibile dal suo proprietario): l'API
  dice quali sono impostate, mai il valore, e il runner le toglie dall'uscita di ITTUP prima di scriverla
  in `/data`.
- I backup del database contengono l'hash della password e la chiave delle sessioni: tienili
  privati.

## Limiti

- Un solo processo backend e SQLite: va bene per un'installazione di casa e decine di migliaia di
  caricamenti, non è fatto per scalare.
- Un solo container di Dyadrr e uno solo di ITTUP per `DATA_DIR`.
- Solo `services/localFiles.ts` scrive, sposta o cancella file su questa macchina, e mai nei download;
  nella cartella del seeding lo fa solo una pubblicazione, per il suo file. Un test controlla che nessun altro file lo faccia.
