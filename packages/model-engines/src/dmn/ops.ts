/**
 * The DMN engine's operations on decision tables (docs/local-designiq-phase-2.md,
 * 4.5 and PR 9b): one closed zod object per op, its documented line (engine kit
 * K14 holds the two together) and the catalog describe_operations renders.
 * Decisions, input data, knowledge sources, columns and rules are named by id,
 * `$alias` or exact unique name; a cell by its column, inside `when` (input
 * columns) and `then` (output columns). A rule's and a column's place in its
 * table is a neighbour or an end, never a number. `accept` (PR 10) changes
 * nothing: it names the stored test cases the batch may turn red, by name or by
 * number, and the change loop's behaviour step (core/behaviour.ts) holds it to
 * exactly those. The requirements diagram (PR 11): `add` takes decisions, input
 * data and knowledge sources too (`near` anchors where one is drawn), `connect`
 * adds the requirement its two ends take, `disconnect` removes it, `remove`
 * takes those elements with their requirements; diagram.ts draws them.
 */
import { z } from "zod";

import type { OpCatalog } from "../core/contract.ts";
import type { OpSpec } from "../kit/ops.ts";
import { XML_ID } from "./ids.ts";

export const HIT_POLICIES = ["UNIQUE", "FIRST", "PRIORITY", "ANY", "COLLECT", "RULE ORDER", "OUTPUT ORDER"] as const;
export const AGGREGATIONS = ["SUM", "MIN", "MAX", "COUNT"] as const;
/** the kinds `add` takes: a table's rules and columns, and the requirements diagram's elements */
export const ADD_KINDS = ["rule", "input", "output", "decision", "inputData", "knowledgeSource"] as const;
export type AddKind = (typeof ADD_KINDS)[number];
/** a new decision's logic: a decision table (the default), a literal expression or none */
export const LOGICS = ["table", "literal", "none"] as const;

/** where a rule or a column goes in its table: next to a neighbour or at an end */
export const HINTS = ["before", "after", "at"] as const;

const ref = z.string().min(1);
const alias = z.string().startsWith("$");
const xmlId = z.string().regex(XML_ID);
/** cells by column: an input column's unary test or an output column's expression, as FEEL text */
const cells = z.record(z.string().min(1), z.string());
const place = {
  before: ref.optional(),
  after: ref.optional(),
  at: z.enum(["first", "last"]).optional(),
};

/** the keys `set` takes for each kind of element, and those `unset` takes */
export const SET_KEYS: Readonly<Record<string, readonly string[]>> = {
  rule: ["when", "then", "annotation"],
  input: ["label", "expression", "typeRef", "allowedValues"],
  output: ["name", "label", "typeRef", "allowedValues"],
  decision: ["name", "variable", "typeRef", "hitPolicy", "aggregation", "expression"],
  inputData: ["name", "variable", "typeRef"],
  knowledgeSource: ["name", "sourceType"],
  businessKnowledgeModel: ["name"],
};
export const UNSET_KEYS: Readonly<Record<string, readonly string[]>> = {
  rule: ["annotation"],
  input: ["label", "typeRef", "allowedValues"],
  output: ["label", "typeRef", "allowedValues"],
  decision: ["typeRef", "aggregation"],
  inputData: ["typeRef"],
  knowledgeSource: ["sourceType"],
  businessKnowledgeModel: [],
};
/** the keys `add` takes for each kind */
export const ADD_KEYS: Readonly<Record<AddKind, readonly string[]>> = {
  rule: ["decision", "id", "as", "when", "then", "annotation", ...HINTS],
  input: ["decision", "id", "as", "label", "expression", "typeRef", "allowedValues", ...HINTS],
  output: ["decision", "id", "as", "name", "label", "typeRef", "allowedValues", "fill", ...HINTS],
  decision: ["id", "as", "name", "variable", "typeRef", "logic", "hitPolicy", "expression", "near"],
  inputData: ["id", "as", "name", "variable", "typeRef", "near"],
  knowledgeSource: ["id", "as", "name", "sourceType", "near"],
};

/** what a value of a format must look like, by its key: the words a refusal uses */
export const FORMATS: Readonly<Record<string, string>> = {
  id: "an XML id: a letter or _, then letters, digits, _, - or .",
  as: 'a name that starts with "$"',
};

