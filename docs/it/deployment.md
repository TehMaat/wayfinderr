# Messa in servizio

[English](../en/deployment.md)

Far girare Wayfinderr su un server sempre acceso: in HTTPS, con backup, log e aggiornamenti. Per
installarlo, prima vedi [Installazione](installation.md).

## Lista di controllo

- [ ] Account creato (codice di configurazione dal log del backend) **prima** che l'app sia raggiungibile da fuori
- [ ] HTTPS: [integrato nel frontend](#https-integrato), o tramite un [reverse proxy](#reverse-proxy-https)
  che punta al frontend, mai al backend
- [ ] Dietro un reverse proxy: la porta 3000 non raggiungibile da fuori aggirandolo (con l'HTTPS integrato quella porta è solo HTTPS)
- [ ] Backup del database
- [ ] Chiavi SSH o password di ogni server provate (**Server** → **Test**)

## Avvio su un server

```bash
git clone https://github.com/TehMaat/wayfinderr.git
cd wayfinderr
cp .env.example .env        # da modificare: cartelle, rip, merge (vedi configuration.md)
docker compose pull
docker compose up -d
docker compose ps
```

Poi apri `http://<server>:3000` dalla LAN e crea l'account con il codice di configurazione di
`docker compose logs wayfinderr-backend` **prima** di rendere l'app raggiungibile.

## Configurazione di produzione

Il frontend è l'unico punto d'ingresso: il browser parla solo con lui, e lui inoltra `/api`, `/health` e il WebSocket `/ws` al backend sulla rete del compose, con il nome `wayfinderr-backend` sulla porta 3001. Il backend non pubblica nessuna porta.

Quel nome viene compilato nell'immagine del frontend al momento della build (`BACKEND_URL`, predefinito `http://wayfinderr-backend:3001`). Per raggiungere il backend a un altro indirizzo, ricostruisci l'immagine:

```bash
docker build --build-arg BACKEND_URL=http://my-backend:3001 -t wayfinderr-frontend:local ./frontend
```

Quando l'unico client è un reverse proxy sulla stessa macchina, lega il frontend a localhost in `docker-compose.yml`:

```yaml
services:
  wayfinderr-frontend:
    ports:
      - "127.0.0.1:3000:3000"  # only the reverse proxy reaches it
```

## HTTPS integrato

Il frontend può servire l'app in HTTPS da solo, sulla sua porta (3000 nel container), con un
certificato che copi a mano: niente reverse proxy, niente altri container, niente altre porte. Senza,
la stessa porta è in HTTP semplice come sempre.

Servono:

- un dominio per l'app, per esempio `wayfinderr.example.com`, il cui DNS punta a questa macchina (un
  record pubblico per raggiungerla da fuori; in LAN basta una voce nel DNS locale);
- un certificato per quel dominio, per nome o con un wildcard di un livello (`*.example.com` copre
  `wayfinderr.example.com`, non `a.wayfinderr.example.com`), con la sua chiave privata, tutti e due
  in PEM: `fullchain.pem` (il certificato seguito dagli intermedi, come lo chiama certbot) e
  `privkey.pem`. Prendilo dove preferisci (certbot su un'altra macchina, il wildcard del tuo
  provider…): Wayfinderr non lo chiede e non lo rinnova.

**Crea prima l'account**, in HTTP semplice (`http://<server>:3000`), prima di raggiungere l'app da
fuori. Poi:

1. Aggiungi a `.env`:
   ```bash
   HTTPS_DOMAIN=wayfinderr.example.com
   ```
2. Scegli la porta dell'host in `docker-compose.yml`, sotto `wayfinderr-frontend` (la porta del
   container resta 3000), per esempio:
   ```yaml
       ports:
         - "8443:3000"
   ```
3. `docker compose up -d`. Finché non c'è il certificato la porta non risponde, e il log del
   frontend dice cosa sta aspettando: `docker compose logs wayfinderr-frontend | grep https`.
