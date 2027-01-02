# API Documentation

[Italiano](../it/api.md)

Complete REST API reference for Wayfinderr backend.

## Base URL

```
http://localhost:3000
```

The frontend address: it proxies `/api`, `/health` and `/ws` to the backend, which is not published (in a local run it listens on `http://localhost:3001`). Behind a reverse proxy use its HTTPS address, e.g. `https://wayfinderr.example.com`.

`GET /health` needs no login: `{"status": "ok", "queue": 0}`.

## Authentication

Local users (issue #183). The first one, an administrator, is created on first access with the setup code from the backend log; administrators then add the others ([Users API](#users-api)). Everyone sees and does everything; an administrator (`role: "ADMIN"`) also manages the users and the [access settings](#access-api).

Setup and login set the session cookie `wayfinderr_session`: HttpOnly, SameSite=Lax, `Secure` on HTTPS. It lasts the session duration of the access settings (`SESSION_TTL`, 7 days by default); with sliding sessions (`SESSION_SLIDING`, on by default) it is renewed while in use, so it ends only after a whole duration without use. A shorter duration applies at once to the sessions already open. Every `/api` route except `/api/auth/*` needs a session or an API key:

| Status | `code` | When |
|--------|--------|------|
| 401 | `auth_setup_required` | No user exists yet (or every one was deleted with `reset-auth`) |
| 401 | `auth_required` | No cookie, or a session that expired or was revoked (password changed, sign out everywhere, user disabled or deleted); a wrong API key |
| 403 | `auth_password_change_required` | The user must choose a new password first (created or reset by an administrator): only `/api/auth/*` works until then |
| 403 | `auth_admin_required` | A route for administrators only (`/api/users`, `/api/access`) |

**API key.** Each user has an API key of their own. Scripts and other services send it in the `X-Api-Key` header instead of the cookie: it works like a login of that user on every `/api` route and on the WebSocket, and never expires. The user sees it in the account menu (**API key**) and regenerates it there; an administrator can regenerate it from the Users page without seeing it. The old key stops working at once, and so does the key of a disabled or deleted user. When the header is sent it alone decides: a wrong key is refused even with a valid cookie. `reset-auth` deletes every key.

```bash
curl -H "X-Api-Key: $WAYFINDERR_API_KEY" http://localhost:3001/api/source-torrents
```

**Cross-site requests.** POST, PUT, PATCH and DELETE on any route, and the WebSocket, are refused with 403 `cross_site_request` when the browser marks them as coming from another site: `Sec-Fetch-Site` other than `same-origin`/`none` or, without it, an `Origin` whose host differs from the page's host. curl and scripts send neither header and pass.

Auth errors carry a `code` next to the message:

```json
{ "error": "Wrong username or password", "code": "auth_invalid_credentials" }
```

The backend's log names the user of each request in the `user` field (also for requests with an API key).

### Status

```
GET /api/auth/status
```

**Response:** 200 OK (`username` and `user` are `null` without a valid session; `user.oidc` is the [OIDC](#sign-in-with-oidc) account linked, or `null`; `oidc` is `null` while sign-in with OIDC is off or incomplete)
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

While there is no user, this also prints the setup code in the backend log if it is not there yet (e.g. after `reset-auth`). A sliding session gets a new cookie here as on every other route.

### Create the Administrator

```
POST /api/auth/setup
Content-Type: application/json

{ "setupCode": "code-from-the-log", "username": "admin", "password": "at-least-8-chars" }
```

Only while no user exists. **Response:** 201 Created, with the session cookie: `{ "username": "admin", "user": { … } }` (the user as in Status, `role: "ADMIN"`).

| Status | `code` | When |
|--------|--------|------|
| 400 | `auth_invalid_input` | Username missing or over 256 characters; password under 8 or over 256 characters |
| 403 | `auth_setup_code_invalid` | Wrong setup code |
| 409 | `auth_already_configured` | A user already exists |
| 429 | `auth_too_many_attempts` | See [Rate Limiting](#rate-limiting) |

### Login

```
POST /api/auth/login
Content-Type: application/json

{ "username": "admin", "password": "your-password" }
```

The username is matched whatever its letter case. **Response:** 200 OK, with the session cookie: `{ "username": "admin", "user": { … } }`. With `user.mustChangePassword` the page asks for a new password before anything else.

Errors: 401 `auth_invalid_credentials`, 403 `auth_user_disabled` (right password, user disabled), 401 `auth_setup_required` (no user: deleted with `reset-auth`), 429 `auth_too_many_attempts`.

### Logout

```
POST /api/auth/logout
```

**Response:** 204 No Content. Clears the cookie of this client only.

### Change Password

```
POST /api/auth/change-password
Content-Type: application/json

{ "currentPassword": "your-password", "newPassword": "at-least-8-chars" }
```

Needs a session. Changes the password of the signed-in user and clears `mustChangePassword`. **Response:** 204 No Content, with a new cookie: this session continues, every other session of the user is signed out.

Errors: 400 `auth_wrong_current_password`, 400 `auth_invalid_input`, 401, 429 `auth_too_many_attempts`.

### Sign Out Everywhere

```
POST /api/auth/logout-everywhere
```

Needs a session. **Response:** 204 No Content. Every session of the signed-in user ends, this one included, and the cookie is cleared; other users stay signed in.

### API Key

```
GET /api/auth/api-key
POST /api/auth/api-key
```

Needs a session (or the key). The signed-in user's own key: `GET` returns `{ "apiKey": "…" }`; `POST` makes a new one and returns it, and the old one stops working at once.

### Sign-in with OIDC

Issue #185. Each user can link one account of an OIDC provider to their Wayfinderr user, and then sign in with either. An account linked to no user never gets in. The settings are in the [Access API](#access-api); these routes are pages the browser opens, so every answer is a redirect.

```
GET    /api/auth/oidc/start      sign in: to the provider, then back to /?oidc=<outcome>
GET    /api/auth/oidc/link       link the signed-in user (a session, not an API key): to the provider and back
GET    /api/auth/oidc/callback   the redirect URI: PUBLIC_URL + /api/auth/oidc/callback
DELETE /api/auth/oidc/link       unlink the signed-in user's account (204)
```

The flow uses the authorization code with PKCE (S256), `state` and `nonce`, kept for 10 minutes in the signed cookie `wayfinderr_oidc` (path `/api/auth/oidc`). With a client secret the client authenticates with `client_secret_basic`; without one, as a public client. The account is the pair issuer + `sub` of the ID token; the name shown comes from `preferred_username`, `name` or `email`. A session started with OIDC lasts as one started with the password and is never asked for a new password; signing out ends the Wayfinderr session only, not the provider's.

The outcome reaches the page in `?oidc=`:

| `oidc` | When |
|--------|------|
| `signed-in` | Signed in: the session cookie is set |
| `linked` | The account is linked to the signed-in user |
| `auth_oidc_not_linked` | Sign-in with an account linked to no user |
| `auth_oidc_already_linked` | Link of an account linked to another user |
| `auth_user_disabled` | Sign-in of a disabled user |
| `auth_required` | Link without a session, or with another user signed in when coming back |
| `auth_oidc_not_configured` | Sign-in with OIDC off or incomplete |
| `auth_oidc_state` | The flow cookie is missing, expired or does not match (another browser, over 10 minutes) |
| `auth_oidc_failed` | The provider is unreachable, refused, or sent a token that does not check out |
| `cross_site_request` | `/link` opened from another site |

## Users API

For administrators only (403 `auth_admin_required` otherwise). A user is shown as in [Status](#status): never the password or the API key.

```
GET    /api/users                 every user, oldest first
POST   /api/users                 { "username": "…", "password": "at-least-8-chars", "role": "USER" | "ADMIN" }
PATCH  /api/users/:id             { "role": "ADMIN" | "USER", "disabled": true | false }
DELETE /api/users/:id
POST   /api/users/:id/password    { "password": "at-least-8-chars" }
POST   /api/users/:id/sign-out
POST   /api/users/:id/api-key
DELETE /api/users/:id/oidc
```

- `POST /api/users` creates the user with `mustChangePassword: true` (they choose their own password at the first login) and an API key of their own; `role` defaults to `USER`. **201** with the user.
- `PATCH` changes the role or enables/disables the user. Disabling ends their sessions at once and stops their API key until they are enabled again.
- `DELETE` deletes the user: their sessions end and their API key stops working. What they did stays. **204**.
- `…/password` sets a new password, to be changed at the next login; their sessions end, their API key keeps working. **200** with the user.
- `…/sign-out` ends every session of the user (**204**); `…/api-key` gives them a new API key, not returned (**204**): they see it in their account menu.
- `…/oidc` unlinks the user's OIDC account: they sign in with the password only until they link one again. **200** with the user.

| Status | `code` | When |
|--------|--------|------|
| 400 | `user_invalid_input` | Username missing or too long, password too short or too long, unknown role or state |
| 404 | `user_not_found` | No user with that id |
| 409 | `user_exists` | Another user has that name (whatever the letter case) |
| 409 | `user_last_admin` | The change would leave no active administrator |
| 409 | `user_self` | An administrator disabling or deleting themselves |

## Access API

For administrators only. The access settings, each with its value and where it comes from: `env` (set in compose, read only here), `gui` (saved here) or `default`. A variable set in compose always wins.

```
GET /api/access
PUT /api/access
```

**Response** (both):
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

`PUT` takes the fields to change: `sessionTtl` (a number and `m`, `h` or `d`, from `5m` to `365d`), `sessionSliding` and `oidcEnabled` (`true`/`false`), `oidcProviderName`, `oidcIssuer` (http(s), kept as the provider writes it), `oidcClientId`, `oidcClientSecret`, `oidcScopes` (separated by spaces, with `openid`) and `publicUrl` (http(s), no path); an empty string goes back to the default. The client secret is never returned (`isSet` says whether there is one): an empty string keeps it, `null` deletes it. Sign-in with OIDC works when `oidcEnabled` is `true` and the issuer, the client ID and the public address are set. Nothing is saved when one value is wrong: 400 `access_invalid_value`, or 409 `access_set_in_compose` for a field set in compose; `field` names it.

```
POST /api/access/oidc/test
```

Reads the provider's discovery document with the settings saved (as if OIDC were on). **Response:** 200 OK `{ "issuer": "…", "authorizationEndpoint": "…", "redirectUri": "…" }`; 400 `auth_oidc_not_configured` without issuer, client ID or public address; 502 `auth_oidc_failed` when the provider does not answer as an OIDC provider.

## Servers API

### List All Servers

```
GET /api/servers
```

The API token and the SSH password are never returned: `hasApiToken` and `hasSshPassword` say whether one is saved.

`sshHostKey` is the SHA256 fingerprint of the server's SSH host key (`SHA256:…`), kept at the first connection and checked at every other one: a server answering with another key is refused before the password or any file is sent (`SSH host key of … changed: expected …, got …` in the error). `null` until the first connection. Read only: it is emptied when `sshHost` or `sshPort` changes, or by `DELETE /api/servers/:id/ssh-host-key`.

`type` is the kind of server: `ULTRA` (Ultra.cc: its free space from the Ultra-API at `apiEndpoint`, over SSH while it is unreachable; the Ultra-API can be restarted), `SEEDBOX` (another seedbox) or `SSH` (a plain server). `SEEDBOX` and `SSH` have no API (`apiEndpoint` is `null`): their free space is always read over SSH, from the account quota, else from the disk of `sshPath`.

**Response:**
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

### Create Server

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

`name`, `sshHost` and `sshUsername` are required; for `ULTRA` also `apiEndpoint` (a http(s) URL) and `apiToken`. Without `type` the server is `ULTRA`. For `SEEDBOX` and `SSH` the API fields are ignored. `400` with `error` says what is missing (`Missing: Ultra-API token`) or that the type is unknown.

**Response:** 201 Created
```json
{
  "id": "cuid123",
  "name": "Server 1",
  ...
}
```

### Update Server

```
PUT /api/servers/:id
Content-Type: application/json

{
  "name": "Server 1 Updated",
  "maxRetries": 5
}
```

Fields left out or blank keep their saved value (so a blank `apiToken` or `sshPassword` keeps the current one), except `releaseTag`, `trackerCommand` and `packCommand`, which a blank clears.

`type` can change: the server is checked again as the new type (a server becoming `ULTRA` needs `apiEndpoint` and `apiToken`), and one that stops being `ULTRA` loses `apiEndpoint`, `apiToken`, `autoRestartApi` and the last restart. `POST /api/servers/:id/restart-api` answers `400` for a server that is not `ULTRA`.

**Release fields** (see [Release API](#release-api)): `releaseDir` the folder renamed files go to, as `<releaseDir>/<name>/<name>.mkv` (relative to the SSH home, or absolute; default `downloads/qbittorrent`); `releaseTag` the `-TAG` at the end of the name (blank = none); `packCommand` the same as `trackerCommand` for a season pack, where `{path}` is its folder; `trackerCommand` run on the server after the rename, with `{path}`, `{folder}` and `{name}` replaced by the shell-quoted file path, its folder and its name (the path is appended when none is there; blank = rename only); `releaseAuto` true to ask for the name right after each upload (`releaseStatus` `CONFIRM`).

**Response:** 200 OK

### Delete Server

```
DELETE /api/servers/:id
```

**Response:** 204 No Content

### Forget the SSH Host Key

```
DELETE /api/servers/:id/ssh-host-key
```

For a reinstalled server: the next connection keeps the key it sees. Logged at `warn`.

**Response:** 200 OK, the server with `sshHostKey: null`

### Test Server Connection

```
POST /api/servers/:id/test
```

Reads the space (the storage API, else over SSH), then tests the SSH/SFTP login and the upload folder.

**Response:** 200 OK
```json
{ "ok": true, "freeSpaceGB": "745.10", "spaceSource": "api" }
```

`spaceSource` is `quota` or `disk` when the storage API is unreachable and the space was read over SSH (see below). `502` with `error` when neither the API nor SSH gives the space, or the SSH/SFTP login fails.

### Restart the Ultra-API

```
POST /api/servers/:id/restart-api
```

Logs in over SSH and runs Ultra's Ultra-API script (`bash <(wget -qO- https://scripts.ultra.cc/util-v2/Ultra-API/main.sh)`) in a pseudo-terminal, picking the *Restart* entry of its menu, then checks the storage API again (every 5 s, up to 30 s). Can take a few minutes.

**Response:** 200 OK
```json
{ "ok": true, "message": "Ultra-API restarted, the API is reachable again", "output": "…", "freeSpaceGB": "745.10" }
```

`502` with `error` (and the script `output`) when SSH fails, the script shows no *Restart* entry or the API is still unreachable afterwards; `409` while a restart of the same server is running. With `autoRestartApi: true` on the server (`PUT /api/servers/:id`), the backend does the same by itself when the API cannot be reached (not on 401/403), at most once every 15 minutes per server. Each restart sends a `server-api-restart` WebSocket event (`serverId`, `auto`, `running`, then `ok` and `message`).

## Space API

### Get All Server Spaces

```
GET /api/space
```

Returns current free space for all servers (cached for 60 s).

The space comes from the server's storage API (Ultra.cc). When the API cannot be reached, it is read over SSH instead, so the server keeps taking uploads: the user's disk quota (`quota -w`, soft limit, else hard), else the free space of the disk holding the upload folder (SFTP `statvfs@openssh.com`). On a shared seedbox disk without a quota, the disk's free space is the whole disk's, not the account's.

**Response:**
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

- `reachable`: the space could be read (API or SSH); `false` keeps the server out of the uploads
- `spaceSource`: `api`, `quota` or `disk` (read over SSH), `null` when not read
- `apiReachable`: `false` when the API did not answer (also while the space comes from SSH)

### Get Single Server Space

```
GET /api/space/:id
```

**Response:** 200 OK
```json
{
  "id": "cuid123",
  "name": "Server 1",
  "freeSpaceBytes": "1234567890",
  "freeSpaceGB": "1234.56"
}
```

### Refresh Server Space

```
POST /api/space/:id/refresh
```

Bypass cache and fetch fresh space info.

**Response:** 200 OK
```json
{
  "freeSpaceBytes": "1234567890",
  "freeSpaceGB": "1234.56",
  "cachedAt": "2026-10-04T15:35:00Z"
}
```

## System API

### Local Disks

```
GET /api/system/disks
```

Free/used space of the machine running the backend, for the filesystems that hold the watch folder, the downloads folder (`key: "downloads"`, with `RIP_ENABLED=true`: RAR archives are unpacked on it or on the watch folder's) and the database folder. Folders on the same filesystem are grouped into one entry, so `sameDisk: true` means they share a disk. `freeBytes` is the space that can still be written (on Linux it excludes the blocks reserved for root).

`kind` is `disk` (block device: local disk, VPS block storage), `network` (NFS, SMB, sshfs, UNC path), `shared` (host folder seen from a VM or Docker Desktop: 9p, virtiofs...), `memory` (tmpfs) or `other` (e.g. overlay). `device` and `fsType` are only known on Linux. In Docker the paths are the ones inside the container.

**Response:** 200 OK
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

A folder that does not exist (or cannot be read) is listed in `missing` with an `error` instead.

### Variables of the Compose

```
GET /api/system/compose
```

Administrators only (403 otherwise). The variables set only in the environment, with the value in use, for **Settings** → *Compose*. `source` is `compose` when the environment gives a value other than the default, else `default`. `ignored` is what the environment says when it was not understood: `value` is then the one in use. A key or a code has `isSet` and an empty `value`; an address comes without user, password and query.

**Response:** 200 OK
```json
[
  { "key": "RIP_ENABLED", "group": "modules", "value": "false", "source": "default", "ignored": "True" },
  { "key": "MAX_CONCURRENT_UPLOADS", "group": "uploads", "value": "3", "source": "compose" },
  { "key": "TMDB_API_KEY", "group": "tmdb", "value": "", "isSet": true, "source": "compose" }
]
```

### Folders

```
GET /api/system/folders
PUT /api/system/folders
```

Administrators only (403 otherwise). Where the folders are, for **Settings** → *Folders*. `value` is relative to `root` (`DATA_DIR`); with `root` empty each folder has its own mount, and `value` is its whole path (`merge` is then the one of the rips). `available` are the folders there, to choose from. `pending`: an installation gone over to `DATA_DIR` whose folders are still to be confirmed; until then every other request that changes something (but for users, access, servers, clients and logs) answers 409.

**Response:** 200 OK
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

### Local Release Settings

```
GET /api/system/release
PUT /api/system/release               { "destination": "local", "ittup": { "ITT_APIKEY": "…" } }
PUT /api/system/release/ittup.json    { "config": "<the text of an ittup.json>" }
```

Administrators only (403 otherwise). Where the films go once ready, and ITTUP's settings ([User guide](usage.md#with-ittup)), for **Settings** → *Local release*. Every call answers with the same object.

`destination`: `server` (the default) or `local`; with `local` a ripped or merged film is `PAUSED` with `releaseStatus` `CONFIRM` until it is [released](#rename-and-upload-to-the-tracker) or sent to a server (`POST /api/uploads/:id/paused/upload`); `409` when no client has `localRelease`. In `ittup` a key left out or blank stays as it is, `null` removes it. `ittup.json` puts a configuration of ITTUP from elsewhere in place of the one here; `400` when it is not one.

**Response:** 200 OK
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

`available`: everything is in one folder (`DATA_DIR`) and ITTUP's volume is mounted in the backend. `seen`: seconds since its container last showed up (`null`: never). `options`: a key is only `true` (set) or `false`, never its value. `missing`: what is still needed; `IMAGE_HOST` stands for the key of any image host. `sharedTmdb`: the TMDB key in use is Wayfinderr's own.

`PUT` takes the five folders, `{ "downloads": "downloads", "rip": "media/rip", "webdl": "webdl", "merge": "merge", "seeding": "seeding" }`, and answers like `GET` plus what happened to the saved paths: `moved` (they follow their folder), `left` (their file is still in the folder of before) and `unknown` (in none of the folders). 400 for a folder that cannot be used, with its `key` in `folder`; 409 without `DATA_DIR`, or while a rip, a merge or an upload is running.

## Uploads API

### List Uploads

```
GET /api/uploads?limit=50&offset=0&status=COMPLETED
```

**Query Parameters:**
- `limit`: Max results (default 50)
- `offset`: Pagination offset (default 0)
- `status`: Filter by status (PENDING, QUEUED, UPLOADING, COMPLETED, FAILED, SKIPPED, CANCELLED, HELD, MERGED, PAUSED)
- `serverId`: Filter by server

**Response:**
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

### Get Upload Details

```
GET /api/uploads/:id
```

**Response:**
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

`mediaInfo` is the ffprobe summary, stored as a JSON string. Uploads detected by earlier versions only have `language`, `codec` and `index` per track, without `container` and `videoTracks`.

### Version of the Release

The version (*Extended*, *Director's Cut*…) the release name starts from, chosen beforehand (issue #108). The list and the details of an upload have `version` (chosen on the file itself: `null` not chosen, `""` none) and `releaseVersion`, what the rename starts from:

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

`sources` is what each place says: `rip` (its rip, [`PUT /api/rips/:id/version`](#version-of-a-rip)), `torrent` (its source .torrent, `version` on [`POST /api/source-torrents`](#source-torrent-files-sent-beforehand); `from` who sent it), `plan` (its merge plan, `version` on [`POST /api/merge/plans`](#planned-pairs)) and, for a merged file, `merge` (the version of each of its two files; `from` its file name). The upload's own `version` wins (`origin: "upload"`); otherwise the sources that agree give theirs (`Director's Cut` and `directors cut` are the same), none gives `version: null`, and sources that disagree give `toChoose: true`: the rename dialog waits for a choice. What the file name says is never a source (only `suggestedVersion` in the [rename proposal](#rename-proposal)).

```
PUT /api/uploads/:id/version   { "version": "Extended" }
```

`version`: a string up to 60 characters (`""` none), or `null` to follow the sources again. **Response:** the upload with `releaseVersion`; `400` when it is neither, `404`. A rename also sets it to the version confirmed. When a rip, a source .torrent or a merge plan gets another version, the uploads whose own `version` differs drop it (back to `null`), so they follow it (or have a version to choose).

### Read Media Info Again

```
POST /api/uploads/:id/media
```

Runs ffprobe on the local file again and stores the result (the upload detail page calls it for uploads without `container`, and its **Read again** button any time). When the local file is gone, a `COMPLETED` upload is probed on the server instead (ffprobe over SSH, on `remotePath`). Returns the updated upload; `409` when the file is in neither place.

### Download the File, or a Clip

The file of an upload while it is still on this machine (issue #142): to look at a rip, or the two files of a pair before the merge, when Wayfinderr runs on a server in the cloud. The list and the details of an upload have `localFile`: `true` when it can be downloaded.

```
GET /api/uploads/:id/file
```

The whole file, streamed, named after the upload (`Content-Disposition: attachment`). `Range` requests work: an interrupted download resumes, a player seeks. Only the file of the upload is served, and only from the folders of the rips, of the WEB-DL and of the merged films, or from an archive unpacked next to the downloads (`<downloads>/.wayfinderr/unpack`): never a file released locally where it seeds (`LOCAL_RELEASE_DIR`), never one a link points outside those folders. Reading it changes nothing: a held file stays held, a merge or an upload does not wait. `404` when the upload or its file is not there (uploaded and deleted, outside those folders).

```
GET /api/uploads/:id/clip?from=end&minutes=5
```

A few minutes of the file cut without re-encoding (ffmpeg, stream copy: a few seconds of one CPU, no GPU), sent as Matroska while it is cut, with no temporary file. ffmpeg seeks on the file's index first, so only the clip is read from the disk.

- `from`: `start` (the first minutes, the default), `end` (the last ones) or a time in seconds. A clip too close to the end is moved back to last as asked; one longer than the film is the whole film.
- `minutes`: 1 to 30 (default 5).

Every track (video, audio, subtitles, chapters) is kept. Copied as it is, the video starts on the keyframe before the start, a few seconds earlier, and the clip's time starts at 0: the name says where it comes from, `<file> - 01.52.30-01.57.30.mkv`. No `Content-Length`, no `Range`.

**Errors:** `400` (`from` or `minutes` not valid, a start after the end of the film), `404`, `409` (`from=end` when the length of the film is not known), `429` (4 clips are being cut already), `500` (ffmpeg failed before sending anything; once the clip has started, an error cuts it short).

```
GET /api/uploads/:id/frame?at=6820.5&width=320
GET /api/uploads/:id/frame?at=6820.5&width=160&key=1
```

One frame of the file as a JPEG, for the end of the film in a pair's report (#152) and the points of the report seen side by side (#153). ffmpeg seeks on the file's index before reading (a few MB, also of a 4K film), decodes the first frame there and scales it down; the file is only read. An HDR film (HDR10, HLG, Dolby Vision) is converted to SDR, after it is scaled down (#176), when the ffmpeg of the image can (`zscale`), else the frame comes out washed out. The same files as `/file` and `/clip` can be read.

- `at`: the time in seconds (decimals allowed).
- `width`: 64 to 640 pixels (default 320); the height follows the picture.
- `key=1` (#176): the key frame at the time or just before it (usually less than a second before, on a Blu-ray) instead of the exact frame. Only that frame is decoded, not all those up to the time: much quicker, and what the timeline asks for.

Frames are kept in a cache folder (`<temp>/wayfinderr-frames`, the 400 most recent), keyed by the file, its size and date, the time, the width and `key`: opening the report again reads nothing. Three frames are read at a time, up to 24 more wait in line. `Cache-Control: private, max-age=86400`.

**Errors:** `400` (`at` or `width` not valid, a time after the end of the film), `404`, `429` (too many frames waiting), `500` (ffmpeg found no frame there, or failed).

### Retry Failed Upload

```
POST /api/uploads/:id/retry
```

Re-enqueue a failed, skipped or stopped upload.

**Response:** 200 OK
```json
{
  "status": "QUEUED",
  "message": "Upload queued for retry"
}
```

### Stop Upload

```
POST /api/uploads/:id/cancel
```

Stop a `QUEUED` or `UPLOADING` upload. A queued upload is removed from the queue;
a running transfer is interrupted and the partial `.<filename>.part` file on the
server is deleted. The upload becomes `CANCELLED` and can be started again with
`/retry`.

The request waits for the transfer to stop (up to 10 seconds) and returns the
upload. Its `status` is `CANCELLED`, or `COMPLETED` if the transfer finished
before it could be stopped.

**Response:** 200 OK (the upload), 409 if the upload is not queued or uploading

### Files Held for a Merge

With `MERGE_ENABLED=true` a new file can be held for a merge instead of uploaded: its `status` is `HELD`, `holdKind` says why (`NO_ITALIAN`: no Italian audio; `TWIN`: a twin of the same film is around; `POSSIBLE_TWIN`: maybe one, or the download clients could not be searched) and `holdMessage` names the twin found (a held file, a rip, a torrent). See the README's *Merge with Dyadrr*. A held file is never uploaded, deleted, released locally or removed from the history until one of these:

```
POST /api/uploads/:id/hold/upload
```

Uploads it as it is: it goes to the upload queue (the server's media policy still applies, so a file without Italian is skipped with `SKIP_NO_ITA`). **Response:** 200 OK (the upload), 404, 409 if it is not held.

```
POST /api/uploads/:id/hold/delete
```

Deletes the file from this machine (one unpacked from an archive next to the downloads is deleted by the ripper) and its record; also one ripped again, without its file yet (issue #184). Its merge pairs that Dyadrr is not running and that are not merged (`ELIGIBLE`, `REFUSED`, `ERROR`, `CANCELLED`) are removed too, each with `merge-pair-removed`: without the file they could not be analyzed again. **Response:** 200 OK `{ "ok": true }`, 404, 409 if it is not held or while a pair of it is being analyzed or merged.

`DELETE /api/uploads/:id` (remove from the history) answers 409 for a held file: its file would stay in its folder, never picked up again.

**Ripped again** (issue #184). A held file whose film is ripped again (`POST /api/rips/:id/rip-again`) has `ripAgainId` and `ripAgain`: `{ ripId, ripStatus, reason, discPresent }` (the rip's status and why it stopped, `ripStatus: null` when the rip is no longer there; `discPresent`: its disc is still in the downloads, so *Retry* can work); `ripAgain` is `null` otherwise. Until its new file is here, `/hold/upload`, `/file`, `/clip`, `/frame` and `/media` answer 409 `The file is being ripped again: wait for its rip to end`, and pairing it or analyzing its pairs answers 409 `<file> is being ripped again: wait for its new file`.

`holdKind` is also `MANUAL` (held by hand: with the request below, because its rip was marked *Hold for merge*, or while *Hold every new file* is on; `holdMessage` says which) or `PLANNED` (a file of a planned pair, see *Planned Pairs* in the Merge API), or `DV` (the file of a disc that waits for the Dolby Vision of a WEB-DL, #272).

```
POST /api/uploads/:id/hold
```

Holds by hand a file not on a server yet (`PENDING`, `QUEUED`, `FAILED`, `SKIPPED`, `CANCELLED`): a queued upload is taken out of the queue first, as `/cancel` does, then it becomes `HELD` with `holdKind: "MANUAL"` and `holdMessage: "Held by hand"`, and sends `upload-held`. From there the held file's usual actions apply. **Response:** 200 OK (the upload), 404, 409 with merging off, while `UPLOADING` (stop it first), once `COMPLETED` (also when the transfer finished before it could be stopped), when already held, or when the file is no longer on the disk.

**The twin on another machine** (issue #85). When the best twin is a torrent of a *search-only* client (see [Clients API](#clients-api-qbittorrent)), the held upload carries it in `holdTwin`, looked at on that machine over SSH: `clientId`, `clientName`, `hash`, `torrent`, `filename` (its MKV in the torrent), `path` (over SSH), `size`, `hasItalianAudio` (from its first 16 MB; `null` when not read), `fetchable` and `reason` (why not), and `fetchedPath` once copied. `twinFetch` is the copy into the watch folder since the backend started (`status` `QUEUED` · `WAITING` for a rip writing · `COPYING` · `DONE` · `FAILED` · `CANCELLED`, `bytes`, `total`, `target`, `message`), `null` otherwise.

```
GET    /api/uploads/:id/twin
POST   /api/uploads/:id/twin/fetch
DELETE /api/uploads/:id/twin/fetch
```

`GET` looks at the twin again (the torrent in its client, the file over SSH), keeps it on the upload with its `holdMessage`, and answers what the copy would do: `{ twin, target, exists, partBytes, freeBytes, needBytes, state }` (`target`: the MKV's name in the watch folder; `exists`: a file with that name is there; `partBytes`: what an earlier copy left, resumed; `needBytes`: the rest of the file and 2 GB). `POST` starts the copy, or puts it in line (one at a time): `202` with `twinFetch`; `409` while it runs, once fetched or when the name is taken, `507` without the space, `400` when it cannot be fetched (`reason`). The file is written as `.<name>.part` and renamed when complete with the original's size; the copy is then held as the twin of this upload (`holdKind` `TWIN`). `DELETE` stops it and deletes the part file (`404` when nothing runs). The file on the other machine is only read. Uploading the held file as it is, or deleting it, stops a copy too. Each change sends a `twin-fetch` WebSocket event.

### Match Upload to its Torrent

```
POST /api/uploads/:id/torrent/check
```

Looks for the source torrent again (e.g. after adding a client). For `COMPLETED` uploads and for uploads still `PENDING`, `QUEUED` or `UPLOADING`: while the upload runs a match is only suggested (`REVIEW`), never removed automatically; once it completes the torrent is matched again as usual. Returns the updated upload; see `torrentStatus` below.

### Remove the Matched Torrent

```
POST /api/uploads/:id/torrent/remove
```

Removes the matched torrent from its client now (the "Remove torrent now" button), also while the upload is running. Uses the client's `deleteFiles` setting. Returns the updated upload, `502` if qBittorrent refuses.

### Add the Source .torrent by Hand

```
POST /api/uploads/:id/torrent/file
POST /api/uploads/torrent-file
Content-Type: application/x-bittorrent
```

For source torrents removed before their tracker was kept, or not found: the body is the source torrent's .torrent file (up to 10 MB), downloaded again from its tracker, its file name in `?name=` (optional, else the torrent's name). Its tracker host (from `announce`, else `announce-list`) goes into `torrentTracker`; the file itself is kept with each upload it is for (`torrentFileName`), replacing the one before.

- `/:id/torrent/file`: for this upload. `REMOVED`: fills `torrentHash` (and `torrentName`) when unknown; `409` when the upload knows another hash. Any other `torrentStatus` (not checked, `NO_MATCH`, `REVIEW`, `ERROR`) on a `COMPLETED` upload, or on one `HELD` for a merge or `MERGED` (an input of a merge): the .torrent becomes its source torrent (`torrentName`, `torrentHash`, `torrentTracker`, `torrentScore` `null`), and the enabled clients are asked for its hash: still in one, `REVIEW` (removed by hand only, never automatically), in none `REMOVED`. `409` while `WAITING` or before the upload completes, and on the merged file of a pair (its source torrents are the ones of its two inputs: add each .torrent there), `502` when a client cannot be reached to tell. Returns the updated upload.
- `/torrent-file`: for every `REMOVED` upload with the .torrent's info hash (several .torrents are sent one per request). Returns `{ name, infoHash, tracker, uploadIds }`, `404` when no removed source torrent has that hash.

`400` when the body is not a .torrent, `415` without the content type, `422` when the .torrent names no tracker. Each upload changed sends `torrent-updated` with `byHand: true`.

```
GET /api/uploads/:id/torrent/file
```

The source .torrent kept, as a download (`application/x-bittorrent`); `404` when there is none. It is dropped when "Check again" matches the upload to another torrent (and that torrent's .torrent is copied in, when it was sent beforehand); a check that finds no torrent keeps it, with its hash.

**Merged files.** The merged file of a pair has no source torrent of its own: it is never matched to one (`POST /api/uploads/:id/torrent/check` answers `409`), and its sources are the torrents of the pair's two inputs (`uploadAId`, `uploadBId`), each with its own .torrent, shown on its page. Its own .torrent is the release one, once it is on the tracker.

### Source .torrent Files Sent Beforehand

The source torrent's .torrent, sent before its upload exists: by the release plan (`origin: "plan"`) when it sends the film to a client, by a script, or by hand (**Clients** page, *Source .torrent files*). Each one is kept for good and copied into its upload (`torrentFileName`, plus `torrentHash`, `torrentName` and `torrentTracker` when the upload has none yet):

- as soon as the rip of its download is done: the upload of a rip whose download (`downloadName`, the torrent's folder or file in the downloads) has the torrent's name, the same exact match the torrent cleanup makes with the torrents in the clients;
- for a file in the watch folder that comes from no rip: when the folder (or the file, with or without `.mkv`) it sits in at the top of the watch folder has the torrent's name;
- when the upload is matched to its info hash, and at once when the upload already exists.

Names are compared exactly; two stored torrents with the same name copy neither. The torrent cleanup then looks for that very hash in every client: found, a certain match (score 100, removed as usual once the upload is on a server); in none, `REMOVED`.

```
POST /api/source-torrents?name=Orbita.Silenziosa.torrent&tmdbId=900002&label=video&origin=plan
Content-Type: application/x-bittorrent
```

The body is the .torrent (up to 10 MB); every parameter is optional: `name` its file name, `tmdbId` the film, `label` what it is for (a merge's *video* or *audio ITA*, up to 100 characters), `origin` who sends it (up to 40), `version` the film's version for the release name of its file (up to 60, empty for none; see [Version of the Release](#version-of-the-release)). The same info hash again replaces the file and keeps the fields not given. **Response:** `201` stored, `200` already there, with the torrent as below; `400` not a .torrent, `415` without the content type, `422` no tracker in it. Each upload it is copied into sends `torrent-updated` with `byHand: true`.

```
GET /api/source-torrents
GET /api/source-torrents/:infoHash
```

Every stored torrent, the last first, or one by its v1 info hash (`404` when it is not stored, `400` when not 40 hex characters):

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

`uploadIds`: the uploads whose source torrent has this hash; `attachedAt`: last copied into an upload.

```
GET /api/source-torrents/:infoHash/file
DELETE /api/source-torrents/:infoHash
```

The file, as a download; or forget it (`204`; the copies already in the uploads stay). `404` when it is not stored.

**Torrent fields on an upload:**

| Field | Meaning |
|---|---|
| `torrentStatus` | `null` not checked · `NO_MATCH` · `REVIEW` match found, remove by hand · `WAITING` removal scheduled · `REMOVED` · `ERROR` |
| `torrentClientId`, `torrentHash`, `torrentName` | The matched torrent |
| `torrentScore` | Match, 0-100: 100 for a rip of the downloads folder (the torrent holding that download), else the name match (automatic removal needs 100 with the year in both names) |
| `torrentMessage` | Why it was or was not removed |
| `torrentTracker` | The torrent's tracker host; kept with `torrentHash` once the torrent is removed |
| `torrentFileName` | File name of its .torrent, when added by hand (the file: `GET /api/uploads/:id/torrent/file`) |

## Release API

An upload on a server is renamed there as a release, the way moverr.py does (`NAME.YEAR.{VERSION}.{HYBRID}.{REMUX}.RESOLUTION.{VU}.{DV}.{P#}.{HDR}.AUDIO.SUBS-TAG.mkv`, in its own folder), then the server's `trackerCommand` (Unit3Dup) uploads it to the tracker. The command runs over SSH inside tmux (`wf-<uploadId>` session; needs `tmux` and `bash` on the server), so it survives a dropped connection or a restart of Wayfinderr; its output is read from `~/.wayfinderr/<uploadId>.log`. One command at a time per server, except a run again whose .torrent is already made (see below). Only for `COMPLETED` uploads.

**Local release** (`?local=1` on the proposal, the preview and the rename): an upload not on a server yet (any status but `COMPLETED` and `PENDING`, its local file still there) is released on the machine of a download client with `localRelease` instead (the one of its source torrent, else the first; see [Clients API](#clients-api-qbittorrent)). With `localVia` `ITTUP` the file is moved into the seeding folder here and ITTUP's container uploads it, with no SSH and no `trackerCommand`. With `SSH` the same steps run on that machine: the local file, at the client's `hostWatchDir` plus its path in the watch folder, is moved into the client's `releaseDir`, then its `trackerCommand` runs. The rename stops a queued or running upload first (`409` if it is still stopping after 10 seconds), then sets `status` `COMPLETED`, `serverId` `null` and `localClientId`; from then on every call works without `?local=1`, on that client. `409` when no client is set up for it or the file is gone; `502` when the move fails (the two folders must be on the same disk).

### Rename Proposal

```
GET /api/uploads/:id/release
```

The media analysis (video, the best audio codec of each language, subtitles, languages other than ITA/ENG) and the prefilled answers: film name and year from the rip's TMDB match, else from the file name; `remux` true for a ripped disc; `version` the one chosen beforehand (`version.version`, empty when none or to choose). `version` is the upload's [`releaseVersion`](#version-of-the-release): with `toChoose` the dialog selects nothing and cannot rename until a version is picked. `suggestedVersion` is what the names say (the file, its rip's download, its source torrent: `Extended`, `Director's Cut`, `Theatrical`…), only offered. Uploads probed before the video details were stored are probed again, from the local file or with ffprobe on the server.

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

### Preview the Name

```
POST /api/uploads/:id/release/preview
Content-Type: application/json

{ "title": "La città sommersa", "year": "2019", "version": "Extended", "remux": true }
```

Nothing changes. Returns `{ filename, folder, path, autoHybrid, error }`: `autoHybrid` when a REMUX has a Dolby Vision profile 8 layer (HYBRID, no VU), and always for a disc with the Dolby Vision of a WEB-DL (#272); `error` when the name or the year is missing, or when a *Theatrical* version (`Theatrical`, `Theatrical Cut`…) comes without `theatrical`: `"write"` puts `THEATRICAL` in the name, `"omit"` leaves the name without a version. It is asked every time, never remembered.

### Rename and Upload to the Tracker

```
POST /api/uploads/:id/release
Content-Type: application/json

{ "title": "La città sommersa", "year": "2019", "version": "", "remux": true, "overwrite": false }
```

Same fields as the preview (with `theatrical` for a Theatrical version, else `400`). The version confirmed becomes the upload's own `version`. Moves the file on the server (SFTP rename) into `<releaseDir>/<name>/<name>.mkv`, then queues the tracker command (`releaseStatus` `QUEUED`, or `RENAMED` without a command). `409` with `code: "exists"` when that file is already there: send again with `overwrite: true` to replace it. Renaming again moves the file from its current name (and removes the earlier folder if empty).

### Answer, Stop, Run Again, Dismiss

```
POST /api/uploads/:id/release/input     { "text": "603" }
POST /api/uploads/:id/release/stop
POST /api/uploads/:id/release/run
POST /api/uploads/:id/release/dismiss
```

`input` types the text and Enter into the command (`tmux send-keys`). `stop` sends Ctrl-C (Unit3Dup quits cleanly), and the session is killed 10 seconds later if still there; a queued command is just dropped. `run` runs the command again on the renamed file. When an earlier run already made its .torrent (the tracker answered with an error after the hashing, e.g. HTTP 403 or 404), that .torrent is still in a tracker folder of the archive (`<archive>/<TRACKER>/`, the one the earlier output hashed it for: `'TRK' <name> - 41.2 GB`) and the uploader uses it again instead of hashing the file: the run then goes into a second queue of the server, for these re-uploads only, and does not wait for the other commands (`releaseMessage` says so). Without it, or when the server cannot be reached to look, it waits in the server's queue as usual. `dismiss` drops a `CONFIRM` (the name is not wanted now).

### Look for the Torrent of a Local Release

```
POST /api/uploads/:id/release/seeding
```

Looks for the torrent of a file released locally in its client, as Wayfinderr does once the tracker accepts it, and answers with the upload. `releaseSeeding`: `OK`, `MISSING` (not in the client), `NO_FILES` (there, but the client does not find its file), `STOPPED`, `UNKNOWN` (the client did not answer), or `null` (never looked for). `409` when the upload was not released locally or has no .torrent.

### The .torrent

Once the tracker accepts the upload (`DONE`), the .torrent Unit3Dup downloaded back from it is read from the Unit3Dup archive on the server, `<archive>/<TRACKER>/<name>.torrent` (the file name without its extension, with it, or the name of its folder), and stored with its info hash. The archive is the one the uploader printed (`[*.torrent Archive] '...'`), the `TORRENT_ARCHIVE_PATH` of `~/ittup_config/ittup.json` or `~/Unit3Dup_config/Unit3Dbot.json`, or their default `~/ittup_config/torrent_archive_path` and `~/Unit3Dup_config/torrent_archive_path`; only a .torrent of this very file counts (it holds the file with the same name and size, alone or in its folder). Not found: `releaseMessage` says so and the upload shows the .torrent as missing.

```
GET /api/uploads/:id/release/torrent
```

The stored .torrent, as a download (`application/x-bittorrent`); `404` when there is none.

```
PUT /api/uploads/:id/release/torrent?name=Film.2001.1080p.BluRay-TAG.torrent
Content-Type: application/x-bittorrent

<the .torrent file>
```

A .torrent given by hand (downloaded from the tracker), when it is not in the archive; it replaces the stored one. Accepted when one of its files has the upload's exact size (`400` otherwise, or when it is not a .torrent). Sets the .torrent fields (`releaseTorrentPath` `null`, `releaseTracker` the announce host, never the passkey) and `releaseStatus` `DONE`. `409` while the tracker command runs.

### Link a Release Made Before

```
POST /api/uploads/:id/release/link
```

For a file already renamed on the server and uploaded to the tracker (before Wayfinderr did it, or by hand), and to look again later. Finds the file on the server: where it was last seen, else the only file of the upload's exact size (and extension) within 3 levels of `releaseDir` and the upload folder (`409` when several match and none is in a folder of its own name). Then its .torrent in the Unit3Dup archive (as above), and ffprobe reads its media info again there. Sets `remotePath`, `releaseName` (when renamed), the .torrent fields and `releaseStatus` `DONE` when the .torrent is found or the file was renamed by hand; what is not found is said in `releaseMessage`. `404` when no file of that size is on the server (`remoteFound` becomes `false`).

**Release fields on an upload:**

| Field | Meaning |
|---|---|
| `remotePath` | Where the file is on the server (set once uploaded, updated by the rename, by Link, and when the tracker command moved it: checked once it ends with `DONE`) |
| `releaseStatus` | `null` · `CONFIRM` name to confirm · `RENAMED` (no tracker command) · `QUEUED` · `RUNNING` · `NEEDS_INPUT` the command waits on a question · `DONE` the tracker accepted it · `SKIPPED` duplicate skipped · `UNKNOWN` ended without a tracker answer · `FAILED` · `CANCELLED` |
| `releaseName` | The file name after the rename |
| `releasePrompt` | JSON `{ kind, text }` while `NEEDS_INPUT`: `kind` is `tmdb`, `duplicate`, `trailer` (Unit3Dup's questions) or `text` (an unfinished line ending like a question, after 15 s of silence). The TMDB question is answered on its own, once, with the TMDB id of the rip or of the WEB-DL film |
| `releaseLog` | The command's output, cleaned, last 64 KB (only in `GET /api/uploads/:id`) |
| `releaseMessage` | The outcome: the tracker's answer, or the error. Unit3Dup exits with 0 after a tracker error too, so its output decides |
| `releaseStartedAt`, `releaseCompletedAt` | When the command started and ended |
| `remoteFound` | `null` not looked for · `true` · `false` not found on the server by `link` |
| `releaseTracker` | The archive folder the .torrent was in: the tracker's name (e.g. `TRK`) |
| `releaseTorrentName`, `releaseTorrentPath` | The .torrent's file name and where it is on the server |
| `releaseTorrentHash` | Its v1 info hash (what the tracker and the clients know it by) |
| `tmdbId` | The film on TMDB the command went on with, read from Unit3Dup's `'TMDB ID'........ 238` line when it ends (found on its own or typed in; `null` when skipped or not printed). Read from the kept output of earlier releases at start. A ripped upload also has its rip's (`tmdbId` in the rips list) |

The upload list shows what could not be found as **Missing …**: the file on the server, the .torrent of a `DONE` upload, the media info (or its video details), the hash and tracker of a removed source torrent. The search box matches the file and release names, the torrent names and both hashes.

## Clients API (qBittorrent)

### List / Create / Update / Delete

```
GET    /api/clients
POST   /api/clients
PUT    /api/clients/:id
DELETE /api/clients/:id
```

**Body:**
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

`username` blank = no login (WebUI auth bypass for this host). `apiKey` (qBittorrent 5.2+) replaces username/password. On update a blank `password`/`apiKey` keeps the stored one; send `"clearPassword": true` / `"clearApiKey": true` to remove it. Responses never include the secrets, only `hasPassword` / `hasApiKey`.

`minFreeGB` (`null` = off): when a disk of this machine holding the watch folder, the downloads or the database has less free space, every running torrent of the client (any category) is paused and tagged `wayfinderr-low-space` in qBittorrent; checked every 30 seconds and right after a save. Once the disk has 10% more free space than that (at least 1 GB more), only the tagged torrents are resumed, so torrents paused by hand stay paused. They are resumed too when the value is cleared, the client is disabled or deleted. Responses also carry `spacePausedAt` (set while paused) and `spaceMessage` (the last pause/resume, or why it failed).

**Local release** (see [Release API](#release-api)): `localRelease` adds the release on the machine this client runs on. `localVia` says how. `ITTUP`: in its container, for a client on this same machine; only `releaseTag` counts, and the client needs `username` and `password`, or no login (`400` with only an `apiKey`). `SSH` (the default): on a machine reached over SSH (`sshHost`, `sshPort`, `sshUsername`, `sshPassword`, blank = the key in `SSH_PRIVATE_KEY_PATH`; a blank password keeps the stored one, `"clearSshPassword": true` removes it, responses only carry `hasSshPassword`). `hostWatchDir` is the watch folder as that machine sees it, `hostSeriesDir` the WEB-DL folder (optional, only to release episodes and WEB-DL films; blank, with `DATA_DIR`: next to `hostWatchDir`, when that ends as the folder of the rips); `releaseDir`, `releaseTag` and `trackerCommand` work as on a server. With `SSH`, `sshHost`, `sshUsername`, `hostWatchDir` and `releaseDir` are required (`400`).

**Search only** (issue #85): `"searchOnly": true` is a client of another machine, only searched for the twin of a held file (see [Files Held for a Merge](#files-held-for-a-merge)) and never changed: `autoRemove`, `deleteFiles` and `localRelease` are stored `false` and `minFreeGB` `null`, and the torrent cleanup, the low-space pause, the planned pairs and the local release leave it out. With `sshHost` and `sshUsername` (same fields as above) its twin can be fetched over SSH; `qbitDir` and `sshDir` (both or none, `400`) map its downloads folder as qBittorrent sees it, for a qBittorrent in a container, to the same folder over SSH: `"qbitDir": "/downloads", "sshDir": "/srv/torrents"`. **Test** then also logs in over SSH and checks `sshDir` (`"ssh": true` in the response).

### Test Client

```
POST /api/clients/:id/test
```

**Response:** 200 OK
```json
{ "ok": true, "version": "v5.0.4", "completedTorrents": 12, "localRelease": true }
```

With `localRelease`, it also logs in over SSH, checks the watch folder, creates the release folder if missing and checks that `tmux` and the tracker command's program are installed (`502` with the reason otherwise).

`sshHostKey` (read only) is the fingerprint of the SSH host key of the local release machine, kept at the first connection and checked at every other one, as for the servers; emptied when `sshHost` or `sshPort` changes, or by:

```
DELETE /api/clients/:id/ssh-host-key
```


## Rips API

Film discs and RAR archives found in the downloads folder (`RIP_ENABLED=true`), see the README's *Automatic ripping* and *RAR archives*.

### List Rips

```
GET /api/rips
```

**Response:** 200 OK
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

`status`: `WAITING` (still downloading), `QUEUED`, `UNPACKING` (a RAR archive, `progress` 0-100), `SCANNING`, `RIPPING` (`progress` 0-100), `JOINING` (a part of a join: ripped, waiting for the other parts, or being joined: `progress` 0-100 on the first part), `DONE` (`outputFile` in the watch folder, `upload` once picked up), `NEEDS_ATTENTION` (`reason` says what to choose, or that there is no room to unpack an archive), `FAILED`, `SKIPPED`. `suggestion` is the title and year read from the download name, to search TMDB. `canRipAgain` is true for a `DONE` rip whose disc (an archive: its first volume) is still in the downloads, see *Rip Again*; `ripAgainBlocked` says why it cannot be ripped again right now (its upload still running, its held file in a pair being analyzed or merged), `null` when it can.

A RAR archive has `sourceType` `RAR` and `sourcePath` its first volume. Once listed, `contentType` (`ISO`, `BDMV`, `DVD` or `MKV`) and `contentPath` (inside the archive) tell its film, `unpackBytes` (string) the size of all its files. `unpackedTo` is the disk it is unpacked (or being unpacked) on, `downloads` or `watch`, and `null` once the unpacked copy is deleted. An `.mkv` unpacked next to the downloads is uploaded from there: `outputFile` is in `<downloads>/.wayfinderr/unpack/`.

`engine` is what rips the disc: `makemkv`, or `remux` after *Rip without MakeMKV* (then `RIPPING` is mkvmerge or ffmpeg running in the backend, and `titles` were read without MakeMKV: a Blu-ray title's `index` is its playlist number, `sourceFile` its `.mpls`; a DVD title's `index` is the DVD's title number).

`secondLanguage` (ISO 639-2, `eng`) is the audio language kept in place of the film's original one when the disc has no audio in it, chosen by hand (see *Choose and Rip*); its tracks are kept like the original language's, after the kept language.

`joinId` and `joinPart` (1, 2...) are set on the discs joined into one film (see *Join discs*): `joinId` is the first part's `id`.

`status.remux` (with ripping on): which tools of the rip without MakeMKV can be run: `mkvmerge` (Blu-ray), `sevenZip` (ISO images), `dvd` (ffmpeg with the `dvdvideo` input).

`status.unpack` (with ripping on): `unrar` whether the command can be run, `disks` where archives can be unpacked with their free space (one entry per disk: just `watch` when the downloads are on the same disk or read-only), `downloadsWritable` whether the downloads' `.wayfinderr` folder can be written.

### Choose and Rip

```
POST /api/rips/:id/choose
Content-Type: application/json

{ "titleIndex": 1, "tmdbId": 101, "secondLanguage": "eng", "queue": true }
```

Any field may be left out to keep the current one. Allowed when the rip is `NEEDS_ATTENTION`, `FAILED` or `SKIPPED`; the rip is queued with that title and film, without asking again. With `"queue": false` (default `true`) the choice is only saved, to rip later: the rip keeps its status, and a rip in `NEEDS_ATTENTION` with a scanned disc gets the reason `Film saved: rip it from Choose… when you want` (or `Film saved · ` and what is still unsure about its title). A film chosen here or with *Join discs* sets `filmChosen`, and Retry keeps it. `secondLanguage` is an audio language of the title (ISO 639-2) kept beside the kept language, for a title with no audio in the film's original language (`null`: none). On its own, a rip whose title has no audio in the original language but has some in another language waits in `NEEDS_ATTENTION` for this choice. The film and the second language chosen on a part of a join are set on the other parts too, and those waiting in `NEEDS_ATTENTION` are queued again: their title is picked again with the film (or they ask for what is still unsure); with `"queue": false` they keep waiting, with the reason above. Errors: 400 (not integers, `secondLanguage` not a three-letter code, `queue` not a boolean), 404, 409 (`No such title on the disc`, `No eng audio on the title`, rip in another state).

### Hold for Merge

```
PUT /api/rips/:id/hold   { "hold": true }
```

With merging on: the rip's file is held for a merge as it arrives (`holdKind: "MANUAL"`), without looking for a twin. Set at any time before the rip is `DONE` (also `WAITING`, while the torrent downloads), on every part of a join; it applies to the joined film and to the `.mkv` of an archive. `holdForMerge` rip field. **Response:** 200 OK (the rip), 400 when `hold` is not a boolean, 404, 409 when the rip is done (hold its upload instead) or, for `true`, with merging off.

### Version of a Rip

```
PUT /api/rips/:id/version   { "version": "Director's Cut" }
```

The film's version for the release name of its file (see [Version of the Release](#version-of-the-release)): a string up to 60 characters, `""` none, `null` not chosen. Any time, also once the rip is done; on every part of a join. `version` rip field; `suggestion.version` is what the download's name says. **Response:** 200 OK (the rip), 400 when it is neither, 404.

### Retry, Skip

```
POST /api/rips/:id/retry
POST /api/rips/:id/skip
```

Retry starts over with MakeMKV (scan and automatic choices; an archive not unpacked yet is listed and unpacked again), keeping a film chosen by hand (`filmChosen`) and its second language; not while unpacking, scanning, ripping or joining. A part of a join that failed while joining joins its ripped parts again instead. Skip never rips the disc, stops a running rip or unpacking, and deletes what was unpacked of an archive; on a part of a join it skips every disc of the join and deletes the parts ripped so far.

### Rip Again

```
POST /api/rips/:id/rip-again
```

Rips a `DONE` film again from its disc, still in the downloads, with the current settings (the tracks kept...): same film, title and engine, queued as `QUEUED` without a new scan. Its `outputFile` in the watch folder is deleted right away, so that the new rip is picked up as a new file; that gets the same name, and its upload replaces the copy on the server. A joined film is ripped again from every disc and joined again; an archive is unpacked again. Returns the rip. Errors: 404, 409 (rip in another state, `The archive holds an .mkv, not a disc`, `The disc is no longer in the downloads: ...`, `The film is still being uploaded: ...` while its upload is pending, queued or running, `The held file is in a pair being analyzed: ...` or `... being merged: ...`).

```
POST /api/rips/:id/rip-again
Content-Type: application/json

{ "titleIndex": 3, "tmdbId": 102, "secondLanguage": "eng", "version": "Extended" }
```

With a body (issue #189), the film is ripped again with another choice; every field is optional, and one left out keeps the rip's. `titleIndex` is a title of the disc as it was read, `tmdbId` a TMDB film (it sets `filmChosen`), `secondLanguage` an audio language of the title (ISO 639-2, `null` none), `version` the film's version as in [Version of a Rip](#version-of-a-rip). With `"rescan": true` the disc is read again instead (its `titles` and `titleIndex` go back to `null`, its film is kept or replaced by `tmdbId`): the rip sets `chooseAfterScan` and, once read, waits in `NEEDS_ATTENTION` with `The disc was read again: choose the title to rip`, even when a title would be picked on its own; *Choose and Rip* clears it. Another film names the new file after it, so its upload does not replace the copy of the film before on the server. A held file (below) ripped again as another film is renamed now, its pairs that are not merged are removed (they were of the film before), its side of a merge plan is forgotten, and it becomes held by hand (`holdKind: "MANUAL"`, `holdMessage: "Held by hand: ripped again as another film, its pairs removed"`, `holdTwin: null`); with the same film nothing of this changes. Errors: 400 (`titleIndex and tmdbId must be integers`, `secondLanguage` not a three-letter code, `rescan must be true or false`, `version must be a string ("" none) or null`), 409 (`No such title on the disc`, `No eng audio on the title`, `The title is chosen once the disc is read again` for `rescan` with `titleIndex`, `A film joined from several discs is ripped again as it is, without a choice`), and those above.

A film whose file is held for a merge (issue #184) stays held: its upload keeps its id, `holdKind` and `holdMessage`, gets `ripAgainId` (the rip, for a joined film its first part) and has no file until the rip is done; `upload-ripped-again` is sent. Its pairs that are not merged become `CANCELLED` with `reasonCode: "RIPPED_AGAIN"`, without their report and the points marked by hand (`creditsStartMs`, `commonStartMs`, `commonEndMs`), keeping the original language. The new file keeps the held file's name (also the one it got when it was paired) and goes back to the same upload, its media info read again, still held, without a new twin search; `ripAgainId` goes back to `null`, `upload-ripped-again` is sent again, and the pairs waiting for it are analyzed again (`ANALYZING`). When the rip stops (`FAILED`, `NEEDS_ATTENTION`, `SKIPPED`) the upload stays held without its file: *Retry* on the rip, or `/hold/delete` when its disc is gone.

### Rip without MakeMKV

```
POST /api/rips/:id/remux
```

Rips the disc with mkvmerge (Blu-ray; an ISO extracted with 7-Zip first) or ffmpeg (DVD) in the backend instead of MakeMKV: `engine` becomes `remux` and the rip is queued; its titles are read again, then it goes on like any rip (automatic choice or `NEEDS_ATTENTION`, `RIPPING`, `DONE`). A Blu-ray title chosen on MakeMKV's scan is kept (same playlist). Allowed when the rip is `FAILED`, `NEEDS_ATTENTION`, `SKIPPED` or `QUEUED`; it doesn't need the MakeMKV runner. Errors: 404, 409 (rip in another state, an archive holding an `.mkv`, `Cannot rip without MakeMKV: mkvmerge (Blu-ray) not installed`). A disc that can't be read, a missing or cut clip, or a ripped file shorter than its title ends `FAILED` with the reason.

### Join discs

```
POST /api/rips/join
Content-Type: application/json

{ "ripIds": ["rip123", "rip456"], "tmdbId": 770 }
```

Joins discs of one download into one film (a long film over "Disc 1" and "Disc 2"), in the given order. Every disc is queued with `joinId` and `joinPart` and ripped as usual, with MakeMKV or without (a title not certain still waits in `NEEDS_ATTENTION`; the other discs of the download no longer count); once ripped it waits as `JOINING`. When every part is ripped, mkvmerge appends them (`part1.mkv + part2.mkv`) in the work folder and the one film goes to the watch folder: every part is `DONE` with the same `outputFile`. The film is `tmdbId` when given (optional), else the first identified part's, for all of them; with none, it is looked up on TMDB as each disc is ripped, and a part identified that way, or a film chosen on any part, sets it on the others too (see *Choose and Rip*). The parts must have the same tracks (type, codec, language, in the same order): otherwise, or when the joined file is shorter than the parts together, the first part is `FAILED` with the reason and Retry joins again. Discs already in another join leave it (that join's other discs go back to `NEEDS_ATTENTION`). Allowed for at least two discs of the same download, each `QUEUED`, `NEEDS_ATTENTION`, `FAILED` or `SKIPPED`, none an archive holding an `.mkv`. Returns the parts. Errors: 400 (not a list of ids, `tmdbId` not an integer), 404, 409 (`Choose at least two discs`, `The discs are not in the same download`, a rip in another state). An exclusion rule or ignored folder that takes one of the discs cancels the join.

### Remove skipped rips from the list

```
DELETE /api/rips/:id
POST /api/rips/clear-skipped
```

Removes one `SKIPPED` rip (204; 409 in any other status), or every one (`{ "removed": 3 }`), from the list. The files in the downloads are not touched: the rips are hidden, not deleted, so the downloads scan doesn't list those discs again. A removed rip is no longer returned by `GET /api/rips` (404 on `GET /api/rips/:id`), and the exclusion rules leave it alone.

### Exclusions

```
PUT /api/rips/exclusions
Content-Type: application/json

{ "patterns": ["Serie TV/", "S0*E"], "folders": ["torrents"], "arriveComplete": true }
```

Each field is optional: one left out is kept as it is.

`folders` replaces the ignored folders (also in `status.ignoredFolders`): folders of the downloads, relative with `/` separators, that are never searched. Saving removes from the list the rips inside them that are `WAITING`, `QUEUED`, `NEEDS_ATTENTION`, `FAILED` or `SKIPPED` (what was unpacked of an archive is deleted); the ones being ripped or ripped are kept. Leading and trailing `/` are dropped, `.` and `..` refused, a folder inside another ignored one dropped; at most 20.

`arriveComplete` (also in `status.arriveComplete`): the torrent client moves the downloads to the downloads folder once complete, so a download counts as complete after a minute without changes instead of `RIP_QUIET_MINUTES` (files still marked incomplete always wait).

`patterns` replaces the exclusion rules (also listed in `status.exclusions`). A disc whose path in the downloads folder contains a rule is not ripped: it is created as `SKIPPED` with the reason `Excluded by the rule “…”`. Case doesn't matter and `*` matches any text. Saving skips the `WAITING`, `QUEUED` and `NEEDS_ATTENTION` rips a new rule matches, and puts back to `WAITING` the rips a rule skipped that no rule matches any more; rips skipped by hand are left alone. Rules are trimmed, blanks and duplicates dropped; at most 100, of 200 characters each.

**Response:** 200 OK: `{ "exclusions": ["Serie TV/", "S0*E"], "ignoredFolders": ["torrents"], "arriveComplete": true, "removed": 3, "skipped": 2, "restored": 0 }`. 400 when `patterns` or `folders` is not an array of strings, is too long or holds an invalid folder, or `arriveComplete` is not a boolean.

### Keys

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

The keys of TMDB and MakeMKV given in the Settings page, for administrators only: only whether they are set is read. `tmdb.fromEnv`: given with `TMDB_API_KEY`, and then not changed here. `makemkv` is `null` when MakeMKV runs in its container; otherwise `installed` says whether it was found on this PC.

`PUT` changes only the keys given; an empty one is removed.

**Response:** 200 OK, as `GET`. 400 when a key does not have the right form, or TMDB's comes from `TMDB_API_KEY`.

### Download folders

```
GET /api/rips/folders?path=Serie%20TV
```

The subfolders of a folder of the downloads (`path` relative, left out for the downloads folder itself), hidden ones left out, for picking the ignored folders.

**Response:** 200 OK: `{ "path": "Serie TV", "folders": ["Show.S01", "Show.S02"] }`. 400 for an invalid path, 404 when the folder does not exist.

### Search TMDB

```
GET /api/rips/tmdb/search?query=Le%20Film&year=2019
```

**Response:** 200 OK: `[{ "id": 101, "title": "Il film", "originalTitle": "Le Film", "originalLanguage": "fr", "year": 2019 }]`. 502 when TMDB fails.

## Merge API

Merging two rips of the same film with [Dyadrr](https://github.com/TehMaat/dyadrr) (`MERGE_ENABLED=true`), see the README's *Merge with Dyadrr*.

### Merge Status

```
GET /api/merge
```

**Response:** 200 OK:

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

`runnerAlive`: the runner in the `dyadrr` container rewrote `<watch folder>/.wayfinderr/dyadrr/jobs/dyadrr.alive` in the last 30 seconds; `runnerLastSeen` is how many seconds ago (`null` when it never did, or merging is off). `languageSupported`: Dyadrr only works with Italian, so it is `false` unless `RIP_LANGUAGE` is `it`. `held`: the uploads held for a merge (`HELD`), also when merging was turned off since.

### Merge Choices

```
GET /api/merge/settings
PUT /api/merge/settings
```

Dyadrr's four choices (its `docs/en/cli.md`, *Choices*), each a fixed value passed to every analysis or `ask` (the default): `tail` (`trim` | `keep`), `italian` (`all` | `main`), `referenceItalianSubs` (`keep` | `drop`), `edgeMismatch` (`drop` | `keep`). A choice left to `ask` is pending in the analysis, with what each value does.

`inputs`: what happens to the two files after a verified merge, `keep` (the default) or `delete` (never one in the downloads or being seeded).

`mergedUpload`: the merged file (#172), `manual` (the default: held, `holdKind: "MANUAL"`, until uploaded with `POST /api/uploads/:id/hold/upload`) or `auto` (uploaded as it is, as it always was before).

`videoCheck`: Dyadrr's video check (`--video-check`), `off`, `diagnose` or `merge`; `MERGE_VIDEO_CHECK` until set here. `off` is never passed to Dyadrr. It is for the analyses: the merge gets the video check of the confirmed analysis (`arguments.videoCheck` of its report), not this one. There is no setting for `videoOffset` (merge at the video's offset): it is always pending and chosen in `merge` (400 if given here).

`holdAll`: *Hold every new file*, `false` by default. While `true`, every file that arrives is held for a merge (`holdKind: "MANUAL"`), whatever its audio.

**Body (PUT):** `{ "choices": { "tail": "trim", "edgeMismatch": "ask" }, "inputs": "delete", "mergedUpload": "auto", "videoCheck": "diagnose", "holdAll": true }`, any of them. **Response:** 200 OK `{ "choices": { "tail": "trim", "italian": "ask", "referenceItalianSubs": "ask", "edgeMismatch": "ask" }, "inputs": "delete", "mergedUpload": "auto", "videoCheck": "diagnose", "holdAll": true }`; 400 for an unknown choice or value.

### Files to Pair

```
GET /api/merge/candidates
```

The uploads that can be paired: held, completed, skipped, failed or stopped, with their file still on the disk (a film released locally: seeding in the mounted release folder, `LOCAL_RELEASE_DIR`, with the same size), and not in a pair being analyzed; held ones first. Each: `id`, `filename`, `filepath` (where the file is read: for a film released locally, in the release folder), `seeding` (released locally, read where it seeds, never deleted), `size`, `status`, `hasItalianAudio`, `holdKind`, `holdMessage`, `mediaInfo`.

### Merge Pairs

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

Two files of the same film, analyzed by Dyadrr (`dyadrr analyze` in the `dyadrr` container, through a file job). `POST /api/merge/pairs` pairs two candidates (in any order: Dyadrr picks the better video, the *reference*, and the Italian file, the *donor*) and queues the analysis; two files already paired (a pair not merged, in either order) are not paired twice: that pair is analyzed again, as with `/analyze`, and returned (without `originalLanguage`, it keeps its own); `originalLanguage` (ISO 639-1 or 639-2, an IETF tag) is optional: without it, it comes from a rip of either file, else TMDB, else none (the sync is then measured on English). The fixed choices of the settings are passed along. 409 with merging off, a file not pairable (uploading, gone from the disk, released locally without its release folder mounted, outside the watch folder, the downloads and the release folder, already in a pair being analyzed); 400 for two equal ids or a bad language.

Pairing renames the two files in the watch folder first (issue #112), so that the merged file can have the film's usual name: `<film> <label>.mkv` in its own folder, the label `ITA` for the file with Italian audio and the resolution (`2160p`, `1080p`…) for the other (both with Italian audio: the lower resolution is `ITA`, the smaller file when the same; no media info: `video`); a name taken by another file is numbered (` (2)`). `<film>` is the merged file's default name (as `merge-preview` gives it). `GET /api/merge/input-names` says what pairing two uploads would rename: `{ "again": false, "film": "Le Vele di Corallo (1994)", "files": [{ "uploadId": "a", "current": "Le Vele di Corallo (1994)", "proposed": "Le Vele di Corallo (1994) 2160p" }, …] }`, names without `.mkv`, in the order given; `proposed` is `null` for a file that keeps its name (read where it seeds, or not in the watch folder), and `again` is `true` (both `null`) for two files already a pair, which are analyzed again and not renamed. `inputNames` on `POST /api/merge/pairs`, in the order of `uploadIds`, are names chosen by hand (without `.mkv`; `null` or missing: the proposed one); 409 when a name chosen is already taken in that folder, 400 when it is not a file name or both are the same. The upload's `filepath` and `filename` follow the rename (the `filename` stays for an upload already on a server, the name it has there), and so do its rip's `outputFile` and the pairs that read it; an `upload-renamed` event is sent for each. A rename that fails leaves that file as it was, logged.

A pair:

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

`status`: `ANALYZING` (the job is queued, or running: `phase` is Dyadrr's progress phase and `progress` 0-100 within it, when known), then `ELIGIBLE`, `REFUSED`, `ERROR` or `CANCELLED`, Dyadrr's decision; `reasonCode` and `reasonMessage` say why (Dyadrr's codes, or `NO_REPORT` / `JOB_LOST` when its job ended without a report or its files are gone, `RIPPED_AGAIN` while one of its held files is ripped again, see *Rip Again*). `summary` is what the page shows of the report (`roles` are indexes: 0 is file A, 1 file B; also `measureLanguage`, `dispersionMs`, `offsetSource` (`audio`, or `video` when S comes from the video check), `video` (the video check: `mode`, `result`, `offsetMs`, `frames`, `validWindows`, `windows`; `null` when the video was not read), `film`, `commonMaterial`, `audio`, `failedChecks`, `reasons`, and `checkpoints`, each one's `positionMs` and `outcome`); `/report` returns the whole report as Dyadrr wrote it (404 before it ends), as a file to save with `?download=1`, named `<film> - analyze - <decision> - <YYYY-MM-DD>.json` (e.g. `Il Mercante di Nuvole (2010) - analyze - refused - 2026-11-17.json`): the film is the merged file's name once a merge was asked, else its default name (as `merge-preview` gives it); the decision is `eligible`, `refused`, `error` or `cancelled`; the day is the report's `finishedAt` (else `startedAt`), in UTC, left out when the report has neither. `Content-Disposition` gives an ASCII `filename` (accents dropped) and the name as it is in `filename*` (UTF-8). The job files keep their own names. The pair's page (`/merge/pairs/:id/report`) shows it in sections. `analyze` runs a pair that is not `ANALYZING` or `MERGING` again (409 otherwise). A `MERGED` pair (#173) only while both its files can be read (409 `<file> cannot be analyzed again: …` when one was deleted or is gone): its uploads still `MERGED` are held again (`holdKind: "MANUAL"`), one already on a server stays `COMPLETED`; `outputPath`, `outputUploadId` and the merge report stay until a new merge replaces them; `creditsStartMs` is the start of the end credits marked by hand (#164), in ms on the better video's timeline: the pair keeps it (`creditsStartMs` in the pair) and Dyadrr gets it as `--credits-start` in this analysis and in the merge, instead of the start it measures; `null` goes back to the measured one, leaving it out keeps the pair's. 400 when it is not a whole number of ms above 0, or when the pair's last analysis was by a Dyadrr older than 0.35.0, which does not take it. `commonStartMs` and `commonEndMs` are where the film in common starts and ends, marked by hand (#168), in ms on the same timeline, kept by the pair in the same way and passed as `--common-start` and `--common-end`: Dyadrr looks for the film in common only between them and cuts the Italian there; a boundary beyond the one it measures widens it there from Dyadrr 0.37.0 (`COMMON_BOUNDARY_EXTENDED`, `measurement.commonMaterial.extendedByHand`), unless Dyadrr finds the film going on at another offset in between (`COMMON_BOUNDARY_IGNORED`; before 0.37.0 one outside was never used). Each can be `null` or left out on its own. 400 when one is not a whole number of ms (0 or more), when the start is not before the end, or when the pair's last analysis was by a Dyadrr older than 0.36.0; `cancel` stops it: a job still queued (the runner runs one at a time) is withdrawn at once and the pair ends `CANCELLED` right away; a running one gets SIGTERM and ends `CANCELLED` with its report; `DELETE` removes the pair (204; 409 while Dyadrr runs it), never the files. While a pair is `ANALYZING`, its files cannot be uploaded, retried or deleted (409).

`PUT /api/merge/pairs/:id/marks` (#175) saves the points marked by hand, `{ "creditsStartMs", "commonStartMs", "commonEndMs" }` as with `/analyze` (each a whole number of ms, `null` for the measured one, left out to keep the pair's; the same checks and 400s), never with an analysis (#194): on an `ELIGIBLE` pair; on a `MERGED` one whose files are kept, which is opened again as with `/analyze` (#173) and stays `ELIGIBLE`; and on a `REFUSED`, `ERROR` or `CANCELLED` one, which keeps its status until `/analyze` is called (only an `ELIGIBLE` pair is merged). 409 while it is `ANALYZING` or `MERGING`, and when the pair has no analysis report yet. Every pair has `analyzedMarks` (the marks its last analysis used, from its report's `arguments`; `null` without a report) and `marksPending` (`true` when `creditsStartMs`, `commonStartMs` or `commonEndMs` differ from them: saved and not analyzed, the merge checks them).

### The Dolby Vision of a WEB-DL into a disc

The video and the tracks of a file in HDR10 or HDR10+ with the Dolby Vision of another one (#272, [how it works](usage.md#the-dolby-vision-of-a-web-dl-into-a-disc)).

```
GET    /api/merge/dv/candidates
GET    /api/merge/dv
POST   /api/merge/dv
POST   /api/merge/dv/:id/retry
POST   /api/merge/dv/:id/stop
DELETE /api/merge/dv/:id
```

`candidates`: the files that can be chosen, `{ "video": [...], "dv": [...], "problem": "" }`, each `{ "id", "filename", "status", "hdr", "size", "hasItalianAudio" }`; `problem` says why nothing can be joined. They are films held, paused, completed, skipped, failed or stopped, with their file still readable.

`POST /api/merge/dv` sends two files to Dyadrr: `{ "videoId": "upload1", "dvId": "upload2" }`, two upload ids. **Response:** `201` the pair; `400` when a file is missing, they are the same, the first one is not in HDR10 or the second one has no Dolby Vision profile 5 or 8; `404` an unknown upload; `409` when Dyadrr is off, or a file is gone, in use or already being joined. The same two again are tried again in the same pair.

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

`join` is as [for the episodes](#plan-the-series); `output` is the upload of the joined file (`{ "id", "filename", "status" }`). Once it is ready, the two uploads not `COMPLETED` yet become `MERGED`. `retry` sends again two files that were not joined, `stop` stops the join, `DELETE` forgets the pair and leaves the files as they are (409 while they are being joined, or as long as the joined file is there). While Dyadrr works, the other requests that change one of the two uploads answer 409, but for one already `COMPLETED`.

### Planned Pairs

A pair planned before its two files arrive: by hand (*Plan a pair…* on the Merge page), by the release plan (`origin: "plan"`) when it sends the two torrents of a merge to the client, or by a script. Each file is held as it arrives (`holdKind: "PLANNED"`), without looking for a twin; once both are there the pair is created and analyzed as with `POST /api/merge/pairs`. The merge itself still waits for a confirmation.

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

`files`: the two downloads, in any order. Each needs at least one of:

| Field | What |
|---|---|
| `infoHash` | The torrent's v1 info hash (40 hex characters) |
| `name` | The download's name: the torrent's folder, or its file for a single-file torrent (no folders) |
| `ripId` | A rip of the Rips page: its download (and its file, once ripped) |
| `uploadId` | A file already there, not on a server yet (`PENDING`, `QUEUED`, `FAILED`, `SKIPPED`, `CANCELLED`) or held: it is held for the pair at once |

and optionally `label` (what it is for, e.g. `video`, `audio ITA`, up to 100 characters). `tmdbId`, `originalLanguage` (passed to the pair; without it, the film's original language on TMDB when `tmdbId` is given, else as for a pair), `version` (the film's version for the release name of the merged file, up to 60 characters, `""` none: see [Version of the Release](#version-of-the-release)) and `origin` (who plans it, up to 40 characters) are optional. The same pair planned again with another `version` takes it.

A new file is a side of a plan when:

- its upload has the side's info hash: its source .torrent was sent beforehand (`POST /api/source-torrents`), so the hash is copied into the upload as it arrives;
- or the download it comes from has the side's `name`, or the name the torrent with the side's `infoHash` has in a client (its folder, or its file) or as a .torrent sent beforehand. The download a file comes from is its rip's download (`downloadName`), else the folder (or the file, with or without `.mkv`) it sits in at the top of the watch folder. Names are compared exactly.

So a script can send just the two info hashes as it adds the torrents: the names are read from the clients when the files arrive. Files already there when the plan is made (by hash or by name) are held for it at once, and paired right away when both are.

**Response:** `201` the plan, `200` the plan already there when the same two downloads are planned again (sent twice); `400` for a bad body (not two files, a side without hash, name, rip or upload, a bad hash or language, the same download twice); `404` an unknown rip or upload; `409` with merging off, a download already in another open plan, or a file given that cannot wait (uploading, on a server, in a pair being analyzed).

```
GET /api/merge/plans
GET /api/merge/plans/:id
POST /api/merge/plans/:id/pair
DELETE /api/merge/plans/:id
GET /api/merge/plans/candidates
```

A plan:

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

`status`: `WAITING` (a file still to come), `PAIRED` (both arrived, the pair is `pairId`: follow it with `GET /api/merge/pairs/:id`), `ERROR` (both arrived but the pair could not be created: `message` says why, e.g. a file no longer on the disk). `upload` is each side's file once arrived, `rip` the latest rip of its download, when there is one. `pair` creates the pair of an `ERROR` plan again (409 while a file is missing, or once paired); `DELETE` forgets a plan (204): its files already held stay held, to pair, upload or delete by hand; a held file of a plan deleted with `/hold/delete` frees its side, which waits for a file again. `candidates` lists what a pair can be planned with: `rips` (not finished, one per download: `id`, `downloadName`, `status`, `title`, `year`), `torrents` (of the enabled clients: `infoHash`, `name`, `downloadName`, `client`, `progress` 0-100), `uploads` (held or not on a server yet, still on the disk) and `problems` (clients that could not be reached).

### Merge a Pair

```
GET /api/merge/pairs/:id/merge-preview?name=
POST /api/merge/pairs/:id/merge   { "choices": { "edgeMismatch": "drop" }, "tracks": { "donor": [1, 4, 6] }, "outputName": "Il Mercante di Nuvole (2010)", "replaceExisting": false }
GET /api/merge/pairs/:id/merge-report[?download=1]
GET /api/merge/reports?command=&q=&limit=50&before=
GET /api/merge/reports/:job[?download=1]
GET /api/merge/pairs/:id/inputs
POST /api/merge/pairs/:id/inputs/delete   { "uploadIds": ["cm3..."] }
```

`merge-preview` gives the merged file's default name (`outputName`, without `.mkv`: the rip's `Title (Year)`, else the film's TMDB title, else the better video's file name without the label a pairing gave it and a trailing ` (2)`), whether a file with that name is in the merge folder or in the watch folder (`existsLocally`) or was uploaded to a server (`existsOnServer`), and the `inputsAfter` setting; `?name=` checks another name. `tracks` (#253) lists the audio and subtitle tracks of the two files from the analysis, `{ "reference": { "video", "tracks" }, "donor": { … } }`: each track's `id` (mkvmerge's), `type` (`audio` or `subtitles`), `language`, `codec`, `channels`, `name`, `forced`, `commentary`, `main` (the main Italian audio), `italianAudio`, `elsewhere` (a language the better video has too), `selectable`, `taken` (by the automatic choice) and `choice` (`italian` or `referenceItalianSubs`, when that pending choice decides it); `null` when the pair was analyzed by a Dyadrr older than 0.41.0.

`merge` merges an `ELIGIBLE` pair with `dyadrr merge --expect` (the analysis report, written to `<watch folder>/.wayfinderr/dyadrr/expect/<pair id>.json`): `choices` must give every choice the analysis left pending (400 `Choose before the merge: ...`); the ones it decided are passed again. `tracks` (optional, #253) chooses the tracks by hand: `donor` and `reference` are the whole list of the audio and subtitle tracks to take from that file, by `id`, passed as `--donor-tracks` and `--reference-tracks`; a file left out is chosen by Dyadrr as usual, and `reference: []` keeps only the video. `italian` is not needed with `donor`, nor `referenceItalianSubs` with `reference`. 400 for an unknown or not `selectable` track and for no Italian audio, 409 when the pair was analyzed by a Dyadrr older than 0.41.0. With points marked by hand not analyzed (`marksPending`, #175) the merge runs with the points saved: Dyadrr analyzes again anyway before it merges and checks them there. If the pair was analyzed by Dyadrr 0.38.0 or later (`dyadrrVersion`), the job has `--expect` with `--expect-scope inputs`: Dyadrr compares only the two files' fingerprints with the report (`INPUT_CHANGED` if they differ). With an older Dyadrr the merge runs without `--expect`, and first Wayfinderr checks that the two files still have the report's fingerprint (size, date, SHA-256 of the first and last MiB, as `--expect` does), else 409 `<file>: not the file analyzed, analyze again`. A pair whose offset comes from the video (`summary.offsetSource: "video"`) always has `videoOffset` pending: `{ "choices": { "videoOffset": "accept" } }` confirms it. The merged file goes to `<folder of the merged films>/<outputName>.mkv` (400 for an empty name or one of the two files'). When a file with that name is already there, 409 with `{ "code": "OUTPUT_EXISTS", "fileName", "existsLocally", "existsOnServer" }` unless `replaceExisting` is true: the local file is then deleted (409 while it is being uploaded), and the upload replaces the one on the server. The pair becomes `MERGING` (with `phase` and `progress`); while a rip, an unpacking or a join is writing, the job waits (`jobId` null) and starts once they end, and the rips wait for a running merge in turn (`cancel` on a waiting merge makes the pair `ELIGIBLE` again, `mergeReasonCode: "CANCELLED"`). Then:

- `MERGED`: merged and verified. `outputPath`, `mergedAt`, `mergeSummary` (`delivered`, `sizeBytes`, `durationMs`, `expect`, `warnings`), `outputUploadId` once the watcher picks the file up: held (`holdKind: "MANUAL"`) until uploaded by hand, or uploaded as it is with `mergedUpload: "auto"`; never searched for a twin, nor offered in `candidates`. The two uploads become `MERGED` (`holdMessage` says into which file), their files deleted with `inputsAfter: "delete"` (never in the downloads or where a film seeds), each recorded in `fileADeletedAt` and `fileBDeletedAt`; once the merged file's upload completes (on a server, or released locally), the source torrents of both inputs are cleaned up as after an upload.
- `REFUSED`: Dyadrr analyzed again and the pair no longer passes (`reasonCode`, `reasonMessage`).
- `ELIGIBLE` again, with `mergeReasonCode` and `mergeReasonMessage`: stopped (`CANCELLED`) or failed (`NO_SPACE`, `INPUT_CHANGED`, `MERGE_FAILED`, `VERIFY_FAILED`, `INTERRUPTED`...). Not a refusal: merge again.

`merge-report` returns the merge's whole report (404 before one ends); with `?download=1` as a file named like the analysis report's, `<film> - merge - <outcome> - <YYYY-MM-DD>.json`, where the outcome is `merged` (the file delivered), `cancelled` (stopped) or `failed` (anything else, a refusal included). While a pair is `MERGING` its files cannot be uploaded, retried or deleted, and `cancel` stops the merge.

`reports` is the history of Dyadrr's reports (#271), newest first: `{ "reports": [{ "job", "command", "decision", "code", "files", "pairId", "dyadrr", "createdAt" }], "next" }`. `command` is `analyze`, `merge` or `dovi` (a join for Dolby Vision 8.1), `q` looks in the names of the two files, `limit` is at most 200; pass `next` as `before` for the older page. 400 for an unknown `command`. `reports/:job` returns `{ "row", "report" }`, the entry of the list and the whole report (404 when that job left none); with `?download=1` the report alone, as a file.

Every pair has `inputFiles`: its two files, each with `uploadId`, `file`, `deletedAt` (when Wayfinderr deleted it, after the merge or by hand) and `where` (`watch`, `seeding` or `elsewhere`: only `watch`, one in the folders of the rips, of the WEB-DL or of the merged films, can be deleted). `inputs` gives the two files of a pair as they stand now: `side` (`A` or `B`), `uploadId`, `file`, `filename`, `uploadStatus`, `deletedAt` and `state`: `present` (can be deleted), `missing` (no file there any more: can be recorded as deleted), `deleted`, `seeding` (a film released locally seeds from it), `downloads` (outside those folders), `removed` (its upload was removed from the history) or `moved` (the upload's file is another one now, or the path is the merged file's). `inputs/delete` deletes the chosen files of a `MERGED` pair (409 otherwise): `uploadIds` one or both of its two uploads (400 for none or another one). Each is checked first: one whose `state` is neither `present` nor `missing` answers 409 `<file> cannot be deleted: <why>` and nothing is deleted. The upload of a `MERGED` file gets `holdMessage` `Merged into <file> (file deleted)`; a file already on a server (`COMPLETED`) loses only its copy here, its upload stays as it is. It returns the pair.

## Publishing API

The missing films of what you uploaded to a UNIT3D tracker and the plan of the films to release (`PUBLISH_ENABLED=true`), see [Missing](usage.md#missing) and [Plan](usage.md#plan). `GET /api/publish` always answers; with the module off every other path answers 404 `{ "error": "Publishing is off (PUBLISH_ENABLED)" }`. `:kind` is `sagas`, `lists` (the collections of films from MDBList), `series` or `series-lists` (the collections of series from MDBList).

### Publishing Status

```
GET /api/publish
```

**Response:** 200 OK `{ "enabled": true, "missing": [], "lists": true, "check": { "running": false, "lastRunAt": "2026-12-19T03:00:12Z", "lastResult": "5 sagas, 7 missing films · 1 collection, 3 missing films · 2 series, 4 missing seasons", "lastError": "", "nextRunAt": "2026-12-20T03:00:00.000Z", "phase": "", "done": 0, "total": 0 } }`. `missing`: the settings still needed before the check can run (`UNIT3D_URL`, `UNIT3D_API_KEY`, `TMDB_API_KEY`); `lists`: an MDBList key is set; `check`: `null` until the worker thread says how it stands. While it runs, `phase` (`series`, `movies`, `sagas`, `lists`, `series lists`), `done` and `total` say how far it is. Also `prowlarr` (Prowlarr is set) and `search`, the searches of the best versions: `{ "running": false, "lastRunAt": "…", "lastResult": "48 films searched, 4 in a better version than yours, 6 of the release plan", "lastError": "", "nextRunAt": "…", "done": 0, "total": 0, "recheck": "7d", "searching": ["tmdb:900901"] }` (`null` without Prowlarr), and `listo` (ListO's address is set).

### Publishing Settings

```
GET /api/publish/settings
PUT /api/publish/settings
```

Administrators only. **Response (GET):** `{ "settings": [{ "key": "UNIT3D_URL", "value": "https://tracker.example.org", "secret": false, "set": true, "locked": true }, …], "tmdb": true }`. A key (`secret`) is never sent back: `value` is `""`, `set` says whether there is one. `locked`: given by its environment variable, which wins: it cannot be changed here. `tmdb`: `TMDB_API_KEY` is set.

**Body (PUT):** the settings to change, `{ "PROWLARR_URL": "http://192.0.2.10:9696", "MDBLIST_API_KEY": "…" }`; `""` removes the saved value. Addresses must be `http(s)`, `PUBLISH_CHECK_AT` a time of day (`03:00`), `QUALITY_LADDER_MOVIES` and `QUALITY_LADDER_SERIES` a ladder (`2160p Remux, 1080p Remux`, saved written the usual way). The worker thread starts again with them. **Response:** 200 OK `{ "settings": [...], "status": { ... } }`; 400 for an unknown or locked setting, or an invalid value. `PLAN_WEBHOOK_URL` must be `http(s)`, `PLAN_WEBHOOK_METHOD` one of `POST`, `PUT`, `PATCH`, `GET`, `PLAN_WEBHOOK_HEADERS` one `Name: value` a line; a `PLAN_WEBHOOK_BODY` that starts with `{` or `[` must be valid JSON once filled, and every placeholder must be known.

```
POST /api/publish/settings/webhook/test
```

Administrators only (issue #218). Calls the plan's webhook, with the saved settings, for a made-up film. **Response:** 200 OK `{ "ok": true, "status": 201, "error": "" }`: `status` is the HTTP status of the answer (`0` without one), `error` why it failed (`HTTP 401`, `no answer in time`, `Set the webhook address first`).

### ListO

```
GET    /api/publish/listo
PUT    /api/publish/listo
DELETE /api/publish/listo
POST   /api/publish/listo/test
POST   /api/publish/listo/send-all
```

The list on [ListO](usage.md#listo) of the user who asks (with an API key, of its user). **Response:** 200 OK `{ "url": "https://list.example.org", "connected": true, "username": "faro", "error": "", "syncedAt": "2026-12-22T09:00:00.000Z", "entries": 23, "sending": false, "unclaimed": 6 }`: `url` is `""` until an administrator sets `LISTO_URL`; `error` why the last sending stopped, or that the address changed; `entries` how many entries of the plan are on the list; `unclaimed` the films and series nobody is known to have added. The token never comes back.

- `PUT` `{ "token": "listo_…" }` connects the list, once ListO says whose the token is: 400 without a token or an address, 502 with why when ListO refuses it or does not answer.
- `DELETE` forgets the token, 200 `{ "ok": true }`; the entries stay on ListO.
- `test` asks ListO again whose the saved token is, and sends what was waiting (400 when not connected, 502 as above).
- `send-all` makes the user's what nobody is known to have added, and sends everything again in the background: `sending` is `true` until it ends.

### Missing

```
GET /api/publish/missing/:kind
```

**Response:** 200 OK:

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

The results of the last check with your choices applied. A unit's `torrents` is how many torrents hold it; the torrents themselves are asked for apart, part by part (below), as they are most of the size (#213). `parts`: each part against the minimum quality (`mine`, `available`, `below`, `banned`, `absent`, and `partial`: the tracker has only some of its seasons, for `series-lists`, or of its episodes, for `series`), `null` for a result of an older check (only `rows`, by quality). A part's `unit` is the `number` of its unit; the choices name a unit by its `id` (the TMDB id of a film or, in `series-lists`, of a series; the number of a season). In `series-lists` a unit, its torrents and its part also have `seasons`: the seasons out, those each torrent holds, those on the tracker in any quality. Once a torrent is accepted for some season, the part and its cells also have `seasonsBy`: `{ "mine": [1], "accepted": [{ "season": 2, "torrent": 7004, "quality": "" }], "others": [], "missing": [3, 4] }`, each season out in one place, in the minimum quality or in that of the row (#266). In `series`, a season with single episodes on the tracker has in its part `episodes`: `{ "mine": [1, 2, 3], "others": [5], "missing": [4, 6] }`, those out so far by who has them, in any quality; its cells in `rows` can be `partial` too (#252). `status: "unverifiable"` with a `note` for what cannot be checked. For `lists` and `series-lists` also `sources` (the lists followed as that kind: `id`, `source`, `path`, `mediatype`, `title`, `url`) and `listsDisabledReason` (`""` with an MDBList key).

```
GET /api/publish/missing/:kind/torrents?group=collection:900100&unit=1
```

The torrents of a part (`unit`: the `number` of its unit). **Response:** 200 OK `{ "versions": [...], "cells": { "<row key>": [...] } }`: every torrent that holds it, best first, and those of each quality row (`id`, `name`, `url`, `quality`, `mine`, `group`, `banned`, for single episodes `part`: `{ "season": 2, "episodes": [5] }`, and in `series-lists` `toAccept`: the seasons accepting it is for); 404 for an unknown group or part.

### Check Now

```
POST /api/publish/missing/check
```

**Body:** `{ "kinds": ["sagas"] }`, or nothing for every kind. **Response:** 202 Accepted `{ "status": { ... } }`; 409 while settings are missing. One check at a time: one asked while another runs follows it.

### Minimum Quality, Banned Groups

```
PUT /api/publish/missing/:kind/prefs
PUT /api/publish/missing/banned-groups
```

**Body (prefs):** `{ "type": "Remux", "resolution": "2160p", "lang": "ITA", "othersCount": false }` (`""` for any). **Body (banned groups):** `{ "groups": ["EXAMPLEBAN"] }`, the whole list, for every kind; letters and digits only. **Response:** 200 OK with what was saved; 400 for an invalid value.

### Choices

```
POST   /api/publish/missing/:kind/marks
DELETE /api/publish/missing/:kind/marks
```

**Body:** `{ "group": "collection:900100", "action": "accept", "quality": "", "unit": 900103, "torrent": 7004 }`. `action`: `hide` (the group, or with `quality` one of its rows), `complete` (the group as it is now), `accept` (a torrent of others for a unit: `unit` and `torrent`; DELETE needs only `unit`, with `torrent` it removes only that one), `ignore` (a unit), `threshold` (a minimum quality of its own, `{ "threshold": { "type": "WEB-DL", "resolution": "2160p", "lang": "ITA" } }`, for the group with `unit: 0` or for a unit). `quality` is the key of a row, `""` for every row. `accept` and `ignore` exclude each other. In `series-lists` a torrent is accepted for the seasons of the series it holds whole and you do not have (#266), in place of those accepted for them before: the `mark` in the response has them in `seasons` (`[{ "season": 2, "torrent": 7004 }]`), and one that holds none answers 400. **Response:** 200 OK `{ "mark": { ... }, "group": { ... } }`, the choice saved (POST only) and the group as it is after it, `null` when it is not among the results; 400 for an invalid one, 404 for an unknown group.

### Lists from MDBList

```
GET    /api/publish/missing/lists/preview?url=…
POST   /api/publish/missing/lists/sources
DELETE /api/publish/missing/lists/sources/:id
```

`preview` reads a list before following it: `{ "path": "user/list-name", "name": "Night shift", "url": "https://mdblist.com/lists/user/list-name", "movies": 9, "shows": 31, "followed": ["movie"] }`, with how many films and series it holds and the kinds it is followed as already. **Body (POST):** `{ "url": "https://mdblist.com/lists/user/list-name", "mediatype": "show", "title": "" }`: `mediatype` is `movie` (a list of films, under `lists`; the default) or `show` (a list of series, under `series-lists`); the title of the list on MDBList when `title` is empty. The list must be public; it is checked at once. The same list can be followed once per kind. **Response:** 201 Created with the list; 400 without an MDBList key, for an address that is not a list or for another `mediatype`, 404 when MDBList does not find it, 409 `This list is already followed as a list of films` (or `of series`) when it is followed already as that kind. DELETE removes the list, its collection and the choices on it: 204 No Content.

### Import from bookrr

```
POST /api/publish/missing/import
```

Administrators only. **Body:** the file bookrr exports (`GET /api/export/plan` there, `format: 1`), up to 64 MB. Its results, choices, lists, minimum qualities and banned groups replace those here, in one transaction; the plan in the same file goes to `POST /api/publish/plan/import`. **Response:** 200 OK `{ "groups": 12, "marks": 30, "lists": 2 }`; 400 for a file that is not bookrr's export, or of another format.

### Plan

```
GET /api/publish/plan
```

**Response:** 200 OK:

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

`status`: `todo`, `doing` (sent to a client), `downloaded` (its .torrent files complete on a client), `done` (your upload is on the tracker, or by hand), `dropped`. Each .torrent is a source .torrent (`GET /api/source-torrents/:hash`); `missing` when it was deleted. For the films still open, `downloads` (read from the enabled clients every minute), `rip` (by the download's name) and `upload` (by the info hash); `merge` is its planned pair (`GET /api/merge/plans`), with `error` when it could not be planned. `best`: the best version found on Prowlarr, `better` when it beats your best on the tracker; `uploads`: yours (read from the tracker every hour, the last ones kept when the tracker does not answer: `tracker.error`); `others`: the qualities others have on the tracker, each once (`["2160p Remux DV HDR ITA ENG"]`, `""` when unknown), from the last check of sagas and lists. `webDl`: the film is made from a WEB-DL (#237); `web`: its upload once arrived, `{ "id", "filename", "status", "progress", "server", "service", "message" }`, `message` why it waits. `dv`: its two WEB-DL versions are joined for Dolby Vision 8.1 (#238), `toJoin` in `web` whether it waits for that, `join` how it goes ([as for the episodes](#plan-the-series)); `PUT` with `{ "dv": true }` sets `webDl` too, 409 when Dyadrr is off. `discDv`: made from a disc, with the Dolby Vision of a WEB-DL (#272); it excludes `webDl` and `dv`, which go off when it is turned on and the other way round. `disc` (`null` without) is where it stands: `{ "base", "dv", "pairId", "join", "output" }`, the two files while they wait (`{ "id", "filename" }`), their [pair](#the-dolby-vision-of-a-web-dl-into-a-disc), `join` as above and the upload of the joined file. `PUT` with `{ "discDv": true }`: 409 when Dyadrr is off; `joinDisabled`, next to `entries`, says why nothing can be joined (`""` when it can).

```
GET    /api/publish/plan/films
GET    /api/publish/plan/lookup?q=900901
POST   /api/publish/plan
POST   /api/publish/plan/bulk
PUT    /api/publish/plan/:id
DELETE /api/publish/plan/:id
POST   /api/publish/plan/:id/search
```

`films`: the TMDB ids of the films in the plan, whatever their status: `{ "tmdbIds": [900101, 900901] }`. `lookup`: a film before adding it, `q` a TMDB id, a themoviedb.org link or an IMDb id (`tt…`): `{ "movie": { "tmdbId": 900901, "title": "Lantern Bay", ... }, "inPlan": null, "best": { ... }, "uploads": [] }`; 400 for a series or a film TMDB does not know. **Body (POST):** `{ "tmdb": "900901", "source": "", "sourceTitle": "", "note": "" }`: 201 Created with the film, 409 when it is there already; a film out already is searched on Prowlarr at once. **Body (bulk):** `{ "tmdbIds": [900101, 900102], "source": "saga", "sourceTitle": "Starfall Collection" }`, 1 to 200: `{ "added": 2, "skipped": 0, "errors": [] }`. **Body (PUT):** `{ "status": "dropped", "note": "", "version": "Extended" }`, each optional; `version` `null` is not chosen, `""` none: it goes to the film's .torrent files, its pair and the uploads made from them. `"webDl": true` makes the film from a WEB-DL, 409 with .torrent files, which it then refuses. DELETE: 204, its .torrent files stay; its pair still waiting in Merge goes. `search`: 202, the film searched on Prowlarr now; 400 without Prowlarr.

```
POST   /api/publish/plan/:id/torrents?position=&name=&label=
PUT    /api/publish/plan/:id/torrents/:position
DELETE /api/publish/plan/:id/torrents/:position
GET    /api/publish/plan/:id/torrents/:position/file
POST   /api/publish/plan/:id/merge
```

POST: the body is the .torrent file (`Content-Type: application/x-bittorrent`, up to 10 MB), kept as a source .torrent; `position` 1 or 2 (the first free one without), `label` its role (`video`, `ITA`; the second one is `ITA` without). A film with two .torrent files has its pair planned in Merge at once (with merging on). **Response:** 201 `{ "position": 1, "infoHash": "…" }`; 409 when the film has two already. **Body (PUT):** `{ "label": "ITA" }`. DELETE unlinks it from the film (the source .torrent stays). `merge`: plans the pair again after an error.

```
GET  /api/publish/plan/clients
PUT  /api/publish/plan/send-defaults
POST /api/publish/plan/:id/send
POST /api/publish/plan/refresh
```

`clients`: the enabled clients with their free space (`free`, bytes, `null` when unknown) and the defaults: `{ "clients": [{ "id": "client123", "name": "qBittorrent", "searchOnly": false, "localRelease": true, "category": "rip", "free": 1979120929996 }], "defaults": { "clientId": "client123", "category": "plan", "tags": ["plan"], "savePath": "", "always": false } }`. **Body (send-defaults):** the defaults, `always` to send to `clientId` without asking. **Body (send):** `{ "clientId": "client123", "positions": [1, 2], "category": "plan", "tags": ["plan"], "savePath": "" }`, each optional (the defaults); a torrent the client has already is only marked as sent. **Response:** `{ "client": "qBittorrent", "results": [{ "position": 1, "name": "…", "ok": true, "already": false, "error": "" }] }`; 400 for a client disabled or search only, 502 when nothing was sent. `refresh`: reads the downloads and asks the worker thread to read your uploads again, 202.

```
GET  /api/publish/plan/:id/discs
POST /api/publish/plan/:id/discs
POST /api/publish/plan/:id/discs/:disc
```

The full discs of the film on Prowlarr: `{ "searching": false, "checkedAt": "…", "error": "", "discs": [{ "id": "1a2b3c4d5e6f7a8b", "title": "…COMPLETE.UHD.BLURAY-EXAMPLE", "indexer": "Indexer One", "url": "…", "size": 94918594560, "seeders": 21, "resolution": "2160p", "quality": "2160p Full Disc", "loadable": true }] }`. POST searches again (202, in the worker thread); POST `/:disc` loads its .torrent on the film, downloaded by the server (`{ "label": "video" }`): 201 as a .torrent loaded, 400 for a magnet only.

```
GET /api/publish/improve
```

Your films on the tracker that exist in a better version: `{ "enabled": true, "search": { ... }, "tracker": { "readAt": "…", "error": "" }, "films": [{ "tmdbId": 901017, "title": "Quiet Meridian", "year": "2017", "mine": "1080p WEB-DL", "resolution": "2160p", "type": "Remux", "indexer": "Indexer One", "seeders": 41, "upload": { "id": 7017, "name": "…", "detailsLink": "…" }, "plan": null, "done": false, "...": "..." }], "counts": { "best": 41, "notFound": 2, "top": 5 } }`.

```
POST /api/publish/plan/import
```

Administrators only. **Body:** the same file of `POST /api/publish/missing/import`, up to 256 MB. The films of the plan are written again (found by their id in bookrr, else by TMDB id), their .torrent files kept as source .torrent files, the pairs bookrr planned in Merge linked again by the plan's id or the hashes of their two files; a film with two files and no pair has it planned now. It can be repeated. **Response:** 200 OK `{ "films": 10, "torrents": 7, "merges": 1, "best": 48, "missingFiles": 0, "toPair": 0 }`: `missingFiles` are .torrent files bookrr no longer had and Wayfinderr does not have either.

### WEB-DL films

The films that arrive ready ([Films from a WEB-DL](usage.md#films-from-a-web-dl)). Their upload has `web`: `{ "title": "Il Faro Spento", "year": 2021, "tmdbId": 900909, "service": "Amazon", "tag": "AMZN", "signs": "" }`, `null` for the others; `tag` is `""` when the service is not in the table, `signs` lists the signs of a disc (`MakeMKV, PGS`), `toJoin` whether it waits to be joined with its other version for Dolby Vision 8.1, `join` how that goes ([as for the episodes](#plan-the-series)), `dv5` `null` or, for one in Dolby Vision profile 5 that waits for an answer (#286), `{ "problem" }`: why its HDR10 version cannot be waited for, `""` when it can. One that waits is `PAUSED`, with the reason in `holdMessage`.

```
POST   /api/uploads/:id/paused/upload
PUT    /api/uploads/:id/web
DELETE /api/uploads/:id/web
POST   /api/uploads/:id/web/join
POST   /api/uploads/:id/web/dv5
POST   /api/publish/web-films/try
```

`paused/upload` sends a paused one to the queue. **Body (PUT):** `{ "service": "Amazon" }`, a name or a tag of the table: 400 otherwise, 404 for an upload that is not a WEB-DL film. `DELETE`: a paused one is not a WEB-DL, it goes on as a rip; 409 when it is not paused. The three answer with the upload. `web/join` tries again two versions that were not joined: 409 when there is nothing to try; `paused/upload` on one of the two sends it alone, and the other is `SKIPPED`. `web/dv5` answers for one in profile 5: `{ "wait": true }` puts the film in the plan when it is not there and turns its join on, `{ "wait": false }` sends it on as it is; 409 when it does not wait for an answer, or with `true` when there is a `problem`. It answers with the upload. `try` (administrators): `{ "template": "…", "services": "Amazon = AMZN", "name": "…" }` reads a file name with settings not saved yet: `{ "film": { "title", "year", "service", "tag", "suffix" }, "error": "" }`.

In the Release API a WEB-DL film has `episode: { "name", "missing", "film": { "service", "services" } }` in its proposal, and takes the whole name in the `name` field of the answers, as the episodes.

### Plan: the series

The WEB-DL episodes of the series ([Series in the Plan](usage.md#series-in-the-plan)).

```
GET /api/publish/series
```

**Response:** 200 OK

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

`state`: `missing` (out, not arrived), `upcoming`, `waiting` (in the folder), `working`, `paused`, `uploaded`, `released` (on the tracker), `skipped`, `failed`, `gone` (its upload was removed from the history); of an episode to be joined for Dolby Vision 8.1 (#238) `half` (one of its two versions is here), `joining` and `unjoined`; `asked` when it is in Dolby Vision profile 5 and its season waits for an answer (#286), which is its `dv`: `true` waits for the HDR10 versions, `false` sends them as they are. `after`: `upload`, `local` or `pause`; on a series `null` is the setting. `method`: `single` or `pack`, the same way; on a season `ownMethod` is its own choice, `chosen` what applies to it and `method` how it goes (`single` also with `pack` chosen, when some of its episodes already went on their own). With `pack`, `waitsFor` has the numbers of the episodes the pack waits for, `listed` whether TMDB said the episodes, `pack` the pack once made: `{ "state", "message", "files", "upload" }`. `found[].tmdb` is `null` when no series, or more than one, has that title. `folder.error` says why no episode arrives, `disabled` why no series can be added.

`dv`: whether the two versions of each episode are joined; on a season `ownDv` is its own choice (`null` as its series). `joinDisabled` says why nothing can be joined, `""` when it can. `join` of an episode is `null` or `{ "status", "phase", "progress", "since", "job", "code", "message", "warnings": [{ "code", "message" }] }`: `status` `JOINING`, `JOINED`, `REFUSED`, `FAILED` or `STOPPED`, `phase` and `since` (when Dyadrr started on it) `null` while it waits for its turn, `job` its last Dyadrr job (for `GET /api/logs?job=` and `GET /api/merge/reports/:job`), `code` Dyadrr's own.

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

- `search`: the series on TMDB with that title.
- `POST /series`: `{ "tmdbId": 900912, "after": null, "method": null, "nameKey": "ilfarospento" }`; `nameKey` is the `key` of a found series, tied to this one from now on. Its files in the folder start. 409 when it is in the plan already.
- `PUT`: `{ "after": "pause", "method": "pack" }`, one or both, for the next episodes; the paused ones follow the new `method`. On a season `{ "method": "single" }`, `null` as its series: 409 for `pack` when some of its episodes already went on their own. `DELETE`: out of the plan, files and uploads stay.
- `dv` (`true`, `false`; on a season `null` too) goes in the same bodies of `POST` and `PUT`: 409 when Dyadrr is off.
- `files/:id/alone`: an episode that waits to be joined goes on without, with its HDR10 file or the only one there is. `files/:id/join`: tries again two that were not joined. Both 409 when there is nothing to do.
- `ignore`: `{ "key": "ilfarospento", "ignored": true }`.
- `files/:id/start`: starts again an episode in state `gone`; 409 when it has an upload.
- `try` (administrators): `{ "template": "…", "services": "Netflix = NF", "name": "…" }` reads a file name with settings not saved yet: `{ "episode": { … }, "error": "" }`.

An episode ready that waits is an upload in status `PAUSED`, with the reason in `holdMessage`: `POST /api/uploads/:id/paused/upload` sends it to the queue, the [local release](#release-api) releases it on this machine. In the Release API an episode has `episode: { "name", "missing" }` in its proposal, and takes the whole name in the `name` field of the answers.

A season pack is one upload: `pack` has its files (`[{ "name", "size", "code", "italian" }]`, `null` for the others), `filename` its name, `remotePath` its folder. In the Release API the preview has the names of the files in `files`, the proposal `episode.files` and, in `episode.others`, the episodes that would give another name. `file`, `media` and `hold` do not take a pack; a pack another one took the place of cannot be retried (409).

## Logs API

```
GET /api/logs?source=wayfinderr,dyadrr-runner,dyadrr-job&level=info&q=&from=&to=&pair=&job=&limit=200&before=
GET /api/logs/info
GET /api/logs/download?<same filters>
```

The log history (see [Deployment](deployment.md#log-history-the-logs-page)): the backend's own log (`wayfinderr`), the Dyadrr runner's (`dyadrr-runner`) and the Dyadrr jobs' (`dyadrr-job`, each `--progress json` event as a line: phases at `info`, progress at `debug`, the end and the outcome Wayfinderr read, with `job`, `pairId`, `command` and the raw `event`). The lines of a job at work are there as Dyadrr writes them.

`GET /api/logs` returns `{ entries, next }`, newest first. Each entry: `id` (stable, orders entries of the same ms), `time` (ISO, UTC), `source`, `level` (`trace` … `fatal`), `msg`, then its structured fields. Filters, all optional: `source` (comma-separated, default all), `level` (the lowest shown, default `trace`), `q` (text in the message or any field, any case), `from` and `to` (a day `YYYY-MM-DD`, UTC, or an ISO time), `pair` (a merge pair's lines: Wayfinderr's about it and its jobs'), `job` (a Dyadrr job id), `limit` (default 200, at most 1000). `next` is null at the end; pass it as `before` for the older page. 400 for an unknown source or level, or a bad date.

`/info`: `retentionDays`, `maxSizeMb`, `usedBytes`, `oldestDay`, `days` (the days kept, newest first) and `sources` (`bytes`, `oldestDay`, `days` of each).

`/download`: the entries matching the filters (at most 100 000), oldest first, as a JSON Lines file; with `from` and `to` the same day, that whole day.

## WebSocket

### Connect

```javascript
const ws = new WebSocket('ws://localhost:3000/ws'); // wss://<domain>/ws behind HTTPS
```

Only on `/ws`, from a page of the same site with a valid session cookie. The upgrade is refused with 404 on another path, 403 for a cross-site page and 401 without a valid session. The server pings every 30 seconds and drops clients that stop answering. With an API key in `X-Api-Key` it works the same for its user. When a user's password changes, they sign out everywhere, or they are disabled or deleted, their open connections are closed with code `4401`; the same happens within 30 seconds when the session expires or every user is deleted with `reset-auth`. A user who must choose a new password first gets 401.

### Events

#### upload-detected
New file detected in watch directory.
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
Upload added to queue.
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
Upload progress update.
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
`{ "type": "released-locally", "uploadId": "upload123" }`: a file not uploaded was moved on a download client's machine instead (local release, see [Release API](#release-api)); the upload is now `COMPLETED` there.

#### upload-completed
Upload finished successfully.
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
Upload failed.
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
A new file held for a merge instead of uploaded (`MERGE_ENABLED`): `kind` is its `holdKind`.
```json
{
  "type": "upload-held",
  "uploadId": "upload123",
  "kind": "TWIN"
}
```

Also sent when a file is held by hand (`POST /api/uploads/:id/hold`) or for a planned pair: `kind` is then `MANUAL` or `PLANNED`.

#### upload-ripped-again
A held file whose film is ripped again (issue #184): sent when its file is deleted for the new rip, and when the new file comes back to it (`{ "type": "upload-ripped-again", "uploadId": "upload123" }`).

#### dv-pairs
A pair of a disc and a WEB-DL changed (`{ "type": "dv-pairs" }`, #272): read `GET /api/merge/dv` again.

#### merge-plan-updated, merge-plan-removed
A planned pair changed (`{ "type": "merge-plan-updated", "planId": "plan123", "status": "PAIRED" }`: a file arrived, the pair was created or could not be), or was removed.

#### upload-merged
An upload became `MERGED`: an input of a verified merge.

#### upload-renamed
An upload's file was renamed when paired for a merge (`{ "type": "upload-renamed", "uploadId": "upload123" }`): its `filepath` and `filename` changed.

#### twin-fetch
The copy of a twin from another machine moved on (`{ "type": "twin-fetch", "uploadId": "upload123", "status": "COPYING", "bytes": "1073741824", "total": "34144990003", "target": "/makemkv-output/film.mkv", "message": null }`), at most once a second; `DONE` once it is in the watch folder, `FAILED` with `message`.

#### merge-pair-updated, merge-pair-progress, merge-pair-removed
A merge pair changed (`{ "type": "merge-pair-updated", "pairId": "pair123", "status": "ELIGIBLE", "ended": true }`; `ended` is true only when an analysis or a merge has just ended, false for any other change, such as a point marked by hand saved, since 0.67.3), its analysis moved on (`{ "type": "merge-pair-progress", "pairId": "pair123", "phase": "checkpoints", "progress": 40, "done": 12, "total": 30 }`), or it was removed.

#### publish-status
The state of the publishing module changed: its settings, or the check of the missing films (started, moved on, ended). `{ "type": "publish-status", "status": { ... } }`, the same as `GET /api/publish`.

#### publish-plan
The release plan changed (a film added or changed, a .torrent loaded, a download complete, an upload of yours on the tracker): `{ "type": "publish-plan" }`; read it again with `GET /api/publish/plan`.

#### publish-series
The series of the plan changed (one added, a file arrived, an episode moved on): `{ "type": "publish-series" }`; read them again with `GET /api/publish/series`.

#### upload-paused
An episode is ready and waits for the user: `{ "type": "upload-paused", "uploadId": "upload123" }`.

#### upload-skipped
Upload skipped (no Italian content).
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
The source torrent of an upload was matched, scheduled, removed, or could not be removed.
```json
{
  "type": "torrent-updated",
  "uploadId": "upload123",
  "torrentStatus": "REMOVED"
}
```

#### release-updated, release-output
An upload's release changed status (`prompt` is set with `NEEDS_INPUT`), or the tracker command printed something (`log`: the whole cleaned output so far, last 64 KB).
```json
{ "type": "release-updated", "uploadId": "upload123", "releaseStatus": "NEEDS_INPUT", "prompt": { "kind": "duplicate", "text": "Press (C) to continue, (S) to SKIP.. (Q) Quit -" } }
{ "type": "release-output", "uploadId": "upload123", "log": "..." }
```

#### client-updated
A client's torrents were paused or resumed for low disk space. `first` is false when torrents started while paused were paused again.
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
Upload stopped by the user.
```json
{
  "type": "upload-cancelled",
  "uploadId": "upload123"
}
```

#### rip-updated, rip-progress
A rip changed (`status` is `DELETED` when it was removed: its download disappeared before finishing), or a running rip or unpacking progressed (`status`: `RIPPING` or `UNPACKING`).
```json
{ "type": "rip-updated", "ripId": "rip123", "status": "RIPPING" }
{ "type": "rip-progress", "ripId": "rip123", "progress": 42, "status": "RIPPING" }
```

## Error Responses

Errors are JSON with a fixed `error` message (auth and security errors also have a `code`). Details of internal errors stay in the backend log.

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

## Status Codes

| Code | Meaning |
|------|---------|
| 200 | Success |
| 201 | Created |
| 204 | No Content |
| 400 | Bad Request |
| 401 | Login required (or account not created yet) |
| 403 | Cross-site request, or wrong setup code |
| 404 | Not Found |
| 409 | Conflict (account already exists, upload busy) |
| 429 | Too many failed attempts |
| 500 | Server Error |
| 502 | Ultra.cc API or SSH unreachable |

## Rate Limiting

Failed logins, wrong setup codes and wrong current passwords (on password change) are limited to 5 per 15 minutes per client. Then the endpoint answers 429 `auth_too_many_attempts` with a `Retry-After` header (seconds) until the oldest failure leaves the window. A success clears the count; a backend restart resets it.

The client is the last address in `X-Forwarded-For`, set by the reverse proxy (see [DEPLOYMENT.md](deployment.md#reverse-proxy-https)). Without a reverse proxy the backend only sees the frontend: clients that send no such header share one count, and a client can send its own, so keep such a setup on the LAN. Other endpoints are not rate limited.

## Pagination

Use `limit` and `offset` query parameters:

```
GET /api/uploads?limit=20&offset=40
```

Returns records 40-59 (20 records per page).

## Examples

### cURL

Log in once and keep the session cookie in a cookie jar (`-c` saves it, `-b` sends it). Use the frontend URL, or the HTTPS address behind a reverse proxy.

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

The cookie jar holds a valid session for 30 days: keep it private, and delete it when done.

### JavaScript/Fetch

From a page served by Wayfinderr itself (same origin: the browser sends the session cookie on its own):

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

## Versioning

No API versioning currently. Future versions may introduce `/api/v2/` etc.
