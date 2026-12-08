/**
 * The Team Topology engine's operations (docs/local-designiq-phase-2.md, 4.4):
 * one closed zod object per op, its documented line (the catalog's, engine kit
 * K14 holds the two together) and the catalog describe_operations renders.
 * Teams, interactions, flows and annotations are named by id, `$alias` or exact
 * unique name (a team, an interaction or a flow by its label, an annotation by
 * its text); positions are computed from a neighbour hint or the kind's default
 * place, never taken as numbers, and a team keeps its size.
 */
import {
  INTERACTION_MODES as MODES,
  type InteractionMode,
  TEAM_TYPES,
  type TeamType,
} from "@miragon/team-topologies-schema-model";
import { z } from "zod";

import type { OpCatalog } from "../core/contract.ts";
import type { OpSpec } from "../kit/ops.ts";

/** a team's kinds: the schema model's four team types */
export const TEAM_KINDS = TEAM_TYPES as readonly TeamType[] as [TeamType, ...TeamType[]];

/** an interaction's modes: the schema model's three */
export const INTERACTION_MODES = MODES as readonly InteractionMode[] as [InteractionMode, ...InteractionMode[]];

/** what `add` makes: a team of a type, a flow of change, or an annotation */
export const ADD_KINDS = [...TEAM_KINDS, "flow", "annotation"] as const;
export type AddKind = (typeof ADD_KINDS)[number];

/** the neighbour hints */
export const HINTS = ["below", "above", "leftOf", "rightOf"] as const;
export type Hint = (typeof HINTS)[number];

const ref = z.string().min(1);
const alias = z.string().startsWith("$");
const colour = z.string().regex(/^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}))?$/);
const hints = {
  below: ref.optional(),
  above: ref.optional(),
  leftOf: ref.optional(),
  rightOf: ref.optional(),
};

/** the keys `set` takes for each kind of element, and the ones `unset` takes */
export const SET_KEYS = {
  team: ["name", "description", "fill", "stroke"],
  interaction: ["mode", "label", "fill", "stroke"],
  flow: ["name"],
  annotation: ["text", "on"],
} as const satisfies Record<string, readonly string[]>;
export const UNSET_KEYS = {
  team: ["description", "fill", "stroke"],
  interaction: ["label", "fill", "stroke"],
  flow: [],
  annotation: ["on"],
} as const satisfies Record<keyof typeof SET_KEYS, readonly string[]>;
const UNSETTABLE = ["description", "label", "on", "fill", "stroke"] as const;

/** what a value of a format must look like, by its key: the words a refusal uses */
export const FORMATS: Readonly<Record<string, string>> = {
  fill: "a hex colour (#rrggbb)",
  stroke: "a hex colour (#rrggbb)",
  as: 'a name that starts with "$"',
};

