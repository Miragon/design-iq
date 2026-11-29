/**
 * The log (src/log.ts, review L38, M51): a time and a level on every line, one line
 * per entry whatever a client put into a value (a room name with a newline forged a
 * "released ..." line of its own), a bound on its length, the request it was written
 * for, JSON lines on request.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  bounded,
  escapeControl,
  formatEntry,
  inRequest,
  installLogger,
  MAX_LINE_CHARS,
  requestIdOf,
} from "../src/log.ts";

const AT = new Date("2026-11-29T10:00:00.000Z");

test("a value with a newline stays in its line: no forged entry, terminal escapes too", () => {
  const room = "nope\nreleased acme/review-content (1 file(s)) by @ceo → https://example/pull/1";
  const line = formatEntry({ level: "info", message: `connect: ${room}`, time: AT }, "text");
  assert.equal(line.split("\n").length, 1);
  assert.equal(
    line,
    "2026-11-29T10:00:00.000Z INFO  connect: nope\\nreleased acme/review-content (1 file(s)) by @ceo → https://example/pull/1",
  );
  assert.equal(escapeControl("a\r\tb\u001b[31mred\u2028c"), "a\\r\\tb\\u001b[31mred\\u2028c");
  const json = formatEntry({ level: "warn", message: `x\ny\u2028z`, time: AT, requestId: "req-1" }, "json");
  assert.equal(json.split("\n").length, 1);
  assert.ok(!json.includes("\u2028"), "a line separator would break a JSON-lines reader too");
  assert.deepEqual(JSON.parse(json), {
    time: "2026-11-29T10:00:00.000Z",
    level: "warn",
    msg: "x\ny\u2028z",
    requestId: "req-1",
  });
});

test("a line is bounded, what is cut is counted", () => {
  assert.equal(bounded("abcdef", 4), "abcd... (2 more characters)");
  const line = formatEntry({ level: "info", message: "x".repeat(MAX_LINE_CHARS * 3), time: AT }, "text");
  assert.ok(line.length < MAX_LINE_CHARS + 100);
  assert.match(line, /\.\.\. \(16384 more characters\)$/);
});

test("a request id: a plain token from the client or proxy is kept, anything else replaced", () => {
  assert.equal(requestIdOf("3f1c-proxy.id:42"), "3f1c-proxy.id:42");
  assert.equal(requestIdOf(["first", "second"]), "first");
  for (const bad of [undefined, "", "a b", "x\ninjected", "y".repeat(200)]) {
    assert.match(requestIdOf(bad), /^[0-9a-f-]{36}$/, `"${bad}" is no plain token`);
  }
});

test("console through the log: levels, the request's id, the level filter, stderr from warn on", async (t) => {
  const saved = { ...console };
  t.after(() => Object.assign(console, saved));
  const written: Array<[string, string]> = [];
  installLogger({
    format: "text",
    level: "info",
    now: () => AT,
    write: (line, level) => void written.push([level, line]),
  });
  console.log("restored: acme/models/processes/a.bpmn (12 chars from live.db)");
  console.log("WARN: acme/models/processes/a.bpmn is written while it is no well-formed XML");
  console.warn("security: 401 auth/wrong-tenant on GET /api/repos");
  console.error("[onStoreDocument]", new Error("disk full"));
  console.debug("dropped below info");
  console.log();
  await inRequest("req-7", async () => {
    await new Promise((resolve) => setImmediate(resolve));
    console.error("500 on GET /api/x: boom");
  });
  assert.deepEqual(
    written.map(([level]) => level),
    ["info", "warn", "warn", "error", "error"],
  );
  assert.equal(
    written[0]?.[1],
    "2026-11-29T10:00:00.000Z INFO  restored: acme/models/processes/a.bpmn (12 chars from live.db)",
  );
  const stack = written[3]?.[1] ?? "";
  assert.ok(stack.startsWith("2026-11-29T10:00:00.000Z ERROR [onStoreDocument] Error: disk full\\n    at "), stack);
  assert.ok(!stack.includes("\n"), "a stack trace is one line");
  assert.equal(written[4]?.[1], "2026-11-29T10:00:00.000Z ERROR 500 on GET /api/x: boom [req req-7]");

  written.length = 0;
  installLogger({
    format: "json",
    level: "warn",
    now: () => AT,
    write: (line, level) => void written.push([level, line]),
  });
  console.log("below warn: not written");
  console.warn("written");
  assert.deepEqual(written, [["warn", '{"time":"2026-11-29T10:00:00.000Z","level":"warn","msg":"written"}']]);
});
