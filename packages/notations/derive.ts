/**
 * The derive capability: ModelGraph → human/agent-readable views.
 *
 * deriveView(graph) is the GENERIC dispatch — one common core (name, summary,
 * stats, rich payload in `detail`) for every notation with a registered
 * deriver; consumers that want "a view of whatever this model is" (listings,
 * get_view) call it and never gate on the notation.
 *
 * deriveProcess(graph) => DerivedProcess is the rich BPMN view — the
 * "process.yaml on-the-fly": the slim content contract has NO hand-written
 * process metadata, so this turns the generic ModelGraph (extract.ts) into
 * name, roles (BPMN lanes), steps/events/gateways, flow and sub-process calls.
 * deriveDecision(graph) is its DMN sibling (decision table + DRD wiring).
 * Consumers that need those FIELDS keep calling them directly.
 *
 * Pure + browser-safe: operates on the already-parsed ModelGraph, no fs, no
 * XML — this module is imported eagerly by the web SPA
 * (CI: notations-index-and-derive-stay-browser-safe).
 */
import { kindOf } from "./bpmn-kinds.ts";
import type { ModelGraph, ModelNode } from "./extract.ts";

/** a BPMN lane — the closest thing the model has to an owning team/role */
export interface ProcessRole {
  id: string;
  name: string | null;
  /** flow-node ids this lane contains */
  stepIds: string[];
}

/** one flow node of the process (step, event or gateway) */
export interface ProcessElement {
  id: string;
  name: string | null;
  /** BPMN local type, e.g. "userTask", "startEvent", "exclusiveGateway" */
  type: string;
  /** owning lane name, when the model has lanes */
  role?: string | null;
  /** for callActivity: the id of the process it calls */
  calls?: string;
  /** for businessRuleTask: the id of the decision it delegates to */
  decides?: string;
}

export interface DerivedProcess {
  /** the single pool's name, else its process's name; without a pool, the single process's name; else null */
  name: string | null;
  /** BPMN pools (participants) */
  pools: { id: string; name: string | null }[];
  /** BPMN lanes = roles/teams */
  roles: ProcessRole[];
  /** activities: tasks, sub-processes, call activities */
  steps: ProcessElement[];
  /** start/end/intermediate/boundary events */
  events: ProcessElement[];
  /** gateways (branch points) */
  gateways: ProcessElement[];
  /** sequence + message flows */
  flows: { id: string; from: string; to: string; name: string | null; kind: string }[];
  /** callActivity → calledElement: the processes this one delegates to */
  calls: { id: string; name: string | null; calledElement: string }[];
  /** businessRuleTask → the DMN decisions this process delegates to */
  decisions: { id: string; name: string | null; decisionRef: string }[];
  stats: { steps: number; events: number; gateways: number; flows: number; roles: number };
}

/** the ModelGraph shape deriveProcess reads from BPMN extract meta */
interface BpmnMeta {
  lanes?: { id: string; name?: string; nodeIds: string[] }[];
  pools?: { id: string; name?: string; processRef?: string }[];
  processes?: { id?: string; name?: string }[];
}

/**
 * Derive the process view from a BPMN ModelGraph. Non-BPMN graphs yield an empty
 * process (only BPMN carries process semantics); callers gate on graph.notation.
 */
