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
 * - AI clients (MCP) ask for the scopes the host advertises (LIVE_MCP_SCOPES) and send
 *   the resource `<LIVE_PUBLIC_URL>/mcp` (RFC 8707) beside them. Entra refuses a request
 *   without a scope (AADSTS900144) and a resource that is no Application ID URI of the
 *   application the scope belongs to (AADSTS9010010), and it registers no clients: the
 *   app registration needs `<LIVE_PUBLIC_URL>/mcp` as an identifier URI, and AI clients
 *   a public client app registration of their own (entraMcpProblems).
 * - A person's `oid`, `name` and `preferred_username` come only with the `profile` scope
 *   ("to receive this claim for users use the profile scope", Microsoft's access token
 *   claims reference): the scopes AI clients ask for carry it (PROFILE_CLAIMS).
 *
 * Pure: no env, no I/O. server.ts reads the configuration, auth/oidc.ts words the
 * refusals of a token with these helpers.
 */

/** the scopes of OpenID Connect itself: requested alone, Entra mints a Graph token */
const OIDC_SCOPES = new Set(["openid", "profile", "email", "offline_access"]);

/** the claims Microsoft issues to a person's token only when the `profile` scope was asked
 *  for (access token claims reference: `oid`, `name`, `preferred_username`) */
export const PROFILE_CLAIMS: ReadonlySet<string> = new Set(["oid", "name", "preferred_username"]);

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

/**
 * What AI clients (MCP) still need on an Entra ID issuer, for the startup report: one
 * warning per gap, none when nothing is known to be missing. `issuer` is LIVE_OIDC_ISSUER,
 * `clientId` designIQ's app registration (LIVE_OIDC_CLIENT_ID), `mcpScopes` what the host
 * advertises to AI clients (LIVE_MCP_SCOPES), `mcpClientId` the client the Connect an AI
 * client dialog hands out (LIVE_MCP_CLIENT_ID), `resource` the resource AI clients send
 * (`<LIVE_PUBLIC_URL>/mcp`, the protected resource metadata's), `loginClaim` the claim
 * with the login (LIVE_OIDC_LOGIN_CLAIM): one of PROFILE_CLAIMS needs `profile` among the
 * scopes AI clients ask for.
 *
 * Warnings, not a refused start: the browser sign-in works without any of this, the host
 * cannot see the app registration (whether the resource is one of its identifier URIs, or
 * another application's in LIVE_OIDC_AUDIENCE), and a client may bring its own scope
 * (Claude Code's `oauth.scopes`). Only what makes every sign-in fail stops the boot
 * (entraBootProblem).
 */
export function entraMcpProblems(cfg: {
  issuer: string;
  clientId?: string;
  mcpScopes: readonly string[];
  mcpClientId?: string;
  resource: string;
  loginClaim?: string;
}): string[] {
  if (!entraIssuer(cfg.issuer)) return [];
  const { resource } = cfg;
  // `profile`: the person's oid and name (PROFILE_CLAIMS), which the login may be
  const recommend = (scope: string): string => `openid profile ${resource}/${scope}`;
  const recommended = recommend("designiq.access");
  // a second identifier URI, never a replacement of the first: the browser sign-in's scope
  // (api://<client id>/designiq.access) names the app by it, so editing it away would end
  // every sign-in that works (AI clients' step 1 of docs/on-prem/entra-id.md)
  const identifierUri =
    `${resource} to identifierUris in the Manifest of designIQ's app registration, beside ` +
    `api://${cfg.clientId ?? "<client id>"}, which stays (the browser sign-in's scope names it)`;
  if (cfg.mcpScopes.length === 0) {
    return [
      "LIVE_OIDC_ISSUER is Entra ID and LIVE_MCP_SCOPES is unset: AI clients (MCP) ask Entra ID for no scope, and it " +
        `refuses them (AADSTS900144). Add ${identifierUri}, set LIVE_MCP_SCOPES=${recommended} and ` +
        "LIVE_MCP_CLIENT_ID to the AI clients' app registration (docs/on-prem/entra-id.md)",
    ];
  }
  const problems: string[] = [];
  const scopes = apiScopes(cfg.mcpScopes.join(" "));
  // the application a scope names by its client id or the default App ID URI: designIQ's own
  const own = cfg.clientId ? [cfg.clientId.toLowerCase(), `api://${cfg.clientId.toLowerCase()}`] : [];
  const foreign = scopes.find((scope) => {
    const named = scope.slice(0, scope.lastIndexOf("/"));
    return named !== resource && !own.includes(named.toLowerCase());
  });
  if (scopes.length === 0) {
    problems.push(
      `LIVE_MCP_SCOPES ("${cfg.mcpScopes.join(" ")}") names no scope of designIQ's app registration: Entra ID refuses ` +
        `the resource AI clients (MCP) send beside it (AADSTS9010010). Set LIVE_MCP_SCOPES=${recommended}, and add ` +
        `${identifierUri} (docs/on-prem/entra-id.md)`,
    );
  } else if (foreign !== undefined) {
    const named = foreign.slice(0, foreign.lastIndexOf("/"));
    problems.push(
      `LIVE_MCP_SCOPES names ${foreign}, a scope of ${named}, and AI clients (MCP) send the resource ${resource}: ` +
        "Entra ID takes it only when it is an Application ID URI of the application the scope belongs to " +
        `(AADSTS9010010). Add ${identifierUri}, and set ` +
        `LIVE_MCP_SCOPES=${recommend(foreign.slice(foreign.lastIndexOf("/") + 1))} (docs/on-prem/entra-id.md)`,
    );
  } else if (cfg.loginClaim && PROFILE_CLAIMS.has(cfg.loginClaim) && !cfg.mcpScopes.includes("profile")) {
    problems.push(
      `LIVE_OIDC_LOGIN_CLAIM is ${cfg.loginClaim}, which Microsoft issues to a person's token only with the profile ` +
        "scope, and LIVE_MCP_SCOPES does not ask for it: AI clients (MCP) may get tokens without it, which the host " +
        `refuses (auth/missing-claim). Set LIVE_MCP_SCOPES=${[...new Set(["openid", "profile", ...cfg.mcpScopes])].join(" ")} ` +
        "(docs/on-prem/entra-id.md)",
    );
  }
  if (!cfg.mcpClientId) {
    problems.push(
      "LIVE_MCP_CLIENT_ID is unset: Entra ID registers no clients, so AI clients (MCP) need the client id of an app " +
        "registration for them, and the Connect an AI client dialog's command carries none. Set it to the AI " +
        "clients' app registration (docs/on-prem/entra-id.md)",
    );
  } else if (cfg.clientId && cfg.mcpClientId.toLowerCase() === cfg.clientId.toLowerCase()) {
    problems.push(
      "LIVE_MCP_CLIENT_ID is designIQ's own app registration (LIVE_OIDC_CLIENT_ID): Entra ID refuses an application " +
        `a token for itself with the resource ${resource} (AADSTS90009). Register a public client for AI clients and ` +
        "set LIVE_MCP_CLIENT_ID to its id (docs/on-prem/entra-id.md)",
    );
  }
  return problems;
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
