/**
 * The change worker (WorkerRunner of ./node, src/worker/runner.ts, and its thread
 * src/worker/change-worker.ts): the registered engines and the gate around them
 * off the host's event loop, with BpmnEngine's lifecycle. It starts its thread
 * with the first task and runs every task on that one thread, one after the
 * other; a task's refusal or error is the one the inline run gives; a thread that
 * crashes or throws ends its task with a refusal in fixed words (never the
 * error's message, which may quote a model) and the next task starts a new one; a
 * task that cannot cross the thread is refused for its caller only, an answer
 * that cannot cross back in fixed words, never as an altered copy; close ends
 * the thread and refuses what waits. The store's save gate (content-core's
 * contentGate) runs there too and answers as on the host's thread, its refs read
 * on the host and their failure the host's own error, where the gate asks; so
 * does a stored decision a host's decision tools read, its view or its analysis.
 *
 * Byte for byte equality with the inline run over every engine's kit subject is
 * the engine kit's K16 (engine-kit.ts); the worker's file next to the runner and
 * a worker that does not start are entries.test.ts's.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { contentGate, type RefContext } from "@designiq/content-core";
import { analyzeDecision } from "@designiq/decisions/analyze";
import { AppError } from "@designiq/http-kit";
import { docCodecForPath } from "@designiq/notations/codecs";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";

import { ENGINES } from "../src/engines.ts";
import {
  type ChangeRunner,
  type ChangeTask,
  EngineRefusal,
  gatedApply,
  type GateRequest,
  InlineRunner,
  isEngineRefusal,
  type ToolWords,
} from "../src/index.ts";
import { WorkerRunner } from "../src/node.ts";
import { errorOf, sendReply, type WorkerReply } from "../src/worker/wire.ts";

const WORDS: ToolWords = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
  validate: "validate",
};
const PATH = "maps/kit.cm.json";
const MAP = templateFor("context-map", "kit", "Kit")!;
const CRASHING = new URL("./fixtures/change-worker/crashing-worker.ts", import.meta.url);

/** a gated title change of the Context Map template (or `ops` on `text` at `path`) on `runner` */
const titled = (
  runner: ChangeRunner,
  name: string,
  { text = MAP, path = PATH, ops }: { text?: string; path?: string; ops?: unknown[] } = {},
): Promise<unknown> => gatedApply(text, request(runner, path, ops ?? [{ op: "title", name }]));

function request(runner: ChangeRunner, path: string, ops: unknown[], notation = "context-map"): GateRequest {
  return {
    notation,
    engine: ENGINES["context-map"]!,
    runner,
    task: { kind: "apply", ops },
    path,
    lint: "block",
    words: WORDS,
  };
}

/** the engine's task alone (ChangeRunner.run) */
const engineTask = (ops: unknown[], notation = "context-map"): ChangeTask => ({
  kind: "apply",
  notation,
  text: MAP,
  ops,
  ctx: { path: PATH, words: WORDS },
});

/** what a call throws, or undefined */
async function thrown(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
    return undefined;
  } catch (e) {
    return e;
  }
}

/** a thrown AppError as data */
const appError = (e: unknown) => {
  assert.ok(e instanceof AppError, `an AppError, not ${String(e)}`);
  return { code: e.code, message: e.message, status: e.status, expose: e.expose, details: e.details };
};

test("the thread starts with the first task, every task runs on it in turn, and close ends it", async () => {
  const runner = new WorkerRunner();
  try {
    assert.equal(runner.threadId, undefined, "no thread before the first task");
    const inline = await titled(new InlineRunner(ENGINES), "One");
    assert.deepStrictEqual(await titled(runner, "One"), inline, "the gated attempt, as the inline run answers it");
    const first = runner.threadId;
    assert.ok(first !== undefined, "a thread after the first task");
    const both = await Promise.all([titled(runner, "Two"), titled(runner, "Three")]);
    assert.deepStrictEqual(both, [
      await titled(new InlineRunner(ENGINES), "Two"),
      await titled(new InlineRunner(ENGINES), "Three"),
    ]);
    assert.equal(runner.threadId, first, "one thread for every task");
  } finally {
    await runner.close();
  }
  assert.equal(runner.threadId, undefined, "close ended the thread");
});