export const SPECS: readonly OpSpec[] = [
  {
    op: "add",
    schema: z.strictObject({
      op: z.literal("add"),
      kind: z.enum(ADD_KINDS),
      decision: ref.optional(),
      id: xmlId.optional(),
      as: alias.optional(),
      when: cells.optional(),
      then: cells.optional(),
      annotation: z.string().optional(),
      label: z.string().min(1).optional(),
      expression: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      typeRef: z.string().min(1).optional(),
      allowedValues: z.string().min(1).optional(),
      fill: z.string().optional(),
      variable: z.string().min(1).optional(),
      logic: z.enum(LOGICS).optional(),
      hitPolicy: z.enum(HIT_POLICIES).optional(),
      sourceType: z.string().min(1).optional(),
      near: ref.optional(),
      ...place,
    }),
    doc:
      "kind* decision id as when{column:cell} then{column:cell} annotation label expression name typeRef " +
      "allowedValues fill before after at(first|last) variable logic(table|literal|none) hitPolicy sourceType near  " +
      'rule (a cell left out is "-" or empty); input (label, expression); output (name; fill: each rule\'s cell); ' +
      "decision, inputData, knowledgeSource (name; drawn by what the same call connects it to, or near)",
  },
  {
    op: "connect",
    schema: z.strictObject({ op: z.literal("connect"), source: ref, target: ref }),
    doc: "source* target*  the requirement the decision modeler infers from its ends",
  },
  {
    op: "disconnect",
    schema: z.strictObject({ op: z.literal("disconnect"), source: ref, target: ref, ifExists: z.boolean().optional() }),
    doc: "source* target* ifExists  removes that requirement",
  },
  {
    op: "set",
    schema: z.strictObject({
      op: z.literal("set"),
      id: ref,
      set: z
        .strictObject({
          when: cells.optional(),
          then: cells.optional(),
          annotation: z.string().optional(),
          label: z.string().min(1).optional(),
          expression: z.string().min(1).optional(),
          name: z.string().min(1).optional(),
          typeRef: z.string().min(1).optional(),
          allowedValues: z.string().min(1).optional(),
          variable: z.string().min(1).optional(),
          hitPolicy: z.enum(HIT_POLICIES).optional(),
          aggregation: z.enum(AGGREGATIONS).optional(),
          sourceType: z.string().min(1).optional(),
        })
        .optional(),
      unset: z
        .array(z.enum(["annotation", "label", "typeRef", "allowedValues", "aggregation", "sourceType"]))
        .optional(),
    }),
    doc:
      "id* set{when then annotation | label expression typeRef allowedValues | name variable typeRef hitPolicy " +
      "aggregation expression | sourceType} unset[keys]  a rule; a column; a decision or input data (variable " +
      "rewrites every FEEL name that reads it); a knowledge source",
  },
  {
    op: "move",
    schema: z.strictObject({ op: z.literal("move"), ids: z.array(ref).min(1), ...place }),
    doc: "ids* before after at(first|last)  rules, or columns of one kind, of one decision; cells go along",
  },
  {
    op: "remove",
    schema: z.strictObject({
      op: z.literal("remove"),
      ids: z.array(ref).min(1),
      dropConditions: z.boolean().optional(),
      ifExists: z.boolean().optional(),
    }),
    doc:
      "ids* dropConditions ifExists  rules, columns (an input a rule tests needs dropConditions), decisions, " +
      "input data, knowledge sources (with their requirements)",
  },
  {
    op: "title",
    schema: z.strictObject({ op: z.literal("title"), name: z.string().min(1) }),
    doc: "name*  the file's title",
  },
  {
    op: "accept",
    schema: z.strictObject({
      op: z.literal("accept"),
      failing: z.array(z.union([z.string().min(1), z.number().int().min(1)])).min(1),
    }),
    doc:
      "failing*[case names or numbers]  the stored cases the batch turns red, as tests-would-fail names them " +
      "(a number counts from 1, for a shared name); only after a dry run and the user's yes",
  },
];

export const CATALOG: OpCatalog = {
  ops: SPECS,
  // the kinds `add` takes are its line's words
  kinds: { hitPolicy: [...HIT_POLICIES], aggregation: [...AGGREGATIONS] },
  placement: [...HINTS, "near"],
  ids: [
    "Rule_<annotation>",
    "Rule_<decision>_<n>",
    "Input_<label>",
    "Output_<name>",
    "Decision_<name>",
    "InputData_<name>",
    "KnowledgeSource_<name>",
    "<kind>Requirement_<from>_<to>",
  ],
  examples: [
    {
      on: "credit-limit-check",
      ops: [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }],
    },
    {
      on: "credit-limit-check",
      ops: [
        { op: "add", kind: "inputData", name: "Country", as: "$country" },
        { op: "connect", source: "$country", target: "credit-limit-check" },
      ],
    },
    {
      on: "postage",
      ops: [
        { op: "add", kind: "knowledgeSource", name: "Postal tariffs", near: "postage", as: "$tariffs" },
        { op: "connect", source: "$tariffs", target: "postage" },
        { op: "add", kind: "decision", name: "Delivery days", expression: "if express then 1 else 3", as: "$days" },
        { op: "connect", source: "InputData_express", target: "$days" },
      ],
    },
    {
      on: "credit-limit-check",
      ops: [
        {
          op: "add",
          kind: "rule",
          decision: "credit-limit-check",
          before: "Rule_manual_review",
          when: { Input_segment: '"standard"', Input_overdue: "0" },
          then: { Output_credit_decision: '"approve"' },
          annotation: "Standard customers without overdue invoices are approved",
        },
      ],
    },
    {
      on: "template",
      ops: [
        { op: "set", id: "Input_1", set: { label: "Customer segment", expression: "customerSegment" } },
        { op: "set", id: "Output_1", set: { name: "discount", typeRef: "number" } },
        { op: "add", kind: "rule", when: { Input_1: '"gold"' }, then: { Output_1: "0.1" }, annotation: "Gold" },
      ],
    },
    {
      on: "postage",
      ops: [
        { op: "move", ids: ["Rule_express"], at: "last" },
        { op: "set", id: "Rule_letter", set: { when: { Input_weight: "<= 1" }, then: { Output_postage: "4.5" } } },
        { op: "add", kind: "output", decision: "postage", name: "carrier", typeRef: "string", fill: '"post"' },
      ],
    },
    {
      on: "credit-limit-check",
      ops: [
        { op: "remove", ids: ["Input_overdue"], dropConditions: true },
        { op: "remove", ids: ["Rule_too_many_overdue"] },
        { op: "set", id: "InputData_order_value", set: { variable: "amount" } },
      ],
    },
  ],
  refusals: [
    "usage",
    "not-found",
    "ambiguous",
    "exists",
    "parse",
    "unsupported",
    "lossy",
    "feel-syntax",
    "cell-type",
    "value-not-allowed",
    "arity",
    "hit-policy",
    "still-tested",
    "last-output",
    "rule",
    "tests-would-fail",
    "not-failing",
    "tests-too-large",
    "still-read",
    "no-room",
  ],
};
