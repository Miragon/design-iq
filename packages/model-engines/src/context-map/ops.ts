/**
 * The Context Map engine's operations (docs/local-designiq-phase-2.md, 4.1): one
 * closed zod object per op, its documented line (the catalog's, engine kit K14
 * holds the two together) and the catalog describe_operations renders. Contexts
 * and relationships are named by id, `$alias` or exact unique name; positions
 * are computed from a neighbour hint, never taken as numbers.
 */
import { RELATIONSHIP_PATTERNS, type RelationshipPattern } from "@miragon/context-maps-schema-model";
import { z } from "zod";

import type { OpCatalog } from "../core/contract.ts";
import type { OpSpec } from "../kit/ops.ts";

/** a context's kinds: the three subdomain types, and a plain context without one */
export const CONTEXT_KINDS = ["core", "supporting", "generic", "context"] as const;
export type ContextKind = (typeof CONTEXT_KINDS)[number];

export const PATTERNS = RELATIONSHIP_PATTERNS as readonly RelationshipPattern[] as [
  RelationshipPattern,
  ...RelationshipPattern[],
];

/** the neighbour hints, in the order `near` tries them after its own */
export const HINTS = ["rightOf", "leftOf", "below", "above", "near"] as const;
export type Hint = (typeof HINTS)[number];

const ref = z.string().min(1);
const alias = z.string().startsWith("$");
const colour = z.string().regex(/^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}))?$/);
const upstreamRoles = z.array(z.enum(["OHS", "PL"]));
const downstreamRoles = z.array(z.enum(["ACL", "CF"]));
const hints = {
  rightOf: ref.optional(),
  leftOf: ref.optional(),
  below: ref.optional(),
  above: ref.optional(),
  near: ref.optional(),
};

/** the keys `set` and `unset` take for a context, and for a relationship */
export const CONTEXT_KEYS = ["name", "team", "description", "fill", "stroke"] as const;
export const RELATIONSHIP_KEYS = [
  "pattern",
  "upstreamRoles",
  "downstreamRoles",
  "label",
  "description",
  "technology",
] as const;
const UNSET_KEYS = [
  "team",
  "description",
  "fill",
  "stroke",
  "upstreamRoles",
  "downstreamRoles",
  "label",
  "technology",
] as const;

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
      kind: z.enum(CONTEXT_KINDS),
      name: z.string().min(1),
      id: ref.optional(),
      as: alias.optional(),
      ...hints,
      set: z
        .strictObject({
          team: z.string().optional(),
          description: z.string().optional(),
          fill: colour.optional(),
          stroke: colour.optional(),
        })
        .optional(),
    }),
    doc:
      "kind*(core|supporting|generic|context) name* id as rightOf leftOf below above near " +
      "set{team description fill stroke}  a bounded context; without a hint right of its upstream, else in the grid",
  },
  {
    op: "connect",
    schema: z.strictObject({
      op: z.literal("connect"),
      pattern: z.enum(PATTERNS),
      upstream: ref.optional(),
      downstream: ref.optional(),
      between: z.array(ref).length(2).optional(),
      id: ref.optional(),
      as: alias.optional(),
      ifAbsent: z.boolean().optional(),
      set: z
        .strictObject({
          upstreamRoles: upstreamRoles.optional(),
          downstreamRoles: downstreamRoles.optional(),
          label: z.string().optional(),
          description: z.string().optional(),
          technology: z.string().optional(),
        })
        .optional(),
    }),
    doc:
      "pattern* upstream downstream between[a,b] id as ifAbsent " +
      "set{upstreamRoles[OHS,PL] downstreamRoles[ACL,CF] label description technology}  " +
      "customer-supplier and upstream-downstream name upstream and downstream; partnership, shared-kernel and " +
      "separate-ways their two contexts in between",
  },
  {
    op: "set",
    schema: z.strictObject({
      op: z.literal("set"),
      id: ref,
      set: z
        .strictObject({
          name: z.string().min(1).optional(),
          team: z.string().optional(),
          description: z.string().optional(),
          fill: colour.optional(),
          stroke: colour.optional(),
          pattern: z.enum(PATTERNS).optional(),
          upstreamRoles: upstreamRoles.optional(),
          downstreamRoles: downstreamRoles.optional(),
          label: z.string().optional(),
          technology: z.string().optional(),
        })
        .optional(),
      unset: z.array(z.enum(UNSET_KEYS)).optional(),
    }),
    doc:
      "id* set{name team description fill stroke | pattern upstreamRoles downstreamRoles label description " +
      "technology} unset[keys]  a context's or a relationship's fields (\"\" removes one); a new pattern drops " +
      "the roles it does not allow, as the modeler does",
  },
  {
    op: "retype",
    schema: z.strictObject({ op: z.literal("retype"), id: ref, kind: z.enum(CONTEXT_KINDS) }),
    doc: "id* kind*(core|supporting|generic|context)  a context's subdomain type",
  },
  {
    op: "reverse",
    schema: z.strictObject({ op: z.literal("reverse"), id: ref }),
    doc: "id*  swaps a relationship's ends; its roles stay as stored",
  },
  {
    op: "move",
    schema: z.strictObject({ op: z.literal("move"), ids: z.array(ref).min(1), ...hints }),
    doc:
      "ids* rightOf leftOf below above near  contexts next to a neighbour (one hint), refused where another context " +
      "lies; several line up, each next to the one before",
  },
  {
    op: "remove",
    schema: z.strictObject({ op: z.literal("remove"), ids: z.array(ref).min(1), ifExists: z.boolean().optional() }),
    doc: "ids* ifExists  contexts with their relationships, or relationships",
  },
  {
    op: "title",
    schema: z.strictObject({ op: z.literal("title"), name: z.string().min(1) }),
    doc: "name*  the map's title",
  },
];

