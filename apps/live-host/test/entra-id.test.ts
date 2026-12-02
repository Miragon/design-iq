/**
 * Microsoft Entra ID as the Live Host's identity provider (docs/on-prem/entra-id.md),
 * against a stand-in that behaves like Entra in every point the sign-in depends on
 * (test/entra-idp.ts): a Graph token for the OpenID Connect scopes alone, the app's
 * own token for a scope of its API, v1 and v2 issuers (the tenant's keys at both key
 * addresses), no email in an access token, no dynamic client registration and no RFC
 * 8414 metadata, a scope required and the RFC 8707 resource taken only when it is an
 * identifier URI of the scope's application.
 *
 * A misconfigured app registration or host is told what to change, at boot where
 * the configuration shows it, at the sign-in and on a bearer where only the token does.
 * AI clients sign in at Entra ID directly with the documented configuration: the MCP
 * client library from apps/live-host's own dependencies, against the real server.ts.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildDiscoveryUrls,
  Client,
  discoverOAuthServerInfo,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  registerClient,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { decodeJwt } from "jose";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { apiScopes, entraBootProblem, entraIssuer, entraMcpProblems } from "../src/auth/entra.ts";
import { makeOidcVerifier } from "../src/auth/oidc.ts";
import { makeOidcLogin } from "../src/auth/oidc-login.ts";
import { startupWarningLines } from "../src/domain/startup-report.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";
import type { GitProvider } from "../src/ports/git-provider.ts";
import {
  AI_CLIENT_ID,
  APP_SCOPE,
  type AppRegistration,
  CLIENT_ID,
  CLIENT_SECRET,
  GRAPH,
  type MockEntra,
  startMockEntra,
  TENANT,
} from "./entra-idp.ts";
import { tempDir } from "./temp-dir.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PUBLIC_URL = "http://live.test";

let entra: MockEntra;
const servers: Server[] = [];
/** the folders the hosts below serve as their web app, removed after the file's last test */
const webDists: string[] = [];
before(async () => {
  entra = await startMockEntra();
  entra.app.redirectUris.push(`${PUBLIC_URL}/auth/oidc/callback`);
});
after(async () => {
  for (const s of servers) await new Promise((r) => s.close(r));
  await entra.close();
  for (const dir of webDists) rmSync(dir, { recursive: true, force: true });
});

interface HostConfig {
  issuer: string;
  jwksUrl: string;
  audience: string | string[];
  loginClaim: string;
  scope?: string;
  /** the v2.0 endpoints, named because a v1 issuer's discovery names v1 ones */
  explicitEndpoints?: boolean;
  /** LIVE_OIDC_ALLOWED_CLIENTS */
  allowedClients?: string[];
}

/** the API as server.ts wires it for this configuration of LIVE_OIDC_* */
function host(cfg: HostConfig): { base: string; sessions: SessionStore } {
  const sessions = new SessionStore(new DatabaseSync(":memory:"));
  const webDist = tempDir("designiq-webdist-");
  webDists.push(webDist);
  const opts: ApiOptions = {
    webDist,
    publicUrl: PUBLIC_URL,
    github: {} as GitProvider,
    sessions,
    registry: { get: () => undefined, list: () => [] } as unknown as ApiOptions["registry"],
    workspaces: {} as ApiOptions["workspaces"],
    access: { canWrite: async () => true } as unknown as ApiOptions["access"],
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: () => Promise.reject(new Error("not used")),
    maxDocBytes: 8_000_000,
    strangerLine: () => {},
    oidc: {
      issuer: cfg.issuer,
      verify: makeOidcVerifier({
        issuer: cfg.issuer,
        jwksUrl: cfg.jwksUrl,
        audience: [...(Array.isArray(cfg.audience) ? cfg.audience : [cfg.audience]), `${PUBLIC_URL}/mcp`],
        loginClaim: cfg.loginClaim,
        ...(cfg.allowedClients ? { allowedClients: cfg.allowedClients } : {}),
      }),
    },
    oidcLogin: makeOidcLogin({
      issuer: cfg.issuer,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      ...(cfg.scope ? { scope: cfg.scope } : {}),
      ...(cfg.explicitEndpoints
        ? {
            authorizeUrl: `${entra.base}/${TENANT}/oauth2/v2.0/authorize`,
            tokenUrl: `${entra.base}/${TENANT}/oauth2/v2.0/token`,
          }
        : {}),
      log: () => {},
    }),
  };
  const server = startApi(0, opts);
  servers.push(server);
  return {
    get base() {
      return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    },
    sessions,
  } as { base: string; sessions: SessionStore };
}

const V2: Omit<HostConfig, "loginClaim"> = {
  issuer: "",
  jwksUrl: "",
  audience: CLIENT_ID,
  scope: `openid profile email ${APP_SCOPE}`,
};
const v2 = (more: Partial<HostConfig> = {}): HostConfig => ({
  ...V2,
  issuer: entra.issuerV2,
  jwksUrl: entra.jwksV2,
  loginClaim: "extn.gitlabUsername",
  ...more,
});

/** a browser's sign-in: the host's redirect, Entra's (it signs the person in at once), the callback */
async function signIn(base: string): Promise<Response> {
  const start = await fetch(`${base}/auth/oidc`, { redirect: "manual" });
  assert.equal(start.status, 302, await start.clone().text());
  const cookies = start.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const atEntra = await fetch(start.headers.get("location")!, { redirect: "manual" });
  assert.equal(atEntra.status, 302, await atEntra.text());
  const back = new URL(atEntra.headers.get("location")!);
  return fetch(`${base}/auth/oidc/callback${back.search}`, { redirect: "manual", headers: { cookie: cookies } });
}

const sessionOf = (res: Response): string | undefined =>
  res.headers
    .getSetCookie()
    .find((c) => c.startsWith("designiq_sid="))
    ?.split(";")[0]
    ?.slice("designiq_sid=".length);

test("with only the OpenID Connect scopes Entra issues a Graph token: the sign-in is refused, naming LIVE_OIDC_SCOPE", async () => {
  entra.app.version = 2;
  const { base } = host(v2({ scope: "openid profile email" }));
  const res = await signIn(base);
  assert.equal(res.status, 401);
  const page = await res.text();
  assert.match(page, /issued this token for Microsoft Graph, which only Graph can verify, not for designIQ/);
  assert.match(page, /LIVE_OIDC_SCOPE=openid profile email api:\/\/&lt;client id&gt;\/&lt;scope&gt;/);
  assert.equal(sessionOf(res), undefined);
  // what Entra did: the token was Graph's, and its header carries the nonce only Graph's tokens have
  assert.equal(entra.authorizeRequests.at(-1)?.get("scope"), "openid profile email");
});

test("a token for the app's own scope signs the person in: v2 issuer, the client id as audience, the login from a directory extension", async () => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUsername"];
  const { base, sessions } = host(v2());
  const res = await signIn(base);
  assert.equal(res.status, 302, await res.text());
  assert.equal(res.headers.get("location"), "/");
  const session = sessions.get(sessionOf(res));
  assert.equal(session?.user.login, "erika");
  assert.equal(session?.user.name, "Erika Mustermann");
  assert.equal(entra.authorizeRequests.at(-1)?.get("scope"), `openid profile email ${APP_SCOPE}`);
  assert.equal(entra.authorizeRequests.at(-1)?.get("resource"), null, "the browser sign-in sends no resource");

  // the same token as an AI client's bearer: the one identity contract
  const bearer = await entra.token("v2");
  const claims = decodeJwt(bearer);
  assert.equal(claims.email, undefined, "Entra puts no email into an access token unless asked to");
  assert.equal(claims.iss, `${entra.base}/${TENANT}/v2.0`, "the issuer names the tenant");
  const me = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${bearer}` } });
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { user: { login: string } }).user.login, "erika");
});

test("a v1 token on a v2 configuration: refused, naming requestedAccessTokenVersion", async () => {
  entra.app.version = 1;
  entra.app.accessTokenClaims = ["extn.gitlabUsername"];
  try {
    const res = await signIn(host(v2()).base);
    assert.equal(res.status, 401);
    const page = await res.text();
    assert.match(page, /its issuer: http:\/\/127\.0\.0\.1:\d+\/6f1d2c3b-4a59-4e8d-9c7b-0a1b2c3d4e5f\//);
    assert.match(page, /Entra ID issued a v1 access token: set requestedAccessTokenVersion to 2/);
  } finally {
    entra.app.version = 2;
  }
});

test("a v1 configuration takes v1 tokens: the v1 issuer, its key address, the App ID URI, the v2.0 endpoints", async () => {
  entra.app.version = 1;
  entra.app.accessTokenClaims = ["extn.gitlabUsername"];
  try {
    const { base, sessions } = host({
      issuer: entra.issuerV1,
      jwksUrl: entra.jwksV1,
      audience: `api://${CLIENT_ID}`,
      loginClaim: "extn.gitlabUsername",
      scope: `openid profile email ${APP_SCOPE}`,
      explicitEndpoints: true,
    });
    const res = await signIn(base);
    assert.equal(res.status, 302, await res.text());
    assert.equal(sessions.get(sessionOf(res))?.user.login, "erika");
  } finally {
    entra.app.version = 2;
  }
});

test("a v2 token on a v1 configuration names the v2 issuer to set", async () => {
  const verify = makeOidcVerifier({
    issuer: entra.issuerV1,
    jwksUrl: entra.jwksV1,
    audience: `api://${CLIENT_ID}`,
    loginClaim: "extn.gitlabUsername",
  });
  await assert.rejects(verify(await entra.token("v2")), (e: Error & { code?: string }) => {
    assert.equal(e.code, "auth/wrong-issuer");
    assert.ok(e.message.includes(`set LIVE_OIDC_ISSUER to ${entra.issuerV2} `), e.message);
    return true;
  });
});

