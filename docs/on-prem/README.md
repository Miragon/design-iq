# On-premise installation

Self-host designIQ, collaborative modeling and architecture with AI, with Docker. One
container runs the Live Host: Hocuspocus document sync (WebSocket), the REST API, the
collaborative web app, and the MCP endpoint for AI clients, all on **one port**.
Releases become pull requests in your own GitHub organization; review + merge stays where it
is today. The platform never executes code from a content repository.

The auth model in one line: **login authenticates, repositories authorize**. Users sign in
at your identity provider (OIDC), and per-(user,repo) write permission is checked through
your own GitHub App's installation token. The server stores zero user tokens
([ADR 0001](../adr/0001-zero-stored-user-tokens.md),
[ADR 0007](../adr/0007-idp-only-login-and-no-auth-mode.md)).

Companion documents:

- [configuration.md](configuration.md): the complete environment reference
- [github-app-setup.md](github-app-setup.md): registering your GitHub App (do this first)
- [idp-quickstart.md](idp-quickstart.md): the login, with a ready-made Keycloak realm and how
  to bring your own identity provider
- [corporate-network.md](corporate-network.md): an egress proxy and an internal CA

## Prerequisites

- A GitHub organization (or GitHub Enterprise) holding your content repositories, each a
  root `designiq.yml` naming the folder its models live in.
- An OIDC identity provider, the one login ([ADR 0007](../adr/0007-idp-only-login-and-no-auth-mode.md)).
  None yet? The compose file ships a Keycloak with a ready realm
  ([idp-quickstart.md](idp-quickstart.md)); evaluating without any login is `LIVE_AUTH=none`.
- Docker with the compose plugin.
- A **public HTTPS URL** for the instance: the OAuth callback and webhook URLs derive from
  `LIVE_PUBLIC_URL`. A localhost evaluation works without one (webhooks simply can't reach
  you; the install-redirect fallback covers repo connection).
- Outbound HTTPS (443) to `github.com` and `api.github.com` (or your GHE hosts) for the
  API and for git clone/fetch/push. No SSH access is needed; all git traffic is HTTPS.
  Behind an egress proxy or with an internal CA, see
  [corporate-network.md](corporate-network.md): one setting each covers the Live Host and git.

## The image

