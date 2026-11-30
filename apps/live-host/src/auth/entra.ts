/**
 * What the Live Host knows about Microsoft Entra ID as its identity provider
 * (docs/on-prem/entra-id.md), so that a misconfigured app registration is refused
 * with the change it needs instead of "invalid bearer token":
 *
 * - With only the OpenID Connect scopes (`openid profile email`), Entra issues the
 *   access token for Microsoft Graph (`aud` 00000003-0000-0000-c000-000000000000,
 *   a `nonce` in its header). Only Graph can verify such a token, so a sign-in
 *   needs a scope designIQ's own app registration exposes (`api://<client id>/<scope>`).
 * - The token's version follows the app registration (`requestedAccessTokenVersion`,
 *   `accessTokenAcceptedVersion` in the older manifest), not the endpoint: a v2 token
 *   is issued by `https://login.microsoftonline.com/<tenant id>/v2.0` for the client
 *   id, a v1 token by `https://sts.windows.net/<tenant id>/` for the App ID URI.
 *
 * Pure: no env, no I/O. server.ts reads the configuration, auth/oidc.ts words the
 * refusals of a token with these helpers.
 */

/** the scopes of OpenID Connect itself: requested alone, Entra mints a Graph token */
const OIDC_SCOPES = new Set(["openid", "profile", "email", "offline_access"]);

/** the `aud` values of a Microsoft Graph token (Microsoft's troubleshooting guide) */
const GRAPH_AUDIENCES = new Set([
  "00000003-0000-0000-c000-000000000000",
  "https://graph.microsoft.com",
  "https://graph.microsoft.com/",
  "https://graph.microsoft.us",
  "https://graph.microsoft.us/",
  "https://dod-graph.microsoft.us",
  "https://dod-graph.microsoft.us/",
]);

/** the sign-in hosts of Entra ID's clouds (global, US government, China) */
const ENTRA_HOSTS = new Set([
  "login.microsoftonline.com",
  "login.microsoftonline.us",
  "login.partner.microsoftonline.cn",
  "login.chinacloudapi.cn",
  "login.windows.net",
  "sts.windows.net",
  "sts.chinacloudapi.cn",
]);

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** an issuer's tenant and token version, when it has Entra ID's shape: a tenant id as
 *  its first path segment and `v2.0` after it (any host: External ID's
 *  `<tenant>.ciamlogin.com` too), or a v1 issuer on one of Entra's own hosts */
export function entraIssuer(issuer: string): { tenant: string; version: 1 | 2 } | undefined {
  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    return undefined;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const tenant = segments[0];
  if (!tenant || !GUID.test(tenant)) return undefined;
  if (segments.length === 2 && segments[1] === "v2.0") return { tenant: tenant.toLowerCase(), version: 2 };
  if (segments.length === 1 && ENTRA_HOSTS.has(url.hostname.toLowerCase())) {
    return { tenant: tenant.toLowerCase(), version: 1 };
  }
  return undefined;
}

/** the tenant id an issuer names as its first path segment, on any host (a test's IdP too) */
function tenantSegment(issuer: string): { tenant: string; v2: boolean } | undefined {
  try {
    const segments = new URL(issuer).pathname.split("/").filter(Boolean);
    const tenant = segments[0];
    return tenant && GUID.test(tenant)
      ? { tenant: tenant.toLowerCase(), v2: segments.length === 2 && segments[1] === "v2.0" }
      : undefined;
  } catch {
    return undefined;
  }
}

/** a token Entra issued for Microsoft Graph: its audience is Graph's, or its header
 *  carries the `nonce` only Graph's tokens have */
export function isGraphToken(payload: Record<string, unknown>, header: Record<string, unknown>): boolean {
  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud : [aud];
  return audiences.some((a) => typeof a === "string" && GRAPH_AUDIENCES.has(a)) || typeof header.nonce === "string";
}

/** the scopes that ask Entra for a token of an API: anything but the OpenID Connect
 *  scopes that names its resource (`api://<client id>/<scope>`, `<client id>/.default`,
 *  `https://<App ID URI>/<scope>`) and is not Graph's. A bare scope (`User.Read`) is
 *  Graph's to Entra, so it counts as none */
export function apiScopes(scope: string): string[] {
  return scope
    .split(/\s+/)
    .filter(Boolean)
    .filter((s) => !OIDC_SCOPES.has(s) && s.includes("/"))
    .filter((s) => !/^(https:\/\/(dod-)?graph\.microsoft\.(com|us)|00000003-0000-0000-c000-000000000000)\//i.test(s));
}

/**
 * Why a browser sign-in against this issuer cannot work, checked at boot: undefined
 * when nothing is known to be wrong. `issuer` is LIVE_OIDC_ISSUER, `scope` the
 * authorize scope (LIVE_OIDC_SCOPE), `explicitEndpoints` true when both
 * LIVE_OIDC_AUTHORIZE_URL and LIVE_OIDC_TOKEN_URL are set.
 */
export function entraBootProblem(cfg: {
  issuer: string;
  scope: string;
  explicitEndpoints: boolean;
}): string | undefined {
  const entra = entraIssuer(cfg.issuer);
  if (!entra) return undefined;
  if (apiScopes(cfg.scope).length === 0) {
    return (
      `LIVE_OIDC_ISSUER is Entra ID, and LIVE_OIDC_SCOPE ("${cfg.scope}") names no scope of designIQ's own app ` +
      "registration: Entra then issues the access token for Microsoft Graph, which only Graph can verify, so no " +
      "sign-in could work. Expose an API in the app registration (Expose an API, a scope such as designiq.access) " +
      "and set LIVE_OIDC_SCOPE=openid profile email api://<client id>/designiq.access (docs/on-prem/entra-id.md)"
    );
  }
  if (entra.version === 1 && !cfg.explicitEndpoints) {
    return (
      "LIVE_OIDC_ISSUER is Entra ID's v1 issuer (https://sts.windows.net/<tenant id>/), whose discovery names the v1 " +
      "endpoints, which take no scope. Set LIVE_OIDC_AUTHORIZE_URL and LIVE_OIDC_TOKEN_URL to the v2.0 endpoints " +
      "(https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/authorize and /token), or let the app registration " +
      "issue v2 tokens (requestedAccessTokenVersion 2) and use the v2.0 issuer (docs/on-prem/entra-id.md)"
    );
  }
  return undefined;
}

/** what to change when a token's issuer is the other version's of the same Entra
 *  tenant than LIVE_OIDC_ISSUER; undefined when they are no such pair */
export function entraIssuerHint(tokenIssuer: string, configured: string[]): string | undefined {
  const token = tenantSegment(tokenIssuer);
  if (!token) return undefined;
  for (const issuer of configured) {
    const expected = tenantSegment(issuer);
    if (!expected || expected.tenant !== token.tenant || expected.v2 === token.v2) continue;
    return token.v2
      ? `Entra ID issued a v2 access token: set LIVE_OIDC_ISSUER to ${tokenIssuer} and LIVE_OIDC_JWKS_URL to the ` +
          "tenant's v2.0 keys (docs/on-prem/entra-id.md)"
      : "Entra ID issued a v1 access token: set requestedAccessTokenVersion to 2 in the manifest of designIQ's app " +
          "registration (accessTokenAcceptedVersion in the older manifest format), or configure the v1 issuer " +
          "(docs/on-prem/entra-id.md)";
  }
  return undefined;
}
