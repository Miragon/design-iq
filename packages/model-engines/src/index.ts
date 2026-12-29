/**
 * @designiq/model-engines: the model engines both designIQ servers share (ADR
 * 0010), the Live Host's /mcp and designIQ local. BPMN on @miragon/bpmn-cli (ADR
 * 0009), with its edit, layout and outline use-cases, the save gate as a
 * validator inside the engine, the engine's errors in tool words and the tool copy
 * derived from the pinned engine. Around them the shape every other notation's
 * engine shares: the contract (ModelEngine, its output, its refusals), the change
 * loop, the gate a host runs around an engine, the registry's shape and the
 * runner seam, editModel and layoutModel, which dispatch a path to BPMN or to
 * the engine a registry holds for its notation, an engine's catalog as text, and
 * a text's model graph by its ids (graphIdsOf), which a host keeps in a finding
 * it sanitizes.
 * The engines themselves are the './engines' entry, which this one never loads.
 * Context Map's engine code is in memory with this entry all the same: the
 * validator takes its findings from the entry of @miragon/context-maps-operations
 * that holds the engine too. Nothing here runs it. The Board's, Value Chain's and
 * Team Topology's are not: the validator takes their findings from the ./findings
 * entries of @miragon/board-operations, @miragon/value-chain-operations and
 * @miragon/team-topologies-operations.
 *
 * This entry is DOM-free and starts no thread: content I/O (BpmnEditIo,
 * ModelEditIo), the BPMN engine (BpmnEngineRunner) and the registry are handed in.
 * It is still Node-only (the validator reads node:fs, http-kit loads
 * node:crypto). The worker thread runners, BpmnEngine and WorkerRunner (the
 * registered engines and their gate in a thread), and the use-cases bound to one
 * shared engine are the Node entry (./node). No logging: stdout is the protocol
 * of the stdio server.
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
export {
  type Attempt,
  type AttemptContext,
  changeModel,
  type ChangeResult,
  type ChangeTool,
  type LoopOptions,
  MAX_ATTEMPTS,
  type ModelEditIo,
  type ModelEditResult,
} from "./core/change.ts";
export {
  editModel,
  layoutModel,
  type ModelChangeOptions,
  type ModelEditIoWithEngine,
  type ModelLayoutRequest,
} from "./core/dispatch.ts";
export { addedFindings, countedKey, sameProblem } from "./core/findings.ts";
export { gatedApply, type GateRequest, type GateTask, lf, refusalError } from "./core/gate.ts";
export { type GraphIds, graphIdsOf } from "./core/graph-ids.ts";
export type { Applied, BehaviourDiff, Lint } from "./core/host-types.ts";
export {
  catalogNamesOf,
  editNotationsOf,
  engineFor,
  type EngineRegistry,
  layoutModesOf,
  type RegisteredEngine,
} from "./core/registry.ts";
export { type ChangeRunner, type ChangeTask, type GatedTask, InlineRunner } from "./core/runner.ts";
export { type CatalogNames, catalogText, LAYOUT_PROMISES, layoutModesText } from "@miragon/modeler-operations";
export {
  type AcceptedCase,
  type ChangeReport,
  type EngineContext,
  type EngineOutput,
  EngineRefusal,
  type EngineReport,
  isEngineRefusal,
  type ModelEngine,
  type ModelLayoutMode,
  type ModelRefs,
  type OpCatalog,
  type OpSchema,
  type RefusalCategory,
  type RefusalDetails,
  type ToolWords,
} from "@miragon/modeler-operations";
export { type DroppedFields, droppedFields, droppedFieldsNote } from "@miragon/modeler-operations";
