/**
 * The Board engine's operations (docs/local-designiq-phase-2.md, 4.2): one closed
 * zod object per op, its documented line (the catalog's, engine kit K14 holds the
 * two together) and the catalog describe_operations renders. Nodes and arrows are
 * named by id, `$alias` or exact unique name (a model node's or an image's file,
 * a note's first line, a group's name, an arrow's label); positions are computed
 * from a group or a neighbour, never taken as numbers.
 */
import { z } from "zod";

import type { OpCatalog } from "../core/contract.ts";
import type { OpSpec } from "../kit/ops.ts";

/** what `add` makes: an image is no kind an op adds (`unsupported`), it is a kind the schema names to say so */
export const NODE_KINDS = ["model", "note", "group", "image"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

/** a note's colours, as its canvas offers them; "plain" is the note without one */
export const NOTE_COLORS = ["plain", "amber", "green", "blue", "red"] as const;

/** the sides a neighbour hint names, in the order `near` tries them */
export const SIDE_HINTS = ["rightOf", "below", "leftOf", "above"] as const;
export type SideHint = (typeof SIDE_HINTS)[number];

/** where `add` places a node: in a group, or next to a neighbour */
export const ADD_HINTS = ["in", "rightOf", "leftOf", "below", "above", "near"] as const;
/** where `move` takes nodes: into a group, out of their group, next to a neighbour */
export const MOVE_HINTS = ["in", "out", "rightOf", "leftOf", "below", "above", "near"] as const;

const ref = z.string().min(1);
const alias = z.string().startsWith("$");
const sides = {
  rightOf: ref.optional(),
  leftOf: ref.optional(),
  below: ref.optional(),
  above: ref.optional(),
  near: ref.optional(),
};

/** what a value of a format must look like, by its key: the words a refusal uses */
export const FORMATS: Readonly<Record<string, string>> = {
  as: 'a name that starts with "$"',
};

export const SPECS: readonly OpSpec[] = [
  {
    op: "add",
    schema: z.strictObject({
      op: z.literal("add"),
      kind: z.enum(NODE_KINDS),
      file: z.string().min(1).optional(),
      text: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      id: ref.optional(),
      as: alias.optional(),
      in: ref.optional(),
      ...sides,
      set: z.strictObject({ color: z.enum(NOTE_COLORS).optional() }).optional(),
    }),
    doc:
      "kind*(model|note|group) file text name id as in rightOf leftOf below above near set{color}  a model " +
      "node shows a model's file, a note its text, a group its name; without a hint right of the board's content, " +
      "with in its group's next cell; an image is unsupported",
  },
  {
    op: "connect",
    schema: z.strictObject({
      op: z.literal("connect"),
      source: ref,
      target: ref,
      label: z.string().optional(),
      id: ref.optional(),
      as: alias.optional(),
      ifAbsent: z.boolean().optional(),
    }),
    doc: "source* target* label id as ifAbsent  an arrow between two nodes, on the sides they face",
  },
  {
    op: "set",
    schema: z.strictObject({
      op: z.literal("set"),
      id: ref,
      set: z.strictObject({
        text: z.string().min(1).optional(),
        color: z.enum(NOTE_COLORS).optional(),
        name: z.string().min(1).optional(),
        label: z.string().optional(),
        file: z.string().min(1).optional(),
      }),
    }),
    doc:
      "id* set*{text color | name | label | file}  a note's text and colour, a group's name, an arrow's label (\"\" " +
      "removes it), the model a model node shows (its id stays)",
  },
  {
    op: "group",
    schema: z.strictObject({
      op: z.literal("group"),
      ids: z.array(ref).min(1),
      name: z.string().min(1),
      as: alias.optional(),
    }),
    doc: "ids* name* as  a group around nodes on the board (32 at the sides, 64 on top), behind every node; groups do not nest",
  },
  {
    op: "ungroup",
    schema: z.strictObject({ op: z.literal("ungroup"), id: ref }),
    doc: "id*  removes a group; its members keep their place on the board",
  },
  {
    op: "move",
    schema: z.strictObject({
      op: z.literal("move"),
      ids: z.array(ref).min(1),
      in: ref.optional(),
      out: z.literal(true).optional(),
      ...sides,
    }),
    doc:
      "ids* in out rightOf leftOf below above near  nodes into a group, out of theirs (out: true) or beside one, " +
      "refused where another node lies; several line up, each beside the one before",
  },
  {
    op: "remove",
    schema: z.strictObject({ op: z.literal("remove"), ids: z.array(ref).min(1), ifExists: z.boolean().optional() }),
    doc: "ids* ifExists  nodes with their arrows (a group's members stay where they are), or arrows",
  },
  {
    op: "title",
    schema: z.strictObject({ op: z.literal("title"), name: z.string().min(1) }),
    doc: "name*  the board's title",
  },
];

export const CATALOG: OpCatalog = {
  ops: SPECS,
  kinds: { node: ["model", "note", "group"], color: [...NOTE_COLORS] },
  placement: [...MOVE_HINTS],
  ids: ["n_<stem>_<notation>", "n_group_<slug>", "n_note_<words>", "e_<source>_<target>"],
  examples: [
    {
      on: "template",
      ops: [
        { op: "add", kind: "group", name: "Order", as: "$order" },
        { op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "$order", as: "$process" },
        { op: "add", kind: "model", file: "processes/credit-limit-check.dmn", in: "$order", as: "$decision" },
        { op: "connect", source: "$process", target: "$decision", label: "decides" },
        { op: "add", kind: "note", text: "Ask finance about the limit", below: "$order", set: { color: "amber" } },
      ],
    },
    {
      on: "overview",
      ops: [
        { op: "group", ids: ["n_order_to_cash_event_storming", "n_invoice_handling_bpmn"], name: "Delivery" },
        { op: "set", id: "n_note_ask_finance_about_the", set: { color: "green" } },
        { op: "connect", source: "n_order_to_cash_event_storming", target: "n_order_to_cash_bpmn" },
      ],
    },
    {
      on: "overview",
      ops: [
        { op: "ungroup", id: "n_group_order" },
        { op: "remove", ids: ["n_3f9c1a7b2d4e5"] },
        { op: "title", name: "Order to cash" },
      ],
    },
    {
      on: "overview",
      ops: [
        { op: "move", ids: ["n_note_ask_finance_about_the"], in: "n_group_order" },
        { op: "add", kind: "note", text: "Check the dunning levels", near: "n_invoice_handling_bpmn" },
        { op: "move", ids: ["n_order_to_cash_bpmn"], out: true },
      ],
    },
  ],
  refusals: [
    "usage",
    "not-found",
    "ambiguous",
    "exists",
    "not-a-model",
    "nested-board",
    "cannot-show",
    "group-cycle",
    "unsupported",
    "no-room",
    "parse",
  ],
};
