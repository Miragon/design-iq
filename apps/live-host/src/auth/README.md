# src/auth/ — identity-provider landing zone

Reserved for identity-provider modules: OIDC/SAML/WorkOS handshakes that
authenticate a PERSON and mint a session (`SessionStore.create(identity)` — the
grant is optional by design). First resident: `oidc.ts` — resource-server
verification of audience-bound bearer JWTs from a ready-made IdP, used by
`/mcp` and the REST content routes. It fails closed: the login claim (default
`github_login`) must carry the IdP-verified login at the git host (the GitHub
login, a GitLab username), or designIQ's own login where a claim of its own names
the GitLab user id (LIVE_OIDC_GITLAB_ID_CLAIM), with no `preferred_username` or
`sub` fallback, and the host only VERIFIES tokens, it
never runs its own authorization server (ADR 0005). Interactive login flows
(authorize redirect + callback) land beside it: `oidc-login.ts`, the browser
login, whose access token `oidc.ts` verifies. `entra.ts` knows Microsoft Entra
ID's shapes (its issuers, its Microsoft Graph token, the scope it needs) so a
misconfigured app registration is refused at boot or sign-in with the change it
needs (docs/on-prem/entra-id.md).

`none.ts` is the deliberate absence of all of the above (`LIVE_AUTH=none`,
ADR 0007): one local principal for every request plus an allow-all
authorization — not an identity provider, but it lives here because it is the
other answer to "who is this request", chosen explicitly by the operator.

What does NOT belong here: git-provider authorization — the per-(user,repo)
grant lives in `../ports/` (`git-provider.ts`, `connection-source.ts`) and its
vendor implementations in `../adapters/<vendor>/`. Identity is who you are;
the git grant stays the entry ticket for what you may release.

Contribution guide: [docs/extending/sso.md](../../../../docs/extending/sso.md).