test("without the optional claim the login claim is missing, and the refusal names the claims the token has", async () => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = [];
  const res = await signIn(host(v2()).base);
  assert.equal(res.status, 401);
  const page = await res.text();
  assert.match(page, /Token carries no &#39;extn\.gitlabUsername&#39; claim/);
  assert.match(
    page,
    /the token&#39;s claims: aud, azp, exp, iat, iss, name, nbf, oid, preferred_username, scp, sub, tid, ver/,
  );
  assert.doesNotMatch(page, /erika\.mustermann@/, "names only, never a value");
});

test("an audience the host does not accept is named, with the forms Entra ID uses", async () => {
  entra.app.accessTokenClaims = ["extn.gitlabUsername"];
  const res = await signIn(host(v2({ audience: PUBLIC_URL })).base);
  assert.equal(res.status, 401);
  const page = await res.text();
  assert.match(page, new RegExp(`its audience: ${CLIENT_ID}`));
  assert.match(page, /the client id for a v2 token, the App ID URI for a v1 token/);
});

test("a browser sign-in whose client LIVE_OIDC_ALLOWED_CLIENTS does not list: 401 at the callback, and a security line", async (t) => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUsername"];
  // the callback's refusals go to the throttled stranger line, all but this one: a token
  // the IdP signed for designIQ's audience, issued to a client the host does not take
  const warned: string[] = [];
  t.mock.method(console, "warn", (line: unknown) => void warned.push(String(line)));
  // server.ts refuses to start with such a list (it lacks LIVE_OIDC_CLIENT_ID); the API
  // alone shows what a token of an unlisted client meets at the callback
  const { base } = host(v2({ allowedClients: [AI_CLIENT_ID] }));
  const res = await signIn(base);
  assert.equal(res.status, 401);
  assert.equal(sessionOf(res), undefined);
  assert.match(await res.text(), /LIVE_OIDC_ALLOWED_CLIENTS does not list/);
  assert.ok(
    warned.some((line) =>
      line.startsWith(
        `security: 401 auth/client-not-allowed on GET /auth/oidc/callback: token issued to the client application ${CLIENT_ID}`,
      ),
    ),
    warned.join("\n"),
  );
});

test("a Graph token as an AI client's bearer: 401 with the reason in the challenge (RFC 6750)", async () => {
  const { base } = host(v2());
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await entra.token("graph")}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(res.status, 401);
  const body = (await res.json()) as { code: string };
  assert.equal(body.code, "auth/graph-token");
  assert.match(
    res.headers.get("www-authenticate") ?? "",
    /error="invalid_token", error_description="the identity provider issued this token for Microsoft Graph/,
  );
  const graph = decodeJwt(await entra.token("graph"));
  assert.equal(graph.aud, GRAPH);
});

test("Entra ID registers no clients and serves no RFC 8414 metadata: an AI client needs a client id registered ahead", async () => {
  const { base } = host(v2());
  const info = await discoverOAuthServerInfo(`${base}/mcp`);
  assert.equal(info.authorizationServerUrl, entra.issuerV2, "the host's metadata names Entra");
  // the probes in the client's order: the RFC 8414 ones answer 404, OpenID discovery appended to the issuer answers
  const probes = await Promise.all(
    buildDiscoveryUrls(entra.issuerV2).map(async ({ url, type }) => [type, (await fetch(url)).status] as const),
  );
  assert.deepEqual(probes.find(([type]) => type === "oauth")?.[1], 404);
  assert.ok(probes.some(([type, status]) => type === "oidc" && status === 200));
  const metadata = info.authorizationServerMetadata!;
  assert.equal(metadata.code_challenge_methods_supported, undefined);
  assert.equal(metadata.token_endpoint_auth_methods_supported?.includes("none"), false);
  await assert.rejects(
    registerClient(entra.issuerV2, {
      metadata,
      clientMetadata: { redirect_uris: ["http://localhost:8765/callback"], client_name: "Claude Code" },
    }),
    /does not support dynamic client registration/,
  );
});

// ── the stand-in's authorize and token endpoints, as Entra ID answered ───────

/** the host name of the AI client tests that talk to the stand-in alone */
const MCP_RESOURCE = "https://designiq.acme.example/mcp";
const VERIFIER = "a-code-verifier-of-at-least-forty-three-characters-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

/** an authorize request at the stand-in as an MCP client sends it (PKCE, the AI clients'
 *  app and Claude Code's kind of redirect unless said otherwise): where Entra ID sends the
 *  browser back, or the page it shows instead */
async function authorizeAt(params: Record<string, string>): Promise<{ back?: URLSearchParams; page?: string }> {
  const url = new URL(`${entra.base}/${TENANT}/oauth2/v2.0/authorize`);
  const all: Record<string, string> = {
    response_type: "code",
    client_id: AI_CLIENT_ID,
    redirect_uri: "http://localhost:53123/callback",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "st",
    ...params,
  };
  for (const [k, v] of Object.entries(all)) if (v !== "") url.searchParams.set(k, v);
  const res = await fetch(url, { redirect: "manual" });
  if (res.status === 302) return { back: new URL(res.headers.get("location")!).searchParams };
  return { page: await res.text() };
}

/** a token request at the stand-in: its status and its JSON */
async function tokenAt(form: Record<string, string>): Promise<{ status: number; body: Record<string, string> }> {
  const res = await fetch(`${entra.base}/${TENANT}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
  return { status: res.status, body: (await res.json()) as Record<string, string> };
}

/** run `fn` with designIQ's app registration given more identifier URIs, then restore them */
async function withIdentifierUris<T>(uris: string[], fn: () => Promise<T>): Promise<T> {
  const before = [...entra.app.identifierUris];
  entra.app.identifierUris.push(...uris);
  try {
    return await fn();
  } finally {
    entra.app.identifierUris.splice(0, entra.app.identifierUris.length, ...before);
  }
}

const refusedWith = (code: string) => (r: { back?: URLSearchParams; page?: string }) =>
  r.back?.get("error_description")?.startsWith(`${code}: `) ?? r.page?.includes(`${code}: `) ?? false;

test("the stand-in's authorize endpoint as Entra ID's answered: a scope required, the resource an identifier URI of the scope's application", async () => {
  const scope = `${MCP_RESOURCE}/designiq.access offline_access`;
  // without a scope Entra ID shows its own page: no MCP client gets anything back (probes M, N)
  const none = await authorizeAt({ resource: MCP_RESOURCE });
  assert.equal(none.back, undefined);
  assert.match(none.page ?? "", /AADSTS900144: The request body must contain the following parameter: 'scope'\./);
  // designIQ's app registration as the docs had it, api://<client id> only: the resource MCP
  // clients send names no identifier URI of it (AADSTS9010010), with either form of the scope
  for (const s of [`${APP_SCOPE} offline_access`, scope]) {
    const r = await authorizeAt({ scope: s, resource: MCP_RESOURCE });
    assert.equal(r.back?.get("error"), s === scope ? "invalid_resource" : "invalid_target", JSON.stringify(r));
  }
  assert.ok(refusedWith("AADSTS9010010")(await authorizeAt({ scope: APP_SCOPE, resource: MCP_RESOURCE })));
  await withIdentifierUris([MCP_RESOURCE], async () => {
    // accepted: the identifier URI, with one trailing slash, the app's other identifier URI,
    // its client id, and the api:// scope beside the https resource (probes B, C, H, U; run s2b)
    for (const [s, resource] of [
      [scope, MCP_RESOURCE],
      [scope, `${MCP_RESOURCE}/`],
      [scope, `api://${CLIENT_ID}`],
      [scope, CLIENT_ID],
      [`${APP_SCOPE} offline_access`, MCP_RESOURCE],
      [`${CLIENT_ID}/designiq.access`, MCP_RESOURCE],
    ] as const) {
      const r = await authorizeAt({ scope: s, resource });
      assert.ok(r.back?.get("code"), `${s} + ${resource}: ${JSON.stringify(r.back ? [...r.back] : r.page)}`);
      assert.equal(r.back?.get("state"), "st");
    }
    // refused, invalid_target AADSTS9010010: another URL, a path under the identifier URI, two
    // trailing slashes, the OpenID Connect scopes alone, another application's identifier URI
    const other: AppRegistration = {
      appId: "99999999-8888-4777-8666-555555555555",
      version: 2,
      accessTokenClaims: [],
      redirectUris: [],
      publicRedirectUris: [],
      identifierUris: ["https://other.acme.example/api"],
      scopes: ["read"],
      consented: [],
    };
    entra.apps.push(other);
    try {
      for (const [s, resource] of [
        [scope, "https://elsewhere.example/mcp"],
        [scope, `${MCP_RESOURCE}/tools`],
        [scope, `${MCP_RESOURCE}//`],
        ["openid profile offline_access", MCP_RESOURCE],
        [scope, "https://other.acme.example/api"],
      ] as const) {
        const r = await authorizeAt({ scope: s, resource });
        assert.equal(r.back?.get("error"), "invalid_target", `${s} + ${resource}`);
        assert.equal(
          r.back?.get("error_description"),
          "AADSTS9010010: The resource parameter provided in the request doesn't match with the requested scopes.",
        );
      }
    } finally {
      entra.apps.splice(entra.apps.indexOf(other), 1);
    }
    // a localhost redirect matches on any port, its path exactly (Microsoft's reply-url rules)
    assert.ok((await authorizeAt({ scope, resource: MCP_RESOURCE, redirect_uri: "http://localhost:1/callback" })).back);
    assert.match(
      (await authorizeAt({ scope, resource: MCP_RESOURCE, redirect_uri: "http://localhost:53123/cb" })).page ?? "",
      /AADSTS50011/,
    );
    // designIQ's scope needs the admin consent of API permissions
    entra.aiClients.consented = [];
    try {
      assert.ok(refusedWith("AADSTS65001")(await authorizeAt({ scope, resource: MCP_RESOURCE })));
    } finally {
      entra.aiClients.consented = [`${CLIENT_ID}/designiq.access`];
    }
    // designIQ's own app asking for its own scope with a URI as the resource (AADSTS90009)
    const own = await authorizeAt({
      scope,
      resource: MCP_RESOURCE,
      client_id: CLIENT_ID,
      redirect_uri: `${PUBLIC_URL}/auth/oidc/callback`,
    });
    assert.ok(refusedWith("AADSTS90009")(own), JSON.stringify(own.back ? [...own.back] : own.page));
  });
});