4. Copia il certificato:
   ```bash
   docker compose cp fullchain.pem wayfinderr-frontend:/app/certs/fullchain.pem
   ```
   ```bash
   docker compose cp privkey.pem wayfinderr-frontend:/app/certs/privkey.pem
   ```
   poi cancella le copie che non ti servono: `privkey.pem` è la chiave privata.
5. Controlla: il log dice `HTTPS on port 3000 for wayfinderr.example.com: certificate for … valid
   until …`, e `curl -I https://wayfinderr.example.com:8443/health` risponde `HTTP/1.1 200`.

**Rinnovo:** copia il nuovo `fullchain.pem` e il nuovo `privkey.pem` nello stesso modo, prima che
scada il vecchio. Viene controllato e usato entro pochi secondi (al massimo ogni 5 minuti), senza
riavviare e senza chiudere le connessioni già aperte. Dai 14 giorni prima della scadenza, il log
avvisa una volta al giorno che non è arrivato un certificato nuovo.

Cosa fa allora il frontend:

- **Una porta, solo HTTPS** (TLS 1.2 e 1.3), WebSocket `/ws` compreso: niente HTTP semplice, niente
  redirect. Dietro gira Next.js come sempre, su una porta interna del container (3100, solo su
  `127.0.0.1`).
- **Gli indirizzi del client:** gli header `X-Forwarded-*`, `Forwarded` e `X-Real-IP` mandati dal
  client si scartano. Il frontend imposta da solo `X-Forwarded-For` (il limite degli accessi),
  `X-Forwarded-Proto: https` (il cookie di sessione `Secure`) e `X-Forwarded-Host` (il controllo
  cross-site).
- **Un certificato che non si può usare non viene preso:** dominio sbagliato, chiave non sua, fuori
  dalle sue date, non in PEM. Il motivo va nel log, e resta il certificato in uso. Copiando i due
  file uno alla volta il log può scrivere per un istante `privkey.pem is not the key of the
  certificate`, finché non arriva il secondo.
- **Niente header HSTS:** si può sempre tornare all'HTTP semplice.

Lo stato del certificato è solo nel log del frontend (righe `[https]`), non nell'interfaccia. Il
volume `wayfinderr-certs` contiene la chiave privata: tienilo privato, e così le sue copie.

Per spegnerlo, togli `HTTPS_DOMAIN` da `.env` e lancia `docker compose up -d`: la porta torna in
HTTP semplice.

**Dalla 0.38–0.41** (HTTPS sulle porte 443 e 80, `docker-compose.https.yml`): togli `COMPOSE_FILE`,
`HTTPS_CERT_SOURCE`, `ACME_*` e `HTTPS_CERT_SSH_*` da `.env`, imposta la porta del passo 2, e
`docker compose up -d`. Il certificato già nel volume resta, anche uno di Let's Encrypt finché non
scade; la cartella `acme/` che c'è dentro si può cancellare.

