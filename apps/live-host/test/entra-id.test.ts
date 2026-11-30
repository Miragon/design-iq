/**
 * Microsoft Entra ID as the Live Host's identity provider (docs/on-prem/entra-id.md),
 * against a stand-in that behaves like Entra in every point the sign-in depends on
 * (test/entra-idp.ts): a Graph token for the OpenID Connect scopes alone, the app's
 * own token for a scope of its API, v1 and v2 issuers (the tenant's keys at both key
 * addresses), no email in an access token, no dynamic client registration and no RFC
 * 8414 metadata.
 *
 * A misconfigured app registration or host is told what to change, at boot where
 * the configuration shows it, at the sign-in and on a bearer where only the token does.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildDiscoveryUrls, discoverOAuthServerInfo, registerClient } from "@modelcontextprotocol/client";
import { decodeJwt } from "jose";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { apiScopes, entraBootProblem, entraIssuer } from "../src/auth/entra.ts";
import { makeOidcVerifier } from "../src/auth/oidc.ts";
import { makeOidcLogin } from "../src/auth/oidc-login.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";
import type { GitProvider } from "../src/ports/git-provider.ts";
import { APP_SCOPE, CLIENT_ID, CLIENT_SECRET, GRAPH, type MockEntra, startMockEntra, TENANT } from "./entra-idp.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");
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
}

/** the API as server.ts wires it for this configuration of LIVE_OIDC_* */
function host(cfg: HostConfig): { base: string; sessions: SessionStore } {
  const sessions = new SessionStore(new DatabaseSync(":memory:"));
  const webDist = mkdtempSync(join(tmpdir(), "designiq-webdist-"));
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

test("an AI client cannot sign in at Entra ID itself: no RFC 8414 metadata, no PKCE methods named, no client registration", async () => {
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
  // and a client that sends the resource indicator next to the app's scope is refused
  const authorize = new URL(metadata.authorization_endpoint);
  for (const [k, v] of Object.entries({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: `${PUBLIC_URL}/auth/oidc/callback`,
    scope: APP_SCOPE,
    resource: `${PUBLIC_URL}/mcp`,
    code_challenge: "x",
    code_challenge_method: "S256",
  }))
    authorize.searchParams.set(k, v);
  const refused = await fetch(authorize, { redirect: "manual" });
  assert.match(await refused.text(), /AADSTS9010010/);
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

// ── the real server: configuration at boot, a sign-in end to end ─────────────

/** boot server.ts in oidc mode against the stand-in; resolves with its output and a stop
 *  that ends it and removes its data folder (awaited, so a forced exit of the test run
 *  leaves none behind), or rejects with its output */
function bootHost(env: Record<string, string>): Promise<{ log: string[]; stop: () => Promise<void> }> {
  const data = mkdtempSync(join(tmpdir(), "designiq-entra-data-"));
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
    LIVE_OIDC_AUTHORIZE_URL: "",
    LIVE_OIDC_TOKEN_URL: "",
    LIVE_OIDC_CLIENT_ID: CLIENT_ID,
    LIVE_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    // the startup report is read line by line
    LIVE_LOG_FORMAT: "text",
  };
}

function refusedBoot(env: Record<string, string>): { status: number | null; stderr: string } {
  const data = mkdtempSync(join(tmpdir(), "designiq-entra-boot-"));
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
  assert.ok(imported.includes("gitlab_username"), `step 3 imports ${imported.join(", ")}`);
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
  assert.equal(hosts.length, 2, `a GitLab-only host and one with a GitHub App beside it:\n${step(5)}`);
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
      claims[mapper.config["claim.name"]!] = "erika";
    }
    for (const host of hosts) {
      const env = Object.fromEntries([...host.matchAll(/`(LIVE_OIDC_[A-Z_]+)=([a-z_]+)`/g)].map((m) => [m[1]!, m[2]!]));
      assert.ok(Object.keys(env).length > 0, `the bullet names its claims: ${host}`);
      // the claims as server.ts reads them: LIVE_OIDC_LOGIN_CLAIM's default is github_login
      const gitlabLoginClaim = env.LIVE_OIDC_GITLAB_LOGIN_CLAIM;
      const verify = makeOidcVerifier({
        // the stand-in's keys sign Keycloak's token here: only its claims count
        issuer: entra.issuerV2,
        jwksUrl: entra.jwksV2,
        audience: "designiq",
        loginClaim: env.LIVE_OIDC_LOGIN_CLAIM ?? "github_login",
        ...(gitlabLoginClaim ? { gitlabLoginClaim } : {}),
      });
      const identity = await verify(await entra.token("v2", { aud: "designiq", ...claims })).catch((e: Error) =>
        assert.fail(`${clientId}, ${host.replace(/\s+/g, " ")}: ${e.message}`),
      );
      assert.equal(identity.login, "erika");
      if (gitlabLoginClaim) assert.equal(identity.gitlabLogin, "erika", "and a GitLab identity");
    }
  }
  assert.ok(
    hosts.some((host) => host.includes("`LIVE_OIDC_GITLAB_LOGIN_CLAIM=")),
    "a host with a GitHub App beside the GitLab names LIVE_OIDC_GITLAB_LOGIN_CLAIM",
  );
});