export const CATALOG: OpCatalog = {
  ops: SPECS,
  kinds: {
    context: [...CONTEXT_KINDS],
    pattern: [...PATTERNS],
    upstreamRoles: ["OHS", "PL"],
    downstreamRoles: ["ACL", "CF"],
  },
  placement: [...HINTS],
  ids: ["ctx_<slug>", "rel_<up>_<down>"],
  examples: [
    {
      on: "template",
      ops: [
        { op: "add", kind: "generic", name: "Payments", as: "$payments" },
        { op: "add", kind: "core", name: "Ordering", rightOf: "$payments", as: "$ordering" },
        {
          op: "connect",
          pattern: "upstream-downstream",
          upstream: "$payments",
          downstream: "Ordering",
          set: { upstreamRoles: ["OHS"], downstreamRoles: ["ACL"] },
        },
      ],
    },
    {
      on: "conference",
      ops: [
        { op: "add", kind: "generic", name: "Payments", as: "$pay" },
        {
          op: "connect",
          pattern: "customer-supplier",
          upstream: "ctx_submission",
          downstream: "$pay",
          set: { downstreamRoles: ["ACL"] },
        },
      ],
    },
    {
      on: "conference-planner",
      ops: [
        { op: "retype", id: "ctx_notification", kind: "supporting" },
        { op: "reverse", id: "rel_evaluation_schedule" },
        { op: "set", id: "rel_evaluation_schedule", set: { pattern: "partnership" } },
        { op: "set", id: "User Access", set: { name: "Identity and Access", team: "Platform Team" } },
        { op: "title", name: "Conference planner" },
      ],
    },
    {
      on: "order-fulfilment",
      ops: [
        { op: "move", ids: ["ctx_legacy_erp"], below: "ctx_payment" },
        { op: "remove", ids: ["rel_erp_payment"] },
        {
          op: "connect",
          pattern: "upstream-downstream",
          upstream: "ctx_legacy_erp",
          downstream: "ctx_payment",
          set: { downstreamRoles: ["ACL"], technology: "SOAP" },
        },
        { op: "add", kind: "supporting", name: "Returns", near: "ctx_shipping", set: { team: "Checkout Team" } },
      ],
    },
  ],
  refusals: ["usage", "not-found", "ambiguous", "exists", "rule", "no-room", "parse"],
  ownRules: ["context-map/semantics"],
};
