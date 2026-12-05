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

import { type AppError } from "@designiq/http-kit";
import { newBpmnXml } from "@designiq/notations/templates";

import { ENGINE_WORKER_URL } from "../src/bpmn/engine.ts";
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
