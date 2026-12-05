/**
 * @designiq/model-engines: the model engines both designIQ servers share (ADR
 * 0010), the Live Host's /mcp and designIQ local. Today one: BPMN on
 * @miragon/bpmn-cli (ADR 0009), with the read, compute and compare-and-set loop
 * of its edit, layout and outline use-cases, the save gate as a validator inside
 * the engine, the engine's errors in tool words and the tool copy derived from
 * the pinned engine.
 *
 * This entry is DOM-free and starts no thread: content I/O (BpmnEditIo) and the
 * engine (BpmnEngineRunner) are handed in. It is still Node-only (the validator
 * reads node:fs, http-kit loads node:crypto). The worker thread runner,
 * BpmnEngine, and the use-cases bound to one shared engine are the Node entry
 * (./node). No logging: stdout is the protocol of the stdio server.
 */
export {
  type BpmnChangeWire,
  type BpmnEditIo,
  type BpmnEditResult,
  type ChangeOptions,
  editProcess,
  engineError,
  engineFindings,
  kindsList,
  type LayoutMode,
  layoutProcess,
  type LayoutRequest,
  type Lint,
  MAX_ATTEMPTS,
  OP_NAMES,
  opsTable,
  outlineProcess,
  type OutlineRequest,
  type OutlineWire,
  toolWords,
  triggersList,
} from "./bpmn/edit.ts";
export type { BpmnEngineRunner, EngineLimits, EngineResults, EngineTask, ValidatorContext } from "./bpmn/tasks.ts";
export { designIqValidator } from "./bpmn/validator.ts";
