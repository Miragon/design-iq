/**
 * The './engines' entry of @designiq/model-engines: the registry of the model
 * engines (ENGINES, notation id to its ModelEngine) and the notations edit_model
 * changes. The only module that imports the engine folders, and only designIQ
 * local imports it: the Live Host loads '.' and './node', which take a registry
 * as an argument and load no engine (pnpm arch: model-engines-index-loads-no-engine,
 * live-host-loads-no-engines).
 *
 * BPMN is no ModelEngine (bpmn-cli, its gate inside, its worker thread): it is
 * never in ENGINES, and the dispatch (core/dispatch.ts) sends it to its own use-cases.
 */
import { boardEngine } from "./board/engine.ts";
import { contextMapEngine } from "./context-map/engine.ts";
import { editNotationsOf, type EngineRegistry } from "./core/registry.ts";
import { dmnEngine } from "./dmn/engine.ts";
import { teamTopologyEngine } from "./team-topology/engine.ts";
import { valueChainEngine } from "./value-chain/engine.ts";

/** the registered engines, by notation id */
export const ENGINES: EngineRegistry = {
  "context-map": contextMapEngine,
  board: boardEngine,
  "team-topology": teamTopologyEngine,
  "value-chain": valueChainEngine,
  dmn: dmnEngine,
};

/** the notations edit_model changes: BPMN and every registered engine's */
export const EDIT_NOTATIONS: readonly string[] = editNotationsOf(ENGINES);