export function deriveProcess(graph: ModelGraph): DerivedProcess {
  const meta = (graph.meta ?? {}) as BpmnMeta;
  const lanes = meta.lanes ?? [];
  // extract sets a missing participant name to "" — normalize to null so the
  // "?? id" fallback in consumers (MCP list_processes/get_process) works
  const pools = (meta.pools ?? []).map((p) => ({ id: p.id, name: p.name || null }));

  // node id → owning lane name (a node belongs to at most one lane)
  const roleOf = new Map<string, string | null>();
  for (const lane of lanes) {
    for (const nodeId of lane.nodeIds) roleOf.set(nodeId, lane.name ?? null);
  }

  const element = (n: ModelNode): ProcessElement => {
    const calls = (n.extra?.calledElement as string | undefined) ?? undefined;
    const decides = (n.extra?.decisionRef as string | undefined) ?? undefined;
    return {
      id: n.id,
      name: n.name ?? null,
      type: n.type,
      ...(roleOf.has(n.id) ? { role: roleOf.get(n.id) ?? null } : {}),
      ...(calls ? { calls } : {}),
      ...(decides ? { decides } : {}),
    };
  };

  const steps = graph.nodes.filter((n) => kindOf(n.type) === "activity").map(element);
  const events = graph.nodes.filter((n) => kindOf(n.type) === "event").map(element);
  const gateways = graph.nodes.filter((n) => kindOf(n.type) === "gateway").map(element);

  const flows = graph.edges.map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    name: e.name ?? null,
    kind: e.kind,
  }));

  const calls = graph.nodes
    .filter((n) => n.type === "callActivity" && n.extra?.calledElement)
    .map((n) => ({ id: n.id, name: n.name ?? null, calledElement: String(n.extra?.calledElement) }));

  const decisions = graph.nodes
    .filter((n) => n.extra?.decisionRef)
    .map((n) => ({ id: n.id, name: n.name ?? null, decisionRef: String(n.extra?.decisionRef) }));

  const roles: ProcessRole[] = lanes.map((l) => ({ id: l.id, name: l.name ?? null, stepIds: l.nodeIds }));

  // name: single pool name is the most process-like label. A plain process (a
  // new model starts as one, #183) carries its title itself, and keeps it
  // when the modeller draws a pool around it: bpmn-js names no new pool.
  // Else null (the file stem is the id the caller already has): multiple pools
  // or processes have no one name.
  const processes = meta.processes ?? [];
  const poolRef = pools.length === 1 ? meta.pools?.[0]?.processRef : undefined;
  const poolProcess = poolRef ? processes.find((p) => p.id === poolRef) : undefined;
  const name =
    pools.length === 1
      ? pools[0]?.name || poolProcess?.name || null
      : pools.length === 0 && processes.length === 1
        ? processes[0]?.name || null
        : null;

  return {
    name,
    pools,
    roles,
    steps,
    events,
    gateways,
    flows,
    calls,
    decisions,
    stats: {
      steps: steps.length,
      events: events.length,
      gateways: gateways.length,
      flows: flows.length,
      roles: roles.length,
    },
  };
}

// ── DMN ──────────────────────────────────────────────────────────────────────

export type HitPolicy = "UNIQUE" | "FIRST" | "ANY" | "PRIORITY" | "COLLECT" | "RULE ORDER" | "OUTPUT ORDER";
export type Aggregation = "SUM" | "MIN" | "MAX" | "COUNT";

/** one input column of a decision table */
export interface DecisionInput {
  id: string;
  /** column header; falls back to the input expression */
  label: string;
  /** the FEEL input expression = the variable the column reads (e.g. "amount") */
  expression: string;
  typeRef: string;
  /** allowed input values from <inputValues>, raw FEEL items ("" = unconstrained) */
  inputValues: string[];
}

/** one output column of a decision table */
export interface DecisionOutput {
  id: string;
  /** the key results are reported under */
  name: string;
  label: string;
  typeRef: string;
  /** <outputValues> in priority order — drives PRIORITY / OUTPUT ORDER */
  outputValues: string[];
}

/** one rule row; `when`/`then` are aligned to the table's inputs/outputs */
export interface DecisionRule {
  id: string;
  /** raw FEEL unary tests, one per input column ("" and "-" both mean "any") */
  when: string[];
  /** raw FEEL expressions, one per output column */
  then: string[];
  description?: string;
}

/** one decision of the DRD — a table, a literal expression, or logic-less */
export interface DecisionView {
  id: string;
  name: string | null;
  /** the name downstream decisions reference the result by (<variable name>) */
  variable: string;
  typeRef: string;
  kind: "decisionTable" | "literalExpression" | "none";
  hitPolicy?: HitPolicy;
  aggregation?: Aggregation;
  inputs: DecisionInput[];
  outputs: DecisionOutput[];
  rules: DecisionRule[];
  /** FEEL source when kind === "literalExpression" */
  expression?: string;
  /** information requirements: what this decision reads */
  requires: { inputData: string[]; decisions: string[] };
}

