/**
 * The './engines' entry of @designiq/model-engines: the registry of the model
 * engines (ENGINES, notation id to its ModelEngine) and the notations edit_model
 * changes. The only module that imports an engine folder (the DMN engine's) and
 * that runs the engine of an operations package of Miragon/modeler-suite (Context
 * Map's, @miragon/context-maps-operations, the Board's, @miragon/board-operations,
 * Value Chain's, @miragon/value-chain-operations, and Team Topology's,
 * @miragon/team-topologies-operations: ADR 0011, S1), and only designIQ local
 * imports it: the Live Host loads '.' and './node', which take a registry as an
 * argument and run no engine of their own (pnpm arch:
 * operations-engines-in-the-registry, model-engines-index-loads-no-engine,
 * live-host-loads-no-engines).
 *
 * BPMN is no ModelEngine (bpmn-cli, its gate inside, its worker thread): it is
 * never in ENGINES, and the dispatch (core/dispatch.ts) sends it to its own use-cases.
 *
 * What designIQ says of the Miragon engines beyond the engines themselves is
 * said here, so that they import nothing of designIQ (ADR 0011, S0): the Board
 * engine is made with designIQ's rule for a model's file (MODEL_FILES of
 * @designiq/notations/model-files, which the Board's reading is handed too), the
 * rules of designIQ's validator an engine words itself are named with its entry,
 * and an engine that speaks the suite's notation id gets designIQ's (decision 7).
 */
import { MODEL_FILES } from "@designiq/notations/model-files";
import { boardEngine } from "@miragon/board-operations";
import { contextMapEngine } from "@miragon/context-maps-operations";
import { teamTopologyEngine } from "@miragon/team-topologies-operations";
import { valueChainEngine } from "@miragon/value-chain-operations";

import { editNotationsOf, type EngineRegistry } from "./core/registry.ts";
import { dmnEngine } from "./dmn/engine.ts";

/** the registered engines, by notation id */
export const ENGINES: EngineRegistry = {
  // context-map/semantics is the schema model's rules (ContextMap.validate), which the engine reports itself
  "context-map": { ...contextMapEngine, notation: "context-map", ownRules: ["context-map/semantics"] },
  board: boardEngine(MODEL_FILES),
  "team-topology": { ...teamTopologyEngine, notation: "team-topology" },
  "value-chain": valueChainEngine,
  dmn: dmnEngine,
};

/** the notations edit_model changes: BPMN and every registered engine's */
export const EDIT_NOTATIONS: readonly string[] = editNotationsOf(ENGINES);