`ghcr.io/miragon/designiq-live-host`, multi-arch (linux/amd64 + linux/arm64), built from
[`apps/live-host/Dockerfile`](https://github.com/Miragon/design-iq/blob/main/apps/live-host/Dockerfile) by the release workflow
(see [ADR 0004](../adr/0004-open-source-split.md) for the artifact flow: the same image
serves on-prem installs and Miragon's hosted cells).

| Tag              | Meaning                                        |
| ---------------- | ---------------------------------------------- |
| `latest`         | latest release; pin `vX.Y.Z` for production    |
| `vX.Y.Z`         | a specific release                             |
| `sha-<full-sha>` | a release's commit (full sha, for pin-mapping) |

Every push to `main` is built into a package of its own,
`ghcr.io/miragon/designiq-live-host-edge` (`edge` for the newest, `sha-<full-sha>` for each
commit): what pushes it cannot write a release.

The compose file takes the tag from `DESIGNIQ_VERSION` in `.env` (default `latest`).

Container facts: listens on `PORT=8080`, state under `LIVE_DATA_DIR=/data` (mount a
volume there), ships `git` + CA certificates for cloning connected repos. It runs as the
unprivileged user **`1000:1000`** (uid:gid, the base image's `node`), set by number so
Kubernetes' `runAsNonRoot` accepts it. `/data` must belong to that user:

- A **named volume** (`-v designiq-data:/data`) takes its owner from the image the first
  time it is mounted. Nothing to do.
- A **bind mount** on Linux (`./data:/data` in the compose file) belongs to whoever created
  the directory, and to root when Docker creates it. Create it and hand it over before the
  first start: `mkdir -p data && sudo chown 1000:1000 data`. Docker Desktop on macOS maps
  the owner of a bind mount itself. Nothing to do.
- In **Kubernetes**, `securityContext.fsGroup: 1000` makes the volume writable, a fresh one
  and one an older image wrote, on volume types that support `fsGroup`.

When the Live Host cannot write `/data`, it does not start: it names the path, the uid:gid
it runs as and the command that fixes it. On Linux, a content checkout you bind-mount
(`LIVE_HOST_CONTENT_DIR`) must be writable for `1000:1000` as well; Docker Desktop on macOS
needs nothing. git works in the clones and the checkout whoever owns them.

## Quickstart (compose)

1. Register your GitHub App: [github-app-setup.md](github-app-setup.md). You come back
   with an app id, slug, private key, and webhook secret.
2. Decide on the identity provider ([idp-quickstart.md](idp-quickstart.md)): the shipped
   Keycloak (a compose profile, its `LIVE_OIDC_*` values are in `.env.example`) or your
   own, via the `LIVE_OIDC_*` block in
   [configuration.md](configuration.md#oidc-token-auth-mcp--headless--browser-sso).
   Evaluating without an IdP: `LIVE_AUTH=none`, see the operating modes below.
3. Configure, then start (the Live Host refuses to boot without its login configured,
   so write `.env` before the first `up`; `--profile keycloak` adds the shipped Keycloak):

   ```bash
   cd deploy
   cp .env.example .env        # fill in LIVE_PUBLIC_URL + the GitHub App values
   mkdir -p data && sudo chown 1000:1000 data   # Linux only: ./data belongs to the Live Host's user
   docker compose up -d
   ```

   The compose file is [`deploy/docker-compose.yml`](https://github.com/Miragon/design-iq/blob/main/deploy/docker-compose.yml); the
   annotated env template is [`deploy/.env.example`](https://github.com/Miragon/design-iq/blob/main/deploy/.env.example). It sets
   `stop_grace_period: 30s` so the graceful-shutdown flush (`LIVE_SHUTDOWN_MS`, 25 s) can
   persist debounced write-throughs before the container is killed. Keep that headroom if
   you write your own unit files.

4. Put your reverse proxy in front (below), open `https://<your-host>`, sign in at your
   identity provider, connect repositories via GitHub's install picker. Done.

Plain `docker run` works too:

```bash
docker run -d --name designiq -p 8080:8080 -v designiq-data:/data \
  --env-file .env --stop-timeout 30 ghcr.io/miragon/designiq-live-host:latest
```

## Operating modes

The server wires itself from the credentials it finds ([configuration.md](configuration.md)
has every variable):

| Mode                                | Credentials                          | What you get                                                                                                                                                                                                                                                                                                               |
| ----------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No auth (`LIVE_AUTH=none`)          | none                                 | Serves a locally mounted content checkout (`LIVE_HOST_CONTENT_DIR`), or with App credentials the App's repositories, to everyone as the local principal (`LIVE_LOCAL_USER`). Local evaluation / trusted single-team network only: no login, no authorization ([ADR 0007](../adr/0007-idp-only-login-and-no-auth-mode.md)). |
| **OIDC + GitHub App** (recommended) | `LIVE_OIDC_*` + App id + private key | Installation enumeration = multi-repo overview, per-(user,repo) authorization via installation tokens, bot-authored release PRs ([ADR 0001](../adr/0001-zero-stored-user-tokens.md)), direct webhooks.                                                                                                                     |

Run on-prem in **OIDC + GitHub App mode**: `oidc` refuses to start without both. There is also a cell mode (extra `TENANT_*`/`CELL_*`
variables) used by Miragon's hosted multi-tenant operation
([ADR 0002](../adr/0002-multi-tenant-cell-architecture.md)). Leave all of those unset;
the server then runs standalone.

## AI clients (MCP)

The same container serves an MCP endpoint at `POST /mcp`: agents read and edit the live
models under the same per-(user,repo) authorization as the web app:

```bash
claude mcp add --transport http designiq https://<your-host>/mcp \
  --header "Authorization: Bearer <token>"
```

The token: in production, an OIDC access token from your identity provider. Set the
`LIVE_OIDC_*` variables
([configuration.md](configuration.md#oidc-token-auth-mcp--headless--browser-sso)); a
`LIVE_AUTH=none` host needs no token at all (drop the header). Set `LIVE_MCP_READONLY=1`
to serve the read tools only, `LIVE_MCP_BPMN_EDIT=1` to add the semantic BPMN tools (ADR 0009).
Tool list and semantics: [docs/mcp-integration.md](../mcp-integration.md).

## Reverse proxy / TLS

One port carries plain HTTP **and** the WebSocket upgrade (Hocuspocus rides the same
server). A proxy that doesn't pass the upgrade through is the #1 misconfiguration: the app
loads, but documents never sync.

Caddy, where upgrade pass-through is automatic:

```
design.example.com {
    reverse_proxy localhost:8080
}
```

nginx, which needs HTTP/1.1 and the Upgrade/Connection headers explicitly:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name design.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location / {
        proxy_pass http://localhost:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_read_timeout 1h;   # long-lived WebSocket connections
    }
}
```

`LIVE_PUBLIC_URL` must be the public HTTPS URL: session cookies are only marked `Secure`
when it starts with `https`, and OAuth callback + webhook URLs derive from it.

### Connection limits behind a proxy

The Live Host caps WebSocket connections: 400 in all (`LIVE_MAX_WS`), and per network
address until a connection signs in (`LIVE_MAX_WS_PER_IP`, 40). Once signed in, a
connection counts against its user instead (`LIVE_MAX_WS_PER_USER`, 40). A whole office
behind one proxy, NAT or VDI address therefore works: only connections that have not signed
in yet share the address's 40. A browser tab with a board open holds two connections. Under
`LIVE_AUTH=none` every connection counts per address throughout: behind a proxy, set
`LIVE_TRUSTED_PROXIES` below or raise `LIVE_MAX_WS_PER_IP`.

To count those per client rather than per proxy, tell the Live Host which peers are your
proxies. From them it reads the client from `X-Forwarded-For`, and it ignores the header from
anyone else:

```bash
# .env: the proxy's own address, as the Live Host sees it
LIVE_TRUSTED_PROXIES=172.18.0.2
```

- **Name only the proxies' own addresses.** Every address in `X-Forwarded-For` that falls
  in the trusted list is read as a proxy, so a range that also holds clients (your office
  network, `private`) lets a client in it put any address in front of its own. A range or
  `private` is safe only behind a proxy that replaces the header instead of appending to it.
- **Caddy** replaces `X-Forwarded-For` with the address it saw. With the compose file's Caddy
  service, the Live Host sees it on the Docker network: `LIVE_TRUSTED_PROXIES=private` works.
  Drop the live-host `ports:` mapping then, so nothing but Caddy reaches the port.
- **nginx** replaces it with the `X-Forwarded-For $remote_addr` line in the `location` block
  above. When nginx runs on the Docker host and reaches a published port, the Live Host sees
  the Docker bridge gateway (`172.17.0.1` for `docker run`, the compose network's `.1`) and
  not `127.0.0.1`. Trust that address, and publish the port on the loopback only
  (`"127.0.0.1:8301:8080"`), so no other machine reaches it past nginx.
- Behind several proxies (a load balancer in front of nginx), list each of their addresses.
- `LIVE_TRUSTED_PROXIES` takes addresses, ranges (`10.0.0.0/8`) and the words `loopback`,
  `private` and `all`. The log's first `ws client address:` line shows the address the Live
  Host counted and the peer it came from, so you can check the setting.
- Coming from the advice to set `Fly-Client-IP` at the proxy: name the proxy in
  `LIVE_TRUSTED_PROXIES` and either replace `X-Forwarded-For` as above or keep your
  `Fly-Client-IP` line and set `LIVE_CLIENT_IP_HEADER=fly-client-ip`.

A connection refused at a cap is told so: the editor shows "Too many connections,
retrying…" and keeps trying, and the log names the cap, the address and the peer.

## Data & backup

Everything lives under `/data`:

| Path                                  | What                                                                                                                                                             | Backup?                          |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `/data/live.db` (with `-wal`, `-shm`) | SQLite: **live document lineages** (unreleased edits, the crown jewels), sessions, repo registry, token cache                                                    | **Yes**                          |
| `/data/workspaces/<owner>/<repo>`     | git checkouts of connected repos: models created, moved, duplicated or deleted since the last release, and the conflict, release and rename lists in each `.git` | **Yes**, together with `live.db` |

No read or write of the Live Host follows a link a content repository holds out of its
checkout or into its `.git`: a models folder that is such a link lists no models (the
validator fails on it, `content/models-folder-link`), a linked folder below it is not
entered and a linked file is no model, and a model's files are checked before every
read, write, move and delete. A link inside the checkout, to another folder or image of the
same repository, works as before.

`live.db` runs in write-ahead-log mode: a copy of `live.db` alone, without `live.db-wal`,
misses the latest changes. Two ways to back up while the Live Host runs:

- **A snapshot of the whole volume** (LVM, ZFS, a cloud disk snapshot) catches `live.db`, its
  `-wal` and `-shm` files and the workspaces at one moment.
- **A copy from inside the container** (the image has no `sqlite3`):

  ```bash
  docker compose exec live-host mkdir -p /data/backups
  docker compose exec live-host tar -C /data -cf /data/backups/workspaces.tar workspaces
  docker compose exec live-host node apps/live-host/src/tools/backup.ts /data/backups/live.db
  docker compose exec live-host sh -c 'cd /data/backups && sha256sum live.db workspaces.tar > SHA256SUMS'
  docker compose cp live-host:/data/backups/. ./backups/
  docker compose exec live-host rm -r /data/backups
  ```

  The archive comes first and the copy of `live.db` second, so no lineage in the copy is
  older than its file in the archive: an edit stored between the two is in the copy,
  and after a restore it goes on from there. The other way round, the copy's older lineage
  would be written over the archive's newer file. `backup.ts` writes a consistent copy with
  one `VACUUM INTO` that blocks no edit. The copy is self-contained: it has no `-wal` file of
  its own. Without an argument it writes `/data/backups/live-<timestamp>.db`; it never writes
  over a file that is already there, so the last two lines take the files off the volume (to
  `./backups` next to the compose file) and clear the folder for the next run. `SHA256SUMS`
  holds the checksums of both files as the container wrote them; the restore checks them
  before it removes anything, since a file cut short on its way (an interrupted copy, a full
  disk) still unpacks or copies without an error.

Restore the way you backed up. The two ways differ in the `-wal` file, and mixing them loses
edits.

**From a volume snapshot:** stop the container (`docker compose stop live-host`), roll the
volume back to the snapshot or restore its files exactly as they were taken: `live.db`,
`live.db-wal`, `live.db-shm` and `workspaces` together. Delete none of them. The `-wal` file
holds every edit stored since SQLite last folded it into `live.db`, which can be hours of
work; SQLite replays it when the Live Host opens `live.db`. Without it the older
lineages come back and are written over the newer files the snapshot holds. Then start the
container (`docker compose up -d live-host`).

**From a copy made with `backup.ts`:** with the Live Host stopped, put the copy in the place
of the current `live.db` and replace the workspaces with the archive taken with it. The
`-wal` and `-shm` files of the current `live.db` go just before the copy takes its place:
left next to it, the old `-wal` file would be replayed into it. All steps run in the image,
in a one-off container that sees the backup folder (run it next to the compose file, where
`./backups` is):

```bash
docker compose stop live-host
docker compose run --rm --no-deps -v "$PWD/backups:/restore:ro" live-host sh -euc '
  test -f /restore/live.db
  (cd /restore && sha256sum --check --ignore-missing --quiet SHA256SUMS)
  rm -rf /data/restoring
  mkdir -p /data/restoring/workspaces
  tar -C /data/restoring -xf /restore/workspaces.tar
  cp /restore/live.db /data/restoring/live.db
  rm -f /data/live.db-wal /data/live.db-shm
  mv /data/restoring/live.db /data/live.db
  rm -rf /data/workspaces
  mv /data/restoring/workspaces /data/workspaces
  rmdir /data/restoring
'
docker compose up -d live-host
```

Everything that reads the backup (the checks, the unpacking, the copy) runs before anything
of the current state is removed: a backup that is not there, cannot be read or differs from
its checksums stops the script with the current `live.db`, its `-wal` file and the
workspaces untouched. The checksums matter because GNU tar unpacks an archive cut off between
two files without an error, and a `live.db` cut short copies like a whole one. Without the
archive of the same run, leave out the `tar` line: the workspaces are then replaced by an
empty folder, since a `live.db` copy next to newer workspaces resumes its older lineages and
writes them over the newer files. Either way, lineages, sessions and the registry come back.

**A repository without a checkout** (restored without the archive as above, or a checkout
someone deleted) is cloned afresh at its next use, and what `live.db` holds of it meets the
new checkout:

- A text the default branch already has at that path, while it still has the file (a model
  that was only opened or read, or one released and merged), is no unreleased edit: the file
  stays as the default branch has it, and the next open takes that version in. An unreleased
  change back to an older version reads the same and is taken in too; that version stays in
  the file's history.
- Every other edit goes back into its file, and the file lands on the **conflict list**
  first: the release refuses it until someone keeps main's version or the workspace's. This
  includes a model the default branch deleted or renamed since: it comes back flagged, since
  it may have been re-created on purpose, and keeping main's version removes it again.
- A model the default branch never had at that path goes back as a new file, unflagged: no
  change of the default branch can be lost there.
- A model the new checkout keeps out (no usable `designiq.yml`, outside its models folder,
  behind a symbolic link) is not written: the log names it, its lineage stays in `live.db`,
  and it is tried again after every fetch, so the commit that lets it in brings it back as
  above, never unflagged over a newer file.

Nothing is overwritten in silence in either direction. A restore the Live Host could not
finish (it stopped in the middle, or a file could not be written) runs again at its next use
of the repository, and the log names what it could not restore yet.

Released state is safe in GitHub regardless; only unreleased live edits depend on
`live.db` and the workspaces. Frequent, small releases keep that exposure short.

**Discarded edits are kept.** "Load latest" on a repository page resets its checkout onto
the default branch and discards every unreleased change; the dialog lists the files first,
and the host refuses when more would go than the person was shown. Before the reset it
commits what the checkout held, new files included, to a ref of its own in that
checkout's `.git`, which no fetch, release or push touches:

```bash
docker compose exec live-host git -C /data/workspaces/<owner>/<repo> for-each-ref refs/designiq/discarded
docker compose exec live-host git -C /data/workspaces/<owner>/<repo> show <ref>:processes/order.bpmn
```

The commit names who discarded it. To bring a file back, open it in the editor and paste
the old text into its source view, or restore it on a branch and release that. The refs
stay until someone deletes them (`git update-ref -d <ref>`); a fresh clone of the
repository (a lost checkout) starts without them.

**Per-user rows.** Besides the session, `live.db` keeps two non-credential tables per person
(ADR 0001 as amended): `favorites` (the repositories someone marked as favorites) and
`repo_visits` (the repositories they opened last, at most 20, none older than 90 days). Both
are keyed `<provider>:<login>` in lower case, such as `oidc:petra` for an IdP login. Deleting one
person's rows (e.g. on a data-subject request):

```bash
docker compose exec live-host node apps/live-host/src/tools/forget-user.ts oidc:petra
```

It deletes the person's favorites, recently opened repositories, stored access answers and
sessions (they are signed out). Their edits stay: they are part of the models, attributed in git.

`access_answers` keeps, per person and repository, the provider's last answer to "may write"
with its time. It is read only when the provider cannot answer (an outage, a rate limit) and
no fresher answer is in memory, and only if it is at most a day old: a restart during a GitHub
outage then does not lock everyone out.

`repo_activity` holds when each repository last changed (a live edit, its default branch),
the same for everyone, no personal data. With `LIVE_AUTH=none` every request is the one local
principal, so favorites and recently opened repositories are **shared host-wide**
(`local:<login>`).

## Upgrades

```bash
docker compose pull && docker compose up -d
```

Pull the new tag and recreate. SIGTERM triggers the graceful flush, `/data` carries the
state across. Releases are semver-tagged; breaking changes (env, data layout) are called
out in the release notes. For production, pin `vX.Y.Z` and move deliberately. Coming from
4.x: [upgrading-to-5.md](../upgrading-to-5.md). The image name changed with the rename to
designIQ, so `pull` alone does not reach 5.0.

**Coming from 5.13.3 or older:** those images ran as root, so the volume or Linux bind
mount they wrote belongs to root, and the Live Host, which now runs as `1000:1000`, refuses
to start on it. Hand the data directory over once, with the Live Host stopped:

```bash
docker compose pull
docker compose stop live-host
docker compose run --rm --user root live-host chown -R 1000:1000 /data
docker compose up -d
```

With plain Docker, run the same `chown` against your volume:
`docker run --rm --user root -v designiq-data:/data ghcr.io/miragon/designiq-live-host:<tag> chown -R 1000:1000 /data`.
In Kubernetes, `fsGroup: 1000` hands the volume over on volume types that support it;
on any other, run the same `chown` once as root, in a one-off Job or an init container.
A bind mount under Docker Desktop on macOS needs nothing. A `LIVE_AUTH=none` host
without `LIVE_LOCAL_USER` now acts as `node` instead of `root`; set `LIVE_LOCAL_USER=root`
to keep the favorites and recently opened repositories it saved as `local:root`.

**Coming from 5.17 or older:** proxy variables in the container's environment
(`HTTPS_PROXY`, `HTTP_PROXY`, also those Docker adds from its own proxy configuration) now
route the Live Host's own requests too, not only git's. Put the identity provider
(`keycloak` with the shipped compose file), `localhost` and `127.0.0.1` on `NO_PROXY`
first ([corporate-network.md](corporate-network.md)). A host with a GitHub App and no
`GITHUB_REPO` no longer lists `Miragon/design-iq`. The connection limits no longer read a
`Fly-Client-IP` header your proxy sets: name the proxy in `LIVE_TRUSTED_PROXIES` instead
([Connection limits behind a proxy](#connection-limits-behind-a-proxy)).

## Health

`GET /healthz`: liveness plus a deep check: SQLite writability and disk headroom (<5 %
free = degraded). `200` with `status: "ok"`, or `503` with `status: "degraded"`:

```json
{ "status": "ok", "tenant": null, "liveDocs": 3, "sqlite": "ok", "diskFreeMb": 51234, "diskUsedPct": 37 }
```

`sqlite` is `ok` when a test write to `live.db` went through, else SQLite's error, such as
`attempt to write a readonly database`.

`stores` appears, with `degraded`, while a document could not be stored: `live.db` refused
its history, its file could not be written (a permission, a full disk), or it grew past
`LIVE_MAX_DOC_BYTES`. Each entry names the document, the reason, since when, and whether
`live.db` has the change (`inLiveDb`). A REST or MCP save into such a document answers `503`
instead of claiming success.

While its store fails, the Live Host keeps the document loaded, also after everyone has
left it, and stores it again after 2 s, then at growing intervals up to every 30 s, until a
store works; then the entry goes. What is kept until then:

- `inLiveDb: true` (only the file refused it): `live.db` has the change and a restart keeps
  it, but the file, and so a release, lacks it until a store works (after a restart: with
  the document's next edit).
- `inLiveDb: false` (`live.db` refused it, or the size limit): the change is only in the
  host's memory. A crash or a kill loses it.

On a stop (`SIGTERM`, `SIGINT`, `SIGHUP`) the host stores each such document once more and
gives up on those that still fail, each named in the log (`shutdown: gave up on <document>`)
and again in the closing line (`flush complete ..., except N document(s) given up`). A
change that was only in memory is then lost. Free the disk or fix the permission before
you restart, and watch for the entry to clear.

```json
{
  "status": "degraded",
  "stores": [
    {
      "room": "acme/processes/processes/order.bpmn",
      "reason": "the file refused it: EACCES",
      "since": "2026-11-28T09:12:44.000Z",
      "inLiveDb": true
    }
  ]
}
```

A document nobody changed since it was opened or last stored is no failure: a read of a
model over `LIVE_MAX_DOC_BYTES`, or one while `live.db` is briefly locked, keeps nothing
loaded, since `live.db` or the file already holds what it says.

The log has one line when a document's store starts failing
(`not stored: <document>: <reason>`), one when the reason changes, one an hour while it goes on (`still not stored`)
and one when a store works again (`stored again`). The editors in the document see "Not
saved" (or "Not written to file" when only the file refused it) instead of "Live". While the
change is in the host's memory only, the browser asks before such a tab is closed: the tab
holds the change too, and brings it back after a restart that lost it. VS Code shows a
warning.

A document kept loaded with nobody in it does not block "Load latest": the reset discards
its change with the other unreleased changes, and the repository page lists it among them
before it asks. A conflict's "use main's version" retires such a document the same way.

A document's file is written only when its text changed, and in one step (a temp file
beside it, `.designiq-<uuid>.tmp`, renamed over it), so git, a release or the validator
never read it half written. A temp file a killed host left behind is removed when the
restarted host first uses that repository, and is never listed as a change.

Standalone (on-prem) the full detail is public: a single-tenant box has nothing to gate.
Only in cell mode is the detail reduced to `{ "status": ... }` unless the poller presents
the cell secret as a bearer token. Point your monitoring at the status code.
