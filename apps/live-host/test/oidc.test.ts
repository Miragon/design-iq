/**
 * OIDC verifier (src/auth/oidc.ts) against a REAL JWKS round-trip: a local
 * keypair, a throwaway HTTP server serving its JWKS, jose's remote key set.
 *
 * The heart of it: FAIL CLOSED on the login claim. `preferred_username`/`sub`
 * are user-editable in many IdPs — a fallback would let anyone who can rename
 * themselves at the IdP authorize as an arbitrary GitHub identity.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { after, before, test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { errors as joseErrors, exportJWK, generateKeyPair, SignJWT } from "jose";

import { expandAudienceTwins, gitlabUserId, makeOidcVerifier, type OidcVerify } from "../src/auth/oidc.ts";
import { describeError } from "../src/domain/error-detail.ts";

const ISSUER = "https://idp.example";
const AUDIENCE = "https://live.example";

let jwks: Server;
let verify: OidcVerify;
let privateKey: CryptoKey;
let rogueKey: CryptoKey;

before(async () => {
  const pair = await generateKeyPair("RS256");
  const rogue = await generateKeyPair("RS256");
  privateKey = pair.privateKey as CryptoKey;
  rogueKey = rogue.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  jwks = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", resolve));
  const port = (jwks.address() as { port: number }).port;
  verify = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "github_login",
  });
});
after(() => jwks.close());

function token(over: {
  claims?: Record<string, unknown>;
  issuer?: string;
  audience?: string;
  expiresIn?: string;
  key?: CryptoKey;
}): Promise<string> {
  return new SignJWT({ github_login: "petra", name: "Petra", ...over.claims })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(over.issuer ?? ISSUER)
    .setAudience(over.audience ?? AUDIENCE)
    .setSubject("user-1")
    .setIssuedAt()
    .setExpirationTime(over.expiresIn ?? "5m")
    .sign(over.key ?? privateKey);
}

const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "(no error)";
  } catch (e) {
    assert.ok(e instanceof AppError, `expected AppError, got ${String(e)}`);
    assert.equal((e as AppError).status, 401);
    return (e as AppError).code;
  }
};

test("a valid audience-bound token yields the identity, and when it expires", async () => {
  const { expiresAt, ...id } = await verify(await token({}));
  assert.deepEqual(id, { login: "petra", name: "Petra", sub: "user-1" });
  // its exp, in ms: what the token admitted ends with it (a widget's live connection)
  assert.ok(expiresAt !== undefined && Math.abs(expiresAt - (Date.now() + 5 * 60_000)) < 5_000, `${expiresAt}`);
});

test("expired / wrong audience / wrong issuer / bad signature → distinct 401 codes", async () => {
  assert.equal(await codeOf(verify(await token({ expiresIn: "-1m" }))), "auth/token-expired");
  assert.equal(await codeOf(verify(await token({ audience: "https://other.example" }))), "auth/wrong-audience");
  assert.equal(await codeOf(verify(await token({ issuer: "https://rogue.example" }))), "auth/wrong-issuer");
  assert.equal(await codeOf(verify(await token({ key: rogueKey }))), "auth/invalid-token");
  assert.equal(await codeOf(verify("not-a-jwt")), "auth/invalid-token");
});

/** a URL nothing listens on: a port that was free a moment ago */
async function deadUrl(): Promise<string> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));
  return `http://127.0.0.1:${port}/jwks`;
}

