/**
 * The './engines' entry of @designiq/model-engines: the registry of the model
 * engines (ENGINES, notation id to its ModelEngine) and the notations edit_model
 * changes. The only module that imports the engine folders and that runs the
 * engine of an operations package of Miragon/modeler-suite (Context Map's,
 * @miragon/context-maps-operations: ADR 0011, S1), and only designIQ local
 * imports it: the Live Host loads '.' and './node', which take a registry as an
 * argument and run no engine of their own (pnpm arch: one-context-map-engine,
 * model-engines-index-loads-no-engine, live-host-loads-no-engines).
 *
 * BPMN is no ModelEngine (bpmn-cli, its gate inside, its worker thread): it is
 * never in ENGINES, and the dispatch (core/dispatch.ts) sends it to its own use-cases.
 *
 * What designIQ says of the Miragon engines beyond the engines themselves is
 * said here, so that they import nothing of designIQ (ADR 0011, S0): the Board
 * engine is made with designIQ's rule for a model's file, the rules of
 * designIQ's validator an engine words itself are named with its entry, and an
 * engine that speaks the suite's notation id gets designIQ's (decision 7).
 */
import { byExtension, modelStem } from "@designiq/notations";
import { contextMapEngine } from "@miragon/context-maps-operations";

import { boardEngine } from "./board/engine.ts";
import type { BoardFiles } from "./board/files.ts";
import { editNotationsOf, type EngineRegistry } from "./core/registry.ts";
import { dmnEngine } from "./dmn/engine.ts";
import { teamTopologyEngine } from "./team-topology/engine.ts";
import { valueChainEngine } from "./value-chain/engine.ts";

/** designIQ's rule for the file a board's model node names: a registered notation's by extension, its stem the id */
const MODEL_FILES: BoardFiles = { notationOf: (path) => byExtension(path)?.id, stemOf: modelStem };

/** the registered engines, by notation id */
export const ENGINES: EngineRegistry = {
  // context-map/semantics is the schema model's rules (ContextMap.validate), which the engine reports itself
  "context-map": { ...contextMapEngine, notation: "context-map", ownRules: ["context-map/semantics"] },
  board: boardEngine(MODEL_FILES),
  "team-topology": teamTopologyEngine,
  "value-chain": valueChainEngine,
  dmn: dmnEngine,
};

/** the notations edit_model changes: BPMN and every registered engine's */
export const EDIT_NOTATIONS: readonly string[] = editNotationsOf(ENGINES);