test("a refusal in the thread is the inline one: the gate's AppError, the engine's EngineRefusal", async () => {
  const runner = new WorkerRunner();
  const inline = new InlineRunner(ENGINES);
  try {
    const ops = [{ op: "set", id: "ctx_nowhere", set: { name: "x" } }];
    const here = appError(await thrown(() => titled(inline, "", { ops })));
    assert.equal(here.code, "context-map-edit/not-found", "fixture: the engine refuses the op");
    assert.deepStrictEqual(appError(await thrown(() => titled(runner, "", { ops }))), here);

    const refusal = await thrown(() => runner.run(engineTask(ops)));
    const expected = await thrown(() => inline.run(engineTask(ops)));
    assert.ok(refusal instanceof EngineRefusal && expected instanceof EngineRefusal, "an EngineRefusal both ways");
    assert.ok(isEngineRefusal(refusal), "and one isEngineRefusal tells, as every host and engine does");
    assert.deepStrictEqual(
      { code: refusal.code, message: refusal.message, category: refusal.category, details: refusal.details },
      { code: expected.code, message: expected.message, category: expected.category, details: expected.details },
    );
  } finally {
    await runner.close();
  }
});

test("a task's own error in the thread is the inline one, and the thread goes on", async () => {
  const runner = new WorkerRunner();
  const inline = new InlineRunner(ENGINES);
  try {
    // a notation without an engine: the inline runner throws a plain Error
    const gated = (r: ChangeRunner) => gatedApply(MAP, request(r, "maps/kit.owm", [], "wardley"));
    const here = await thrown(() => gated(inline));
    const there = await thrown(() => gated(runner));
    assert.ok(here instanceof Error && there instanceof Error);
    assert.deepStrictEqual(
      { name: there.name, message: there.message, class: there.constructor.name },
      { name: here.name, message: here.message, class: here.constructor.name },
    );
    const run = await thrown(() => runner.run(engineTask([], "wardley")));
    assert.ok(run instanceof Error && !(run instanceof AppError));
    assert.equal(run.message, ((await thrown(() => inline.run(engineTask([], "wardley")))) as Error).message);
    const first = runner.threadId;
    await titled(runner, "After");
    assert.equal(runner.threadId, first, "an error is an answer: the thread stays");
  } finally {
    await runner.close();
  }
});

test("a thread that exits ends its task with a refusal in fixed words; the next task starts a new thread", async () => {
  const runner = new WorkerRunner({ workerUrl: CRASHING });
  try {
    await titled(runner, "Before");
    const first = runner.threadId;
    const e = appError(await thrown(() => titled(runner, "x", { path: "crash/exit.cm.json" })));
    assert.deepStrictEqual(e, {
      code: "model-engine/failed",
      message: "the model engine stopped while it worked on this change (exit code 7); nothing was written",
      status: 503,
      expose: true,
      details: undefined,
    });
    assert.deepStrictEqual(await titled(runner, "After"), await titled(new InlineRunner(ENGINES), "After"));
    assert.ok(runner.threadId !== undefined && runner.threadId !== first, "a new thread");
  } finally {
    await runner.close();
  }
});

test("a throw out of the thread: the same refusal, without the error's message; the next task starts a new thread", async () => {
  const runner = new WorkerRunner({ workerUrl: CRASHING });
  const canary = `Q${randomBytes(12).toString("hex")}`;
  try {
    // a thread that answered first: the one that throws, which the next task must not reuse
    await titled(runner, "Before");
    const first = runner.threadId;
    assert.ok(first !== undefined, "a thread answered before the throw");
    const e = await thrown(() => titled(runner, "x", { path: "crash/throw.cm.json", text: `{"title": "${canary}"}` }));
    const data = appError(e);
    assert.equal(data.code, "model-engine/failed");
    assert.equal(data.status, 503);
    assert.equal(
      data.message,
      "the model engine stopped while it worked on this change (Error); nothing was written",
      "the error's class, not its message",
    );
    assert.ok(
      !JSON.stringify({ ...data, stack: (e as Error).stack }).includes(canary),
      "the canary stays in the thread",
    );
    assert.deepStrictEqual(await titled(runner, "After"), await titled(new InlineRunner(ENGINES), "After"));
    assert.ok(runner.threadId !== undefined && runner.threadId !== first, "a new thread, not the one that threw");
  } finally {
    await runner.close();
  }
});

