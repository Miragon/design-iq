/**
 * The worker thread of the change worker (runner.ts): the shipped engines
 * (./engines ENGINES) and the gate around them, and a store's save gate, one
 * task at a time, no state between tasks. A gated task runs gatedApply itself,
 * with an InlineRunner over the registry here: the same steps in the same order
 * as on the host's thread. A save gate runs content-core's contentGate with the
 * path's codec, the refs the host read handed back where the gate asks. Every
 * answer and every error goes back as plain data (wire.ts).
 */
import { parentPort } from "node:worker_threads";

import { contentGate } from "@designiq/content-core";
import { docCodecForPath } from "@designiq/notations/codecs";

import { gatedApply } from "../core/gate.ts";
import { engineFor } from "../core/registry.ts";
import { InlineRunner } from "../core/runner.ts";
import { ENGINES } from "../engines.ts";
import { type ContentGateTask, errorData, REFS_FAILED, type WorkerReply, type WorkerTask } from "./wire.ts";

const inline = new InlineRunner(ENGINES);

/** the save gate as the host's thread runs it, its refs the ones the host read */
function saveGate({ text, path, lint, refs, refsFailed }: ContentGateTask): ReturnType<typeof contentGate> {
  return contentGate(text, {
    path,
    ...(lint !== undefined ? { lint } : {}),
    codec: docCodecForPath(path),
    refs: async () => {
      // the host throws its own error for this one: what it was stays there
      if (refsFailed) throw Object.assign(new Error("the refs could not be read"), { code: REFS_FAILED });
      return refs;
    },
  });
}

async function run(message: WorkerTask): Promise<unknown> {
  if (message.kind === "run") return inline.run(message.task);
  if (message.kind === "content-gate") return saveGate(message.task);
  const { text, ...gate } = message.task;
  const engine = engineFor(ENGINES, gate.notation);
  // the inline runner's own words: the gate would get them from it
  if (engine === undefined) throw new Error(`no engine is registered for ${gate.notation}`);
  return gatedApply(text, { ...gate, engine, runner: inline });
}

/** post `reply`; what does not clone goes as JSON, and what does not even do that as an error */
function post(reply: WorkerReply): void {
  try {
    parentPort?.postMessage(reply);
  } catch (e) {
    if (!("result" in reply)) throw e;
    try {
      parentPort?.postMessage({ id: reply.id, result: JSON.parse(JSON.stringify(reply.result)) as unknown });
    } catch (again) {
      parentPort?.postMessage({ id: reply.id, error: errorData(again) } satisfies WorkerReply);
    }
  }
}

parentPort?.postMessage({ ready: true } satisfies WorkerReply);

parentPort?.on("message", ({ id, task }: { id: number; task: WorkerTask }) => {
  run(task).then(
    (result) => post({ id, result }),
    (e: unknown) => post({ id, error: errorData(e) }),
  );
});
