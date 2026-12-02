/**
 * OIDC resource-server verification — the Live Host's bearer-JWT auth for
 * headless clients (MCP, CI, editor plugins). The Live Host never runs an
 * authorization server of its own: a ready-made IdP (Keycloak, WorkOS, Auth0,
 * …) issues audience-bound JWTs; this module only VERIFIES them (signature via
 * the IdP's JWKS, issuer, audience) and maps the login claim to an identity.
 *
 * IDENTITY vs AUTHORIZATION: the JWT only says who you are. Whether that
 * identity may touch a repository stays with the git provider (AccessCache,
 * app-side installation check keyed on the login) — so the login claim MUST
 * carry the VERIFIED git-provider username (default claim: `github_login`,
 * populated by the IdP from its GitHub connection, never user-editable).
 *
 * FAIL CLOSED: a token without the configured login claim is refused — there
 * is deliberately NO fallback to `preferred_username`/`sub`. Those claims are
 * user-editable in many IdPs; falling back would let anyone who can rename
 * themselves at the IdP authorize as an arbitrary GitHub identity.
 *
 * WHO ON GITLAB (optional, one of two claims): LIVE_OIDC_GITLAB_ID_CLAIM names the claim
 * with the person's numeric GitLab user id, which stays with their account when it is
 * renamed; LIVE_OIDC_GITLAB_LOGIN_CLAIM the one with their GitLab username, which a rename
 * frees for someone else. Read from the signed claims only. A configured claim the token
 * lacks, or one that holds no user id (gitlabUserId), is no GitLab identity (null): never
 * the username claim, never the login.
 *
 * CLIENT ALLOWLIST (optional, LIVE_OIDC_ALLOWED_CLIENTS): the audience says the token is
 * for designIQ, not which application asked for it. Every client the IdP lets ask for
 * designIQ's audience gets tokens this host takes (at Entra ID: any app of the tenant
 * that has consent for designIQ's scope). With `allowedClients`, a token whose `azp`
 * (OIDC, Keycloak, Entra ID v2), else `appid` (Entra ID v1), else `client_id` (RFC 9068,
 * WorkOS AuthKit) is not listed is refused, auth/client-not-allowed. A GUID is compared
 * in any case, as Entra ID takes it (domain/client-id.ts). Unset: not checked, as before.
 * It names app registrations, not software: any program can use a listed public client's
 * id (docs/on-prem/entra-id.md).
 *
 * The interactive browser login (auth/oidc-login.ts) hands its access token to this
 * same verifier. A token that cannot pass is refused with the change that would let it
 * (refusalOf): a Microsoft Graph token, Entra ID's other token version, an audience
 * not configured, a login claim missing (naming the claims it has); see auth/entra.ts.
 */
import { AppError } from "@designiq/http-kit";
import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, errors as joseErrors, jwtVerify } from "jose";

import { clientKey } from "../domain/client-id.ts";
import { entraIssuer, entraIssuerHint, isGraphToken, PROFILE_CLAIMS } from "./entra.ts";

export interface OidcVerifierConfig {
  /** expected `iss` claim (the IdP) */
  issuer: string;
  /** the IdP's JWKS endpoint (explicit — no boot-time discovery fetch) */
  jwksUrl: string;
  /** accepted `aud` claim(s) — this Live Host's resource identifier(s) (RFC 8707).
   * A list, because a deployment protects more than one resource URI (the origin
   * for the REST routes, `${origin}/mcp` for the MCP endpoint) and an IdP may
   * mint either the requested `resource` or a fixed dashboard audience. Matched
   * as an exact-literal set (jose), tolerant of a trailing-slash twin — see
   * expandAudienceTwins. */
  audience: string | string[];
  /** JWT claim carrying the git-provider login (default `github_login`) */
  loginClaim: string;
  /** JWT claim carrying the person's GitLab username, when it is another claim than
   *  `loginClaim` (LIVE_OIDC_GITLAB_LOGIN_CLAIM); absent: the login is the GitLab one too */
  gitlabLoginClaim?: string;
  /** JWT claim carrying the person's numeric GitLab user id (LIVE_OIDC_GITLAB_ID_CLAIM):
   *  the GitLab user they are, by an id a rename does not change. server.ts never sets it
   *  beside `gitlabLoginClaim` */
  gitlabIdClaim?: string;
  /** exact-match claims the token MUST carry (cell mode: installation_id ==
   * TENANT_INSTALLATION_ID). Needed because in the SaaS the audience is a shared
   * fleet value (WorkOS resource indicators are dashboard-only, no per-tenant
   * audiences) — so the tenant boundary is this claim, not `aud`. A token for
   * tenant A replayed at cell B fails here (the claim is IdP-injected from the
   * org membership, not client-influencable). Empty/absent → not enforced. */
  requiredClaims?: Record<string, string>;
  /** the client applications whose tokens are taken (LIVE_OIDC_ALLOWED_CLIENTS): a token's
   *  `azp`, else its `appid` (Entra ID's v1 tokens), else its `client_id` (RFC 9068), must
   *  be one of them, compared exactly but for the case of a GUID (domain/client-id.ts).
   *  Absent or empty: any client the issuer and audience admit (not checked) */
  allowedClients?: readonly string[];
  /** how long one JWKS fetch may take (jose's default: 5 s) */
  jwksTimeoutMs?: number;
}