/** a JWKS endpoint answering with the given status and body */
async function jwksAnswering(status: number, body: string, type = "application/json"): Promise<string> {
  const server = createServer((_req, res) => {
    res.writeHead(status, { "content-type": type });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/jwks`;
}

const verifierAt = (jwksUrl: string): OidcVerify =>
  makeOidcVerifier({ issuer: ISSUER, jwksUrl, audience: AUDIENCE, loginClaim: "github_login" });

test("a JWKS the host cannot fetch is a 502 with its cause, never a 401 verdict on the token", async () => {
  const unreachable = async (jwksUrl: string): Promise<AppError> => {
    const e = await verifierAt(jwksUrl)(await token({})).catch((error: unknown) => error);
    assert.ok(e instanceof AppError, `expected AppError, got ${String(e)}`);
    assert.equal(e.code, "auth/idp-unreachable");
    assert.equal(e.status, 502, "no 401: an MCP client would answer it with a fresh OAuth round");
    assert.ok(e.cause, "the cause travels on for the log");
    return e;
  };
  // refused (behind a proxy the host does not use, a DNS miss, an untrusted CA alike)
  assert.ok((await unreachable(await deadUrl())).cause instanceof TypeError, "fetch's own network error");
  // a proxy's block page or a wrong URL: an HTML page, a 404, JSON that is no key set
  await unreachable(await jwksAnswering(200, "<html>blocked by the proxy</html>", "text/html"));
  await unreachable(await jwksAnswering(404, "not found"));
  await unreachable(await jwksAnswering(200, JSON.stringify({ hello: "world" })));
});

test("a JWKS that never answers times out into the same 502, its cause the timeout", async () => {
  // accepts the connection and stays silent: a firewall that drops, a proxy that hangs
  const silent = createNetServer(() => undefined);
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  after(() => silent.close());
  const port = (silent.address() as { port: number }).port;
  const verifySilent = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "github_login",
    jwksTimeoutMs: 200,
  });
  const e = await verifySilent(await token({})).catch((error: unknown) => error);
  assert.ok(e instanceof AppError, `expected AppError, got ${String(e)}`);
  assert.equal(e.status, 502);
  assert.equal(e.code, "auth/idp-unreachable");
  assert.ok(e.cause instanceof joseErrors.JWKSTimeout, "the timeout travels on as the cause");
  assert.match(describeError(e), /ERR_JWKS_TIMEOUT: request timed out.*\[the host is unreachable/);
});

test("a key set without the token's key is a verdict on the token: 401", async () => {
  const e = await verifierAt(await jwksAnswering(200, JSON.stringify({ keys: [] })))(await token({})).catch(
    (error: unknown) => error,
  );
  assert.ok(e instanceof AppError);
  assert.equal(e.status, 401);
  assert.equal(e.code, "auth/invalid-token");
});

test("expandAudienceTwins: each audience gains its trailing-slash twin, exact literals only", () => {
  assert.deepEqual(expandAudienceTwins("https://h").sort(), ["https://h", "https://h/"]);
  assert.deepEqual(expandAudienceTwins("https://h/mcp").sort(), ["https://h/mcp", "https://h/mcp/"]);
  // a list is de-duplicated; no prefix widening ("https://h" never admits "https://h/mcp")
  assert.deepEqual(expandAudienceTwins(["https://h", "https://h/"]).sort(), ["https://h", "https://h/"]);
});

test("audience list + trailing-slash twin: the SDK's `${origin}/` aud matches a bare-origin config", async () => {
  const port = (jwks.address() as { port: number }).port;
  const multi = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: [AUDIENCE, `${AUDIENCE}/mcp`],
    loginClaim: "github_login",
  });
  // bare origin configured, token carries the SDK-normalised trailing slash → accepted
  assert.equal((await multi(await token({ audience: `${AUDIENCE}/` }))).login, "petra");
  // the second resource identifier is accepted too
  assert.equal((await multi(await token({ audience: `${AUDIENCE}/mcp` }))).login, "petra");
  // an unrelated audience is still rejected — no prefix/normalising escape
  assert.equal(await codeOf(multi(await token({ audience: "https://evil.example" }))), "auth/wrong-audience");
});

test("FAIL CLOSED: preferred_username without the login claim is refused, never used", async () => {
  const t = await new SignJWT({ preferred_username: "victim-gh-login", name: "Mallory" })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject("user-2")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  assert.equal(await codeOf(verify(t)), "auth/missing-claim");
});

test("a custom login claim is honored; name falls back to the login", async () => {
  const port = (jwks.address() as { port: number }).port;
  const custom = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "gitlab_username",
  });
  const t = await new SignJWT({ gitlab_username: "petra-gl" })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject("user-3")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  const id = await custom(t);
  assert.equal(id.login, "petra-gl");
  assert.equal(id.name, "petra-gl");
});

test("cell mode: a required claim gates the tenant — wrong installation_id → 401, matching → ok", async () => {
  const port = (jwks.address() as { port: number }).port;
  const cell = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "github_login",
    requiredClaims: { installation_id: "145185795" },
  });
  // a token minted for another tenant (shared audience) is rejected as wrong-tenant
  assert.equal(await codeOf(cell(await token({ claims: { installation_id: "999" } }))), "auth/wrong-tenant");
  // a token with no installation_id at all is rejected (absent !== expected)
  assert.equal(await codeOf(cell(await token({}))), "auth/wrong-tenant");
  // the matching tenant passes and still yields the identity
  const id = await cell(await token({ claims: { installation_id: "145185795" } }));
  assert.equal(id.login, "petra");
});

test("LIVE_OIDC_ALLOWED_CLIENTS: only tokens issued to a listed client (azp, Entra ID v1: appid, RFC 9068: client_id); unset, any", async () => {
  const port = (jwks.address() as { port: number }).port;
  const allowing = (allowedClients?: string[]) =>
    makeOidcVerifier({
      issuer: ISSUER,
      jwksUrl: `http://127.0.0.1:${port}/jwks`,
      audience: AUDIENCE,
      loginClaim: "github_login",
      ...(allowedClients ? { allowedClients } : {}),
    });
  const listed = allowing(["designiq-web", "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d"]);
  assert.equal((await listed(await token({ claims: { azp: "designiq-web" } }))).login, "petra");
  // Entra ID's v1 tokens name the client in appid
  assert.equal(
    (await listed(await token({ claims: { appid: "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d" } }))).login,
    "petra",
  );
  // another app of the same IdP, with a token for the same audience: refused, naming it
  await assert.rejects(listed(await token({ claims: { azp: "some-other-app" } })), (e: AppError) => {
    assert.equal(e.code, "auth/client-not-allowed");
    assert.equal(e.status, 401);
    assert.equal(
      e.message,
      "token issued to the client application some-other-app, which LIVE_OIDC_ALLOWED_CLIENTS does not list",
    );
    return true;
  });
  // compared exactly: neither a prefix nor another case
  assert.equal(await codeOf(listed(await token({ claims: { azp: "designiq-web-2" } }))), "auth/client-not-allowed");
  assert.equal(await codeOf(listed(await token({ claims: { azp: "DESIGNIQ-WEB" } }))), "auth/client-not-allowed");
  // azp wins over appid, and a token that names no client is refused too
  assert.equal(
    await codeOf(listed(await token({ claims: { azp: "some-other-app", appid: "designiq-web" } }))),
    "auth/client-not-allowed",
  );
  await assert.rejects(
    listed(await token({})),
    /token names no client application \(no azp, appid or client_id claim\)/,
  );
  // checked on a verified token only: a forged one stays an invalid token
  assert.equal(
    await codeOf(listed(await token({ claims: { azp: "some-other-app" }, key: rogueKey }))),
    "auth/invalid-token",
  );
  // RFC 9068 tokens (WorkOS AuthKit's) name the client in client_id and carry no azp
  const workos = allowing(["client_01JABCDEF"]);
  assert.equal((await workos(await token({ claims: { client_id: "client_01JABCDEF" } }))).login, "petra");
  assert.equal(
    await codeOf(workos(await token({ claims: { client_id: "client_01JOTHER" } }))),
    "auth/client-not-allowed",
  );
  // ...behind azp and appid, which a token that has them is judged by
  assert.equal(
    await codeOf(listed(await token({ claims: { azp: "some-other-app", client_id: "designiq-web" } }))),
    "auth/client-not-allowed",
  );
  // unset or empty: today's behaviour, any client and none
  for (const verifier of [allowing(), allowing([])]) {
    assert.equal((await verifier(await token({ claims: { azp: "some-other-app" } }))).login, "petra");
    assert.equal((await verifier(await token({}))).login, "petra");
  }
});

