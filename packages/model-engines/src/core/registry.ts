/**
 * The shape of the engine registry: notation id to its ModelEngine, keyed like
 * the notations' DERIVERS and DOC_CODECS. The registry itself (ENGINES) is the
 * './engines' entry, which only designIQ local imports; '.' takes it as an
 * argument (core/change.ts), so neither '.' nor './node' loads an engine.
 *
 * BPMN is no ModelEngine (its gate runs inside bpmn-cli, in a worker thread): it
 * is never in a registry, and the dispatch sends it to its own use-cases.
 */
import type { ModelEngine } from "./contract.ts";

export type EngineRegistry = Readonly<Record<string, ModelEngine>>;

/** BPMN's layout modes (bpmn/edit.ts LayoutMode) */
const BPMN_LAYOUT_MODES = ["tidy", "redraw"] as const;

/** the engine registered for `notation`; Object.hasOwn, so "toString" or "constructor" names none */
export function engineFor(registry: EngineRegistry, notation: string): ModelEngine | undefined {
  return Object.hasOwn(registry, notation) ? registry[notation] : undefined;
}

/** the notations edit_model changes with `registry`: BPMN, then every registered engine's, in its order */
export function editNotationsOf(registry: EngineRegistry): readonly string[] {
  return ["bpmn", ...Object.keys(registry)];
}

/** the layout modes `notation` has: BPMN's, a registered engine's, or none */
export function layoutModesOf(registry: EngineRegistry, notation: string): readonly string[] {
  if (notation === "bpmn") return BPMN_LAYOUT_MODES;
  return engineFor(registry, notation)?.layoutModes ?? [];
}