export interface VerifiedIdentity {
  login: string;
  name: string;
  sub: string;
  /** the GitLab username from `gitlabLoginClaim`; null when the claim is configured and
   *  the token has none (no GitLab identity); absent when no such claim is configured */
  gitlabLogin?: string | null;
  /** the GitLab user id from `gitlabIdClaim`; null when the claim is configured and the
   *  token has none or one that is no user id (no GitLab identity); absent when no such
   *  claim is configured */
  gitlabId?: number | null;
  /** when the token expires (its `exp`, in ms): what it admitted ends then too
   *  (a widget's live connection, application/live-grants.ts) */
  expiresAt?: number;
}

export type OidcVerify = (token: string) => Promise<VerifiedIdentity>;

/** Widen each configured audience with its trailing-slash twin. RFC 8707 clients
 * derive the resource from a URL: the MCP SDK sends `new URL(resource).href`,
 * which appends "/" to a bare origin ("https://h" → "https://h/") but leaves a
 * path untouched ("https://h/mcp"). So a token's `aud` can differ from the
 * configured value by exactly one trailing slash. This stays an EXACT-LITERAL
 * set — never a prefix or normalising compare, which would reopen cross-resource
 * token replay (the reason auth/wrong-audience exists). */
export function expandAudienceTwins(audience: string | string[]): string[] {
  const out = new Set<string>();
  for (const a of Array.isArray(audience) ? audience : [audience]) {
    out.add(a);
    out.add(a.endsWith("/") ? a.slice(0, -1) : `${a}/`);
  }
  return [...out];
}

