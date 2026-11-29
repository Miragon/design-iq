/**
 * The extension's REST calls (host-api.ts) against a real HTTP server: a host
 * that does not answer ends the call after its time limit, with words that say
 * so, instead of a command that waits for minutes (L88); a Cancel ends it at
 * once; a refused credential is told apart from a host that cannot be asked.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";

import { HostError, hostJson } from "../../host-api.ts";

let base = "";
const hanging: ServerResponse[] = [];
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  if (req.url === "/hang") return void hanging.push(res); // headers never come
  if (req.url === "/me") {
    res.writeHead(401, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ error: "not signed in" }));
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, auth: req.headers.authorization ?? null }));
});

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => {
  for (const res of hanging) res.destroy();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

test("a host that does not answer ends the call after its time limit, and says so", async () => {
  const began = Date.now();
  await assert.rejects(hostJson(`${base}/hang`, { timeoutMs: 300 }), (err: Error) => {
    assert.equal(err.message, `${base} did not answer within 0 s`);
    return true;
  });
  const waited = Date.now() - began;
  assert.ok(waited >= 250 && waited < 3000, `gave up after ${waited} ms`);
  await assert.rejects(hostJson(`${base}/hang`, { timeoutMs: 1_200 }), /did not answer within 1 s/);
});

test("a Cancel ends the call at once", async () => {
  const cancel = new AbortController();
  const call = hostJson(`${base}/hang`, { signal: cancel.signal });
  setTimeout(() => cancel.abort(), 50);
  const began = Date.now();
  await assert.rejects(call, /^Error: cancelled$/);
  assert.ok(Date.now() - began < 2000);
});

test("an answer within the limit is the JSON, with the bearer sent", async () => {
  assert.deepEqual(await hostJson(`${base}/ok`, { token: "s3ssion" }), { ok: true, auth: "Bearer s3ssion" });
});

test("a refused credential is a HostError with its status and the host's words", async () => {
  await assert.rejects(hostJson(`${base}/me`, { token: "ended" }), (err: unknown) => {
    assert.ok(err instanceof HostError);
    assert.equal(err.status, 401);
    assert.equal(err.message, "not signed in");
    return true;
  });
});
