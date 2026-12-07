/**
 * The tools' error policy (src/mcp/errors.ts): a refusal is data in the server's own
 * words, an unexpected error reaches the caller as "<tool> failed (<code>). See the
 * server log." and stderr gets one line without the error's message, which may quote
 * the file a parser read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Refusal } from "../src/domain/refusal.ts";
import { errorCode, guarded, unexpectedLine } from "../src/mcp/errors.ts";
import type { ToolResult } from "../src/mcp/results.ts";
import { canary } from "./fixtures.ts";

const textOf = (r: ToolResult): string => r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

function systemError(secret: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`ENOENT: no such file, open '${secret}'`), {
    code: "ENOENT",
    syscall: "open",
    path: "/tmp/somewhere/model.bpmn",
  });
}

test("an unexpected system error: the code for the caller, one log line with class, code, syscall and path", async () => {
  const secret = canary();
  const lines: string[] = [];
  const run = guarded(
    "validate",
    (l) => lines.push(l),
    async () => {
      throw systemError(secret);
    },
  );
  const r = await run({});
  assert.equal(r.isError, true);
  assert.equal(textOf(r), "validate failed (ENOENT). See the server log.");
  assert.deepEqual(r.structuredContent, {
    ok: false,
    code: "ENOENT",
    message: "validate failed (ENOENT). See the server log.",
  });
  assert.deepEqual(lines, ["validate failed: Error ENOENT open /tmp/somewhere/model.bpmn"]);
  assert.ok(!JSON.stringify(r).includes(secret) && !lines.join("\n").includes(secret), "no message reached anyone");
});

test("an error without a code, or with a code that is no code, answers 'internal error'", async () => {
  const secret = canary();
  const lines: string[] = [];
  const parse = guarded(
    "list_models",
    (l) => lines.push(l),
    async () => {
      throw new SyntaxError(`Unexpected token in ${secret}`);
    },
  );
  const r = await parse({});
  assert.equal(textOf(r), "list_models failed (internal error). See the server log.");
  assert.deepEqual(lines, ["list_models failed: SyntaxError"]);
  assert.equal(errorCode({ code: `bad code ${secret}` }), "internal error");
  assert.equal(errorCode({ code: 42 }), "internal error");
  assert.equal(unexpectedLine("x", "a thrown string"), "x failed: string");
  assert.ok(!lines.join("\n").includes(secret));
});

test("with DESIGNIQ_DEBUG the stack goes to the log, never to the caller", async () => {
  const lines: string[] = [];
  const run = guarded(
    "create_model",
    (l) => lines.push(l),
    async () => {
      throw Object.assign(new Error("boom"), { code: "EACCES" });
    },
    { debug: true },
  );
  const r = await run({});
  assert.equal(textOf(r), "create_model failed (EACCES). See the server log.");
  assert.ok(lines.length > 1 && lines.slice(1).some((l) => /^\s+at /.test(l)), "the stack is logged");
});

test("a refusal is data: its code and message for the model, the widget's text for an app-only tool", async () => {
  const lines: string[] = [];
  const refusal = new Refusal(
    "gate/invalid",
    "Refused: processes/a.bpmn does not validate (bpmn/parse line 3).",
    "raw",
  );
  const model = await guarded(
    "create_model",
    (l) => lines.push(l),
    async () => {
      throw refusal;
    },
  )({});
  assert.equal(model.isError, true);
  assert.equal(textOf(model), refusal.message);
  assert.deepEqual(model.structuredContent, { ok: false, code: "gate/invalid", message: refusal.message });
  const app = await guarded(
    "save_model_content",
    (l) => lines.push(l),
    async () => {
      throw refusal;
    },
    { app: true },
  )({});
  assert.equal(app.isError, true);
  assert.equal(textOf(app), "raw", "the widget shows the validator's own words");
  assert.equal(app.structuredContent, undefined, "an app-only result has no structuredContent");
  assert.deepEqual(lines, [], "a refusal is not logged as a failure");
});

test("content/busy (a file another program holds on Windows): the widget shows its text, the model gets its facts", async () => {
  const busy = new Refusal(
    "content/busy",
    "processes/order.bpmn is open in another program, which keeps Windows from replacing it; close it or wait a " +
      "moment, then save again.",
    undefined,
    { path: "processes/order.bpmn", attempts: 7, errno: "EBUSY", waitedMs: 1575 },
  );
  const lines: string[] = [];
  const throwing = async (): Promise<ToolResult> => {
    throw busy;
  };
  const app = await guarded("save_model_content", (l) => lines.push(l), throwing, { app: true })({});
  assert.equal(app.isError, true);
  assert.equal(textOf(app), busy.message, "the widget's text (appFailure)");
  assert.equal(app.structuredContent, undefined);
  const model = await guarded("edit_model", (l) => lines.push(l), throwing)({});
  assert.equal(textOf(model), busy.message);
  assert.deepEqual(model.structuredContent, {
    ok: false,
    code: "content/busy",
    message: busy.message,
    path: "processes/order.bpmn",
    attempts: 7,
    errno: "EBUSY",
    waitedMs: 1575,
  });
  assert.deepEqual(lines, [], "an expected refusal is no log line");
});
