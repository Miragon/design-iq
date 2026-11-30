/** AppError + errorBody — the typed-error → HTTP mapping (src/errors.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError, errorBody } from "../src/index.ts";

test("AppError: explicit fields, defaults, instanceof Error", () => {
  const e = new AppError("release/version-bump-required", "bump it", { status: 422, expose: true });
  assert.ok(e instanceof Error);
  assert.equal(e.name, "AppError");
  assert.equal(e.code, "release/version-bump-required");
  assert.equal(e.status, 422);
  assert.equal(e.expose, true);
  assert.equal(e.message, "bump it");

  const d = new AppError("x/y", "m");
  assert.equal(d.status, 500, "default status");
  assert.equal(d.expose, false, "default: not exposed to anonymous callers");
});

test("AppError: cause passes through; absent cause leaves no cause property", () => {
  const inner = new Error("git plumbing");
  const e = new AppError("x/y", "m", { cause: inner });
  assert.equal(e.cause, inner);
  assert.equal("cause" in new AppError("x/y", "m"), false);
});

test("errorBody: expose=true shows the message even to anonymous callers; code always included", () => {
  const { status, body } = errorBody(
    new AppError("release/upstream-changed", "changed upstream", { status: 409, expose: true }),
  );
  assert.equal(status, 409);
  assert.deepEqual(body, { error: "changed upstream", code: "release/upstream-changed" });
});

test("errorBody: details go with the message, never without it", () => {
  const details = { files: ["processes/a.bpmn"] };
  const exposed = new AppError("release/conflict", "1 file changed on main", { status: 409, expose: true, details });
  assert.deepEqual(errorBody(exposed).body, { error: "1 file changed on main", code: "release/conflict", details });
  const hidden = new AppError("repo/secret-detail", "path /var/lib/x", {
    status: 404,
    details: { path: "/var/lib/x" },
  });
  assert.deepEqual(errorBody(hidden).body, { error: "internal error", code: "repo/secret-detail" });
  assert.deepEqual(errorBody(hidden, { authenticated: true }).body.details, { path: "/var/lib/x" });
  assert.equal("details" in errorBody(new AppError("x/y", "m", { expose: true })).body, false, "absent: no key");
});

test("errorBody: expose=false sanitizes for anonymous but keeps the machine code", () => {
  const e = new AppError("repo/secret-detail", "path /var/lib/x leaked", { status: 404 });
  assert.deepEqual(errorBody(e), { status: 404, body: { error: "internal error", code: "repo/secret-detail" } });
  // authenticated caller gets the actionable text
  assert.deepEqual(errorBody(e, { authenticated: true }), {
    status: 404,
    body: { error: "path /var/lib/x leaked", code: "repo/secret-detail" },
  });
});

test("errorBody: plain Error → 500 with a fixed text for EVERY caller, signed in too; NO code key", () => {
  // what the acceptance saw signed in: a git command line with the data and temp paths
  const e = new Error(
    "Command failed: git -C /data/workspaces/acme/models worktree add -b release/x /tmp/designiq-release-f8Qlw4 efd40dd",
  );
  const anon = errorBody(e);
  assert.deepEqual(anon, { status: 500, body: { error: "internal error" } });
  assert.equal("code" in anon.body, false);
  assert.deepEqual(errorBody(e, { authenticated: true }), { status: 500, body: { error: "internal error" } });
  // with the request id: the text names it, so a person can hand it to the administrator
  assert.deepEqual(errorBody(e, { authenticated: true, requestId: "req-1" }), {
    status: 500,
    body: { error: "internal error (request req-1)", requestId: "req-1" },
  });
});

test("errorBody: non-Error thrown values are hidden alike", () => {
  assert.deepEqual(errorBody("boom", { authenticated: true }), { status: 500, body: { error: "internal error" } });
  assert.deepEqual(errorBody(42), { status: 500, body: { error: "internal error" } });
  assert.deepEqual(errorBody(undefined, { authenticated: true }), { status: 500, body: { error: "internal error" } });
});