/** an InputData node — a value the caller supplies when the DRD is evaluated */
export interface DecisionInputData {
  id: string;
  name: string | null;
  /** the variable name expressions bind to */
  variable: string;
  typeRef: string;
}

export interface DerivedDecision {
  /** the DMN definitions name, else null */
  name: string | null;
  decisions: DecisionView[];
  inputData: DecisionInputData[];
  stats: { decisions: number; inputData: number; rules: number };
}

const HIT_POLICIES = new Set<string>(["UNIQUE", "FIRST", "ANY", "PRIORITY", "COLLECT", "RULE ORDER", "OUTPUT ORDER"]);
const AGGREGATIONS = new Set<string>(["SUM", "MIN", "MAX", "COUNT"]);

/**
 * Derive the decision view from a DMN ModelGraph. Non-DMN graphs yield an
 * empty decision (only DMN carries decision semantics); callers gate on
 * graph.notation, exactly like deriveProcess.
 */
export function deriveDecision(graph: ModelGraph): DerivedDecision {
  const meta = (graph.meta ?? {}) as { name?: string | null };

  const inputData: DecisionInputData[] = graph.nodes
    .filter((n) => n.type === "inputData")
    .map((n) => ({
      id: n.id,
      name: n.name || null,
      variable: String(n.extra?.variable ?? n.name ?? n.id),
      typeRef: String(n.extra?.typeRef ?? "string"),
    }));

  const inputDataIds = new Set(inputData.map((i) => i.id));
  // the information requirements into each decision, in the graph's order: one pass, not one per decision
  const incoming = new Map<string, ModelGraph["edges"]>();
  for (const e of graph.edges) {
    if (e.kind !== "informationRequirement") continue;
    const into = incoming.get(e.to);
    if (into) into.push(e);
    else incoming.set(e.to, [e]);
  }

  const decisions: DecisionView[] = graph.nodes
    .filter((n) => n.type === "decision")
    .map((n) => {
      const extra = (n.extra ?? {}) as Record<string, unknown>;
      const sources = incoming.get(n.id) ?? [];
      const hitPolicy = String(extra.hitPolicy ?? "");
      const aggregation = String(extra.aggregation ?? "");
      const rules = (extra.rules as Array<Record<string, unknown>> | undefined) ?? [];
      return {
        id: n.id,
        name: n.name || null,
        variable: String(extra.variable ?? n.name ?? n.id),
        typeRef: String(extra.typeRef ?? "string"),
        kind: (extra.kind as DecisionView["kind"]) ?? "none",
        ...(HIT_POLICIES.has(hitPolicy) ? { hitPolicy: hitPolicy as HitPolicy } : {}),
        ...(AGGREGATIONS.has(aggregation) ? { aggregation: aggregation as Aggregation } : {}),
        // the view's own fields only: the graph's columns carry more (typeRefDeclared)
        inputs: ((extra.inputs as DecisionInput[] | undefined) ?? []).map((i) => ({
          id: i.id,
          label: i.label,
          expression: i.expression,
          typeRef: i.typeRef,
          inputValues: i.inputValues,
        })),
        outputs: ((extra.outputs as DecisionOutput[] | undefined) ?? []).map((o) => ({
          id: o.id,
          name: o.name,
          label: o.label,
          typeRef: o.typeRef,
          outputValues: o.outputValues,
        })),
        rules: rules.map((r) => ({
          id: String(r.id ?? ""),
          when: (r.inputEntries as string[] | undefined) ?? [],
          then: (r.outputEntries as string[] | undefined) ?? [],
          ...(r.description ? { description: String(r.description) } : {}),
        })),
        ...(extra.expression ? { expression: String(extra.expression) } : {}),
        requires: {
          inputData: sources.filter((e) => inputDataIds.has(e.from)).map((e) => e.from),
          decisions: sources.filter((e) => !inputDataIds.has(e.from)).map((e) => e.from),
        },
      };
    });

  return {
    name: meta.name || null,
    decisions,
    inputData,
    stats: {
      decisions: decisions.length,
      inputData: inputData.length,
      rules: decisions.reduce((sum, d) => sum + d.rules.length, 0),
    },
  };
}

