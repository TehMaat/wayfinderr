# Configurazione

[English](../en/configuration.md)

Wayfinderr si configura con le variabili d'ambiente, e tutto il resto (server, client di download,
esclusioni dei rip, scelte del merge) dall'interfaccia web.

Dove vanno:

- **Docker Compose**: in `.env` accanto a `docker-compose.yml` (copia `.env.example`). Il compose le
  passa ai container; quelle segnate *fissa nel compose* sono impostate lì e conviene lasciarle come
  sono, perché sono percorsi dentro i container.
- **In locale**: il backend legge `backend/.env` (copia `backend/.env.example`), il frontend
  `frontend/.env` (copia `frontend/.env.example`).

Dopo una modifica riavvia il backend (`docker compose up -d` ricrea i container le cui impostazioni
sono cambiate). Le impostazioni del frontend vengono compilate da `npm run build`: dopo una modifica
rifai la build; solo le sue [impostazioni HTTPS](#frontend-https) si leggono all'avvio.

## Docker Compose

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `DATA_DIR` | – (`./data` in `.env.example`) | **Obbligatoria.** Cartella dell'host che contiene tutte le altre, montata come `/data` nel backend, in MakeMKV, in Dyadrr e in ITTUP. Quale cartella è quale si sceglie in **Impostazioni** → *Cartelle* ([Guida all'uso](usage.md#cartelle)) |
| `WAYFINDERR_TAG` | `latest` | Versione delle immagini: `latest` (ultimo commit su `main`), una release come `0.32.1`, o `sha-<commit>` |
| `WAYFINDERR_REGISTRY` | `ghcr.io/tehmaat` | Da dove arrivano le immagini di Wayfinderr (il registry di un fork, un mirror) |
| `DYADRR_TAG` | `latest` | Versione dell'immagine di Dyadrr: `latest`, una release come `0.21.0`, o `sha-<commit>` |
| `DYADRR_REGISTRY` | `ghcr.io/tehmaat` | Da dove arriva l'immagine di Dyadrr |
| `COMPOSE_PROFILES` | – | Servizi facoltativi avviati da un semplice `docker compose up -d`: `makemkv`, `merge` e `ittup`, separati da virgole (`makemkv,merge,ittup`) |
| `HTTPS_DOMAIN` | – | Il dominio dell'app, passato al frontend: la sua porta parla HTTPS con il certificato copiato a mano ([Frontend (HTTPS)](#frontend-https)). Vuota: HTTP semplice |

### Mount separati

Fino alla 0.92.0 il compose montava ogni cartella per conto suo. Un compose di allora funziona ancora
così com'è, con queste variabili, fino alla prossima versione major; in **Impostazioni** → *Cartelle*
le cartelle allora si vedono soltanto. Per passare a `DATA_DIR`:
[Installazione](installation.md#una-cartella-per-tutto).

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `MAKEMKV_OUTPUT_DIR` | `./makemkv-output` | Cartella dell'host con i `.mkv` (la cartella osservata), montata come `/makemkv-output` nel backend, `/output` in MakeMKV, `/data/watch` in Dyadrr |
| `SERIES_DIR` | `./series` | Cartella dell'host dove arrivano i [film](usage.md#i-film-da-un-web-dl) WEB-DL e gli episodi delle [serie del Piano](usage.md#le-serie-nel-piano), montata come `/series` nel backend, `/data/series` in Dyadrr. Separata dalla cartella osservata: nessuna delle due dentro l'altra |
| `DOWNLOADS_DIR` | `./downloads` | Cartella dell'host con i download (dischi, archivi RAR): in sola lettura nel backend (`/downloads`, tranne la sua cartella `.wayfinderr` dove si estraggono gli archivi), in MakeMKV (`/storage`) e in Dyadrr (`/data/downloads`) |
| `SEEDING_DIR` | `./seeding` | Cartella dell'host dove sono in seeding i film pubblicati in locale (la **cartella di pubblicazione** del client di download su questa macchina, pagina **Client**): in sola lettura nel backend (`/seeding`) e in Dyadrr (`/data/seeding`), così un film pubblicato in locale si può ancora unire dove è in seeding. Wayfinderr lì non scrive e non cancella mai |

## Backend

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `DATA_DIR` | – | La cartella che contiene tutte le altre, come la vede il backend. Con questa, `WATCH_DIR`, `SERIES_WATCH_DIR`, `RIP_SOURCE_DIR`, `RIP_WORK_DIR` e `LOCAL_RELEASE_DIR` non si leggono: le cartelle si scelgono in **Impostazioni** → *Cartelle*, e i lavori stanno in `<DATA_DIR>/.wayfinderr`. *Fissa nel compose* (`/data`) |
| `WATCH_DIR` | `/makemkv-output` | Senza `DATA_DIR`: cartella osservata per i `.mkv` nuovi, sottocartelle comprese. Ci si scrivono anche i film uniti |
| `SERIES_WATCH_DIR` | – | Senza `DATA_DIR`: cartella osservata per i film WEB-DL e gli episodi delle serie del Piano, con `PUBLISH_ENABLED`; vuota: nessuna |
| `WATCH_USE_POLLING` | `false` | Controlla la cartella a intervalli invece di usare gli eventi sui file: serve su Docker Desktop (Windows/macOS) e sulle condivisioni di rete |
| `DATABASE_URL` | `file:./data/wayfinderr.db` | File SQLite, relativo a `backend/prisma/` (`file:../data/wayfinderr.db` in `backend/.env.example`). *Fissa nel compose*: `/app/data`, il volume `wayfinderr-data` |
| `PORT` | `3001` | Porta del backend. *Fissa nel compose* (non pubblicata) |
| `LISTEN_HOST` | – | L'indirizzo su cui risponde il backend, per esempio `127.0.0.1` per il solo PC; vuoto: tutti. L'installatore per Windows lo imposta. *Non nel compose* |
| `NODE_ENV` | `development` | `production` nell'immagine Docker |
| `MAX_CONCURRENT_UPLOADS` | `2` | Caricamenti in corso insieme (mai più di uno per server) |
| `DELETE_AFTER_UPLOAD` | `false` | Cancella il `.mkv` locale quando è arrivato sul server |
| `SSH_PRIVATE_KEY_PATH` | – | Chiave privata SSH per i server e i client di download salvati senza password. Con Docker, aggiungila all'`environment` del backend e monta il file della chiave in sola lettura |
| `WAYFINDERR_SETUP_CODE` | casuale | Codice di configurazione fisso per creare il primo utente (l'amministratore), invece di quello scritto nel log |

### Accesso

Le stesse impostazioni sono nella pagina **Accesso** dell'interfaccia web (solo per gli amministratori). Una variabile impostata qui vince sempre: la pagina mostra il campo come *Impostato nel compose* e in sola lettura. Se manca (o è vuota), vale il valore salvato nella pagina, altrimenti il predefinito. Una variabile con un valore non valido si ignora, con un avviso nel log.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `SESSION_TTL` | `7d` | Quanto dura un accesso: un numero e `m`, `h` o `d` (`30m`, `12h`, `7d`), da `5m` a `365d`. Una durata più breve chiude anche le sessioni già aperte da più tempo. Le chiavi API non scadono mai |
| `SESSION_SLIDING` | `true` | `true`: la durata conta dall'ultimo uso, così un dispositivo in uso resta collegato; `false`: dall'accesso |
| `OIDC_ENABLED` | `false` | `true`: accesso con OIDC per gli utenti che collegano il loro account ([Guida](usage.md#accesso-con-oidc)). Funziona quando `OIDC_ISSUER`, `OIDC_CLIENT_ID` e `PUBLIC_URL` sono impostati; la password funziona sempre |
| `OIDC_PROVIDER_NAME` | `OIDC` | Il nome sui pulsanti: *Accedi con …*, *Collega a …* |
| `OIDC_ISSUER` | – | L'issuer del provider, come nel suo documento di discovery (`…/.well-known/openid-configuration`), per esempio `https://auth.example.org/application/o/wayfinderr/` |
| `OIDC_CLIENT_ID` | – | Il client ID dato dal provider |
| `OIDC_CLIENT_SECRET` | – | Il client secret; vuoto per un client pubblico (solo PKCE). Mai mostrato nella pagina Accesso |
| `OIDC_SCOPES` | `openid profile` | Separati da spazi, con `openid` |
| `PUBLIC_URL` | – | L'indirizzo a cui gli utenti aprono Wayfinderr, senza percorso, per esempio `https://wayfinderr.example.org`. Il redirect URI da dare al provider è questo seguito da `/api/auth/oidc/callback` |

### Log

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` |
| `LOG_RETENTION_DAYS` | `30` | Giorni di storico dei log tenuti su disco (la pagina **Log**), oggi compreso. `0`: per sempre |
| `LOG_MAX_SIZE_MB` | `500` | Spazio massimo di tutta la cartella dei log; oltre, si tolgono prima i giorni più vecchi. `0`: nessun limite |
| `LOG_DIR` | `<cartella del database>/logs` | Dove si tiene lo storico dei log |

### Rip automatico

Vedi [Rip automatico](usage.md#rip-automatico). Serve il servizio `makemkv`.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `RIP_ENABLED` | `false` | Fa il rip dei dischi dei film che finiscono di scaricare nella cartella dei download |
| `RIP_SOURCE_DIR` | `/downloads` | Senza `DATA_DIR`: la cartella dei download, come la vede il backend |
| `RIP_WORK_DIR` | `<WATCH_DIR>/.wayfinderr` | Senza `DATA_DIR`: cartella condivisa con il runner di MakeMKV (lavori, rip in corso) |
| `RIP_EXISTING` | `false` | Fa il rip anche dei download già presenti quando il rip si accende la prima volta |
| `RIP_QUIET_MINUTES` | `10` | Un download è completo quando dentro non cambia niente per questo tempo |
| `RIP_MIN_LENGTH` | `2700` | Secondi: i titoli più corti non sono mai il film |
| `RIP_LANGUAGE` | `it` | Lingua tenuta sempre (ISO 639-1), oltre a quella originale del film. Il merge vuole `it` |
| `TMDB_API_KEY` | – | Chiave API di themoviedb.org (v3) o token di accesso in lettura. Vuota, si imposta in **Impostazioni** → *Rip*. Senza, ogni rip aspetta una scelta, e i torrent si riconoscono solo dai nomi nella stessa lingua |
| `TMDB_LANGUAGE` | `it-IT` | Lingua del titolo usato per il nome del file |
| `TMDB_API_URL` | `https://api.themoviedb.org/3` | Indirizzo dell'API di TMDB (un proxy, i test) |

### Strumenti

Ci sono tutti nell'immagine Docker; in locale installali, oppure indica dove stanno con queste.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `UNRAR_PATH` | `unrar` | unrar, per gli archivi RAR (Windows: `C:/Program Files/WinRAR/UnRAR.exe`) |
| `MAKEMKVCON_PATH` | – | Solo per il servizio di Windows, che lo imposta da sé: `makemkvcon` di MakeMKV installato su questo PC, al posto del container; `auto` lo cerca dove si installa. Cambia le impostazioni di MakeMKV dell'utente con cui gira Wayfinderr |
| `MKVMERGE_PATH` | `mkvmerge` | mkvmerge (MKVToolNix): rip di un Blu-ray senza MakeMKV, unione dei dischi |
| `SEVENZIP_PATH` | `7zz` | 7-Zip: legge una ISO senza MakeMKV |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg 7+ con l'ingresso `dvdvideo`: rip di un DVD senza MakeMKV |
| `FFPROBE_PATH` | `ffprobe` | ffprobe: le tracce di ogni file |

### Merge

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `MERGE_ENABLED` | `false` | Unisce due rip di un film con Dyadrr (servono il servizio `dyadrr` e `RIP_LANGUAGE=it`). Vedi [Merge con Dyadrr](usage.md#merge-con-dyadrr) |
| `MERGE_VIDEO_CHECK` | `off` | Il controllo del video di Dyadrr quando i punti di controllo di una coppia non vanno d'accordo: `off`, `diagnose` (il rifiuto dice se il video è a uno spostamento costante) o `merge` (la coppia si può unire allo spostamento del video, dopo che lo confermi). Decodifica il video: minuti in più con poche CPU. Il valore iniziale: lo cambia **Impostazioni** → *Merge*. Vedi [Controllo del video](usage.md#merge-con-dyadrr) |
| `LOCAL_RELEASE_DIR` | – | Senza `DATA_DIR`: la cartella di pubblicazione di una pubblicazione locale, come la vede il backend: un film pubblicato in locale va in coppia dove è in seeding, e Dyadrr lo legge lì. Vuota: non montata |

### Pubblicazione

Il modulo della pubblicazione (le pagine **Mancanti** e **Piano**): le serie, le saghe e le collezioni che hai caricato su un tracker UNIT3D e le parti che lì mancano ancora, e il piano dei film da pubblicare. Vedi [Mancanti](usage.md#mancanti) e [Piano](usage.md#piano). Gira dentro il backend, in un suo thread, sullo stesso database.

Solo `PUBLISH_ENABLED` si legge soltanto dall'ambiente. Le altre impostazioni sono anche nell'interfaccia (**Impostazioni** → *Pubblicazione*, *Webhook* e *ListO*, solo amministratori): una variabile impostata qui vince sempre e là il campo è bloccato; tolta (o vuota), vale il valore salvato nell'interfaccia, altrimenti il predefinito. Le chiavi non si rivedono mai.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `PUBLISH_ENABLED` | `false` | Accende il modulo: le pagine **Mancanti** e **Piano**, il controllo notturno e le ricerche su Prowlarr |
| `UNIT3D_URL` | – | L'indirizzo del tracker, es. `https://tracker.example.org` |
| `UNIT3D_API_KEY` | – | La tua chiave API sul tracker (impostazioni → chiave API): i tuoi upload e i torrent di una serie, di una saga, di un film |
| `MDBLIST_API_KEY` | – | Chiave di mdblist.com (preferenze dell'account): solo per le collezioni di film o di serie dalle liste di MDBList |
| `PROWLARR_URL` | – | L'indirizzo di Prowlarr, es. `http://192.0.2.10:9696`: la versione migliore di ogni film, e i dischi completi del piano |
| `PROWLARR_API_KEY` | – | La chiave API di Prowlarr (Settings → General) |
| `PROWLARR_RECHECK` | `7d` | Ogni quanto si cerca di nuovo ogni film su Prowlarr: giorni (`7d`) od ore (`36h`) |
| `QUALITY_LADDER_MOVIES` | `2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL` | La [scaletta delle qualità](usage.md#scaletta-delle-qualità) dei film: gradini «risoluzione tipo» (Remux o WEB-DL, gli unici tipi accettabili), dal migliore, separati da virgole; un gradino contiene quel tipo da quella risoluzione in su, un Full Disc vale come Remux; quello che non sta su nessun gradino non conta. Anche in *Impostazioni* → *Pubblicazione*, *Scalette delle qualità* |
| `QUALITY_LADDER_SERIES` | `2160p WEB-DL, 1080p WEB-DL` | La scaletta delle serie, scritta allo stesso modo |
| `PUBLISH_CHECK_AT` | `04:00` | Ora del controllo notturno, nel fuso orario del backend: UTC in Docker, se non aggiungi `TZ` (es. `TZ=Europe/Rome`) all'`environment` del backend |
| `SERIES_FILE_NAME` | `{serie}_{SxxExx}_{episodio}.{servizio}` | Come si chiamano i file delle [serie](usage.md#le-serie-nel-piano), senza l'estensione: `{serie}` e `{SxxExx}` servono, `{episodio}`, `{servizio}` e `{anno}` no (in inglese `{series}`, `{episode}`, `{service}`, `{year}`) |
| `SERIES_SERVICES` | Netflix, Amazon, Disney+… | I servizi di streaming, `Nome = TAG`, uno per riga (in `.env`, separati da virgole): il nome nel file, il tag nel nome di release. L'elenco sostituisce quello predefinito |
| `SERIES_RELEASE_NAME` | `{serie}.{SxxExx}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}` | Il nome di release di un episodio, e di un pack, dove `{SxxExx}` è solo la stagione; una parte vuota sparisce con il suo punto |
| `SERIES_METHOD` | `single` | Come partono gli episodi: `single` ognuno per conto suo, `pack` una stagione alla volta, quando ci sono tutti. Ogni serie del Piano, e ogni stagione, può fare diversamente |
| `SERIES_AFTER` | `upload` | Cosa fa un episodio o un pack quando è pronto: `upload` sui server, `local` pubblicazione su questa macchina, `pause` finché non lo dici tu. Ogni serie del Piano può fare altro |
| `FILM_WEB_FILE_NAME` | `{titolo}_{anno}.{servizio}` | Come si chiamano i file dei [film WEB-DL](usage.md#i-film-da-un-web-dl), senza estensione: `{titolo}` e `{servizio}` servono, `{anno}` no (`{title}`, `{service}`, `{year}` in inglese). I servizi sono quelli di `SERIES_SERVICES` |
| `FILM_WEB_RELEASE_NAME` | `{titolo}.{anno}.{versione}.{risoluzione}.{servizio}.WEB-DL.{DV}.{HDR}.{audio}.{lingue}.{video}-{tag}` | Il nome di release di un film WEB-DL: `{titolo}` e `{anno}` servono; una parte vuota sparisce con il suo punto. I film rippati tengono il loro |
| `FILM_WEB_AFTER` | `upload` | Cosa fa un film WEB-DL quando è pronto: `upload` sui server, `local` pubblicazione su questa macchina, `pause` finché non lo dici tu |
| `PLAN_WEBHOOK_URL` | – | Indirizzo chiamato quando un film entra nel piano ([Webhook del Piano](usage.md#webhook-del-piano)); vuoto: nessuna chiamata |
| `PLAN_WEBHOOK_METHOD` | `POST` | `POST`, `PUT`, `PATCH` o `GET` (mandato senza corpo) |
| `PLAN_WEBHOOK_HEADERS` | – | Intestazioni della chiamata, una `Nome: valore` per riga (nel `.env` separale con `\n`), es. `Authorization: Bearer …`; trattate come una chiave, mai rimostrate |
| `PLAN_WEBHOOK_BODY` | – | Modello del corpo con i segnaposto, es. `{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}`; vuoto: tutti i valori in JSON |
| `LISTO_URL` | – | Indirizzo di [ListO](usage.md#listo), es. `https://list.example.org`; vuoto: spento. Ogni utente collega la sua lista con un token, dal menu dell'account: per quello non c'è una variabile |

Il controllo vuole anche `TMDB_API_KEY` (sopra): le stagioni di una serie, i film di una saga, e i film aggiunti al piano.

## Frontend (alla build)

Compilate da `next build` (`npm run build`, o gli argomenti della build Docker): cambiarle vuol dire
rifare la build.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `BACKEND_URL` | `http://wayfinderr-backend:3001` (immagine Docker), `http://localhost:3001` (in locale) | Dove il server del frontend inoltra `/api`, `/health` e `/ws` |
| `APP_VERSION` | versione di `package.json` | Versione mostrata nella barra laterale (la CI passa il tag della release) |
| `GIT_COMMIT` | `git rev-parse HEAD` | Commit mostrato accanto alla versione |
| `NEXT_DIST_DIR` | `.next` | Cartella della build (lo script degli screenshot ne usa una sua) |

## Frontend (HTTPS)

Lette quando parte il frontend (`npm start`, l'immagine Docker). Senza `HTTPS_DOMAIN` il frontend
serve l'app sulla sua porta in HTTP semplice, come sempre; con, la stessa porta parla solo HTTPS,
con il certificato copiato a mano. Vedi [HTTPS integrato](deployment.md#https-integrato).

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `HTTPS_DOMAIN` | – | Il dominio dell'app, per esempio `wayfinderr.example.com` (un nome host, senza wildcard né porta): accende l'HTTPS. Il certificato deve coprirlo. Un valore sbagliato ferma il frontend con il motivo nel log |
| `HTTPS_CERT_DIR` | `certs` nella cartella del frontend (`/app/certs`, il volume `wayfinderr-certs`, nell'immagine) | Cartella con `fullchain.pem` e `privkey.pem`, ricaricati quando cambiano |
| `PORT` | `3000` | La porta dell'app: HTTP semplice, o HTTPS con `HTTPS_DOMAIN` (Next.js gira allora sulla 3100, solo su `127.0.0.1`). In Docker, pubblicala sulla porta dell'host che preferisci (`"8443:3000"`) |
| `LISTEN_HOST` | – | L'indirizzo su cui risponde l'app in HTTP semplice; vuoto: tutti |

`HTTPS_CERT_SOURCE`, `ACME_*`, `HTTPS_PORT` e `HTTP_PORT` (Let's Encrypt e le porte 443 e 80, fino
alla 0.41) non si leggono più: se una è ancora impostata, il log lo dice.

## Container di MakeMKV

Il servizio `makemkv`: [jlesage/makemkv](https://github.com/jlesage/docker-makemkv) più il runner
dei rip. Le sue impostazioni (`USER_ID`, `GROUP_ID`, `TZ`, la password dell'interfaccia…) sono
nella documentazione di jlesage; imposta `USER_ID`/`GROUP_ID` sul proprietario della cartella
osservata.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `MAKEMKV_KEY` | `BETA` | Chiave di registrazione, o `BETA` per la chiave beta gratuita |
| `WAYFINDERR_RUNNER` | `1` | `0` spegne il runner dei rip (resta solo l'interfaccia di MakeMKV) |
| `WAYFINDERR_CACHE_MB` | `1024` | Cache di lettura di un rip |
| `WAYFINDERR_POLL_SECONDS` | `3` | Ogni quanto il runner cerca lavori nuovi |

## Container di ITTUP

Il servizio `ittup`: [ITTUP](https://pypi.org/project/ittup/) come è pubblicato, più il runner della
[pubblicazione locale](usage.md#con-ittup). Le sue chiavi si impostano in **Impostazioni** →
*Pubblicazione locale*, non qui.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `ITTUP_CONFIG_DIR` | `/ittup` | Nel **backend**: dove vede il volume di ITTUP (`ittup-config`), con dentro `ittup_config/ittup.json`. *Fissa nel compose*, allo stesso percorso nei due container |
| `WAYFINDERR_DATA_DIR` | `/data` | La cartella unica, come la vede ITTUP: lo stesso percorso che nel backend e in qBittorrent. *Fissa nel compose* |
| `WAYFINDERR_POLL_SECONDS` | `1` | Ogni quanto il runner cerca lavori nuovi |

## Nell'interfaccia web

| Dove | Cosa |
|---|---|
| **Server** | Server di destinazione: tipo, accesso SSH, cartella remota, regola sulle tracce (salta i file senza italiano, o carica sempre), token Ultra-API, impostazioni della pubblicazione sul tracker |
| **Client** | Client qBittorrent: accesso alla WebUI, categoria, regole di rimozione, pausa con poco spazio, pubblicazione locale; un client di un'altra macchina ha il ruolo *solo ricerca*: solo cercato per i gemelli, con un accesso SSH e la sua cartella dei download per recuperarli ([Guida](usage.md#merge-con-dyadrr)) |
| **Impostazioni** → *Rip* | Percorsi mai passati al rip, cartelle mai cercate, "i download arrivano completi" |
| **Impostazioni** → *Merge* | Le scelte di Dyadrr (fisse o chieste ogni volta), cosa succede ai due file dopo un merge, il file unito caricato a mano (il predefinito) o subito |
| **Impostazioni** → *Pubblicazione locale* (amministratori) | Dove va un film rippato o unito quando è pronto, le chiavi di ITTUP (tracker, TMDB, TheTVDB, host delle immagini), screenshot, categorie ed etichetta in qBittorrent ([Guida all'uso](usage.md#con-ittup)) |
| **Impostazioni** → *Compose* (amministratori) | Niente da cambiare: le variabili che si impostano solo qui, con il valore in uso ([Guida all'uso](usage.md#variabili-del-compose)) |
| **Utenti** (amministratori) | Gli utenti: aggiungi, nuova password, attiva/disattiva, rendi o togli amministratore, uscita da tutti i dispositivi, nuova chiave API, elimina ([Guida](usage.md#utenti)) |
| **Accesso** (amministratori) | Durata della sessione e rinnovo durante l'uso, accesso con OIDC e la sua **Prova** (`SESSION_TTL`, `SESSION_SLIDING`, `OIDC_*`, `PUBLIC_URL`: vince il compose) |
| **Impostazioni** → *Pubblicazione*, *Webhook* e *ListO* (amministratori) | Impostazioni di tracker, MDBList e Prowlarr (`UNIT3D_*`, `MDBLIST_API_KEY`, `PROWLARR_*`, `PUBLISH_CHECK_AT`, `PLAN_WEBHOOK_*`, `LISTO_URL`: vince il compose) e l'import da bookrr ([Guida](usage.md#mancanti)) |
| **Mancanti** | Qualità minima, gruppi di release bannati, liste di film o di serie seguite su MDBList, le scelte su ogni parte |
| **Piano** | I film da pubblicare, la loro versione e i loro .torrent; in **Scarica**, il client, la categoria, i tag e la cartella dove vanno le sorgenti di solito ([Guida](usage.md#piano)) |
| Menu dell'account | Cambio password, la tua chiave API (`X-Api-Key`), la tua lista su [ListO](usage.md#listo), collega o scollega il tuo account OIDC, uscita da tutti i dispositivi (i tuoi) |
| Barra laterale | Tema e colore d'accento (tenuti nel browser) |