test("the stand-in's token endpoint checks the resource again, at the code and at a refresh; a public client sends no secret", async () => {
  await withIdentifierUris([MCP_RESOURCE], async () => {
    const scope = `${MCP_RESOURCE}/designiq.access offline_access`;
    const code = async (): Promise<string> => (await authorizeAt({ scope, resource: MCP_RESOURCE })).back!.get("code")!;
    const grant = (more: Record<string, string>) =>
      tokenAt({
        grant_type: "authorization_code",
        client_id: AI_CLIENT_ID,
        redirect_uri: "http://localhost:53123/callback",
        code_verifier: VERIFIER,
        resource: MCP_RESOURCE,
        ...more,
      });
    const ok = await grant({ code: await code() });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const claims = decodeJwt(ok.body.access_token!);
    assert.deepEqual(
      [claims.aud, claims.azp, claims.scp, claims.iss, claims.ver],
      [CLIENT_ID, AI_CLIENT_ID, "designiq.access", entra.issuerV2, "2.0"],
      "a v2 token of designIQ's API, its audience the client id, requested by the AI clients' app",
    );
    assert.ok(ok.body.refresh_token, "offline_access: a refresh token");
    const refresh = (resource: string) =>
      tokenAt({
        grant_type: "refresh_token",
        client_id: AI_CLIENT_ID,
        refresh_token: ok.body.refresh_token!,
        resource,
      });
    const renewed = await refresh(`${MCP_RESOURCE}`);
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    assert.equal(decodeJwt(renewed.body.access_token!).azp, AI_CLIENT_ID);
    for (const refused of [
      await refresh("https://elsewhere.example/mcp"),
      await grant({ code: await code(), resource: "https://elsewhere.example/mcp" }),
    ]) {
      assert.equal(refused.status, 400);
      assert.equal(refused.body.error, "invalid_target");
      assert.match(refused.body.error_description ?? "", /^AADSTS9010010: /);
    }
    const secret = await grant({ code: await code(), client_secret: "anything" });
    assert.equal(secret.status, 400);
    assert.match(secret.body.error_description ?? "", /^AADSTS700025: Client is public/);
  });
});

test("entraIssuer, apiScopes: the shapes of Entra's issuers and the scopes that ask for the app's own token", () => {
  assert.deepEqual(entraIssuer(`https://login.microsoftonline.com/${TENANT}/v2.0`), { tenant: TENANT, version: 2 });
  assert.deepEqual(entraIssuer(`https://sts.windows.net/${TENANT}/`), { tenant: TENANT, version: 1 });
  assert.deepEqual(entraIssuer(`https://${TENANT}.ciamlogin.com/${TENANT}/v2.0`), { tenant: TENANT, version: 2 });
  assert.equal(entraIssuer("https://keycloak.acme.internal/realms/designiq"), undefined);
  assert.equal(entraIssuer(`https://idp.example/${TENANT}/`), undefined, "a tenant-shaped path on another host");
  assert.deepEqual(apiScopes("openid profile email"), []);
  assert.deepEqual(apiScopes("openid profile email User.Read"), [], "a bare scope is Graph's");
  assert.deepEqual(apiScopes("openid https://graph.microsoft.com/User.Read"), []);
  assert.deepEqual(apiScopes(`openid profile email ${APP_SCOPE}`), [APP_SCOPE]);
  assert.deepEqual(apiScopes(`${CLIENT_ID}/.default`), [`${CLIENT_ID}/.default`]);
  assert.equal(
    entraBootProblem({
      issuer: "https://keycloak.acme.internal/realms/designiq",
      scope: "openid",
      explicitEndpoints: false,
    }),
    undefined,
  );
});

test("entraMcpProblems: what AI clients still need on an Entra ID issuer, named with the setting and the identifier URI", () => {
  const resource = "https://designiq.acme.example/mcp";
  const cfg = {
    issuer: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    clientId: CLIENT_ID,
    mcpScopes: [`${resource}/designiq.access`],
    mcpClientId: AI_CLIENT_ID,
    resource,
  };
  // the documented configuration, and the api:// or client id form of the same scope (the
  // resource then has to be the app's other identifier URI, which the host cannot see)
  assert.deepEqual(entraMcpProblems(cfg), []);
  assert.deepEqual(entraMcpProblems({ ...cfg, mcpScopes: [APP_SCOPE] }), []);
  assert.deepEqual(entraMcpProblems({ ...cfg, mcpScopes: [`${CLIENT_ID.toUpperCase()}/designiq.access`] }), []);
  assert.deepEqual(entraMcpProblems({ ...cfg, mcpScopes: [`${resource}/designiq.access`, "offline_access"] }), []);
  // another IdP: nothing to say
  assert.deepEqual(
    entraMcpProblems({ ...cfg, issuer: "https://keycloak.acme.internal/realms/designiq", mcpScopes: [] }),
    [],
  );
  // LIVE_MCP_SCOPES unset: refused for want of a scope, and the settings that fix it. The
  // identifier URI goes into the manifest beside api://<client id>: an administrator who
  // edited the one Application ID URI of Expose an API instead would end the browser sign-in
  const beside =
    "https://designiq.acme.example/mcp to identifierUris in the Manifest of designIQ's app registration, beside " +
    `api://${CLIENT_ID}, which stays (the browser sign-in's scope names it)`;
  assert.deepEqual(entraMcpProblems({ ...cfg, mcpScopes: [] }), [
    "LIVE_OIDC_ISSUER is Entra ID and LIVE_MCP_SCOPES is unset: AI clients (MCP) ask Entra ID for no scope, and it " +
      `refuses them (AADSTS900144). Add ${beside}, set ` +
      "LIVE_MCP_SCOPES=openid profile https://designiq.acme.example/mcp/designiq.access and LIVE_MCP_CLIENT_ID to " +
      "the AI clients' app registration (docs/on-prem/entra-id.md)",
  ]);
  // without LIVE_OIDC_CLIENT_ID the warning names the default identifier URI by its placeholder
  assert.match(
    entraMcpProblems({ ...cfg, clientId: undefined, mcpScopes: [] })[0] ?? "",
    /, beside api:\/\/<client id>, which stays \(/,
  );
  // a scope of another resource: the identifier URI the app registration needs
  for (const scope of ["https://designiq.acme.example/designiq.access", "api://another-app/designiq.access"]) {
    const [problem = "", ...rest] = entraMcpProblems({ ...cfg, mcpScopes: [scope] });
    assert.deepEqual(rest, []);
    assert.ok(problem.startsWith(`LIVE_MCP_SCOPES names ${scope}, a scope of `), problem);
    assert.ok(
      problem.includes(
        `Add ${beside}, and set LIVE_MCP_SCOPES=openid profile https://designiq.acme.example/mcp/designiq.access`,
      ),
      problem,
    );
    assert.match(problem, /\(AADSTS9010010\)/);
  }
  // only OpenID Connect scopes, or Graph's: no scope of designIQ's
  const [bare = ""] = entraMcpProblems({ ...cfg, mcpScopes: ["openid", "User.Read"] });
  assert.match(bare, /^LIVE_MCP_SCOPES \("openid User\.Read"\) names no scope of designIQ's app registration/);
  assert.ok(bare.includes(`and add ${beside} (docs/on-prem/entra-id.md)`), bare);
  // no warning sends an administrator to Expose an API, whose Application ID URI field
  // holds the api:// URI the browser sign-in needs
  for (const problem of [
    ...entraMcpProblems({ ...cfg, mcpScopes: [] }),
    ...entraMcpProblems({ ...cfg, mcpScopes: ["designiq.access"] }),
    ...entraMcpProblems({ ...cfg, mcpScopes: ["api://another-app/designiq.access"] }),
  ]) {
    assert.doesNotMatch(problem, /Expose an API/, problem);
  }
  // no client id for AI clients, or designIQ's own (a token for itself, AADSTS90009)
  assert.deepEqual(
    entraMcpProblems({ ...cfg, mcpClientId: undefined }).map((p) => p.split(":")[0]),
    ["LIVE_MCP_CLIENT_ID is unset"],
  );
  assert.match(entraMcpProblems({ ...cfg, mcpClientId: CLIENT_ID })[0] ?? "", /\(AADSTS90009\)/);
  // a login Microsoft issues only with the profile scope (oid, name, preferred_username):
  // AI clients have to ask for it, or their tokens may come without the login
  const profiled = { ...cfg, mcpScopes: ["openid", "profile", `${resource}/designiq.access`] };
  for (const loginClaim of ["oid", "name", "preferred_username"]) {
    assert.deepEqual(entraMcpProblems({ ...profiled, loginClaim }), [], `${loginClaim} with profile`);
    assert.deepEqual(entraMcpProblems({ ...cfg, loginClaim }), [
      `LIVE_OIDC_LOGIN_CLAIM is ${loginClaim}, which Microsoft issues to a person's token only with the profile ` +
        "scope, and LIVE_MCP_SCOPES does not ask for it: AI clients (MCP) may get tokens without it, which the host " +
        "refuses (auth/missing-claim). Set LIVE_MCP_SCOPES=openid profile " +
        "https://designiq.acme.example/mcp/designiq.access (docs/on-prem/entra-id.md)",
    ]);
  }
  // a directory extension or another IdP's claim needs no profile scope
  assert.deepEqual(entraMcpProblems({ ...cfg, loginClaim: "extn.gitlabUsername" }), []);
  assert.match(
    entraMcpProblems({ ...cfg, mcpScopes: ["openid", `${resource}/designiq.access`], loginClaim: "oid" })[0] ?? "",
    /Set LIVE_MCP_SCOPES=openid profile https:\/\/designiq\.acme\.example\/mcp\/designiq\.access \(/,
    "openid named once",
  );
});

// ── the real server: configuration at boot, a sign-in end to end ─────────────

/** boot server.ts in oidc mode against the stand-in; resolves with its output and a stop
 *  that ends it and removes its data folder (awaited, so a forced exit of the test run
 *  leaves none behind), or rejects with its output */
function bootHost(env: Record<string, string>): Promise<{ log: string[]; stop: () => Promise<void> }> {
  const data = tempDir("designiq-entra-data-");
  const log: string[] = [];
  const child = spawn(process.execPath, [SERVER], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...baseEnv(data), ...env },
  });
  const remove = (): void => rmSync(data, { recursive: true, force: true });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  void exited.then(remove);
  const stop = async (): Promise<void> => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    remove();
  };
  return new Promise((resolve, reject) => {
    const take = (chunk: Buffer): void => {
      for (const line of chunk.toString().split("\n")) if (line.trim()) log.push(line.trim());
      if (log.some((line) => line.includes("Live Host ready"))) resolve({ log, stop });
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.on("exit", (code) => reject(new Error(`the Live Host exited (${code}):\n${log.join("\n")}`)));
  });
}

/** the environment of a host on a GitLab that is not there: it boots all the same (the
 *  listing is retried), and the sign-in needs no repository */
function baseEnv(data: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    LIVE_DATA_DIR: data,
    PORT: "0",
    LIVE_AUTH: "oidc",
    GITLAB_URL: "http://127.0.0.1:9",
    GITLAB_TOKEN: "glpat-test",
    // empty instead of unset: a developer's apps/live-host/.env never fills in what is already set
    GITHUB_APP_ID: "",
    GITHUB_CLIENT_ID: "",
    GITHUB_CLIENT_SECRET: "",
    TOKEN_MINT_URL: "",
    TENANT_INSTALLATION_ID: "",
    LIVE_OIDC_AUDIENCE: "",
    LIVE_OIDC_SCOPE: "",
    LIVE_OIDC_LOGIN_CLAIM: "",
    LIVE_OIDC_GITLAB_ID_CLAIM: "",
    LIVE_OIDC_GITLAB_LOGIN_CLAIM: "",
    LIVE_OIDC_AUTHORIZE_URL: "",
    LIVE_OIDC_TOKEN_URL: "",
    LIVE_OIDC_CLIENT_ID: CLIENT_ID,
    LIVE_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    LIVE_OIDC_ALLOWED_CLIENTS: "",
    LIVE_MCP_SCOPES: "",
    LIVE_MCP_CLIENT_ID: "",
    LIVE_MCP_CALLBACK_PORT: "",
    // the startup report is read line by line
    LIVE_LOG_FORMAT: "text",
  };
}