// ── the generic view (deriveView) ────────────────────────────────────────────

/**
 * The common core every notation's derived view shares — what listings and
 * generic tools consume. The rich, notation-typed payload (DerivedProcess,
 * DerivedDecision, …) rides in `detail` for consumers that know the notation.
 */
export interface DerivedView {
  notation: string;
  /** the model's own title (pool name, definitions name, …) — null when the
   *  file carries none (the file stem is the id the caller already has) */
  name: string | null;
  /** one deterministic sentence for humans and agents */
  summary: string;
  /** listing badges and counts, e.g. { steps: 7, gateways: 2 } */
  stats: Record<string, number>;
  detail?: unknown;
}

/** "3 steps, 1 gateway" — deterministic stats prose for the summary line */
const counted = (stats: Record<string, number>): string =>
  Object.entries(stats)
    .map(([k, v]) => `${v} ${v === 1 ? k.replace(/ies$/, "y").replace(/s$/, "") : k}`)
    .join(", ");

/** the sticky kinds of an event storming board — the nodes with a place on
 *  the timeline (notes and drawings are annotations). The .storm vocabulary,
 *  mirrored here so this eager module stays free of extract.ts values */
export const STORM_STICKY_KINDS: ReadonlySet<string> = new Set([
  "event",
  "command",
  "actor",
  "aggregate",
  "policy",
  "readmodel",
  "external",
  "hotspot",
]);

/** the board read the way a facilitator reads it — stickies left to right
 *  (x, then y, then id: the schema-model's own sortByTimeline rule) */
function stormTimeline(graph: ModelGraph): Array<{ id: string; type: string; name: string | null }> {
  const pos = (n: ModelNode): [number, number] => [Number(n.extra?.x ?? 0), Number(n.extra?.y ?? 0)];
  return graph.nodes
    .filter((n) => STORM_STICKY_KINDS.has(n.type))
    .sort((a, b) => {
      const [ax, ay] = pos(a);
      const [bx, by] = pos(b);
      return ax - bx || ay - by || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    })
    .map((n) => ({ id: n.id, type: n.type, name: n.name ?? null }));
}

/** the context-map vocabulary (@miragon/context-maps-schema-model
 *  SUBDOMAIN_TYPES / RELATIONSHIP_PATTERNS), in the notation's own order —
 *  mirrored here like the storm kinds so this eager module stays zero-dep */
const CM_SUBDOMAIN_TYPES: readonly string[] = ["core", "supporting", "generic"];
const CM_RELATIONSHIP_PATTERNS: readonly string[] = [
  "partnership",
  "shared-kernel",
  "customer-supplier",
  "upstream-downstream",
  "separate-ways",
];

/** a board element's group (`parent`), null on the board itself */
const groupOf = (n: ModelNode): string | null => (typeof n.extra?.parent === "string" ? n.extra.parent : null);

/** a string from a node's extra, null when absent */
const extraText = (n: ModelNode, key: string): string | null =>
  typeof n.extra?.[key] === "string" ? (n.extra[key] as string) : null;

