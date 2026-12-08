/**
 * An engine's catalog as text (docs/local-designiq-phase-2.md, PR 2): what a
 * host's describe-the-operations tool answers for a registered engine, in the
 * host's own tool words. The ops table in opsTable's layout (one line per op, its
 * documented keys, `*` = required), the kinds, the placement words, the id
 * patterns, two examples, the refusal codes and the notation's layout modes with
 * what each promises. Nothing in it is read from a model file: the catalog is the
 * engine's own data. The engine kit holds it to KIT_CATALOG_CAP characters (K14).
 *
 * Pure: no I/O, no thread, no engine imported.
 */
import { byId } from "@designiq/notations";

import type { ModelEngine, ModelLayoutMode, ToolWords } from "./contract.ts";

/**
 * what each layout mode promises, for every notation that has it; repair's holds
 * for each engine's: it draws a DMN element without a shape, re-routes a Value
 * Chain's connections, re-seats a Team Topology's interactions and turns a
 * board's arrows (the ones whose sides the author set too), and moves no node
 */
export const LAYOUT_PROMISES: Readonly<Record<ModelLayoutMode, string>> = {
  tidy: "keeps the drawing and removes overlaps",
  redraw: "draws the whole diagram anew: ids survive, positions do not",
  repair:
    "moves no node that has a place; it only draws what has none and re-routes, re-seats or turns what links nodes",
};

/** how many of the catalog's examples the text shows */
const EXAMPLES_SHOWN = 2;

/** `phrase` with "a" or "an" before it */
const withArticle = (phrase: string): string => `${/^[aeiou]/i.test(phrase) ? "an" : "a"} ${phrase}`;

/** `tidy (keeps ...); repair (moves ...)`: a notation's layout modes with their promises */
export function layoutModesText(modes: readonly ModelLayoutMode[]): string {
  return modes.length > 0 ? modes.map((m) => `${m} (${LAYOUT_PROMISES[m]})`).join("; ") : "none";
}

/** the ops table: `add      kind* name* id as ...`, one line per op */
function opsLines(engine: ModelEngine): string {
  const { ops } = engine.catalog;
  const width = Math.max(...ops.map((o) => o.op.length));
  return ops.map((o) => `${o.op.padEnd(width)}  ${o.doc}`).join("\n");
}

/** what `words.edit` takes for `engine`'s notation, and its layout modes */
export function catalogText(engine: ModelEngine, words: ToolWords): string {
  const { catalog } = engine;
  const descriptor = byId(engine.notation);
  const model = withArticle(descriptor?.noun.singular ?? "model");
  const prefix = `${engine.notation}-edit`;
  const kinds = Object.entries(catalog.kinds).map(([key, values]) => `${key}: ${values.join(", ")}`);
  return [
    `${words.edit} on ${model}: operations on the ids ${words.outline} shows, applied in their order as one ` +
      'transaction. An op names an element by its id, by a "$name" an earlier op gave it with "as", or by its ' +
      "exact unique name. Positions are computed: an op names its neighbours, never coordinates. New ids are " +
      "readable and deterministic, and no change renames an id.",
    `Ops (* = required):\n${opsLines(engine)}`,
    ...(kinds.length > 0 ? [`Kinds: ${kinds.join("; ")}.`] : []),
    ...(catalog.placement.length > 0 ? [`Placement: ${catalog.placement.join(", ")}.`] : []),
    ...(catalog.ids.length > 0 ? [`New ids: ${catalog.ids.join(", ")}.`] : []),
    ...catalog.examples.slice(0, EXAMPLES_SHOWN).map((e) => `Example: ${JSON.stringify(e.ops)}`),
    ...(catalog.refusals.length > 0
      ? [`Refusals: ${catalog.refusals.map((code) => `${prefix}/${code}`).join(", ")}.`]
      : []),
    `Layout modes (${words.layout}): ${layoutModesText(engine.layoutModes)}.`,
  ].join("\n\n");
}