export function makeOidcVerifier(cfg: OidcVerifierConfig): OidcVerify {
  // created ONCE — jose caches the fetched keys (incl. kid rotation) internally,
  // so per-request verification costs one signature check, no network
  const jwks = createRemoteJWKSet(
    new URL(cfg.jwksUrl),
    cfg.jwksTimeoutMs === undefined ? undefined : { timeoutDuration: cfg.jwksTimeoutMs },
  );
  const audience = expandAudienceTwins(cfg.audience);
  const allowedClients = cfg.allowedClients?.length ? new Set(cfg.allowedClients.map(clientKey)) : undefined;
  return async (token) => {
    // what the token says before its signature is checked: it can only refuse it, with
    // the change that would make it pass (an IdP misconfigured, docs/on-prem/entra-id.md)
    const refusal = refusalOf(token, cfg.issuer, audience);
    if (refusal) throw refusal;
    let payload: Record<string, unknown>;
    try {
      // a token without an expiry would be valid for good (review L67)
      ({ payload } = await jwtVerify(token, jwks, { issuer: cfg.issuer, audience, requiredClaims: ["exp"] }));
    } catch (e) {
      throw mapJoseError(e);
    }
    // tenant gate (cell mode): the token must belong to THIS tenant. Checked
    // before the login claim so a cross-tenant token is rejected as such.
    for (const [claim, expected] of Object.entries(cfg.requiredClaims ?? {})) {
      if (payload[claim] !== expected) {
        throw new AppError("auth/wrong-tenant", `token '${claim}' claim does not match this tenant`, {
          status: 401,
          expose: true,
        });
      }
    }
    // the client application the token was issued to, checked on the signed claims only
    if (allowedClients) {
      const client = clientOf(payload);
      if (client === undefined || !allowedClients.has(clientKey(client))) {
        throw new AppError(
          "auth/client-not-allowed",
          client === undefined
            ? "token names no client application (no azp, appid or client_id claim), and LIVE_OIDC_ALLOWED_CLIENTS " +
                "takes only the tokens of the clients it lists"
            : `token issued to the client application ${shown(client)}, which LIVE_OIDC_ALLOWED_CLIENTS does not list`,
          { status: 401, expose: true },
        );
      }
    }
    const login = payload[cfg.loginClaim];
    if (typeof login !== "string" || login.length === 0) {
      // the login is the git host's name on one route, designIQ's own on the other (a
      // GitLab user id in a claim of its own): the message names the setting, not a route
      const profile =
        PROFILE_CLAIMS.has(cfg.loginClaim) && entraIssuer(cfg.issuer)
          ? `; Entra ID issues it only to a token asked for with the profile scope (LIVE_OIDC_SCOPE, and ` +
            "LIVE_MCP_SCOPES for AI clients)"
          : "";
      throw new AppError(
        "auth/missing-claim",
        `token carries no '${cfg.loginClaim}' claim, which LIVE_OIDC_LOGIN_CLAIM names: configure the IdP to ` +
          `issue it${profile} (the token's claims: ${claimNames(payload)}), or set LIVE_OIDC_LOGIN_CLAIM to the ` +
          "claim that carries the login",
        { status: 401, expose: true },
      );
    }
    const name = typeof payload.name === "string" && payload.name.length > 0 ? payload.name : login;
    const gitlab = cfg.gitlabLoginClaim ? payload[cfg.gitlabLoginClaim] : undefined;
    return {
      login,
      name,
      sub: typeof payload.sub === "string" ? payload.sub : login,
      ...(cfg.gitlabLoginClaim ? { gitlabLogin: typeof gitlab === "string" && gitlab.length > 0 ? gitlab : null } : {}),
      ...(cfg.gitlabIdClaim ? { gitlabId: gitlabUserId(payload[cfg.gitlabIdClaim]) } : {}),
      ...(typeof payload.exp === "number" ? { expiresAt: payload.exp * 1000 } : {}),
    };
  };
}

/**
 * A GitLab user id as a claim carries it, or null. An IdP writes a number as a JSON
 * number or as its digits in a string, depending on how the attribute is typed and
 * mapped (Entra ID's Integer directory extension: Microsoft does not say which), so both
 * are taken: a positive safe integer, or a string of 1 to 15 decimal digits without a
 * sign, a leading zero or white space. Anything else (a fraction, 0, a negative, a list,
 * "42 ", "042", "+42", "4e1") is no user id: the person has no GitLab identity, never a
 * guess at the one they meant.
 */
export function gitlabUserId(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : null;
  return typeof value === "string" && /^[1-9][0-9]{0,14}$/.test(value) ? Number(value) : null;
}

/**
 * The refusal a token earns by what it says, read before its signature: a Microsoft
 * Graph token (Entra ID asked for no scope of designIQ's), another issuer (Entra's
 * other token version) or another audience, each worded with what to change. The
 * verification after it checks all of this again on the signed claims; a token that
 * does not even decode is left to it.
 */
