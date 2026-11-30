# Keycloak — the identity-provider quickstart

`realm-designiq.json` is imported by the `keycloak` compose profile
(`docker compose --profile keycloak up -d`, from `deploy/`): realm `designiq`, the public
PKCE clients `designiq-web` (browser login) and `designiq-mcp` (MCP clients), the `github_login`
and `gitlab_username` claims from admin-only user attributes (letters, digits, `.`, `_`, `-`), a
fixed audience `designiq`, brute force detection and the GitHub identity provider (disabled,
bring your own OAuth App). `designiq-users-0.json` holds the two demo users (petra/petra,
nobody/nobody), which the profile imports as well unless `KEYCLOAK_DEMO_USERS=0`: keep the realm
file for production, never the demo users. The profile needs `KEYCLOAK_ADMIN_PASSWORD` in
`deploy/.env`, listens on 127.0.0.1 only and keeps its database in the volume `keycloak-data`
(the realm is imported at the first start only).

Walkthrough, production notes and what is verified:
[docs/on-prem/idp-quickstart.md](../../docs/on-prem/idp-quickstart.md).
