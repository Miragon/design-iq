/**
 * The package's entries and what they promise (package.json "//"): '.' starts no
 * thread, ./node runs the BPMN engine's worker and the change worker of the other
 * engines (WorkerRunner) from the files next to their runners or from the ones
 * they are handed (a bundle ships each worker as its own entry), the engines log
 * nothing on stdout (the protocol of designIQ local's stdio server), and the Live
 * Host's tests run the same bpmn-cli as this package (one copy, so `instanceof
 * BpmnError` holds across the thread and the packages).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { PutOutcome, RefContext, SaveCheck } from "@designiq/content-core";
import { type AppError } from "@designiq/http-kit";
import { newBpmnXml, templateFor } from "@designiq/notations/templates";

import { ENGINE_WORKER_URL } from "../src/bpmn/engine.ts";
import type { BehaviourDiff, ChangeTask } from "../src/index.ts";
import { BpmnEngine, WorkerRunner } from "../src/node.ts";
import { CHANGE_WORKER_URL } from "../src/worker/runner.ts";

const PACKAGE = join(import.meta.dirname, "..");
const INDEX = new URL("../src/index.ts", import.meta.url).href;
const NODE = new URL("../src/node.ts", import.meta.url).href;

/** `code` (an ES module by its syntax) in a fresh node process, from the package's folder; no
 *  --input-type: a worker inherits the process's options, and that one fails a worker's file */
function node(code: string): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, ["--eval", code], { cwd: PACKAGE, encoding: "utf8" });
}

/** what the child reported: its last line on stderr (a warning of node's own may come before it) */
const reported = (stderr: string): unknown => JSON.parse(stderr.trimEnd().split("\n").at(-1)!);

test("'.' starts no thread: importing it in a fresh process loads no worker_threads", () => {
  const run = node(`
    import { registerHooks } from "node:module";
    const seen = [];
    registerHooks({
      resolve(specifier, context, next) {
        if (/^(node:)?worker_threads$/.test(specifier)) seen.push(context.parentURL);
        return next(specifier, context);
      },
    });
    const engines = await import(${JSON.stringify(INDEX)});
    if (typeof engines.editProcess !== "function") throw new Error("'.' lost editProcess");
    process.stderr.write(JSON.stringify(seen) + "\\n");
  `);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(reported(run.stderr), []);
});

test("'.' and ./node load no engine of ./engines: importing them in a fresh process resolves no src/engines.ts", () => {
  const run = node(`
    import { registerHooks } from "node:module";
    const seen = [];
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        if (/\\/src\\/engines\\.ts$/.test(resolved.url)) seen.push(context.parentURL);
        return resolved;
      },
    });
    await import(${JSON.stringify(INDEX)});
    await import(${JSON.stringify(NODE)});
    process.stderr.write(JSON.stringify(seen) + "\\n");
  `);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(reported(run.stderr), []);
});

test("'.' and ./node load no DMN engine code: importing them resolves no src/dmn/ module and no feelin", () => {
  // dmn-moddle they load already, through the validator's reader; the cell checks and FEEL are the engine's
  const run = node(`
    import { registerHooks } from "node:module";
    const seen = [];
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        if (/\\/src\\/dmn\\/|\\/feelin\\//.test(resolved.url)) seen.push(resolved.url);
        return resolved;
      },
    });
    await import(${JSON.stringify(INDEX)});
    await import(${JSON.stringify(NODE)});
    process.stderr.write(JSON.stringify(seen) + "\\n");
  `);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(reported(run.stderr), []);
});

test("'.' and ./node load no engine code of the Board's, Value Chain's or Team Topology's: importing them resolves the three packages by ./reading and ./findings alone", () => {
  // the validator takes the three notations' findings from ./findings; Context Map's package has no such entry, so its
  // engine's code is in memory with its findings (pnpm arch: operations-engines-in-the-registry)
  const run = node(`
    import { registerHooks } from "node:module";
    const seen = new Set();
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        if (/^@miragon\\/(board|value-chain|team-topologies)-operations/.test(specifier)) seen.add(specifier);
        return resolved;
      },
    });
    await import(${JSON.stringify(INDEX)});
    await import(${JSON.stringify(NODE)});
    process.stderr.write(JSON.stringify([...seen].sort()) + "\\n");
  `);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(reported(run.stderr), [
    "@miragon/board-operations/findings",
    "@miragon/board-operations/reading",
    "@miragon/team-topologies-operations/findings",
    "@miragon/team-topologies-operations/reading",
    "@miragon/value-chain-operations/findings",
    "@miragon/value-chain-operations/reading",
  ]);
});