function refusalOf(token: string, issuer: string, audience: string[]): AppError | undefined {
  let payload: Record<string, unknown>;
  let header: Record<string, unknown>;
  try {
    payload = decodeJwt(token);
    header = decodeProtectedHeader(token) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (isGraphToken(payload, header)) {
    return new AppError(
      "auth/graph-token",
      "the identity provider issued this token for Microsoft Graph, which only Graph can verify, not for designIQ: " +
        "Entra ID does so when the sign-in asks for no scope of designIQ's own app registration. Set " +
        "LIVE_OIDC_SCOPE=openid profile email api://<client id>/<scope> (docs/on-prem/entra-id.md)",
      { status: 401, expose: true },
    );
  }
  const iss = payload.iss;
  if (typeof iss === "string" && iss !== issuer) {
    const hint = entraIssuerHint(iss, [issuer]);
    return new AppError(
      "auth/wrong-issuer",
      `token not issued by the configured IdP (its issuer: ${shown(iss)}; LIVE_OIDC_ISSUER: ${issuer})` +
        (hint ? `: ${hint}` : ""),
      { status: 401, expose: true },
    );
  }
  const aud = (Array.isArray(payload.aud) ? payload.aud : [payload.aud]).filter((a) => typeof a === "string");
  if (aud.length > 0 && !aud.some((a) => audience.includes(a))) {
    return new AppError(
      "auth/wrong-audience",
      `token not issued for this resource (its audience: ${aud.slice(0, 3).map(shown).join(", ")}): ` +
        "LIVE_OIDC_AUDIENCE must name it if it is designIQ's (Entra ID: the client id for a v2 token, the App ID " +
        "URI for a v1 token)",
      { status: 401, expose: true },
    );
  }
  return undefined;
}

/** the client application a token was issued to: `azp` (OIDC; Keycloak, Entra ID's v2
 *  tokens), else `appid` (Entra ID's v1 tokens), else `client_id` (RFC 9068 section 2.2;
 *  WorkOS AuthKit names no `azp`); undefined when it names none */
function clientOf(payload: Record<string, unknown>): string | undefined {
  for (const claim of [payload.azp, payload.appid, payload.client_id]) {
    if (typeof claim === "string" && claim.length > 0) return claim;
  }
  return undefined;
}

/** a value from an unverified token as a refusal names it: bounded, one line */
const shown = (value: string): string => (value.length > 120 ? `${value.slice(0, 120)}...` : value).replace(/\s/g, " ");

/** the names of a token's claims, for a refusal that says which one to configure:
 *  names only (never a value), the ones a claim name looks like, at most 30 */
function claimNames(payload: Record<string, unknown>): string {
  const names = Object.keys(payload)
    .filter((name) => /^[\w.:-]{1,64}$/.test(name))
    .sort();
  return names.length === 0 ? "none" : names.slice(0, 30).join(", ") + (names.length > 30 ? ", ..." : "");
}

/** distinct 401 codes for the actionable failures; everything else (bad
 *  signature, JWKS miss, malformed token) stays generic — verifier internals
 *  are not caller information. A JWKS the host cannot FETCH is no verdict on the
 *  token: a 502, so the cause reaches the log and an MCP client does not answer a
 *  401 challenge with a fresh OAuth round that fails the same way. */
function mapJoseError(e: unknown): AppError {
  if (jwksUnreachable(e)) {
    return new AppError(
      "auth/idp-unreachable",
      "the identity provider's signing keys (JWKS) could not be fetched, so the token could not be checked",
      { status: 502, expose: true, cause: e },
    );
  }
  if (e instanceof joseErrors.JWTExpired) {
    return new AppError("auth/token-expired", "bearer token expired", { status: 401, expose: true, cause: e });
  }
  if (e instanceof joseErrors.JWTClaimValidationFailed) {
    if (e.claim === "aud") {
      return new AppError("auth/wrong-audience", "token not issued for this resource", {
        status: 401,
        expose: true,
        cause: e,
      });
    }
    if (e.claim === "iss") {
      return new AppError("auth/wrong-issuer", "token not issued by the configured IdP", {
        status: 401,
        expose: true,
        cause: e,
      });
    }
  }
  return new AppError("auth/invalid-token", "invalid bearer token", { status: 401, expose: true, cause: e });
}

/**
 * The JWKS could not be fetched, which says nothing about the token: a network
 * failure (fetch's TypeError, its cause the DNS miss, refused connection or
 * untrusted certificate), a timeout, or a JWKS response that is no key set (an
 * error page, a proxy's login page). jose throws its bare JOSEError for the last
 * two; every subclass (JWKSNoMatchingKey, JWSSignatureVerificationFailed, …) is
 * a verdict on the token and stays a 401.
 */
function jwksUnreachable(e: unknown): boolean {
  // fetch rejects with a TypeError for every network failure; an abort is a DOMException
  if (!(e instanceof joseErrors.JOSEError)) {
    return e instanceof TypeError || (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError"));
  }
  return (
    e instanceof joseErrors.JWKSTimeout || e instanceof joseErrors.JWKSInvalid || e.constructor === joseErrors.JOSEError
  );
}