test("an answer that cannot cross back is refused in fixed words, never sent as an altered copy", () => {
  const sent: WorkerReply[] = [];
  // postMessage's own copy: structuredClone throws the DataCloneError postMessage throws
  const send = (reply: WorkerReply): void => void sent.push(structuredClone(reply));
  const refused = {
    kind: "app",
    code: "model-engine/failed",
    message: "the model engine's answer could not cross its thread; nothing was written",
    status: 500,
    expose: true,
  };
  sendReply(send, { id: 1, result: { text: "x", unchanged: false, report: () => "a function" } });
  assert.deepStrictEqual(sent.splice(0), [{ id: 1, error: refused }], "a result with a function in it");
  sendReply(send, {
    id: 2,
    error: { kind: "app", code: "x", message: "y", status: 422, expose: true, details: { f: Symbol("s") } },
  });
  assert.deepStrictEqual(sent.splice(0), [{ id: 2, error: refused }], "an error with a symbol in its details");
  const e = errorOf(refused as Parameters<typeof errorOf>[0]);
  assert.ok(e instanceof AppError && e.code === "model-engine/failed", "the host throws it as an AppError");
  // what copies goes as it is: a Map stays a Map, undefined stays a field
  const plain: WorkerReply = { id: 3, result: { names: new Map([["a", 1]]), unset: undefined } };
  sendReply(send, plain);
  assert.deepStrictEqual(sent.splice(0), [plain]);
});

test("a task that cannot cross the thread is refused for its caller only", async () => {
  const runner = new WorkerRunner();
  try {
    let deep: unknown = "x";
    for (let i = 0; i < 100_000; i++) deep = [deep];
    const nested = appError(
      await thrown(() => titled(runner, "", { ops: [{ op: "set", id: "ctx_a", set: { name: deep } }] })),
    );
    assert.deepStrictEqual(nested, {
      code: "model-engine/invalid-input",
      message: "the model engine cannot take this input: it is nested too deep",
      status: 400,
      expose: true,
      details: undefined,
    });
    const fn = appError(await thrown(() => titled(runner, "", { ops: [{ op: "title", name: () => "x" }] })));
    assert.equal(fn.code, "model-engine/invalid-input");
    assert.equal(fn.message, "the model engine cannot take this input: it holds a value that cannot be copied");
    assert.deepStrictEqual(await titled(runner, "After"), await titled(new InlineRunner(ENGINES), "After"));
  } finally {
    await runner.close();
  }
});

const BOARD = "processes/kit.board";
const NO_MODELS: RefContext = { models: [], modelsFolder: "processes" };

/** the board template with a model node that names a file no model is: the gate's refs check warns on it */
function boardShowing(file: string): string {
  const codec = docCodecForPath(BOARD)!;
  const doc = codec.decode(templateFor("board", "kit", "Kit")!);
  doc.elements["m_gone"] = { kind: "node", type: "model", file, x: 0, y: 0, width: 200, height: 120, z: "b" };
  return codec.encode(doc);
}

/** content-core's save gate on the host's thread, as designIQ local's store runs it without a worker */
const inlineGate = (
  text: string,
  path: string,
  lint: "block" | "warn",
  refs: () => Promise<RefContext | undefined>,
): Promise<unknown> => contentGate(text, { path, lint, codec: docCodecForPath(path), refs });

