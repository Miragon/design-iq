# Microsoft Entra ID

designIQ signs people in with your OIDC identity provider. With Microsoft Entra ID there are two
setups, and which one you need depends on whether people connect AI clients:

| Setup                                                                      | Browser sign-in | AI clients (MCP)                                 |
| -------------------------------------------------------------------------- | --------------- | ------------------------------------------------ |
| [Entra ID directly](#entra-id-directly)                                    | yes             | no: Entra ID cannot sign AI clients in           |
| [Keycloak brokering Entra ID](#ai-clients-mcp-keycloak-brokering-entra-id) | yes             | yes, with the client the administrator registers |

In both, Entra ID decides who may sign in, and the git provider decides what each person may do:
the login claim names the person's GitLab username (or GitHub login), and designIQ asks GitLab
(GitHub) about their access to each repository with the platform's own credential
([configuration.md](configuration.md#gitlab-self-managed-or-gitlabcom)). Entra ID knows nothing
about repositories.

## What Entra ID does differently

Checked against Microsoft's documentation and Entra ID's live endpoints on 2026-11-30:

- **Only the OpenID Connect scopes, and the access token is Microsoft Graph's.** With
  `scope=openid profile email` (designIQ's default) Entra ID issues an access token for Microsoft
  Graph: `aud` is `00000003-0000-0000-c000-000000000000`, its header carries a `nonce`, and no one
  but Graph can verify its signature. designIQ verifies the access token of the sign-in, so it
  needs a scope of its own app registration in `LIVE_OIDC_SCOPE`
  (`openid profile email api://<client id>/designiq.access`). A host whose `LIVE_OIDC_ISSUER` is
  Entra ID and whose `LIVE_OIDC_SCOPE` names no such scope does not start, and says this.
- **The token's version follows the app registration**, not the endpoint: the manifest's
  `requestedAccessTokenVersion` (`accessTokenAcceptedVersion` in the older manifest format) is
  `null` (v1) on a new registration. A v2 token is issued by
  `https://login.microsoftonline.com/<tenant id>/v2.0` for the client id (`aud`); a v1 token by
  `https://sts.windows.net/<tenant id>/` for the App ID URI (`api://<client id>`). The issuer and
  the audience tell the versions apart, not the keys: for a tenant, Entra ID lists the same
  signing keys at both key addresses (`discovery/keys` and `discovery/v2.0/keys`). Set the version
  to 2 and use the v2 values below.
- **The issuer names the tenant**: a single-tenant app registration, and `LIVE_OIDC_ISSUER` with
  the tenant id, never `common` or `organizations`.
- **No email in an access token** unless an optional claim asks for it, and none is needed:
  designIQ reads the login claim and the display name (`name`, with the `profile` scope).
  `preferred_username` (v2) and `upn` (v1) hold the person's sign-in name, an address such as
  `erika.mustermann@acme.example`, which is no GitLab username, and Microsoft says not to authorize
  on `preferred_username` (it can change). The GitLab username comes from a directory extension
  attribute that only administrators (or the directory sync) set, emitted as the claim
  `extn.<name>`.
- **No dynamic client registration, and no metadata where AI clients look first.** The discovery
  document is served only at `<issuer>/.well-known/openid-configuration`; the RFC 8414 address
  (`/.well-known/oauth-authorization-server/<tenant id>/v2.0`) answers 404. It names no
  `code_challenge_methods_supported` (PKCE works all the same), no `none` among the token
  endpoint's client authentications and no `registration_endpoint`, and Entra ID refuses the
  `resource` parameter MCP clients send next to a scope. That is why AI clients need
  [the broker](#ai-clients-mcp-keycloak-brokering-entra-id).

### Why the access token, not the ID token

The Live Host verifies the access token of a browser sign-in, as it verifies an AI client's
bearer, and not the ID token. One identity contract serves both entrances: what an
administrator configures for the browser (audience, login claim, the cell's tenant claim) works
for AI clients unchanged, and a misconfiguration shows at the first sign-in, not when the first
AI client connects. The ID token is meant for the client, the access token for the resource
server, which designIQ is for AI clients in any case. Verifying the ID token would spare Entra ID
the exposed API, but at the price of a second claim contract (the ID token's claims, a nonce), a
browser sign-in that works where AI clients then fail, and the hosted service's tenant claim,
which its IdP's JWT template puts into the access token. The cost on Entra ID's side is one
exposed scope in the app registration.

## Entra ID directly

For a browser sign-in with Entra ID as the identity provider. AI clients cannot sign in this way
(see above); for them, use [the broker](#ai-clients-mcp-keycloak-brokering-entra-id) instead.

### The app registration, step by step

In the [Microsoft Entra admin center](https://entra.microsoft.com), as at least a Cloud Application
Administrator:

1. **App registrations > New registration.** Name `designIQ`; supported account types: _Accounts
   in this organizational directory only_ (single tenant); redirect URI, platform **Web**:
   `https://<LIVE_PUBLIC_URL host>/auth/oidc/callback`. Note the _Application (client) ID_ and the
   _Directory (tenant) ID_ of the overview.
2. **Authentication.** For `LIVE_OIDC_LOGOUT=idp` add `https://<host>/` as a further Web redirect
   URI: Entra ID only sends the browser back to a registered address after the sign-out. Leave
   _Allow public client flows_ off: the Live Host is a confidential client.
3. **Certificates & secrets > New client secret.** Its value is shown once: it becomes
   `LIVE_OIDC_CLIENT_SECRET`. A secret expires (Entra ID offers up to 24 months; choose what your
   policy says) and every sign-in fails from that day: the person reads "sign-in could not be
   completed", the Live Host's log `oidc login: code exchange → 401: ... AADSTS7000222 ...`. Put
   the renewal in a calendar with the person who does it, create the new secret before the old one
   expires, and restart the Live Host with it.
4. **Expose an API.** _Application ID URI_ > Add: keep `api://<client id>`. _Add a scope_: name
   `designiq.access`, who can consent _Admins only_, a display name and description such as "Use
   designIQ", state enabled.
5. **API permissions > Add a permission > My APIs > designIQ > `designiq.access`**, then _Grant
   admin consent for (your tenant)_, so nobody is asked to consent at the first sign-in.
6. **Manifest.** Set `"requestedAccessTokenVersion": 2` in the `api` section (in the older
   manifest format: `"accessTokenAcceptedVersion": 2`). Without it the tokens are v1 and the
   sign-in says so.
7. **The login claim.** Create a directory extension attribute for the GitLab username (Microsoft
   Graph: `POST /applications/<object id>/extensionProperties` with
   `{"name": "gitlabUsername", "dataType": "String", "targetObjects": ["User"]}`), set it for each
   person (Graph, or Entra Connect from your directory's attribute), and emit it in the access
   token: in the manifest's `optionalClaims.accessToken`,
   `{"name": "extension_<client id without dashes>_gitlabUsername", "source": "user"}`. The token
   carries it as `extn.gitlabUsername`. A host on github.com takes the GitHub login the same way
   (`githubLogin`); a host with both names two claims (`LIVE_OIDC_LOGIN_CLAIM` and
   `LIVE_OIDC_GITLAB_LOGIN_CLAIM`).
8. **Enterprise applications > designIQ > Properties: Assignment required = Yes**, then **Users
   and groups**: assign the group of the pilot's people. Without assignment everyone in the tenant
   can sign in (and sees only the repositories GitLab lets them write).

### The Live Host's values

```bash
LIVE_OIDC_ISSUER=https://login.microsoftonline.com/<tenant id>/v2.0
LIVE_OIDC_JWKS_URL=https://login.microsoftonline.com/<tenant id>/discovery/v2.0/keys
LIVE_OIDC_CLIENT_ID=<application (client) id>
LIVE_OIDC_CLIENT_SECRET=<the client secret's value>
LIVE_OIDC_SCOPE=openid profile email api://<client id>/designiq.access
LIVE_OIDC_AUDIENCE=<application (client) id>
LIVE_OIDC_LOGIN_CLAIM=extn.gitlabUsername
LIVE_OIDC_LOGIN_LABEL=Microsoft
# LIVE_OIDC_LOGOUT=idp   # signs the person out of every Microsoft application in that browser
```

The authorize and token endpoints come from discovery. The startup report names the tenant and
the token version (`oidc : Entra ID tenant <id>, v2 tokens, ...`), and warns when
`LIVE_OIDC_AUDIENCE` is unset (a v2 token's audience is the client id, not `LIVE_PUBLIC_URL`).

If the registration must stay on v1 tokens, the host takes those instead:
`LIVE_OIDC_ISSUER=https://sts.windows.net/<tenant id>/`,
`LIVE_OIDC_JWKS_URL=https://login.microsoftonline.com/<tenant id>/discovery/keys`,
`LIVE_OIDC_AUDIENCE=api://<client id>`, and `LIVE_OIDC_AUTHORIZE_URL` and `LIVE_OIDC_TOKEN_URL` set
to the v2.0 endpoints (`https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/authorize` and
`.../token`): the v1 issuer's discovery names v1 endpoints, which take no scope, so the host does
not start without them.

### What the Live Host says when something is off

| Where    | What it says                                                                                                            | What to change                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| boot     | `LIVE_OIDC_ISSUER is Entra ID, and LIVE_OIDC_SCOPE (...) names no scope of designIQ's ...`                              | Expose the API (steps 4, 5) and set `LIVE_OIDC_SCOPE`. A bare Graph scope (`User.Read`) counts as none |
| boot     | `LIVE_OIDC_ISSUER is Entra ID's v1 issuer ...`                                                                          | The v2 issuer, or the v1 values above with both endpoint URLs                                          |
| sign-in  | `the identity provider issued this token for Microsoft Graph ...`                                                       | `LIVE_OIDC_SCOPE` (a host whose issuer the check did not recognise)                                    |
| sign-in  | `token not issued by the configured IdP (its issuer: https://sts.windows.net/...)`, `Entra ID issued a v1 access token` | `requestedAccessTokenVersion` 2 (step 6)                                                               |
| sign-in  | `token not issued for this resource (its audience: <id>)`                                                               | `LIVE_OIDC_AUDIENCE`: the client id (v2) or the App ID URI (v1)                                        |
| sign-in  | `token carries no 'extn.gitlabUsername' claim ... (the token's claims: ...)`                                            | The optional claim (step 7), or the person's attribute value; the list names claims, never values      |
| sign-in  | `sign-in could not be completed`; the log has Entra ID's `AADSTS...` code                                               | `AADSTS7000222`: the secret expired (step 3); `AADSTS7000215`: a wrong secret                          |
| at Entra | `AADSTS50011` (redirect URI), `AADSTS65001` (consent), `AADSTS50105` (not assigned)                                     | Steps 1, 5 and 8                                                                                       |

The same refusals answer an AI client's bearer, with the reason in the `401`'s
`WWW-Authenticate` (`error="invalid_token", error_description="..."`).

## AI clients (MCP): Keycloak brokering Entra ID

AI clients sign in at Keycloak, and Keycloak signs the person in at Entra ID: Entra ID stays the
directory that decides who may sign in, and Keycloak is the authorization server MCP clients can
use (RFC 8414 metadata, PKCE, a pre-registered public client). The browser sign-in goes the same
way, so the Live Host has one issuer, Keycloak's. Start from the shipped realm
([idp-quickstart.md](idp-quickstart.md)) on a Keycloak you run in production, then:

1. **In Entra ID, an app registration for Keycloak.** As steps 1, 3 and 8 above, with the Web
   redirect URI `https://<keycloak>/realms/designiq/broker/entra/endpoint`. It needs no exposed
   API: Keycloak verifies Entra ID's ID token, which is issued for this registration's client id.
   Emit the directory extensions of step 7 in the **ID token** (`optionalClaims.idToken`):
   `gitlabUsername`, on a host with a GitHub App beside the GitLab `githubLogin` too, and the
   `email` optional claim if your people have mailboxes.
2. **In Keycloak, the identity provider.** Identity providers > OpenID Connect v1.0: alias
   `entra`; discovery endpoint
   `https://login.microsoftonline.com/<tenant id>/v2.0/.well-known/openid-configuration`; client
   authentication _Client secret sent as post_ with the registration's client id and secret;
   PKCE S256; scopes `openid profile email`; sync mode _Force_; _Trust email_ on. Turn _Disable
   user info_ on: Entra ID's userinfo endpoint is Microsoft Graph's and carries none of the
   extension claims, the ID token does.
3. **The login claims.** The shipped realm declares the user attributes `gitlab_username` and
   `github_login`, which only administrators edit, and its clients `designiq-web` and
   `designiq-mcp` put each into the access token under its own name (a realm imported from an
   older `realm-designiq.json` gets `gitlab_username` by hand:
   [Keep what you set up](idp-quickstart.md#keep-what-you-set-up)). On the identity provider, add
   a mapper _Attribute Importer_: claim `extn\.gitlabUsername` (the backslash keeps the dot inside
   the claim name), user attribute `gitlab_username`, sync mode _Force_, so a change in the
   directory reaches Keycloak at the next sign-in. On a host with a GitHub App beside the GitLab,
   add a second one: claim `extn\.githubLogin`, user attribute `github_login`, sync mode _Force_.
   Without it a person from Entra ID has no GitHub login (the realm's GitHub sign-in is off, and
   nobody but an administrator sets the attribute), and the Live Host refuses every sign-in.
4. **Entra ID the only way in.** In Authentication, open the `browser` flow and the settings of
   its _Identity Provider Redirector_ step, and set the default provider to `entra`. Keycloak then
   goes to Entra ID at once; people never see Keycloak's password form.
5. **The Live Host.** The Keycloak values of idp-quickstart.md (issuer, JWKS, `LIVE_OIDC_AUDIENCE`,
   `LIVE_OIDC_CLIENT_ID`) and the login claims of step 3:

   - a host with a GitLab only: `LIVE_OIDC_LOGIN_CLAIM=gitlab_username`;
   - a host with a GitHub App beside the GitLab: `LIVE_OIDC_LOGIN_CLAIM=github_login` (its default)
     and `LIVE_OIDC_GITLAB_LOGIN_CLAIM=gitlab_username`. Each person then has two identities, and
     a token without `github_login` is refused; name `gitlab_username` for both only where
     everyone's logins are the same on both hosts
     ([a host with both](gitlab-setup.md#a-host-with-github-and-gitlab)).

   Then `LIVE_MCP_CLIENT_ID=designiq-mcp` and `LIVE_MCP_CALLBACK_PORT=8765`, so the Connect an AI
   client dialog hands people the working command:

   ```bash
   claude mcp add --transport http designiq https://<host>/mcp --client-id designiq-mcp --callback-port 8765
   ```

   The first connection opens the browser: Keycloak, Entra ID's sign-in (with your conditional
   access and MFA), back to the client. Register the callbacks of other clients on
   `designiq-mcp` ([the clients](../extending/mcp-idp-setup.md#client-registration-without-dcr-pre-registration)).

Keycloak's own sessions and tokens now sit between Entra ID and designIQ: a person disabled in
Entra ID cannot sign in again, but keeps a running Keycloak session (12 hours in the shipped
realm) and an AI client keeps its refresh token until Keycloak's session ends. Shorten them in the
realm if that is too long, and remove the person's Keycloak user when they leave.

## What was proven, and what only a real tenant can prove

**With a stand-in that behaves like Entra ID** (`apps/live-host/test/entra-idp.ts`, run by
`test/entra-id.test.ts` in every test run): the Graph token of the OpenID Connect scopes refused
at the sign-in and as a bearer, with what to change; the app scope's v2 token accepted, the login
from `extn.gitlabUsername`, no email needed; a v1 token refused on a v2 configuration and accepted
on the v1 one (its issuer, its App ID URI); the audience and the missing claim named; the boot
refusals of a scope-less and a v1 configuration; the real server signing a person in with
`LIVE_OIDC_SCOPE`, `LIVE_OIDC_AUDIENCE` and the claim set, and with an empty
`LIVE_OIDC_LOGIN_CLAIM` and `LIVE_OIDC_AUDIENCE` taken as unset; and that the MCP client library
cannot register at it or find RFC 8414 metadata, and that a request with `resource` is refused.

**For real, on 2026-11-30**, on Keycloak 26.6.3 with GitLab CE 19.6.2: a second Keycloak realm
played Entra ID (a confidential client for the broker, the directory extension as
`extn.gitlabUsername`), designIQ's realm brokered it as above, and a Live Host of this release
signed a person in through both in sandboxed Chromium and listed the GitLab project they are a
Developer of. Through the same broker, the official MCP client library and a real Claude Code
(2.1.332, the dialog's command, `claude mcp login`) signed in with the pre-registered client and
listed that repository; a person without the claim was refused with the token's claims named.

**Only a real tenant shows**: the claims of Entra ID's real tokens (the optional claims, the
directory extension's `extn.` name, the v1 path), consent and assignment prompts, the `AADSTS`
codes of an expired secret, Keycloak's handling of Entra ID's real ID token, conditional access
and MFA in the broker's flow, RP-initiated sign-out at Entra ID, and whether any MCP client signs
in at Entra ID without the broker. Try the sign-in with one test person before the pilot's people.
