/**
 * The package's two entries and what they promise (package.json "//"): '.'
 * starts no thread, ./node runs the engine's worker from the file next to it or
 * from the one it is handed (a bundle ships the worker as its own entry), the
 * engine logs nothing on stdout (the protocol of designIQ local's stdio server),
 * and the Live Host's tests run the same bpmn-cli as this package (one copy, so
 * `instanceof BpmnError` holds across the thread and the packages).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { PutOutcome, RefContext, SaveCheck } from "@designiq/content-core";
import { type AppError } from "@designiq/http-kit";
import { newBpmnXml } from "@designiq/notations/templates";

import { ENGINE_WORKER_URL } from "../src/bpmn/engine.ts";
import type { BehaviourDiff } from "../src/index.ts";
import { BpmnEngine } from "../src/node.ts";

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

test("'.' and ./node load no engine: importing them in a fresh process resolves no src/engines.ts", () => {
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

test("./engines resolves by the package's name: the registry and the notations edit_model changes", async () => {
  const engines = await import("@designiq/model-engines/engines");
  assert.deepEqual(Object.keys(engines.ENGINES), ["context-map", "board", "team-topology", "value-chain"]);
  assert.equal(engines.ENGINES["context-map"]?.notation, "context-map");
  assert.equal(engines.ENGINES.board?.notation, "board");
  assert.equal(engines.ENGINES["team-topology"]?.notation, "team-topology");
  assert.equal(engines.ENGINES["value-chain"]?.notation, "value-chain");
  assert.deepEqual(engines.EDIT_NOTATIONS, ["bpmn", "context-map", "board", "team-topology", "value-chain"]);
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
      return { lines: ["case A: was approve, now reject"], newlyFailing: ["case A"] };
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
    lines: ["case A: was approve, now reject"],
    newlyFailing: ["case A"],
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