const DERIVERS: Record<string, (graph: ModelGraph) => DerivedView> = {
  bpmn: (graph) => {
    const d = deriveProcess(graph);
    return {
      notation: "bpmn",
      name: d.name,
      summary: `Process with ${counted(d.stats)}`,
      stats: { ...d.stats },
      detail: d,
    };
  },
  dmn: (graph) => {
    const d = deriveDecision(graph);
    return {
      notation: "dmn",
      name: d.name,
      summary: `Decision model with ${counted(d.stats)}`,
      stats: { ...d.stats },
      detail: d,
    };
  },
  wardley: (graph) => {
    const stats = {
      components: graph.nodes.filter((n) => n.type === "component").length,
      dependencies: graph.edges.filter((e) => e.kind === "dependency").length,
    };
    const title = graph.meta?.title;
    return {
      notation: "wardley",
      name: typeof title === "string" ? title : null,
      summary: `Wardley Map with ${counted(stats)}`,
      stats,
      // the canvas's own element ids (`cmp_tea`), the ids a todo anchors to; a
      // link has no id here: the parser numbers links by line order, no
      // canvas addresses one, and an edit above it would hand its id to another
      detail: {
        elements: graph.nodes.map((n) => ({ id: n.id, type: n.type, name: n.name ?? null, ...n.extra })),
        links: graph.edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind, label: e.name ?? null })),
      },
    };
  },
  "team-topology": (graph) => {
    // interactions, flows and annotations are placed shapes, so nodes of
    // their own (extract.ts); every other node is a team, whatever its type
    const ofType = (type: string): ModelNode[] => graph.nodes.filter((n) => n.type === type);
    const interactions = ofType("interaction");
    const flows = ofType("flow");
    const annotations = ofType("annotation");
    const teams = graph.nodes.filter((n) => !["interaction", "flow", "annotation"].includes(n.type));
    const stats = {
      teams: teams.length,
      interactions: interactions.length,
      flows: flows.length,
      annotations: annotations.length,
    };
    // most topologies have neither, and "…, 0 flows, 0 annotations" reads as noise
    const shown = {
      teams: stats.teams,
      interactions: stats.interactions,
      ...(stats.flows > 0 ? { flows: stats.flows } : {}),
      ...(stats.annotations > 0 ? { annotations: stats.annotations } : {}),
    };
    const title = graph.meta?.title;
    return {
      notation: "team-topology",
      name: typeof title === "string" ? title : null,
      summary: `Team Topology with ${counted(shown)}`,
      stats,
      // the .tt file's own field names: an agent reads the same words in get_model_content
      detail: {
        teams: teams.map((n) => ({
          id: n.id,
          label: n.name ?? null,
          type: n.type,
          description: (n.extra?.description as string | undefined) ?? null,
        })),
        interactions: interactions.map((n) => ({
          id: n.id,
          label: n.name ?? null,
          mode: (n.extra?.mode as string | undefined) ?? null,
        })),
        flows: flows.map((n) => ({ id: n.id, label: n.name ?? null })),
        annotations: annotations.map((n) => ({
          id: n.id,
          text: n.name ?? null,
          attachedTo: (n.extra?.attachedTo as string | undefined) ?? null,
        })),
      },
    };
  },
  "event-storming": (graph) => {
    const count = (type: string): number => graph.nodes.filter((n) => n.type === type).length;
    const stats: Record<string, number> = {
      events: count("event"),
      commands: count("command"),
      actors: count("actor"),
      aggregates: count("aggregate"),
      policies: count("policy"),
      readmodels: count("readmodel"),
      externals: count("external"),
      hotspots: count("hotspot"),
      notes: count("note"),
      drawings: count("drawing"),
      arrows: graph.edges.length,
    };
    // only what is on the board — an empty one would read "0 events, 0 commands, …"
    const present = Object.fromEntries(Object.entries(stats).filter(([, v]) => v > 0));
    const title = graph.meta?.title;
    return {
      notation: "event-storming",
      name: typeof title === "string" ? title : null,
      summary: `Event Storming board with ${Object.keys(present).length > 0 ? counted(present) : "no elements"}`,
      stats,
      detail: { level: graph.meta?.level ?? null, timeline: stormTimeline(graph) },
    };
  },
  "context-map": (graph) => {
    const stats: Record<string, number> = { contexts: graph.nodes.length, relationships: graph.edges.length };
    for (const t of CM_SUBDOMAIN_TYPES) stats[t] = graph.nodes.filter((n) => n.type === t).length;
    for (const p of CM_RELATIONSHIP_PATTERNS) stats[p] = graph.edges.filter((e) => e.kind === p).length;
    // "6 contexts (2 core, 2 supporting, 2 generic), 6 relationships (4
    // upstream-downstream, …)" — the breakdown lists only what is on the map,
    // in the notation's own order; the ids stay as they are (no pluralizing)
    const breakdown = (keys: readonly string[]): string => {
      const present = keys.filter((k) => (stats[k] ?? 0) > 0).map((k) => `${stats[k]} ${k}`);
      return present.length > 0 ? ` (${present.join(", ")})` : "";
    };
    const title = graph.meta?.title;
    return {
      notation: "context-map",
      name: typeof title === "string" ? title : null,
      summary:
        `Context Map with ${counted({ contexts: stats.contexts! })}${breakdown(CM_SUBDOMAIN_TYPES)}, ` +
        `${counted({ relationships: stats.relationships! })}${breakdown(CM_RELATIONSHIP_PATTERNS)}`,
      stats,
      detail: {
        contexts: graph.nodes.map((n) => ({
          id: n.id,
          name: n.name ?? null,
          subdomainType: CM_SUBDOMAIN_TYPES.includes(n.type) ? n.type : null,
          team: (n.extra?.team as string | undefined) ?? null,
          description: (n.extra?.description as string | undefined) ?? null,
        })),
        relationships: graph.edges.map((e) => ({
          id: e.id,
          from: e.from,
          to: e.to,
          pattern: e.kind,
          upstreamRoles: (e.extra?.upstreamRoles as string[] | undefined) ?? [],
          downstreamRoles: (e.extra?.downstreamRoles as string[] | undefined) ?? [],
          label: e.name ?? null,
          implementationTechnology: (e.extra?.implementationTechnology as string | undefined) ?? null,
        })),
      },
    };
  },
  "value-chain": (graph) => {
    const stats = { elements: graph.nodes.length, connections: graph.edges.length };
    const name = graph.meta?.name;
    return {
      notation: "value-chain",
      name: typeof name === "string" ? name : null,
      summary: `Value Chain with ${counted(stats)}`,
      stats,
      // the document's own ids: an element's is the one its canvas selects and a todo anchors to; the
      // canvas (value-chain-renderer 0.8.0) addresses no connection, so those are listed for reading only
      detail: {
        elements: graph.nodes.map((n) => ({ id: n.id, type: n.type, name: n.name ?? null })),
        connections: graph.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, type: e.kind })),
      },
    };
  },
  board: (graph) => {
    // a board holds files of the repository: the models it shows say what it
    // is about, so each comes with its path and the id and notation the other
    // tools take (get_view, get_model); notes, images, groups and arrows are
    // the board's own (./extract)
    const ofType = (type: string): ModelNode[] => graph.nodes.filter((n) => n.type === type);
    const models = ofType("model");
    const notes = ofType("text");
    const images = ofType("image");
    const groups = ofType("group");
    const stats: Record<string, number> = {
      models: models.length,
      notes: notes.length,
      images: images.length,
      groups: groups.length,
      arrows: graph.edges.length,
    };
    // only what is on the board, like an Event Storming board
    const present = Object.fromEntries(Object.entries(stats).filter(([, v]) => v > 0));
    const title = graph.meta?.title;
    return {
      notation: "board",
      name: typeof title === "string" ? title : null,
      summary: `Board with ${Object.keys(present).length > 0 ? counted(present) : "no elements"}`,
      stats,
      // `element` is the board's own id of a node (an arrow's from/to), `id`
      // a shown model's id; notation and id are null for a file that is no
      // model of a registered notation
      detail: {
        models: models.map((n) => ({
          element: n.id,
          path: extraText(n, "file"),
          notation: extraText(n, "notation"),
          id: extraText(n, "model"),
          group: groupOf(n),
        })),
        notes: notes.map((n) => ({ element: n.id, text: extraText(n, "text") ?? "", group: groupOf(n) })),
        images: images.map((n) => ({ element: n.id, path: extraText(n, "file"), group: groupOf(n) })),
        groups: groups.map((n) => ({ element: n.id, label: n.name ?? null, group: groupOf(n) })),
        arrows: graph.edges.map((e) => ({ element: e.id, from: e.from, to: e.to, label: e.name ?? null })),
      },
    };
  },
};

/**
 * THE generic derive dispatch: the view of whatever notation `graph` carries;
 * `undefined` when no deriver is registered (the caller falls back to the
 * bare listing row). Registering a notation's deriver here is the whole
 * integration — no consumer changes.
 */
export function deriveView(graph: ModelGraph): DerivedView | undefined {
  return DERIVERS[graph.notation]?.(graph);
}

/** whether a notation has a registered deriver — lets tool copy and
 *  capability listings stay registry-driven instead of hand-enumerated */
export function hasDeriver(notation: string): boolean {
  return notation in DERIVERS;
}