function refusedBoot(env: Record<string, string>): { status: number | null; stderr: string } {
  const data = tempDir("designiq-entra-boot-");
  try {
    const run = spawnSync(process.execPath, [SERVER], {
      encoding: "utf8",
      timeout: 60_000,
      env: { ...baseEnv(data), ...env },
    });
    return { status: run.status, stderr: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
}

test("boot: an Entra ID issuer with no scope of designIQ's app registration refuses to start, naming the change", () => {
  for (const scope of ["", "openid profile email User.Read"]) {
    const boot = refusedBoot({
      LIVE_OIDC_ISSUER: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      LIVE_OIDC_JWKS_URL: `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`,
      LIVE_OIDC_SCOPE: scope,
    });
    assert.equal(boot.status, 1, boot.stderr);
    assert.match(
      boot.stderr,
      /LIVE_OIDC_ISSUER is Entra ID, and LIVE_OIDC_SCOPE \("openid profile email( User\.Read)?"\) names no scope/,
    );
    assert.match(boot.stderr, /set LIVE_OIDC_SCOPE=openid profile email api:\/\/<client id>\/designiq\.access/);
  }
  // the v1 issuer's discovery names v1 endpoints, which take no scope
  const v1 = refusedBoot({
    LIVE_OIDC_ISSUER: `https://sts.windows.net/${TENANT}/`,
    LIVE_OIDC_JWKS_URL: `https://login.microsoftonline.com/${TENANT}/discovery/keys`,
    LIVE_OIDC_SCOPE: `openid ${APP_SCOPE}`,
  });
  assert.equal(v1.status, 1, v1.stderr);
  assert.match(v1.stderr, /Set LIVE_OIDC_AUTHORIZE_URL and LIVE_OIDC_TOKEN_URL to the v2\.0 endpoints/);
});

test("the real server signs a person in at Entra ID with LIVE_OIDC_SCOPE, LIVE_OIDC_AUDIENCE and the claim configured", async (t) => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUsername"];
  const port = await freePort();
  const publicUrl = `http://127.0.0.1:${port}`;
  entra.app.redirectUris.push(`${publicUrl}/auth/oidc/callback`);
  const { log, stop } = await bootHost({
    PORT: String(port),
    LIVE_PUBLIC_URL: publicUrl,
    LIVE_OIDC_ISSUER: entra.issuerV2,
    LIVE_OIDC_JWKS_URL: entra.jwksV2,
    LIVE_OIDC_AUDIENCE: CLIENT_ID,
    LIVE_OIDC_SCOPE: `openid profile email ${APP_SCOPE}`,
    LIVE_OIDC_LOGIN_CLAIM: "extn.gitlabUsername",
  });
  t.after(stop);
  const report = await until("the startup report", () => banner(log));
  assert.ok(
    report.some((line) => line.startsWith(`oidc      : Entra ID tenant ${TENANT}, v2 tokens`)),
    `no Entra line in the startup report:\n${log.join("\n")}`,
  );
  const res = await signIn(publicUrl);
  assert.equal(res.status, 302, `${await res.text()}\n${log.join("\n")}`.replace(/<style>[\s\S]*<\/style>/, ""));
  const sid = sessionOf(res) ?? res.headers.getSetCookie().join(";");
  const me = await fetch(`${publicUrl}/api/me`, { headers: { cookie: `designiq_sid=${sid}` } });
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { user: { login: string; name: string } }).user.login, "erika");
});

test("the real server: an empty LIVE_OIDC_LOGIN_CLAIM and LIVE_OIDC_AUDIENCE count as unset, as an env file leaves them", async (t) => {
  const port = await freePort();
  const publicUrl = `http://127.0.0.1:${port}`;
  const { log, stop } = await bootHost({
    PORT: String(port),
    LIVE_PUBLIC_URL: publicUrl,
    LIVE_OIDC_ISSUER: entra.issuerV2,
    LIVE_OIDC_JWKS_URL: entra.jwksV2,
    LIVE_OIDC_SCOPE: `openid profile email ${APP_SCOPE}`,
    // `LIVE_OIDC_LOGIN_CLAIM=` and `LIVE_OIDC_AUDIENCE=` in an env file: empty, not unset
    LIVE_OIDC_LOGIN_CLAIM: "",
    LIVE_OIDC_AUDIENCE: "",
  });
  t.after(stop);
  // the startup report warns of the audience in a warning line of its own (configuration.md).
  // A warning goes to stderr and the rest of the report to stdout, so only the line is read
  await until("the audience warning of the startup report", () =>
    messages(log).find((line) =>
      line.startsWith("warning   : LIVE_OIDC_AUDIENCE is unset, so a token must carry LIVE_PUBLIC_URL"),
    ),
  );
  // their defaults: the login from github_login, LIVE_PUBLIC_URL as the audience
  const bearer = await entra.token("v2", { aud: publicUrl, github_login: "erika" });
  const me = await fetch(`${publicUrl}/api/me`, { headers: { authorization: `Bearer ${bearer}` } });
  assert.equal(me.status, 200, `${await me.clone().text()}\n${log.join("\n")}`);
  assert.equal(((await me.json()) as { user: { login: string } }).user.login, "erika");
});

// ── AI clients at Entra ID directly: the real server, the MCP client library ──

/** the `NAME=value` lines of the shell blocks in a section of entra-id.md (up to the next
 *  heading of its level), placeholders filled in for this test's stand-in and host */
