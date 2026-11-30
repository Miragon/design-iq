/**
 * Interactive browser OIDC login (authorization-code + PKCE) — the second
 * resident of the auth/ landing zone (docs/extending/sso.md), next to the
 * bearer-JWT resource server (oidc.ts). Vendor-neutral by construction: no
 * provider SDK, only the standard endpoints — Keycloak, Entra ID, WorkOS
 * AuthKit and any other OIDC-conformant IdP are pure configuration. Entra ID needs
 * `scope` to name a scope of designIQ's own app registration, or its access token is
 * Microsoft Graph's (LIVE_OIDC_SCOPE, auth/entra.ts).
 *
 * This module owns the OAuth mechanics ONLY (authorize URL, code→token
 * exchange, endpoint discovery). What comes back is an ACCESS TOKEN that the
 * existing resource-server verifier (auth/oidc.ts) validates exactly like an
 * MCP bearer — same issuer/audience/login-claim contract, same fail-closed
 * rules, same cell-mode tenant gate. One identity contract, two entrances.
 *
 * PKCE is ALWAYS on (RFC 7636 — required for public clients, recommended for
 * confidential ones). A client secret is optional: absent → public client
 * (WorkOS AuthKit, Keycloak public clients); present → sent in the token
 * request body (client_secret_post — the broadly supported variant).
 *
 * Endpoints come from OIDC discovery (`<issuer>/.well-known/openid-configuration`),
 * fetched lazily on first login and cached; explicit URL overrides win
 * (air-gapped deployments where the issuer URL isn't reachable from the host).
 *
 * A sign-out ends the host's session; the IdP's stays, as single sign-on does
 * everywhere (signing in again then asks for no password). `logout: "idp"`
 * (LIVE_OIDC_LOGOUT=idp) ends the IdP's session too: RP-initiated logout, the
 * browser goes to the IdP's end_session_endpoint with the client id and back
 * to the host after. Off by default: at Entra ID it signs the person out of
 * every Microsoft application in that browser.
 */
import { AppError } from "@designiq/http-kit";

export interface OidcLoginConfig {
  /** the IdP (same issuer the resource-server verifier is configured with) */
  issuer: string;
  clientId: string;
  /** absent → public client + PKCE only */
  clientSecret?: string;
  /** explicit endpoint overrides — skip discovery entirely when both are set */
  authorizeUrl?: string;
  tokenUrl?: string;
  /** login-button label in the web client (default "SSO") */
  label?: string;
  /** authorize scope (default "openid profile email") */
  scope?: string;
  /** "idp": a sign-out ends the IdP's session too (RP-initiated logout); default: the host's only */
  logout?: "idp" | "local";
  /** explicit end_session_endpoint (default: discovery) */
  endSessionUrl?: string;
  /** where a failed end-session discovery is told (default: console.log) */
  log?: (line: string) => void;
}

export interface OidcLogin {
  label: string;
  /** the IdP authorize URL for a browser redirect (discovery-lazy) */
  authorizeUrl(redirectUri: string, state: string, codeChallenge: string): Promise<string>;
  /** redeem the callback code for the access token (server-side) */
  exchangeCode(code: string, redirectUri: string, codeVerifier: string): Promise<{ accessToken: string }>;
  /** where the browser ends the IdP's session after a sign-out and comes back to
   *  `postLogoutRedirectUri`; undefined when the IdP's session stays (the default,
   *  or an IdP that names no end_session_endpoint). Present with `logout: "idp"` only */
  endSessionUrl?(postLogoutRedirectUri: string): Promise<string | undefined>;
}

/** the discovery document's fields the login reads */
interface Discovery {
  authorization_endpoint?: string;
  token_endpoint?: string;
  end_session_endpoint?: string;
}

/** how long the discovery document may take: a sign-out waits for it (an IdP that
 *  hangs must not hold the sign-out's answer, nor a sign-in, for minutes) */
const DISCOVERY_TIMEOUT_MS = 10_000;

