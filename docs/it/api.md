# Documentazione dell'API

[English](../en/api.md)

Riferimento completo dell'API REST del backend di Wayfinderr. Nomi dei campi, valori e messaggi
d'errore sono quelli che l'API usa davvero, in inglese.

## Indirizzo di base

```
http://localhost:3000
```

L'indirizzo del frontend: inoltra `/api`, `/health` e `/ws` al backend, che non è pubblicato (in locale ascolta su `http://localhost:3001`). Dietro un reverse proxy usa il suo indirizzo HTTPS, per esempio `https://wayfinderr.example.com`.

`GET /health` non chiede l'accesso: `{"status": "ok", "queue": 0}`.

## Autenticazione

Utenti locali (issue #183). Il primo, un amministratore, si crea al primo accesso con il codice di configurazione del log del backend; poi gli amministratori aggiungono gli altri ([Users API](#users-api)). Tutti vedono e fanno tutto; un amministratore (`role: "ADMIN"`) gestisce anche gli utenti e le [impostazioni di accesso](#access-api).

Configurazione e accesso impostano il cookie di sessione `wayfinderr_session`: HttpOnly, SameSite=Lax, `Secure` in HTTPS. Dura quanto la durata della sessione delle impostazioni di accesso (`SESSION_TTL`, 7 giorni se non impostata); con il rinnovo a scorrimento (`SESSION_SLIDING`, acceso se non impostato) si rinnova durante l'uso, quindi finisce solo dopo una durata intera senza usarlo. Una durata più breve vale subito anche per le sessioni già aperte. Ogni rotta `/api` tranne `/api/auth/*` vuole una sessione o una chiave API:

| Stato | `code` | Quando |
|--------|--------|------|
| 401 | `auth_setup_required` | Non esiste ancora nessun utente (o sono stati cancellati tutti con `reset-auth`) |
| 401 | `auth_required` | Nessun cookie, o una sessione scaduta o revocata (password cambiata, uscita da tutti i dispositivi, utente disattivato o eliminato); una chiave API sbagliata |
| 403 | `auth_password_change_required` | L'utente deve prima scegliere una password nuova (creato o reimpostato da un amministratore): fino ad allora funziona solo `/api/auth/*` |
| 403 | `auth_admin_required` | Una rotta solo per gli amministratori (`/api/users`, `/api/access`) |

**Chiave API.** Ogni utente ha la sua chiave API. Gli script e gli altri servizi la mandano nell'header `X-Api-Key` invece del cookie: vale come un accesso di quell'utente su ogni rotta `/api` e sul WebSocket, e non scade mai. L'utente la vede nel menu dell'account (**API key**) e lì la rigenera; un amministratore può rigenerarla dalla pagina Utenti senza vederla. La chiave vecchia smette subito di funzionare, e così quella di un utente disattivato o eliminato. Quando l'header c'è decide solo lui: una chiave sbagliata viene rifiutata anche con un cookie valido. `reset-auth` cancella tutte le chiavi.

```bash
curl -H "X-Api-Key: $WAYFINDERR_API_KEY" http://localhost:3001/api/source-torrents
```

**Richieste cross-site.** POST, PUT, PATCH e DELETE su qualsiasi rotta, e il WebSocket, sono rifiutati con 403 `cross_site_request` quando il browser li segna come provenienti da un altro sito: `Sec-Fetch-Site` diverso da `same-origin`/`none` o, se manca, un `Origin` con un host diverso da quello della pagina. curl e gli script non mandano nessuno dei due header e passano.

Gli errori di autenticazione hanno un `code` accanto al messaggio:

```json
{ "error": "Wrong username or password", "code": "auth_invalid_credentials" }
```

Il log del backend scrive l'utente di ogni richiesta nel campo `user` (anche per le richieste con una chiave API).

### Stato

```
GET /api/auth/status
```

**Risposta:** 200 OK (`username` e `user` sono `null` senza una sessione valida; `user.oidc` è l'account [OIDC](#accesso-con-oidc) collegato, o `null`; `oidc` è `null` finché l'accesso con OIDC è spento o incompleto)
```json
{
  "configured": true,
  "username": "admin",
  "user": {
    "id": "cuid123",
    "username": "admin",
    "role": "ADMIN",
    "disabled": false,
    "mustChangePassword": false,
    "lastLoginAt": "2026-12-14T09:12:00.000Z",
    "createdAt": "2026-10-04T10:00:00.000Z",
    "oidc": { "name": "admin@example.org", "linkedAt": "2026-12-14T09:15:00.000Z" }
  },
  "oidc": { "providerName": "Authentik" }
}
```

Finché non c'è un utente, scrive anche il codice di configurazione nel log del backend se non c'è già (per esempio dopo `reset-auth`). Una sessione a scorrimento riceve qui un cookie nuovo come su ogni altra rotta.

### Creare l'amministratore

```
POST /api/auth/setup
Content-Type: application/json

{ "setupCode": "code-from-the-log", "username": "admin", "password": "at-least-8-chars" }
```

Solo finché non esiste nessun utente. **Risposta:** 201 Created, con il cookie di sessione: `{ "username": "admin", "user": { … } }` (l'utente come in Stato, `role: "ADMIN"`).

| Stato | `code` | Quando |
|--------|--------|------|
| 400 | `auth_invalid_input` | Nome utente mancante o più lungo di 256 caratteri; password più corta di 8 o più lunga di 256 caratteri |
| 403 | `auth_setup_code_invalid` | Codice di configurazione sbagliato |
| 409 | `auth_already_configured` | Esiste già un utente |
| 429 | `auth_too_many_attempts` | Vedi [Limite dei tentativi](#limite-dei-tentativi) |

### Accesso

```
POST /api/auth/login
Content-Type: application/json

{ "username": "admin", "password": "your-password" }
```

Il nome utente vale con le maiuscole e le minuscole come capita. **Risposta:** 200 OK, con il cookie di sessione: `{ "username": "admin", "user": { … } }`. Con `user.mustChangePassword` la pagina chiede una password nuova prima di tutto il resto.

Errori: 401 `auth_invalid_credentials`, 403 `auth_user_disabled` (password giusta, utente disattivato), 401 `auth_setup_required` (nessun utente: cancellati con `reset-auth`), 429 `auth_too_many_attempts`.

### Uscita

```
POST /api/auth/logout
```

**Risposta:** 204 No Content. Toglie il cookie solo di questo client.

### Cambio della password

```
POST /api/auth/change-password
Content-Type: application/json

{ "currentPassword": "your-password", "newPassword": "at-least-8-chars" }
```

Vuole una sessione. Cambia la password dell'utente collegato e toglie `mustChangePassword`. **Risposta:** 204 No Content, con un cookie nuovo: questa sessione continua, tutte le altre sessioni dell'utente escono.

Errori: 400 `auth_wrong_current_password`, 400 `auth_invalid_input`, 401, 429 `auth_too_many_attempts`.

### Uscita da tutti i dispositivi

```
POST /api/auth/logout-everywhere
```

Vuole una sessione. **Risposta:** 204 No Content. Finiscono tutte le sessioni dell'utente collegato, compresa questa, e il cookie si toglie; gli altri utenti restano collegati.

### Chiave API

```
GET /api/auth/api-key
POST /api/auth/api-key
```

Vuole una sessione (o la chiave). La chiave dell'utente collegato: `GET` restituisce `{ "apiKey": "…" }`; `POST` ne fa una nuova e la restituisce, e quella vecchia smette subito di funzionare.

### Accesso con OIDC

Issue #185. Ogni utente può collegare un account di un provider OIDC al suo utente di Wayfinderr, e poi accedere con l'uno o con l'altro. Un account non collegato a nessun utente non entra mai. Le impostazioni sono nella [Access API](#access-api); queste rotte sono pagine che apre il browser, quindi ogni risposta è un redirect.

```
GET    /api/auth/oidc/start      accesso: al provider, poi di nuovo su /?oidc=<esito>
GET    /api/auth/oidc/link       collega l'utente collegato (una sessione, non una chiave API): al provider e ritorno
GET    /api/auth/oidc/callback   il redirect URI: PUBLIC_URL + /api/auth/oidc/callback
DELETE /api/auth/oidc/link       scollega l'account dell'utente collegato (204)
```

Il flusso usa l'authorization code con PKCE (S256), `state` e `nonce`, tenuti per 10 minuti nel cookie firmato `wayfinderr_oidc` (percorso `/api/auth/oidc`). Con un client secret il client si autentica con `client_secret_basic`; senza, come client pubblico. L'account è la coppia issuer + `sub` dell'ID token; il nome mostrato viene da `preferred_username`, `name` o `email`. Una sessione aperta con OIDC dura come una aperta con la password e non chiede mai una password nuova; uscire chiude solo la sessione di Wayfinderr, non quella del provider.

L'esito arriva alla pagina in `?oidc=`:

| `oidc` | Quando |
|--------|------|
| `signed-in` | Accesso fatto: il cookie di sessione è impostato |
| `linked` | L'account è collegato all'utente collegato |
| `auth_oidc_not_linked` | Accesso con un account non collegato a nessun utente |
| `auth_oidc_already_linked` | Collegamento di un account già collegato a un altro utente |
| `auth_user_disabled` | Accesso di un utente disattivato |
| `auth_required` | Collegamento senza una sessione, o con un altro utente collegato al ritorno |
| `auth_oidc_not_configured` | Accesso con OIDC spento o incompleto |
| `auth_oidc_state` | Il cookie del flusso manca, è scaduto o non corrisponde (un altro browser, oltre 10 minuti) |
| `auth_oidc_failed` | Il provider non è raggiungibile, ha rifiutato, o ha mandato un token che non torna |
| `cross_site_request` | `/link` aperto da un altro sito |

## Users API

Solo per gli amministratori (altrimenti 403 `auth_admin_required`). Un utente si mostra come in [Stato](#stato): mai la password o la chiave API.

```
GET    /api/users                 tutti gli utenti, dal più vecchio
POST   /api/users                 { "username": "…", "password": "at-least-8-chars", "role": "USER" | "ADMIN" }
PATCH  /api/users/:id             { "role": "ADMIN" | "USER", "disabled": true | false }
DELETE /api/users/:id
POST   /api/users/:id/password    { "password": "at-least-8-chars" }
POST   /api/users/:id/sign-out
POST   /api/users/:id/api-key
DELETE /api/users/:id/oidc
```

- `POST /api/users` crea l'utente con `mustChangePassword: true` (al primo accesso sceglie una password sua) e una chiave API sua; `role` è `USER` se non indicato. **201** con l'utente.
- `PATCH` cambia il ruolo o attiva/disattiva l'utente. Disattivarlo chiude subito le sue sessioni e ferma la sua chiave API finché non viene riattivato.
- `DELETE` elimina l'utente: le sue sessioni finiscono e la sua chiave API smette di funzionare. Quello che ha fatto resta. **204**.
- `…/password` imposta una password nuova, da cambiare al prossimo accesso; le sue sessioni finiscono, la sua chiave API continua a funzionare. **200** con l'utente.
- `…/sign-out` chiude tutte le sessioni dell'utente (**204**); `…/api-key` gli dà una chiave API nuova, non restituita (**204**): la vede nel suo menu dell'account.
- `…/oidc` scollega l'account OIDC dell'utente: accede solo con la password finché non ne collega di nuovo uno. **200** con l'utente.

| Stato | `code` | Quando |
|--------|--------|------|
| 400 | `user_invalid_input` | Nome utente mancante o troppo lungo, password troppo corta o troppo lunga, ruolo o stato sconosciuti |
| 404 | `user_not_found` | Nessun utente con quell'id |
| 409 | `user_exists` | Un altro utente ha quel nome (maiuscole o minuscole non contano) |
| 409 | `user_last_admin` | La modifica lascerebbe senza amministratori attivi |
| 409 | `user_self` | Un amministratore che disattiva o elimina se stesso |

## Access API

Solo per gli amministratori. Le impostazioni di accesso, ognuna con il suo valore e da dove arriva: `env` (impostata nel compose, qui in sola lettura), `gui` (salvata qui) o `default`. Una variabile impostata nel compose vince sempre.

```
GET /api/access
PUT /api/access
```

**Risposta** (tutte e due):
```json
{
  "sessionTtl": { "value": "7d", "source": "default", "env": "SESSION_TTL" },
  "sessionSliding": { "value": "true", "source": "env", "env": "SESSION_SLIDING" },
  "oidcEnabled": { "value": "true", "source": "gui", "env": "OIDC_ENABLED" },
  "oidcProviderName": { "value": "Authentik", "source": "gui", "env": "OIDC_PROVIDER_NAME" },
  "oidcIssuer": { "value": "https://auth.example.org/application/o/wayfinderr/", "source": "gui", "env": "OIDC_ISSUER" },
  "oidcClientId": { "value": "wayfinderr", "source": "gui", "env": "OIDC_CLIENT_ID" },
  "oidcClientSecret": { "value": "", "isSet": true, "source": "gui", "env": "OIDC_CLIENT_SECRET" },
  "oidcScopes": { "value": "openid profile", "source": "default", "env": "OIDC_SCOPES" },
  "publicUrl": { "value": "https://wayfinderr.example.org", "source": "env", "env": "PUBLIC_URL" }
}
```

`PUT` prende i campi da cambiare: `sessionTtl` (un numero e `m`, `h` o `d`, da `5m` a `365d`), `sessionSliding` e `oidcEnabled` (`true`/`false`), `oidcProviderName`, `oidcIssuer` (http(s), tenuto come lo scrive il provider), `oidcClientId`, `oidcClientSecret`, `oidcScopes` (separati da spazi, con `openid`) e `publicUrl` (http(s), senza percorso); una stringa vuota torna al predefinito. Il client secret non viene mai restituito (`isSet` dice se c'è): una stringa vuota lo tiene, `null` lo cancella. L'accesso con OIDC funziona quando `oidcEnabled` è `true` e issuer, client ID e indirizzo pubblico sono impostati. Non si salva niente quando un valore è sbagliato: 400 `access_invalid_value`, o 409 `access_set_in_compose` per un campo impostato nel compose; `field` dice quale.

```
POST /api/access/oidc/test
```

Legge il documento di discovery del provider con le impostazioni salvate (come se OIDC fosse acceso). **Risposta:** 200 OK `{ "issuer": "…", "authorizationEndpoint": "…", "redirectUri": "…" }`; 400 `auth_oidc_not_configured` senza issuer, client ID o indirizzo pubblico; 502 `auth_oidc_failed` quando il provider non risponde come un provider OIDC.

## Servers API

### Elenco dei server

```
GET /api/servers
```

Il token dell'API e la password SSH non vengono mai restituiti: `hasApiToken` e `hasSshPassword` dicono se ce n'è uno salvato.

`sshHostKey` è l'impronta SHA256 della chiave dell'host SSH del server (`SHA256:…`), tenuta alla prima connessione e controllata a ogni altra: un server che risponde con un'altra chiave viene rifiutato prima di mandare la password o un file (`SSH host key of … changed: expected …, got …` nell'errore). `null` fino alla prima connessione. Sola lettura: si svuota quando cambiano `sshHost` o `sshPort`, o con `DELETE /api/servers/:id/ssh-host-key`.

`type` è il tipo di server: `ULTRA` (Ultra.cc: lo spazio libero dall'Ultra-API su `apiEndpoint`, via SSH quando è irraggiungibile; l'Ultra-API si può riavviare), `SEEDBOX` (un'altra seedbox) o `SSH` (un server qualsiasi). `SEEDBOX` e `SSH` non hanno API (`apiEndpoint` è `null`): il loro spazio libero si legge sempre via SSH, dalla quota dell'account, altrimenti dal disco di `sshPath`.

**Risposta:**
```json
[
  {
    "id": "cuid123",
    "name": "Server 1",
    "type": "ULTRA",
    "apiEndpoint": "https://user.host.usbx.me/ultra-api/get_diskquota",
    "hasApiToken": true,
    "hasSshPassword": false,
    "sshHost": "host.usbx.me",
    "sshPort": 22,
    "sshHostKey": "SHA256:Xb3Kc0lYw1AqEnmz0ZcVpT9u7oRfX2gD4hJ8sLkQaM0",
    "sshUsername": "user",
    "maxRetries": 3,
    "backoffStrategy": "exponential",
    "releaseDir": "downloads/qbittorrent",
    "releaseTag": "TAG",
    "trackerCommand": "unit3dup -u {path}",
    "packCommand": "unit3dup -f {path}",
    "releaseAuto": false,
    "lastSpaceCheckAt": "2026-10-04T15:30:00Z",
    "createdAt": "2026-10-04T10:00:00Z"
  }
]
```

### Creare un server

```
POST /api/servers
Content-Type: application/json

{
  "name": "Server 1",
  "type": "ULTRA",
  "apiEndpoint": "https://user.host.usbx.me/ultra-api/get_diskquota",
  "apiToken": "your-token",
  "sshHost": "host.usbx.me",
  "sshPort": 22,
  "sshUsername": "user",
  "maxRetries": 3,
  "backoffStrategy": "exponential"
}
```

Servono `name`, `sshHost` e `sshUsername`; per `ULTRA` anche `apiEndpoint` (un URL http(s)) e `apiToken`. Senza `type` il server è `ULTRA`. Per `SEEDBOX` e `SSH` i campi dell'API si ignorano. `400` con `error` dice cosa manca (`Missing: Ultra-API token`) o che il tipo è sconosciuto.

**Risposta:** 201 Created
```json
{
  "id": "cuid123",
  "name": "Server 1",
  ...
}
```

### Modificare un server

```
PUT /api/servers/:id
Content-Type: application/json

{
  "name": "Server 1 Updated",
  "maxRetries": 5
}
```

I campi lasciati fuori o vuoti tengono il valore salvato (quindi un `apiToken` o una `sshPassword` vuoti tengono quelli di adesso), tranne `releaseTag`, `trackerCommand` e `packCommand`, che un valore vuoto svuota.

`type` può cambiare: il server si controlla di nuovo come il tipo nuovo (un server che diventa `ULTRA` vuole `apiEndpoint` e `apiToken`), e uno che smette di essere `ULTRA` perde `apiEndpoint`, `apiToken`, `autoRestartApi` e l'ultimo riavvio. `POST /api/servers/:id/restart-api` risponde `400` per un server che non è `ULTRA`.

**Campi della pubblicazione** (vedi [Release API](#release-api)): `releaseDir` la cartella dove vanno i file rinominati, come `<releaseDir>/<name>/<name>.mkv` (relativa alla home SSH, o assoluta; predefinita `downloads/qbittorrent`); `releaseTag` il `-TAG` in fondo al nome (vuoto = nessuno); `packCommand` come `trackerCommand` ma per un pack di stagione, dove `{path}` è la sua cartella; `trackerCommand` lanciato sul server dopo la rinomina, con `{path}`, `{folder}` e `{name}` sostituiti dal percorso del file, dalla sua cartella e dal suo nome tra virgolette per la shell (il percorso si aggiunge in fondo quando non c'è; vuoto = solo rinomina); `releaseAuto` true per chiedere il nome subito dopo ogni caricamento (`releaseStatus` `CONFIRM`).

**Risposta:** 200 OK

### Cancellare un server

```
DELETE /api/servers/:id
```

**Risposta:** 204 No Content

### Dimenticare la chiave dell'host SSH

```
DELETE /api/servers/:id/ssh-host-key
```

Per un server reinstallato: la connessione successiva tiene la chiave che vede. Registrato al livello `warn`.

**Risposta:** 200 OK, il server con `sshHostKey: null`

### Provare la connessione al server

```
POST /api/servers/:id/test
```

Legge lo spazio (l'API dello spazio, altrimenti via SSH), poi prova l'accesso SSH/SFTP e la cartella di caricamento.

**Risposta:** 200 OK
```json
{ "ok": true, "freeSpaceGB": "745.10", "spaceSource": "api" }
```

`spaceSource` è `quota` o `disk` quando l'API dello spazio non si raggiunge e lo spazio è stato letto via SSH (vedi sotto). `502` con `error` quando né l'API né SSH danno lo spazio, o l'accesso SSH/SFTP fallisce.

### Riavviare l'Ultra-API

```
POST /api/servers/:id/restart-api
```

Entra via SSH e lancia lo script Ultra-API di Ultra (`bash <(wget -qO- https://scripts.ultra.cc/util-v2/Ultra-API/main.sh)`) in uno pseudo-terminale, scegliendo la voce *Restart* del suo menu, poi controlla di nuovo l'API dello spazio (ogni 5 s, fino a 30 s). Può volerci qualche minuto.

**Risposta:** 200 OK
```json
{ "ok": true, "message": "Ultra-API restarted, the API is reachable again", "output": "…", "freeSpaceGB": "745.10" }
```

`502` con `error` (e l'`output` dello script) quando SSH fallisce, lo script non mostra la voce *Restart* o l'API resta irraggiungibile dopo; `409` mentre è in corso un riavvio dello stesso server. Con `autoRestartApi: true` sul server (`PUT /api/servers/:id`), il backend fa lo stesso da solo quando l'API non si raggiunge (non per 401/403), al massimo una volta ogni 15 minuti per server. Ogni riavvio manda un evento WebSocket `server-api-restart` (`serverId`, `auto`, `running`, poi `ok` e `message`).

## Space API

### Spazio di tutti i server

```
GET /api/space
```

Restituisce lo spazio libero attuale di tutti i server (in cache per 60 s).

Lo spazio arriva dall'API dello spazio del server (Ultra.cc). Quando l'API non si raggiunge, si legge invece via SSH, così il server continua ad accettare caricamenti: la quota disco dell'utente (`quota -w`, limite morbido, altrimenti rigido), altrimenti lo spazio libero del disco della cartella di caricamento (SFTP `statvfs@openssh.com`). Sul disco condiviso di una seedbox senza quota, lo spazio libero è quello di tutto il disco, non dell'account.

**Risposta:**
```json
[
  {
    "id": "cuid123",
    "name": "Server 1",
    "reachable": true,
    "spaceSource": "api",
    "apiReachable": true,
    "freeSpaceBytes": "1234567890",
    "usedSpaceBytes": "987654321",
    "totalSpaceBytes": "2222222211",
    "freeSpaceGB": "1234.56",
    "lastSpaceCheckAt": "2026-10-04T15:30:00Z"
  }
]
```

- `reachable`: lo spazio si è potuto leggere (API o SSH); `false` tiene il server fuori dai caricamenti
- `spaceSource`: `api`, `quota` o `disk` (letto via SSH), `null` quando non è stato letto
- `apiReachable`: `false` quando l'API non ha risposto (anche mentre lo spazio arriva da SSH)

### Spazio di un server

```
GET /api/space/:id
```

**Risposta:** 200 OK
```json
{
  "id": "cuid123",
  "name": "Server 1",
  "freeSpaceBytes": "1234567890",
  "freeSpaceGB": "1234.56"
}
```

### Aggiornare lo spazio di un server

```
POST /api/space/:id/refresh
```

Salta la cache e legge lo spazio di nuovo.

**Risposta:** 200 OK
```json
{
  "freeSpaceBytes": "1234567890",
  "freeSpaceGB": "1234.56",
  "cachedAt": "2026-10-04T15:35:00Z"
}
```

## System API

### Dischi locali

```
GET /api/system/disks
```

Spazio libero/usato della macchina dove gira il backend, per i filesystem della cartella osservata, della cartella dei download (`key: "downloads"`, con `RIP_ENABLED=true`: gli archivi RAR si estraggono lì o su quello della cartella osservata) e della cartella del database. Le cartelle sullo stesso filesystem si raggruppano in una voce, quindi `sameDisk: true` vuol dire che condividono un disco. `freeBytes` è lo spazio che si può ancora scrivere (su Linux esclude i blocchi riservati a root).

`kind` è `disk` (dispositivo a blocchi: disco locale, block storage di una VPS), `network` (NFS, SMB, sshfs, percorso UNC), `shared` (cartella dell'host vista da una VM o da Docker Desktop: 9p, virtiofs...), `memory` (tmpfs) o `other` (per esempio overlay). `device` e `fsType` si conoscono solo su Linux. In Docker i percorsi sono quelli dentro il container.

**Risposta:** 200 OK
```json
{
  "sameDisk": false,
  "disks": [
    {
      "id": "/dev/sdb1",
      "mountPoint": "/makemkv-output",
      "device": "/dev/sdb1",
      "fsType": "ext4",
      "kind": "disk",
      "totalBytes": "1000204886016",
      "freeBytes": "612345678848",
      "usedBytes": "387859207168",
      "folders": [{ "key": "watch", "label": "Watch folder", "path": "/makemkv-output" }]
    },
    {
      "id": "/dev/sda1",
      "mountPoint": "/app/data",
      "device": "/dev/sda1",
      "fsType": "ext4",
      "kind": "disk",
      "totalBytes": "250059350016",
      "freeBytes": "180123456512",
      "usedBytes": "69935893504",
      "folders": [{ "key": "data", "label": "Database", "path": "/app/data" }]
    }
  ],
  "missing": []
}
```

Una cartella che non esiste (o non si può leggere) compare in `missing` con un `error`.

### Variabili del compose

```
GET /api/system/compose
```

Solo per gli amministratori (altrimenti 403). Le variabili che si impostano solo nell'ambiente, con il valore in uso, per **Impostazioni** → *Compose*. `source` è `compose` quando l'ambiente dà un valore diverso dal predefinito, altrimenti `default`. `ignored` è quello che dice l'ambiente quando non si capisce: in `value` c'è allora quello in uso. Una chiave o un codice ha `isSet` e `value` vuoto; un indirizzo arriva senza utente, password e query.

**Risposta:** 200 OK
```json
[
  { "key": "RIP_ENABLED", "group": "modules", "value": "false", "source": "default", "ignored": "True" },
  { "key": "MAX_CONCURRENT_UPLOADS", "group": "uploads", "value": "3", "source": "compose" },
  { "key": "TMDB_API_KEY", "group": "tmdb", "value": "", "isSet": true, "source": "compose" }
]
```

### Cartelle

```
GET /api/system/folders
PUT /api/system/folders
```

Solo per gli amministratori (altrimenti 403). Dove sono le cartelle, per **Impostazioni** → *Cartelle*. `value` è relativo a `root` (`DATA_DIR`); con `root` vuoto ogni cartella ha il suo mount, e `value` è il percorso intero (`merge` è allora quella dei rip). `available` sono le cartelle che ci sono, tra cui scegliere. `pending`: un'installazione passata a `DATA_DIR` con le cartelle ancora da confermare; fino ad allora ogni altra richiesta che cambia qualcosa (tranne utenti, accesso, server, client e log) risponde 409.

**Risposta:** 200 OK
```json
{
  "root": "/data",
  "pending": false,
  "folders": [
    { "key": "downloads", "value": "downloads", "default": "downloads", "exists": true },
    { "key": "rip", "value": "media/rip", "default": "rip", "exists": true },
    { "key": "webdl", "value": "webdl", "default": "webdl", "exists": true },
    { "key": "merge", "value": "merge", "default": "merge", "exists": true },
    { "key": "seeding", "value": "seeding", "default": "seeding", "exists": true }
  ],
  "available": ["downloads", "media", "media/rip", "merge", "seeding", "webdl"]
}
```

### Impostazioni della pubblicazione locale

```
GET /api/system/release
PUT /api/system/release               { "destination": "local", "ittup": { "ITT_APIKEY": "…" } }
PUT /api/system/release/ittup.json    { "config": "<the text of an ittup.json>" }
```

Solo amministratori (403 altrimenti). Dove vanno i film quando sono pronti, e le impostazioni di ITTUP ([Guida all'uso](usage.md#con-ittup)), per **Impostazioni** → *Pubblicazione locale*. Ogni chiamata risponde con lo stesso oggetto.

`destination`: `server` (il predefinito) o `local`; con `local` un film rippato o unito resta `PAUSED` con `releaseStatus` `CONFIRM` finché non si [pubblica](#rinomina-e-caricamento-sul-tracker) o si manda su un server (`POST /api/uploads/:id/paused/upload`); `409` quando nessun client ha `localRelease`. In `ittup` una chiave assente o vuota resta com'è, `null` la toglie. `ittup.json` mette una configurazione di ITTUP fatta altrove al posto di quella di qui; `400` quando non lo è.

**Risposta:** 200 OK
```json
{
  "destination": "local",
  "clients": [{ "id": "client123", "name": "qBittorrent", "via": "ITTUP" }],
  "ittup": {
    "available": true,
    "seen": 2,
    "alive": true,
    "version": "1.14.0",
    "options": { "ITT_APIKEY": true, "TVDB_APIKEY": false, "IMGBB_KEY": true, "NUMBER_OF_SCREENSHOTS": 4 },
    "sharedTmdb": true,
    "missing": ["TVDB_APIKEY"]
  }
}
```

`available`: tutto sta in una cartella sola (`DATA_DIR`) e il volume di ITTUP è montato nel backend. `seen`: i secondi da quando il suo container si è fatto vivo (`null`: mai). `options`: una chiave è solo `true` (impostata) o `false`, mai il suo valore. `missing`: cosa serve ancora; `IMAGE_HOST` sta per la chiave di un host delle immagini qualsiasi. `sharedTmdb`: la chiave TMDB in uso è quella di Wayfinderr.

`PUT` prende le cinque cartelle, `{ "downloads": "downloads", "rip": "media/rip", "webdl": "webdl", "merge": "merge", "seeding": "seeding" }`, e risponde come `GET` più quello che è successo ai percorsi salvati: `moved` (seguono la loro cartella), `left` (il file è ancora nella cartella di prima) e `unknown` (in nessuna cartella). 400 per una cartella che non si può usare, con la sua `key` in `folder`; 409 senza `DATA_DIR`, o mentre è in corso un rip, un merge o un caricamento.

## Uploads API

### Elenco dei caricamenti

```
GET /api/uploads?limit=50&offset=0&status=COMPLETED
```

**Parametri della query:**
- `limit`: risultati massimi (predefinito 50)
- `offset`: scostamento per la paginazione (predefinito 0)
- `status`: filtro per stato (PENDING, QUEUED, UPLOADING, COMPLETED, FAILED, SKIPPED, CANCELLED, HELD, MERGED, PAUSED)
- `serverId`: filtro per server

**Risposta:**
```json
[
  {
    "id": "upload123",
    "filename": "movie.mkv",
    "size": "1073741824",
    "status": "COMPLETED",
    "progress": 100,
    "hasItalianAudio": true,
    "hasItalianSubtitles": false,
    "serverId": "server123",
    "error": null,
    "createdAt": "2026-10-04T10:00:00Z",
    "completedAt": "2026-10-04T10:30:00Z"
  }
]
```

### Dettagli di un caricamento

```
GET /api/uploads/:id
```

**Risposta:**
```json
{
  "id": "upload123",
  "filename": "movie.mkv",
  "filepath": "/makemkv-output/movie.mkv",
  "size": "1073741824",
  "status": "COMPLETED",
  "progress": 100,
  "progressBytes": "1073741824",
  "hasItalianAudio": true,
  "hasItalianSubtitles": true,
  "mediaInfo": {
    "container": { "format": "Matroska / WebM", "title": "La città sommersa", "duration": 10533.4, "bitrate": 38512000, "chapters": 24 },
    "videoTracks": [
      {
        "index": 0, "codec": "hevc", "profile": "Main 10", "width": 3840, "height": 2160, "aspectRatio": "16:9",
        "frameRate": 23.976, "bitDepth": 10, "pixelFormat": "yuv420p10le", "colorSpace": "bt2020nc",
        "hdr": "Dolby Vision P8 + HDR10", "language": "und", "title": null, "default": true, "forced": false, "bitrate": 33100000
      }
    ],
    "audioTracks": [
      {
        "index": 1, "language": "ita", "codec": "eac3", "profile": null, "channels": 6, "channelLayout": "5.1(side)",
        "sampleRate": 48000, "bitDepth": null, "atmos": false, "title": "Italiano DD+ 5.1", "default": true, "forced": false, "bitrate": 768000
      }
    ],
    "subtitles": [
      { "index": 2, "language": "ita", "codec": "subrip", "title": "Forzati", "default": false, "forced": true, "hearingImpaired": false, "elements": 42, "bitrate": 40 }
    ],
    "hasItalianAudio": true,
    "hasItalianSubtitles": true
  },
  "serverId": "server123",
  "currentRetryCount": 0,
  "retryStrategy": "exponential",
  "error": null,
  "startedAt": "2026-10-04T10:05:00Z",
  "completedAt": "2026-10-04T10:30:00Z",
  "createdAt": "2026-10-04T10:00:00Z"
}
```

`mediaInfo` è il riassunto di ffprobe, salvato come stringa JSON. I caricamenti rilevati dalle versioni precedenti hanno solo `language`, `codec` e `index` per traccia, senza `container` e `videoTracks`.

### Versione della pubblicazione

La versione (*Extended*, *Director's Cut*…) da cui parte il nome della pubblicazione, scelta prima (issue #108). L'elenco e i dettagli di un caricamento hanno `version` (scelta sul file stesso: `null` non scelta, `""` nessuna) e `releaseVersion`, quella da cui parte la rinomina:

```json
"releaseVersion": {
  "version": null,
  "origin": null,
  "from": null,
  "toChoose": true,
  "sources": [
    { "origin": "rip", "version": "Extended", "from": "Orbita.Silenziosa.2010.COMPLETE.BLURAY-XYZ" },
    { "origin": "torrent", "version": "Theatrical", "from": "plan" }
  ]
}
```

`sources` è quello che dice ogni posto: `rip` (il suo rip, [`PUT /api/rips/:id/version`](#versione-di-un-rip)), `torrent` (il suo .torrent d'origine, `version` in [`POST /api/source-torrents`](#file-torrent-dorigine-mandati-prima); `from` chi l'ha mandato), `plan` (il suo piano di merge, `version` in [`POST /api/merge/plans`](#coppie-previste)) e, per un file unito, `merge` (la versione di ciascuno dei suoi due file; `from` il nome del file). Vince la `version` del caricamento stesso (`origin: "upload"`); altrimenti le fonti d'accordo danno la loro (`Director's Cut` e `directors cut` sono la stessa), nessuna dà `version: null`, e fonti in disaccordo danno `toChoose: true`: il dialogo di rinomina aspetta una scelta. Quello che dice il nome del file non è mai una fonte (solo `suggestedVersion` nella [proposta di rinomina](#proposta-di-rinomina)).

```
PUT /api/uploads/:id/version   { "version": "Extended" }
```

`version`: una stringa fino a 60 caratteri (`""` nessuna), o `null` per tornare a seguire le fonti. **Risposta:** il caricamento con `releaseVersion`; `400` quando non è né l'una né l'altro, `404`. Anche una rinomina la imposta sulla versione confermata. Quando un rip, un .torrent d'origine o un piano di merge ricevono un'altra versione, i caricamenti la cui `version` è diversa la lasciano (torna `null`), così la seguono (o hanno una versione da scegliere).

### Rileggere le tracce

```
POST /api/uploads/:id/media
```

Lancia di nuovo ffprobe sul file locale e salva il risultato (la pagina dei dettagli lo chiama per i caricamenti senza `container`, e il suo pulsante **Read again** in qualsiasi momento). Quando il file locale non c'è più, un caricamento `COMPLETED` si legge invece sul server (ffprobe via SSH, su `remotePath`). Restituisce il caricamento aggiornato; `409` quando il file non è in nessuno dei due posti.

### Scaricare il file, o un estratto

Il file di un caricamento finché è ancora su questa macchina (issue #142): per guardare un rip, o i due file di una coppia prima del merge, quando Wayfinderr gira su un server in cloud. L'elenco e i dettagli di un caricamento hanno `localFile`: `true` quando si può scaricare.

```
GET /api/uploads/:id/file
```

Il file intero, mandato a flusso, con il nome del caricamento (`Content-Disposition: attachment`). Le richieste `Range` funzionano: un download interrotto riprende, un lettore salta nel film. Si manda solo il file del caricamento, e solo dalle cartelle dei rip, dei WEB-DL e dei film uniti, o da un archivio estratto accanto ai download (`<download>/.wayfinderr/unpack`): mai un file pubblicato in locale dove è in seeding (`LOCAL_RELEASE_DIR`), mai uno a cui punta un link fuori da quelle cartelle. Leggerlo non cambia niente: un file tenuto resta tenuto, un merge o un caricamento non aspettano. `404` quando il caricamento o il suo file non ci sono (caricato e cancellato, fuori da quelle cartelle).

```
GET /api/uploads/:id/clip?from=end&minutes=5
```

Pochi minuti del file tagliati senza ricodificare (ffmpeg, copia delle tracce: pochi secondi di una CPU, niente GPU), mandati come Matroska mentre si tagliano, senza file temporanei. ffmpeg salta prima al punto con l'indice del file, quindi dal disco si legge solo l'estratto.

- `from`: `start` (i primi minuti, il predefinito), `end` (gli ultimi) o un tempo in secondi. Un estratto troppo vicino alla fine si sposta indietro per durare quanto chiesto; uno più lungo del film è tutto il film.
- `minutes`: da 1 a 30 (di base 5).

Tiene tutte le tracce (video, audio, sottotitoli, capitoli). Copiato così com'è, il video parte dal fotogramma chiave prima dell'inizio, qualche secondo prima, e il tempo dell'estratto parte da 0: il nome dice da dove viene, `<file> - 01.52.30-01.57.30.mkv`. Niente `Content-Length`, niente `Range`.

**Errori:** `400` (`from` o `minutes` non validi, un inizio dopo la fine del film), `404`, `409` (`from=end` quando la durata del film non è nota), `429` (si stanno già tagliando 4 estratti), `500` (ffmpeg è fallito prima di mandare qualcosa; a estratto partito, un errore lo interrompe).

```
GET /api/uploads/:id/frame?at=6820.5&width=320
GET /api/uploads/:id/frame?at=6820.5&width=160&key=1
```

Un fotogramma del file come JPEG, per il finale del film nel report di una coppia (#152) e per i punti del report visti affiancati (#153). ffmpeg cerca sull'indice del file prima di leggere (pochi MB, anche di un film 4K), decodifica il primo fotogramma lì e lo rimpicciolisce; il file si legge soltanto. Un film HDR (HDR10, HLG, Dolby Vision) si converte in SDR, dopo averlo rimpicciolito (#176), se l'ffmpeg dell'immagine lo sa fare (`zscale`), altrimenti il fotogramma esce slavato. Si leggono gli stessi file di `/file` e `/clip`.

- `at`: l'istante in secondi (anche con i decimali).
- `width`: da 64 a 640 pixel (di base 320); l'altezza segue l'immagine.
- `key=1` (#176): il fotogramma chiave nell'istante o poco prima (di solito meno di un secondo prima, su un Blu-ray), invece del fotogramma esatto. Si decodifica solo quello, non tutti quelli fino all'istante: è molto più veloce, ed è quello che chiede la timeline.

I fotogrammi restano in una cartella di cache (`<temp>/wayfinderr-frames`, i 400 più recenti), con chiave il file, la sua dimensione e data, l'istante, la larghezza e `key`: riaprire il report non legge niente. Si leggono tre fotogrammi alla volta, e fino a 24 aspettano in coda. `Cache-Control: private, max-age=86400`.

**Errori:** `400` (`at` o `width` non validi, un istante dopo la fine del film), `404`, `429` (troppi fotogrammi in coda), `500` (ffmpeg non ha trovato un fotogramma lì, o è fallito).

### Riprovare un caricamento fallito

```
POST /api/uploads/:id/retry
```

Rimette in coda un caricamento fallito, saltato o fermato.

**Risposta:** 200 OK
```json
{
  "status": "QUEUED",
  "message": "Upload queued for retry"
}
```

### Fermare un caricamento

```
POST /api/uploads/:id/cancel
```

Ferma un caricamento `QUEUED` o `UPLOADING`. Uno in coda esce dalla coda; un trasferimento in corso
si interrompe e il file parziale `.<filename>.part` sul server si cancella. Il caricamento diventa
`CANCELLED` e si può far ripartire con `/retry`.

La richiesta aspetta che il trasferimento si fermi (fino a 10 secondi) e restituisce il
caricamento. Il suo `status` è `CANCELLED`, o `COMPLETED` se il trasferimento è finito prima di
poterlo fermare.

**Risposta:** 200 OK (il caricamento), 409 se il caricamento non è in coda né in caricamento

### File tenuti per un merge

Con `MERGE_ENABLED=true` un file nuovo può essere tenuto per un merge invece di caricato: il suo `status` è `HELD`, `holdKind` dice perché (`NO_ITALIAN`: niente audio italiano; `TWIN`: c'è in giro un gemello dello stesso film; `POSSIBLE_TWIN`: forse uno, o non si sono potuti cercare i client di download) e `holdMessage` nomina il gemello trovato (un file tenuto, un rip, un torrent). Vedi *Merge con Dyadrr* nella [Guida all'uso](usage.md#merge-con-dyadrr). Un file tenuto non viene mai caricato, cancellato, pubblicato in locale o tolto dalla cronologia finché non succede una di queste:

```
POST /api/uploads/:id/hold/upload
```

Lo carica così com'è: va nella coda dei caricamenti (la regola sulle tracce del server vale comunque, quindi un file senza italiano si salta con `SKIP_NO_ITA`). **Risposta:** 200 OK (il caricamento), 404, 409 se non è tenuto.

```
POST /api/uploads/:id/hold/delete
```

Cancella il file da questa macchina (uno estratto da un archivio accanto ai download lo cancella il ripper) e il suo record; anche uno di cui si rifà il rip, ancora senza file (issue #184). Si tolgono anche le sue coppie che Dyadrr non sta elaborando e non sono unite (`ELIGIBLE`, `REFUSED`, `ERROR`, `CANCELLED`), ciascuna con `merge-pair-removed`: senza il file non si potrebbero analizzare di nuovo. **Risposta:** 200 OK `{ "ok": true }`, 404, 409 se non è tenuto o mentre una sua coppia è in analisi o in merge.

`DELETE /api/uploads/:id` (togliere dalla cronologia) risponde 409 per un file tenuto: il suo file resterebbe nella sua cartella, senza mai essere ripreso.

**Rip rifatto** (issue #184). Un file tenuto il cui film si rifà (`POST /api/rips/:id/rip-again`) ha `ripAgainId` e `ripAgain`: `{ ripId, ripStatus, reason, discPresent }` (lo stato del rip e perché si è fermato, `ripStatus: null` quando il rip non c'è più; `discPresent`: il suo disco è ancora nei download, quindi *Retry* può funzionare); altrimenti `ripAgain` è `null`. Finché il file nuovo non arriva, `/hold/upload`, `/file`, `/clip`, `/frame` e `/media` rispondono 409 `The file is being ripped again: wait for its rip to end`, e metterlo in coppia o analizzare le sue coppie risponde 409 `<file> is being ripped again: wait for its new file`.

`holdKind` è anche `MANUAL` (tenuto a mano: con la richiesta qui sotto, perché il suo rip era segnato *Hold for merge*, o mentre è acceso *Hold every new file*; `holdMessage` dice quale) o `PLANNED` (un file di una coppia prevista, vedi *Coppie previste* nella Merge API), o `DV` (il file di un disco che aspetta il Dolby Vision di un WEB-DL, #272).

```
POST /api/uploads/:id/hold
```

Tiene a mano un file non ancora su un server (`PENDING`, `QUEUED`, `FAILED`, `SKIPPED`, `CANCELLED`): un caricamento in coda prima esce dalla coda, come fa `/cancel`, poi diventa `HELD` con `holdKind: "MANUAL"` e `holdMessage: "Held by hand"`, e manda `upload-held`. Da lì valgono le azioni solite di un file tenuto. **Risposta:** 200 OK (il caricamento), 404, 409 con il merge spento, mentre è `UPLOADING` (prima fermalo), una volta `COMPLETED` (anche quando il trasferimento è finito prima di poterlo fermare), quando è già tenuto, o quando il file non è più sul disco.

**Il gemello su un'altra macchina** (issue #85). Quando il gemello migliore è un torrent di un client *solo ricerca* (vedi [Clients API](#clients-api-qbittorrent)), il caricamento tenuto lo porta in `holdTwin`, controllato su quella macchina via SSH: `clientId`, `clientName`, `hash`, `torrent`, `filename` (il suo MKV nel torrent), `path` (via SSH), `size`, `hasItalianAudio` (dai suoi primi 16 MB; `null` se non letto), `fetchable` e `reason` (perché no), e `fetchedPath` una volta copiato. `twinFetch` è la copia nella cartella osservata dall'avvio del backend (`status` `QUEUED` · `WAITING` per un rip che scrive · `COPYING` · `DONE` · `FAILED` · `CANCELLED`, `bytes`, `total`, `target`, `message`), altrimenti `null`.

```
GET    /api/uploads/:id/twin
POST   /api/uploads/:id/twin/fetch
DELETE /api/uploads/:id/twin/fetch
```

`GET` controlla di nuovo il gemello (il torrent nel suo client, il file via SSH), lo tiene sul caricamento con il suo `holdMessage`, e risponde che cosa farebbe la copia: `{ twin, target, exists, partBytes, freeBytes, needBytes, state }` (`target`: il nome dell'MKV nella cartella osservata; `exists`: lì c'è già un file con quel nome; `partBytes`: quello che ha lasciato una copia precedente, ripresa; `needBytes`: il resto del file e 2 GB). `POST` avvia la copia, o la mette in fila (una alla volta): `202` con `twinFetch`; `409` mentre gira, quando è già recuperato o il nome è occupato, `507` senza spazio, `400` quando non si può recuperare (`reason`). Il file si scrive come `.<nome>.part` e si rinomina quando è completo con la dimensione dell'originale; la copia poi viene tenuta come gemello di questo caricamento (`holdKind` `TWIN`). `DELETE` la ferma e cancella il file parziale (`404` quando non gira niente). Il file sull'altra macchina si legge soltanto. Anche caricare così com'è il file tenuto, o cancellarlo, ferma una copia. Ogni cambiamento manda un evento WebSocket `twin-fetch`.

### Riconoscere il torrent di un caricamento

```
POST /api/uploads/:id/torrent/check
```

Cerca di nuovo il torrent d'origine (per esempio dopo aver aggiunto un client). Per i caricamenti `COMPLETED` e per quelli ancora `PENDING`, `QUEUED` o `UPLOADING`: mentre il caricamento è in corso una corrispondenza è solo suggerita (`REVIEW`), mai tolta da sola; quando si completa il torrent si riconosce di nuovo come al solito. Restituisce il caricamento aggiornato; vedi `torrentStatus` sotto.

### Togliere il torrent riconosciuto

```
POST /api/uploads/:id/torrent/remove
```

Toglie subito il torrent riconosciuto dal suo client (il pulsante "Remove torrent now"), anche mentre il caricamento è in corso. Usa l'impostazione `deleteFiles` del client. Restituisce il caricamento aggiornato, `502` se qBittorrent rifiuta.

### Aggiungere a mano il .torrent d'origine

```
POST /api/uploads/:id/torrent/file
POST /api/uploads/torrent-file
Content-Type: application/x-bittorrent
```

Per i torrent d'origine tolti prima che si tenesse il loro tracker, o non trovati: il corpo è il file .torrent del torrent d'origine (fino a 10 MB), scaricato di nuovo dal suo tracker, il nome del file in `?name=` (facoltativo, altrimenti il nome del torrent). L'host del suo tracker (da `announce`, altrimenti `announce-list`) va in `torrentTracker`; il file si tiene con ogni caricamento a cui serve (`torrentFileName`), al posto di quello di prima.

- `/:id/torrent/file`: per questo caricamento. `REMOVED`: riempie `torrentHash` (e `torrentName`) quando non sono noti; `409` quando il caricamento conosce un altro hash. Con qualsiasi altro `torrentStatus` (non controllato, `NO_MATCH`, `REVIEW`, `ERROR`) su un caricamento `COMPLETED`, o su uno `HELD` per un merge o `MERGED` (un ingresso di un merge): il .torrent diventa il suo torrent d'origine (`torrentName`, `torrentHash`, `torrentTracker`, `torrentScore` `null`), e si chiede il suo hash ai client attivi: ancora in uno, `REVIEW` (si toglie solo a mano, mai da solo), in nessuno `REMOVED`. `409` mentre è `WAITING` o prima che il caricamento si completi, e sul file unito di una coppia (i suoi torrent d'origine sono quelli dei suoi due ingressi: aggiungi lì ogni .torrent), `502` quando un client non si raggiunge per saperlo. Restituisce il caricamento aggiornato.
- `/torrent-file`: per ogni caricamento `REMOVED` con l'info hash del .torrent (più .torrent si mandano uno per richiesta). Restituisce `{ name, infoHash, tracker, uploadIds }`, `404` quando nessun torrent d'origine tolto ha quell'hash.

`400` quando il corpo non è un .torrent, `415` senza il content type, `422` quando il .torrent non nomina un tracker. Ogni caricamento cambiato manda `torrent-updated` con `byHand: true`.

```
GET /api/uploads/:id/torrent/file
```

Il .torrent d'origine tenuto, da scaricare (`application/x-bittorrent`); `404` quando non c'è. Si lascia quando "Check again" riconosce nel caricamento un altro torrent (e si copia il .torrent di quel torrent, quando era stato mandato prima); un controllo che non trova nessun torrent lo tiene, con il suo hash.

**File uniti.** Il file unito di una coppia non ha un torrent d'origine suo: non si riconosce mai in uno (`POST /api/uploads/:id/torrent/check` risponde `409`), e le sue fonti sono i torrent dei due ingressi della coppia (`uploadAId`, `uploadBId`), ciascuno con il suo .torrent, mostrato nella sua pagina. Il suo .torrent è quello della pubblicazione, quando è sul tracker.

### File .torrent d'origine mandati prima

Il .torrent del torrent d'origine, mandato prima che esista il suo caricamento: dal piano di pubblicazione (`origin: "plan"`) quando manda il film a un client, da uno script, o a mano (pagina **Clients**, *Source .torrent files*). Ciascuno si tiene per sempre e si copia nel suo caricamento (`torrentFileName`, più `torrentHash`, `torrentName` e `torrentTracker` quando il caricamento non li ha ancora):

- appena finisce il rip del suo download: il caricamento di un rip il cui download (`downloadName`, la cartella o il file del torrent nei download) ha il nome del torrent, la stessa corrispondenza esatta che fa la pulizia dei torrent con i torrent dei client;
- per un file nella cartella osservata che non arriva da un rip: quando la cartella (o il file, con o senza `.mkv`) in cui sta, in cima alla cartella osservata, ha il nome del torrent;
- quando il caricamento si riconosce nel suo info hash, e subito quando il caricamento esiste già.

I nomi si confrontano esattamente; due torrent tenuti con lo stesso nome non ne copiano nessuno. La pulizia dei torrent cerca poi proprio quell'hash in ogni client: trovato, una corrispondenza certa (punteggio 100, tolto come al solito quando il caricamento è su un server); in nessuno, `REMOVED`.

```
POST /api/source-torrents?name=Orbita.Silenziosa.torrent&tmdbId=900002&label=video&origin=plan
Content-Type: application/x-bittorrent
```

Il corpo è il .torrent (fino a 10 MB); ogni parametro è facoltativo: `name` il nome del file, `tmdbId` il film, `label` a cosa serve (*video* o *audio ITA* di un merge, fino a 100 caratteri), `origin` chi lo manda (fino a 40), `version` la versione del film per il nome della pubblicazione del suo file (fino a 60, vuota per nessuna; vedi [Versione della pubblicazione](#versione-della-pubblicazione)). Lo stesso info hash di nuovo sostituisce il file e tiene i campi non dati. **Risposta:** `201` tenuto, `200` c'era già, con il torrent come sotto; `400` non è un .torrent, `415` senza il content type, `422` senza tracker. Ogni caricamento in cui si copia manda `torrent-updated` con `byHand: true`.

```
GET /api/source-torrents
GET /api/source-torrents/:infoHash
```

Ogni torrent tenuto, dall'ultimo, o uno per il suo info hash v1 (`404` quando non è tenuto, `400` quando non sono 40 caratteri esadecimali):

```json
{
  "infoHash": "edfb378dedd9bc772ded2f449f4b9219a41b5a32",
  "name": "Orbita.Silenziosa.2023.1080p.BluRay",
  "fileName": "Orbita.Silenziosa.torrent",
  "size": "48318382080",
  "tracker": "tracker.example.invalid",
  "tmdbId": 438631,
  "label": "video",
  "version": "Extended",
  "origin": "plan",
  "attachedAt": "2026-11-08T10:47:00.364Z",
  "createdAt": "2026-11-08T10:46:30.226Z",
  "updatedAt": "2026-11-08T10:47:00.364Z",
  "uploadIds": ["cmw7pjrb20001yofarl1zcapu"]
}
```

`uploadIds`: i caricamenti il cui torrent d'origine ha questo hash; `attachedAt`: l'ultima volta che è stato copiato in un caricamento.

```
GET /api/source-torrents/:infoHash/file
DELETE /api/source-torrents/:infoHash
```

Il file, da scaricare; oppure dimenticarlo (`204`; le copie già nei caricamenti restano). `404` quando non è tenuto.

**Campi del torrent in un caricamento:**

| Campo | Significato |
|---|---|
| `torrentStatus` | `null` non controllato · `NO_MATCH` · `REVIEW` corrispondenza trovata, da togliere a mano · `WAITING` rimozione programmata · `REMOVED` · `ERROR` |
| `torrentClientId`, `torrentHash`, `torrentName` | Il torrent riconosciuto |
| `torrentScore` | Corrispondenza, 0-100: 100 per un rip della cartella dei download (il torrent che contiene quel download), altrimenti la corrispondenza dei nomi (la rimozione automatica vuole 100 con l'anno in tutti e due i nomi) |
| `torrentMessage` | Perché è stato tolto o no |
| `torrentTracker` | L'host del tracker del torrent; tenuto con `torrentHash` quando il torrent si toglie |
| `torrentFileName` | Nome del file del suo .torrent, quando aggiunto a mano (il file: `GET /api/uploads/:id/torrent/file`) |

## Release API

Un caricamento su un server si rinomina lì come pubblicazione, come fa moverr.py (`NAME.YEAR.{VERSION}.{HYBRID}.{REMUX}.RESOLUTION.{VU}.{DV}.{P#}.{HDR}.AUDIO.SUBS-TAG.mkv`, nella sua cartella), poi il `trackerCommand` del server (Unit3Dup) lo carica sul tracker. Il comando gira via SSH dentro tmux (sessione `wf-<uploadId>`; servono `tmux` e `bash` sul server), così sopravvive a una connessione caduta o a un riavvio di Wayfinderr; la sua uscita si legge da `~/.wayfinderr/<uploadId>.log`. Un comando alla volta per server, tranne quando si rilancia uno il cui .torrent è già fatto (vedi sotto). Solo per i caricamenti `COMPLETED`.

**Pubblicazione locale** (`?local=1` sulla proposta, sull'anteprima e sulla rinomina): un caricamento non ancora su un server (qualsiasi stato tranne `COMPLETED` e `PENDING`, con il suo file locale ancora lì) si pubblica invece sulla macchina di un client di download con `localRelease` (quello del suo torrent d'origine, altrimenti il primo; vedi [Clients API](#clients-api-qbittorrent)). Con `localVia` `ITTUP` il file si sposta nella cartella del seeding di qui e lo carica il container di ITTUP, senza SSH e senza `trackerCommand`. Con `SSH` si fanno gli stessi passi su quella macchina: il file locale, in `hostWatchDir` del client più il suo percorso nella cartella osservata, si sposta nella `releaseDir` del client, poi gira il suo `trackerCommand`. La rinomina prima ferma un caricamento in coda o in corso (`409` se si sta ancora fermando dopo 10 secondi), poi imposta `status` `COMPLETED`, `serverId` `null` e `localClientId`; da lì ogni chiamata funziona senza `?local=1`, su quel client. `409` quando nessun client è impostato per farlo o il file non c'è più; `502` quando lo spostamento fallisce (le due cartelle devono stare sullo stesso disco).

### Proposta di rinomina

```
GET /api/uploads/:id/release
```

L'analisi delle tracce (video, il codec audio migliore di ogni lingua, sottotitoli, lingue diverse da ITA/ENG) e le risposte precompilate: nome e anno del film dal riconoscimento TMDB del rip, altrimenti dal nome del file; `remux` true per un disco passato al rip; `version` quella scelta prima (`version.version`, vuota quando non c'è o è da scegliere). `version` è la [`releaseVersion`](#versione-della-pubblicazione) del caricamento: con `toChoose` il dialogo non sceglie niente e non rinomina finché non si sceglie una versione. `suggestedVersion` è quello che dicono i nomi (il file, il download del suo rip, il suo torrent d'origine: `Extended`, `Director's Cut`, `Theatrical`…), solo proposto. I caricamenti letti prima che si salvassero i dettagli del video si rileggono, dal file locale o con ffprobe sul server.

```json
{
  "analysis": {
    "video": { "resolution": "2160P", "width": 3840, "height": 2160, "codec": "HEVC", "dv": true, "dvProfile": 8, "hdr": "HDR10" },
    "audio": [{ "codec": "DTSHD.MA", "language": "ITA" }, { "codec": "TRUEHD.ATMOS", "language": "ENG" }],
    "audioStreams": [...],
    "subtitles": ["ITA", "ENG"],
    "extraLanguages": { "audio": [], "subtitles": [] }
  },
  "defaults": { "title": "La città sommersa", "year": "2019", "version": "Extended", "remux": true },
  "versions": ["Theatrical", "Extended", "Director's Cut", ...],
  "version": { "version": "Extended", "origin": "torrent", "from": "plan", "toChoose": false, "sources": [...] },
  "suggestedVersion": null,
  "rip": { "tmdbId": 900001, "title": "La città sommersa", "year": 2019 },
  "remotePath": "/home/user/uploads/La Città Sommersa (2019).mkv",
  "releaseDir": "downloads/qbittorrent",
  "releaseTag": "TAG",
  "hasTrackerCommand": true,
  "target": { "name": "Server 1", "local": false }
}
```

### Anteprima del nome

```
POST /api/uploads/:id/release/preview
Content-Type: application/json

{ "title": "La città sommersa", "year": "2019", "version": "Extended", "remux": true }
```

Non cambia niente. Restituisce `{ filename, folder, path, autoHybrid, error }`: `autoHybrid` quando un REMUX ha uno strato Dolby Vision profilo 8 (HYBRID, niente VU), e sempre per un disco con il Dolby Vision di un WEB-DL (#272); `error` quando mancano il nome o l'anno, o quando una versione *Theatrical* (`Theatrical`, `Theatrical Cut`…) arriva senza `theatrical`: `"write"` mette `THEATRICAL` nel nome, `"omit"` lascia il nome senza versione. Si chiede ogni volta, non si ricorda mai.

### Rinomina e caricamento sul tracker

```
POST /api/uploads/:id/release
Content-Type: application/json

{ "title": "La città sommersa", "year": "2019", "version": "", "remux": true, "overwrite": false }
```

Stessi campi dell'anteprima (con `theatrical` per una versione Theatrical, altrimenti `400`). La versione confermata diventa la `version` del caricamento. Sposta il file sul server (rinomina SFTP) in `<releaseDir>/<name>/<name>.mkv`, poi mette in coda il comando del tracker (`releaseStatus` `QUEUED`, o `RENAMED` senza comando). `409` con `code: "exists"` quando quel file c'è già: rimanda con `overwrite: true` per sostituirlo. Rinominare di nuovo sposta il file dal suo nome attuale (e toglie la cartella di prima se è vuota).

### Rispondere, fermare, rilanciare, lasciar perdere

```
POST /api/uploads/:id/release/input     { "text": "603" }
POST /api/uploads/:id/release/stop
POST /api/uploads/:id/release/run
POST /api/uploads/:id/release/dismiss
```

`input` scrive il testo e Invio nel comando (`tmux send-keys`). `stop` manda Ctrl-C (Unit3Dup esce in modo pulito), e la sessione si chiude 10 secondi dopo se c'è ancora; un comando in coda si toglie e basta. `run` rilancia il comando sul file rinominato. Quando un'esecuzione precedente ha già fatto il suo .torrent (il tracker ha risposto con un errore dopo il calcolo degli hash, per esempio HTTP 403 o 404), quel .torrent è ancora in una cartella di tracker dell'archivio (`<archivio>/<TRACKER>/`, quella per cui l'uscita precedente l'aveva calcolato: `'TRK' <name> - 41.2 GB`) e l'uploader lo riusa invece di ricalcolare il file: l'esecuzione va allora in una seconda coda del server, solo per questi ricaricamenti, e non aspetta gli altri comandi (`releaseMessage` lo dice). Senza, o quando il server non si raggiunge per guardare, aspetta nella coda del server come sempre. `dismiss` lascia perdere un `CONFIRM` (il nome per ora non serve).

### Cercare il torrent di una pubblicazione locale

```
POST /api/uploads/:id/release/seeding
```

Cerca il torrent di un file pubblicato in locale nel suo client, come fa Wayfinderr quando il tracker lo accetta, e risponde con il caricamento. `releaseSeeding`: `OK`, `MISSING` (non è nel client), `NO_FILES` (c'è, ma il client non trova il suo file), `STOPPED`, `UNKNOWN` (il client non ha risposto), o `null` (mai cercato). `409` quando il caricamento non è stato pubblicato in locale o non ha un .torrent.

### Il .torrent

Quando il tracker accetta il caricamento (`DONE`), il .torrent che Unit3Dup ha riscaricato da lui si legge dall'archivio di Unit3Dup sul server, `<archivio>/<TRACKER>/<name>.torrent` (il nome del file senza estensione, con, o il nome della sua cartella), e si tiene con il suo info hash. L'archivio è quello scritto dall'uploader (`[*.torrent Archive] '...'`), il `TORRENT_ARCHIVE_PATH` di `~/ittup_config/ittup.json` o `~/Unit3Dup_config/Unit3Dbot.json`, o il loro predefinito `~/ittup_config/torrent_archive_path` e `~/Unit3Dup_config/torrent_archive_path`; conta solo un .torrent di proprio questo file (contiene il file con lo stesso nome e la stessa dimensione, da solo o nella sua cartella). Non trovato: `releaseMessage` lo dice e il caricamento mostra il .torrent come mancante.

```
GET /api/uploads/:id/release/torrent
```

Il .torrent tenuto, da scaricare (`application/x-bittorrent`); `404` quando non c'è.

```
PUT /api/uploads/:id/release/torrent?name=Film.2001.1080p.BluRay-TAG.torrent
Content-Type: application/x-bittorrent

<the .torrent file>
```

Un .torrent dato a mano (scaricato dal tracker), quando non è nell'archivio; sostituisce quello tenuto. Accettato quando uno dei suoi file ha la dimensione esatta del caricamento (`400` altrimenti, o quando non è un .torrent). Imposta i campi del .torrent (`releaseTorrentPath` `null`, `releaseTracker` l'host dell'announce, mai la passkey) e `releaseStatus` `DONE`. `409` mentre gira il comando del tracker.

### Collegare una pubblicazione fatta prima

```
POST /api/uploads/:id/release/link
```

Per un file già rinominato sul server e caricato sul tracker (prima che lo facesse Wayfinderr, o a mano), e per guardare di nuovo più tardi. Trova il file sul server: dove è stato visto l'ultima volta, altrimenti l'unico file con la dimensione esatta (e l'estensione) del caricamento fino a 3 livelli sotto `releaseDir` e la cartella di caricamento (`409` quando ne corrispondono più di uno e nessuno è in una cartella con il suo nome). Poi il suo .torrent nell'archivio di Unit3Dup (come sopra), e ffprobe rilegge lì le sue tracce. Imposta `remotePath`, `releaseName` (quando rinominato), i campi del .torrent e `releaseStatus` `DONE` quando si trova il .torrent o il file è stato rinominato a mano; quello che non si trova lo dice `releaseMessage`. `404` quando sul server non c'è nessun file di quella dimensione (`remoteFound` diventa `false`).

**Campi della pubblicazione in un caricamento:**

| Campo | Significato |
|---|---|
| `remotePath` | Dove sta il file sul server (impostato dopo il caricamento, aggiornato dalla rinomina, da Link, e quando il comando del tracker l'ha spostato: si controlla quando finisce con `DONE`) |
| `releaseStatus` | `null` · `CONFIRM` nome da confermare · `RENAMED` (nessun comando del tracker) · `QUEUED` · `RUNNING` · `NEEDS_INPUT` il comando aspetta una risposta · `DONE` il tracker l'ha accettato · `SKIPPED` doppione saltato · `UNKNOWN` finito senza risposta del tracker · `FAILED` · `CANCELLED` |
| `releaseName` | Il nome del file dopo la rinomina |
| `releasePrompt` | JSON `{ kind, text }` mentre è `NEEDS_INPUT`: `kind` è `tmdb`, `duplicate`, `trailer` (le domande di Unit3Dup) o `text` (una riga non finita che termina come una domanda, dopo 15 s di silenzio). Alla domanda su TMDB si risponde da soli, una volta, con l'id TMDB del rip o del film WEB-DL |
| `releaseLog` | L'uscita del comando, ripulita, ultimi 64 KB (solo in `GET /api/uploads/:id`) |
| `releaseMessage` | Il risultato: la risposta del tracker, o l'errore. Unit3Dup esce con 0 anche dopo un errore del tracker, quindi decide la sua uscita |
| `releaseStartedAt`, `releaseCompletedAt` | Quando il comando è partito e finito |
| `remoteFound` | `null` non cercato · `true` · `false` non trovato sul server da `link` |
| `releaseTracker` | La cartella dell'archivio dove stava il .torrent: il nome del tracker (per esempio `TRK`) |
| `releaseTorrentName`, `releaseTorrentPath` | Il nome del file .torrent e dove sta sul server |
| `releaseTorrentHash` | Il suo info hash v1 (quello con cui lo conoscono il tracker e i client) |
| `tmdbId` | Il film su TMDB con cui è andato avanti il comando, letto dalla riga `'TMDB ID'........ 238` di Unit3Dup quando finisce (trovato da solo o scritto a mano; `null` quando saltato o non scritto). All'avvio si legge dall'uscita tenuta delle pubblicazioni precedenti. Un caricamento passato al rip ha anche quello del suo rip (`tmdbId` nell'elenco dei rip) |

L'elenco dei caricamenti mostra quello che non si è trovato come **Missing …**: il file sul server, il .torrent di un caricamento `DONE`, le tracce (o i dettagli del video), l'hash e il tracker di un torrent d'origine tolto. La casella di ricerca trova i nomi dei file e delle pubblicazioni, i nomi dei torrent e tutti e due gli hash.

## Clients API (qBittorrent)

### Elenco, creazione, modifica, cancellazione

```
GET    /api/clients
POST   /api/clients
PUT    /api/clients/:id
DELETE /api/clients/:id
```

**Corpo:**
```json
{
  "name": "qBittorrent",
  "url": "http://localhost:8080",
  "username": "admin",
  "password": "secret",
  "apiKey": "",
  "category": "rip",
  "enabled": true,
  "autoRemove": true,
  "deleteFiles": false,
  "minFreeGB": 20,
  "localRelease": true,
  "localVia": "SSH",
  "sshHost": "172.19.19.1",
  "sshPort": 22,
  "sshUsername": "root",
  "sshPassword": "secret",
  "hostWatchDir": "/mnt/data/extracted-mkv",
  "hostSeriesDir": "/mnt/data/series",
  "releaseDir": "/mnt/data/downloads/releases",
  "releaseTag": "TAG",
  "trackerCommand": "uploader -u {path}",
  "packCommand": "uploader -f {path}"
}
```

`username` vuoto = nessun accesso (la WebUI non chiede l'accesso per questo host). `apiKey` (qBittorrent 5.2+) sostituisce utente e password. In modifica una `password`/`apiKey` vuota tiene quella salvata; manda `"clearPassword": true` / `"clearApiKey": true` per toglierla. Le risposte non contengono mai i segreti, solo `hasPassword` / `hasApiKey`.

`minFreeGB` (`null` = spento): quando un disco di questa macchina con la cartella osservata, i download o il database ha meno spazio libero, ogni torrent attivo del client (di qualsiasi categoria) va in pausa e riceve l'etichetta `wayfinderr-low-space` in qBittorrent; si controlla ogni 30 secondi e subito dopo un salvataggio. Quando il disco ha il 10% di spazio libero in più (almeno 1 GB in più), ripartono solo i torrent con l'etichetta, così quelli messi in pausa a mano restano in pausa. Ripartono anche quando il valore si svuota, il client si spegne o si cancella. Le risposte hanno anche `spacePausedAt` (impostato durante la pausa) e `spaceMessage` (l'ultima pausa o ripartenza, o perché è fallita).

**Pubblicazione locale** (vedi [Release API](#release-api)): `localRelease` aggiunge la pubblicazione sulla macchina dove gira questo client. `localVia` dice come. `ITTUP`: nel suo container, per un client su questa stessa macchina; conta solo `releaseTag`, e al client servono `username` e `password`, o nessun accesso (`400` con la sola `apiKey`). `SSH` (il predefinito): su una macchina raggiunta via SSH (`sshHost`, `sshPort`, `sshUsername`, `sshPassword`, vuota = la chiave in `SSH_PRIVATE_KEY_PATH`; una password vuota tiene quella salvata, `"clearSshPassword": true` la toglie, le risposte hanno solo `hasSshPassword`). `hostWatchDir` è la cartella osservata come la vede quella macchina, `hostSeriesDir` quella dei WEB-DL (facoltativa, solo per pubblicare episodi e film WEB-DL; vuota, con `DATA_DIR`: accanto a `hostWatchDir`, quando finisce come la cartella dei rip); `releaseDir`, `releaseTag` e `trackerCommand` funzionano come su un server. Con `SSH` servono `sshHost`, `sshUsername`, `hostWatchDir` e `releaseDir` (`400`).

**Solo ricerca** (issue #85): `"searchOnly": true` è un client di un'altra macchina, solo cercato per il gemello di un file tenuto (vedi [File tenuti per un merge](#file-tenuti-per-un-merge)) e mai modificato: `autoRemove`, `deleteFiles` e `localRelease` si salvano `false` e `minFreeGB` `null`, e la pulizia dei torrent, la pausa per poco spazio, le coppie pianificate e la pubblicazione locale lo lasciano fuori. Con `sshHost` e `sshUsername` (gli stessi campi di sopra) il suo gemello si può recuperare via SSH; `qbitDir` e `sshDir` (tutti e due o nessuno, `400`) fanno corrispondere la sua cartella dei download come la vede qBittorrent, per un qBittorrent in un container, alla stessa cartella via SSH: `"qbitDir": "/downloads", "sshDir": "/srv/torrents"`. **Prova** allora entra anche via SSH e controlla `sshDir` (`"ssh": true` nella risposta).

### Provare un client

```
POST /api/clients/:id/test
```

**Risposta:** 200 OK
```json
{ "ok": true, "version": "v5.0.4", "completedTorrents": 12, "localRelease": true }
```

Con `localRelease` entra anche via SSH, controlla la cartella osservata, crea la cartella di pubblicazione se manca e controlla che `tmux` e il programma del comando del tracker siano installati (altrimenti `502` con il motivo).

`sshHostKey` (sola lettura) è l'impronta della chiave dell'host SSH della macchina della pubblicazione locale, tenuta alla prima connessione e controllata a ogni altra, come per i server; si svuota quando cambiano `sshHost` o `sshPort`, oppure con:

```
DELETE /api/clients/:id/ssh-host-key
```


## Rips API

Dischi dei film e archivi RAR trovati nella cartella dei download (`RIP_ENABLED=true`), vedi *Rip automatico* e *Archivi RAR* nella [Guida all'uso](usage.md#rip-automatico).

### Elenco dei rip

```
GET /api/rips
```

**Risposta:** 200 OK
```json
{
  "status": {
    "enabled": true, "runnerAlive": true, "runnerLocal": false, "tmdbConfigured": true, "language": "it", "minLength": 2700, "exclusions": ["Serie TV/"], "ignoredFolders": ["torrents"], "arriveComplete": true,
    "unpack": {
      "unrar": true,
      "disks": [{ "disk": "watch", "freeBytes": 412316860416 }, { "disk": "downloads", "freeBytes": 1288490188800 }],
      "downloadsWritable": true
    },
    "remux": { "mkvmerge": true, "sevenZip": true, "dvd": true }
  },
  "rips": [
    {
      "id": "rip123",
      "sourcePath": "Le.Film.2019.BluRay/movie.iso",
      "sourceType": "ISO",
      "downloadName": "Le.Film.2019.BluRay",
      "status": "NEEDS_ATTENTION",
      "reason": "Several long titles (1h52, 1h38): more than one film or cut, choose one",
      "engine": "makemkv",
      "contentType": null,
      "contentPath": null,
      "unpackBytes": null,
      "unpackedTo": null,
      "discName": "LE_FILM",
      "titles": [
        {
          "index": 0,
          "durationSec": 6720,
          "sizeBytes": 32212254720,
          "chapters": 24,
          "segmentsMap": "1-5",
          "streams": [{ "type": "audio", "lang": "ita", "codec": "DTS", "forced": false, "commentary": false }]
        }
      ],
      "titleIndex": null,
      "joinId": null,
      "joinPart": null,
      "tmdbId": 101,
      "title": "Il film",
      "originalTitle": "Le Film",
      "originalLanguage": "fr",
      "year": 2019,
      "filmChosen": false,
      "chooseAfterScan": false,
      "secondLanguage": null,
      "progress": 0,
      "outputFile": null,
      "upload": null,
      "suggestion": { "title": "Le Film", "year": 2019 },
      "canRipAgain": false,
      "ripAgainBlocked": null
    }
  ]
}
```

`status`: `WAITING` (ancora in download), `QUEUED`, `UNPACKING` (un archivio RAR, `progress` 0-100), `SCANNING`, `RIPPING` (`progress` 0-100), `JOINING` (una parte di un'unione: passata al rip, in attesa delle altre parti, o in unione: `progress` 0-100 sulla prima parte), `DONE` (`outputFile` nella cartella osservata, `upload` quando è stato preso), `NEEDS_ATTENTION` (`reason` dice cosa scegliere, o che non c'è spazio per estrarre un archivio), `FAILED`, `SKIPPED`. `suggestion` è il titolo e l'anno letti dal nome del download, per cercare su TMDB. `canRipAgain` è true per un rip `DONE` il cui disco (un archivio: il suo primo volume) è ancora nei download, vedi *Rifare il rip*; `ripAgainBlocked` dice perché adesso non si può rifare (il suo caricamento ancora in corso, il suo file tenuto in una coppia in analisi o in merge), `null` quando si può.

Un archivio RAR ha `sourceType` `RAR` e `sourcePath` il suo primo volume. Una volta elencato, `contentType` (`ISO`, `BDMV`, `DVD` o `MKV`) e `contentPath` (dentro l'archivio) dicono il suo film, `unpackBytes` (stringa) la dimensione di tutti i suoi file. `unpackedTo` è il disco dove è estratto (o si sta estraendo), `downloads` o `watch`, e `null` quando la copia estratta è cancellata. Un `.mkv` estratto accanto ai download si carica da lì: `outputFile` è in `<downloads>/.wayfinderr/unpack/`.

`engine` è quello che fa il rip del disco: `makemkv`, o `remux` dopo *Rip without MakeMKV* (allora `RIPPING` è mkvmerge o ffmpeg che gira nel backend, e i `titles` sono stati letti senza MakeMKV: l'`index` di un titolo Blu-ray è il numero della sua playlist, `sourceFile` il suo `.mpls`; l'`index` di un titolo DVD è il numero del titolo del DVD).

`secondLanguage` (ISO 639-2, `eng`) è la lingua audio tenuta al posto di quella originale del film quando il disco non ha audio in quella, scelta a mano (vedi *Scegliere e fare il rip*); le sue tracce si tengono come quelle della lingua originale, dopo la lingua tenuta.

`joinId` e `joinPart` (1, 2...) sono impostati sui dischi uniti in un film (vedi *Unire i dischi*): `joinId` è l'`id` della prima parte.

`status.remux` (con il rip acceso): quali strumenti del rip senza MakeMKV si possono lanciare: `mkvmerge` (Blu-ray), `sevenZip` (immagini ISO), `dvd` (ffmpeg con l'ingresso `dvdvideo`).

`status.unpack` (con il rip acceso): `unrar` se il comando si può lanciare, `disks` dove si possono estrarre gli archivi con il loro spazio libero (una voce per disco: solo `watch` quando i download sono sullo stesso disco o in sola lettura), `downloadsWritable` se si può scrivere la cartella `.wayfinderr` dei download.

### Scegliere e fare il rip

```
POST /api/rips/:id/choose
Content-Type: application/json

{ "titleIndex": 1, "tmdbId": 101, "secondLanguage": "eng", "queue": true }
```

Ogni campo si può lasciare fuori per tenere quello attuale. Permesso quando il rip è `NEEDS_ATTENTION`, `FAILED` o `SKIPPED`; il rip va in coda con quel titolo e quel film, senza chiedere di nuovo. Con `"queue": false` (predefinito `true`) la scelta si salva soltanto, per fare il rip più tardi: il rip tiene il suo stato, e un rip in `NEEDS_ATTENTION` con un disco letto riceve il motivo `Film saved: rip it from Choose… when you want` (o `Film saved · ` e quello che è ancora incerto sul suo titolo). Un film scelto qui o con *Unire i dischi* imposta `filmChosen`, e Retry lo tiene. `secondLanguage` è una lingua audio del titolo (ISO 639-2) tenuta accanto alla lingua tenuta, per un titolo senza audio nella lingua originale del film (`null`: nessuna). Da solo, un rip il cui titolo non ha audio nella lingua originale ma ne ha in un'altra lingua aspetta questa scelta in `NEEDS_ATTENTION`. Il film e la seconda lingua scelti su una parte di un'unione si impostano anche sulle altre parti, e quelle che aspettano in `NEEDS_ATTENTION` tornano in coda: il loro titolo si sceglie di nuovo con il film (o chiedono quello che è ancora incerto); con `"queue": false` continuano ad aspettare, con il motivo qui sopra. Errori: 400 (non interi, `secondLanguage` non è un codice di tre lettere, `queue` non è un booleano), 404, 409 (`No such title on the disc`, `No eng audio on the title`, rip in un altro stato).

### Tenere per un merge

```
PUT /api/rips/:id/hold   { "hold": true }
```

Con il merge acceso: il file del rip viene tenuto per un merge appena arriva (`holdKind: "MANUAL"`), senza cercare un gemello. Si imposta in qualsiasi momento prima che il rip sia `DONE` (anche `WAITING`, mentre il torrent scarica), su ogni parte di un'unione; vale per il film unito e per il `.mkv` di un archivio. Campo `holdForMerge` del rip. **Risposta:** 200 OK (il rip), 400 quando `hold` non è un booleano, 404, 409 quando il rip è finito (tieni invece il suo caricamento) o, per `true`, con il merge spento.

### Versione di un rip

```
PUT /api/rips/:id/version   { "version": "Director's Cut" }
```

La versione del film per il nome della pubblicazione del suo file (vedi [Versione della pubblicazione](#versione-della-pubblicazione)): una stringa fino a 60 caratteri, `""` nessuna, `null` non scelta. In qualsiasi momento, anche a rip finito; su ogni parte di un'unione. Campo `version` del rip; `suggestion.version` è quello che dice il nome del download. **Risposta:** 200 OK (il rip), 400 quando non è nessuno dei due, 404.

### Riprovare, saltare

```
POST /api/rips/:id/retry
POST /api/rips/:id/skip
```

Retry ricomincia con MakeMKV (lettura e scelte automatiche; un archivio non ancora estratto si elenca e si estrae di nuovo), tenendo un film scelto a mano (`filmChosen`) e la sua seconda lingua; non durante l'estrazione, la lettura, il rip o l'unione. Una parte di un'unione fallita durante l'unione riunisce invece le sue parti già fatte. Skip non fa mai il rip del disco, ferma un rip o un'estrazione in corso, e cancella quello che era stato estratto di un archivio; su una parte di un'unione salta tutti i dischi dell'unione e cancella le parti già fatte.

### Rifare il rip

```
POST /api/rips/:id/rip-again
```

Rifà il rip di un film `DONE` dal suo disco, ancora nei download, con le impostazioni di adesso (le tracce tenute...): stesso film, titolo e motore, messo in coda come `QUEUED` senza una nuova lettura. Il suo `outputFile` nella cartella osservata si cancella subito, così il nuovo rip si prende come un file nuovo; prende lo stesso nome, e il suo caricamento sostituisce la copia sul server. Un film unito si rifà da ogni disco e si riunisce; un archivio si estrae di nuovo. Restituisce il rip. Errori: 404, 409 (rip in un altro stato, `The archive holds an .mkv, not a disc`, `The disc is no longer in the downloads: ...`, `The film is still being uploaded: ...` mentre il suo caricamento è in attesa, in coda o in corso, `The held file is in a pair being analyzed: ...` o `... being merged: ...`).

```
POST /api/rips/:id/rip-again
Content-Type: application/json

{ "titleIndex": 3, "tmdbId": 102, "secondLanguage": "eng", "version": "Extended" }
```

Con un corpo (issue #189), il rip del film si rifà con un'altra scelta; ogni campo è facoltativo, e uno lasciato fuori tiene quello del rip. `titleIndex` è un titolo del disco com'è stato letto, `tmdbId` un film di TMDB (imposta `filmChosen`), `secondLanguage` una lingua audio del titolo (ISO 639-2, `null` nessuna), `version` la versione del film come in [Versione di un rip](#versione-di-un-rip). Con `"rescan": true` invece si legge di nuovo il disco (i suoi `titles` e `titleIndex` tornano `null`, il suo film resta o lo sostituisce `tmdbId`): il rip imposta `chooseAfterScan` e, una volta letto, aspetta in `NEEDS_ATTENTION` con `The disc was read again: choose the title to rip`, anche quando un titolo si sceglierebbe da solo; *Scegliere e fare il rip* lo toglie. Un altro film dà il suo nome al file nuovo, quindi il suo caricamento non sostituisce la copia del film di prima sul server. Un file tenuto (sotto) rifatto come un altro film si rinomina subito, le sue coppie non unite si tolgono (erano del film di prima), il suo lato di un piano di merge si dimentica, e diventa tenuto a mano (`holdKind: "MANUAL"`, `holdMessage: "Held by hand: ripped again as another film, its pairs removed"`, `holdTwin: null`); con lo stesso film non cambia niente di questo. Errori: 400 (`titleIndex and tmdbId must be integers`, `secondLanguage` non è un codice di tre lettere, `rescan must be true or false`, `version must be a string ("" none) or null`), 409 (`No such title on the disc`, `No eng audio on the title`, `The title is chosen once the disc is read again` per `rescan` con `titleIndex`, `A film joined from several discs is ripped again as it is, without a choice`), e quelli sopra.

Un film il cui file è tenuto per un merge (issue #184) resta tenuto: il suo caricamento tiene id, `holdKind` e `holdMessage`, prende `ripAgainId` (il rip, per un film unito la sua prima parte) e non ha file finché il rip non è finito; si manda `upload-ripped-again`. Le sue coppie non unite diventano `CANCELLED` con `reasonCode: "RIPPED_AGAIN"`, senza il report e i punti segnati a mano (`creditsStartMs`, `commonStartMs`, `commonEndMs`), con la lingua originale di prima. Il file nuovo prende il nome del file tenuto (anche quello avuto quando è stato messo in coppia) e torna allo stesso caricamento, con le informazioni sulle tracce lette di nuovo, sempre tenuto, senza una nuova ricerca del gemello; `ripAgainId` torna `null`, si manda di nuovo `upload-ripped-again`, e le coppie che lo aspettavano si analizzano di nuovo (`ANALYZING`). Quando il rip si ferma (`FAILED`, `NEEDS_ATTENTION`, `SKIPPED`) il caricamento resta tenuto senza file: *Retry* sul rip, o `/hold/delete` quando il suo disco non c'è più.

### Rip senza MakeMKV

```
POST /api/rips/:id/remux
```

Fa il rip del disco con mkvmerge (Blu-ray; una ISO prima estratta con 7-Zip) o ffmpeg (DVD) nel backend invece che con MakeMKV: `engine` diventa `remux` e il rip va in coda; i suoi titoli si rileggono, poi va avanti come ogni rip (scelta automatica o `NEEDS_ATTENTION`, `RIPPING`, `DONE`). Un titolo Blu-ray scelto sulla lettura di MakeMKV resta (stessa playlist). Permesso quando il rip è `FAILED`, `NEEDS_ATTENTION`, `SKIPPED` o `QUEUED`; non serve il runner di MakeMKV. Errori: 404, 409 (rip in un altro stato, un archivio con un `.mkv`, `Cannot rip without MakeMKV: mkvmerge (Blu-ray) not installed`). Un disco che non si legge, una clip mancante o tagliata, o un file più corto del suo titolo finiscono `FAILED` con il motivo.

### Unire i dischi

```
POST /api/rips/join
Content-Type: application/json

{ "ripIds": ["rip123", "rip456"], "tmdbId": 770 }
```

Unisce i dischi di un download in un film (un film lungo su "Disc 1" e "Disc 2"), nell'ordine dato. Ogni disco va in coda con `joinId` e `joinPart` e passa al rip come al solito, con MakeMKV o senza (un titolo non certo aspetta ancora in `NEEDS_ATTENTION`; gli altri dischi del download non contano più); una volta fatto aspetta come `JOINING`. Quando tutte le parti sono fatte, mkvmerge le accoda (`part1.mkv + part2.mkv`) nella cartella di lavoro e il film unico va nella cartella osservata: ogni parte è `DONE` con lo stesso `outputFile`. Il film è `tmdbId` quando c'è (facoltativo), altrimenti quello della prima parte riconosciuta, per tutte; senza, si cerca su TMDB a ogni disco fatto, e una parte riconosciuta così, o un film scelto su una parte qualsiasi, lo imposta anche sulle altre (vedi *Scegliere e fare il rip*). Le parti devono avere le stesse tracce (tipo, codec, lingua, nello stesso ordine): altrimenti, o quando il file unito è più corto delle parti insieme, la prima parte è `FAILED` con il motivo e Retry riunisce. I dischi già in un'altra unione la lasciano (gli altri dischi di quell'unione tornano a `NEEDS_ATTENTION`). Permesso per almeno due dischi dello stesso download, ciascuno `QUEUED`, `NEEDS_ATTENTION`, `FAILED` o `SKIPPED`, nessuno un archivio con un `.mkv`. Restituisce le parti. Errori: 400 (non è una lista di id, `tmdbId` non è un intero), 404, 409 (`Choose at least two discs`, `The discs are not in the same download`, un rip in un altro stato). Una regola di esclusione o una cartella ignorata che prende uno dei dischi annulla l'unione.

### Togliere dalla lista i rip saltati

```
DELETE /api/rips/:id
POST /api/rips/clear-skipped
```

Toglie dalla lista un rip `SKIPPED` (204; 409 in qualsiasi altro stato), o tutti (`{ "removed": 3 }`). I file nei download non si toccano: i rip si nascondono, non si cancellano, così la scansione dei download non elenca di nuovo quei dischi. Un rip tolto non è più restituito da `GET /api/rips` (404 su `GET /api/rips/:id`), e le regole di esclusione lo lasciano stare.

### Esclusioni

```
PUT /api/rips/exclusions
Content-Type: application/json

{ "patterns": ["Serie TV/", "S0*E"], "folders": ["torrents"], "arriveComplete": true }
```

Ogni campo è facoltativo: uno lasciato fuori resta com'è.

`folders` sostituisce le cartelle ignorate (anche in `status.ignoredFolders`): cartelle dei download, relative con separatori `/`, che non si cercano mai. Salvare toglie dalla lista i rip lì dentro che sono `WAITING`, `QUEUED`, `NEEDS_ATTENTION`, `FAILED` o `SKIPPED` (quello che era stato estratto di un archivio si cancella); quelli in rip o già fatti restano. I `/` iniziali e finali si tolgono, `.` e `..` si rifiutano, una cartella dentro un'altra già ignorata si toglie; al massimo 20.

`arriveComplete` (anche in `status.arriveComplete`): il client torrent sposta i download nella cartella dei download quando sono completi, quindi un download conta come completo dopo un minuto senza cambiamenti invece di `RIP_QUIET_MINUTES` (i file ancora segnati come incompleti aspettano sempre).

`patterns` sostituisce le regole di esclusione (elencate anche in `status.exclusions`). Un disco il cui percorso nella cartella dei download contiene una regola non passa al rip: si crea come `SKIPPED` con il motivo `Excluded by the rule “…”`. Maiuscole e minuscole sono uguali e `*` vale per qualsiasi testo. Salvare salta i rip `WAITING`, `QUEUED` e `NEEDS_ATTENTION` presi da una regola nuova, e rimette a `WAITING` i rip saltati da una regola che nessuna regola prende più; i rip saltati a mano restano come sono. Le regole si ripuliscono dagli spazi, quelle vuote e i doppioni si tolgono; al massimo 100, di 200 caratteri ciascuna.

**Risposta:** 200 OK: `{ "exclusions": ["Serie TV/", "S0*E"], "ignoredFolders": ["torrents"], "arriveComplete": true, "removed": 3, "skipped": 2, "restored": 0 }`. 400 quando `patterns` o `folders` non è un array di stringhe, è troppo lungo o contiene una cartella non valida, o `arriveComplete` non è un booleano.

### Chiavi

```
GET /api/rips/keys
PUT /api/rips/keys
```

```json
{ "tmdb": { "isSet": true, "fromEnv": false }, "makemkv": { "isSet": true, "installed": true } }
```

```json
{ "makemkv": "T-…" }
```

Le chiavi di TMDB e di MakeMKV date nelle Impostazioni, solo per gli amministratori: si legge solo se ci sono. `tmdb.fromEnv`: data con `TMDB_API_KEY`, e allora qui non si cambia. `makemkv` è `null` quando MakeMKV gira nel suo container; altrimenti `installed` dice se è stato trovato su questo PC.

Il `PUT` cambia solo le chiavi presenti; una vuota si toglie.

**Risposta:** 200 OK, come il `GET`. 400 quando una chiave non ha la forma giusta, o quella di TMDB viene da `TMDB_API_KEY`.

### Cartelle dei download

```
GET /api/rips/folders?path=Serie%20TV
```

Le sottocartelle di una cartella dei download (`path` relativo, lasciato fuori per la cartella dei download stessa), senza quelle nascoste, per scegliere le cartelle ignorate.

**Risposta:** 200 OK: `{ "path": "Serie TV", "folders": ["Show.S01", "Show.S02"] }`. 400 per un percorso non valido, 404 quando la cartella non esiste.

### Cercare su TMDB

```
GET /api/rips/tmdb/search?query=Le%20Film&year=2019
```

**Risposta:** 200 OK: `[{ "id": 101, "title": "Il film", "originalTitle": "Le Film", "originalLanguage": "fr", "year": 2019 }]`. 502 quando TMDB non risponde.

## Merge API

Unione di due rip dello stesso film con [Dyadrr](https://github.com/TehMaat/dyadrr) (`MERGE_ENABLED=true`), vedi *Merge con Dyadrr* nella [Guida all'uso](usage.md#merge-con-dyadrr).

### Stato del merge

```
GET /api/merge
```

**Risposta:** 200 OK:

```json
{
  "status": {
    "enabled": true,
    "languageSupported": true,
    "language": "it",
    "runnerAlive": true,
    "runnerLastSeen": 3,
    "held": 2
  }
}
```

`runnerAlive`: il runner nel container `dyadrr` ha riscritto `<cartella osservata>/.wayfinderr/dyadrr/jobs/dyadrr.alive` negli ultimi 30 secondi; `runnerLastSeen` è quanti secondi fa (`null` quando non l'ha mai fatto, o il merge è spento). `languageSupported`: Dyadrr lavora solo con l'italiano, quindi è `false` a meno che `RIP_LANGUAGE` non sia `it`. `held`: i caricamenti tenuti per un merge (`HELD`), anche quando il merge nel frattempo è stato spento.

### Scelte del merge

```
GET /api/merge/settings
PUT /api/merge/settings
```

Le quattro scelte di Dyadrr (il suo `docs/en/cli.md`, *Choices*), ciascuna un valore fisso passato a ogni analisi o `ask` (il predefinito): `tail` (`trim` | `keep`), `italian` (`all` | `main`), `referenceItalianSubs` (`keep` | `drop`), `edgeMismatch` (`drop` | `keep`). Una scelta lasciata su `ask` resta in sospeso nell'analisi, con cosa fa ogni valore.

`inputs`: cosa succede ai due file dopo un merge verificato, `keep` (il predefinito) o `delete` (mai uno che è nei download o in seeding).

`mergedUpload`: il file unito (#172), `manual` (il predefinito: tenuto, `holdKind: "MANUAL"`, finché non si carica con `POST /api/uploads/:id/hold/upload`) o `auto` (caricato così com'è, come prima).

`videoCheck`: il controllo del video di Dyadrr (`--video-check`), `off`, `diagnose` o `merge`; `MERGE_VIDEO_CHECK` finché non si imposta qui. `off` non si passa mai a Dyadrr. Vale per le analisi: il merge riceve il controllo del video dell'analisi confermata (`arguments.videoCheck` del suo report), non questo. Non c'è un'impostazione per `videoOffset` (unire allo spostamento del video): resta sempre in sospeso e si sceglie in `merge` (400 se data qui).

`holdAll`: *Hold every new file*, di base `false`. Finché è `true`, ogni file che arriva viene tenuto per un merge (`holdKind: "MANUAL"`), qualunque sia il suo audio.

**Corpo (PUT):** `{ "choices": { "tail": "trim", "edgeMismatch": "ask" }, "inputs": "delete", "mergedUpload": "auto", "videoCheck": "diagnose", "holdAll": true }`, uno qualsiasi. **Risposta:** 200 OK `{ "choices": { "tail": "trim", "italian": "ask", "referenceItalianSubs": "ask", "edgeMismatch": "ask" }, "inputs": "delete", "mergedUpload": "auto", "videoCheck": "diagnose", "holdAll": true }`; 400 per una scelta o un valore sconosciuti.

### File da mettere in coppia

```
GET /api/merge/candidates
```

I caricamenti che si possono mettere in coppia: tenuti, completati, saltati, falliti o fermati, con il loro file ancora sul disco (un film pubblicato in locale: in seeding nella cartella di pubblicazione montata, `LOCAL_RELEASE_DIR`, con la stessa dimensione), e non in una coppia in analisi; prima quelli tenuti. Ciascuno: `id`, `filename`, `filepath` (dove si legge il file: per un film pubblicato in locale, nella cartella di pubblicazione), `seeding` (pubblicato in locale, letto dove è in seeding, mai cancellato), `size`, `status`, `hasItalianAudio`, `holdKind`, `holdMessage`, `mediaInfo`.

### Coppie da unire

```
GET /api/merge/pairs
GET /api/merge/pairs/:id
GET /api/merge/input-names?uploadIds=a,b
POST /api/merge/pairs              { "uploadIds": ["a", "b"], "originalLanguage": "en", "inputNames": [null, "Le Vele di Corallo (1994) video"] }
POST /api/merge/pairs/:id/analyze  { "originalLanguage": "ja", "creditsStartMs": 7005000, "commonStartMs": 95000, "commonEndMs": 6930000 }
PUT /api/merge/pairs/:id/marks    { "commonEndMs": 7157000 }
POST /api/merge/pairs/:id/cancel
DELETE /api/merge/pairs/:id
GET /api/merge/pairs/:id/report[?download=1]
```

Due file dello stesso film, analizzati da Dyadrr (`dyadrr analyze` nel container `dyadrr`, tramite un lavoro a file). `POST /api/merge/pairs` mette in coppia due candidati (in qualsiasi ordine: Dyadrr sceglie il video migliore, il *riferimento*, e il file italiano, il *donatore*) e mette in coda l'analisi; due file già in coppia (una coppia non unita, in qualsiasi ordine) non si mettono in coppia due volte: quella coppia si analizza di nuovo, come con `/analyze`, e viene restituita (senza `originalLanguage`, tiene la sua); `originalLanguage` (ISO 639-1 o 639-2, un tag IETF) è facoltativo: senza, arriva da un rip di uno dei due file, altrimenti da TMDB, altrimenti nessuna (la sincronia si misura allora sull'inglese). Le scelte fisse delle impostazioni si passano insieme. 409 con il merge spento, un file che non si può mettere in coppia (in caricamento, sparito dal disco, pubblicato in locale senza la sua cartella di pubblicazione montata, fuori dalla cartella osservata, dai download e dalla cartella di pubblicazione, già in una coppia in analisi); 400 per due id uguali o una lingua sbagliata.

Mettere in coppia prima rinomina i due file nella cartella osservata (issue #112), così il file unito può avere il nome solito del film: `<film> <etichetta>.mkv` nella sua cartella, l'etichetta `ITA` per il file con l'audio italiano e la risoluzione (`2160p`, `1080p`…) per l'altro (tutti e due con l'audio italiano: è `ITA` la risoluzione più bassa, il file più piccolo a parità; senza tracce lette: `video`); un nome già preso da un altro file si numera (` (2)`). `<film>` è il nome predefinito del file unito (come lo dà `merge-preview`). `GET /api/merge/input-names` dice cosa rinominerebbe la coppia di due caricamenti: `{ "again": false, "film": "Le Vele di Corallo (1994)", "files": [{ "uploadId": "a", "current": "Le Vele di Corallo (1994)", "proposed": "Le Vele di Corallo (1994) 2160p" }, …] }`, nomi senza `.mkv`, nell'ordine dato; `proposed` è `null` per un file che tiene il suo nome (letto dove è in seeding, o non nella cartella osservata), e `again` è `true` (tutti e due `null`) per due file già in coppia, che si analizzano di nuovo e non si rinominano. `inputNames` in `POST /api/merge/pairs`, nell'ordine di `uploadIds`, sono nomi scelti a mano (senza `.mkv`; `null` o assente: quello proposto); 409 quando un nome scelto è già preso in quella cartella, 400 quando non è un nome di file o sono uguali. `filepath` e `filename` del caricamento seguono la rinomina (il `filename` resta per un caricamento già su un server, il nome che ha lì), e così l'`outputFile` del suo rip e le coppie che lo leggono; per ciascuno si manda un evento `upload-renamed`. Una rinomina che fallisce lascia quel file com'era, e lo scrive nel log.

Una coppia:

```json
{
  "id": "pair123",
  "uploadAId": "upload1",
  "uploadBId": "upload2",
  "fileA": "/makemkv-output/Il Mercante di Nuvole (2010).mkv",
  "fileB": "/downloads/Il.Mercante.di.Nuvole.2010.2160p/Il.Mercante.di.Nuvole.mkv",
  "originalLanguage": "en",
  "status": "ELIGIBLE",
  "phase": null,
  "progress": null,
  "reasonCode": null,
  "reasonMessage": null,
  "dyadrrVersion": "0.21.1",
  "summary": {
    "decision": "eligible",
    "roles": { "reference": 1, "donor": 0 },
    "offsetMs": 667,
    "coverage": 0.98,
    "italian": { "startMs": 0, "endMs": 5625000 },
    "choices": [{ "name": "edgeMismatch", "needed": true, "status": "pending", "value": null, "effects": [] }],
    "warnings": [{ "code": "EDGE_CONTINUES_ELSEWHERE", "message": "..." }]
  }
}
```

`status`: `ANALYZING` (il lavoro è in coda, o in corso: `phase` è la fase di avanzamento di Dyadrr e `progress` 0-100 dentro la fase, quando si sa), poi `ELIGIBLE`, `REFUSED`, `ERROR` o `CANCELLED`, la decisione di Dyadrr; `reasonCode` e `reasonMessage` dicono perché (i codici di Dyadrr, o `NO_REPORT` / `JOB_LOST` quando il suo lavoro è finito senza report o i suoi file non ci sono più, `RIPPED_AGAIN` mentre si rifà il rip di un suo file tenuto, vedi *Rifare il rip*). `summary` è quello che la pagina mostra del report (`roles` sono indici: 0 è il file A, 1 il file B; anche `measureLanguage`, `dispersionMs`, `offsetSource` (`audio`, o `video` quando S viene dal controllo del video), `video` (il controllo del video: `mode`, `result`, `offsetMs`, `frames`, `validWindows`, `windows`; `null` quando il video non si è letto), `film`, `commonMaterial`, `audio`, `failedChecks`, `reasons`, e `checkpoints`, ciascuno con `positionMs` e `outcome`); `/report` restituisce il report intero come l'ha scritto Dyadrr (404 prima che finisca), come file da salvare con `?download=1`, chiamato `<film> - analyze - <decisione> - <AAAA-MM-GG>.json` (per esempio `Il Mercante di Nuvole (2010) - analyze - refused - 2026-11-17.json`): il film è il nome del file unito quando è stato chiesto un merge, altrimenti il suo nome predefinito (come lo dà `merge-preview`); la decisione è `eligible`, `refused`, `error` o `cancelled`; il giorno è il `finishedAt` del report (altrimenti `startedAt`), in UTC, lasciato fuori quando il report non ha nessuno dei due. `Content-Disposition` dà un `filename` ASCII (senza accenti) e il nome com'è in `filename*` (UTF-8). I file dei lavori tengono i loro nomi. La pagina della coppia (`/merge/pairs/:id/report`) lo mostra in sezioni. `analyze` rilancia una coppia che non è `ANALYZING` o `MERGING` (409 altrimenti). Una coppia `MERGED` (#173) solo finché i suoi due file si possono leggere (409 `<file> cannot be analyzed again: …` quando uno è stato cancellato o non c'è più): i suoi caricamenti ancora `MERGED` tornano tenuti (`holdKind: "MANUAL"`), uno già su un server resta `COMPLETED`; `outputPath`, `outputUploadId` e il report del merge restano finché un nuovo merge non li sostituisce; `creditsStartMs` è l'inizio dei titoli di coda segnato a mano (#164), in ms sulla linea del tempo del video migliore: la coppia lo tiene (`creditsStartMs` nella coppia) e Dyadrr lo riceve come `--credits-start` in questa analisi e nel merge, al posto dell'inizio che misura; `null` torna a quello misurato, lasciarlo fuori tiene quello della coppia. 400 quando non è un numero intero di ms sopra 0, o quando l'ultima analisi della coppia l'ha fatta un Dyadrr più vecchio della 0.35.0, che non lo accetta. `commonStartMs` e `commonEndMs` sono dove comincia e dove finisce il film in comune, segnati a mano (#168), in ms sulla stessa linea del tempo, tenuti dalla coppia allo stesso modo e passati come `--common-start` e `--common-end`: Dyadrr cerca il film in comune solo fra i due e lì taglia l'italiano; un confine oltre quello misurato lo allarga fin lì da Dyadrr 0.37.0 (`COMMON_BOUNDARY_EXTENDED`, `measurement.commonMaterial.extendedByHand`), a meno che Dyadrr trovi in mezzo il film a un altro spostamento (`COMMON_BOUNDARY_IGNORED`; prima della 0.37.0 uno fuori non si usava mai). Ciascuno può essere `null` o lasciato fuori da solo. 400 quando uno non è un numero intero di ms (0 o più), quando l'inizio non è prima della fine, o quando l'ultima analisi della coppia l'ha fatta un Dyadrr più vecchio della 0.36.0; `cancel` la ferma: un lavoro ancora in coda (il runner ne fa uno alla volta) si ritira subito e la coppia finisce subito `CANCELLED`; uno in corso riceve SIGTERM e finisce `CANCELLED` con il suo report; `DELETE` toglie la coppia (204; 409 mentre Dyadrr la sta elaborando), mai i file. Mentre una coppia è `ANALYZING`, i suoi file non si possono caricare, riprovare o cancellare (409).

`PUT /api/merge/pairs/:id/marks` (#175) salva i punti segnati a mano, `{ "creditsStartMs", "commonStartMs", "commonEndMs" }` come con `/analyze` (ognuno un numero intero di ms, `null` per quello misurato, assente per tenere quello della coppia; gli stessi controlli e gli stessi 400), mai con un'analisi (#194): su una coppia `ELIGIBLE`; su una `MERGED` con i file tenuti, che si riapre come con `/analyze` (#173) e resta `ELIGIBLE`; e su una `REFUSED`, `ERROR` o `CANCELLED`, che tiene il suo stato finché non si chiama `/analyze` (si unisce solo una coppia `ELIGIBLE`). 409 mentre è `ANALYZING` o `MERGING`, e quando la coppia non ha ancora il report di un'analisi. Ogni coppia ha `analyzedMarks` (i segni usati dalla sua ultima analisi, dagli `arguments` del report; `null` senza report) e `marksPending` (`true` quando `creditsStartMs`, `commonStartMs` o `commonEndMs` sono diversi: salvati e non analizzati, li verifica il merge).

### Il Dolby Vision di un WEB-DL in un disco

Il video e le tracce di un file in HDR10 o HDR10+ con il Dolby Vision di un altro (#272, [come funziona](usage.md#il-dolby-vision-di-un-web-dl-in-un-disco)).

```
GET    /api/merge/dv/candidates
GET    /api/merge/dv
POST   /api/merge/dv
POST   /api/merge/dv/:id/retry
POST   /api/merge/dv/:id/stop
DELETE /api/merge/dv/:id
```

`candidates`: i file che si possono scegliere, `{ "video": [...], "dv": [...], "problem": "" }`, ognuno `{ "id", "filename", "status", "hdr", "size", "hasItalianAudio" }`; `problem` dice perché non si può unire niente. Sono film tenuti, in pausa, completati, saltati, falliti o fermati, con il file ancora leggibile.

`POST /api/merge/dv` manda due file a Dyadrr: `{ "videoId": "upload1", "dvId": "upload2" }`, due id di caricamenti. **Risposta:** `201` la coppia; `400` se manca un file, sono lo stesso, il primo non è in HDR10 o il secondo non ha un Dolby Vision profilo 5 o 8; `404` un caricamento sconosciuto; `409` quando Dyadrr è spento, o un file non c'è più, è in uso o è già in un'unione. Gli stessi due di nuovo si riprovano nella stessa coppia.

```json
{
  "id": "pair1",
  "title": "Il Faro Spento (2021)",
  "tmdbId": 900909,
  "base": { "uploadId": "upload1", "filename": "Il Faro Spento (2021).mkv", "status": "HELD" },
  "dv": { "uploadId": "upload2", "filename": "Il Faro Spento_2021.Amazon.mkv", "status": "PAUSED" },
  "join": { "status": "REFUSED", "code": "DOVI_FRAMING_DIFFERS", "message": "…", "phase": null, "progress": null, "since": null, "job": "…", "warnings": [] },
  "output": null,
  "createdAt": "2027-01-02T10:00:00.000Z"
}
```

`join` è come [per gli episodi](#piano-le-serie); `output` è il caricamento del file unito (`{ "id", "filename", "status" }`). Quando è pronto, i due caricamenti non ancora `COMPLETED` diventano `MERGED`. `retry` rimanda due file non uniti, `stop` ferma l'unione, `DELETE` dimentica la coppia e lascia i file come sono (409 mentre si unisce, o finché c'è il file unito). Mentre Dyadrr lavora, le altre richieste che cambiano uno dei due caricamenti rispondono 409, tranne per uno già `COMPLETED`.

### Coppie previste

Una coppia prevista prima che arrivino i suoi due file: a mano (*Plan a pair…* nella pagina Merge), dal piano di pubblicazione (`origin: "plan"`) quando manda al client i due torrent di un merge, o da uno script. Ogni file viene tenuto appena arriva (`holdKind: "PLANNED"`), senza cercare un gemello; quando ci sono tutti e due la coppia si crea e si analizza come con `POST /api/merge/pairs`. Il merge vero e proprio aspetta comunque una conferma.

```
POST /api/merge/plans
Content-Type: application/json
X-Api-Key: <the API key>
```

```json
{
  "files": [
    { "infoHash": "edfb378dedd9bc772ded2f449f4b9219a41b5a32", "name": "Orbita.Silenziosa.2023.2160p.UHD.BluRay", "label": "video" },
    { "infoHash": "0123456789abcdef0123456789abcdef01234567", "label": "audio ITA" }
  ],
  "tmdbId": 438631,
  "originalLanguage": "en",
  "version": "Extended",
  "origin": "plan"
}
```

`files`: i due download, in qualsiasi ordine. Ciascuno vuole almeno uno di:

| Campo | Cosa |
|---|---|
| `infoHash` | L'info hash v1 del torrent (40 caratteri esadecimali) |
| `name` | Il nome del download: la cartella del torrent, o il suo file per un torrent di un solo file (senza cartelle) |
| `ripId` | Un rip della pagina Rips: il suo download (e il suo file, quando il rip è fatto) |
| `uploadId` | Un file che c'è già, non ancora su un server (`PENDING`, `QUEUED`, `FAILED`, `SKIPPED`, `CANCELLED`) o tenuto: viene tenuto subito per la coppia |

e facoltativamente `label` (a cosa serve, per esempio `video`, `audio ITA`, fino a 100 caratteri). Sono facoltativi `tmdbId`, `originalLanguage` (passata alla coppia; senza, la lingua originale del film su TMDB quando c'è `tmdbId`, altrimenti come per una coppia), `version` (la versione del film per il nome della pubblicazione del file unito, fino a 60 caratteri, `""` nessuna: vedi [Versione della pubblicazione](#versione-della-pubblicazione)) e `origin` (chi la prevede, fino a 40 caratteri). La stessa coppia prevista di nuovo con un'altra `version` prende quella.

Un file nuovo è un lato di un piano quando:

- il suo caricamento ha l'info hash del lato: il suo .torrent d'origine è stato mandato prima (`POST /api/source-torrents`), quindi l'hash si copia nel caricamento appena arriva;
- oppure il download da cui arriva ha il `name` del lato, o il nome che il torrent con l'`infoHash` del lato ha in un client (la sua cartella, o il suo file) o come .torrent mandato prima. Il download da cui arriva un file è il download del suo rip (`downloadName`), altrimenti la cartella (o il file, con o senza `.mkv`) in cui sta in cima alla cartella osservata. I nomi si confrontano esattamente.

Così uno script può mandare solo i due info hash mentre aggiunge i torrent: i nomi si leggono dai client quando arrivano i file. I file che ci sono già quando si fa il piano (per hash o per nome) vengono tenuti subito, e messi in coppia appena ci sono tutti e due.

**Risposta:** `201` il piano, `200` il piano che c'era già quando si prevedono di nuovo gli stessi due download (mandati due volte); `400` per un corpo sbagliato (non due file, un lato senza hash, nome, rip o caricamento, un hash o una lingua sbagliati, lo stesso download due volte); `404` un rip o un caricamento sconosciuti; `409` con il merge spento, un download già in un altro piano aperto, o un file dato che non può aspettare (in caricamento, su un server, in una coppia in analisi).

```
GET /api/merge/plans
GET /api/merge/plans/:id
POST /api/merge/plans/:id/pair
DELETE /api/merge/plans/:id
GET /api/merge/plans/candidates
```

Un piano:

```json
{
  "id": "plan123",
  "status": "WAITING",
  "files": [
    {
      "infoHash": "edfb378dedd9bc772ded2f449f4b9219a41b5a32",
      "name": "Orbita.Silenziosa.2023.2160p.UHD.BluRay",
      "label": "video",
      "uploadId": null,
      "upload": null,
      "rip": { "id": "rip1", "status": "RIPPING", "progress": 40 }
    },
    {
      "infoHash": null,
      "name": "Orbita.Silenziosa.2023.ITA",
      "label": "audio ITA",
      "uploadId": "upload2",
      "upload": { "id": "upload2", "filename": "Orbita Silenziosa (2023).mkv", "status": "HELD" },
      "rip": null
    }
  ],
  "tmdbId": 438631,
  "originalLanguage": "en",
  "origin": "plan",
  "pairId": null,
  "message": null,
  "createdAt": "2026-11-11T10:55:13.695Z",
  "updatedAt": "2026-11-11T10:56:46.215Z"
}
```

`status`: `WAITING` (manca ancora un file), `PAIRED` (sono arrivati tutti e due, la coppia è `pairId`: si segue con `GET /api/merge/pairs/:id`), `ERROR` (sono arrivati tutti e due ma la coppia non si è potuta creare: `message` dice perché, per esempio un file che non è più sul disco). `upload` è il file di ogni lato quando è arrivato, `rip` l'ultimo rip del suo download, quando c'è. `pair` crea di nuovo la coppia di un piano `ERROR` (409 mentre manca un file, o una volta in coppia); `DELETE` dimentica un piano (204): i suoi file già tenuti restano tenuti, da mettere in coppia, caricare o cancellare a mano; un file tenuto di un piano cancellato con `/hold/delete` libera il suo lato, che aspetta di nuovo un file. `candidates` elenca con cosa si può prevedere una coppia: `rips` (non finiti, uno per download: `id`, `downloadName`, `status`, `title`, `year`), `torrents` (dei client attivi: `infoHash`, `name`, `downloadName`, `client`, `progress` 0-100), `uploads` (tenuti o non ancora su un server, ancora sul disco) e `problems` (client che non si sono potuti raggiungere).

### Unire una coppia

```
GET /api/merge/pairs/:id/merge-preview?name=
POST /api/merge/pairs/:id/merge   { "choices": { "edgeMismatch": "drop" }, "tracks": { "donor": [1, 4, 6] }, "outputName": "Il Mercante di Nuvole (2010)", "replaceExisting": false }
GET /api/merge/pairs/:id/merge-report[?download=1]
GET /api/merge/reports?command=&q=&limit=50&before=
GET /api/merge/reports/:job[?download=1]
GET /api/merge/pairs/:id/inputs
POST /api/merge/pairs/:id/inputs/delete   { "uploadIds": ["cm3..."] }
```

`merge-preview` dà il nome predefinito del file unito (`outputName`, senza `.mkv`: il `Titolo (Anno)` del rip, altrimenti il titolo TMDB del film, altrimenti il nome del file del video migliore senza l'etichetta data dalla coppia e senza un ` (2)` in fondo), se un file con quel nome è nella cartella dei film uniti o in quella osservata (`existsLocally`) o è stato caricato su un server (`existsOnServer`), e l'impostazione `inputsAfter`; `?name=` controlla un altro nome. `tracks` (#253) elenca le tracce audio e i sottotitoli dei due file, dall'analisi, `{ "reference": { "video", "tracks" }, "donor": { … } }`: di ogni traccia `id` (quello di mkvmerge), `type` (`audio` o `subtitles`), `language`, `codec`, `channels`, `name`, `forced`, `commentary`, `main` (l'audio italiano principale), `italianAudio`, `elsewhere` (una lingua che c'è anche nel video migliore), `selectable`, `taken` (dalla scelta automatica) e `choice` (`italian` o `referenceItalianSubs`, quando la decide quella scelta in sospeso); `null` quando la coppia l'ha analizzata un Dyadrr più vecchio della 0.41.0.

`merge` unisce una coppia `ELIGIBLE` con `dyadrr merge --expect` (il report dell'analisi, scritto in `<cartella osservata>/.wayfinderr/dyadrr/expect/<id della coppia>.json`): `choices` deve dare ogni scelta che l'analisi ha lasciato in sospeso (400 `Choose before the merge: ...`); quelle che ha deciso si ripassano. `tracks` (facoltativo, #253) sceglie le tracce a mano: `donor` e `reference` sono l'elenco completo delle tracce audio e dei sottotitoli da prendere da quel file, per `id`, passati come `--donor-tracks` e `--reference-tracks`; un file assente lo sceglie Dyadrr come sempre, e `reference: []` tiene solo il video. `italian` non serve con `donor`, né `referenceItalianSubs` con `reference`. 400 per una traccia che non c'è o non è `selectable` e se manca l'audio italiano, 409 quando la coppia l'ha analizzata un Dyadrr più vecchio della 0.41.0. Con punti segnati a mano non analizzati (`marksPending`, #175) il merge parte con i punti salvati: Dyadrr analizza comunque di nuovo prima di unire e li verifica lì. Se la coppia l'ha analizzata Dyadrr 0.38.0 o successivo (`dyadrrVersion`), il lavoro ha `--expect` con `--expect-scope inputs`: Dyadrr confronta col report solo l'impronta dei due file (`INPUT_CHANGED` se è diversa). Con un Dyadrr più vecchio il merge parte senza `--expect`, e prima Wayfinderr controlla che i due file abbiano ancora l'impronta del report (dimensione, data, SHA-256 del primo e dell'ultimo MiB, come `--expect`), altrimenti 409 `<file>: not the file analyzed, analyze again`. Una coppia con lo spostamento dal video (`summary.offsetSource: "video"`) ha sempre `videoOffset` in sospeso: `{ "choices": { "videoOffset": "accept" } }` lo conferma. Il file unito va in `<cartella dei film uniti>/<outputName>.mkv` (400 per un nome vuoto o uguale a uno dei due file). Quando un file con quel nome c'è già, 409 con `{ "code": "OUTPUT_EXISTS", "fileName", "existsLocally", "existsOnServer" }` a meno che `replaceExisting` non sia true: il file locale si cancella allora (409 mentre è in caricamento), e il caricamento sostituisce quello sul server. La coppia diventa `MERGING` (con `phase` e `progress`); mentre un rip, un'estrazione o un'unione stanno scrivendo, il lavoro aspetta (`jobId` null) e parte quando finiscono, e a loro volta i rip aspettano un merge in corso (`cancel` su un merge in attesa rimette la coppia `ELIGIBLE`, `mergeReasonCode: "CANCELLED"`). Poi:

- `MERGED`: unito e verificato. `outputPath`, `mergedAt`, `mergeSummary` (`delivered`, `sizeBytes`, `durationMs`, `expect`, `warnings`), `outputUploadId` quando l'osservatore prende il file: tenuto (`holdKind: "MANUAL"`) finché non si carica a mano, o caricato così com'è con `mergedUpload: "auto"`; mai cercato come gemello, né proposto in `candidates`. I due caricamenti diventano `MERGED` (`holdMessage` dice in quale file), i loro file si cancellano con `inputsAfter: "delete"` (mai nei download o dove un film è in seeding), ciascuno segnato in `fileADeletedAt` e `fileBDeletedAt`; quando il caricamento del file unito si completa (su un server, o pubblicato in locale), si puliscono i torrent d'origine di tutti e due gli ingressi come dopo un caricamento.
- `REFUSED`: Dyadrr ha analizzato di nuovo e la coppia non passa più (`reasonCode`, `reasonMessage`).
- di nuovo `ELIGIBLE`, con `mergeReasonCode` e `mergeReasonMessage`: fermato (`CANCELLED`) o fallito (`NO_SPACE`, `INPUT_CHANGED`, `MERGE_FAILED`, `VERIFY_FAILED`, `INTERRUPTED`...). Non è un rifiuto: si riprova il merge.

`merge-report` restituisce il report intero del merge (404 prima che ne finisca uno); con `?download=1` come file chiamato come quello del report dell'analisi, `<film> - merge - <esito> - <AAAA-MM-GG>.json`, dove l'esito è `merged` (il file consegnato), `cancelled` (fermato) o `failed` (tutto il resto, rifiuto compreso). Mentre una coppia è `MERGING` i suoi file non si possono caricare, riprovare o cancellare, e `cancel` ferma il merge.

`reports` è lo storico dei report di Dyadrr (#271), dal più recente: `{ "reports": [{ "job", "command", "decision", "code", "files", "pairId", "dyadrr", "createdAt" }], "next" }`. `command` è `analyze`, `merge` o `dovi` (un'unione per il Dolby Vision 8.1), `q` cerca nei nomi dei due file, `limit` è al massimo 200; passa `next` come `before` per la pagina più vecchia. 400 per un `command` sconosciuto. `reports/:job` restituisce `{ "row", "report" }`, la voce dell'elenco e il report intero (404 quando quel lavoro non ne ha lasciato uno); con `?download=1` il solo report, come file.

Ogni coppia ha `inputFiles`: i suoi due file, ciascuno con `uploadId`, `file`, `deletedAt` (quando Wayfinderr l'ha cancellato, dopo il merge o a mano) e `where` (`watch`, `seeding` o `elsewhere`: si cancella solo `watch`, uno nelle cartelle dei rip, dei WEB-DL o dei film uniti). `inputs` dà i due file di una coppia come stanno ora: `side` (`A` o `B`), `uploadId`, `file`, `filename`, `uploadStatus`, `deletedAt` e `state`: `present` (si può cancellare), `missing` (lì non c'è più nessun file: si può segnare come cancellato), `deleted`, `seeding` (un film pubblicato in locale fa seeding da lì), `downloads` (fuori da quelle cartelle), `removed` (il suo caricamento è stato tolto dalla cronologia) o `moved` (il file del caricamento ora è un altro, o il percorso è quello del file unito). `inputs/delete` cancella i file scelti di una coppia `MERGED` (409 altrimenti): `uploadIds` uno o tutti e due i suoi caricamenti (400 se nessuno o un altro). Ciascuno si controlla prima: uno con `state` né `present` né `missing` risponde 409 `<file> cannot be deleted: <motivo>` e non si cancella niente. Il caricamento di un file `MERGED` prende `holdMessage` `Merged into <file> (file deleted)`; un file già su un server (`COMPLETED`) perde solo la copia qui, il suo caricamento resta com'è. Restituisce la coppia.

## Publishing API

I film mancanti di quello che hai caricato su un tracker UNIT3D e il piano dei film da pubblicare (`PUBLISH_ENABLED=true`), vedi [Mancanti](usage.md#mancanti) e [Piano](usage.md#piano). `GET /api/publish` risponde sempre; col modulo spento ogni altro percorso risponde 404 `{ "error": "Publishing is off (PUBLISH_ENABLED)" }`. `:kind` è `sagas`, `lists` (le collezioni di film da MDBList), `series` o `series-lists` (le collezioni di serie da MDBList).

### Stato della pubblicazione

```
GET /api/publish
```

**Risposta:** 200 OK `{ "enabled": true, "missing": [], "lists": true, "check": { "running": false, "lastRunAt": "2026-12-19T03:00:12Z", "lastResult": "5 sagas, 7 missing films · 1 collection, 3 missing films · 2 series, 4 missing seasons", "lastError": "", "nextRunAt": "2026-12-20T03:00:00.000Z", "phase": "", "done": 0, "total": 0 } }`. `missing`: le impostazioni che servono ancora prima che il controllo possa girare (`UNIT3D_URL`, `UNIT3D_API_KEY`, `TMDB_API_KEY`); `lists`: è impostata una chiave di MDBList; `check`: `null` finché il thread del worker non dice come sta. Mentre gira, `phase` (`series`, `movies`, `sagas`, `lists`, `series lists`), `done` e `total` dicono a che punto è. Poi `prowlarr` (Prowlarr è impostato) e `search`, le ricerche delle versioni migliori: `{ "running": false, "lastRunAt": "…", "lastResult": "48 films searched, 4 in a better version than yours, 6 of the release plan", "lastError": "", "nextRunAt": "…", "done": 0, "total": 0, "recheck": "7d", "searching": ["tmdb:900901"] }` (`null` senza Prowlarr), e `listo` (l'indirizzo di ListO è impostato).

### Impostazioni della pubblicazione

```
GET /api/publish/settings
PUT /api/publish/settings
```

Solo amministratori. **Risposta (GET):** `{ "settings": [{ "key": "UNIT3D_URL", "value": "https://tracker.example.org", "secret": false, "set": true, "locked": true }, …], "tmdb": true }`. Una chiave (`secret`) non torna mai indietro: `value` è `""`, `set` dice se c'è. `locked`: data dalla sua variabile d'ambiente, che vince: qui non si cambia. `tmdb`: `TMDB_API_KEY` è impostata.

**Body (PUT):** le impostazioni da cambiare, `{ "PROWLARR_URL": "http://192.0.2.10:9696", "MDBLIST_API_KEY": "…" }`; `""` toglie il valore salvato. Gli indirizzi devono essere `http(s)`, `PUBLISH_CHECK_AT` un'ora del giorno (`03:00`), `QUALITY_LADDER_MOVIES` e `QUALITY_LADDER_SERIES` una scaletta (`2160p Remux, 1080p Remux`, salvata scritta nel modo consueto). Il thread del worker riparte con queste. **Risposta:** 200 OK `{ "settings": [...], "status": { ... } }`; 400 per un'impostazione sconosciuta o bloccata, o un valore non valido. `PLAN_WEBHOOK_URL` deve essere `http(s)`, `PLAN_WEBHOOK_METHOD` uno tra `POST`, `PUT`, `PATCH`, `GET`, `PLAN_WEBHOOK_HEADERS` una `Nome: valore` per riga; un `PLAN_WEBHOOK_BODY` che comincia con `{` o `[` deve essere un JSON valido una volta riempito, e ogni segnaposto deve essere conosciuto.

```
POST /api/publish/settings/webhook/test
```

Solo amministratori (issue #218). Chiama il webhook del piano, con le impostazioni salvate, per un film di fantasia. **Risposta:** 200 OK `{ "ok": true, "status": 201, "error": "" }`: `status` è lo stato HTTP della risposta (`0` se non c'è), `error` perché non è andata (`HTTP 401`, `no answer in time`, `Set the webhook address first`).

### ListO

```
GET    /api/publish/listo
PUT    /api/publish/listo
DELETE /api/publish/listo
POST   /api/publish/listo/test
POST   /api/publish/listo/send-all
```

La lista su [ListO](usage.md#listo) dell'utente che chiede (con una chiave API, del suo utente). **Risposta:** 200 OK `{ "url": "https://list.example.org", "connected": true, "username": "faro", "error": "", "syncedAt": "2026-12-22T09:00:00.000Z", "entries": 23, "sending": false, "unclaimed": 6 }`: `url` è `""` finché un amministratore non imposta `LISTO_URL`; `error` perché l'ultimo invio si è fermato, o che l'indirizzo è cambiato; `entries` quante voci del piano sono nella lista; `unclaimed` i film e le serie che non si sa chi ha aggiunto. Il token non torna mai indietro.

- `PUT` `{ "token": "listo_…" }` collega la lista, dopo che ListO ha detto di chi è il token: 400 senza token o senza indirizzo, 502 con il motivo quando ListO lo rifiuta o non risponde.
- `DELETE` dimentica il token, 200 `{ "ok": true }`; le voci restano su ListO.
- `test` chiede di nuovo a ListO di chi è il token salvato, e manda ciò che aspettava (400 se non è collegato, 502 come sopra).
- `send-all` dà all'utente ciò che non si sa chi ha aggiunto, e rimanda tutto in sottofondo: `sending` è `true` finché non finisce.

### Mancanti

```
GET /api/publish/missing/:kind
```

**Risposta:** 200 OK:

```json
{
  "ready": true,
  "missingSettings": [],
  "state": { "running": false, "lastRunAt": "2026-12-19T03:00:12Z", "...": "..." },
  "checkedAt": "2026-12-19T03:01:40Z",
  "checkAt": "04:00",
  "groups": [
    {
      "kind": "saga",
      "key": "collection:900100",
      "title": "Starfall Collection",
      "status": "ok",
      "units": [{ "number": 1, "name": "Starfall", "airDate": "2017-03-10", "tmdbId": 900101, "id": 900101, "torrents": 6 }],
      "rows": [...],
      "parts": [{ "unit": 1, "state": "mine", "best": { "id": 7001, "quality": "2160p Remux DV HDR ITA ENG", "group": "NOVALUX", "mine": true }, "mark": "", "accepted": 0, "acceptedTorrent": null, "threshold": null }],
      "partTotals": { "missing": 4, "available": 1, "below": 1, "absent": 1, "banned": 1 },
      "threshold": { "type": "Remux", "resolution": "2160p", "lang": "ITA" },
      "customThreshold": false,
      "hidden": false,
      "completed": false,
      "...": "..."
    }
  ],
  "prefs": { "type": "Remux", "resolution": "2160p", "lang": "ITA", "othersCount": false },
  "bannedGroups": ["EXAMPLEBAN"],
  "types": ["Remux", "WEB-DL"],
  "resolutions": ["480p", "576p", "720p", "1080p", "2160p", "4320p"]
}
```

I risultati dell'ultimo controllo con le tue scelte applicate. `torrents` di un'unità dice quanti torrent la contengono; i torrent si chiedono a parte, una parte alla volta (sotto), perché sono quasi tutto il peso (#213). `parts`: ogni parte rispetto alla qualità minima (`mine`, `available`, `below`, `banned`, `absent`, e `partial`: il tracker ha solo alcune delle sue stagioni, per `series-lists`, o dei suoi episodi, per `series`), `null` per un risultato di un controllo più vecchio (solo `rows`, per qualità). Lo `unit` di una parte è il `number` della sua unità; le scelte indicano un'unità col suo `id` (l'id TMDB di un film o, in `series-lists`, di una serie; il numero di una stagione). In `series-lists` un'unità, i suoi torrent e la sua parte hanno anche `seasons`: le stagioni uscite, quelle che contiene ogni torrent, quelle sul tracker in qualunque qualità. Quando un torrent è accettato per qualche stagione, la parte e le sue celle hanno anche `seasonsBy`: `{ "mine": [1], "accepted": [{ "season": 2, "torrent": 7004, "quality": "" }], "others": [], "missing": [3, 4] }`, ogni stagione uscita in un posto solo, nella qualità minima o in quella della riga (#266). In `series`, una stagione con episodi singoli sul tracker ha nella sua parte `episodes`: `{ "mine": [1, 2, 3], "others": [5], "missing": [4, 6] }`, quelli usciti finora secondo chi li ha, in qualunque qualità; anche le sue celle in `rows` possono essere `partial` (#252). `status: "unverifiable"` con una `note` per quello che non si può controllare. Per `lists` e `series-lists` anche `sources` (le liste seguite come quel tipo: `id`, `source`, `path`, `mediatype`, `title`, `url`) e `listsDisabledReason` (`""` con una chiave di MDBList).

```
GET /api/publish/missing/:kind/torrents?group=collection:900100&unit=1
```

I torrent di una parte (`unit`: il `number` della sua unità). **Risposta:** 200 OK `{ "versions": [...], "cells": { "<chiave della riga>": [...] } }`: tutti i torrent che la contengono, dal migliore, e quelli di ogni riga di qualità (`id`, `name`, `url`, `quality`, `mine`, `group`, `banned`, per gli episodi singoli `part`: `{ "season": 2, "episodes": [5] }`, e in `series-lists` `toAccept`: le stagioni per cui si accetta); 404 per un gruppo o una parte sconosciuti.

### Controlla ora

```
POST /api/publish/missing/check
```

**Body:** `{ "kinds": ["sagas"] }`, o niente per tutti i tipi. **Risposta:** 202 Accepted `{ "status": { ... } }`; 409 finché mancano impostazioni. Un controllo alla volta: uno chiesto mentre un altro gira lo segue.

### Qualità minima, gruppi bannati

```
PUT /api/publish/missing/:kind/prefs
PUT /api/publish/missing/banned-groups
```

**Body (prefs):** `{ "type": "Remux", "resolution": "2160p", "lang": "ITA", "othersCount": false }` (`""` per qualsiasi). **Body (gruppi bannati):** `{ "groups": ["EXAMPLEBAN"] }`, la lista intera, per tutti i tipi; solo lettere e cifre. **Risposta:** 200 OK con quello che è stato salvato; 400 per un valore non valido.

### Scelte

```
POST   /api/publish/missing/:kind/marks
DELETE /api/publish/missing/:kind/marks
```

**Body:** `{ "group": "collection:900100", "action": "accept", "quality": "", "unit": 900103, "torrent": 7004 }`. `action`: `hide` (il gruppo, o con `quality` una sua riga), `complete` (il gruppo com'è adesso), `accept` (un torrent di altri per un'unità: `unit` e `torrent`; al DELETE basta `unit`, con `torrent` toglie solo quello), `ignore` (un'unità), `threshold` (una qualità minima propria, `{ "threshold": { "type": "WEB-DL", "resolution": "2160p", "lang": "ITA" } }`, per il gruppo con `unit: 0` o per un'unità). `quality` è la chiave di una riga, `""` per tutte. `accept` e `ignore` si escludono. In `series-lists` un torrent si accetta per le stagioni della serie che contiene intere e che non hai (#266), al posto di quelli accettati prima per le stesse: il `mark` della risposta le ha in `seasons` (`[{ "season": 2, "torrent": 7004 }]`), e uno che non ne ha risponde 400. **Risposta:** 200 OK `{ "mark": { ... }, "group": { ... } }`, la scelta salvata (solo POST) e il gruppo com'è dopo, `null` quando non è tra i risultati; 400 per una non valida, 404 per un gruppo sconosciuto.

### Liste da MDBList

```
GET    /api/publish/missing/lists/preview?url=…
POST   /api/publish/missing/lists/sources
DELETE /api/publish/missing/lists/sources/:id
```

`preview` legge una lista prima di seguirla: `{ "path": "user/list-name", "name": "Night shift", "url": "https://mdblist.com/lists/user/list-name", "movies": 9, "shows": 31, "followed": ["movie"] }`, con quanti film e quante serie contiene e i tipi con cui è già seguita. **Body (POST):** `{ "url": "https://mdblist.com/lists/user/list-name", "mediatype": "show", "title": "" }`: `mediatype` è `movie` (una lista di film, sotto `lists`; il predefinito) o `show` (una lista di serie, sotto `series-lists`); il titolo della lista su MDBList se `title` è vuoto. La lista deve essere pubblica; si controlla subito. La stessa lista si può seguire una volta per tipo. **Risposta:** 201 Created con la lista; 400 senza chiave di MDBList, per un indirizzo che non è una lista o per un altro `mediatype`, 404 quando MDBList non la trova, 409 `This list is already followed as a list of films` (o `of series`) quando è già seguita come quel tipo. DELETE toglie la lista, la sua collezione e le scelte fatte lì: 204 No Content.

### Import da bookrr

```
POST /api/publish/missing/import
```

Solo amministratori. **Body:** il file che esporta bookrr (`GET /api/export/plan` lì, `format: 1`), fino a 64 MB. I suoi risultati, scelte, liste, qualità minime e gruppi bannati sostituiscono quelli di qui, in una sola transazione; il piano nello stesso file va a `POST /api/publish/plan/import`. **Risposta:** 200 OK `{ "groups": 12, "marks": 30, "lists": 2 }`; 400 per un file che non è l'export di bookrr, o di un altro formato.

### Piano

```
GET /api/publish/plan
```

**Risposta:** 200 OK:

```json
{
  "enabled": true,
  "disabledReason": "",
  "searchEnabled": true,
  "searchDisabledReason": "",
  "mergeEnabled": true,
  "search": { "running": false, "recheck": "7d", "...": "..." },
  "tracker": { "readAt": "2026-12-19T08:45:00.000Z", "error": "", "errorAt": null, "uploads": 48 },
  "downloads": { "readAt": "2026-12-19T09:00:00.000Z", "problems": [] },
  "send": { "clientId": "client123", "category": "plan", "tags": [], "savePath": "", "always": false },
  "entries": [
    {
      "id": "plan123",
      "tmdbId": 900901,
      "title": "Lantern Bay",
      "releaseDate": "2019-04-12",
      "status": "doing",
      "version": "Extended",
      "note": "",
      "source": "saga",
      "sourceTitle": "Lantern Collection",
      "released": true,
      "best": { "resolution": "1080p", "type": "Remux", "name": "Lantern.Bay.2019…-EXAMPLE", "indexer": "Indexer One", "seeders": 21, "mine": "", "better": true, "...": "..." },
      "searching": false,
      "torrents": [
        {
          "position": 1,
          "infoHash": "0123456789abcdef0123456789abcdef01234567",
          "name": "Lantern.Bay.2019.Extended.Cut.1080p.BluRay.REMUX-EXAMPLE",
          "size": 33500000000,
          "label": "video",
          "missing": false,
          "sentClientId": "client123",
          "sentAt": "2026-12-19T04:00:00.000Z",
          "downloads": [{ "clientId": "client123", "clientName": "qBittorrent", "state": "downloading", "progress": 0.37, "speed": 2202009 }],
          "rip": null,
          "upload": null
        }
      ],
      "merge": { "id": "mergeplan123", "status": "WAITING", "arrived": [false, true], "pair": null, "output": null, "error": null },
      "uploads": [],
      "others": [],
      "trackerUrl": "https://tracker.example.org/torrents?tmdbId=900901",
      "suggestedVersion": "",
      "webDl": false,
      "web": null
    }
  ]
}
```


`status`: `todo`, `doing` (mandato a un client), `downloaded` (i suoi .torrent completi su un client), `done` (il tuo caricamento è sul tracker, o a mano), `dropped`. Ogni .torrent è un .torrent sorgente (`GET /api/source-torrents/:hash`); `missing` quando è stato cancellato. Per i film ancora aperti, `downloads` (letti dai client attivi ogni minuto), `rip` (dal nome del download) e `upload` (dall'info hash); `merge` è la sua coppia pianificata (`GET /api/merge/plans`), con `error` quando non si è potuta pianificare. `best`: la versione migliore trovata su Prowlarr, `better` quando batte la tua migliore sul tracker; `uploads`: i tuoi (letti dal tracker ogni ora, restano gli ultimi quando il tracker non risponde: `tracker.error`); `others`: le qualità che altri hanno sul tracker, ognuna una volta (`["2160p Remux DV HDR ITA ENG"]`, `""` quando non si sa), dall'ultimo controllo di saghe e liste. `webDl`: il film si fa da un WEB-DL (#237); `web`: il suo caricamento quando è arrivato, `{ "id", "filename", "status", "progress", "server", "service", "message" }`, `message` perché aspetta. `dv`: le sue due versioni WEB-DL si uniscono per il Dolby Vision 8.1 (#238), `toJoin` in `web` se lo sta aspettando, `join` come va ([come per gli episodi](#piano-le-serie)); `PUT` con `{ "dv": true }` mette anche `webDl`, 409 quando Dyadrr è spento. `discDv`: fatto da un disco, con il Dolby Vision di un WEB-DL (#272); esclude `webDl` e `dv`, che si spengono quando si accende e viceversa. `disc` (`null` senza) è a che punto è: `{ "base", "dv", "pairId", "join", "output" }`, i due file mentre aspettano (`{ "id", "filename" }`), la loro [coppia](#il-dolby-vision-di-un-web-dl-in-un-disco), `join` come sopra e il caricamento del file unito. `PUT` con `{ "discDv": true }`: 409 quando Dyadrr è spento; `joinDisabled`, accanto a `entries`, dice perché non si può unire (`""` se si può).

```
GET    /api/publish/plan/films
GET    /api/publish/plan/lookup?q=900901
POST   /api/publish/plan
POST   /api/publish/plan/bulk
PUT    /api/publish/plan/:id
DELETE /api/publish/plan/:id
POST   /api/publish/plan/:id/search
```

`films`: gli id TMDB dei film nel piano, in qualunque stato: `{ "tmdbIds": [900101, 900901] }`. `lookup`: un film prima di aggiungerlo, `q` un id TMDB, un link di themoviedb.org o un id IMDb (`tt…`): `{ "movie": { "tmdbId": 900901, "title": "Lantern Bay", ... }, "inPlan": null, "best": { ... }, "uploads": [] }`; 400 per una serie o un film che TMDB non conosce. **Body (POST):** `{ "tmdb": "900901", "source": "", "sourceTitle": "", "note": "" }`: 201 Created con il film, 409 quando c'è già; un film già uscito si cerca subito su Prowlarr. **Body (bulk):** `{ "tmdbIds": [900101, 900102], "source": "saga", "sourceTitle": "Starfall Collection" }`, da 1 a 200: `{ "added": 2, "skipped": 0, "errors": [] }`. **Body (PUT):** `{ "status": "dropped", "note": "", "version": "Extended" }`, ognuno facoltativo; `version` `null` è non scelta, `""` nessuna: va ai .torrent del film, alla sua coppia e ai caricamenti fatti da lì. `"webDl": true` fa il film da un WEB-DL, 409 se ha dei .torrent, che poi rifiuta. DELETE: 204, i suoi .torrent restano; la sua coppia ancora in attesa in Merge se ne va. `search`: 202, il film cercato su Prowlarr adesso; 400 senza Prowlarr.

```
POST   /api/publish/plan/:id/torrents?position=&name=&label=
PUT    /api/publish/plan/:id/torrents/:position
DELETE /api/publish/plan/:id/torrents/:position
GET    /api/publish/plan/:id/torrents/:position/file
POST   /api/publish/plan/:id/merge
```

POST: il body è il file .torrent (`Content-Type: application/x-bittorrent`, fino a 10 MB), tenuto come .torrent sorgente; `position` 1 o 2 (senza, la prima libera), `label` il suo ruolo (`video`, `ITA`; senza, il secondo è `ITA`). Un film con due .torrent ha la sua coppia pianificata subito in Merge (con il merge acceso). **Risposta:** 201 `{ "position": 1, "infoHash": "…" }`; 409 quando il film ne ha già due. **Body (PUT):** `{ "label": "ITA" }`. DELETE lo stacca dal film (il .torrent sorgente resta). `merge`: pianifica di nuovo la coppia dopo un errore.

```
GET  /api/publish/plan/clients
PUT  /api/publish/plan/send-defaults
POST /api/publish/plan/:id/send
POST /api/publish/plan/refresh
```

`clients`: i client attivi con il loro spazio libero (`free`, byte, `null` quando non si sa) e i predefiniti: `{ "clients": [{ "id": "client123", "name": "qBittorrent", "searchOnly": false, "localRelease": true, "category": "rip", "free": 1979120929996 }], "defaults": { "clientId": "client123", "category": "plan", "tags": ["plan"], "savePath": "", "always": false } }`. **Body (send-defaults):** i predefiniti, `always` per mandare a `clientId` senza chiedere. **Body (send):** `{ "clientId": "client123", "positions": [1, 2], "category": "plan", "tags": ["plan"], "savePath": "" }`, ognuno facoltativo (i predefiniti); un torrent che il client ha già viene solo segnato come mandato. **Risposta:** `{ "client": "qBittorrent", "results": [{ "position": 1, "name": "…", "ok": true, "already": false, "error": "" }] }`; 400 per un client spento o solo di ricerca, 502 quando non è partito niente. `refresh`: legge i download e chiede al thread del worker di rileggere i tuoi caricamenti, 202.

```
GET  /api/publish/plan/:id/discs
POST /api/publish/plan/:id/discs
POST /api/publish/plan/:id/discs/:disc
```

I dischi completi del film su Prowlarr: `{ "searching": false, "checkedAt": "…", "error": "", "discs": [{ "id": "1a2b3c4d5e6f7a8b", "title": "…COMPLETE.UHD.BLURAY-EXAMPLE", "indexer": "Indexer One", "url": "…", "size": 94918594560, "seeders": 21, "resolution": "2160p", "quality": "2160p Full Disc", "loadable": true }] }`. POST cerca di nuovo (202, nel thread del worker); POST `/:disc` carica il suo .torrent sul film, scaricato dal server (`{ "label": "video" }`): 201 come un .torrent caricato, 400 per un solo magnet.

```
GET /api/publish/improve
```

I tuoi film sul tracker che esistono in una versione migliore: `{ "enabled": true, "search": { ... }, "tracker": { "readAt": "…", "error": "" }, "films": [{ "tmdbId": 901017, "title": "Quiet Meridian", "year": "2017", "mine": "1080p WEB-DL", "resolution": "2160p", "type": "Remux", "indexer": "Indexer One", "seeders": 41, "upload": { "id": 7017, "name": "…", "detailsLink": "…" }, "plan": null, "done": false, "...": "..." }], "counts": { "best": 41, "notFound": 2, "top": 5 } }`.

```
POST /api/publish/plan/import
```

Solo amministratori. **Body:** lo stesso file di `POST /api/publish/missing/import`, fino a 256 MB. I film del piano si riscrivono (ritrovati dal loro id in bookrr, altrimenti dall'id TMDB), i loro .torrent tenuti come .torrent sorgente, le coppie che bookrr aveva pianificato in Merge ricollegate dall'id del piano o dagli hash dei loro due file; un film con due file e nessuna coppia la ha pianificata adesso. Si può ripetere. **Risposta:** 200 OK `{ "films": 10, "torrents": 7, "merges": 1, "best": 48, "missingFiles": 0, "toPair": 0 }`: `missingFiles` sono i .torrent che bookrr non aveva più e che Wayfinderr non ha nemmeno.

### Film WEB-DL

I film che arrivano già pronti ([I film da un WEB-DL](usage.md#i-film-da-un-web-dl)). Il loro caricamento ha `web`: `{ "title": "Il Faro Spento", "year": 2021, "tmdbId": 900909, "service": "Amazon", "tag": "AMZN", "signs": "" }`, `null` per gli altri; `tag` è `""` quando il servizio non è nella tabella, `signs` elenca i segni di un disco (`MakeMKV, PGS`), `toJoin` se aspetta di essere unito all'altra versione per il Dolby Vision 8.1, `join` come va ([come per gli episodi](#piano-le-serie)), `dv5` `null` o, per uno in Dolby Vision profilo 5 che aspetta una risposta (#286), `{ "problem" }`: perché non si può aspettare la versione HDR10, `""` quando si può. Uno che aspetta è `PAUSED`, con il motivo in `holdMessage`.

```
POST   /api/uploads/:id/paused/upload
PUT    /api/uploads/:id/web
DELETE /api/uploads/:id/web
POST   /api/uploads/:id/web/join
POST   /api/uploads/:id/web/dv5
POST   /api/publish/web-films/try
```

`paused/upload` ne manda in coda uno in pausa. **Body (PUT):** `{ "service": "Amazon" }`, un nome o un tag della tabella: 400 altrimenti, 404 per un caricamento che non è un film WEB-DL. `DELETE`: uno in pausa non è un WEB-DL, va avanti come un rip; 409 quando non è in pausa. I tre rispondono con il caricamento. `web/join` riprova due versioni che non sono state unite: 409 quando non c'è niente da riprovare; `paused/upload` su una delle due la manda da sola, e l'altra è `SKIPPED`. `web/dv5` risponde per uno in profilo 5: `{ "wait": true }` mette il film nel Piano se non c'è e accende la sua unione, `{ "wait": false }` lo manda avanti così com'è; 409 quando non aspetta una risposta, o con `true` quando c'è un `problem`. Risponde con il caricamento. `try` (amministratori): `{ "template": "…", "services": "Amazon = AMZN", "name": "…" }` legge un nome di file con impostazioni non ancora salvate: `{ "film": { "title", "year", "service", "tag", "suffix" }, "error": "" }`.

Nella Release API un film WEB-DL ha `episode: { "name", "missing", "film": { "service", "services" } }` nella sua proposta, e prende il nome intero nel campo `name` delle risposte, come gli episodi.

### Piano: le serie

Gli episodi WEB-DL delle serie ([Le serie nel Piano](usage.md#le-serie-nel-piano)).

```
GET /api/publish/series
```

**Risposta:** 200 OK

```json
{
  "series": [
    {
      "id": "series1", "tmdbId": 900911, "title": "La Costa Lunga", "originalTitle": "La Costa Lunga", "year": "2024", "after": null, "method": null, "dv": false,
      "seasons": [
        {
          "season": 2, "services": ["NF"], "ownMethod": null, "chosen": "single", "method": "single", "listed": true, "pack": null, "waitsFor": [], "ownDv": null, "dv": false,
          "episodes": [
            {
              "episode": 3, "title": "Il molo", "airDate": "2026-12-08", "state": "paused", "message": "The episode is ready: it waits for you",
              "fileId": "file1", "filename": "La Costa Lunga_S02E03_Il molo.Netflix.mkv", "service": "NF",
              "upload": { "id": "upload123", "status": "PAUSED", "progress": 0, "releaseStatus": null, "releaseName": null }, "join": null
            }
          ]
        }
      ]
    }
  ],
  "found": [{ "key": "ilfarospento", "title": "Il Faro Spento", "tmdb": { "tmdbId": 900912, "title": "Il Faro Spento", "year": "2021" }, "files": [{ "id": "file2", "code": "S01E01", "service": "AMZN", "filename": "…" }] }],
  "ignored": [],
  "unread": [{ "id": "file3", "filename": "…" }],
  "template": "{serie}_{SxxExx}_{episodio}.{servizio}",
  "after": "upload",
  "method": "single",
  "folder": { "path": "/series", "error": "" },
  "disabled": "",
  "joinDisabled": ""
}
```

`state`: `missing` (uscito, non arrivato), `upcoming`, `waiting` (nella cartella), `working`, `paused`, `uploaded`, `released` (sul tracker), `skipped`, `failed`, `gone` (il suo caricamento è stato tolto dallo storico); di un episodio da unire per il Dolby Vision 8.1 (#238) `half` (c'è una delle due versioni), `joining` e `unjoined`; `asked` quando è in Dolby Vision profilo 5 e la stagione aspetta una risposta (#286), che è il suo `dv`: `true` aspetta le versioni HDR10, `false` li manda così come sono. `after`: `upload`, `local` o `pause`; su una serie `null` è l'impostazione. `method`: `single` o `pack`, allo stesso modo; su una stagione `ownMethod` è la sua scelta, `chosen` quella che vale per lei e `method` come va (`single` anche con `pack` scelto, quando alcuni episodi sono già partiti da soli). Con `pack`, `waitsFor` ha i numeri degli episodi che il pack aspetta, `listed` se TMDB ha detto gli episodi, `pack` il pack una volta fatto: `{ "state", "message", "files", "upload" }`. `found[].tmdb` è `null` quando nessuna serie, o più di una, ha quel titolo. `folder.error` dice perché non arriva nessun episodio, `disabled` perché non si possono aggiungere serie.

`dv`: se le due versioni di ogni episodio si uniscono; su una stagione `ownDv` è la sua scelta (`null` come la sua serie). `joinDisabled` dice perché non si può unire niente, `""` quando si può. `join` di un episodio è `null` o `{ "status", "phase", "progress", "since", "job", "code", "message", "warnings": [{ "code", "message" }] }`: `status` `JOINING`, `JOINED`, `REFUSED`, `FAILED` o `STOPPED`, `phase` e `since` (quando Dyadrr ha cominciato) `null` mentre aspetta il suo turno, `job` il suo ultimo lavoro di Dyadrr (per `GET /api/logs?job=` e `GET /api/merge/reports/:job`), `code` quello di Dyadrr.

```
GET    /api/publish/series/search?q=
POST   /api/publish/series
PUT    /api/publish/series/:id
PUT    /api/publish/series/:id/seasons/:season
DELETE /api/publish/series/:id
POST   /api/publish/series/ignore
POST   /api/publish/series/files/:id/start
POST   /api/publish/series/files/:id/alone
POST   /api/publish/series/files/:id/join
POST   /api/publish/series/try
```

- `search`: le serie su TMDB con quel titolo.
- `POST /series`: `{ "tmdbId": 900912, "after": null, "method": null, "nameKey": "ilfarospento" }`; `nameKey` è la `key` di una serie trovata, da allora legata a questa. I suoi file nella cartella partono. 409 quando è già nel Piano.
- `PUT`: `{ "after": "pause", "method": "pack" }`, uno o tutti e due, per gli episodi successivi; quelli in attesa seguono il nuovo `method`. Su una stagione `{ "method": "single" }`, `null` come la sua serie: 409 per `pack` quando alcuni episodi sono già partiti da soli. `DELETE`: fuori dal Piano, i file e i caricamenti restano.
- `dv` (`true`, `false`; su una stagione anche `null`) va negli stessi body di `POST` e `PUT`: 409 quando Dyadrr è spento.
- `files/:id/alone`: un episodio che aspetta di essere unito va avanti senza, con il suo file HDR10 o l'unico che c'è. `files/:id/join`: riprova due file che non sono stati uniti. Tutti e due 409 quando non c'è niente da fare.
- `ignore`: `{ "key": "ilfarospento", "ignored": true }`.
- `files/:id/start`: fa ripartire un episodio nello stato `gone`; 409 quando ha un caricamento.
- `try` (amministratori): `{ "template": "…", "services": "Netflix = NF", "name": "…" }` legge un nome di file con impostazioni non ancora salvate: `{ "episode": { … }, "error": "" }`.

Un episodio pronto che aspetta è un caricamento nello stato `PAUSED`, con il motivo in `holdMessage`: `POST /api/uploads/:id/paused/upload` lo manda in coda, la [pubblicazione locale](#release-api) lo pubblica su questa macchina. Nella Release API un episodio ha `episode: { "name", "missing" }` nella proposta, e prende il nome intero nel campo `name` delle risposte.

Un pack di stagione è un solo caricamento: `pack` ha i suoi file (`[{ "name", "size", "code", "italian" }]`, `null` per gli altri), `filename` il suo nome, `remotePath` la sua cartella. Nella Release API l'anteprima ha i nomi dei file in `files`, la proposta `episode.files` e, in `episode.others`, gli episodi che darebbero un altro nome. `file`, `media` e `hold` non prendono un pack; un pack di cui un altro ha preso il posto non si riprova (409).

## Logs API

```
GET /api/logs?source=wayfinderr,dyadrr-runner,dyadrr-job&level=info&q=&from=&to=&pair=&job=&limit=200&before=
GET /api/logs/info
GET /api/logs/download?<same filters>
```

Lo storico dei log (vedi [Messa in servizio](deployment.md#storico-dei-log-la-pagina-logs)): il log del backend (`wayfinderr`), quello del runner di Dyadrr (`dyadrr-runner`) e quelli dei lavori di Dyadrr (`dyadrr-job`, ogni evento di `--progress json` come una riga: fasi a `info`, avanzamento a `debug`, la fine e l'esito letto da Wayfinderr, con `job`, `pairId`, `command` e l'`event` grezzo). Le righe di un lavoro in corso ci sono già, man mano che Dyadrr le scrive.

`GET /api/logs` restituisce `{ entries, next }`, dalla più recente. Ogni voce: `id` (stabile, ordina le voci dello stesso ms), `time` (ISO, UTC), `source`, `level` (`trace` … `fatal`), `msg`, poi i suoi campi strutturati. Filtri, tutti facoltativi: `source` (separati da virgole, di base tutte), `level` (il più basso mostrato, di base `trace`), `q` (testo nel messaggio o in un campo qualsiasi, maiuscole o minuscole), `from` e `to` (un giorno `AAAA-MM-GG`, UTC, o un'ora ISO), `pair` (le righe di una coppia: quelle di Wayfinderr su di lei e quelle dei suoi lavori), `job` (l'id di un lavoro di Dyadrr), `limit` (di base 200, al massimo 1000). `next` è null alla fine; passalo come `before` per la pagina più vecchia. 400 per una sorgente o un livello sconosciuti, o una data sbagliata.

`/info`: `retentionDays`, `maxSizeMb`, `usedBytes`, `oldestDay`, `days` (i giorni tenuti, dal più recente) e `sources` (`bytes`, `oldestDay`, `days` di ciascuna).

`/download`: le voci che corrispondono ai filtri (al massimo 100 000), dalla più vecchia, come file JSON Lines; con `from` e `to` lo stesso giorno, tutto quel giorno.

## WebSocket

### Connessione

```javascript
const ws = new WebSocket('ws://localhost:3000/ws'); // wss://<domain>/ws behind HTTPS
```

Solo su `/ws`, da una pagina dello stesso sito con un cookie di sessione valido. L'upgrade si rifiuta con 404 su un altro percorso, 403 per una pagina di un altro sito e 401 senza una sessione valida. Il server manda un ping ogni 30 secondi e scollega i client che smettono di rispondere. Con una chiave API in `X-Api-Key` funziona allo stesso modo per il suo utente. Quando un utente cambia la password, esce da tutti i dispositivi, o viene disattivato o eliminato, le sue connessioni aperte si chiudono con il codice `4401`; lo stesso succede entro 30 secondi quando la sessione scade o tutti gli utenti si cancellano con `reset-auth`. Un utente che deve prima scegliere una password nuova riceve 401.

### Eventi

#### upload-detected
File nuovo trovato nella cartella osservata.
```json
{
  "type": "upload-detected",
  "data": {
    "id": "upload123",
    "filename": "movie.mkv",
    "size": "1073741824"
  }
}
```

#### upload-queued
Caricamento messo in coda.
```json
{
  "type": "upload-queued",
  "data": {
    "uploadId": "upload123",
    "position": 1
  }
}
```

#### progress
Aggiornamento dell'avanzamento di un caricamento.
```json
{
  "type": "progress",
  "data": {
    "uploadId": "upload123",
    "progress": 45,
    "progressBytes": "500000000",
    "speed": "5.2 MB/s"
  }
}
```

#### released-locally
`{ "type": "released-locally", "uploadId": "upload123" }`: un file non caricato è stato invece spostato sulla macchina di un client di download (pubblicazione locale, vedi [Release API](#release-api)); il caricamento ora è `COMPLETED` lì.

#### upload-completed
Caricamento finito bene.
```json
{
  "type": "upload-completed",
  "data": {
    "uploadId": "upload123",
    "serverId": "server123",
    "completedAt": "2026-10-04T10:30:00Z"
  }
}
```

#### upload-failed
Caricamento fallito.
```json
{
  "type": "upload-failed",
  "data": {
    "uploadId": "upload123",
    "error": "SSH connection timeout",
    "retryCount": 0
  }
}
```

#### upload-held
Un file nuovo tenuto per un merge invece di caricato (`MERGE_ENABLED`): `kind` è il suo `holdKind`.
```json
{
  "type": "upload-held",
  "uploadId": "upload123",
  "kind": "TWIN"
}
```

Si manda anche quando un file viene tenuto a mano (`POST /api/uploads/:id/hold`) o per una coppia prevista: `kind` è allora `MANUAL` o `PLANNED`.

#### upload-ripped-again
Un file tenuto il cui film si rifà (issue #184): si manda quando il suo file si cancella per il nuovo rip, e quando il file nuovo torna a lui (`{ "type": "upload-ripped-again", "uploadId": "upload123" }`).

#### dv-pairs
È cambiata una coppia di un disco e di un WEB-DL (`{ "type": "dv-pairs" }`, #272): si rilegge `GET /api/merge/dv`.

#### merge-plan-updated, merge-plan-removed
Una coppia prevista è cambiata (`{ "type": "merge-plan-updated", "planId": "plan123", "status": "PAIRED" }`: è arrivato un file, la coppia è stata creata o non si è potuta creare), o è stata tolta.

#### upload-merged
Un caricamento è diventato `MERGED`: un ingresso di un merge verificato.

#### upload-renamed
Il file di un caricamento è stato rinominato mettendolo in coppia per un merge (`{ "type": "upload-renamed", "uploadId": "upload123" }`): sono cambiati `filepath` e `filename`.

#### twin-fetch
La copia di un gemello da un'altra macchina è andata avanti (`{ "type": "twin-fetch", "uploadId": "upload123", "status": "COPYING", "bytes": "1073741824", "total": "34144990003", "target": "/makemkv-output/film.mkv", "message": null }`), al più una volta al secondo; `DONE` quando è nella cartella osservata, `FAILED` con `message`.

#### merge-pair-updated, merge-pair-progress, merge-pair-removed
Una coppia è cambiata (`{ "type": "merge-pair-updated", "pairId": "pair123", "status": "ELIGIBLE", "ended": true }`; `ended` è true solo quando è appena finita un'analisi o un'unione, false per ogni altro cambio, come un punto segnato a mano salvato, dalla 0.67.3), la sua analisi è andata avanti (`{ "type": "merge-pair-progress", "pairId": "pair123", "phase": "checkpoints", "progress": 40, "done": 12, "total": 30 }`), o è stata tolta.

#### publish-status
È cambiato lo stato del modulo della pubblicazione: le sue impostazioni, o il controllo dei mancanti (partito, andato avanti, finito). `{ "type": "publish-status", "status": { ... } }`, lo stesso di `GET /api/publish`.

#### publish-plan
È cambiato il piano (un film aggiunto o cambiato, un .torrent caricato, un download completo, un tuo caricamento sul tracker): `{ "type": "publish-plan" }`; rileggilo con `GET /api/publish/plan`.

#### publish-series
Le serie del Piano sono cambiate (una aggiunta, un file arrivato, un episodio andato avanti): `{ "type": "publish-series" }`; si rileggono con `GET /api/publish/series`.

#### upload-paused
Un episodio è pronto e aspetta l'utente: `{ "type": "upload-paused", "uploadId": "upload123" }`.

#### upload-skipped
Caricamento saltato (niente contenuto italiano).
```json
{
  "type": "upload-skipped",
  "data": {
    "uploadId": "upload123",
    "reason": "No Italian audio or subtitles"
  }
}
```

#### torrent-updated
Il torrent d'origine di un caricamento è stato riconosciuto, programmato, tolto, o non si è potuto togliere.
```json
{
  "type": "torrent-updated",
  "uploadId": "upload123",
  "torrentStatus": "REMOVED"
}
```

#### release-updated, release-output
La pubblicazione di un caricamento ha cambiato stato (`prompt` c'è con `NEEDS_INPUT`), o il comando del tracker ha scritto qualcosa (`log`: tutta l'uscita ripulita fin qui, ultimi 64 KB).
```json
{ "type": "release-updated", "uploadId": "upload123", "releaseStatus": "NEEDS_INPUT", "prompt": { "kind": "duplicate", "text": "Press (C) to continue, (S) to SKIP.. (Q) Quit -" } }
{ "type": "release-output", "uploadId": "upload123", "log": "..." }
```

#### client-updated
I torrent di un client sono stati messi in pausa o fatti ripartire per lo spazio su disco. `first` è false quando sono stati rimessi in pausa torrent partiti durante la pausa.
```json
{
  "type": "client-updated",
  "clientId": "client123",
  "paused": true,
  "first": true,
  "message": "/data has 9.2 GB free, less than 10 GB: paused 4 torrent(s)"
}
```

#### upload-cancelled
Caricamento fermato dall'utente.
```json
{
  "type": "upload-cancelled",
  "uploadId": "upload123"
}
```

#### rip-updated, rip-progress
Un rip è cambiato (`status` è `DELETED` quando è stato tolto: il suo download è sparito prima di finire), o un rip o un'estrazione in corso sono andati avanti (`status`: `RIPPING` o `UNPACKING`).
```json
{ "type": "rip-updated", "ripId": "rip123", "status": "RIPPING" }
{ "type": "rip-progress", "ripId": "rip123", "progress": 42, "status": "RIPPING" }
```

## Risposte d'errore

Gli errori sono JSON con un messaggio `error` fisso (gli errori di autenticazione e sicurezza hanno anche un `code`). I dettagli degli errori interni restano nel log del backend.

### 400 Bad Request

```json
{
  "error": "Missing required fields"
}
```

### 401 Unauthorized

```json
{
  "error": "Login required",
  "code": "auth_required"
}
```

### 403 Forbidden

```json
{
  "error": "Cross-site request refused",
  "code": "cross_site_request"
}
```

### 404 Not Found

```json
{
  "error": "Server not found"
}
```

### 500 Internal Server Error

```json
{
  "error": "Internal server error"
}
```

## Codici di stato

| Codice | Significato |
|------|---------|
| 200 | Riuscito |
| 201 | Creato |
| 204 | Nessun contenuto |
| 400 | Richiesta sbagliata |
| 401 | Serve l'accesso (o l'account non è ancora creato) |
| 403 | Richiesta cross-site, o codice di configurazione sbagliato |
| 404 | Non trovato |
| 409 | Conflitto (l'account esiste già, caricamento occupato) |
| 429 | Troppi tentativi falliti |
| 500 | Errore del server |
| 502 | API di Ultra.cc o SSH irraggiungibili |

## Limite dei tentativi

Gli accessi falliti, i codici di configurazione sbagliati e le password attuali sbagliate (al cambio della password) sono limitati a 5 ogni 15 minuti per client. Poi l'endpoint risponde 429 `auth_too_many_attempts` con un header `Retry-After` (secondi) finché l'errore più vecchio non esce dalla finestra. Un successo azzera il conto; un riavvio del backend lo azzera.

Il client è l'ultimo indirizzo in `X-Forwarded-For`, impostato dal reverse proxy (vedi [Messa in servizio](deployment.md#reverse-proxy-https)). Senza reverse proxy il backend vede solo il frontend: i client che non mandano quell'header condividono un solo conto, e un client può mandarne uno suo, quindi tieni un'installazione così nella LAN. Gli altri endpoint non hanno limiti.

## Paginazione

Usa i parametri della query `limit` e `offset`:

```
GET /api/uploads?limit=20&offset=40
```

Restituisce i record da 40 a 59 (20 record per pagina).

## Esempi

### cURL

Entra una volta e tieni il cookie di sessione in un cookie jar (`-c` lo salva, `-b` lo manda). Usa l'URL del frontend, o l'indirizzo HTTPS dietro un reverse proxy.

```bash
URL=http://localhost:3000

# Log in (saves the cookie in cookies.txt)
curl -c cookies.txt -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "your-password"}' \
  $URL/api/auth/login

# List servers
curl -b cookies.txt $URL/api/servers

# Create server
curl -b cookies.txt -X POST $URL/api/servers \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Server 1",
    "apiEndpoint": "https://user.host.usbx.me/ultra-api/get_diskquota",
    "apiToken": "token123",
    "sshHost": "host.usbx.me",
    "sshPort": 22,
    "sshUsername": "user"
  }'

# Get uploads
curl -b cookies.txt "$URL/api/uploads?limit=10"

# Retry upload
curl -b cookies.txt -X POST $URL/api/uploads/upload123/retry

# Stop upload
curl -b cookies.txt -X POST $URL/api/uploads/upload123/cancel

# Log out
curl -b cookies.txt -c cookies.txt -X POST $URL/api/auth/logout
```

Il cookie jar contiene una sessione valida per 30 giorni: tienilo privato, e cancellalo quando hai finito.

### JavaScript/Fetch

Da una pagina servita da Wayfinderr stesso (stessa origine: il browser manda da solo il cookie di sessione):

```javascript
// List servers
const servers = await fetch('/api/servers')
  .then(r => r.json());

// Get space info
const space = await fetch('/api/space')
  .then(r => r.json());

// WebSocket listener
const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  console.log('Upload event:', msg.type, msg.data);
};
```

## Versioni dell'API

Per ora l'API non ha versioni. Le versioni future potrebbero introdurre `/api/v2/` e simili.