test("./engines resolves by the package's name: the registry and the notations edit_model changes", async () => {
  const engines = await import("@designiq/model-engines/engines");
  assert.deepEqual(Object.keys(engines.ENGINES), ["context-map", "board", "team-topology", "value-chain", "dmn"]);
  assert.equal(engines.ENGINES["context-map"]?.notation, "context-map");
  assert.equal(engines.ENGINES.board?.notation, "board");
  assert.equal(engines.ENGINES["team-topology"]?.notation, "team-topology");
  assert.equal(engines.ENGINES["value-chain"]?.notation, "value-chain");
  assert.equal(engines.ENGINES.dmn?.notation, "dmn");
  assert.deepEqual(engines.EDIT_NOTATIONS, ["bpmn", "context-map", "board", "team-topology", "value-chain", "dmn"]);
});

test("withEngine forwards every method of ModelEditIo by name with its arguments, refs and behaviour included (an io of class methods)", async () => {
  const { withEngine } = await import("../src/node.ts");
  const calls: string[] = [];
  class ClassIo {
    async read(path: string) {
      calls.push(`read:${path}`);
      return { path, content: "", baseVersion: "v" };
    }
    async write(path: string, body: { content: string; baseVersion: string }): Promise<PutOutcome> {
      calls.push(`write:${path}:${body.content}:${body.baseVersion}`);
      const conflict = { path: "p", currentContent: "", currentXml: "", baseVersion: "v" };
      return { ok: false, conflict: { error: "changed", code: "content/conflict", ...conflict } };
    }
    async check(path: string, body: { content: string }): Promise<SaveCheck> {
      calls.push(`check:${path}:${body.content}`);
      return { ok: true, warnings: [] };
    }
    async modelIds() {
      calls.push("modelIds");
      return undefined;
    }
    async refs(): Promise<RefContext> {
      calls.push("refs");
      return { modelsFolder: "maps" };
    }
    async behaviour(path: string, before: string, after: string): Promise<BehaviourDiff> {
      calls.push(`behaviour:${path}:${before}:${after}`);
      return { lines: ['case 1 "A": was approve, now reject'], cases: ["A"], newlyFailing: [1] };
    }
  }
  const bound = withEngine(new ClassIo());
  assert.ok(bound.engine instanceof BpmnEngine);
  await bound.read("r.dmn");
  await bound.write("w.dmn", { content: "new", baseVersion: "v1" });
  await bound.check("c.dmn", { content: "checked" });
  await bound.modelIds();
  assert.deepEqual(await bound.refs?.(), { modelsFolder: "maps" });
  assert.deepEqual(await bound.behaviour?.("b.dmn", "before", "after"), {
    lines: ['case 1 "A": was approve, now reject'],
    cases: ["A"],
    newlyFailing: [1],
  });
  assert.deepEqual(calls, [
    "read:r.dmn",
    "write:w.dmn:new:v1",
    "check:c.dmn:checked",
    "modelIds",
    "refs",
    "behaviour:b.dmn:before:after",
  ]);

  // an io without the two optional methods gets none
  const plain = withEngine({
    read: async (path) => ({ path, content: "", baseVersion: "v" }),
    write: async () => assert.fail("not written"),
    check: async () => ({ ok: true, warnings: [] }),
    modelIds: async () => undefined,
  });
  assert.equal("refs" in plain, false);
  assert.equal("behaviour" in plain, false);
});

test("the default worker is the file next to the engine; a worker handed in is the one that runs", async () => {
  assert.ok(existsSync(fileURLToPath(ENGINE_WORKER_URL)), ENGINE_WORKER_URL.href);
  const xml = newBpmnXml("order", "Order");

  const explicit = new BpmnEngine({ workerUrl: new URL("../src/bpmn/engine-worker.ts", import.meta.url) });
  try {
    const report = await explicit.run({ kind: "validate", xml });
    assert.ok(Array.isArray(report.findings));
  } finally {
    await explicit.close();
  }

  const missing = new BpmnEngine({ workerUrl: new URL("./no-such-worker.ts", import.meta.url) });
  try {
    await assert.rejects(missing.run({ kind: "validate", xml }), (e: AppError) => {
      assert.equal(e.code, "bpmn-engine/failed");
      assert.equal(e.status, 503);
      assert.match(e.message, /^the BPMN engine did not start: /);
      return true;
    });
  } finally {
    await missing.close();
  }
});

