# Corporate network: proxy and internal CA

Inside a company network the Live Host often reaches the outside only through an egress
proxy, and internal services (the identity provider, a GitHub Enterprise Server) carry
certificates from the company's own CA. Both need one setting each. The Live Host applies
each setting to its own requests (GitHub API, token minting, the identity provider's
discovery, signing keys and token endpoint) **and** to git (clone, fetch, push).

## What the Live Host connects to

| Target                                                     | Used for                                                        | Protocol    |
| ---------------------------------------------------------- | --------------------------------------------------------------- | ----------- |
| `api.github.com` (or `GITHUB_API_URL`)                     | installations, tokens, permission checks, pull requests, issues | HTTPS       |
| `github.com` (or `GITHUB_BASE_URL`)                        | git clone, fetch, push                                          | HTTPS (git) |
| the identity provider (`LIVE_OIDC_ISSUER`, `..._JWKS_URL`) | discovery, signing keys, the login's token exchange             | HTTPS       |

Nothing else: the Live Host loads no code, fonts or updates at runtime, and git never uses
SSH.

## Egress proxy

Set `HTTPS_PROXY` to the proxy, and `NO_PROXY` to every host the Live Host must reach
directly, typically an identity provider inside the network:

```bash
HTTPS_PROXY=http://proxy.acme.internal:3128
NO_PROXY=keycloak,.acme.internal,localhost,127.0.0.1
```

- Credentials go into the URL (`http://user:password@proxy:3128`). The startup report
  shows the proxy with `***` in their place.
- `NO_PROXY` takes host names, domain suffixes (`.acme.internal`, which covers every host
  below it) and IP addresses, separated by commas. With the shipped compose file, the
  Keycloak container is reached as `keycloak`: put it on the list, or the Live Host asks
  the proxy for a host only Docker knows.
- `HTTP_PROXY` covers plain `http://` targets only. For GitHub, git and an HTTPS identity
  provider, `HTTPS_PROXY` is the one that counts; the startup report warns when only
  `HTTP_PROXY` is set.
- The lower-case variants (`https_proxy`, `no_proxy`) work as well.

## Internal CA

Mount the CA certificate (PEM, one or more certificates in one file) into the container and
name it in `NODE_EXTRA_CA_CERTS`:

```yaml
# docker-compose.yml, service live-host
volumes:
  - ./certs/acme-root.pem:/certs/acme-root.pem:ro
```

```bash
# .env
NODE_EXTRA_CA_CERTS=/certs/acme-root.pem
```

Node adds these certificates to the public ones. git does not read the variable, and its
own setting replaces the public roots instead of extending them. So at startup the Live Host
writes one bundle, the image's public roots plus your certificates, to
`/data/ca-bundle.pem` and points git at it (`GIT_SSL_CAINFO`). If you set `GIT_SSL_CAINFO`
yourself, your bundle is used as it is.

The container runs as an unprivileged user and cannot run `update-ca-certificates`; you do
not need it. `NODE_EXTRA_CA_CERTS` must be set in the container's environment (the
`.env` file the compose file reads), because Node reads it when it starts.

If the proxy breaks TLS open to inspect it, its CA is the one to mount: every HTTPS
certificate the Live Host sees is then signed by it.

## Check the setup

The startup report says what the Live Host took over:

```text
egress    : proxy http://***@proxy.acme.internal:3128 (NO_PROXY: keycloak,.acme.internal), for Node and git
extra CA  : /certs/acme-root.pem (1 certificate), for Node and git (git: /data/ca-bundle.pem)
warning   : NODE_EXTRA_CA_CERTS=/certs/acme-root.pem cannot be read (ENOENT): Node and git trust only the public CAs
```

When a request still fails, the log names the cause and the setting that likely fixes it:

```text
registry sync failed: fetch failed (getaddrinfo ENOTFOUND api.github.com) [the host is unreachable: behind an egress proxy, set HTTPS_PROXY (and NO_PROXY for internal hosts)]
502 on GET /api/me: the identity provider's signing keys (JWKS) could not be fetched, so the token could not be checked (fetch failed; UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate) [the server's certificate is not trusted: add the issuing CA with NODE_EXTRA_CA_CERTS (Node and git both use it)]
fetch acme/processes failed: fatal: unable to access 'https://github.com/acme/processes/': Could not resolve proxy: proxy.acme.internal [the host is unreachable: behind an egress proxy, set HTTPS_PROXY (and NO_PROXY for internal hosts)]
```

An identity provider the Live Host cannot reach answers sign-ins and API calls with
`502` (`auth/idp-unreachable`), not with `401 invalid bearer token`: the token was never
checked, and an AI client does not start a new login that would fail the same way.

## GitHub Enterprise Server

Point `GITHUB_BASE_URL` and `GITHUB_API_URL` at your instance
([configuration.md](configuration.md#github-enterprise)). Its certificate comes from the
internal CA as above; whether it is reached through the proxy or directly is a matter of
`NO_PROXY`.

## Custom repository roles

Write access is checked through GitHub's collaborator permission. An organization's custom
repository role counts with the base role it extends: a role built on `write` lets its
members edit and release, one built on `read` or `triage` lets them read.