function documentedValues(heading: string, publicUrl: string): Record<string, string> {
  const page = readFileSync(join(ROOT, "docs/on-prem/entra-id.md"), "utf8");
  const start = page.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `entra-id.md has a section "${heading}"`);
  const level = heading.slice(0, heading.indexOf(" "));
  const end = page.indexOf(`\n${level} `, start + 1);
  const section = page.slice(start, end < 0 ? undefined : end);
  const values: Record<string, string> = {};
  for (const block of section.split("```bash\n").slice(1)) {
    for (const line of block.slice(0, block.indexOf("```")).split("\n")) {
      const at = line.indexOf("=");
      if (!/^[A-Z][A-Z0-9_]*=/.test(line)) continue;
      const value = line
        .slice(at + 1)
        .replaceAll("https://login.microsoftonline.com", entra.base)
        .replaceAll("https://<host>", publicUrl)
        .replaceAll("<tenant id>", TENANT)
        .replaceAll("<application (client) id>", CLIENT_ID)
        .replaceAll("<client id>", CLIENT_ID)
        .replaceAll("<the client secret's value>", CLIENT_SECRET)
        .replaceAll("<AI clients application id>", AI_CLIENT_ID);
      assert.ok(!value.includes("<"), `a placeholder the test does not know: ${line}`);
      values[line.slice(0, at)] = value;
    }
  }
  assert.ok(Object.keys(values).length > 0, `the section "${heading}" has the Live Host's values`);
  return values;
}

/** an MCP client's OAuth state as the MCP client library asks its host application to keep
 *  it, for a client id registered ahead, with Claude Code's kind of redirect (a localhost
 *  port of its own, the path /callback); the browser is the test */
class PreRegistered implements OAuthClientProvider {
  /** where the library sent the person to sign in */
  authorizationUrl?: URL;
  saved?: StoredOAuthTokens;
  private client: StoredOAuthClientInformation;
  private verifier = "";
  private discovery?: OAuthDiscoveryState;
  readonly redirect = `http://localhost:${40_000 + Math.floor(Math.random() * 20_000)}/callback`;
  constructor(clientId: string) {
    this.client = { client_id: clientId };
  }
  get redirectUrl(): string {
    return this.redirect;
  }
  get clientMetadata() {
    return {
      client_name: "entra-id.test",
      redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation(): StoredOAuthClientInformation {
    return this.client;
  }
  saveClientInformation(info: StoredOAuthClientInformation): void {
    this.client = info;
  }
  tokens(): StoredOAuthTokens | undefined {
    return this.saved;
  }
  saveTokens(tokens: StoredOAuthTokens): void {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }
  codeVerifier(): string {
    return this.verifier;
  }
  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.discovery = state;
  }
  discoveryState(): OAuthDiscoveryState | undefined {
    return this.discovery;
  }
}

/** an MCP client's first connection: the library meets the 401, discovers Entra ID through
 *  the host's metadata and sends the person to sign in. The browser opens that address:
 *  where Entra ID sends it back (the client's callback), or the page Entra ID shows */
async function firstConnection(mcpUrl: string, provider: PreRegistered) {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { authProvider: provider });
  const client = new Client({ name: "entra-id.test", version: "1.0.0" });
  await client.connect(transport).then(
    () => assert.fail("connected without a sign-in"),
    (e: Error) => assert.ok(provider.authorizationUrl, `no sign-in started: ${e.message}`),
  );
  const authorize = provider.authorizationUrl!;
  const atEntra = await fetch(authorize, { redirect: "manual" });
  const callback = atEntra.status === 302 ? new URL(atEntra.headers.get("location")!) : undefined;
  return { transport, authorize: authorize.searchParams, callback, page: callback ? "" : await atEntra.text() };
}

/**
 * A GitLab for the real server, as GitLab CE 19.6 answers a group access token, as far as
 * listing a person's project needs: the token's expiry, one content project (acme/models),
 * the membership of the stand-in's person (user 42, `erika`, a Developer) and GitLab's
 * listing of people. Every request it takes is in `asked`.
 */
