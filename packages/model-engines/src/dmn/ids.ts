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
 *   `LiteralExpression_<rule suffix>_<column suffix>` (output);
 * - a decision `Decision_<name>`, an input data `InputData_<name>`, a knowledge
 *   source `KnowledgeSource_<name>` (PR 11), their variable `Variable_<suffix>`,
 *   a new decision's table `DecisionTable_<suffix>` or literal expression
 *   `LiteralExpression_<suffix>`;
 * - a requirement `InformationRequirement_<from suffix>_<to suffix>`
 *   (`AuthorityRequirement_`, `KnowledgeRequirement_`), its edge
 *   `DMNEdge_<requirement suffix>`, an element's shape `DMNShape_<suffix>` and a
 *   new diagram `DMNDiagram_<definitions suffix>`.
 *
 * A suffix is an id without its house prefix (`Rule_`, `Input_`, ...), as a
 * slug. Each part is at most PART_CAP characters, so a derived id never carries
 * the tail of a long id, which the outline cuts. A collision is numbered `_2`,
 * a slug that is empty numbered from 1. Only the ids of rules and columns
 * appear in a result: a cell's, an expression's, allowed values', a
 * requirement's and the diagram's ids are ones the outline does not show.
 */
import { freeId, slugOf } from "@miragon/modeler-operations";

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
  part(
    id.replace(
      /^(?:Rule|Input|Output|Decision|DecisionTable|InputData|Definitions|KnowledgeSource|BusinessKnowledgeModel|InformationRequirement|AuthorityRequirement|KnowledgeRequirement)_/,
      "",
    ),
  );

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

/** the house prefix of a new element of the requirements diagram, by its kind */
const DRG_PREFIXES = {
  decision: "Decision_",
  inputData: "InputData_",
  knowledgeSource: "KnowledgeSource_",
} as const;

/** a new decision's, input data's or knowledge source's id from its name */
export const drgId = (kind: keyof typeof DRG_PREFIXES, name: string, taken: (id: string) => boolean): string =>
  fromSlug(DRG_PREFIXES[kind], part(name), taken);

/** the id of a new decision's table or literal expression */
export const logicId = (
  prefix: "DecisionTable_" | "LiteralExpression_",
  decision: string,
  taken: (id: string) => boolean,
): string => fromSlug(prefix, suffix(decision), taken);

/** a requirement's id: its kind and the suffixes of its ends */
export function requirementId(
  kind: "information" | "knowledge" | "authority",
  from: string,
  to: string,
  taken: (id: string) => boolean,
): string {
  const prefix = {
    information: "InformationRequirement_",
    knowledge: "KnowledgeRequirement_",
    authority: "AuthorityRequirement_",
  }[kind];
  return fromSlug(prefix, [suffix(from), suffix(to)].filter((p) => p !== "").join("_"), taken);
}

/** the id of the shape of an element, of the edge of a requirement, of a new diagram */
export const diId = (
  prefix: "DMNShape_" | "DMNEdge_" | "DMNDiagram_",
  of: string,
  taken: (id: string) => boolean,
): string => fromSlug(prefix, suffix(of), taken);
