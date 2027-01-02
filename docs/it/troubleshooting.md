# Problemi comuni

[English](../en/troubleshooting.md)

I problemi frequenti e cosa fare. I comandi sono per Docker Compose; in locale leggi il terminale
del backend invece di `docker compose logs`. La pagina **Log** mostra lo stesso log, con i filtri,
senza terminale.

- [Installazione e avvio](#installazione-e-avvio)
- [Accesso](#accesso)
- [Server](#server)
- [Caricamenti](#caricamenti)
- [Rip](#rip)
- [Pulizia dei torrent e pubblicazione](#pulizia-dei-torrent-e-pubblicazione)
- [Merge](#merge)
- [Mancanti](#mancanti)
- [Piano](#piano)
- [Database](#database)
- [Chiedere aiuto](#chiedere-aiuto)

## Installazione e avvio

### La porta 3000 o 5800 è già occupata

C'è qualcos'altro in ascolto (anche sulla 3001 del backend, in locale). Trovalo (`lsof -i :3000`,
su Windows `netstat -ano | findstr :3000`) o pubblica un'altra porta in `docker-compose.yml`:

```yaml
services:
  wayfinderr-frontend:
    ports:
      - "3100:3000"
```

### La pagina è bianca, o "The backend is not reachable right now"

Il browser parla solo con il frontend, che inoltra `/api`, `/health` e `/ws` al backend su
`BACKEND_URL`, compilato nell'immagine (predefinito `http://wayfinderr-backend:3001`).

```bash
docker compose ps
docker compose logs --tail 50 wayfinderr-backend
curl http://localhost:3000/health
docker compose exec wayfinderr-frontend wget -qO- http://wayfinderr-backend:3001/health
```

I due container devono stare su una stessa rete Docker, e il backend deve essere raggiungibile come
`wayfinderr-backend`. Per un altro indirizzo ricostruisci il frontend con `--build-arg
BACKEND_URL=...`; in locale imposta `BACKEND_URL` in `frontend/.env` e riavvia `npm run dev` (rifai
la build per `npm start`). Poi ricarica la pagina senza cache (Ctrl+Maiusc+R).

### Il backend si ferma all'avvio

```bash
docker compose logs --tail 50 wayfinderr-backend
```

Di solito il volume dei dati non è scrivibile, la cartella osservata non è montata, o una migrazione
è fallita (il log dice quale). In locale, `npm run db:deploy` crea o aggiorna il database.

## Accesso

### Dov'è il codice di configurazione?

È scritto nel log del backend finché non esiste un utente:

```bash
docker compose logs wayfinderr-backend | grep "setup code"
```

Viene registrato come avviso (non si vede con `LOG_LEVEL=error`). Ogni avvio senza utenti scrive un
codice casuale nuovo: usa l'ultimo, o fissalo con `WAYFINDERR_SETUP_CODE`. Chi lo ha può creare
l'amministratore.

### Password dimenticata

Un amministratore dà all'utente una password nuova: **Utenti** → **⋯** → **Nuova password…**. Se
nessun amministratore riesce a entrare, dalla riga di comando:

```bash
docker compose exec wayfinderr-backend node dist/cli.js user-password <username>
```

Scrive una password nuova a caso, da cambiare al prossimo accesso, e fa uscire quell'utente da tutti
i dispositivi. `user-list` elenca gli utenti; `user-enable` e `user-admin` riattivano un utente
disattivato o lo rendono amministratore. Come ultima risorsa `reset-auth` cancella tutti gli utenti
e le impostazioni della pagina **Accesso** (server e cronologia restano): riapri la pagina, torna la
schermata di configurazione con un codice nuovo nel log. In locale:
`cd backend && npm run build && node dist/cli.js <comando>`. Vedi
[Nessuno riesce a entrare](usage.md#nessuno-riesce-a-entrare).

### "This user is disabled: ask an administrator"

La password è giusta, ma un amministratore ha disattivato l'utente: riattivalo (**Utenti** → **⋯** →
**Riattiva**, o `node dist/cli.js user-enable <username>`).

### Esce prima (o dopo) del previsto

Un accesso dura la **Durata della sessione** della pagina **Accesso** (7 giorni se non cambiata),
rinnovata durante l'uso se **Rinnova durante l'uso** è acceso. Una durata più breve chiude subito
anche le sessioni più vecchie. `SESSION_TTL` e `SESSION_SLIDING` nel `.env` vincono sulla pagina; un
valore non valido si ignora con `Invalid value in compose: ignored` nel log.
`node dist/cli.js auth-status` dice cosa vale e da dove arriva.

### Accesso con OIDC

**Manca il pulsante "Accedi con …".** Compare quando **Attivo** è acceso e issuer, client ID e
indirizzo pubblico sono impostati (pagina Accesso, o `OIDC_*` e `PUBLIC_URL` nel `.env`).
`node dist/cli.js auth-status` dice cosa vale.

**Il provider dice che il redirect URI non è ammesso** (`redirect_uri mismatch`, `Invalid
redirect URI`…). Il provider deve avere esattamente il **Redirect URI** della pagina Accesso:
l'**Indirizzo pubblico** seguito da `/api/auth/oidc/callback`. L'indirizzo pubblico è quello nella
barra degli indirizzi del browser (schema, host e porta), anche dietro un reverse proxy.

**"Questo account … non è collegato a nessun utente".** Accedi con la password e collegalo dal
menu dell'account (**Collega a …**). Ogni utente collega il suo; un amministratore non può
collegarlo al posto suo.

**"Questo account … è già collegato a un altro utente".** Un account del provider va con un solo
utente: prima scollegalo da lì (menu dell'account, **Utenti** → **⋯** → **Scollega da …**, o
`node dist/cli.js oidc-unlink <username>`).

**"L'accesso ha richiesto troppo tempo o è partito da un altro browser".** L'accesso deve tornare
entro 10 minuti, nello stesso browser che l'ha avviato. Riprova.

**"… non ha confermato chi sei"**, o la **Prova** fallisce. Il provider non è raggiungibile dal
backend, l'issuer non è esattamente quello del suo documento di discovery (conta anche una `/`
finale), o client ID o secret sono sbagliati: il log del backend ha `OIDC provider unreachable` o
`OIDC sign-in refused` con il motivo. Intanto la password funziona sempre; `node dist/cli.js
oidc-off` spegne OIDC quando era impostato nella pagina Accesso.

### "Too many attempts: try again in N min"

5 accessi falliti (o codici di configurazione, o password attuali) in 15 minuti dallo stesso client
lo bloccano finché l'errore più vecchio non ha 15 minuti. Aspetta, o riavvia il backend (il conto è
in memoria). Il client è l'indirizzo che il reverse proxy passa in `X-Forwarded-For` (con l'HTTPS
integrato, l'indirizzo che vede il frontend); senza nessuno dei due, tutti i dispositivi condividono
un solo conto.

### Uscito da tutti i dispositivi

È normale dopo **Cambia password** (esce da tutti gli altri dispositivi) o **Esci da tutti i dispositivi**.
Le sessioni finiscono anche dopo 30 giorni.

### "Cross-site request refused" dietro un reverse proxy

Il reverse proxy deve passare l'header `Host` originale: il backend lo confronta con l'`Origin`
della pagina quando il browser non manda `Sec-Fetch-Site`. Traefik e Pangolin lo fanno di base; in
nginx usa `proxy_set_header Host $host;`. Punta il proxy al frontend, mai al backend. Vedi
[Messa in servizio](deployment.md#reverse-proxy-https). Con l'HTTPS integrato, apri l'app
all'indirizzo che il browser mostra per lei, non con un altro nome della stessa macchina.

### Niente aggiornamenti dal vivo dietro un reverse proxy

Il WebSocket è `/ws` sullo stesso indirizzo della pagina. Traefik e Pangolin non vogliono altre
impostazioni; nginx vuole `proxy_http_version 1.1` e gli header `Upgrade`/`Connection` per `/ws`
(esempio in [Messa in servizio](deployment.md#nginx)). La barra di stato in basso dice *Dal vivo* quando
è collegato.

## HTTPS

Riguardano l'[HTTPS integrato](deployment.md#https-integrato). Il suo stato è nel log del frontend:
`docker compose logs wayfinderr-frontend | grep https`.

### Il frontend si ferma all'avvio: `HTTPS_DOMAIN must be a host name` (o `not a wildcard`)

`HTTPS_DOMAIN` è solo l'indirizzo dell'app: `wayfinderr.example.com`, senza `https://`, porta o
`*`. Un certificato wildcard va bene; il dominio è il nome che copre.

### La pagina non si apre, e il log dice `HTTPS on port 3000 not started yet: no certificate yet`

Con `HTTPS_DOMAIN` la porta risponde solo quando il certificato è nel volume: copia `fullchain.pem`
e `privkey.pem` (passo 4 di [HTTPS integrato](deployment.md#https-integrato)). L'HTTPS parte in pochi
secondi, senza riavviare.

### Il browser dice che la connessione è stata reimpostata, o `ERR_SSL_PROTOCOL_ERROR` su `http://`

Con `HTTPS_DOMAIN` la porta parla solo HTTPS, senza redirect: apri `https://<dominio>:<porta>`.

### `certificate … not used (…)`

I file nuovi sono stati rifiutati, e resta il certificato in uso:

- `the certificate is for …, not wayfinderr.example.com`: un altro dominio, o un wildcard di un altro
  livello (`*.example.com` non copre `a.wayfinderr.example.com`).
- `privkey.pem is not the key of the certificate`: la chiave di un altro certificato; oppure i due
  file sono stati copiati uno alla volta e il secondo non c'è ancora (si sistema da solo quando
  arriva).
- `the certificate expired on …`, `valid only from …`: fuori dalle sue date (controlla anche
  l'orologio).
- `not a PEM certificate` / `not a PEM private key`: un altro formato (DER, PKCS#12): convertilo in
  PEM.

### Il browser dice che il certificato non è valido

Il certificato è autofirmato o di un altro dominio, o manca la catena: `fullchain.pem` deve
contenere il certificato **e** gli intermedi (il `fullchain.pem` di certbot, non `cert.pem`).

### `the certificate expires in N days and no new one has arrived`

Rinnova il certificato dove l'hai preso e copia i due file nuovi: vengono usati senza riavviare.

### `… no longer used (Let's Encrypt and the ports 443 and 80 were removed)`

In `.env` c'è ancora un'impostazione della 0.38–0.41 (`HTTPS_CERT_SOURCE`, `ACME_*`, `HTTPS_PORT`,
`HTTP_PORT`; nel log del backend, `HTTPS_CERT_SSH_HOST is no longer supported`): toglila, e togli
anche `COMPOSE_FILE`. Ora è la porta dell'app a parlare HTTPS: vedi
[HTTPS integrato](deployment.md#https-integrato).

## Server

### Il test fallisce

**Test** controlla lo spazio libero (Ultra-API, o via SSH) e l'accesso SSH/SFTP, e dice quale
parte non va.

- SSH: prova lo stesso accesso dalla macchina dove gira Wayfinderr (`ssh -p <porta> <utente>@<host>`).
  Un server salvato senza password usa la chiave in `SSH_PRIVATE_KEY_PATH`: con Docker il file della
  chiave dev'essere montato nel container del backend e leggibile da lui.
- Ultra-API: controlla l'endpoint (`https://<utente>.<host>.usbx.me/ultra-api/get_diskquota`) e il
  token, a mano:
  ```bash
  curl -H "Authorization: Bearer <token>" https://<user>.<host>.usbx.me/ultra-api/get_diskquota
  ```
- La cartella remota viene creata se manca: l'utente SSH deve poterlo fare.

### `SSH host key of … changed: expected SHA256:…, got SHA256:…`

Il server (o la macchina di una pubblicazione locale) ha risposto con una chiave dell'host SSH
diversa da quella tenuta alla prima connessione, quindi Wayfinderr non gli ha mandato niente. O il
server è stato reinstallato o spostato, o qualcosa tra Wayfinderr e il server si sta spacciando per
lui.

Confronta la chiave nuova con quella del server, da una console o dal pannello del provider:
`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` (o quella `ecdsa`/`rsa`). Se corrisponde,
**Server** → modifica il server → **Chiave dell'host** → **Dimentica**, poi **Test**: si tiene la chiave
nuova. Per una pubblicazione locale: **Client** → modifica il client. Se non corrisponde, non
dimenticare niente.

### Un server mostra "Online via SSH", o "Unreachable"

**Collegato via SSH**: l'API dello spazio non ha risposto, quindi lo spazio libero è stato letto via
SSH (la quota dell'utente, altrimenti il disco della cartella di caricamento) e il server accetta
ancora caricamenti. **Irraggiungibile**: non hanno risposto né l'API né SSH; il server non accetta
caricamenti.

Il servizio Ultra-API sul server potrebbe essersi fermato. **Riavvia l'API** nella pagina **Server**
lancia via SSH lo script Ultra-API di Ultra e sceglie *Restart*, come farlo a mano:

```bash
bash <(wget -qO- https://scripts.ultra.cc/util-v2/Ultra-API/main.sh)
```

(poi `3` per *Restart*). Accendi **Restart automatically when unreachable** perché lo faccia da
solo, al massimo una volta ogni 15 minuti per server. Se il riavvio riesce ma l'API resta
irraggiungibile, controlla l'endpoint e il token.

## Cartelle

### «Tutto è fermo finché non confermi le cartelle»

Ora il compose monta una sola cartella (`DATA_DIR`) e Wayfinderr aveva dei file di prima. Apri
**Impostazioni** → *Cartelle*, indica dov'è ogni cartella e conferma
([Installazione](installation.md#una-cartella-per-tutto)).

### Una cartella viene rifiutata

- *devono essere separate*: una cartella non può essere un'altra, né starci dentro: i suoi file si
  prenderebbero due volte.
- *è su un altro disco*: una cartella montata dentro `DATA_DIR` da un altro disco (o un volume btrfs o ZFS
  a sé) non si può usare: spostarci un file sarebbe una copia.
- *non si può creare*, *non si può scrivere*: controlla il proprietario e i permessi sull'host.
- *… in corso: cambia le cartelle quando ha finito*: sotto un rip, un merge o un caricamento non cambia
  niente.

## Caricamenti

### Un file non viene preso

- Dev'essere un `.mkv` dentro la cartella dei rip o, per un WEB-DL, nella sua (sottocartelle comprese), e
  la sua dimensione dev'essere ferma da 30 secondi: MakeMKV potrebbe ancora scriverlo. In `merge` si
  prendono solo i film uniti da Dyadrr.
- Docker Desktop (Windows/macOS) e le condivisioni di rete non passano gli eventi sui file: imposta
  `WATCH_USE_POLLING=true`. La nuova scansione ogni 30 secondi prende i file comunque, entro un
  minuto o due.
- Controlla in **Impostazioni** → *Cartelle* che la cartella **Rip** sia quella in cui arrivano i file:
  ```bash
  docker compose exec wayfinderr-backend ls -la /data/rip/
  ```

### Saltato: "No Italian audio or subtitles"

La regola sulle tracce del server salta i file senza italiano. Controlla le tracce:

```bash
docker compose exec wayfinderr-backend ffprobe -v error -show_entries stream=codec_type:stream_tags=language "/data/rip/<file>.mkv"
```

Se l'italiano manca, saltarlo è giusto. Per caricare comunque questi file, imposta la **Media
policy** del server su *Carica sempre*, poi **Riprova** sul caricamento. Con il merge acceso, un file
così viene invece tenuto per un merge (vedi [Merge](usage.md#merge-con-dyadrr)).

### Fermo in coda, o fallisce

- Ogni server che potrebbe tenere il file potrebbe essere occupato (un caricamento per server) o
  pieno: la dashboard mostra il loro spazio libero.
- I caricamenti falliti mostrano l'errore nella loro pagina; **Riprova** li rimette in coda.
  Controlla l'accesso SSH con **Test** sul server.
- "Permission denied" scrivendo il file locale (spostare un rip, `DELETE_AFTER_UPLOAD`): il
  container del backend deve poter scrivere la cartella osservata (niente `:ro` sul suo mount).

### Una pagina è lenta ad aprirsi

Con `LOG_LEVEL=debug` il log del backend scrive *Slow request* per ogni richiesta sopra il mezzo
secondo, con il suo indirizzo (`path`) e il suo tempo (`ms`): metti quelle righe nella issue.

### Caricamenti lenti

Il caricamento va in SFTP dalla macchina dove gira Wayfinderr: il limite è la sua banda in uscita.
Vanno insieme `MAX_CONCURRENT_UPLOADS` caricamenti, al massimo uno per server.

### Un download dal browser si ferma, o arriva più corto

- **Scarica** manda il file mentre lo legge dal disco. Il proxy del frontend chiude una connessione
  ferma da 5 minuti: un download messo in pausa nel browser più a lungo si ferma. Riprendilo: il
  browser chiede la parte che manca (`Range`), non ricomincia da capo.
- Un reverse proxy davanti a Wayfinderr può interromperlo prima, o tenere tutto il file prima di
  mandarlo: spegni il buffering delle risposte e alza il suo timeout di lettura per `/api/uploads/`
  (nginx: `proxy_buffering off; proxy_read_timeout 1h;`).
- **Scarica** non c'è: il file non è più su questa macchina (caricato con `DELETE_AFTER_UPLOAD=true`,
  cancellato dopo un merge), o è un film pubblicato in locale, letto dove è in seeding (scarica il
  suo .torrent).
- Un estratto fallisce con `La durata del film non è nota`: il file è stato letto prima che se ne
  salvasse la durata. **Rileggi** nella sua pagina, o taglia l'estratto da un punto.
- **Scarica tutti e due** nel report dà un estratto solo: il browser ha bloccato il secondo download.
  Permetti al sito di scaricare più file (Chrome lo chiede una volta, nella barra degli indirizzi) e
  clicca di nuovo.
- Un estratto mostra qualche secondo prima del punto chiesto: il video si copia senza ricodificare,
  quindi parte dal fotogramma chiave precedente. Il suo tempo parte da 0; il nome dice da dove viene.

## Rip

### Non parte nessun rip

La pagina **Rip** dice in cima cosa manca: il runner di MakeMKV non collegato (avvia il servizio
con `--profile makemkv`, `WAYFINDERR_RUNNER=1`), TMDB non configurato, la cartella dei download non
montata. Un download passa al rip solo quando dentro non cambia niente per `RIP_QUIET_MINUTES`; i
download già presenti quando il rip è stato acceso compaiono come saltati (*Fai il rip comunque*). Un
percorso che corrisponde a una regola di esclusione viene saltato apposta (**Impostazioni** → *Rip*).

Su Windows con l'installatore, «MakeMKV non trovato» vuol dire che MakeMKV non è installato nella sua
cartella solita (`C:\Program Files (x86)\MakeMKV`): appena lo installi i rip in attesa partono.

### "Needs attention"

Il rip non ha indovinato: più titoli lunghi, un riconoscimento TMDB incerto, nessuna traccia
italiana, più dischi. Con *Scegli…* scegli il titolo e/o il film, e va avanti. Vedi
[Rip automatico](usage.md#rip-automatico).

### MakeMKV fallisce

Una chiave `BETA` scaduta, un crash, un download rovinato. Il menu del rip → *Rip senza MakeMKV*
fa invece il rip di un disco non cifrato con mkvmerge o ffmpeg (vedi
[Rip senza MakeMKV](usage.md#rip-senza-makemkv)). L'interfaccia di MakeMKV sulla porta 5800 mostra
il suo log.

Su Windows la chiave da rinnovare è quella in **Impostazioni** → *Rip*: il servizio ha un account suo e
non vede quella inserita nella finestra di MakeMKV.

### Un Blu-ray rippato senza MakeMKV ha tutte le tracce `und`

Prima della 0.62.2, un Blu-ray a cui mancano i file `BDMV/CLIPINF/*.clpi` usciva dal rip senza
MakeMKV senza la lingua di nessuna traccia (mkvmerge la legge solo da lì): nessuna traccia italiana
trovata, e l'unione lo rifiutava. Ora le lingue vengono dalla playlist: rifai il rip del disco. Il log
dice `Languages of N tracks taken from the playlist`.

### Il container di MakeMKV non riesce a scrivere la cartella osservata

Imposta i suoi `USER_ID`/`GROUP_ID` sul proprietario di `DATA_DIR`. I rip automatici si scrivono in
`/data/.wayfinderr` e li sposta il backend; un rip avviato a mano nella sua interfaccia vuole `/data/rip`
come cartella di uscita.

## Pulizia dei torrent e pubblicazione

- **Il torrent non viene tolto**: si toglie da solo solo con una corrispondenza al 100%; sotto,
  compare un suggerimento e **Togli il torrent adesso** nella pagina del caricamento. I nomi generici
  (`title_t00.mkv`) non corrispondono mai: rinomina il file, o fai il rip in una cartella con il
  nome del film. Imposta `TMDB_API_KEY` per riconoscere nomi in lingue diverse. Vedi
  [Togliere il torrent d'origine](usage.md#togliere-il-torrent-dorigine).
- **Prova il collegamento** sul client fallisce: accendi la WebUI di qBittorrent; da Docker usa
  `http://host.docker.internal:8080` (il compose lo mappa anche su Linux).
- **Il torrent di una pubblicazione non viene mai tolto**: è voluto, il torrent di un film che
  Wayfinderr ha pubblicato (su un server o in locale) resta in seeding per sempre. Il caricamento
  dice *seeds the release of …: it is never removed*; toglilo tu da qBittorrent se vuoi.
- **"mount its release folder (LOCAL_RELEASE_DIR) to pair it"**, o un film pubblicato in locale che
  manca in **In coppia…**: scegli la cartella di pubblicazione del client su questa macchina come
  **Seeding** in **Impostazioni** → *Cartelle* (senza `DATA_DIR`: `SEEDING_DIR` in `.env`, poi ricrea i
  container). Se è impostata, il file in seeding lì deve avere la dimensione di quello caricato: un
  file cambiato o spostato a mano non viene preso. Il log del backend dice quale (`docker logs
  wayfinderr-backend`, o **Log**, sorgente *backend*): all'avvio, `Release folder /seeding: N
  entries, X of Y films released locally found there`, o perché la cartella non si può leggere; poi
  una riga per ogni film lasciato fuori, `Released locally, not offered for a merge: <file>:
  <motivo>` con il percorso guardato:
  - `NOT_MOUNTED`: nel backend non sono impostate né `DATA_DIR` né `LOCAL_RELEASE_DIR`;
  - `NO_REMOTE_PATH`: Wayfinderr non sa dove la pubblicazione ha spostato il file;
  - `NOT_FOUND`: nessun file in `<cartella di pubblicazione>/<nome>/<nome>.mkv` (spostato o
    rinominato dopo la pubblicazione, o la cartella di pubblicazione del client non è quella
    montata);
  - `SIZE_MISMATCH`: c'è un file, con una dimensione diversa da quello caricato;
  - `UNREADABLE`: la cartella o il file non si possono leggere con l'utente del backend (`EACCES`).
- **Il Remote path di una pubblicazione è sbagliato, o il file risulta mancante**: quando il comando
  del tracker finisce con `DONE`, Wayfinderr cerca il file per la sua dimensione esatta, dove è stato
  pubblicato, altrimenti fino a 3 livelli sotto le cartelle di pubblicazione e di caricamento. Un
  file che il comando ha spostato lì viene seguito (`Release moved by the tracker command: <old> →
  <new>` nel log del backend); uno spostato altrove (una cartella di seeding fissa come
  `SHARED_QBIT_PATH`) non si trova: resta il percorso vecchio, il file risulta mancante e il log
  dice `Release not found after the tracker command`. Fai puntare l'uploader alla cartella di
  pubblicazione, o rimetti il file al suo posto e premi **Link**. `Cannot check where the release
  is` è un errore SSH o SFTP: non è cambiato niente.
- **Il comando del tracker non parte**: il server (o la macchina del client, per una pubblicazione
  locale) deve avere `tmux` e `bash`, e il comando deve funzionare lì in una shell di login. La
  scheda **Tracker** mostra la sua uscita.

### Una pubblicazione locale con ITTUP non parte

**Prova il collegamento** sul client, e **Impostazioni** → *Pubblicazione locale*, dicono cosa manca:

- **«Il container di ITTUP non è in funzione»**: `docker compose --profile ittup up -d`, o aggiungi
  `ittup` a `COMPOSE_PROFILES`; poi `docker compose logs ittup`.
- **«Il volume di ITTUP non è montato»**: il compose è di prima della 0.95.0. Prendi quello nuovo: anche
  il backend monta `ittup-config`.
- **«A ITTUP mancano alcune chiavi»**: la scheda le segna. Quella di TheTVDB serve anche per i film.
- **«… ha solo una chiave API»**: ITTUP entra in qBittorrent con nome utente e password.
- **«… non vede /data/seeding»**: qBittorrent non ha la cartella unica allo stesso percorso. Montala lì
  ([Installazione](installation.md#pubblicazione-locale-con-ittup)).

### Un film è sul tracker, ma «Non in seeding»

ITTUP l'ha caricato, ma il suo torrent non è in seeding in qBittorrent. La scheda **Tracker** dice perché:

- *non è nel client di download*: ITTUP non è riuscito ad aggiungerlo (lo dicono le righe della sua
  uscita). Scarica il .torrent dalla scheda e aggiungilo a qBittorrent, con `/data/seeding/<nome>` come
  percorso di salvataggio, e lasciagli controllare il file;
- *non trova il file*: qBittorrent non vede `/data` allo stesso percorso;
- *è fermo*: avvialo in qBittorrent.

Poi premi **Controlla di nuovo**. Non c'è niente da ricaricare.

## Merge

### Rifiutata con `CHECKPOINT_CONTRADICTION`, ma è lo stesso film

I due file si mettono in fila su una traccia audio che hanno tutti e due (di solito l'inglese), e
quelle due tracce possono non andare d'accordo tra loro di qualche fotogramma in alcuni tratti
mentre l'immagine è la stessa. **Analizza di nuovo** dà lo stesso risultato. Imposta **Controllo del
video** in **Impostazioni** → *Merge* (o `MERGE_VIDEO_CHECK` nel `.env`) su *Spiega i rifiuti*
e analizza di nuovo la coppia: il rifiuto dice allora se il video è a uno spostamento costante. Con
*Unisci allo spostamento del video* una coppia così si può unire allo spostamento del video, dopo
che lo scegli in **Unisci…** (vedi [Controllo del video](usage.md#merge-con-dyadrr)). Decodifica il
video: su una macchina con poche CPU l'analisi di quella coppia dura minuti in più.

### Idonea allo spostamento del video, rifiutata al merge con `CHECKPOINT_CONTRADICTION`

Prima della 0.58.1 il merge non passava il controllo del video a Dyadrr, che misura di nuovo prima di
unire: senza il video, una coppia idonea solo allo spostamento del video veniva rifiutata (#167).
Aggiorna Wayfinderr, poi sulla coppia (ora *Rifiutata*) usa **Analizza di nuovo**, con
**Controllo del video** ancora su *Unisci allo spostamento del video*, e **Unisci…** quando è idonea.

### `BAD_ARGUMENTS` dopo aver acceso il controllo del video

L'immagine di Dyadrr è più vecchia della 0.28.0 e non conosce `--video-check`: aggiornala
(`DYADRR_TAG`, `docker compose --profile merge pull`), o rimetti **Controllo del video** su
*Spento*.

### L'italiano finisce poco prima dei titoli di coda

Dove i due dischi sono diversi appena prima dei titoli (un altro mix del dialogo, titoli su nero
senza tagli di scena), Dyadrr non poteva controllare quel tratto e tagliava l'italiano prima. Da
Dyadrr 0.37.0 il tratto fino alla fine si controlla con la musica dei titoli, e con le immagini
quando la musica non basta. Se si ferma ancora prima, segna sulla linea del tempo del report dove
finisce il film in comune (dove cominciano i titoli): un segno oltre la fine misurata da Dyadrr la
allarga fin lì (`COMMON_BOUNDARY_EXTENDED`), a meno che Dyadrr trovi in mezzo il film a un altro
spostamento. Il segno si salva sulla coppia, senza un'analisi: **Unisci…** lo usa e lo verifica
(vedi *Punti segnati a mano* nella [Guida](usage.md#punti-segnati-a-mano-salvati-poi-uniti)); su
una coppia già unita la riapre. Il file unito resta tenuto finché non lo carichi tu, a meno che
le impostazioni del merge dicano *Caricalo subito*.

### Un gemello su un'altra macchina "non si può recuperare"

Il file tenuto dice perché, dopo *it cannot be fetched:*; **Recupera gemello…** lo controlla di nuovo.

- *the client has no SSH login*: imposta **Host SSH** e **Nome utente SSH** sul client di sola
  ricerca (pagina **Client**), poi **Prova**.
- *not found over SSH at …*: qBittorrent gira in un container e vede i suoi download sotto un altro
  percorso. Imposta sul client **Cartella dei download in qBittorrent** (`/downloads`) e **La stessa
  cartella via SSH** (`/srv/torrents`).
- *still downloading*: aspetta che il torrent sia completo, poi di nuovo **Recupera gemello…**.
- *no MKV in the torrent*: un'immagine del disco (ISO, BDMV) va prima passata al rip su quella
  macchina.
- *it has no Italian audio either* / *it has Italian audio too*: i due file non farebbero una coppia
  (a uno serve l'audio italiano, all'altro no).
- Una copia interrotta (rete, riavvio) riprende da dov'era: **Recupera gemello…** → **Riprendi la
  copia**.

## Mancanti

### La pagina dice cosa serve al controllo, e **Controlla ora** è grigio

Il controllo parte solo quando sono impostati il tracker (`UNIT3D_URL`, `UNIT3D_API_KEY`) e `TMDB_API_KEY`: in `.env` o in **Impostazioni** → *Pubblicazione* ([Configurazione](configuration.md#pubblicazione)). Una variabile impostata nell'ambiente vince sull'interfaccia, dove il suo campo è bloccato: cambiala in `.env` e ricrea il backend.

### "accesso negato dal tracker" o "il tracker non ha dato il nome utente"

I tuoi upload e i torrent di ogni film si leggono dal tracker con `UNIT3D_API_KEY`: controlla la chiave nelle tue impostazioni sul tracker, e che `UNIT3D_URL` sia il suo indirizzo. `BOOKRR_URL`, `BOOKRR_USER` e `BOOKRR_PASSWORD` non servono più dalla 0.71.0: toglile da `.env`. Il chip *L'ultimo controllo non è riuscito* in alto mostra il messaggio; la pagina **Log** ha ogni passo (`module: publish`).

### Una release non conta, o è *sotto la minima*

Non sta su nessun gradino della [scaletta delle qualità](usage.md#scaletta-delle-qualità): se non la cambi, per i film contano solo Remux e WEB-DL 2160p e 1080p, per le serie solo WEB-DL 2160p e 1080p, quindi un 720p non conta: aggiungi il suo gradino (per esempio `720p WEB-DL`) in **Impostazioni** → **Pubblicazione** o a `QUALITY_LADDER_MOVIES` o `QUALITY_LADDER_SERIES`. Un Encode, un WEBRip o un HDTV non contano mai: sono accettabili solo Remux e WEB-DL. Una scaletta che non si riesce a leggere è segnalata nel log all'avvio («is not a ladder of qualities»), e si usa quella predefinita.

### Una serie o un film è in *Non controllabili*

Il suo torrent sul tracker non ha un id TMDB (né un id TVDB o IMDb che porti a uno), o TMDB non lo conosce: il motivo è lì accanto. Correggi gli id sul tracker e aspetta il prossimo controllo.

### Una serie è *Solo alcune stagioni*, o una stagione *Solo alcuni episodi*, ma sul tracker c'è tutto

Una serie di una collezione di serie c'è quando i suoi pack di stagione e i suoi episodi, insieme, contengono ogni stagione uscita su TMDB; una stagione senza pack, quando i suoi episodi sono tutti quelli usciti su TMDB. Un pack si legge dal nome: `S01`, `S01-S03`, `Season 2`; un pack `Complete` contiene le stagioni uscite quando è stato caricato, non quelle venute dopo. Gli episodi si leggono come `S01E02`, `S01E01E02` o `S01E01-E03`, con i numeri di TMDB: una stagione numerata in un altro modo sul tracker resta a metà. Un nome senza la stagione (solo la data, o `E12`) non conta, e nemmeno gli speciali (`S00`). Apri la parte per vedere i suoi torrent.

### Una lista che seguo non ha serie, o non ha film

Una lista si segue come lista di film o come lista di serie, e l'altro tipo che contiene resta fuori. Apri **Liste**, incolla di nuovo il link e **Leggi**: dice quanti film e quante serie contiene la lista; seguila anche come l'altro tipo.

### Il controllo notturno parte all'ora sbagliata

`PUBLISH_CHECK_AT` è nel fuso orario del backend, UTC in Docker: aggiungi `TZ` (es. `TZ=Europe/Rome`) all'`environment` del backend.

### "The worker thread stopped, starting it again" nel log

Il thread dei controlli si è fermato (un errore all'avvio, il database non raggiungibile): riparte dopo 5 s, poi 10 s, 20 s…, al massimo ogni 30 minuti. La riga prima dice perché.

## Piano

### "Per aggiungere film serve una chiave TMDB (TMDB_API_KEY)"

I film si aggiungono dal loro id TMDB: imposta `TMDB_API_KEY`, la stessa dei rip e del controllo.

### Nessuna versione migliore, e il chip di Prowlarr è grigio

Imposta `PROWLARR_URL` e `PROWLARR_API_KEY` (in `.env` o in **Impostazioni** → *Pubblicazione*). Il primo giro parte 15 minuti dopo l'avvio, poi una volta al giorno; **Cerca ora su Prowlarr** nel … di un film lo cerca subito. "Prowlarr ha rifiutato la chiave" è una `PROWLARR_API_KEY` sbagliata; la pagina **Log** ha ogni ricerca (`module: publish`).

### Il chip dice "Il tracker non risponde"

I tuoi upload si leggono dal tracker ogni ora, e con il pulsante per rileggere della pagina: finché non risponde di nuovo il piano tiene gli ultimi letti, e un film che hai caricato nel frattempo diventa *Fatto* alla lettura successiva. Controlla il tracker e la sua chiave, come per i [mancanti](#accesso-negato-dal-tracker-o-il-tracker-non-ha-dato-il-nome-utente).

### Un episodio non compare nel Piano

In **Piano** → *Serie*:

- «Non arriva nessun episodio»: la cartella non c'è, non è impostata o è dentro la cartella osservata (o il contrario). Scegli una cartella tutta sua in **Impostazioni** → *Cartelle* (senza `DATA_DIR`: `SERIES_DIR` in `.env`, poi `docker compose up -d`).
- In **Nomi non capiti**: il nome non segue il modello. Provalo in **Impostazioni** → *Serie*; i file si rileggono quando premi **Salva**.
- Nemmeno lì: su Windows, macOS o una condivisione di rete imposta `WATCH_USE_POLLING=true`. Una serie ignorata è nominata in fondo alla pagina.

### Un pack di stagione non parte

La scheda della stagione dice cosa aspetta: nella cartella devono esserci tutti gli episodi che TMDB dà alla stagione, anche quelli non ancora usciti. **Passa agli episodi singoli** manda quelli già arrivati. Se TMDB elenca episodi che non arriveranno mai (uno speciale contato nella stagione), gli episodi singoli sono la via d'uscita. «che TMDB dica quali episodi ha la stagione»: controlla `TMDB_API_KEY` e che la stagione sia su TMDB.

«Va avanti un episodio alla volta»: alcuni sono già partiti da soli, e un pack senza quelli non sarebbe la stagione.

### «… non ha un comando del tracker per i pack»

Il pack è sul server con il suo nome, ma nessuno l'ha caricato sul tracker: un pack è una cartella e ha un comando tutto suo. Compila **Comando del tracker per i pack di stagione** nel server (o nel client, per una pubblicazione locale), con Unit3Dup `-f {path}` al posto di `-u {path}`, poi premi **Carica di nuovo sul tracker** nella scheda **Tracker** del caricamento.

### Un film WEB-DL viene trattato come un rip, o aspetta te

- Va avanti come un rip: il suo nome non segue il modello di **Impostazioni** → *Film WEB-DL*, o il suo servizio non è nella tabella e il file ha i segni di un disco. Prova il nome lì; il log dice quando un file finisce con un servizio conosciuto ma è scritto in un altro modo.
- «Il nome dice WEB-DL, ma il file ha i segni di un disco»: vedi [I film da un WEB-DL](usage.md#i-film-da-un-web-dl). **Carica** o **È un rip**.
- «C'è già un altro WEB-DL di questo film»: elimina uno dei due, o **Carica** lo stesso.

### Un film o un episodio è fermo perché è in Dolby Vision profilo 5

Aspetta una tua risposta, nel suo caricamento o nel Piano: **Aspetta la versione HDR10** o **Pubblica così com'è** ([Due versioni unite per il Dolby Vision 8.1](usage.md#due-versioni-unite-per-il-dolby-vision-81)). Se la prima è spenta, sotto la domanda c'è scritto perché: di solito Dyadrr è spento (`MERGE_ENABLED`).

### Due versioni non si uniscono per il Dolby Vision 8.1

- «Aspetta l'altra versione»: nella cartella c'è solo una delle due, o sono tutte e due dello stesso tipo (due HDR10, per esempio). Il quadratino dell'episodio dice quale manca. **Vai avanti senza DV 8.1** lo manda così com'è.
- «Serve Dyadrr 0.42.0 o successivo»: `docker compose pull dyadrr && docker compose --profile merge up -d`, poi **Riprova a unire**.
- Resta su «aspetta Dyadrr»: il container `dyadrr` è spento, o sta lavorando ad altro (un lavoro alla volta).
- Dyadrr non trova un episodio: al suo container serve la stessa `DATA_DIR` del backend (con un compose di prima della 0.93.0: la cartella delle serie, `SERIES_DIR`, su `/data/series`). Aggiorna il tuo `docker-compose.yml` e riavvia i container.
- «Il container dyadrr non è in esecuzione, o è più vecchio della 0.44.0»: con `DATA_DIR` un Dyadrr più vecchio si ferma all'avvio (`/data/watch is missing`). Aggiorna la sua immagine.
- «I cambi di scena dei due video non corrispondono», «I due video non hanno gli stessi fotogrammi per tutta la durata»: il servizio ha dato due montaggi diversi. Non si possono unire senza rischiare un Dolby Vision sulle scene sbagliate.
- Un [disco e un WEB-DL](usage.md#il-dolby-vision-di-un-web-dl-in-un-disco) rifiutati sono un caso comune: «risoluzione o bande nere diverse» vuol dire che il WEB-DL ha un altro taglio dell'immagine. Prova il WEB-DL di un altro servizio, o carica il file del disco così com'è.
- Il file di un disco resta fermo «Per il Dolby Vision 8.1»: nel Piano il suo film prende il Dolby Vision da un WEB-DL, che non è ancora arrivato o non è in profilo 5 o 8. … → **Non prendere il Dolby Vision da un WEB-DL** lo fa andare avanti.

### Un episodio chiede il suo nome

«Nel nome di release manca {servizio}»: il servizio nel nome del file non è nella tabella di **Impostazioni** → *Serie*. Aggiungilo lì e completa questo nome a mano: gli episodi successivi non lo chiedono più. Lo stesso per una traccia che il file non nomina.

### «… non ha una cartella delle serie: impostala nella sua pubblicazione locale (pagina Client)»

La pubblicazione locale sposta il file via SSH, sulla macchina del client: deve sapere dove quella macchina vede la cartella dei WEB-DL. Imposta **Cartella dei WEB-DL su quella macchina** nel client, sullo stesso disco della cartella di pubblicazione.

### «…: non si sa dove la sua macchina vede i film uniti»

I film uniti si cercano accanto alla cartella osservata, come su questa macchina: con `rip` e `merge` in **Impostazioni** → *Cartelle* e `/mnt/data/rip` come **Cartella osservata su quella macchina**, in `/mnt/data/merge`. Quella del client deve finire con il nome della cartella **Rip**.

### Un film resta in lavorazione anche se il download è completo

I download si leggono ogni minuto dai client attivi, dall'info hash del .torrent: un client che non risponde è nominato nel chip in alto. Un film rimesso indietro a mano non torna *Scaricato* da solo finché i suoi .torrent non vengono mandati di nuovo; **Segna come scaricato** nel suo … lo fa.

### "Il .torrent non c'è più: caricalo di nuovo"

Il .torrent sorgente è stato cancellato (dalla lista dei .torrent sorgente), o l'import da bookrr ha trovato un file che bookrr aveva già scartato e che Wayfinderr non ha mai ricevuto: caricalo di nuovo sul film.

### "Prowlarr ha solo un link magnet di questa release"

Alcuni indexer non danno un file .torrent: Wayfinderr non prende i link magnet. Carica il .torrent a mano se ce l'hai, o scegli un altro disco.

### **Prova** del webhook fallisce con un 4xx

Il messaggio, e la riga `Plan webhook failed` nella pagina Log (`event: test`), mostrano l'inizio della risposta del servizio: di solito dice cosa non gli è piaciuto. **Prova** manda un film inventato (TMDB `123456`): un servizio che cerca il film può rifiutarlo anche se un film vero passerebbe. Aggiungi un film al piano per provare con uno vero.

### La mia lista su ListO non segue il Piano

Apri il menu dell'account → **ListO**: dice perché l'ultimo invio si è fermato. *ListO ha rifiutato il token*: è stato revocato lì, creane uno nuovo e collegalo. *L'indirizzo di ListO è cambiato*: collegalo di nuovo. Senza errori, guarda chi ha aggiunto il film: va nella lista di quell'utente, e uno nel Piano da prima di ListO non va a nessuno finché qualcuno non preme **Manda tutto il Piano**. Una singola voce che ListO non accetta è nella pagina Log come `ListO refused an entry`, con il motivo.

## Database

### Errori del database, o file rovinato

Ferma il backend, tieni una copia di `wayfinderr.db`, poi riavvialo: le migrazioni partono a ogni
avvio. Per ripartire da zero (server, cronologia e account persi), togli il volume:

```bash
docker compose down
docker volume rm wayfinderr_wayfinderr-data
docker compose up -d
```

(il nome del volume è `<cartella>_wayfinderr-data`; `docker volume ls` lo mostra). Backup e
ripristino: [Messa in servizio](deployment.md#backup).

## Chiedere aiuto

1. Guarda la pagina **Log** (livello *debug* con `LOG_LEVEL=debug`) o
   `docker compose logs --tail 200 wayfinderr-backend`.
2. Cerca tra le [issue](https://github.com/TehMaat/wayfinderr/issues), anche quelle chiuse.
3. Apri una issue nuova con le righe del log, i passi per riprodurre il problema, il modo di
   installazione, il sistema operativo e la versione di Docker. Togli password, host e nomi di file
   che non vuoi condividere.