test("LIVE_OIDC_ALLOWED_CLIENTS: an Entra ID GUID in any case, as Entra ID takes it; any other id compared exactly", async () => {
  const port = (jwks.address() as { port: number }).port;
  const allowing = (allowedClients: string[]) =>
    makeOidcVerifier({
      issuer: ISSUER,
      jwksUrl: `http://127.0.0.1:${port}/jwks`,
      audience: AUDIENCE,
      loginClaim: "github_login",
      allowedClients,
    });
  const lower = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
  const upper = lower.toUpperCase();
  // copied in upper case from somewhere; Entra ID's tokens name the client in lower case
  for (const [listed, named] of [
    [upper, lower],
    [lower, upper],
    [upper, upper],
  ] as const) {
    const verifier = allowing([listed]);
    assert.equal((await verifier(await token({ claims: { azp: named } }))).login, "petra", `${listed} / azp ${named}`);
    assert.equal((await verifier(await token({ claims: { appid: named } }))).login, "petra", `${listed} / appid`);
  }
  // still the whole GUID: another one, or one digit short, is refused
  const verifier = allowing([upper]);
  assert.equal(
    await codeOf(verifier(await token({ claims: { azp: "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8e" } }))),
    "auth/client-not-allowed",
  );
  assert.equal(await codeOf(verifier(await token({ claims: { azp: lower.slice(0, -1) } }))), "auth/client-not-allowed");
  // a client id that is no GUID keeps its case (Keycloak may tell designiq-web from DESIGNIQ-WEB)
  assert.equal(
    await codeOf(allowing(["DESIGNIQ-WEB"])(await token({ claims: { azp: "designiq-web" } }))),
    "auth/client-not-allowed",
  );
});

