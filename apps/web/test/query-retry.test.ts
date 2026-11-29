/**
 * The SPAs' query defaults (@designiq/api-client): what may pass on its own (a host
 * restarting, a proxy between deploys, the network) is retried; an answer is not,
 * and a 401 signs the person out at once (review M76, M77).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { api, ApiError, isSignedOut, retryTransient } from "@designiq/api-client";

test("retryTransient: network failures and 5xx up to three times, never a 4xx", () => {
  assert.equal(retryTransient(0, new TypeError("Failed to fetch")), true);
  assert.equal(retryTransient(2, new ApiError("bad gateway", 502)), true);
  assert.equal(retryTransient(3, new ApiError("bad gateway", 502)), false, "three retries, then the error shows");
  for (const status of [400, 401, 403, 404, 409, 422]) {
    assert.equal(retryTransient(0, new ApiError("no", status)), false, String(status));
  }
});

test("isSignedOut: only a 401", () => {
  assert.equal(isSignedOut(new ApiError("not logged in", 401)), true);
  assert.equal(isSignedOut(new ApiError("bad gateway", 502)), false);
  assert.equal(isSignedOut(new TypeError("Failed to fetch")), false);
  assert.equal(isSignedOut(null), false);
});

test("api: an error carries the host's message, status and code", async (t) => {
  const reply = (status: number, body: unknown) =>
    t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status }));
  reply(409, { error: "more would be discarded than you were shown", code: "sync/changes-moved" });
  await assert.rejects(api("/api/x"), (e: ApiError) => {
    assert.equal(e.status, 409);
    assert.equal(e.code, "sync/changes-moved");
    assert.match(e.message, /more would be discarded/);
    return true;
  });
  reply(500, { error: "internal error", code: 7 });
  await assert.rejects(api("/api/x"), (e: ApiError) => e.status === 500 && e.code === undefined);
});

test("api: a page in place of data is an error that says to reload, never a JSON parse error", async (t) => {
  // a host that serves its app for a route it does not have, a proxy's sign-in page (review L56)
  const page = '<!doctype html><html><head><script type="module" src="/assets/index-NEW.js"></script>';
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(page, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
  );
  await assert.rejects(api("/api/repos/acme/models/route-of-another-version"), (e: ApiError) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.code, "api/not-data");
    assert.equal(e.status, 200);
    assert.match(e.message, /web page, not data/);
    assert.match(e.message, /reload/);
    assert.doesNotMatch(e.message, /Unexpected token/);
    assert.equal(retryTransient(0, e), false, "an answer, not a hiccup");
    assert.equal(isSignedOut(e), false);
    return true;
  });
  // data still reads as data, labelled or not
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } }),
  );
  assert.deepEqual(await api("/api/x"), { ok: true });
});