**In locale** (modo C dell'[Installazione](installation.md)): `npm start` in `frontend` legge le
stesse impostazioni, `HTTPS_DOMAIN` e il certificato in `frontend/certs` (o `HTTPS_CERT_DIR`), sulla
`PORT` ([Configurazione](configuration.md#frontend-https)).

## Reverse proxy (HTTPS)

Invece dell'HTTPS integrato: il certificato lo tiene il reverse proxy (e lo rinnova, se può).

Basta una voce HTTP: puntala al frontend (`http://<frontend>:3000`), mai al backend. I WebSocket (`/ws`) passano dalla stessa voce. Il proxy deve:

- passare l'header `Host` originale (il controllo cross-site lo confronta con l'`Origin` della pagina);
- impostare `X-Forwarded-For` sull'indirizzo del client (il limite degli accessi conta gli errori per client);
- impostare `X-Forwarded-Proto` (in `https` il cookie di sessione prende l'attributo `Secure`).

Traefik e Pangolin fanno tutto questo di base, WebSocket compresi. Non lasciare che i client raggiungano la porta 3000 aggirando il proxy: potrebbero mandare un loro `X-Forwarded-For`. Senza reverse proxy né [HTTPS integrato](#https-integrato), tieni Wayfinderr nella LAN.

### Pangolin

Crea una risorsa **HTTP**, per esempio `wayfinderr.example.com`, con un solo target: metodo `http`, indirizzo `172.18.0.111` (il frontend), porta `3000`. Non serve altro.

Compose d'esempio con indirizzi fissi sulla rete Docker di Pangolin (`pangolin`, creata dal compose di Pangolin). Il frontend raggiunge il backend con il nome del servizio, `wayfinderr-backend`:

```yaml
services:
  wayfinderr-backend:
    image: ghcr.io/tehmaat/wayfinderr-backend:${WAYFINDERR_TAG:-latest}
    container_name: wayfinderr-backend
    environment:
      - NODE_ENV=production
      - PORT=3001
      - DATABASE_URL=file:/app/data/wayfinderr.db
      - DATA_DIR=/data
      - WATCH_USE_POLLING=${WATCH_USE_POLLING:-false}
      - MAX_CONCURRENT_UPLOADS=${MAX_CONCURRENT_UPLOADS:-2}
      - LOG_LEVEL=${LOG_LEVEL:-info}
      - LOG_RETENTION_DAYS=${LOG_RETENTION_DAYS:-30}
      - LOG_MAX_SIZE_MB=${LOG_MAX_SIZE_MB:-500}
    volumes:
      - ${DATA_DIR:-./data}:/data
      - wayfinderr-data:/app/data
    restart: unless-stopped
    networks:
      pangolin:
        ipv4_address: 172.18.0.110

  wayfinderr-frontend:
    image: ghcr.io/tehmaat/wayfinderr-frontend:${WAYFINDERR_TAG:-latest}
    container_name: wayfinderr-frontend
    # No ports: only Pangolin reaches it, at 172.18.0.111:3000
    depends_on:
      - wayfinderr-backend
    # Optional: pin the backend name to its address
    # extra_hosts:
    #   - "wayfinderr-backend:172.18.0.110"
    restart: unless-stopped
    networks:
      pangolin:
        ipv4_address: 172.18.0.111

volumes:
  wayfinderr-data:

networks:
  pangolin:
    external: true
```

Gli indirizzi fissi devono essere liberi e dentro la sottorete (`docker network inspect pangolin`).

`DATA_DIR` in `.env` è la cartella dell'host che contiene i download, i rip, gli episodi WEB-DL e i film in seeding; quale è quale lo dice **Impostazioni** → *Cartelle* ([Guida all'uso](usage.md#cartelle)).

Per il rip automatico aggiungi `RIP_ENABLED=true` e `TMDB_API_KEY` al backend, e il servizio `makemkv` con l'immagine `ghcr.io/tehmaat/wayfinderr-makemkv`, lo stesso volume `${DATA_DIR:-./data}:/data`, `WAYFINDERR_WORK_DIR=/data/.wayfinderr`, `WAYFINDERR_SOURCE_DIR=/data` e `MAKEMKV_KEY`. MakeMKV non ha bisogno di un indirizzo che il backend conosca: condividono solo `/data`.

Per unire i rip con Dyadrr aggiungi `MERGE_ENABLED=true` al backend e il servizio `dyadrr` con l'immagine `ghcr.io/tehmaat/dyadrr` (0.44.0 o più nuova), `hostname: dyadrr`, `stop_grace_period: 30s`, lo stesso volume e `DYADRR_JOBS_DIR=/data/.wayfinderr/dyadrr/jobs` (vedi `docker-compose.yml`). Come MakeMKV, condivide con il backend solo `/data`.

Per pubblicare i film su questa macchina con ITTUP aggiungi il servizio `ittup` con l'immagine `ghcr.io/tehmaat/wayfinderr-ittup`, `stop_grace_period: 30s`, lo stesso volume `/data` e un volume `ittup-config:/ittup`, montato allo stesso percorso anche nel backend (vedi `docker-compose.yml`). Deve raggiungere qBittorrent all'indirizzo impostato nel client, e uscire verso il tracker, TMDB, TheTVDB e gli host delle immagini.

Crea l'account prima che la risorsa sia pubblica: prendi il codice di configurazione da `docker logs wayfinderr-backend` e apri l'app dall'host Docker, per esempio con un tunnel SSH (`ssh -L 3000:172.18.0.111:3000 <host-docker>`, poi http://localhost:3000), o tieni l'autenticazione di Pangolin sulla risorsa finché non hai finito.

### Nginx

Crea `/etc/nginx/sites-available/wayfinderr.conf` (con il frontend legato a `127.0.0.1:3000`):

```nginx
server {
  listen 80;
  server_name wayfinderr.example.com;
  return 301 https://$server_name$request_uri;
}

server {
  listen 443 ssl http2;
  server_name wayfinderr.example.com;

  ssl_certificate /etc/letsencrypt/live/wayfinderr.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/wayfinderr.example.com/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_ciphers HIGH:!aNULL:!MD5;

  # Everything goes to the frontend: it proxies /api and /health to the backend
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;  # replace, do not append
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;                        # testing a server can take a while
  }

  # WebSocket (live updates), also through the frontend
  location = /ws {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
  }
}
```

Il backend fa un ping ai client WebSocket ogni 30 secondi, quindi con i timeout predefiniti gli aggiornamenti dal vivo restano aperti.

Prendi il certificato **prima** di attivare il sito: `nginx -t` fallisce finché non esistono i file
che nomina. certbot risponde a Let's Encrypt tramite il nginx già in funzione, e il deploy hook
ricarica nginx dopo ogni rinnovo, così viene servito il certificato rinnovato (il timer di certbot
lo rinnova da solo):

```bash
sudo apt-get install certbot python3-certbot-nginx
sudo certbot certonly --nginx -d wayfinderr.example.com --deploy-hook "systemctl reload nginx"
```

Poi attiva il sito:
```bash
sudo ln -s /etc/nginx/sites-available/wayfinderr.conf /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Prova il rinnovo una volta: `sudo certbot renew --dry-run`.

## Backup

Il database (`wayfinderr.db` nel volume `wayfinderr-data`) contiene tutto ciò che si imposta
nell'interfaccia e la cronologia dei caricamenti, più gli utenti (hash delle password, chiavi API) e
la chiave che firma le sessioni: tieni privati i backup. Ripristinarne uno ripristina anche quegli utenti.

Per una copia coerente ferma il backend (pochi secondi; i caricamenti in corso ripartono all'avvio):

```bash
docker compose stop wayfinderr-backend
docker run --rm -v wayfinderr_wayfinderr-data:/data -v "$PWD":/backup alpine \
  cp /data/wayfinderr.db /backup/wayfinderr-$(date +%F).db
docker compose start wayfinderr-backend
```

Il volume prende il nome del progetto compose (`<cartella>_wayfinderr-data`): `docker volume ls` lo
mostra. Lancialo da cron per avere copie quotidiane, e cancella le vecchie (`find . -name
'wayfinderr-*.db' -mtime +30 -delete`).

Con la [pubblicazione locale](installation.md#pubblicazione-locale-con-ittup) le chiavi di ITTUP stanno nel
volume `ittup-config`, non nel database: copia anche quello, o reimpostale dopo un ripristino.

**Ripristino**, o passaggio a un'altra macchina: ferma il backend, ricopia il file nel volume,
riavvialo.

```bash
docker compose stop wayfinderr-backend
docker run --rm -v wayfinderr_wayfinderr-data:/data -v "$PWD":/backup alpine \
  cp /backup/wayfinderr-2026-11-15.db /data/wayfinderr.db
docker compose start wayfinderr-backend
```

In locale il database sta in `backend/data/wayfinderr.db`: copialo con il backend fermo.

## Log

### Storico dei log (la pagina Logs)

Il backend scrive il suo log su stdout, come sempre (`docker compose logs wayfinderr-backend`), e
anche in un file al giorno nel volume dei dati, `/app/data/logs/wayfinderr/<AAAA-MM-GG>.jsonl` (giorni
UTC, JSON Lines: `time`, `source`, `level`, `msg` e i campi strutturati). Con il merge acceso, il log
del runner di Dyadrr (`dyadrr.runner.jsonl` nella cartella dei lavori, che il runner tiene intorno a
1 MiB) viene copiato in `logs/dyadrr-runner/`, e il log di ogni analisi, merge e unione si
tiene in `logs/dyadrr-jobs/<giorno>/` prima che si tolgano i file del lavoro, con la coppia a cui serviva;
quello di un lavoro in corso si legge dove Dyadrr lo scrive. La
pagina **Log** li legge tutti, e la pagina di una coppia mostra i suoi.

| Variabile | Predefinito | Significato |
|---|---|---|
| `LOG_RETENTION_DAYS` | `30` | Giorni tenuti, oggi compreso. `0`: per sempre (solo il limite di spazio) |
| `LOG_MAX_SIZE_MB` | `500` | Spazio massimo di tutta la cartella `logs/`. Oltre, si tolgono prima i giorni più vecchi. `0`: nessun limite |
| `LOG_DIR` | `<cartella del database>/logs` | Dove sta lo storico (serve di rado) |

La pulizia parte all'avvio e una volta al giorno e cancella giorni interi, mai quello di oggi; ogni
volta che cancella qualcosa lo scrive nel log (`log retention: removed …`). Un disco pieno o in sola
lettura non ferma mai il backend: le righe si perdono solo dal file (restano su stdout). Password,
chiavi e header delle richieste HTTP fallite sono oscurati in tutti e due; il codice di
configurazione resta solo su stdout. Le richieste e le connessioni WebSocket si registrano al
livello `debug`.

### Log dei container

```bash
docker compose logs -f wayfinderr-backend
docker compose logs --since 1h wayfinderr-backend | grep -i error
```

### Controllo di salute

```bash
curl https://wayfinderr.example.com/health   # no login needed: {"status":"ok","queue":0}
```

Puntaci un monitor di disponibilità.

## Aggiornamenti

```bash
docker compose pull
docker compose up -d
```

`docker compose up -d` o `restart` da soli continuano a usare le immagini già scaricate. Con i
servizi facoltativi aggiungi `--profile makemkv` / `--profile merge` / `--profile ittup` a tutti e due i comandi (o
imposta `COMPOSE_PROFILES` in `.env`), altrimenti le loro immagini non si aggiornano. Con le
immagini costruite dal sorgente, `git pull` e poi `docker compose -f docker-compose.yml -f
docker-compose.build.yml up -d --build`. Le migrazioni partono da sole quando si avvia il backend.
Per restare su una versione usa `WAYFINDERR_TAG`.

## Sicurezza

- Crea l'amministratore prima che l'app sia raggiungibile; chiunque abbia il codice di
  configurazione del log può crearlo. Dai a ogni persona un suo utente (**Utenti**), e disattiva
  quelli che non devono più entrare. Nessuno riesce a entrare: `docker compose exec
  wayfinderr-backend node dist/cli.js user-password <username>` (vedi
  [Nessuno riesce a entrare](usage.md#nessuno-riesce-a-entrare)).
- Non committare mai `.env`; tieni segrete le chiavi API e rigenerane una se finisce in giro (menu
  dell'account, o **Utenti** per un amministratore).
- Non pubblicare altre porte oltre a quella del frontend; dietro un reverse proxy legala a
  `127.0.0.1` o non pubblicarne nessuna (le porte pubblicate da Docker scavalcano `ufw`). Con
  l'[HTTPS integrato](#https-integrato) la porta del frontend è solo HTTPS.
- La chiave privata del certificato sta nel volume `wayfinderr-certs` (HTTPS integrato): tienila
  privata.
- Le chiavi di ITTUP (tracker, TMDB, TheTVDB, host delle immagini) e la password di qBittorrent sono in
  chiaro nel volume `ittup-config`, come le vuole ITTUP: tieni privati il volume e le sue copie.
- Per i server preferisci le chiavi SSH alle password (`SSH_PRIVATE_KEY_PATH`).
- I backup del database contengono l'hash della password e la chiave delle sessioni: tienili
  privati.
