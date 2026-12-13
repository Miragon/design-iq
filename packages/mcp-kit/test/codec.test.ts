import assert from "node:assert/strict";
import { test } from "node:test";

import { fail, isMissingTool, ok, safe, unwrapToolResult } from "../index.ts";
import { toolText } from "../testing.ts";

test("ok: strings pass through, objects become pretty-printed JSON", () => {
  assert.deepEqual(ok("plain"), { content: [{ type: "text", text: "plain" }] });
  const result = ok({ a: 1 });
  assert.equal(result.content[0]?.text, JSON.stringify({ a: 1 }, null, 2));
  assert.equal(result.isError, undefined);
});

test("safe: a throw becomes fail() with the per-server prefix", async () => {
  const boom = () => {
    throw new Error("nope");
  };
  assert.deepEqual(await safe(boom)({}), fail("nope"));
  assert.deepEqual(await safe(boom, { prefix: "Unexpected error: " })({}), fail("Unexpected error: nope"));
});

test("unwrapToolResult: parses ok() payloads, throws the server message on isError", () => {
  assert.deepEqual(unwrapToolResult(ok({ a: 1 }), "t"), { a: 1 });
  assert.throws(() => unwrapToolResult(fail("agent-readable reason"), "t"), /agent-readable reason/);
  assert.throws(() => unwrapToolResult({ isError: true }, "t"), /t failed/);
});

test("isMissingTool: tool-not-found vs a real error", () => {
  assert.ok(isMissingTool(new Error("Tool list_todos not found"), "list_todos"));
  assert.ok(!isMissingTool(new Error("process 'x' not found"), "list_todos"));
});

test("toolText: raw first-block extraction for tests (prose stays prose)", () => {
  assert.deepEqual(toolText(fail("boom")), { isError: true, text: "boom" });
  assert.deepEqual(toolText(ok("no results.")), { isError: false, text: "no results." });
  assert.deepEqual(toolText({}), { isError: false, text: "" });
});

test("ok with maxBytes: an answer whose result would take more is refused in words, counted before it is built", () => {
  const value = { text: 'quote " and\nnewline', list: [1, 2, { deep: "ä" }] };
  const built = ok(value);
  // what maxBytes bounds: the result as its JSON-RPC message holds it
  const bytes = Buffer.byteLength(JSON.stringify(built));
  assert.deepEqual(ok(value, { maxBytes: bytes }), built, "at the limit: answered as before");
  const refused = ok(value, { maxBytes: bytes - 1 });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0]?.text ?? "", /too large to send in one message \(more than 0\.00 MB\)/);
  // a text passes through within the limit and is refused past it
  assert.deepEqual(ok("plain", { maxBytes: 1_000 }), ok("plain"));
  assert.equal(ok("x".repeat(2_000), { maxBytes: 1_000 }).isError, true);
  // issue #576, 6: 600 findings that each quote one id of 1,000,000 letters, 600 MB of JSON, past what a string holds
  const id = "x".repeat(1_000_000);
  const findings = Array.from({ length: 600 }, () => ({ message: `the earlier '${id}' matches whenever it does` }));
  const past = ok({ findings }, { maxBytes: 64 * 1024 * 1024 });
  assert.equal(past.isError, true);
  assert.match(past.content[0]?.text ?? "", /more than 67\.11 MB/);
});

test("ok with maxBytes refuses a text past the limit wherever the count of it stopped", () => {
  // the count of a text stops after the chunk that passes the limit; taking its two quotes off a count that stopped
  // one or two bytes past the limit let a text of 200,039 bytes through a limit of 65,575
  const frame = Buffer.byteLength(JSON.stringify(ok("")));
  const text = "a".repeat(200_000);
  for (const maxBytes of [65_574, 65_575, 65_576, 65_577, 131_111, 131_112, 131_113]) {
    const result = ok(text, { maxBytes });
    assert.equal(result.isError, true, `maxBytes ${maxBytes}`);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1_000, `maxBytes ${maxBytes}: in words`);
  }
  // within the limit, to the byte
  assert.deepEqual(ok(text, { maxBytes: frame + text.length }), ok(text));
  assert.equal(ok(text, { maxBytes: frame + text.length - 1 }).isError, true);
});
