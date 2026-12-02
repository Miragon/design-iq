/**
 * A stand-in for Microsoft Entra ID, faithful in what decides whether designIQ can
 * sign people and AI clients in with it (docs/on-prem/entra-id.md, checked against
 * Microsoft's documentation and its live endpoints on 2026-11-30):
 *
 * - The issuer names the tenant: `<base>/<tenant>/v2.0` (v2 tokens) and, standing in
 *   for `https://sts.windows.net/<tenant>/`, `<base>/<tenant>/` (v1 tokens).
 * - Discovery only at `<issuer>/.well-known/openid-configuration`: nothing at the RFC
 *   8414 path MCP clients probe first, no `code_challenge_methods_supported` (PKCE
 *   works all the same), `none` not among the token endpoint's auth methods, and no
 *   `registration_endpoint` (no dynamic client registration).
 * - A tenant's keys are published at both key addresses: `discovery/keys` and
 *   `discovery/v2.0/keys` list the same keys for a tenant (compared on 2026-11-30), the
 *   signing key and one published ahead of its rollover, and both token versions are
 *   signed with the same key. The issuer and the audience tell the versions apart.
 * - App registrations: a Web platform (a confidential client, its token request carries
 *   the secret: AADSTS7000218 without, AADSTS7000215 for a wrong one) and a Mobile and
 *   desktop platform (a public client, which must send no secret: AADSTS700025), whose
 *   localhost redirect URIs match on any port (Microsoft: "the port component ... is
 *   ignored for the purposes of matching a localhost redirect URI"), the path still exact.
 *   Expose an API gives an app its Application ID URIs (`identifierUris`, any number) and
 *   its scopes; API permissions with admin consent let another app ask for them
 *   (AADSTS65001 without).
 * - `scope` decides the access token, and a request without one is refused before the
 *   sign-in (AADSTS900144). With only the OpenID Connect scopes the token is a Microsoft
 *   Graph token: `aud` 00000003-0000-0000-c000-000000000000 and a `nonce` in its header,
 *   signed over the nonce's hash, so no one but Graph verifies it. A scope names its
 *   application by one of its identifier URIs or its client id (`<identifier>/<scope>`);
 *   the token is that application's, in the version its registration asks for: v2 (`aud`
 *   the client id, the v2 issuer, `preferred_username`, `azp` the requesting app) or v1
 *   (`aud` the identifier URI, the v1 issuer, `upn`, `appid` the requesting app).
 * - RFC 8707 `resource` next to v2 scopes (what every MCP client sends): accepted only when
 *   it equals an identifier URI (or the client id) of the application the scopes belong
 *   to, with or without one trailing slash; otherwise `invalid_target` AADSTS9010010, also
 *   next to the OpenID Connect scopes alone, and for a path under an identifier URI. That
 *   is what Microsoft's live authorize endpoint answered (probes of 2026-11-30, matched
 *   across all of an app's identifier URIs). The token endpoint checks it the same way at
 *   the code grant and at a refresh: an assumption, Microsoft's token endpoint could not
 *   be probed without a tenant. An app asking for a token for itself with a URI as the
 *   resource is refused (AADSTS90009, Microsoft's error reference).
 * - No `email` in an access token unless an optional claim asks for it; a directory
 *   extension attribute is emitted as `extn.<name>`. A refresh token for `offline_access`.
 * - A person's `oid`, `name` and `preferred_username` only when `profile` was among the
 *   scopes ("to receive this claim for users use the profile scope", Microsoft's access
 *   token claims reference: what Microsoft documents, not probed).
 * - A client id is matched in any case (an upper-case GUID signs in like the lower-case
 *   one), and a token names the client as registered: `azp` and `appid` in lower case
 *   (an assumption, see sameId).
 * - Errors as Entra shows them: one it cannot send back (an unknown client or redirect
 *   URI, no scope) on its own page, the rest back to the redirect URI as `error` and
 *   `error_description` (`AADSTS<n>: ...`); the token endpoint's as JSON.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";

import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const TENANT = "6f1d2c3b-4a59-4e8d-9c7b-0a1b2c3d4e5f";
/** designIQ's app registration: the browser sign-in's client and the API AI clients ask for */
export const CLIENT_ID = "0f9e2b7c-1d2e-4c5b-9a8f-112233445566";
export const CLIENT_SECRET = "entra-test-secret";
export const APP_SCOPE = `api://${CLIENT_ID}/designiq.access`;
/** the AI clients' app registration (docs/on-prem/entra-id.md): a public client */
export const AI_CLIENT_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
export const GRAPH = "00000003-0000-0000-c000-000000000000";