test("a token without an expiry is refused (review L67)", async () => {
  const forever = await new SignJWT({ github_login: "petra", name: "Petra" })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject("user-1")
    .setIssuedAt()
    .sign(privateKey);
  assert.equal(await codeOf(verify(forever)), "auth/invalid-token");
});

test("gitlabLoginClaim: the GitLab username from its own claim, when the IdP issues one (a host on github.com and a GitLab)", async () => {
  const port = (jwks.address() as { port: number }).port;
  const both = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "github_login",
    gitlabLoginClaim: "gitlab_username",
  });
  const id = await both(await token({ claims: { gitlab_username: "p.pilot" } }));
  assert.deepEqual([id.login, id.gitlabLogin], ["petra", "p.pilot"]);
  const without = await both(await token({}));
  assert.equal(without.gitlabLogin, null, "configured and missing: no GitLab identity, never the GitHub login");
  const notConfigured = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "github_login",
  });
  assert.equal((await notConfigured(await token({}))).gitlabLogin, undefined, "no such claim: the login is GitLab's");
});

test("gitlabUserId: a positive whole number as a JSON number or its digits as a string, nothing else", () => {
  // an IdP writes a number either way (Entra ID's Integer directory extension: Microsoft does not say which)
  assert.equal(gitlabUserId(42), 42);
  assert.equal(gitlabUserId("42"), 42);
  assert.equal(gitlabUserId(1), 1);
  assert.equal(gitlabUserId("999999999999999"), 999_999_999_999_999, "15 digits, a safe integer");
  assert.equal(gitlabUserId(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  for (const malformed of [
    0,
    -42,
    4.2,
    Number.MAX_SAFE_INTEGER + 1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "",
    "0",
    "042",
    "+42",
    "-42",
    " 42",
    "42 ",
    "4 2",
    "42\n",
    "\t42",
    "4.2",
    "42.0",
    "4e1",
    "0x2a",
    "٤٢",
    "１２",
    "1000000000000000",
    "42abc",
    "abc",
    true,
    null,
    undefined,
    [42],
    ["42"],
    { id: 42 },
  ]) {
    assert.equal(gitlabUserId(malformed), null, `no user id: ${JSON.stringify(malformed) ?? String(malformed)}`);
  }
  // linear on a long run of digits (CodeQL: no polynomial regular expression on token text)
  const started = performance.now();
  assert.equal(gitlabUserId(`${"9".repeat(100_000)}x`), null);
  assert.ok(performance.now() - started < 100, "a long claim is refused at once");
});

test("gitlabIdClaim: the GitLab user id from the signed claims; missing or malformed is no GitLab identity, never the username or the login", async () => {
  const port = (jwks.address() as { port: number }).port;
  const byId = makeOidcVerifier({
    issuer: ISSUER,
    jwksUrl: `http://127.0.0.1:${port}/jwks`,
    audience: AUDIENCE,
    loginClaim: "oid",
    gitlabIdClaim: "extn.gitlabUserId",
  });
  const oid = "11111111-2222-4333-8444-555555555555";
  const number = await byId(await token({ claims: { oid, "extn.gitlabUserId": 42 } }));
  assert.deepEqual([number.login, number.gitlabId, number.gitlabLogin], [oid, 42, undefined]);
  const string = await byId(await token({ claims: { oid, "extn.gitlabUserId": "42" } }));
  assert.equal(string.gitlabId, 42, "the same id as a string of digits");
  // a person whose token lacks it, or holds no user id: no GitLab identity, and nothing else stands in
  for (const claims of [
    { oid },
    { oid, "extn.gitlabUserId": "042" },
    { oid, "extn.gitlabUserId": "42 " },
    { oid, "extn.gitlabUserId": -42 },
    { oid, "extn.gitlabUserId": [42] },
    { oid, "extn.gitlabUserId": "petra", gitlab_username: "petra", github_login: "petra" },
  ]) {
    const id = await byId(await token({ claims }));
    assert.equal(id.gitlabId, null, JSON.stringify(claims));
    assert.equal(id.gitlabLogin, undefined, "the username claim is not read");
    assert.equal(id.login, oid);
  }
  // unset: no such field at all, as before
  assert.equal("gitlabId" in (await verify(await token({ claims: { "extn.gitlabUserId": 42 } }))), false);
});