async function gitlabForTheHost(): Promise<{ url: string; asked: string[]; close: () => Promise<void> }> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://gitlab");
    asked.push(`${req.method} ${url.pathname}${url.search}`);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (req.headers["private-token"] !== "glpat-test") return json(401, { message: "401 Unauthorized" });
    const path = url.pathname.replace(/^\/api\/v4/, "");
    if (path === "/personal_access_tokens/self") {
      return json(200, { id: 1, name: "designiq", active: true, revoked: false, scopes: ["api"], user_id: 99 });
    }
    if (path === "/projects") {
      return json(200, [
        { id: 1, path_with_namespace: "acme/models", default_branch: "main", visibility: "private", avatar_url: null },
      ]);
    }
    if (path === "/projects/1/repository/files/designiq.yml") return json(200, {});
    if (path === "/projects/acme%2Fmodels/members/all/42") {
      return json(200, {
        id: 42,
        username: "erika",
        state: "active",
        web_url: "https://gitlab.acme.example/erika",
        access_level: 30,
      });
    }
    if (path === "/users" && url.searchParams.get("humans") === "true") {
      const name = url.searchParams.get("username");
      return json(200, name === "erika" ? [{ id: 42, username: "erika", state: "active" }] : []);
    }
    return json(404, { message: "404 Not Found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    asked,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test("AI clients at Entra ID directly, as entra-id.md configures them: the MCP client library signs in with the AI clients' app, lists the tools and refreshes", async (t) => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUserId"];
  const port = await freePort();
  const publicUrl = `http://127.0.0.1:${port}`;
  const resource = `${publicUrl}/mcp`;
  entra.app.redirectUris.push(`${publicUrl}/auth/oidc/callback`);
  // the browser sign-in's values and the AI clients' ones, as the page has them
  const env = {
    ...documentedValues("### The Live Host's values", publicUrl),
    ...documentedValues("### The Live Host's values for AI clients", publicUrl),
  };
  assert.equal(env.LIVE_PUBLIC_URL, publicUrl);
  assert.equal(env.LIVE_MCP_SCOPES, `openid profile ${resource}/designiq.access`);
  assert.equal(env.LIVE_MCP_CLIENT_ID, AI_CLIENT_ID);
  assert.equal(env.LIVE_OIDC_ALLOWED_CLIENTS, `${CLIENT_ID},${AI_CLIENT_ID}`);
  const identifierUris = [...entra.app.identifierUris];
  t.after(() => entra.app.identifierUris.splice(0, entra.app.identifierUris.length, ...identifierUris));
  // Expose an API: the Application ID URI the resource of AI clients names
  entra.app.identifierUris.push(resource);
  // a GitLab with a project the person is a Developer of, by their user id
  const gitlab = await gitlabForTheHost();
  t.after(gitlab.close);
  const { log, stop } = await bootHost({ PORT: String(port), ...env, GITLAB_URL: gitlab.url });
  t.after(stop);
  const report = await until("the startup report", () => banner(log));
  assert.ok(
    report.includes(
      `oidc      : Entra ID tenant ${TENANT}, v2 tokens, scope "openid profile email ${APP_SCOPE}". AI clients ` +
        `(MCP): scope "openid profile ${resource}/designiq.access", resource ${resource}, client ${AI_CLIENT_ID} ` +
        "(docs/on-prem/entra-id.md)",
    ),
    report.join("\n"),
  );

  // the browser sign-in goes on (its token is designIQ's own client's), and the Connect an AI
  // client dialog hands out the AI clients' app, no callback port: Entra ignores a localhost port
  const signedIn = await signIn(publicUrl);
  assert.equal(signedIn.status, 302, `${await signedIn.text()}\n${log.join("\n")}`);
  const config = await fetch(`${publicUrl}/api/config`, {
    headers: { cookie: `designiq_sid=${sessionOf(signedIn)}` },
  });
  assert.deepEqual(((await config.json()) as { mcpClient?: unknown }).mcpClient, { clientId: AI_CLIENT_ID });

  // the MCP client library, signing in as Claude Code does with --client-id
  const provider = new PreRegistered(AI_CLIENT_ID);
  const first = await firstConnection(resource, provider);
  assert.equal(first.authorize.get("client_id"), AI_CLIENT_ID);
  assert.equal(first.authorize.get("scope"), `openid profile ${resource}/designiq.access offline_access`);
  assert.equal(first.authorize.get("resource"), resource, "the resource every MCP client sends");
  assert.ok(first.callback?.searchParams.get("code"), first.page || String(first.callback));
  await first.transport.finishAuth(first.callback!.searchParams);
  assert.equal(entra.tokenRequests.at(-1)?.get("resource"), resource, "the resource again at the token endpoint");
  const claims = decodeJwt(provider.saved!.access_token);
  assert.deepEqual(
    [claims.aud, claims.azp, claims.iss, claims.oid, claims["extn.gitlabUserId"]],
    [CLIENT_ID, AI_CLIENT_ID, entra.issuerV2, entra.user.oid, 42],
  );
  const client = new Client({ name: "entra-id.test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), { authProvider: provider }));
  t.after(() => client.close());
  const tools = (await client.listTools()).tools.map((tool) => tool.name);
  assert.ok(tools.includes("list_repos"), tools.join(", "));
  // the AI client's token (asked for with profile: its oid is the login) carries the GitLab
  // user id, and the host asks GitLab about that user: the project of theirs is listed
  const repos = async (): Promise<string[]> => {
    const listed = (await client.callTool({ name: "list_repos", arguments: {} })) as {
      content: Array<{ type: string; text?: string }>;
    };
    const { repos } = JSON.parse(listed.content[0]?.text ?? "{}") as { repos?: Array<{ fullName: string }> };
    return (repos ?? []).map((r) => r.fullName);
  };
  let listed: string[] = [];
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    listed = await repos();
    if (listed.length > 0) break;
  }
  assert.deepEqual(listed, ["acme/models"], `${log.join("\n")}\n${gitlab.asked.join("\n")}`);
  assert.ok(gitlab.asked.includes("GET /api/v4/projects/acme%2Fmodels/members/all/42"), gitlab.asked.join("\n"));
  assert.ok(gitlab.asked.includes("GET /api/v4/users?username=erika&humans=true"), gitlab.asked.join("\n"));
  assert.ok(!gitlab.asked.some((line) => /\/users\/\d|11111111/.test(line)), "by the id, never the object id");
  // a token asked for without the profile scope has no oid: refused, the profile scope named
  const noProfile = await entra.token("v2", { azp: AI_CLIENT_ID, oid: undefined, name: undefined });
  const missing = await fetch(resource, {
    method: "POST",
    headers: {
      authorization: `Bearer ${noProfile}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(missing.status, 401);
  assert.match(
    missing.headers.get("www-authenticate") ?? "",
    /token carries no 'oid' claim, which LIVE_OIDC_LOGIN_CLAIM names: configure the IdP to issue it; Entra ID issues it only to a token asked for with the profile scope \(LIVE_OIDC_SCOPE, and LIVE_MCP_SCOPES for AI clients\)/,
  );

  // the access token runs out: the library refreshes it, the resource sent again, and goes on
  const expired = await entra.token("v2", { azp: AI_CLIENT_ID, exp: Math.floor(Date.now() / 1000) - 60 });
  provider.saved = { ...provider.saved!, access_token: expired };
  const refreshes = entra.tokenRequests.length;
  assert.ok((await client.listTools()).tools.length > 0);
  const refresh = entra.tokenRequests.at(-1)!;
  assert.equal(entra.tokenRequests.length, refreshes + 1, "one token request: the refresh");
  assert.deepEqual(
    [refresh.get("grant_type"), refresh.get("client_id"), refresh.get("resource"), refresh.get("client_secret")],
    ["refresh_token", AI_CLIENT_ID, resource, null],
  );
  assert.notEqual(provider.saved!.access_token, expired);
  assert.ok(decodeJwt(provider.saved!.access_token).exp! * 1000 > Date.now(), "a token that runs again");

  // LIVE_OIDC_ALLOWED_CLIENTS: another app of the tenant, with consent for designIQ's scope,
  // gets tokens for designIQ too; the host refuses them, and says so in a security line
  const foreign = await entra.token("v2", { azp: "99999999-8888-4777-8666-555555555555" });
  const refused = await fetch(resource, {
    method: "POST",
    headers: {
      authorization: `Bearer ${foreign}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(refused.status, 401);
  assert.equal(((await refused.json()) as { code: string }).code, "auth/client-not-allowed");
  assert.match(
    refused.headers.get("www-authenticate") ?? "",
    /error_description="token issued to the client application 99999999-8888-4777-8666-555555555555, which LIVE_OIDC_ALLOWED_CLIENTS does not list"/,
  );
  await until("the security line of the refusal", () =>
    messages(log).find((line) =>
      line.startsWith("security: 401 auth/client-not-allowed on POST /mcp: token issued to"),
    ),
  );

  // without the identifier URI (the app registration as the page had it): Entra ID knows no
  // application of that scope, and the client hears why
  entra.app.identifierUris.splice(entra.app.identifierUris.indexOf(resource), 1);
  const without = await firstConnection(resource, new PreRegistered(AI_CLIENT_ID));
  assert.equal(without.callback?.searchParams.get("error"), "invalid_resource");
  await assert.rejects(without.transport.finishAuth(without.callback!.searchParams), /AADSTS500011/);
  // nothing in the report asked for a change for AI clients
  assert.deepEqual(
    messages(log).filter((line) => line.startsWith("warning   :") && /LIVE_MCP|AI clients/.test(line)),
    [],
  );
});

test("today's documented values (no LIVE_MCP_SCOPES): the startup report says what AI clients miss, and Entra ID shows the person AADSTS900144", async (t) => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUserId"];
  const port = await freePort();
  const publicUrl = `http://127.0.0.1:${port}`;
  entra.app.redirectUris.push(`${publicUrl}/auth/oidc/callback`);
  const env = documentedValues("### The Live Host's values", publicUrl);
  assert.equal(env.LIVE_MCP_SCOPES, undefined, "the browser sign-in's values name no scope for AI clients");
  const { log, stop } = await bootHost({ PORT: String(port), LIVE_PUBLIC_URL: publicUrl, ...env });
  t.after(stop);
  const report = await until("the startup report", () => banner(log));
  assert.ok(
    report.some((line) =>
      line.endsWith(
        ". AI clients (MCP): no scope advertised (LIVE_MCP_SCOPES), so Entra ID refuses them (docs/on-prem/entra-id.md)",
      ),
    ),
    report.join("\n"),
  );
  const warning = await until("the AI clients' warning", () =>
    messages(log).find((line) =>
      line.startsWith("warning   : LIVE_OIDC_ISSUER is Entra ID and LIVE_MCP_SCOPES is unset"),
    ),
  );
  assert.ok(
    warning.includes(
      `Add ${publicUrl}/mcp to identifierUris in the Manifest of designIQ's app registration, beside ` +
        `api://${CLIENT_ID}, which stays (the browser sign-in's scope names it), set ` +
        `LIVE_MCP_SCOPES=openid profile ${publicUrl}/mcp/designiq.access and LIVE_MCP_CLIENT_ID`,
    ),
    warning,
  );
  // the MCP client library asks for no scope, and Entra ID shows its page, not the client's callback
  const first = await firstConnection(`${publicUrl}/mcp`, new PreRegistered(AI_CLIENT_ID));
  assert.equal(first.authorize.get("scope"), null);
  assert.equal(first.callback, undefined);
  assert.match(first.page, /Sorry, but we're having trouble signing you in\./);
  assert.match(first.page, /AADSTS900144: The request body must contain the following parameter: 'scope'\./);
});

test("this page's values: a person signs in by their object id, with the GitLab user id of the directory extension as a number, a string of digits or none", async (t) => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUserId"];
  t.after(() => {
    entra.user.gitlabUserId = 42;
  });
  const port = await freePort();
  const publicUrl = `http://127.0.0.1:${port}`;
  entra.app.redirectUris.push(`${publicUrl}/auth/oidc/callback`);
  const env = documentedValues("### The Live Host's values", publicUrl);
  assert.deepEqual([env.LIVE_OIDC_LOGIN_CLAIM, env.LIVE_OIDC_GITLAB_ID_CLAIM], ["oid", "extn.gitlabUserId"]);
  const { log, stop } = await bootHost({ PORT: String(port), LIVE_PUBLIC_URL: publicUrl, ...env });
  t.after(stop);
  const report = await until("the startup report", () => banner(log));
  assert.ok(
    report.includes(
      "gitlab id : people are the GitLab user of the user id in the claim extn.gitlabUserId " +
        "(LIVE_OIDC_GITLAB_ID_CLAIM), whatever its username; a token without one has no GitLab project",
    ),
    report.join("\n"),
  );
  /** a browser sign-in and who the session is */
  const person = async (): Promise<{ login: string; gitlabId?: number | null }> => {
    const res = await signIn(publicUrl);
    assert.equal(res.status, 302, `${await res.text()}\n${log.join("\n")}`);
    const me = await fetch(`${publicUrl}/api/me`, { headers: { cookie: `designiq_sid=${sessionOf(res)}` } });
    return ((await me.json()) as { user: { login: string; gitlabId?: number | null } }).user;
  };
  // Microsoft does not say how an Integer extension comes: a number and its digits are one id
  const first = await person();
  assert.deepEqual([first.login, first.gitlabId], [entra.user.oid, 42]);
  await until("the sign-in's line", () =>
    messages(log).find((line) => line.startsWith(`oidc login: @${entra.user.oid}, GitLab user 42`)),
  );
  entra.user.gitlabUserId = "42";
  assert.equal((await person()).gitlabId, 42);
  // a value that is no id, or none at all: signed in, no GitLab identity (never the login)
  entra.user.gitlabUserId = "042";
  assert.equal((await person()).gitlabId, null);
  entra.app.accessTokenClaims = [];
  const without = await person();
  assert.deepEqual([without.login, without.gitlabId], [entra.user.oid, null]);
  await until("the sign-in's line without an id", () =>
    messages(log).find((line) =>
      line.startsWith(`oidc login: @${entra.user.oid}, no GitLab user id in the token: no GitLab project`),
    ),
  );
});

test("the client ids in upper case, as Entra ID takes them: the host boots without a warning, and the browser and AI clients sign in", async (t) => {
  entra.app.version = 2;
  entra.app.accessTokenClaims = ["extn.gitlabUserId"];
  const port = await freePort();
  const publicUrl = `http://127.0.0.1:${port}`;
  const resource = `${publicUrl}/mcp`;
  entra.app.redirectUris.push(`${publicUrl}/auth/oidc/callback`);
  const identifierUris = [...entra.app.identifierUris];
  t.after(() => entra.app.identifierUris.splice(0, entra.app.identifierUris.length, ...identifierUris));
  entra.app.identifierUris.push(resource);
  // the documented values, every client id copied in upper case (the stand-in, as Entra ID,
  // signs in with either and names the client in lower case in the token)
  const env = {
    ...documentedValues("### The Live Host's values", publicUrl),
    ...documentedValues("### The Live Host's values for AI clients", publicUrl),
  };
  const upper = (value: string): string =>
    value.replaceAll(CLIENT_ID, CLIENT_ID.toUpperCase()).replaceAll(AI_CLIENT_ID, AI_CLIENT_ID.toUpperCase());
  const shouted = {
    ...env,
    LIVE_OIDC_CLIENT_ID: upper(env.LIVE_OIDC_CLIENT_ID!),
    LIVE_MCP_CLIENT_ID: upper(env.LIVE_MCP_CLIENT_ID!),
    LIVE_OIDC_ALLOWED_CLIENTS: upper(env.LIVE_OIDC_ALLOWED_CLIENTS!),
  };
  assert.notEqual(shouted.LIVE_OIDC_ALLOWED_CLIENTS, env.LIVE_OIDC_ALLOWED_CLIENTS);
  const { log, stop } = await bootHost({ PORT: String(port), ...shouted });
  t.after(stop);
  const report = await until("the startup report", () => banner(log));
  assert.ok(
    report.some((line) =>
      line.endsWith(`only tokens issued to ${CLIENT_ID}, ${AI_CLIENT_ID} (LIVE_OIDC_ALLOWED_CLIENTS)`),
    ),
    report.join("\n"),
  );
  // the browser sign-in: its token names designIQ's client in lower case, and is taken
  const signedIn = await signIn(publicUrl);
  assert.equal(signedIn.status, 302, `${await signedIn.text()}\n${log.join("\n")}`);
  // an AI client with the id the dialog hands out, as configured
  const provider = new PreRegistered(AI_CLIENT_ID.toUpperCase());
  const first = await firstConnection(resource, provider);
  assert.equal(first.authorize.get("client_id"), AI_CLIENT_ID.toUpperCase());
  assert.ok(first.callback?.searchParams.get("code"), first.page || String(first.callback));
  await first.transport.finishAuth(first.callback!.searchParams);
  assert.equal(decodeJwt(provider.saved!.access_token).azp, AI_CLIENT_ID);
  const client = new Client({ name: "entra-id.test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), { authProvider: provider }));
  t.after(() => client.close());
  assert.ok((await client.listTools()).tools.length > 0);
  // and nothing in the report took the case for another client
  assert.deepEqual(
    messages(log).filter(
      (line) => /LIVE_OIDC_ALLOWED_CLIENTS|LIVE_MCP_CLIENT_ID/.test(line) && line.startsWith("warning"),
    ),
    [],
  );
});

test("boot: LIVE_OIDC_ALLOWED_CLIENTS without the browser sign-in's own client refuses to start, naming it", () => {
  const boot = refusedBoot({
    LIVE_OIDC_ISSUER: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    LIVE_OIDC_JWKS_URL: `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`,
    LIVE_OIDC_SCOPE: `openid profile email ${APP_SCOPE}`,
    LIVE_OIDC_ALLOWED_CLIENTS: AI_CLIENT_ID,
  });
  assert.equal(boot.status, 1, boot.stderr);
  assert.match(
    boot.stderr,
    new RegExp(
      `LIVE_OIDC_ALLOWED_CLIENTS does not list LIVE_OIDC_CLIENT_ID \\(${CLIENT_ID}\\): the browser sign-in's token`,
    ),
  );
  const bad = refusedBoot({
    LIVE_OIDC_ISSUER: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    LIVE_OIDC_JWKS_URL: `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`,
    LIVE_OIDC_SCOPE: `openid profile email ${APP_SCOPE}`,
    LIVE_OIDC_ALLOWED_CLIENTS: `${CLIENT_ID};${AI_CLIENT_ID}`,
  });
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /LIVE_OIDC_ALLOWED_CLIENTS must be OAuth client ids separated by commas/);
});

/** a host's output lines without their time and level */
function messages(log: readonly string[]): string[] {
  return log.map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z [A-Z]+ +/, ""));
}

/** the startup report's lines on stdout, from "Live Host ready" to its closing rule (its
 *  warnings go to stderr); undefined until the closing rule is there */
function banner(log: readonly string[]): string[] | undefined {
  const lines = messages(log);
  const start = lines.indexOf("Live Host ready (single port)");
  const end = lines.findIndex((line, n) => n > start && line.startsWith("─"));
  return start < 0 || end < 0 ? undefined : lines.slice(start, end + 1);
}

async function until<T>(what: string, probe: () => T | undefined, timeoutMs = 10_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// ── the pages: what an administrator reads is what the page says ─────────────

test("the Entra ID and AI client pages have no wrapped line that starts with `>`, which Markdown reads as a quote", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const pages = [
    "docs/on-prem/entra-id.md",
    "docs/mcp-integration.md",
    ...readdirSync(join(root, "docs/extending"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => `docs/extending/${name}`),
  ];
  for (const page of pages) {
    readFileSync(join(root, page), "utf8")
      .split("\n")
      .forEach((line, n) => {
        // a menu path (`Authentication > flow > step`) that the wrap split before a `>`
        const quoted = line.startsWith(" ") && line.trimStart().startsWith(">");
        assert.ok(!quoted, `${page}:${n + 1} starts a quote inside a list item: ${line.trim()}`);
      });
  }
});

test("the broker steps, followed as written, give every host shape a token its Live Host takes", async () => {
  const root = resolve(import.meta.dirname, "../../..");
  const page = readFileSync(join(root, "docs/on-prem/entra-id.md"), "utf8");
  const start = page.indexOf("\n## AI clients (MCP): Keycloak brokering Entra ID\n");
  assert.ok(start >= 0, "a section on Keycloak brokering Entra ID");
  const end = page.indexOf("\n## ", start + 1);
  const broker = page.slice(start, end < 0 ? undefined : end);
  /** a numbered step of the section, up to the next one */
  const step = (n: number): string => {
    const from = broker.indexOf(`\n${n}. `);
    assert.ok(from >= 0, `a step ${n}`);
    const to = broker.indexOf(`\n${n + 1}. `, from);
    return broker.slice(from, to < 0 ? undefined : to);
  };
  // step 3: the user attributes the identity provider's importers fill from Entra ID's claims
  const imported = [...step(3).matchAll(/user attribute `([a-z_]+)`/g)].map((m) => m[1]!);
  for (const attribute of ["gitlab_user_id", "gitlab_username"]) {
    assert.ok(imported.includes(attribute), `step 3 imports ${imported.join(", ")}`);
  }
  /** what Entra ID's directory holds for the person, as each attribute carries it */
  const valueOf = (attribute: string): string => (attribute === "gitlab_user_id" ? "42" : "erika");
  // the realm's clients put a user attribute into the access token under a claim name
  interface Mapper {
    protocolMapper: string;
    config: Record<string, string>;
  }
  const realm = JSON.parse(readFileSync(join(root, "deploy/keycloak/realm-designiq.json"), "utf8")) as {
    clients: Array<{ clientId: string; protocolMappers?: Mapper[] }>;
  };
  // step 5: one bullet per host shape, each with the LIVE_OIDC_* login claims it sets
  const hosts = step(5)
    .split("\n   - ")
    .slice(1)
    .map((bullet) => bullet.split("\n\n")[0]!);
  assert.equal(
    hosts.length,
    4,
    `a GitLab-only host and one with a GitHub App beside it, each on both routes:\n${step(5)}`,
  );
  for (const clientId of ["designiq-web", "designiq-mcp"]) {
    const client = realm.clients.find((c) => c.clientId === clientId);
    assert.ok(client, `the realm has ${clientId}`);
    // what Keycloak issues a person brokered from Entra ID: the claims of the attributes step 3 fills
    const claims: Record<string, string> = {};
    for (const attribute of imported) {
      const mapper: Mapper | undefined = client.protocolMappers?.find(
        (m) =>
          m.protocolMapper === "oidc-usermodel-attribute-mapper" &&
          m.config["user.attribute"] === attribute &&
          m.config["access.token.claim"] === "true",
      );
      assert.ok(mapper, `${clientId} puts ${attribute} into the access token`);
      claims[mapper.config["claim.name"]!] = valueOf(attribute);
    }
    // Keycloak's own id of the person
    claims.sub = "keycloak-user-1";
    for (const host of hosts) {
      const env = Object.fromEntries([...host.matchAll(/`(LIVE_OIDC_[A-Z_]+)=([a-z_]+)`/g)].map((m) => [m[1]!, m[2]!]));
      assert.ok(Object.keys(env).length > 0, `the bullet names its claims: ${host}`);
      // the claims as server.ts reads them: LIVE_OIDC_LOGIN_CLAIM's default is github_login
      const gitlabLoginClaim = env.LIVE_OIDC_GITLAB_LOGIN_CLAIM;
      const gitlabIdClaim = env.LIVE_OIDC_GITLAB_ID_CLAIM;
      assert.ok(!(gitlabLoginClaim && gitlabIdClaim), `one GitLab claim, as the host starts: ${host}`);
      const loginClaim = env.LIVE_OIDC_LOGIN_CLAIM ?? "github_login";
      const verify = makeOidcVerifier({
        // the stand-in's keys sign Keycloak's token here: only its claims count
        issuer: entra.issuerV2,
        jwksUrl: entra.jwksV2,
        audience: "designiq",
        loginClaim,
        ...(gitlabLoginClaim ? { gitlabLoginClaim } : {}),
        ...(gitlabIdClaim ? { gitlabIdClaim } : {}),
      });
      const identity = await verify(await entra.token("v2", { aud: "designiq", ...claims })).catch((e: Error) =>
        assert.fail(`${clientId}, ${host.replace(/\s+/g, " ")}: ${e.message}`),
      );
      assert.equal(identity.login, loginClaim === "sub" ? "keycloak-user-1" : "erika");
      if (gitlabLoginClaim) assert.equal(identity.gitlabLogin, "erika", "and a GitLab identity");
      if (gitlabIdClaim) assert.equal(identity.gitlabId, 42, "and the GitLab user id, from Keycloak's string");
    }
  }
  assert.ok(
    hosts.some((host) => host.includes("`LIVE_OIDC_GITLAB_LOGIN_CLAIM=")),
    "a host with a GitHub App beside the GitLab names LIVE_OIDC_GITLAB_LOGIN_CLAIM",
  );
  assert.equal(
    hosts.filter((host) => host.includes("`LIVE_OIDC_GITLAB_ID_CLAIM=gitlab_user_id`")).length,
    2,
    "the GitLab user id on both host shapes",
  );
});

/** a page's list item or paragraph: from the line that holds `first` up to the next item, a
 *  blank line or a heading, its lines folded into one (indentation and breaks as one space) */
function itemOf(page: string, first: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => line.includes(first));
  assert.ok(start >= 0, `the page has "${first}"`);
  const item = [lines[start]!.trim()];
  for (const line of lines.slice(start + 1)) {
    const text = line.trim();
    if (text === "" || text.startsWith("#") || /^(?:- |\d+\. )/.test(text)) break;
    item.push(text);
  }
  return item.join(" ");
}

test("entra-id.md: what the Live Host warns of has its row in the table, in the words the host uses", () => {
  const page = readFileSync(join(ROOT, "docs/on-prem/entra-id.md"), "utf8");
  const start = page.indexOf("\n### What the Live Host says when something is off\n");
  assert.ok(start >= 0, "the table of what the Live Host says");
  const table = page.slice(start, page.indexOf("\n#", start + 1));
  // what the rows quote, `...` (a cut, so the blank before it too) and a <placeholder>
  // standing for any text the host fills in
  const quoted = table
    .split("\n")
    .filter((row) => row.startsWith("| warning"))
    .flatMap((row) => [...(row.split("|")[2] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1]!));
  const matcher = (quote: string): RegExp =>
    new RegExp(
      "^" +
        quote
          .split(/( ?\.\.\.|<[^<>]+>)/)
          .map((part, n) => (n % 2 === 1 ? ".*?" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
          .join(""),
    );
  const patterns = quoted.map(matcher);
  // each warning the host can give on an Entra ID issuer: AI clients' gaps and the allowlist's
  const resource = "https://designiq.acme.example/mcp";
  const cfg = {
    issuer: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    clientId: CLIENT_ID,
    mcpScopes: [`${resource}/designiq.access`],
    mcpClientId: AI_CLIENT_ID,
    resource,
  };
  const problems = [
    ...entraMcpProblems({ ...cfg, mcpScopes: [] }),
    ...entraMcpProblems({ ...cfg, mcpScopes: ["designiq.access"] }),
    ...entraMcpProblems({ ...cfg, mcpScopes: ["api://another-app/designiq.access"] }),
    ...entraMcpProblems({ ...cfg, mcpClientId: undefined }),
    ...entraMcpProblems({ ...cfg, mcpClientId: CLIENT_ID }),
    ...entraMcpProblems({ ...cfg, loginClaim: "oid" }),
  ];
  assert.equal(problems.length, 6, problems.join("\n"));
  // the half-configured check server.ts runs before the boot gates, as it wires it
  const lines = startupWarningLines({
    auth: "oidc",
    githubApp: {},
    oidc: {
      issuer: cfg.issuer,
      jwksUrl: `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`,
      clientId: CLIENT_ID,
      audience: CLIENT_ID,
      allowedClients: [CLIENT_ID],
      mcpClientId: AI_CLIENT_ID,
      entra: { tenant: TENANT, version: 2, mcpProblems: problems },
    },
    sessionKey: "session-key",
    cell: {},
    retiredGitHubOAuth: {},
  });
  const warnings = lines
    .map((line) => line.replace(/^warning {3}: /, ""))
    .filter((w) => /LIVE_MCP_|LIVE_OIDC_ALLOWED_CLIENTS/.test(w));
  assert.equal(warnings.length, problems.length + 1, warnings.join("\n"));
  for (const warning of warnings) {
    assert.ok(
      patterns.some((pattern) => pattern.test(warning)),
      `entra-id.md's table has no row for the warning:\n${warning}`,
    );
  }
});

test("entra-id.md: no public client of someone else's preauthorized or allowlisted, and the AI clients' app takes no device code flow", () => {
  const page = readFileSync(join(ROOT, "docs/on-prem/entra-id.md"), "utf8");
  // VS Code's client id answers the device code flow: preauthorized and allowlisted, anyone
  // could phish a designIQ token with it that LIVE_OIDC_ALLOWED_CLIENTS then takes
  const vscode = itemOf(page, "- **VS Code**");
  assert.doesNotMatch(vscode, /_Authorized client applications_ takes it/);
  assert.doesNotMatch(vscode, /`LIVE_OIDC_ALLOWED_CLIENTS` needs it/);
  assert.match(vscode, /^- \*\*VS Code\*\*: not for the pilot\./);
  assert.match(
    vscode,
    /keep it out of designIQ > Expose an API > _Authorized client applications_ and out of `LIVE_OIDC_ALLOWED_CLIENTS`/,
  );
  assert.match(vscode, /a Conditional Access policy must block the device code flow for designIQ/);
  assert.match(vscode, /the pentest tries a device code sign-in with VS Code's id/);
  // the AI clients' own app: public client flows off, so no device code sign-in with its id
  const aiApp = itemOf(page, "2. **App registrations > New registration: `designIQ AI clients`.**");
  assert.match(aiApp, /Leave _Allow public client flows_ at \*\*No\*\*/);
  assert.match(aiApp, /anyone anywhere could start a device code sign-in with this app's id/);
  // and the allowlist says what it limits
  const limits = itemOf(page, "The setting limits app registrations, not software.");
  assert.match(limits, /any program can sign in with a listed one, through a localhost redirect/);
  assert.match(limits, /or through the device code flow from anywhere when that app allows it/);
});

test("entra-id.md step 7: whoever can write the login claim is listed as at least, and a freed name harms the person whose claim names it", () => {
  const page = readFileSync(join(ROOT, "docs/on-prem/entra-id.md"), "utf8");
  // the pentest's inventory of writers: no list that reads as complete
  const writers = itemOf(page, "- **Who can write the value decides whose GitLab rights a person gets.**");
  assert.doesNotMatch(writers, /That is every User Administrator and every application/);
  assert.match(writers, /the pentest's list of writers names at least: every Global Administrator;/);
  assert.match(
    writers,
    /everyone holding a role with `microsoft\.directory\/users\/basic\/update` \(User Administrator, Directory Writers,/,
  );
  assert.match(writers, /every application with a delegated grant of either/);
  assert.match(writers, /Which of these roles can write an extension value, and whether people can set their own/);
  // a GitLab username taken over: the person whose claim names it acts with the taker's rights
  const gitlab = itemOf(page, "- **GitLab usernames must stay put.**");
  assert.doesNotMatch(gitlab, /who then gets the rights of every claim/);
  assert.match(
    gitlab,
    /every person whose claim names it then acts with that account's GitLab rights and under its name/,
  );
  // a GitHub login can be renamed and claimed, which no setting prevents
  const github = itemOf(page, "- **A host with a GitHub App beside the GitLab** takes");
  assert.match(
    github,
    /A GitHub login can be renamed, and "your old username becomes available for anyone else to claim"/,
  );
  assert.match(
    github,
    /compare the directory's values with the organization's member list regularly and when someone leaves/,
  );
  // Entra Connect's extension through a claims mapping: the audience condition, and untested
  const mapped = itemOf(page, "- **Entra Connect does not fill this attribute.**");
  assert.match(mapped, /\(`AADSTS501461`, the same page\)/);
  assert.match(mapped, /designIQ's v2 tokens meet that .* the v1 path below \(`aud` `api:\/\/<client id>`\) does not/);
  assert.match(itemOf(page, "**Only a real tenant shows**"), /the claims mapping route for an Entra Connect extension/);
});

test("entra-id.md: what only a tenant proves is not stated as proven, and the portal's words and the quotes are the sources'", () => {
  const page = readFileSync(join(ROOT, "docs/on-prem/entra-id.md"), "utf8");
  const anchor = "#what-was-proven-and-what-only-a-real-tenant-can-prove";
  assert.ok(page.includes("\n## What was proven, and what only a real tenant can prove\n"), anchor);
  // Claude Code's refresh at Entra ID ran against the stand-in only
  const person = itemOf(page, "The Connect an AI client dialog hands people the first line");
  assert.doesNotMatch(person, /renews its token by itself/);
  assert.ok(
    person.includes(
      `renews its token with a refresh, which the first sign-in in your tenant must confirm ([below](${anchor}))`,
    ),
    person,
  );
  // the admin center's current words for adding a redirect URI, the old ones beside them
  const aiApp = itemOf(page, "2. **App registrations > New registration: `designIQ AI clients`.**");
  assert.match(aiApp, /\*\*Authentication > Add Redirect URI\*\* \(the older view: _Add a platform_\)/);
  // an issue's title is paraphrased, not quoted short
  const claudeAi = itemOf(page, "- **claude.ai and Claude Desktop**");
  assert.match(
    claudeAi,
    /\[anthropics\/claude-ai-mcp#977\]\(https:\/\/github\.com\/anthropics\/claude-ai-mcp\/issues\/977\)/,
  );
  assert.doesNotMatch(claudeAi, /#977 "/);
});

test("ADR 0005 and the Connect an AI client dialog no longer send Entra ID through a broker for AI clients", () => {
  const adr = readFileSync(join(ROOT, "docs/adr/0005-in-process-mcp-and-oidc-resource-server.md"), "utf8");
  const directories = itemOf(adr, "- **Directories that cannot front MCP at all**");
  assert.match(directories, /_Amended 2026-11-30:_ Entra ID is no longer one of them\./);
  assert.ok(directories.includes("(../on-prem/entra-id.md#ai-clients-mcp-at-entra-id-directly)"), directories);
  // the dialog lives in apps/web, which a checkout of the Live Host alone may not have
  const dialog = join(ROOT, "apps/web/src/components/connect-ai-dialog.tsx");
  if (existsSync(dialog)) assert.doesNotMatch(readFileSync(dialog, "utf8"), /Entra ID behind a broker/);
});