/** an app registration as the tests set it */
export interface AppRegistration {
  /** the Application (client) ID */
  appId: string;
  /** requestedAccessTokenVersion of the API: null and 1 give v1 tokens, 2 gives v2 */
  version: 1 | 2;
  /** optional claims of the access token, by claim name (`email`, `upn`, `extn.gitlabUsername`,
   *  `extn.gitlabUserId`) */
  accessTokenClaims: string[];
  /** Authentication > Web: the redirect URIs of a confidential client */
  redirectUris: string[];
  /** Authentication > Mobile and desktop applications: the redirect URIs of a public client */
  publicRedirectUris: string[];
  /** Expose an API > Application ID URIs (the manifest's identifierUris) */
  identifierUris: string[];
  /** Expose an API > the scopes it defines */
  scopes: string[];
  /** Certificates & secrets: the client secret of a Web client */
  secret?: string;
  /** API permissions with admin consent granted, as `<client id of the API>/<scope>` */
  consented: string[];
}

export interface EntraUser {
  oid: string;
  name: string;
  upn: string;
  email: string;
  /** the directory extension attribute `gitlabUsername` */
  gitlabUsername: string;
  /** the directory extension attribute `gitlabUserId`, an Integer: Microsoft does not say
   *  whether its claim is a JSON number or a string, so a test sets either */
  gitlabUserId: number | string;
}

