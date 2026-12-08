/**
 * The Node entry of @designiq/model-engines (./node): the BPMN engine's worker
 * thread runner (BpmnEngine, bpmn/engine.ts, which loads bpmn/engine-worker.ts
 * by URL), the change worker that runs the registered engines and their gate, and
 * a store's save gate, in a thread (WorkerRunner, worker/runner.ts, which loads
 * worker/change-worker.ts by URL, and that one the shipped registry) and the edit
 * use-cases of '.' bound to one shared BPMN engine, with the signatures the Live
 * Host calls them with.
 *
 * Both runners start their worker with the first call, not at import, so
 * importing this entry loads no engine of ./engines.
 */
import type { Finding as PlatformFinding } from "@miragon/design-iq-validator";

import {
  type BpmnEditIo,
  type BpmnEditResult,
  type ChangeOptions,
  editProcess as editWith,
  engineFindings as engineFindingsWith,
  layoutProcess as layoutWith,
  type LayoutRequest,
  outlineProcess as outlineWith,
  type OutlineRequest,
  type OutlineWire,
} from "./bpmn/edit.ts";
import { BpmnEngine } from "./bpmn/engine.ts";
import type { ModelEditIo } from "./core/change.ts";
import { type ContentGateOutcome, WorkerRunner } from "./worker/runner.ts";

export { BpmnEngine, type ContentGateOutcome, WorkerRunner };

/** the engine's worker thread, started with the first call (bpmn/engine.ts) */
let shared: BpmnEngine | undefined;

/** the one BpmnEngine of this process, with the default limits */
const sharedBpmnEngine = (): BpmnEngine => (shared ??= new BpmnEngine());

/**
 * The io with the shared engine: every method of ModelEditIo forwarded by name,
 * the optional refs and behaviour when the io has them. Each is called on `io`
 * itself, so an io whose methods live on a class prototype keeps working (a
 * spread would drop them).
 */
export function withEngine(io: ModelEditIo): ModelEditIo & { engine: BpmnEngine } {
  return {
    read: (path) => io.read(path),
    write: (path, body) => io.write(path, body),
    check: (path, body) => io.check(path, body),
    modelIds: () => io.modelIds(),
    ...(io.refs ? { refs: () => io.refs!() } : {}),
    ...(io.behaviour
      ? { behaviour: (path: string, before: string, after: string) => io.behaviour!(path, before, after) }
      : {}),
    engine: sharedBpmnEngine(),
  };
}

/** `ops`: bpmn-cli's batch (an array of {op, …}); checked by the engine */
export function editProcess(
  io: BpmnEditIo,
  path: string,
  ops: unknown,
  options: ChangeOptions = {},
): Promise<BpmnEditResult> {
  return editWith(withEngine(io), path, ops, options);
}

export function layoutProcess(
  io: BpmnEditIo,
  path: string,
  request: LayoutRequest,
  options: ChangeOptions = {},
): Promise<BpmnEditResult> {
  return layoutWith(withEngine(io), path, request, options);
}

/** the model as text (bpmn-cli's `show`, or `find`): no XML, no geometry */
export function outlineProcess(
  io: BpmnEditIo,
  path: string,
  request: OutlineRequest,
  owner?: string,
): Promise<OutlineWire> {
  return outlineWith(withEngine(io), path, request, owner);
}

/** the engine's own checks (Camunda, lint, layout) as platform findings; none for XML it cannot read */
export function engineFindings(xml: string, file: string, owner?: string): Promise<PlatformFinding[]> {
  return engineFindingsWith(sharedBpmnEngine(), xml, file, owner);
}
