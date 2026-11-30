/**
 * describeError (src/domain/error-detail.ts): the log line names WHY an outbound call
 * failed (the cause chain fetch hides behind "fetch failed", the "fatal:" line git
 * puts after its command line) and the setting a corporate network needs.
 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { describeError, NETWORK_HINT, PROXY_HINT, TLS_HINT } from "../src/domain/error-detail.ts";

const withCode = (message: string, code: string): Error => Object.assign(new Error(message), { code });

test("fetch's cause chain: the DNS miss behind 'fetch failed', with the proxy hint", () => {
  const e = new TypeError("fetch failed", { cause: withCode("getaddrinfo ENOTFOUND idp.acme.internal", "ENOTFOUND") });
  assert.equal(describeError(e), `fetch failed (getaddrinfo ENOTFOUND idp.acme.internal) [${NETWORK_HINT}]`);
});

test("an untrusted certificate names its code and the CA hint", () => {
  const e = new TypeError("fetch failed", {
    cause: withCode("unable to get local issuer certificate", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"),
  });
  assert.equal(
    describeError(e),
    `fetch failed (UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate) [${TLS_HINT}]`,
  );
});

test("an AppError keeps its own message first and the whole chain after it", () => {
  const e = new AppError("auth/idp-unreachable", "the JWKS could not be fetched", {
    status: 502,
    cause: new TypeError("fetch failed", { cause: withCode("self-signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT") }),
  });
  assert.equal(
    describeError(e),
    `the JWKS could not be fetched (fetch failed; DEPTH_ZERO_SELF_SIGNED_CERT: self-signed certificate) [${TLS_HINT}]`,
  );
});

test("a failed git: the fatal line, not the command line, also behind a caller's prefix", () => {
  const stderr =
    "Command failed: git -C /data/workspaces/acme/processes fetch origin main\n" +
    "fatal: unable to access 'https://git.acme.internal/acme/processes/': SSL certificate problem: unable to get local issuer certificate\n";
  assert.equal(
    describeError(new Error(stderr)),
    `fatal: unable to access 'https://git.acme.internal/acme/processes/': SSL certificate problem: unable to get local issuer certificate [${TLS_HINT}]`,
  );
  const proxy =
    "clone acme/processes failed: Command failed: git clone --branch main https://github.com/acme/processes /data/x\n" +
    "Cloning into '/data/x'...\nfatal: unable to access 'https://github.com/acme/processes/': Could not resolve proxy: proxy.acme.internal\n";
  assert.equal(
    describeError(new Error(proxy)),
    `clone acme/processes failed: fatal: unable to access 'https://github.com/acme/processes/': Could not resolve proxy: proxy.acme.internal [${PROXY_HINT}]`,
  );
});

test("anything else: its first line, no hint", () => {
  assert.equal(
    describeError(new Error("permission check acme/x/petra → 500 boom\nstack")),
    "permission check acme/x/petra → 500 boom",
  );
  assert.equal(describeError("a string"), "a string");
  assert.equal(describeError(new Error("release failed", { cause: new Error("release failed") })), "release failed");
});

test("a real refused connection: fetch's own error reads as unreachable", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  const error = await fetch(`http://127.0.0.1:${port}/`).catch((e: unknown) => e);
  const line = describeError(error);
  assert.match(line, /^fetch failed \(.*ECONNREFUSED/);
  assert.ok(line.endsWith(`[${NETWORK_HINT}]`), line);
});

test("a host with several addresses: the AggregateError's errors, not its empty message", () => {
  const each = (address: string): Error => withCode(`connect ECONNREFUSED ${address}:443`, "ECONNREFUSED");
  const all = Object.assign(new AggregateError([each("::1"), each("127.0.0.1")], ""), { code: "ECONNREFUSED" });
  assert.equal(
    describeError(new TypeError("fetch failed", { cause: all })),
    `fetch failed (connect ECONNREFUSED ::1:443, connect ECONNREFUSED 127.0.0.1:443) [${NETWORK_HINT}]`,
  );
});

test("timeouts read as unreachable: jose's JWKS timeout, an aborted fetch", () => {
  assert.equal(describeError(withCode("request timed out", "ERR_JWKS_TIMEOUT")), `request timed out [${NETWORK_HINT}]`);
  const aborted = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  assert.equal(describeError(aborted), `The operation was aborted due to timeout [${NETWORK_HINT}]`);
});

test("the proxy refusing: Node's tunnel error and git's CONNECT line get the proxy hint", () => {
  const node = new TypeError("fetch failed", {
    cause: withCode("Proxy response (407) !== 200 when HTTP Tunneling", "UND_ERR_ABORTED"),
  });
  assert.ok(describeError(node).endsWith(`[${PROXY_HINT}]`));
  const git = new Error(
    "Command failed: git fetch origin main\nfatal: unable to access 'https://github.com/a/b/': CONNECT tunnel failed, response 407\n",
  );
  assert.equal(
    describeError(git),
    `fatal: unable to access 'https://github.com/a/b/': CONNECT tunnel failed, response 407 [${PROXY_HINT}]`,
  );
});

test("a cause that is no error is left out: jose's claim failure keeps the token's payload there (finding 33)", () => {
  // what jose 6 throws for a token without the audience claim: its cause is a plain
  // object holding the claim, the reason and the whole payload
  const jose = Object.assign(
    new Error('missing required "aud" claim', {
      cause: { claim: "aud", reason: "missing", payload: { sub: "u-1", email: "petra@acme.test" } },
    }),
    { code: "ERR_JWT_CLAIM_VALIDATION_FAILED" },
  );
  const e = new AppError("auth/wrong-audience", "token not issued for this resource", { status: 401, cause: jose });
  const line = describeError(e);
  assert.equal(
    line,
    'token not issued for this resource (ERR_JWT_CLAIM_VALIDATION_FAILED: missing required "aud" claim)',
  );
  assert.doesNotMatch(line, /\[object Object\]|petra@acme\.test/);
  // a thrown value that is no error at all still reads as itself
  assert.equal(describeError("plain text"), "plain text");
});
