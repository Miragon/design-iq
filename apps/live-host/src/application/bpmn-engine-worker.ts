/**
 * The worker thread of the BPMN engine (bpmn-engine.ts): one call at a time, no
 * state between calls. design-iq's validator, a function, cannot cross the
 * thread boundary, so it is built here from what the call names.
 */
import { parentPort } from "node:worker_threads";

import { applyToXml, BpmnError, findXml, showXml, validateXml } from "@miragon/bpmn-cli";

import { designIqValidator } from "./bpmn-edit.ts";
import type { EngineReply, EngineTask } from "./bpmn-engine.ts";

async function run(task: EngineTask): Promise<unknown> {
  switch (task.kind) {
    case "validate":
      return validateXml(task.xml);
    case "show":
      return showXml(task.xml, task.options);
    case "find":
      return findXml(task.xml, { text: task.text });
    case "apply": {
      const { path, modelIds, lint } = task.validator;
      return applyToXml(task.xml, task.ops, { validators: [designIqValidator(path, modelIds, lint)] });
    }
  }
}

/** post `reply`; what does not clone (a function, a class instance) goes as plain data or words */
function post(reply: EngineReply, fallback: () => EngineReply): void {
  try {
    parentPort?.postMessage(reply);
  } catch {
    parentPort?.postMessage(fallback());
  }
}

parentPort?.postMessage({ ready: true } satisfies EngineReply);

parentPort?.on("message", ({ id, task }: { id: number; task: EngineTask }) => {
  run(task).then(
    (result) => post({ id, result }, () => ({ id, result: JSON.parse(JSON.stringify(result)) as unknown })),
    (e: unknown) => {
      if (e instanceof BpmnError) {
        const bpmn = { code: e.code, message: e.message, category: e.category };
        post({ id, error: { bpmn: { ...bpmn, details: e.details }, message: e.message } }, () => ({
          id,
          error: {
            bpmn: { ...bpmn, details: JSON.parse(JSON.stringify(e.details ?? {})) as unknown },
            message: e.message,
          },
        }));
        return;
      }
      parentPort?.postMessage({
        id,
        error: { message: e instanceof Error ? e.message : String(e) },
      } satisfies EngineReply);
    },
  );
});
