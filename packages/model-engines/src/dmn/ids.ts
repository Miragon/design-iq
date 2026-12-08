/**
 * The DMN engine's new ids (docs/local-designiq-phase-2.md, 4.5): a scheme in
 * the example file's style, inferred, since the file itself follows none.
 *
 * - a rule: `Rule_<slug of its annotation's first 4 words>`, or without an
 *   annotation `Rule_<decision suffix>_<n>`, the smallest free n;
 * - an input column `Input_<label>`, an output column `Output_<name>`, their
 *   expression and allowed values `InputExpression_<column suffix>`,
 *   `InputValues_<column suffix>`, `OutputValues_<column suffix>`;
 * - a cell `UnaryTests_<rule suffix>_<column suffix>` (input) or
 *   `LiteralExpression_<rule suffix>_<column suffix>` (output).
 *
 * A suffix is an id without its house prefix (`Rule_`, `Input_`, ...), as a
 * slug. Each part is at most PART_CAP characters, so a derived id never carries
 * the tail of a long id, which the outline cuts. A collision is numbered `_2`,
 * a slug that is empty numbered from 1. Only the ids of rules and columns
 * appear in a result: a cell's, an expression's and allowed values' ids are
 * ones the outline does not show.
 */
import { freeId, slugOf } from "../kit/ids.ts";

/** the most of a name or an id a new id carries */
const PART_CAP = 40;

/** an XML id dmn-moddle reads (moddle-xml's QName check, without a prefix) */
export const XML_ID = /^[A-Za-z_][\w.-]*$/;

/** the slug of `words`, at most PART_CAP characters */
const part = (words: string): string => slugOf(words).slice(0, PART_CAP).replace(/_+$/, "");

/** `prefix` plus the slug, or plus the smallest free number when it has none */
function fromSlug(prefix: string, slug: string, taken: (id: string) => boolean): string {
  if (slug !== "") return freeId(`${prefix}${slug}`, taken);
  for (let n = 1; ; n++) {
    const id = `${prefix}${n}`;
    if (!taken(id)) return id;
  }
}

/** an id's suffix: the id without the house prefix it starts with, as a slug ("" when nothing is left) */
const suffix = (id: string): string =>
  part(id.replace(/^(?:Rule|Input|Output|Decision|DecisionTable|InputData|Definitions)_/, ""));

/** a rule's id: its annotation's first four words, else its decision's suffix and the smallest free number */
export function ruleId(annotation: string | undefined, decision: string, taken: (id: string) => boolean): string {
  const words = part((annotation ?? "").trim().split(/\s+/).slice(0, 4).join(" "));
  if (words !== "") return freeId(`Rule_${words}`, taken);
  const base = suffix(decision) || "decision";
  for (let n = 1; ; n++) {
    const id = `Rule_${base}_${n}`;
    if (!taken(id)) return id;
  }
}

/** a column's id from its label (input) or its name (output) */
export const columnId = (kind: "input" | "output", words: string, taken: (id: string) => boolean): string =>
  fromSlug(kind === "input" ? "Input_" : "Output_", part(words), taken);

/** the id of a part of a column (its expression, its allowed values) or of an element's variable */
export const columnPartId = (
  prefix: "InputExpression_" | "InputValues_" | "OutputValues_" | "Variable_",
  column: string,
  taken: (id: string) => boolean,
): string => fromSlug(prefix, suffix(column), taken);

/** a cell's id: its rule's and its column's suffixes */
export function cellId(kind: "input" | "output", rule: string, column: string, taken: (id: string) => boolean): string {
  const prefix = kind === "input" ? "UnaryTests_" : "LiteralExpression_";
  const parts = [suffix(rule), suffix(column)].filter((p) => p !== "");
  return fromSlug(prefix, parts.join("_"), taken);
}