export function makeOidcLogin(cfg: OidcLoginConfig): OidcLogin {
  const issuer = cfg.issuer.replace(/\/+$/, "");
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
  let discovered: Promise<Discovery> | undefined;
  let endpoints: Promise<{ authorize: string; token: string }> | undefined;

  /** the discovery document, once: a failed fetch resets the cache, so the next call retries */
  const discover = (): Promise<Discovery> => {
    discovered ??= (async () => {
      const res = await fetch(discoveryUrl, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as Discovery;
    })();
    return discovered.catch((e) => {
      discovered = undefined;
      throw e;
    });
  };

  const resolveEndpoints = (): Promise<{ authorize: string; token: string }> => {
    if (cfg.authorizeUrl && cfg.tokenUrl) return Promise.resolve({ authorize: cfg.authorizeUrl, token: cfg.tokenUrl });
    endpoints ??= (async () => {
      const url = discoveryUrl;
      let doc: Discovery;
      try {
        doc = await discover();
      } catch (e) {
        throw new AppError(
          "auth/idp-discovery-failed",
          `OIDC discovery at ${url} failed — set LIVE_OIDC_AUTHORIZE_URL + LIVE_OIDC_TOKEN_URL explicitly if the issuer is not reachable`,
          {
            status: 502,
            expose: true,
            cause: e,
          },
        );
      }
      const authorize = cfg.authorizeUrl ?? doc.authorization_endpoint;
      const token = cfg.tokenUrl ?? doc.token_endpoint;
      if (!authorize || !token) {
        throw new AppError(
          "auth/idp-discovery-failed",
          `the IdP's discovery document carries no authorization/token endpoint`,
          {
            status: 502,
            expose: true,
          },
        );
      }
      return { authorize, token };
    })();
    return endpoints.catch((e) => {
      endpoints = undefined; // never cache a failure
      discovered = undefined; // a document without the endpoints is fetched again too
      throw e;
    });
  };

  const log = cfg.log ?? ((line: string) => console.log(line));
  /** RP-initiated logout (OpenID Connect RP-Initiated Logout 1.0): the client id
   *  names the client whose registered post-logout URIs the IdP checks the return
   *  against (Keycloak asks the person to confirm the sign-out without an
   *  id_token_hint, which the host does not keep; Entra ID asks which account) */
  const endSessionUrl = async (postLogoutRedirectUri: string): Promise<string | undefined> => {
    let endpoint = cfg.endSessionUrl;
    if (!endpoint) {
      try {
        endpoint = (await discover()).end_session_endpoint;
      } catch (e) {
        log(`oidc logout: discovery at ${discoveryUrl} failed (${(e as Error).message}): the IdP session stays`);
        return undefined;
      }
    }
    if (!endpoint) {
      log("oidc logout: the IdP names no end_session_endpoint (set LIVE_OIDC_LOGOUT_URL): its session stays");
      return undefined;
    }
    const u = new URL(endpoint);
    u.searchParams.set("client_id", cfg.clientId);
    u.searchParams.set("post_logout_redirect_uri", postLogoutRedirectUri);
    return u.toString();
  };

  return {
    label: cfg.label ?? "SSO",
    ...(cfg.logout === "idp" ? { endSessionUrl } : {}),

    async authorizeUrl(redirectUri, state, codeChallenge) {
      const { authorize } = await resolveEndpoints();
      const u = new URL(authorize);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", cfg.clientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", cfg.scope ?? "openid profile email");
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    },

    async exchangeCode(code, redirectUri, codeVerifier) {
      const { token } = await resolveEndpoints();
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: cfg.clientId,
        code_verifier: codeVerifier,
      });
      if (cfg.clientSecret) body.set("client_secret", cfg.clientSecret);
      let res: Response;
      try {
        res = await fetch(token, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: body.toString(),
        });
      } catch (e) {
        // the IdP's token endpoint is unreachable (a proxy, an internal CA, DNS):
        // the host's problem, not the user's, and the cause goes to the log
        throw new AppError(
          "auth/idp-unreachable",
          "the identity provider could not be reached to complete the sign-in",
          { status: 502, expose: true, cause: e },
        );
      }
      if (!res.ok) {
        // a reloaded callback (used code) or an expired code lands here — a
        // user-facing 401 with a fresh-login hint, never a raw 500. The IdP's
        // error detail goes to the log only (may echo request internals).
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        console.log(`oidc login: code exchange → ${res.status}: ${detail}`);
        throw new AppError("auth/code-exchange-failed", "sign-in could not be completed — try again", {
          status: 401,
          expose: true,
        });
      }
      const grant = (await res.json()) as { access_token?: string };
      if (!grant.access_token) {
        throw new AppError("auth/code-exchange-failed", "the IdP's token response carries no access_token", {
          status: 401,
          expose: true,
        });
      }
      return { accessToken: grant.access_token };
    },
  };
}
