/**
 * The Value Chain engine's operations (docs/local-designiq-phase-2.md, 4.3): one
 * closed zod object per op, its documented line (the catalog's, engine kit K14
 * holds the two together) and the catalog describe_operations renders. Steps,
 * org units and connections are named by id, `$alias` or exact unique name;
 * positions are computed from a hint (after, before, under, for), never taken
 * as numbers.
 */
import { z } from "zod";

import type { OpCatalog } from "../core/contract.ts";
import type { OpSpec } from "../kit/ops.ts";

export const ELEMENT_KINDS = ["step", "orgUnit"] as const;
export const CONNECTION_TYPES = ["sequence", "hierarchy", "assignment"] as const;

/** the hints that place a step: in its sequence after or before a step, or under one as a sub-step */
export const STEP_HINTS = ["after", "before", "under"] as const;
export type StepHint = (typeof STEP_HINTS)[number];
/** every placement word, the org unit's `for` included: what a refusal of coordinates offers */
export const HINTS = [...STEP_HINTS, "for"] as const;

const ref = z.string().min(1);
const alias = z.string().startsWith("$");
/** a colour as the modeler's palette writes it, or "" to remove it */
const colour = z.string().regex(/^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}))?$/);

/** what a value of a format must look like, by its key: the words a refusal uses */
export const FORMATS: Readonly<Record<string, string>> = {
  color: 'a hex colour (#rrggbb), or "" to remove it',
  as: 'a name that starts with "$"',
};

export const SPECS: readonly OpSpec[] = [
  {
    op: "add",
    schema: z.strictObject({
      op: z.literal("add"),
      kind: z.enum(ELEMENT_KINDS),
      name: z.string().min(1),
      id: ref.optional(),
      as: alias.optional(),
      after: ref.optional(),
      before: ref.optional(),
      under: ref.optional(),
      for: ref.optional(),
      set: z.strictObject({ color: colour.optional(), link: z.string().optional() }).optional(),
    }),
    doc:
      "kind*(step|orgUnit) name* id as after before under for set{color link}  a step after a step (right of it, " +
      "spliced into its sequence, the chain right of it pushed), before one, under one (a sub-step) or right of " +
      "the chain; an org unit for* a step (below it, assigned)",
  },
  {
    op: "connect",
    schema: z.strictObject({
      op: z.literal("connect"),
      source: ref,
      target: ref,
      type: z.enum(CONNECTION_TYPES).optional(),
      id: ref.optional(),
      as: alias.optional(),
      ifAbsent: z.boolean().optional(),
    }),
    doc:
      "source* target* type(sequence|hierarchy|assignment) id as ifAbsent  type defaults to a sequence between " +
      "steps and an assignment between a step and an org unit",
  },
  {
    op: "set",
    schema: z.strictObject({
      op: z.literal("set"),
      id: ref,
      set: z
        .strictObject({ name: z.string().min(1).optional(), color: colour.optional(), link: z.string().optional() })
        .optional(),
      unset: z.array(z.enum(["color", "link"])).optional(),
    }),
    doc: "id* set{name color link} unset[color link]  an element's fields (\"\" removes one); link is a step's",
  },
  {
    op: "retype",
    schema: z.strictObject({ op: z.literal("retype"), id: ref, kind: z.enum(ELEMENT_KINDS) }),
    doc: "id* kind*(step|orgUnit)  refused across kinds: a step never becomes an org unit",
  },
  {
    op: "move",
    schema: z.strictObject({
      op: z.literal("move"),
      ids: z.array(ref).min(1),
      after: ref.optional(),
      before: ref.optional(),
      under: ref.optional(),
    }),
    doc:
      "ids* after before under  steps with their sub-steps and own org units: re-spliced after or before a step " +
      "(its parents taken), or under a new parent; the chain each leaves is bridged, as remove's bridge",
  },
  {
    op: "remove",
    schema: z.strictObject({
      op: z.literal("remove"),
      ids: z.array(ref).min(1),
      bridge: z.boolean().optional(),
      ifExists: z.boolean().optional(),
    }),
    doc:
      "ids* bridge ifExists  elements with their connections, or connections; bridge joins a removed step's " +
      "predecessors and successors with sequences (at most 2,000 a batch) and closes its gap",
  },
  {
    op: "title",
    schema: z.strictObject({ op: z.literal("title"), name: z.string().min(1) }),
    doc: "name*  the value chain's name",
  },
];

export const CATALOG: OpCatalog = {
  ops: SPECS,
  kinds: { element: [...ELEMENT_KINDS], connection: [...CONNECTION_TYPES] },
  placement: [...HINTS],
  ids: ["step-<slug>", "org-<slug>", "seq-<a>-<b>", "hier-<a>-<b>", "assign-<a>-<b>"],
  examples: [
    {
      on: "template",
      ops: [
        { op: "add", kind: "step", name: "Inbound Logistics", as: "$in" },
        { op: "add", kind: "step", name: "Operations", after: "$in", as: "$ops" },
        { op: "add", kind: "step", name: "Assembly", under: "$ops" },
        { op: "add", kind: "orgUnit", name: "Warehouse", for: "$in" },
        { op: "connect", source: "$ops", target: "Warehouse" },
      ],
    },
    {
      on: "porter",
      ops: [
        { op: "add", kind: "step", name: "Returns", after: "step-service", as: "$returns" },
        { op: "add", kind: "orgUnit", name: "Customer Service", for: "$returns" },
      ],
    },
    { on: "porter", ops: [{ op: "remove", ids: ["step-outbound"], bridge: true }] },
    {
      on: "porter",
      ops: [
        { op: "move", ids: ["step-service"], before: "step-marketing" },
        { op: "add", kind: "step", name: "Quality", after: "step-operations" },
        { op: "set", id: "step-quality", set: { color: "#00E676" } },
        { op: "title", name: "Porter's value chain" },
      ],
    },
  ],
  refusals: [
    "usage",
    "not-found",
    "ambiguous",
    "exists",
    "not-allowed",
    "cycle",
    "has-sub-steps",
    "kind",
    "no-room",
    "parse",
  ],
};