test("the save gate in the thread is content-core's: the same verdict, findings and canonical text", async () => {
  const runner = new WorkerRunner();
  const refs = async () => NO_MODELS;
  const broken = '{"schemaVersion":1,"elements":"x"}';
  const cases: [name: string, text: string, path: string, lint: "block" | "warn"][] = [
    ["a board that passes", templateFor("board", "kit", "Kit")!, BOARD, "block"],
    ["a board with a model node that names no model", boardShowing("processes/gone.bpmn"), BOARD, "block"],
    ["a board text the strict reader refuses", '{"format":"structured-model"}\nno json\n', BOARD, "warn"],
    ["a value chain with ERRORs, lint block", broken, "processes/kit.vc.json", "block"],
    ["a value chain with ERRORs, lint warn", broken, "processes/kit.vc.json", "warn"],
    ["a Context Map that passes", MAP, PATH, "block"],
    ["a file that is no model", "a: 1\n", "processes/kit.tests.yaml", "block"],
  ];
  try {
    for (const [name, text, path, lint] of cases) {
      const here = await inlineGate(text, path, lint, refs);
      assert.deepStrictEqual(await runner.contentGate(text, { path, lint, refs }), here, name);
    }
    const dangling = (await inlineGate(boardShowing("processes/gone.bpmn"), BOARD, "block", refs)) as {
      findings: { ruleId: string }[];
    };
    assert.deepEqual(
      dangling.findings.map((f) => f.ruleId),
      ["refs/dangling"],
      "fixture: the refs check ran on the board",
    );
  } finally {
    await runner.close();
  }
});

test("the save gate's refs: read on the host for a notation with references only, a failure where the gate asks", async () => {
  const runner = new WorkerRunner();
  let calls = 0;
  const counted = async () => (calls++, NO_MODELS);
  const boom = new Error("the folder could not be listed");
  const failing = async (): Promise<RefContext> => {
    throw boom;
  };
  try {
    await runner.contentGate(templateFor("value-chain", "kit", "Kit")!, {
      path: "processes/kit.vc.json",
      refs: counted,
    });
    assert.equal(calls, 0, "a value chain has no references: its refs are not read");
    await runner.contentGate(boardShowing("processes/gone.bpmn"), { path: BOARD, refs: counted });
    assert.equal(calls, 1, "a board's are, once");

    // the strict reader refuses first: the refs' failure is not the answer, as inline
    const unreadable = '{"format":"structured-model"}\nno json\n';
    assert.deepStrictEqual(
      await runner.contentGate(unreadable, { path: BOARD, refs: failing }),
      await inlineGate(unreadable, BOARD, "block", failing),
    );
    // the validator asks for them: the refs' own error, the very object inline throws
    const valid = boardShowing("processes/gone.bpmn");
    assert.equal(await thrown(() => inlineGate(valid, BOARD, "block", failing)), boom, "fixture: inline throws it");
    assert.equal(await thrown(() => runner.contentGate(valid, { path: BOARD, refs: failing })), boom);
    assert.deepStrictEqual(
      await runner.contentGate(valid, { path: BOARD, refs: counted }),
      await inlineGate(valid, BOARD, "block", counted),
      "the thread goes on",
    );
  } finally {
    await runner.close();
  }
});

test("a stored decision in the thread: the view and the analysis the host's thread reads; null for a text that is no decision", async () => {
  const path = "processes/credit-limit-check.dmn";
  const text = readFileSync(
    new URL("../../../process-documentation/processes/credit-limit-check.dmn", import.meta.url),
    "utf8",
  );
  const view = deriveDecision(extractModelGraph(path, text)!);
  const runner = new WorkerRunner();
  try {
    assert.deepStrictEqual(await runner.decisionView(path, text), view, "the view");
    assert.deepStrictEqual(await runner.decisionAnalysis(path, text), analyzeDecision(view), "the analysis");
    assert.ok(view.decisions.length > 0, "fixture: a decision with rules");
    assert.equal(await runner.decisionView(path, "<definitions"), null, "a text that does not parse");
    assert.equal(await runner.decisionAnalysis("processes/kit.cm.json", MAP), null, "a model of another notation");
  } finally {
    await runner.close();
  }
});

test("close refuses the task that runs and the tasks that wait; the next task starts a new thread", async () => {
  const runner = new WorkerRunner();
  const tasks = [titled(runner, "One"), titled(runner, "Two"), titled(runner, "Three")].map((p) => thrown(() => p));
  await runner.close();
  for (const e of await Promise.all(tasks)) {
    assert.ok(e instanceof Error && !(e instanceof AppError), "a plain Error: nothing for a caller to read");
    assert.equal(e.message, "the model engine closed");
  }
  assert.equal(runner.threadId, undefined);
  try {
    assert.deepStrictEqual(await titled(runner, "Again"), await titled(new InlineRunner(ENGINES), "Again"));
  } finally {
    await runner.close();
  }
});
