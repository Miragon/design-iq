/**
 * The shape of the engine registry: notation id to its ModelEngine as designIQ
 * registers it (RegisteredEngine), keyed like the notations' DERIVERS and
 * DOC_CODECS. The registry itself (ENGINES) is the './engines' entry, which only
 * designIQ local imports; '.' takes it as an argument (core/change.ts), so
 * neither '.' nor './node' loads an engine. What designIQ says of an engine
 * beyond the engine itself is the registry's, never the engine's (ADR 0011,
 * S0): the rules of its validator an engine reports in its own words, and the
 * names its catalog text gives the notation (catalogNamesOf).
 *
 * BPMN is no ModelEngine (its gate runs inside bpmn-cli, in a worker thread): it
 * is never in a registry, and the dispatch sends it to its own use-cases.
 */
import { byId } from "@designiq/notations";
import type { CatalogNames, ModelEngine } from "@miragon/modeler-operations";

/** an engine as designIQ registers it */
export interface RegisteredEngine extends ModelEngine {
  /**
   * the rules of designIQ's validator the engine reports in its own words, in its
   * report's warnings (Context Map: context-map/semantics): the gate adds no line
   * for them (core/gate.ts)
   */
  readonly ownRules?: readonly string[];
}

export type EngineRegistry = Readonly<Record<string, RegisteredEngine>>;

/** BPMN's layout modes (bpmn/edit.ts LayoutMode) */
const BPMN_LAYOUT_MODES = ["tidy", "redraw"] as const;

/** the engine registered for `notation`; Object.hasOwn, so "toString" or "constructor" names none */
export function engineFor(registry: EngineRegistry, notation: string): RegisteredEngine | undefined {
  return Object.hasOwn(registry, notation) ? registry[notation] : undefined;
}

/**
 * designIQ's names in the catalog text (CatalogNames, core/catalog.ts of the kit,
 * @miragon/modeler-operations) of the engine registered for `notation`, by the
 * registry's key: the noun of its descriptor, and the prefix the gate's refusals
 * carry (`<notation>-edit/<code>`, core/gate.ts)
 */
export function catalogNamesOf(notation: string): CatalogNames {
  return { noun: byId(notation)?.noun.singular ?? "model", refusalPrefix: `${notation}-edit` };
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
