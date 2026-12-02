# Identity provider quickstart: Keycloak

The Live Host has **one login: your OIDC identity provider**
([ADR 0007](../adr/0007-idp-only-login-and-no-auth-mode.md)). This page gets you a working
one in minutes: Keycloak, shipped as a compose profile with a realm that already carries
everything the Live Host needs. Evaluate with it as is, on one computer; for production keep
the realm (`realm-designiq.json`, not the demo users of `designiq-users-0.json`) and run
Keycloak the way you run Keycloak (real database, TLS, `start` instead of `start-dev`).
Microsoft Entra ID instead: [entra-id.md](entra-id.md).

Evaluating without any login at all? That is `LIVE_AUTH=none`
([operating modes](./#operating-modes)), no IdP involved.

## What the realm carries

`deploy/keycloak/realm-designiq.json`, imported on Keycloak's first start:

| Item                                     | What / why                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| realm `designiq`                         | one realm for the platform; self-registration off                                                                                                                                                                                                                                                                                                                         |
| client `designiq-web`                    | the browser login: public client, PKCE S256, redirect `http://localhost:8301/auth/oidc/callback`                                                                                                                                                                                                                                                                          |
| client `designiq-mcp`                    | MCP clients: public client, PKCE S256, redirect `http://localhost:8765/callback` (Claude Code: `--client-id designiq-mcp --callback-port 8765`)                                                                                                                                                                                                                           |
| four protocol mappers on each client     | **audience**: a fixed `aud: designiq` (Keycloak does not honor RFC 8707 resource indicators, so the Live Host is told the fixed value: `LIVE_OIDC_AUDIENCE=designiq`); **`github_login`**, **`gitlab_username`** and **`gitlab_user_id`**: the user attributes as claims in the access token (`LIVE_OIDC_LOGIN_CLAIM`'s default, the GitLab username, the GitLab user id) |
| user profile attribute `github_login`    | declared, **editable by admins only**: the claim decides which repositories a person may write, so the person must never be able to set it (the Live Host refuses tokens without it, and never falls back to `preferred_username`). Letters, digits, `.`, `_` and `-`, so a GitLab username fits too                                                                      |
| user profile attribute `gitlab_username` | the same for the GitLab username: `LIVE_OIDC_LOGIN_CLAIM=gitlab_username` on a host that connects only a GitLab, `LIVE_OIDC_GITLAB_LOGIN_CLAIM=gitlab_username` on one with a GitHub App beside it ([The GitLab username](#the-gitlab-username))                                                                                                                          |
| user profile attribute `gitlab_user_id`  | the same for the numeric GitLab user id, digits only: `LIVE_OIDC_GITLAB_ID_CLAIM=gitlab_user_id`, the recommended way, which a rename in GitLab does not change ([The GitLab user id](#the-gitlab-user-id))                                                                                                                                                               |
| identity provider `github` (disabled)    | the production path: GitHub as the login method behind Keycloak, with a mapper that copies the verified GitHub `login` into `github_login` at every sign-in (sync mode FORCE). Enable it with your own GitHub OAuth App, see below                                                                                                                                        |
| brute force detection                    | on, with Keycloak's defaults: an account is locked for a while after repeated failed logins                                                                                                                                                                                                                                                                               |

Next to it, `deploy/keycloak/designiq-users-0.json` holds the two demo users, which the
compose profile imports as well: `petra`/`petra` carries `github_login = petra`, `nobody`/`nobody`
carries no claim and is refused fail-closed. Their passwords are published here and petra
claims a GitHub login that may be someone's, so they live in a file of their own: a Keycloak
you keep never gets them. `KEYCLOAK_DEMO_USERS=0` in `.env`, before the first start, leaves
them out.

## 1. Start Keycloak

```bash
cd deploy
cp -n .env.example .env     # unless you have one: it pins the release to run (DESIGNIQ_VERSION), step 2 fills in the rest
# set KEYCLOAK_ADMIN_PASSWORD in .env to a password of yours (openssl rand -base64 18 makes one)
docker compose --profile keycloak up -d keycloak
```

Admin console: `http://localhost:8080`, user `admin` (or `KEYCLOAK_ADMIN`) with the
`KEYCLOAK_ADMIN_PASSWORD` from `.env`; without one the container refuses to start and says so
in its log. Keycloak listens on `127.0.0.1` only: Docker would publish a port past host
firewalls such as ufw, and the Live Host reaches Keycloak over the compose network anyway.
The realm and the demo users (unless `KEYCLOAK_DEMO_USERS=0`) are imported on the first start.
Keycloak keeps its database in the volume `keycloak-data`, so users and changes made in the
console survive a recreate of the container (an upgrade, a changed `.env`); a
`docker compose --profile keycloak down -v` deletes it and the next start imports a fresh realm
([Keep what you set up](#keep-what-you-set-up)). A quickstart set up before 5.0 has other
realm, client and audience names: see [upgrading-to-5.md](../upgrading-to-5.md#keycloak-quickstart).

## 2. Point the Live Host at it

`oidc` mode needs the IdP **and** a git connection: per-repo authorization runs on the
platform's credential at the git host, an identity alone can write nothing. Register a GitHub
App ([github-app-setup.md](github-app-setup.md)) or connect a GitLab
([gitlab-setup.md](gitlab-setup.md)) first; to try the login without either, run the stub
provider the E2E uses (see "Verified" below).

From source, host on your machine, Keycloak in Docker:

```bash
LIVE_OIDC_ISSUER=http://localhost:8080/realms/designiq \
LIVE_OIDC_JWKS_URL=http://localhost:8080/realms/designiq/protocol/openid-connect/certs \
LIVE_OIDC_AUDIENCE=designiq \
LIVE_OIDC_CLIENT_ID=designiq-web \
LIVE_OIDC_LOGIN_LABEL=Keycloak \
pnpm live-host            # plus GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY_FILE / GITHUB_APP_SLUG, or GITLAB_URL / GITLAB_TOKEN
```

Both in containers: fill in `deploy/.env`: `LIVE_PUBLIC_URL=http://localhost:8301`
(the realm's redirect URI is exactly that; the template's `https://design.example.com`
placeholder would be refused by Keycloak), the GitHub App or GitLab values, and the OIDC block from
`.env.example` uncommented as is. On Linux, also create `deploy/data` for the Live Host's
user before the first start (`mkdir -p data && sudo chown 1000:1000 data && sudo chmod 700 data`, see
[the image](./#the-image)). Then run `docker compose --profile keycloak up -d`. The
block differs from the source-run values in one respect: the Live Host reaches Keycloak
over the compose network, so JWKS and the token endpoint go via `http://keycloak:8080`
(`LIVE_OIDC_JWKS_URL`, `LIVE_OIDC_TOKEN_URL`), while the issuer and the authorize URL
(`LIVE_OIDC_AUTHORIZE_URL`) stay what the browser sees. `KC_HOSTNAME` is pinned in the
compose file so a token minted over the container network carries the same issuer.

## 3. Sign in

Open `http://localhost:8301` → **Sign in with Keycloak** → `petra` / `petra`. The overview
lists the repositories `petra` may write, as decided by your GitHub App, so for real
repositories set `github_login` on your own Keycloak user to your real GitHub login
(admin console → Users → the user → Attributes; only admins can). With a GitLab, set
`gitlab_username` to your GitLab username instead (and `LIVE_OIDC_LOGIN_CLAIM=gitlab_username`
on a host with GitLab only): the overview lists the projects where you have Developer or more.

Try `nobody` / `nobody`: Keycloak signs them in, the Live Host refuses the callback with
`auth/missing-claim`: a person without a verified git-provider login gets no session.

**Logout**, run from source as above, ends the designIQ session, not Keycloak's: **Sign in
with Keycloak** right after asks for no password. On a shared device, set
`LIVE_OIDC_LOGOUT=idp`: the Logout then goes on to Keycloak's sign-out (one confirmation)
and back. In containers, the `.env.example` block of step 2 sets it already, with
`LIVE_OIDC_LOGOUT_URL=http://localhost:8080/realms/designiq/protocol/openid-connect/logout`
(the Live Host cannot read the discovery document at the browser's address): there Logout
ends Keycloak's session too. Comment both lines out for a Logout that leaves it
([Sign-out](configuration.md#sign-out-session-end-and-revoked-access)).

## 4. Connect an MCP client

```bash
claude mcp add --transport http designiq http://localhost:8301/mcp \
  --client-id designiq-mcp --callback-port 8765
```

The client hits `/mcp` → 401 + `WWW-Authenticate` → reads the protected-resource metadata
→ discovers Keycloak → runs the code+PKCE flow on the pre-registered `designiq-mcp` client →
presents an access token with `aud: designiq` and `github_login`. With
`LIVE_MCP_CLIENT_ID=designiq-mcp` and `LIVE_MCP_CALLBACK_PORT=8765` on the Live Host (both in the
`.env.example` block of step 2), the **Connect an AI client** dialog of the start page hands
people exactly this command. Other clients and their
redirect URIs: [extending/mcp-idp-setup.md](../extending/mcp-idp-setup.md#client-registration-without-dcr-pre-registration).
Register each client's callback on `designiq-mcp` (or one client per surface). What to tell
the people who connect their AI client: [Connect an AI client](../mcp-integration.md#connect-an-ai-client).

## 5. Your real users: GitHub as the login behind Keycloak

The demo users are local accounts with an admin-set attribute. For real people, make GitHub
the login method so the claim is populated by GitHub itself:

1. Create a GitHub **OAuth App** (org → Settings → Developer settings → OAuth Apps) with the
   authorization callback `http://localhost:8080/realms/designiq/broker/github/endpoint`
   (Keycloak's broker endpoint; your Keycloak URL in production).
2. Admin console → Identity providers → **GitHub**: paste client id + secret, enable.
3. The mapper _github_login from the GitHub profile_ is already there: at every sign-in it
   writes the verified GitHub `login` into the attribute (sync mode FORCE: a renamed
   GitHub account updates on the next login).
4. Optionally remove the username/password form from the browser flow (Authentication →
   browser) so GitHub is the **only** way in, the identity contract the Live Host assumes
   ([ADR 0005](../adr/0005-in-process-mcp-and-oidc-resource-server.md)).

This path is configuration; the automated verification below covers the local users
(it has no GitHub credentials).

## The GitLab username

With a GitLab, the token must carry each person's **GitLab username**, from a source the person
cannot edit: the realm's admin-only attribute `gitlab_username`, mapped into the token by both
clients. Name it in the Live Host: `LIVE_OIDC_LOGIN_CLAIM=gitlab_username` when the host
connects only a GitLab, `LIVE_OIDC_GITLAB_LOGIN_CLAIM=gitlab_username` when a GitHub App is
connected beside it ([gitlab-setup.md](gitlab-setup.md#6-who-each-person-is-on-gitlab-a-claim)).
The recommended claim on GitLab is the person's numeric GitLab user id instead
([The GitLab user id](#the-gitlab-user-id)). Ways to fill the username attribute:

- **By hand**, per person: admin console → Users → the user → Attributes → `gitlab_username`.
  Fine for a pilot of a few dozen people.
- **From your directory.** When Keycloak federates the LDAP or Active Directory that GitLab
  signs people in with: User federation → your provider → Mappers → Add mapper, type
  _user-attribute-ldap-mapper_, LDAP attribute = the one GitLab takes its usernames from (`uid`
  of the `ldap_servers` block in `gitlab.rb`, often `sAMAccountName` or `uid`), user model
  attribute `gitlab_username`, _Read only_ on. Keycloak then writes it at every sign-in.
- **From GitLab itself**, when people sign in at GitLab with its own passwords: an identity
  provider of type _OpenID Connect v1.0_ at your GitLab (an application in GitLab's Admin area
  with the scopes `openid` and `profile`, its callback
  `<Keycloak URL>/realms/designiq/broker/<alias>/endpoint`), with a mapper _Attribute
  Importer_ from the claim `nickname` (GitLab's username) to `gitlab_username`, sync mode
  FORCE. Not part of the shipped realm, and not verified here.

Compare a few people's claims with their GitLab profile once: GitLab gives a person signing in
through LDAP or SSO another username when theirs is taken. A person without the attribute is
refused at sign-in on a GitLab-only host (`Token carries no 'gitlab_username' claim`), and sees
no GitLab project on a host with both.

## The GitLab user id

The recommended way: the token carries each person's numeric GitLab user id, which stays with
their GitLab account when it is renamed, while a freed username can be taken by someone else
([gitlab-setup.md](gitlab-setup.md#6-who-each-person-is-on-gitlab-a-claim)). The realm declares
the admin-only attribute `gitlab_user_id` (digits only, no leading zero), and both clients put it
into the access token. Set it per person (admin console → Users → the user → Attributes →
`gitlab_user_id`; GitLab's administrator exports the ids as gitlab-setup.md shows, and a person
finds theirs on their GitLab profile), or let an identity provider fill it (an _Attribute
Importer_, as [entra-id.md](entra-id.md#ai-clients-mcp-keycloak-brokering-entra-id) does from
Entra ID). The Live Host then names two claims:

```bash
LIVE_OIDC_LOGIN_CLAIM=sub                  # designIQ's own login: the Keycloak user's id
LIVE_OIDC_GITLAB_ID_CLAIM=gitlab_user_id   # who the person is on GitLab
```

beside a GitHub App, keep `LIVE_OIDC_LOGIN_CLAIM=github_login` instead of `sub`. A person
without the attribute signs in and sees no GitLab project. Checked against Keycloak 26.6.3: the
claim comes as a string of digits (`"gitlab_user_id": "42"`), which the Live Host takes as the
number, a value such as `042` or `4 2` is refused when it is set, and a person cannot set it
from their account page.

## 6. Beyond localhost

- Realm: Clients → `designiq-web` → _Valid redirect URIs_ `<LIVE_PUBLIC_URL>/auth/oidc/callback`,
  _Web origins_ `<LIVE_PUBLIC_URL>` and _Valid post logout redirect URIs_ `<LIVE_PUBLIC_URL>/`,
  each in place of its `http://localhost:8301` entry. Without the last one Keycloak refuses
  the sign-out of `LIVE_OIDC_LOGOUT=idp` (_Invalid redirect uri_) and its session stays: the
  next person at a shared computer is signed in as the one before. `designiq-mcp` → the
  callbacks of the MCP clients you allow.
- Compose: `KEYCLOAK_PUBLIC_URL` (the issuer origin every token carries) in `.env`;
  `LIVE_OIDC_ISSUER`, `LIVE_OIDC_AUTHORIZE_URL` and `LIVE_OIDC_LOGOUT_URL`
  (`<KEYCLOAK_PUBLIC_URL>/realms/designiq/protocol/openid-connect/logout`) follow it. The
  compose file publishes Keycloak on `127.0.0.1:8080`: other machines reach it through your
  TLS proxy. The keycloak service sets `KC_PROXY_HEADERS: xforwarded`, so Keycloak takes the
  scheme and host from the proxy's `X-Forwarded-Proto`, `X-Forwarded-Host` and
  `X-Forwarded-For`: the proxy must send them (Caddy does by default, nginx needs
  `proxy_set_header` for each). Without them Keycloak logs _you must use proxy-headers_ and
  sets its session cookies without `Secure`.
- Keycloak itself: a database, TLS and `start`, as in Keycloak's own production guide. The realm
  export (`realm-designiq.json`) is yours to keep; nothing in it is specific to dev mode. Leave
  `designiq-users-0.json` out (with the compose profile: `KEYCLOAK_DEMO_USERS=0` before its
  first start), and delete `petra` and `nobody` from a Keycloak that imported them. If people
  sign in with Keycloak passwords rather than through GitHub or your directory, add a password
  policy (Authentication → Policies).
- Sign out once after the move: Keycloak asks to confirm and you are back at the start page;
  **Sign in with Keycloak** then asks for the password again.

## Keep what you set up

The compose profile keeps Keycloak's database in the volume `keycloak-data`: the realm, the
users you create and every change made in the console outlive `docker compose up -d`, an
upgrade and a recreate of the container. Only `down -v` (or `docker volume rm`) deletes them,
and the next start imports the realm again. The profile stays an evaluation setup (dev mode,
an H2 database in that volume): back the volume up if people depend on it, or move to a
Keycloak of your own.

Keycloak imports the realm only while it does not have it. A newer `realm-designiq.json` (a
designIQ release changed it) therefore does not reach a Keycloak that imported an older one,
and neither does `KEYCLOAK_DEMO_USERS` once the realm is there. The admin password is set at
the first start too: change it in the console (realm `master` → Users → `admin`), not in
`.env`. A realm imported from an older `realm-designiq.json`, one without `gitlab_username` or
`gitlab_user_id`, gets them by hand in three steps:

1. Realm settings → User profile → Create attribute: name `gitlab_username`, who can edit:
   admin only, a validator _pattern_ `^[A-Za-z0-9_.][A-Za-z0-9_.-]*$`. While there, open
   `github_login` and give it the same pattern and a length up to 255, so it takes GitLab
   usernames with `.` and `_`. Then `gitlab_user_id` the same way, with the pattern
   `^[1-9][0-9]{0,14}$`.
2. Clients → `designiq-web` → Client scopes → `designiq-web-dedicated` → Add mapper → By
   configuration → _User Attribute_: user attribute and token claim name `gitlab_username`,
   _Add to access token_ on; a second one for `gitlab_user_id`.
3. The same mappers on `designiq-mcp`.

## Verified

`apps/live-host/test/keycloak-e2e.sh` (needs Docker; not part of `pnpm test`) boots this
exact compose profile, a GitHub stub and a fresh Live Host in `oidc` mode, then proves: the
prerequisite check, the browser login through Keycloak's form, an MCP bearer from the
`designiq-mcp` code+PKCE flow at `/api/me` and `/mcp`, a release on that identity (PR at the
stub, the human as git author), and fail-closed refusal of a token without `github_login`
at `/api/me`, `/mcp` and the browser callback.

## Other identity providers

Any OIDC provider that issues audience-bound JWTs with the login claim works. The Live
Host side is pure configuration. Microsoft Entra ID: [entra-id.md](entra-id.md). The
requirements table and the verified WorkOS AuthKit recipe:
[extending/mcp-idp-setup.md](../extending/mcp-idp-setup.md); the seam for anything beyond
OIDC: [extending/sso.md](../extending/sso.md). Connecting AI clients through any of them:
[Connect an AI client](../mcp-integration.md#connect-an-ai-client).