export interface MockEntra {
  base: string;
  issuerV2: string;
  issuerV1: string;
  jwksV2: string;
  jwksV1: string;
  /** designIQ's app registration (CLIENT_ID): the browser sign-in's Web client and the API */
  app: AppRegistration;
  /** the AI clients' app registration (AI_CLIENT_ID): a public client, designIQ's scope consented */
  aiClients: AppRegistration;
  /** every app registration of the tenant: the two above, and what a test adds */
  apps: AppRegistration[];
  user: EntraUser;
  /** every authorize request's query, latest last */
  authorizeRequests: URLSearchParams[];
  /** every token request's form, latest last */
  tokenRequests: URLSearchParams[];
  /** sign a token like Entra: for Graph, or for designIQ's API in a version, as requested by
   *  designIQ's own client unless `azp` (v2) or `appid` (v1) says otherwise */
  token(kind: "graph" | "v1" | "v2", claims?: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
}

/** text from a request inside an HTML element: no markup of its own (an apostrophe stays one) */
const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** a client id as Entra ID matches it: a GUID in any case (Microsoft's live device code
 *  endpoint took an upper-case client_id like the lower-case one, probed 2026-11-30); a
 *  token names the client as registered, in lower case (an assumption: only a tenant's
 *  real tokens show it) */
const sameId = (registered: string, sent: string | null): boolean =>
  sent !== null && registered.toLowerCase() === sent.toLowerCase();

/** the scopes of OpenID Connect itself, which name no API */
const OIDC_SCOPES = new Set(["openid", "profile", "email", "offline_access"]);

/** what an authorize request was granted: carried by its code, then by a refresh token */
interface Grant {
  clientId: string;
  /** which of the client's platforms the redirect URI belongs to */
  kind: "web" | "public";
  redirectUri: string;
  scope: string;
  /** the API the scopes ask for (undefined: Graph) and the identifier they named it by */
  api?: { app: AppRegistration; identifier: string; names: string[] };
  challenge: string;
  method: string;
  nonce?: string;
}

/** an Entra error: its AADSTS code, the OAuth error and the text */
type AadError = [code: string, error: string, text: string];

export async function startMockEntra(): Promise<MockEntra> {
  // the tenant's signing key, and the next one, published ahead of the rollover
  const shared = await generateKeyPair("RS256");
  const next = await generateKeyPair("RS256");
  const jwk = async (key: CryptoKey, kid: string) => ({ ...(await exportJWK(key)), kid, use: "sig", kty: "RSA" });
  const keys = [
    await jwk(shared.publicKey as CryptoKey, "shared-key"),
    await jwk(next.publicKey as CryptoKey, "next-key"),
  ];

  const app: AppRegistration = {
    appId: CLIENT_ID,
    version: 2,
    accessTokenClaims: [],
    redirectUris: [],
    publicRedirectUris: [],
    identifierUris: [`api://${CLIENT_ID}`],
    scopes: ["designiq.access"],
    secret: CLIENT_SECRET,
    consented: [],
  };
  const aiClients: AppRegistration = {
    appId: AI_CLIENT_ID,
    version: 2,
    accessTokenClaims: [],
    redirectUris: [],
    publicRedirectUris: ["http://localhost/callback"],
    identifierUris: [],
    scopes: [],
    consented: [`${CLIENT_ID}/designiq.access`],
  };
  const apps = [app, aiClients];
  const user: EntraUser = {
    oid: "11111111-2222-4333-8444-555555555555",
    name: "Erika Mustermann",
    upn: "erika.mustermann@acme.example",
    email: "erika.mustermann@acme.example",
    gitlabUsername: "erika",
    gitlabUserId: 42,
  };
  const authorizeRequests: URLSearchParams[] = [];
  const tokenRequests: URLSearchParams[] = [];
  const codes = new Map<string, Grant>();
  const refreshTokens = new Map<string, Grant>();
  let base = "";
  const issuerV2 = (): string => `${base}/${TENANT}/v2.0`;
  const issuerV1 = (): string => `${base}/${TENANT}/`;

  const optional = (api: AppRegistration): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const claim of api.accessTokenClaims) {
      if (claim === "email") out.email = user.email;
      else if (claim === "upn") out.upn = user.upn;
      else if (claim === "extn.gitlabUsername") out["extn.gitlabUsername"] = user.gitlabUsername;
      else if (claim === "extn.gitlabUserId") out["extn.gitlabUserId"] = user.gitlabUserId;
    }
    return out;
  };

  const sign = async (
    claims: Record<string, unknown>,
    key: CryptoKey,
    kid: string,
    header: Record<string, unknown> = {},
  ): Promise<string> => {
    const jwt = new SignJWT(claims).setProtectedHeader({ alg: "RS256", typ: "JWT", kid, ...header }).setIssuedAt();
    // a test that asks for an expired token gets one
    return (claims.exp === undefined ? jwt.setNotBefore("0s").setExpirationTime("75m") : jwt).sign(key);
  };

  /** the claims a person's token carries only when the `profile` scope was asked for: "to
   *  receive this claim for users use the profile scope" (`oid`), "To receive this claim,
   *  use the profile scope" (`name`, `preferred_username`), Microsoft's access token claims
   *  reference */
  const profileClaims = (version: 1 | 2, profile: boolean): Record<string, unknown> =>
    profile ? { oid: user.oid, name: user.name, ...(version === 2 ? { preferred_username: user.upn } : {}) } : {};

  /** an access token of `api` (designIQ's unless said), requested by `client`, with the
   *  profile claims when `profile` was among the scopes asked for (a test's direct token:
   *  the browser sign-in's scopes, which have it) */
  const apiToken = (
    version: 1 | 2,
    api: AppRegistration,
    client: string,
    identifier: string,
    scp: string,
    extra: Record<string, unknown> = {},
    profile = true,
  ): Promise<string> =>
    version === 2
      ? sign(
          {
            aud: api.appId,
            iss: issuerV2(),
            tid: TENANT,
            sub: "pairwise-subject-v2",
            azp: client,
            ...profileClaims(2, profile),
            scp,
            ver: "2.0",
            ...optional(api),
            ...extra,
          },
          shared.privateKey as CryptoKey,
          "shared-key",
        )
      : sign(
          {
            aud: identifier,
            iss: issuerV1(),
            tid: TENANT,
            sub: "pairwise-subject-v1",
            appid: client,
            ...profileClaims(1, profile),
            upn: user.upn,
            unique_name: user.upn,
            scp,
            ver: "1.0",
            ...optional(api),
            ...extra,
          },
          shared.privateKey as CryptoKey,
          "shared-key",
        );

  const graphToken = async (extra: Record<string, unknown> = {}): Promise<string> => {
    // Graph's own format: the header's nonce is replaced by its hash before signing,
    // so the token as sent does not verify against the tenant's keys
    const nonce = randomBytes(24).toString("base64url");
    const hashed = createHash("sha256").update(nonce).digest("base64url");
    const signed = await sign(
      {
        aud: GRAPH,
        iss: issuerV1(),
        tid: TENANT,
        oid: user.oid,
        name: user.name,
        upn: user.upn,
        scp: "openid profile email User.Read",
        ver: "1.0",
        ...extra,
      },
      shared.privateKey as CryptoKey,
      "shared-key",
      { nonce: hashed },
    );
    const [header, payload, signature] = signed.split(".");
    const decoded = JSON.parse(Buffer.from(header!, "base64url").toString()) as Record<string, unknown>;
    const sent = Buffer.from(JSON.stringify({ ...decoded, nonce })).toString("base64url");
    return `${sent}.${payload}.${signature}`;
  };

  const token = (kind: "graph" | "v1" | "v2", extra: Record<string, unknown> = {}): Promise<string> =>
    kind === "graph"
      ? graphToken(extra)
      : apiToken(kind === "v2" ? 2 : 1, app, CLIENT_ID, `api://${CLIENT_ID}`, "designiq.access", extra);

  /** a localhost or 127.0.0.1 redirect URI without its port: Entra ignores the port there */
  const loopback = (uri: string): string => {
    try {
      const u = new URL(uri);
      if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
        return `http://${u.hostname}${u.pathname}${u.search}`;
      }
    } catch {
      /* no URL: compared as it is */
    }
    return uri;
  };

  /** the platform a redirect URI is registered on, if any */
  const platformOf = (client: AppRegistration, redirectUri: string): Grant["kind"] | undefined => {
    if (client.redirectUris.includes(redirectUri)) return "web";
    if (client.publicRedirectUris.some((r) => loopback(r) === loopback(redirectUri))) return "public";
    return undefined;
  };

  /** the API a scope string asks for: undefined for Graph's (the OpenID Connect scopes alone,
   *  a bare scope), the application and its scope names, or an error */
  const resolveScopes = (scope: string): { api?: Grant["api"] } | { error: AadError } => {
    let api: Grant["api"];
    for (const s of scope.split(" ").filter(Boolean)) {
      if (OIDC_SCOPES.has(s)) continue;
      // the longest identifier of any app that the scope starts with names its application
      let found: { app: AppRegistration; identifier: string } | undefined;
      for (const candidate of apps) {
        for (const identifier of [...candidate.identifierUris, candidate.appId]) {
          if (s.startsWith(`${identifier}/`) && (!found || identifier.length > found.identifier.length)) {
            found = { app: candidate, identifier };
          }
        }
      }
      if (!found) {
        if (!s.includes("/") || s.startsWith("https://graph.microsoft.com/")) continue;
        return {
          error: [
            "AADSTS500011",
            "invalid_resource",
            `The resource principal named ${s.slice(0, s.lastIndexOf("/"))} was not found in the tenant named ${TENANT}.`,
          ],
        };
      }
      const name = s.slice(found.identifier.length + 1);
      if (name !== ".default" && !found.app.scopes.includes(name)) {
        return {
          error: [
            "AADSTS70011",
            "invalid_scope",
            `The provided value for the input parameter 'scope' isn't valid: ${s}.`,
          ],
        };
      }
      if (api && api.app !== found.app) {
        return {
          error: ["AADSTS70011", "invalid_scope", "The scopes name more than one resource."],
        };
      }
      api = { app: found.app, identifier: api?.identifier ?? found.identifier, names: [...(api?.names ?? []), name] };
    }
    return { api };
  };

  const noSlash = (s: string): string => (s.endsWith("/") ? s.slice(0, -1) : s);
  /** the RFC 8707 resource next to the scopes: refused unless it names the scopes' application */
  const resourceProblem = (resource: string | null, api: Grant["api"]): AadError | undefined => {
    if (!resource) return undefined;
    const identifiers = api ? [...api.app.identifierUris, api.app.appId] : [];
    if (identifiers.some((identifier) => noSlash(identifier) === noSlash(resource))) return undefined;
    return [
      "AADSTS9010010",
      "invalid_target",
      "The resource parameter provided in the request doesn't match with the requested scopes.",
    ];
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    /** what Entra cannot send back to the client: its own page, the code in its text */
    const errorPage = (code: string, text: string): void => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        "<!doctype html><title>Sign in to your account</title>" +
          `<p>Sorry, but we're having trouble signing you in.</p><p>${code}: ${escapeHtml(text)}</p>`,
      );
    };
    const redirectError = (redirectUri: string, state: string | null, [code, error, text]: AadError): void => {
      const back = new URL(redirectUri);
      back.searchParams.set("error", error);
      back.searchParams.set("error_description", `${code}: ${text}`);
      if (state) back.searchParams.set("state", state);
      res.writeHead(302, { location: back.toString() });
      res.end();
    };
    const tokenError = (status: number, [code, error, text]: AadError): void =>
      json(status, { error, error_description: `${code}: ${text}`, error_codes: [Number(code.slice(6))] });
    const p = url.pathname;
    if (p === `/${TENANT}/v2.0/.well-known/openid-configuration`) {
      return json(200, {
        issuer: issuerV2(),
        authorization_endpoint: `${base}/${TENANT}/oauth2/v2.0/authorize`,
        token_endpoint: `${base}/${TENANT}/oauth2/v2.0/token`,
        jwks_uri: `${base}/${TENANT}/discovery/v2.0/keys`,
        end_session_endpoint: `${base}/${TENANT}/oauth2/v2.0/logout`,
        userinfo_endpoint: "https://graph.microsoft.com/oidc/userinfo",
        token_endpoint_auth_methods_supported: ["client_secret_post", "private_key_jwt", "client_secret_basic"],
        response_types_supported: ["code", "id_token", "code id_token", "id_token token"],
        scopes_supported: ["openid", "profile", "email", "offline_access"],
        subject_types_supported: ["pairwise"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (p === `/${TENANT}/.well-known/openid-configuration`) {
      return json(200, {
        issuer: issuerV1(),
        authorization_endpoint: `${base}/${TENANT}/oauth2/authorize`,
        token_endpoint: `${base}/${TENANT}/oauth2/token`,
        jwks_uri: `${base}/${TENANT}/discovery/keys`,
        token_endpoint_auth_methods_supported: ["client_secret_post", "private_key_jwt", "client_secret_basic"],
      });
    }
    if (p === `/${TENANT}/discovery/v2.0/keys` || p === `/${TENANT}/discovery/keys`) return json(200, { keys });
    if (p === `/${TENANT}/oauth2/v2.0/authorize`) {
      const q = url.searchParams;
      authorizeRequests.push(q);
      const client = apps.find((a) => sameId(a.appId, q.get("client_id")));
      if (!client) {
        return errorPage(
          "AADSTS700016",
          `Application with identifier '${q.get("client_id") ?? ""}' was not found in the directory.`,
        );
      }
      const redirectUri = q.get("redirect_uri") ?? "";
      const kind = platformOf(client, redirectUri);
      if (!kind) {
        return errorPage(
          "AADSTS50011",
          `The redirect URI '${redirectUri}' specified in the request does not match the redirect URIs configured for the application.`,
        );
      }
      const state = q.get("state");
      if (q.get("response_type") !== "code") {
        return redirectError(redirectUri, state, [
          "AADSTS700054",
          "unsupported_response_type",
          "response_type is not enabled",
        ]);
      }
      const scope = q.get("scope") ?? "";
      if (!scope.trim()) {
        return errorPage("AADSTS900144", "The request body must contain the following parameter: 'scope'.");
      }
      const resolved = resolveScopes(scope);
      if ("error" in resolved) return redirectError(redirectUri, state, resolved.error);
      const { api } = resolved;
      const target = resourceProblem(q.get("resource"), api);
      if (target) return redirectError(redirectUri, state, target);
      if (api && api.app === client && q.get("resource") && q.get("resource") !== client.appId) {
        return redirectError(redirectUri, state, [
          "AADSTS90009",
          "invalid_request",
          "The application is requesting a token for itself. This scenario is supported only if the resource that's specified is using the GUID-based application ID.",
        ]);
      }
      // another application's scopes need its admin consent: designIQ asks for its own
      if (api && api.app !== client) {
        const consented = api.names.every(
          (name) =>
            client.consented.includes(`${api.app.appId}/${name}`) ||
            (name === ".default" && client.consented.some((c) => c.startsWith(`${api.app.appId}/`))),
        );
        if (!consented) {
          return redirectError(redirectUri, state, [
            "AADSTS65001",
            "consent_required",
            `The user or administrator has not consented to use the application with ID '${client.appId}'.`,
          ]);
        }
      }
      // the person signs in at once
      const code = randomBytes(16).toString("hex");
      codes.set(code, {
        clientId: client.appId,
        kind,
        redirectUri,
        scope,
        api,
        challenge: q.get("code_challenge") ?? "",
        method: q.get("code_challenge_method") ?? "plain",
        nonce: q.get("nonce") ?? undefined,
      });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      if (state) back.searchParams.set("state", state);
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (p === `/${TENANT}/oauth2/v2.0/token` && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const form = new URLSearchParams(Buffer.concat(chunks).toString());
      tokenRequests.push(form);
      let clientId = form.get("client_id");
      let secret = form.get("client_secret");
      const basic = req.headers.authorization;
      if (basic?.startsWith("Basic ")) {
        const [id, s] = Buffer.from(basic.slice(6), "base64").toString().split(":");
        clientId = decodeURIComponent(id ?? "");
        secret = decodeURIComponent(s ?? "");
      }
      let grant: Grant | undefined;
      if (form.get("grant_type") === "authorization_code") {
        grant = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        if (!grant || !sameId(grant.clientId, clientId)) {
          return tokenError(400, [
            "AADSTS70008",
            "invalid_grant",
            "The provided authorization code or refresh token has expired due to inactivity or was already used.",
          ]);
        }
        if (form.get("redirect_uri") !== grant.redirectUri) {
          return tokenError(400, ["AADSTS500112", "invalid_grant", "The reply address does not match."]);
        }
        const verifier = form.get("code_verifier") ?? "";
        const expected = grant.method === "S256" ? createHash("sha256").update(verifier).digest("base64url") : verifier;
        if (!grant.challenge || expected !== grant.challenge) {
          return tokenError(400, [
            "AADSTS501481",
            "invalid_grant",
            "The Code_Verifier does not match the code_challenge supplied in the authorization request.",
          ]);
        }
      } else if (form.get("grant_type") === "refresh_token") {
        grant = refreshTokens.get(form.get("refresh_token") ?? "");
        if (!grant || !sameId(grant.clientId, clientId)) {
          return tokenError(400, [
            "AADSTS70008",
            "invalid_grant",
            "The provided authorization code or refresh token has expired due to inactivity or was already used.",
          ]);
        }
      } else {
        return tokenError(400, [
          "AADSTS70003",
          "unsupported_grant_type",
          "The app requested an unsupported grant type.",
        ]);
      }
      const client = apps.find((a) => a.appId === grant.clientId)!;
      if (grant.kind === "public" && secret) {
        return tokenError(400, [
          "AADSTS700025",
          "invalid_client",
          "Client is public so neither 'client_assertion' nor 'client_secret' should be presented.",
        ]);
      }
      if (grant.kind === "web" && secret !== client.secret) {
        return tokenError(
          401,
          secret
            ? ["AADSTS7000215", "invalid_client", "Invalid client secret provided."]
            : [
                "AADSTS7000218",
                "invalid_client",
                "The request body must contain the following parameter: 'client_assertion' or 'client_secret'.",
              ],
        );
      }
      // the resource is checked as at the authorize endpoint (an assumption, see above)
      const target = resourceProblem(form.get("resource"), grant.api);
      if (target) return tokenError(400, target);
      const scopes = grant.scope.split(" ").filter(Boolean);
      const api = grant.api;
      const access = api
        ? await apiToken(
            api.app.version,
            api.app,
            client.appId,
            api.identifier,
            api.names.join(" "),
            {},
            scopes.includes("profile"),
          )
        : await graphToken();
      const body: Record<string, unknown> = {
        token_type: "Bearer",
        scope: api ? api.names.map((n) => `${api.identifier}/${n}`).join(" ") : "openid profile email User.Read",
        expires_in: 4500,
        access_token: access,
      };
      if (scopes.includes("offline_access")) {
        const refresh = randomBytes(24).toString("hex");
        refreshTokens.set(refresh, grant);
        body.refresh_token = refresh;
      }
      if (scopes.includes("openid")) {
        body.id_token = await sign(
          {
            aud: client.appId,
            iss: issuerV2(),
            tid: TENANT,
            oid: user.oid,
            sub: "pairwise-subject-id",
            name: user.name,
            preferred_username: user.upn,
            ...(scopes.includes("email") ? { email: user.email } : {}),
            ...(grant.nonce ? { nonce: grant.nonce } : {}),
            ver: "2.0",
          },
          shared.privateKey as CryptoKey,
          "shared-key",
        );
      }
      return json(200, body);
    }
    return json(404, { error: "not_found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    base,
    issuerV2: issuerV2(),
    issuerV1: issuerV1(),
    jwksV2: `${base}/${TENANT}/discovery/v2.0/keys`,
    jwksV1: `${base}/${TENANT}/discovery/keys`,
    app,
    aiClients,
    apps,
    user,
    authorizeRequests,
    tokenRequests,
    token,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