export const SPECS: readonly OpSpec[] = [
  {
    op: "add",
    schema: z.strictObject({
      op: z.literal("add"),
      kind: z.enum(ADD_KINDS),
      name: z.string().min(1).optional(),
      text: z.string().min(1).optional(),
      on: ref.optional(),
      id: ref.optional(),
      as: alias.optional(),
      ...hints,
      set: z
        .strictObject({
          description: z.string().optional(),
          fill: colour.optional(),
          stroke: colour.optional(),
        })
        .optional(),
    }),
    doc:
      "kind*(stream-aligned|enabling|complicated-subsystem|platform|flow|annotation) name text on id as below " +
      "above leftOf rightOf set{description fill stroke}  a team or a flow takes name, an annotation text and on " +
      "(what it notes); set is a team's. Without a hint by kind: the next column or lane, enabling left, " +
      "complicated-subsystem right, platform below, flow above, an annotation beside its target",
  },
  {
    op: "connect",
    schema: z.strictObject({
      op: z.literal("connect"),
      mode: z.enum(INTERACTION_MODES),
      between: z.array(ref).length(2).optional(),
      provider: ref.optional(),
      consumer: ref.optional(),
      id: ref.optional(),
      as: alias.optional(),
      ifAbsent: z.boolean().optional(),
      set: z.strictObject({ label: z.string().optional() }).optional(),
    }),
    doc:
      "mode*(collaboration|x-as-a-service|facilitating) between[a,b] provider consumer id as ifAbsent set{label}  " +
      "seated on two teams that face each other: collaboration and facilitating name them in between " +
      "(facilitator first), x-as-a-service its provider (below) and consumer; a platform widens to reach a " +
      "stream-aligned consumer",
  },
  {
    op: "set",
    schema: z.strictObject({
      op: z.literal("set"),
      id: ref,
      set: z
        .strictObject({
          name: z.string().min(1).optional(),
          description: z.string().optional(),
          mode: z.enum(INTERACTION_MODES).optional(),
          label: z.string().optional(),
          text: z.string().min(1).optional(),
          on: ref.optional(),
          fill: colour.optional(),
          stroke: colour.optional(),
        })
        .optional(),
      unset: z.array(z.enum(UNSETTABLE)).optional(),
    }),
    doc:
      "id* set{name description fill stroke (team) | mode label fill stroke (interaction) | name (flow) | text on " +
      '(annotation)} unset[keys]  ("" removes a field); a new mode keeps the connect rules',
  },
  {
    op: "retype",
    schema: z.strictObject({ op: z.literal("retype"), id: ref, kind: z.enum(TEAM_KINDS) }),
    doc: "id* kind*(stream-aligned|enabling|complicated-subsystem|platform)  a team's type; its size stays",
  },
  {
    op: "move",
    schema: z.strictObject({ op: z.literal("move"), ids: z.array(ref).min(1), ...hints }),
    doc:
      "ids* below above leftOf rightOf  next to a neighbour (one hint), refused where another element lies; the " +
      "interactions on moved teams follow or are re-seated",
  },
  {
    op: "remove",
    schema: z.strictObject({ op: z.literal("remove"), ids: z.array(ref).min(1), ifExists: z.boolean().optional() }),
    doc: "ids* ifExists  a team goes with its interactions; an annotation on what goes is detached",
  },
  {
    op: "title",
    schema: z.strictObject({ op: z.literal("title"), name: z.string().min(1) }),
    doc: "name*  the topology's title",
  },
];

export const CATALOG: OpCatalog = {
  ops: SPECS,
  kinds: { team: [...TEAM_KINDS], interaction: [...INTERACTION_MODES] },
  placement: [...HINTS],
  ids: ["team_<slug>", "int_<a>_<b>", "flow_<slug>", "ann_<target suffix>"],
  examples: [
    {
      on: "template",
      ops: [
        { op: "add", kind: "stream-aligned", name: "Checkout", as: "$checkout" },
        { op: "add", kind: "platform", name: "Cloud Platform", as: "$platform" },
        { op: "connect", mode: "x-as-a-service", provider: "$platform", consumer: "$checkout" },
      ],
    },
    {
      on: "sample.tt",
      ops: [
        { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
        { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
      ],
    },
    {
      on: "ride-hailing.tt",
      ops: [
        { op: "set", id: "Payments", set: { name: "Payments & Payouts" } },
        { op: "set", id: "int_booking_pricing", set: { mode: "facilitating", label: "pricing rules" } },
        { op: "retype", id: "team_security", kind: "complicated-subsystem" },
        { op: "title", name: "Ride-hailing teams" },
      ],
    },
    {
      on: "online-shop.tt",
      ops: [
        { op: "remove", ids: ["int_testing_checkout"] },
        { op: "add", kind: "annotation", text: "Owns the fraud rules", on: "team_fraud" },
        { op: "move", ids: ["ann_fraud_handover"], below: "team_fraud" },
        { op: "add", kind: "enabling", name: "Security Enablement", set: { description: "Coaches threat modelling" } },
        { op: "add", kind: "flow", name: "Returns" },
      ],
    },
  ],
  refusals: [
    "usage",
    "not-found",
    "ambiguous",
    "exists",
    "not-facing",
    "pair-exists",
    "direction",
    "pair-broken",
    "no-room",
    "would-drop",
    "parse",
  ],
};