test("the change worker is the file next to its runner; a worker handed in is the one that runs; one that does not start refuses", async () => {
  assert.ok(existsSync(fileURLToPath(CHANGE_WORKER_URL)), CHANGE_WORKER_URL.href);
  const task: ChangeTask = {
    kind: "apply",
    notation: "context-map",
    text: templateFor("context-map", "kit", "Kit")!,
    ops: [{ op: "title", name: "Renamed" }],
    ctx: { path: "maps/kit.cm.json", words: { outline: "o", edit: "e", operations: "d", layout: "l", validate: "v" } },
  };

  const explicit = new WorkerRunner({ workerUrl: new URL("../src/worker/change-worker.ts", import.meta.url) });
  try {
    const out = await explicit.run(task);
    assert.equal(out.unchanged, false);
    assert.match(out.text, /"Renamed"/);
  } finally {
    await explicit.close();
  }

  const missing = new WorkerRunner({ workerUrl: new URL("./no-such-worker.ts", import.meta.url) });
  try {
    const refusals = await Promise.all(
      [missing.run(task), missing.run(task)].map((p) =>
        p.then(
          () => assert.fail("a worker that does not start runs nothing"),
          (e: unknown) => e as AppError,
        ),
      ),
    );
    for (const e of refusals) {
      assert.equal(e.code, "model-engine/failed");
      assert.equal(e.status, 503);
      assert.equal(e.expose, true);
      // the loader's code, never its message (which names paths)
      assert.match(e.message, /^the model engine did not start \((ERR_)?MODULE_NOT_FOUND\)$/);
    }
  } finally {
    await missing.close();
  }
});

test("stdout stays clean: a gated attempt and a save gate through the change worker print nothing on it", () => {
  const run = node(`
    import { templateFor } from "@designiq/notations/templates";
    const { WorkerRunner } = await import(${JSON.stringify(NODE)});
    const { ENGINES } = await import(${JSON.stringify(new URL("../src/engines.ts", import.meta.url).href)});
    const { gatedApply } = await import(${JSON.stringify(INDEX)});
    const runner = new WorkerRunner();
    // an idle runner lets the process go (its worker is unref'd): hold it until the task is done
    const hold = setInterval(() => {}, 1000);
    try {
      const words = { outline: "o", edit: "e", operations: "d", layout: "l", validate: "v" };
      const out = await gatedApply(templateFor("value-chain", "kit", "Kit"), {
        notation: "value-chain",
        engine: ENGINES["value-chain"],
        runner,
        task: { kind: "apply", ops: [{ op: "add", kind: "step", name: "Order" }] },
        path: "chains/kit.vc.json",
        lint: "block",
        words,
      });
      const saved = await runner.contentGate(out.text, { path: "chains/kit.vc.json", lint: "block" });
      process.stderr.write(
        JSON.stringify({ created: out.report.created.length, unchanged: out.unchanged, saved: saved.ok }) + "\\n",
      );
    } finally {
      clearInterval(hold);
      await runner.close();
    }
  `);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
  assert.deepEqual(reported(run.stderr), { created: 1, unchanged: false, saved: true });
});

test("stdout stays clean: an edit and the engine's findings through the worker print nothing on it (an io of class methods works)", () => {
  const run = node(`
    import { newBpmnXml } from "@designiq/notations/templates";
    const { editProcess, engineFindings } = await import(${JSON.stringify(NODE)});
    // an idle engine lets the process go (its worker is unref'd): hold it until the calls are done
    const hold = setInterval(() => {}, 1000);
    try {
      let doc = newBpmnXml("order", "Order");
      // the io's methods live on a class prototype, as a host's adapter may have them:
      // the bound use-cases call them on the io itself
      class MemoryIo {
        async read(path) { return { path, content: doc, baseVersion: String(doc.length) }; }
        async write(path, body) {
          doc = body.content;
          return { ok: true, result: { path, baseVersion: String(doc.length), warnings: [] }, previous: "", next: doc };
        }
        async check() { return { ok: true, warnings: [] }; }
        async modelIds() { return undefined; }
      }
      const io = new MemoryIo();
      const edit = await editProcess(io, "processes/order.bpmn", [
        { op: "set", id: "startEvent_start", set: { name: "Order received" } },
      ]);
      const findings = await engineFindings(doc, "processes/order.bpmn");
      process.stderr.write(JSON.stringify({ written: edit.ok && edit.written, findings: findings.map((f) => f.ruleId) }) + "\\n");
    } finally {
      clearInterval(hold);
    }
  `);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
  const out = reported(run.stderr) as { written: boolean; findings: string[] };
  assert.equal(out.written, true);
  // the engine's own check of a process without an end event: the worker ran it
  assert.ok(out.findings.includes("bpmn-cli/W_NO_END"), out.findings.join(", "));
});

test("the Live Host's tests pin @miragon/bpmn-cli exactly as this package does (one engine copy)", () => {
  const manifest = (path: string) =>
    JSON.parse(readFileSync(join(PACKAGE, path), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
  const pin = manifest("package.json").dependencies?.["@miragon/bpmn-cli"];
  assert.match(pin ?? "", /^\d+\.\d+\.\d+$/, "an exact pin (ADR 0009)");
  const liveHost = manifest("../../apps/live-host/package.json");
  assert.equal(liveHost.devDependencies?.["@miragon/bpmn-cli"], pin);
  assert.equal(
    liveHost.dependencies?.["@miragon/bpmn-cli"],
    undefined,
    "the Live Host runs the engine through this package",
  );
});
