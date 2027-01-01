# Deployment

[Italiano](../it/deployment.md)

Running Wayfinderr on an always-on server: on HTTPS, with backups, logs and updates. To install
it first, see [Installation](installation.md).

## Checklist

- [ ] Account created (setup code from the backend log) **before** the app is reachable from outside
- [ ] HTTPS: [built into the frontend](#built-in-https), or through a [reverse proxy](#reverse-proxy-https)
  pointing at the frontend, never at the backend
- [ ] Behind a reverse proxy: port 3000 not reachable from outside around it (with the built-in HTTPS that port is HTTPS only)
- [ ] Database backups
- [ ] SSH keys or passwords for every server tested (**Servers** → **Test**)

## Run on a server

```bash
git clone https://github.com/TehMaat/wayfinderr.git
cd wayfinderr
cp .env.example .env        # edit: folders, ripping, merging (see [Configuration](configuration.md))
docker compose pull
docker compose up -d
docker compose ps
```

Then open `http://<server>:3000` from the LAN and create the account with the setup code from
`docker compose logs wayfinderr-backend` **before** exposing the app.

## Production configuration

The frontend is the only entry point: the browser talks to it alone, and it proxies `/api`, `/health` and the `/ws` WebSocket to the backend over the compose network, by the name `wayfinderr-backend` on port 3001. The backend publishes no port.

That name is compiled into the frontend image at build time (`BACKEND_URL`, default `http://wayfinderr-backend:3001`). To reach the backend at another address, rebuild the image:

```bash
docker build --build-arg BACKEND_URL=http://my-backend:3001 -t wayfinderr-frontend:local ./frontend
```

When a reverse proxy on the same host is the only client, bind the frontend to localhost in `docker-compose.yml`:

```yaml
services:
  wayfinderr-frontend:
    ports:
      - "127.0.0.1:3000:3000"  # only the reverse proxy reaches it
```

## Built-in HTTPS

The frontend can serve the app over HTTPS itself, on its own port (3000 in the container), with a
certificate you copy in by hand: no reverse proxy, no other container, no other port. Without it, the
same port is plain HTTP as always.

You need:

- a domain for the app, e.g. `wayfinderr.example.com`, whose DNS points at this machine (a public
  record to reach it from outside; a local DNS entry is enough on the LAN);
- a certificate for that domain, by name or a wildcard of one level (`*.example.com` covers
  `wayfinderr.example.com`, not `a.wayfinderr.example.com`), with its private key, both in PEM:
  `fullchain.pem` (the certificate followed by the intermediate ones, as certbot names it) and
  `privkey.pem`. Get it wherever you like (certbot on another machine, your provider's wildcard…):
  Wayfinderr does not ask for it nor renew it.

**Create the account first**, over plain HTTP (`http://<server>:3000`), before reaching the app from
outside. Then:

1. Add to `.env`:
   ```bash
   HTTPS_DOMAIN=wayfinderr.example.com
   ```
2. Pick the host port in `docker-compose.yml`, under `wayfinderr-frontend` (the container's port
   stays 3000), e.g.:
   ```yaml
       ports:
         - "8443:3000"
   ```
3. `docker compose up -d`. Until the certificate is there the port does not answer, and the frontend
   log says what it waits for: `docker compose logs wayfinderr-frontend | grep https`.
4. Copy the certificate in:
   ```bash
   docker compose cp fullchain.pem wayfinderr-frontend:/app/certs/fullchain.pem
   ```
   ```bash
   docker compose cp privkey.pem wayfinderr-frontend:/app/certs/privkey.pem
   ```
   then delete the copies you do not need: `privkey.pem` is the private key.
5. Check: the log says `HTTPS on port 3000 for wayfinderr.example.com: certificate for … valid until
   …`, and `curl -I https://wayfinderr.example.com:8443/health` answers `HTTP/1.1 200`.

**Renewal:** copy the new `fullchain.pem` and `privkey.pem` in the same way, before the old one
expires. It is checked and taken up within a few seconds (every 5 minutes at the latest), without a
restart and without closing the connections already open. From 14 days before the end, the log warns
once a day that no new certificate has arrived.

What the frontend does then:

- **One port, HTTPS only** (TLS 1.2 and 1.3), the `/ws` WebSocket included: no plain HTTP, no
  redirect. Next.js runs as always behind it, on an inner port of the container (3100, on
  `127.0.0.1` only).
- **The client's addresses:** the client's own `X-Forwarded-*`, `Forwarded` and `X-Real-IP`
  headers are dropped. The frontend sets `X-Forwarded-For` (the login limiter), `X-Forwarded-Proto:
  https` (the `Secure` session cookie) and `X-Forwarded-Host` (the cross-site check) itself.
- **A certificate that cannot be used is not taken:** the wrong domain, a key that is not its own,
  out of its dates, not PEM. The reason goes to the log, and the certificate in use stays. Copying
  the two files one at a time can log `privkey.pem is not the key of the certificate` for an instant,
  until the second one is there.
- **No HSTS header:** going back to plain HTTP stays possible.

The certificate's state is in the frontend log only (`[https]` lines), not in the UI. The
`wayfinderr-certs` volume holds the private key: keep it, and copies of it, private.

To turn it off, remove `HTTPS_DOMAIN` from `.env` and run `docker compose up -d`: the port is plain
HTTP again.

**From 0.38–0.41** (HTTPS on ports 443 and 80, `docker-compose.https.yml`): remove `COMPOSE_FILE`,
`HTTPS_CERT_SOURCE`, `ACME_*` and `HTTPS_CERT_SSH_*` from `.env`, set the port of step 2, and
`docker compose up -d`. The certificate already in the volume is kept, a Let's Encrypt one too until
it expires; the `acme/` folder in it can be deleted.

**Local run** (method C of the [Installation](installation.md)): `npm start` in `frontend` reads the
same settings, `HTTPS_DOMAIN` and the certificate in `frontend/certs` (or `HTTPS_CERT_DIR`), on
`PORT` ([Configuration](configuration.md#frontend-https)).

## Reverse Proxy (HTTPS)

Instead of the built-in HTTPS: the reverse proxy keeps the certificate (and renews it, if it can).


One HTTP entry is enough: point it at the frontend (`http://<frontend>:3000`), never at the backend. WebSockets (`/ws`) go through the same entry. The proxy must:

- pass the original `Host` header (the cross-site check compares it with the page's `Origin`);
- set `X-Forwarded-For` to the client address (the login limiter counts failures per client);
- set `X-Forwarded-Proto` (on `https` the session cookie gets the `Secure` flag).

Traefik and Pangolin do all of this by default, WebSockets included. Do not let clients reach port 3000 around the proxy: they could send their own `X-Forwarded-For`. Without a reverse proxy or the [built-in HTTPS](#built-in-https), keep Wayfinderr on the LAN.

### Pangolin

Create an **HTTP** resource, e.g. `wayfinderr.example.com`, with one target: method `http`, address `172.18.0.111` (the frontend), port `3000`. No other setting is needed.

Example compose with fixed addresses on Pangolin's Docker network (`pangolin`, created by Pangolin's own compose). The frontend reaches the backend by its service name, `wayfinderr-backend`:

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

The fixed addresses must be free and inside the network's subnet (`docker network inspect pangolin`).

`DATA_DIR` in `.env` is the host folder that holds the downloads, the rips, the WEB-DL episodes and the films being seeded; **Settings** → *Folders* says which is which ([User guide](usage.md#folders)).

For automatic ripping add `RIP_ENABLED=true` and `TMDB_API_KEY` to the backend, and the `makemkv` service with the `ghcr.io/tehmaat/wayfinderr-makemkv` image, the same `${DATA_DIR:-./data}:/data` volume, `WAYFINDERR_WORK_DIR=/data/.wayfinderr`, `WAYFINDERR_SOURCE_DIR=/data` and `MAKEMKV_KEY`. MakeMKV needs no address the backend knows: they only share `/data`.

To merge rips with Dyadrr add `MERGE_ENABLED=true` to the backend and the `dyadrr` service with the `ghcr.io/tehmaat/dyadrr` image (0.44.0 or later), `hostname: dyadrr`, `stop_grace_period: 30s`, the same volume and `DYADRR_JOBS_DIR=/data/.wayfinderr/dyadrr/jobs` (see `docker-compose.yml`). Like MakeMKV, it only shares `/data` with the backend.

To release the films on this machine with ITTUP add the `ittup` service with the `ghcr.io/tehmaat/wayfinderr-ittup` image, `stop_grace_period: 30s`, the same `/data` volume and an `ittup-config:/ittup` volume, mounted at the same path in the backend too (see `docker-compose.yml`). It must reach qBittorrent at the address set in the client, and go out to the tracker, TMDB, TheTVDB and the image hosts.

Create the account before the resource is public: take the setup code from `docker logs wayfinderr-backend` and open the app from the Docker host, e.g. through an SSH tunnel (`ssh -L 3000:172.18.0.111:3000 <docker-host>`, then http://localhost:3000), or keep Pangolin's own authentication on the resource until it is done.

### Nginx

Create `/etc/nginx/sites-available/wayfinderr.conf` (with the frontend bound to `127.0.0.1:3000`):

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

The backend pings WebSocket clients every 30 seconds, so the default timeouts keep live updates open.

Get the certificate **before** enabling the site: `nginx -t` fails while the files it names do not
exist. certbot answers Let's Encrypt through the nginx already running, and the deploy hook reloads
nginx after every renewal, so the renewed certificate is served (certbot's timer renews it by itself):

```bash
sudo apt-get install certbot python3-certbot-nginx
sudo certbot certonly --nginx -d wayfinderr.example.com --deploy-hook "systemctl reload nginx"
```

Then enable the site:
```bash
sudo ln -s /etc/nginx/sites-available/wayfinderr.conf /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Check the renewal once: `sudo certbot renew --dry-run`.

## Backups

The database (`wayfinderr.db` in the `wayfinderr-data` volume) holds everything set in the UI and the
upload history, plus the users (password hashes, API keys) and the key that signs sessions: keep
backups private. Restoring one restores those users too.

Stop the backend for a consistent copy (a few seconds; running uploads resume at the start):

```bash
docker compose stop wayfinderr-backend
docker run --rm -v wayfinderr_wayfinderr-data:/data -v "$PWD":/backup alpine \
  cp /data/wayfinderr.db /backup/wayfinderr-$(date +%F).db
docker compose start wayfinderr-backend
```

The volume is named after the compose project (`<folder>_wayfinderr-data`): `docker volume ls` shows
it. Run it from cron for daily copies, and delete the old ones (`find . -name 'wayfinderr-*.db'
-mtime +30 -delete`).

With the [local release](installation.md#local-release-with-ittup), the keys of ITTUP are in the
`ittup-config` volume, not in the database: copy it too, or set them again after a restore.

**Restore**, or move to another machine: stop the backend, copy the file back into the volume, start
it again.

```bash
docker compose stop wayfinderr-backend
docker run --rm -v wayfinderr_wayfinderr-data:/data -v "$PWD":/backup alpine \
  cp /backup/wayfinderr-2026-11-15.db /data/wayfinderr.db
docker compose start wayfinderr-backend
```

A local run keeps the database in `backend/data/wayfinderr.db`: copy it while the backend is stopped.

## Logs

### Log history (the Logs page)

The backend writes its log to stdout, as always (`docker compose logs wayfinderr-backend`), and also to
one file a day in the data volume, `/app/data/logs/wayfinderr/<YYYY-MM-DD>.jsonl` (UTC days, JSON Lines:
`time`, `source`, `level`, `msg` and the structured fields). With merging on, the Dyadrr runner's log
(`dyadrr.runner.jsonl` in the jobs folder, which the runner keeps to about 1 MiB) is copied into
`logs/dyadrr-runner/`, and the log of every analysis, merge and join is kept in
`logs/dyadrr-jobs/<day>/` before the job's files are removed, with the pair it was for; the log of a job at
work is read where Dyadrr writes it. The **Logs** page reads them all, and a
pair's page shows its own.

| Variable | Default | Meaning |
|---|---|---|
| `LOG_RETENTION_DAYS` | `30` | Days kept, today included. `0`: forever (only the size limit) |
| `LOG_MAX_SIZE_MB` | `500` | Most space of the whole `logs/` folder. Past it the oldest days go first. `0`: no limit |
| `LOG_DIR` | `<database folder>/logs` | Where the history is (rarely needed) |

Retention runs at the start and once a day and deletes whole days, never today's; each run that deletes
something says so in the log (`log retention: removed …`). A full or read-only disk never stops the
backend: the lines are lost from the file only (they are still on stdout). Passwords, keys and the
headers of failed HTTP requests are redacted from both; the setup code stays on stdout only. Requests
and WebSocket connections are logged at `debug`.

### Container logs

```bash
docker compose logs -f wayfinderr-backend
docker compose logs --since 1h wayfinderr-backend | grep -i error
```

### Health check

```bash
curl https://wayfinderr.example.com/health   # no login needed: {"status":"ok","queue":0}
```

Point an uptime monitor at it.

## Updates

```bash
docker compose pull
docker compose up -d
```

`docker compose up -d` or `restart` alone keep running the images already downloaded. With the
optional services add `--profile makemkv` / `--profile merge` / `--profile ittup` to both commands (or set
`COMPOSE_PROFILES` in `.env`), or their images are not updated. With images built from source, `git
pull` and then `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.
Migrations run by themselves when the backend starts. Pin a release with `WAYFINDERR_TAG`.

## Security

- Create the administrator before the app is reachable; anyone with the setup code in the log can
  create it. Give each person a user of their own (**Users**), and disable the ones who no longer
  need access. Locked out: `docker compose exec wayfinderr-backend node dist/cli.js user-password
  <username>` (see [Locked out](usage.md#locked-out)).
- Never commit `.env`; keep the API keys secret and regenerate one if it leaks (account menu, or
  **Users** for an administrator).
- Publish no port but the frontend's; behind a reverse proxy bind it to `127.0.0.1` or publish none
  (ports published by Docker bypass `ufw`). With the [built-in HTTPS](#built-in-https) the
  frontend's port is HTTPS only.
- The certificate's private key is in the
  `wayfinderr-certs` volume (built-in HTTPS): keep it private.
- The keys of ITTUP (tracker, TMDB, TheTVDB, image hosts) and the password of qBittorrent are in clear in
  the `ittup-config` volume, as ITTUP wants them: keep it, and its copies, private.
- Prefer SSH keys to passwords for the servers (`SSH_PRIVATE_KEY_PATH`).
- Database backups contain the password hash and the session key: keep them private.
