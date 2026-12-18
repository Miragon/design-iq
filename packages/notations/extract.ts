/**
 * extract(raw) => ModelGraph — the analysis seam of the notation registry.
 *
 * Every notation knows how to turn its raw file content into ONE generic
 * graph shape. Analyses (MCP tools, future dashboards) are written against
 * ModelGraph and automatically cover every notation that implements extract —
 * instead of one parser per tool per notation.
 *
 * Node-safe: fast-xml-parser, JSON, regex, the DOM-free Wardley DSL parser
 * and schema model (@miragon/wardley-dsl, @miragon/wardley-schema-model) and
 * the board's schema model (@miragon/board-schema-model) only, no DOM, no
 * editor libraries.
 */
import { decodeBoard } from "@miragon/board-schema-model";
import { parseDSL as parseWardleyDsl } from "@miragon/wardley-dsl";
import { DEFAULT_MAP_TITLE, evolutionStage } from "@miragon/wardley-schema-model";
import { XMLParser } from "fast-xml-parser";

// re-exported so the validator's raw well-formedness check needs no direct
// fast-xml-parser import (arch rule one-bpmn-reader: the parser dependency
// lives HERE, once)
export { XMLValidator } from "fast-xml-parser";

import { BPMN_DI_ARTIFACT_TAGS, BPMN_FLOW_NODE_TAGS, BPMN_SUB_CONTAINER_TAGS } from "./bpmn-kinds.ts";
import { byExtension, byId, modelStem, type NotationDescriptor } from "./index.ts";
import { interactionEnds } from "./team-topology.ts";

export interface ModelNode {
  id: string;
  /** notation-level element type, namespace prefix stripped (e.g. "userTask", "decision", "component") */
  type: string;
  name?: string;
  extra?: Record<string, unknown>;
}

export interface ModelEdge {
  id: string;
  from: string;
  to: string;
  /** e.g. "sequenceFlow", "messageFlow", "informationRequirement", "dependency", "connection" */
  kind: string;
  name?: string;
  /** notation-level edge detail that is not identity/direction (integration
   *  roles on a context-map relationship, …) — absent for most notations.
   *  `placeId: true` marks an id the extractor made up because the file names
   *  none (a DMN requirement without an id: `req-<n>`, its place) */
  extra?: Record<string, unknown>;
}

export interface ModelGraph {
  notation: string;
  nodes: ModelNode[];
  edges: ModelEdge[];
  /** notation-specific context that is not graph-shaped (lanes, pools, hit policies …) */
  meta?: Record<string, unknown>;
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true });

/** the ONE fast-xml-parser configuration (the validator used to carry a
 *  byte-identical copy — that is how the two BPMN walks drifted) */
export const parseXml = (raw: string): Record<string, any> => xml.parse(raw) as Record<string, any>;

/**
 * The parse a DMN file's FEEL is read with: every tag value stays the text it
 * is (parseTagValue off). parseXml turns a tag value that looks like a number
 * into one (`0x10` into 16, `1e2` into 100), which is no harm for BPMN, whose
 * walk reads attributes, but a rule entry is FEEL source text: `0x10` is no
 * FEEL (the engine refuses it), and read as "16" it would match 16 and pass
 * the syntax check (review L23).
 */
const dmnXml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
});

/** processing instructions left out at every depth: one nested in an element
 *  (`<?designer layout:hint="compact"?>`) is no element, and its pseudo
 *  attributes are no attributes (review of M13) */
const qualifiedXml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", ignorePiTags: true });

/** the same parse with every tag and attribute name as written (`bpmn:task`,
 *  `@_xmlns:bpmn`): what a check of the names and their namespaces reads.
 *  Comments, the XML declaration and processing instructions are not in it,
 *  and CDATA and text are only text */
export const parseXmlQualified = (raw: string): Record<string, unknown> =>
  qualifiedXml.parse(raw) as Record<string, unknown>;

export const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/**
 * The decision a businessRuleTask delegates to. BPMN 2.0 has no standard
 * attribute for it, so every engine invented its own — all of them are read
 * here (namespace prefixes are already stripped by the parser):
 *
 *   decisionRef="x"                              Camunda 7
 *   <extensionElements><calledDecision decisionId="x"/>   Camunda 8 / Zeebe
 *   calledDecision="x" / calledElement="x"       hand-written models
 *
 * The platform contract is the same as for callActivity: the value names the
 * DECISION FILE STEM, so the link resolves against the repo's .dmn files.
 *
 * Exported as THE spelling list: the validator's link-integrity check must
 * read exactly what the platform follows, or a spelling becomes a link that
 * get_process reports and no check ever verifies (that drift shipped once).
 */
export function decisionRefOf(task: Record<string, any>): string | undefined {
  const called = task.extensionElements?.calledDecision;
  const fromExtension = asArray(called as Record<string, string>[])[0]?.["@_decisionId"];
  const ref =
    task["@_decisionRef"] ?? fromExtension ?? task["@_calledDecision"] ?? task["@_calledElement"] ?? undefined;
  const text = ref === undefined || ref === null ? "" : String(ref).trim();
  return text === "" ? undefined : text;
}

/**
 * The process a callActivity calls. Two spellings are read, the way
 * decisionRefOf reads the decision a businessRuleTask names:
 *
 *   calledElement="x"                                     BPMN 2.0, Camunda 7
 *   <extensionElements><calledElement processId="x"/>      Camunda 8 / Zeebe
 *
 * The platform contract is the same for both: the value names the called
 * process's FILE STEM, so a Camunda 8 call whose processId is the process's
 * id and not its file's stem is reported as dangling, never silently left out
 * (review M12). `via` names the Zeebe spelling, so that message can say so.
 * Exported as THE spelling list, for the same reason decisionRefOf is.
 */
export function calledElementOf(node: Record<string, unknown>): { ref: string; via?: string } | undefined {
  const attribute = node["@_calledElement"];
  const attributeText = attribute === undefined || attribute === null ? "" : String(attribute).trim();
  if (attributeText !== "") return { ref: attributeText };
  const extensions = node.extensionElements as Record<string, unknown> | undefined;
  const extension = asArray(extensions?.calledElement as Record<string, unknown>[] | undefined)[0];
  const processId = extension?.["@_processId"];
  const text = processId === undefined || processId === null ? "" : String(processId).trim();
  return text === "" ? undefined : { ref: text, via: ZEEBE_CALLED_ELEMENT };
}

/** how a Camunda 8 callActivity names the process it calls */
export const ZEEBE_CALLED_ELEMENT = "zeebe:calledElement processId";

// ── the ONE BPMN walk ────────────────────────────────────────────────────────
// readBpmn serves BOTH consumers of the tree: extractBpmn (the flat
// ModelGraph) and the validator's checkBpmnXml (per-container structure,
// DI-required ids). One set of node RECORDS, two views: the flat arrays keep
// the exact extraction order (tag-grouped first-occurrence order with
// recursion inline at the sub-container key — fast-xml-parser groups repeated
// tags, so this is NOT document order), the per-container Maps keep the
// validator's last-wins semantics. diRequired is filled INLINE during the
// walk — the DI-error ORDER is wire-visible and interleaves node, flow and
// artifact ids at their tag-key positions.

export interface BpmnModelNode {
  id: string;
  /** element tag, namespace prefix stripped (e.g. "userTask") */
  tag: string;
  name?: string;
  /** boundaryEvent → its host activity */
  attachedTo?: string;
  /** callActivity → the called process (calledElementOf; any tag may carry it) */
  calledElement?: string;
  /** the spelling calledElement was read from, when it is not the attribute (ZEEBE_CALLED_ELEMENT) */
  calledVia?: string;
  /** businessRuleTask → the decision it delegates to (decisionRefOf) */
  decisionRef?: string;
  /** an event's trigger: its event definition tags (messageEventDefinition, …)
   *  and eventDefinitionRef; absent on a none event and every other node */
  eventDefinitions?: string[];
  container: BpmnContainer;
}

export interface BpmnContainer {
  /** for messages: "process P" / "subProcess S" */
  label: string;
  /** the container element's id (parent of its children in ModelGraph.extra) */
  id?: string;
  isSubProcess: boolean;
  triggeredByEvent: boolean;
  /** the SAME record objects as in BpmnModel.nodes — last-wins on duplicate ids */
  nodes: Map<string, BpmnModelNode>;
  flows: Array<{ id: string; from: string; to: string; name?: string }>;
}

export interface BpmnModel {
  /** walk push order: a container first, its children mid-iteration */
  containers: BpmnContainer[];
  /** flat, in extraction order */
  nodes: BpmnModelNode[];
  /** flat sequence flows, in extraction order (a child's flows can precede the parent's) */
  flows: Array<{ id: string; from: string; to: string; name?: string }>;
  /** flow-node + sequenceFlow + DI-artifact ids, inserted inline during the
   *  walk; the validator appends participants and messageFlow ids per
   *  collaboration (their DI requirement is a check-side concern) */
  diRequired: Set<string>;
  /** raw optionals — extractBpmn projects identity, the validator filters truthy */
  lanes: Array<{ id?: string; name?: string; nodeIds: string[]; processIndex: number }>;
  /** the top-level processes, raw optionals in document order */
  processes: Array<{ id?: string; name?: string }>;
  /** grouped per <collaboration> — the validator's per-collab pass order is wire-visible */
  collaborations: Array<{
    pools: Array<{ id?: string; name?: string; processRef?: string }>;
    messageFlows: Array<{ id?: string; from?: string; to?: string; name?: string }>;
  }>;
}

/** parse-tree in (parseXml(raw).definitions), the shared model out */
export function readBpmn(defs: Record<string, any>): BpmnModel {
  const model: BpmnModel = {
    containers: [],
    nodes: [],
    flows: [],
    diRequired: new Set(),
    lanes: [],
    processes: [],
    collaborations: [],
  };

  const walk = (el: Record<string, unknown>, label: string, id: string | undefined, isSubProcess: boolean): void => {
    const container: BpmnContainer = {
      label,
      id,
      isSubProcess,
      triggeredByEvent: String((el as Record<string, string>)["@_triggeredByEvent"]) === "true",
      nodes: new Map(),
      flows: [],
    };
    model.containers.push(container);
    for (const [tag, value] of Object.entries(el)) {
      if (tag.startsWith("@_")) continue;
      if (tag === "sequenceFlow") {
        for (const f of asArray(value as Record<string, string>[])) {
          const flow = {
            id: f["@_id"] ?? "",
            from: f["@_sourceRef"] ?? "",
            to: f["@_targetRef"] ?? "",
            name: f["@_name"],
          };
          container.flows.push(flow);
          model.flows.push(flow);
          if (f["@_id"]) model.diRequired.add(f["@_id"]);
        }
        continue;
      }
      if (BPMN_FLOW_NODE_TAGS.has(tag)) {
        for (const node of asArray(value as Record<string, unknown>[])) {
          const rec = node as Record<string, string>;
          const nodeId = rec["@_id"];
          if (!nodeId) continue;
          const decisionRef = tag === "businessRuleTask" ? decisionRefOf(node as Record<string, any>) : undefined;
          const called = calledElementOf(node);
          const eventDefinitions = Object.keys(rec).filter(
            (key) => key.endsWith("EventDefinition") || key === "eventDefinitionRef",
          );
          const entry: BpmnModelNode = {
            id: nodeId,
            tag,
            name: rec["@_name"],
            ...(rec["@_attachedToRef"] !== undefined ? { attachedTo: rec["@_attachedToRef"] } : {}),
            ...(called ? { calledElement: called.ref, ...(called.via ? { calledVia: called.via } : {}) } : {}),
            ...(decisionRef ? { decisionRef } : {}),
            ...(eventDefinitions.length > 0 ? { eventDefinitions } : {}),
            container,
          };
          model.nodes.push(entry);
          container.nodes.set(nodeId, entry);
          model.diRequired.add(nodeId);
          if (BPMN_SUB_CONTAINER_TAGS.has(tag)) {
            walk(node as Record<string, unknown>, `${tag} ${nodeId}`, nodeId, true);
          }
        }
        continue;
      }
      if (BPMN_DI_ARTIFACT_TAGS.has(tag)) {
        for (const node of asArray(value as Record<string, string>[])) {
          if (node["@_id"]) model.diRequired.add(node["@_id"]);
        }
      }
    }
  };

  let processIndex = 0;
  for (const proc of asArray(defs.process as Record<string, unknown>[])) {
    const rec = proc as Record<string, any>;
    const pid = rec["@_id"] as string | undefined;
    model.processes.push({ id: pid, name: rec["@_name"] as string | undefined });
    walk(proc as Record<string, unknown>, `process ${pid ?? "(anonymous)"}`, pid, false);
    for (const lane of asArray(rec.laneSet?.lane)) {
      model.lanes.push({
        id: lane["@_id"],
        name: lane["@_name"],
        nodeIds: asArray(lane.flowNodeRef as string[]).map(String),
        processIndex,
      });
    }
    processIndex++;
  }
  for (const collab of asArray(defs.collaboration as Record<string, unknown>[])) {
    const rec = collab as Record<string, any>;
    model.collaborations.push({
      pools: asArray(rec.participant as Record<string, string>[]).map((pl) => ({
        id: pl["@_id"],
        name: pl["@_name"],
        processRef: pl["@_processRef"],
      })),
      messageFlows: asArray(rec.messageFlow as Record<string, string>[]).map((mf) => ({
        id: mf["@_id"],
        from: mf["@_sourceRef"],
        to: mf["@_targetRef"],
        name: mf["@_name"],
      })),
    });
  }
  return model;
}

function extractBpmn(raw: string): ModelGraph {
  const model = readBpmn(parseXml(raw).definitions ?? {});
  const nodes: ModelNode[] = model.nodes.map((n) => ({
    id: n.id,
    type: n.tag,
    name: n.name,
    extra: {
      ...(n.container.isSubProcess && n.container.id ? { parent: n.container.id } : {}),
      ...(n.calledElement ? { calledElement: n.calledElement } : {}),
      ...(n.calledVia ? { calledVia: n.calledVia } : {}),
      ...(n.attachedTo ? { attachedTo: n.attachedTo } : {}),
      ...(n.decisionRef ? { decisionRef: n.decisionRef } : {}),
    },
  }));
  const edges: ModelEdge[] = model.flows.map((f) => ({
    id: f.id,
    from: f.from,
    to: f.to,
    kind: "sequenceFlow",
    name: f.name,
  }));
  for (const collab of model.collaborations) {
    for (const mf of collab.messageFlows) {
      edges.push({ id: mf.id ?? "", from: mf.from ?? "", to: mf.to ?? "", kind: "messageFlow", name: mf.name });
    }
  }
  const lanes = model.lanes.map((l) => ({ id: l.id, name: l.name, nodeIds: l.nodeIds }));
  const pools = model.collaborations.flatMap((c) =>
    c.pools.map((pl) => ({ id: pl.id ?? "", name: pl.name ?? "", processRef: pl.processRef ?? "" })),
  );
  const processes = model.processes.map((p) => ({ id: p.id, name: p.name }));
  return { notation: "bpmn", nodes, edges, meta: { lanes, pools, processes } };
}

/**
 * A tag's text content as a STRING. Every DMN entry is FEEL SOURCE TEXT, so
 * the DMN parse (dmnXml) keeps tag values as written: a rule entry `1` stays
 * the literal "1", `0x10` stays "0x10". Empty and self-closing tags collapse
 * to "" (an empty entry means "any" in DMN).
 */
function textOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return textOf((value as Record<string, unknown>)["#text"]);
  return String(value);
}

/**
 * The target of an informationRequirement — requiredInput/requiredDecision,
 * in that lookup order. THE spelling pair (it was byte-identical in the
 * validator, the decisionRefOf duplication class): `local` means same-file
 * ("#id"); a namespace-qualified href ("other.dmn#id") is NOT local — the
 * validator's dangling check skips it, and extractDmn currently passes it
 * through verbatim (known inconsistency vs analyze_decision, tracked in #86).
 */
export function requirementHref(req: Record<string, any>): { href: string; local: boolean } | undefined {
  const href: string | undefined = req.requiredInput?.["@_href"] ?? req.requiredDecision?.["@_href"];
  if (href === undefined) return undefined;
  return { href, local: href.startsWith("#") };
}

/** what a requirement of each kind names the element it requires by, in lookup order */
const REQUIRED_BY_KIND = {
  knowledgeRequirement: ["requiredKnowledge"],
  authorityRequirement: ["requiredDecision", "requiredInput", "requiredAuthority"],
} as const;

/** the href a knowledge or an authority requirement names, as requirementHref reads an information requirement's */
function requiredHref(req: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const href = (req[key] as Record<string, unknown> | undefined)?.["@_href"];
    if (typeof href === "string") return href;
  }
  return undefined;
}

/** the mark of a requirement the file names no id for: the graph names it by
 *  its place (req-<n>), an id no client or tool can find in the document, so
 *  what publishes ids to others (the Live Host's agent presence) leaves it out */
const placeId = (id: unknown): { placeId?: true } => (typeof id === "string" && id !== "" ? {} : { placeId: true });

/** an element's text attribute, "" when it has none */
const attributeOf = (element: Record<string, unknown>, name: string): string => {
  const value = element[`@_${name}`];
  return typeof value === "string" ? value : "";
};

/** every element the DMNDI draws a shape or an edge for, by the dmnElementRef it names (as the validator reads it) */
function drawnDmnRefs(di: unknown): Set<string> {
  const drawn = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "DMNShape" || key === "DMNEdge") {
        for (const element of asArray(child as Record<string, unknown> | Record<string, unknown>[])) {
          const ref = element?.["@_dmnElementRef"];
          if (typeof ref === "string" && ref !== "") drawn.add(ref);
        }
      }
      visit(child);
    }
  };
  visit(di);
  return drawn;
}

/**
 * DMN: the requirements graph (DRD) and every decision's logic. Nodes are the
 * decisions (with their full decision-table logic), the input data, the
 * knowledge sources and the business knowledge models; edges the information,
 * knowledge and authority requirements between them, each from the element
 * required to the one that requires it. The table detail rides in node.extra:
 * deriveDecision (derive.ts) turns it into the decision view, and the
 * simulator (@designiq/decisions) into its evaluation model, so this is the
 * ONE DMN parser on the server side. Both read information requirements only.
 *
 * Every node and requirement says whether the diagram draws it (`drawn`, a
 * DMNShape or DMNEdge naming it) and meta whether the file has a diagram at
 * all (`diagram`): dmn-js draws only what its DMNDI names. A decision
 * variable, an input column and an output column without a typeRef read as
 * "string" (what the simulation compares them as); `typeRefDeclared` says
 * whether the file declares the type, as an absent typeRef declares none.
 *
 * A decision, a rule, an input or an output column, an InputData, a
 * knowledge source or a business knowledge model without an id reads as one
 * whose id is empty, as one with `id=""` does: the parse is untyped, and a
 * decision's missing id, passed on as undefined, crashed every reader of the
 * view that takes it for a string (the decision analysis, a test run). No id
 * is made up for one: the validator reports a decision without an id
 * (`dmn/structure`), and the `Rule_2` or `Input_1` such an element was given
 * named one the file does not have, or another one of that id. A decision
 * without a variable, a name or an id binds its result to no name ("", where
 * it read "undefined").
 */
function extractDmn(raw: string): ModelGraph {
  // the tree parseXml gives, of the DMN parse
  const defs = (dmnXml.parse(raw) as ReturnType<typeof parseXml>).definitions ?? {};
  const drawnRefs = drawnDmnRefs(defs.DMNDI);
  const drawn = (id: unknown): boolean => typeof id === "string" && drawnRefs.has(id);
  const nodes: ModelNode[] = [];
  const edges: ModelEdge[] = [];
  for (const input of asArray(defs.inputData as Record<string, any>[])) {
    nodes.push({
      id: input["@_id"] ?? "",
      type: "inputData",
      name: input["@_name"] ?? "",
      extra: {
        // the DRD binds an input's value to its variable name; the InputData
        // name is only the label when a <variable> declares its own
        variable: input.variable?.["@_name"] ?? input["@_name"] ?? "",
        // no typeRef declares no type: DMN's "Any", the type dmn-js gives a
        // new InputData. A simulation takes the type of the value it is given
        // (@designiq/decisions), never a string by default (review M10)
        typeRef: input.variable?.["@_typeRef"] ?? "Any",
        drawn: drawn(input["@_id"]),
      },
    });
  }
  const decisions = asArray(defs.decision as Record<string, any>[]);
  for (const decision of decisions) {
    const table = decision.decisionTable;
    const literal = decision.literalExpression;
    const id = attributeOf(decision, "id");
    nodes.push({
      id,
      type: "decision",
      name: decision["@_name"],
      extra: {
        // downstream decisions reference THIS name, not the decision id
        variable: decision.variable?.["@_name"] ?? decision["@_name"] ?? id,
        typeRef: decision.variable?.["@_typeRef"] ?? "string",
        typeRefDeclared: decision.variable?.["@_typeRef"] !== undefined,
        drawn: drawn(id),
        ...(table
          ? {
              kind: "decisionTable",
              hitPolicy: table["@_hitPolicy"] ?? "UNIQUE",
              ...(table["@_aggregation"] ? { aggregation: table["@_aggregation"] } : {}),
              inputs: asArray(table.input as Record<string, any>[]).map((i) => ({
                id: attributeOf(i, "id"),
                label: i["@_label"] ?? textOf(i.inputExpression?.text),
                expression: textOf(i.inputExpression?.text),
                typeRef: i.inputExpression?.["@_typeRef"] ?? "string",
                typeRefDeclared: i.inputExpression?.["@_typeRef"] !== undefined,
                inputValues: splitFeelList(textOf(i.inputValues?.text)),
              })),
              outputs: asArray(table.output as Record<string, any>[]).map((o) => ({
                id: attributeOf(o, "id"),
                name: o["@_name"] ?? o["@_label"] ?? "",
                label: o["@_label"] ?? o["@_name"] ?? "",
                typeRef: o["@_typeRef"] ?? "string",
                typeRefDeclared: o["@_typeRef"] !== undefined,
                outputValues: splitFeelList(textOf(o.outputValues?.text)),
              })),
              rules: asArray(table.rule as Record<string, any>[]).map((r) => ({
                id: attributeOf(r, "id"),
                description: textOf(r.description) || undefined,
                inputEntries: asArray(r.inputEntry as Record<string, any>[]).map((e) => textOf(e.text)),
                outputEntries: asArray(r.outputEntry as Record<string, any>[]).map((e) => textOf(e.text)),
              })),
            }
          : literal
            ? { kind: "literalExpression", expression: textOf(literal.text) }
            : { kind: "none" }),
      },
    });
    for (const req of asArray(decision.informationRequirement as Record<string, any>[])) {
      const target = requirementHref(req);
      if (target && target.href) {
        edges.push({
          id: req["@_id"] ?? `req-${edges.length}`,
          from: target.href.replace(/^#/, ""),
          to: id,
          kind: "informationRequirement",
          extra: { drawn: drawn(req["@_id"]), ...placeId(req["@_id"]) },
        });
      }
    }
  }
  // after the decisions and their information requirements, so a file
  // without these keeps its nodes, edges and fallback ids as they were
  const sources = asArray(defs.knowledgeSource as Record<string, unknown>[]);
  const models = asArray(defs.businessKnowledgeModel as Record<string, unknown>[]);
  for (const [type, elements] of [
    ["knowledgeSource", sources],
    ["businessKnowledgeModel", models],
  ] as const) {
    for (const element of elements) {
      const id = attributeOf(element, "id");
      nodes.push({ id, type, name: attributeOf(element, "name"), extra: { drawn: drawn(id) } });
    }
  }
  for (const element of [...(decisions as Record<string, unknown>[]), ...sources, ...models]) {
    for (const kind of ["knowledgeRequirement", "authorityRequirement"] as const) {
      for (const req of asArray(element[kind] as Record<string, unknown>[])) {
        const href = requiredHref(req, REQUIRED_BY_KIND[kind]);
        if (!href) continue;
        const id = attributeOf(req, "id");
        edges.push({
          id: id || `req-${edges.length}`,
          from: href.replace(/^#/, ""),
          to: attributeOf(element, "id"),
          kind,
          extra: { drawn: drawn(id), ...placeId(id) },
        });
      }
    }
  }
  return {
    notation: "dmn",
    nodes,
    edges,
    meta: {
      name: defs["@_name"] ?? null,
      namespace: defs["@_namespace"] ?? null,
      // the validator's measure: a file whose DMNDI names no element draws nothing (dmn/di)
      diagram: drawnRefs.size > 0,
    },
  };
}

/**
 * `"a","b"` (a DMN inputValues/outputValues list) → the raw FEEL items. Split
 * at the commas between the items only: a comma in a string literal
 * (`"reject, block"`, a FEEL string escapes its quote as `\"`) or inside
 * brackets (`not("a", "b")`, a list) is part of its item (review L23). A
 * range closes with any of its brackets (`[1..5[`, `]1..5]`, `(1..5]`), so
 * the brackets are paired as FEEL pairs them: once `..` is read in a bracket,
 * the next `]`, `)` or `[` at its depth closes it.
 */
export function splitFeelList(raw: string): string[] {
  const items: string[] = [];
  /** the open brackets, each true once it turned out to open a range */
  const open: boolean[] = [];
  let inString = false;
  let start = 0;
  for (let at = 0; at < raw.length; at++) {
    const char = raw[at];
    if (inString) {
      if (char === "\\") at++;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "." && raw[at + 1] === "." && open.length > 0) {
      open[open.length - 1] = true;
      at++;
    } else if (open[open.length - 1] === true && (char === "]" || char === ")" || char === "[")) open.pop();
    else if (char === "(" || char === "[" || char === "{") open.push(false);
    else if (char === ")" || char === "]" || char === "}") {
      // a `]` with nothing open starts a range open at its start (`]1..5]`)
      if (open.length > 0) open.pop();
      else if (char === "]") open.push(false);
    } else if (char === "," && open.length === 0) {
      items.push(raw.slice(start, at));
      start = at + 1;
    }
  }
  items.push(raw.slice(start));
  return items.map((s) => s.trim()).filter((s) => s.length > 0);
}

// ── the OWM text of a Wardley Map (Miragon/modeler-suite, modelers/wardley-maps) ──
// Read with the parser the canvas reads it with (@miragon/wardley-dsl, the
// release @miragon/wardley-renderer pins: test/wardley-dsl-pin.test.ts), so a
// node's id IS the canvas's element id (`cmp_tea`, `anchor_business`): the
// text writes no ids, the parser derives them from the names. The nodes are
// the elements the canvas addresses (todos, deep links, presence): their names
// are unique on a map, so their ids survive edits elsewhere. Notes,
// annotations, regions and drawings repeat their text or kind and take their
// ids from the line order, so they are left out. A link between elements is
// an edge, a dependency (`A -> B`) or a flow (`A +> B`).

const WARDLEY_ADDRESSABLE_TYPES: ReadonlySet<string> = new Set([
  "component",
  "anchor",
  "pipeline",
  "submap",
  "accelerator",
]);

// the stage the canvas's evolution grid draws a component in, from the
// schema model's boundaries the renderer reads (test/wardley-dsl-pin.test.ts)
const WARDLEY_STAGES = ["genesis", "custom-built", "product", "commodity"] as const;

function extractWardley(raw: string): ModelGraph {
  const map = parseWardleyDsl(raw);
  const wardleyStage = (evolution: number): string =>
    WARDLEY_STAGES[evolutionStage(evolution, map.config.stageBoundaries)];
  const nodes: ModelNode[] = [];
  for (const element of map.elements) {
    if (!WARDLEY_ADDRESSABLE_TYPES.has(element.elementType)) continue;
    const { visibility, evolution } = element.position;
    nodes.push({
      id: element.id,
      type: element.elementType,
      name: element.label,
      extra:
        element.elementType === "pipeline"
          ? { visibility, evolutionStart: element.evolutionStart, evolutionEnd: element.evolutionEnd }
          : element.elementType === "component"
            ? { visibility, evolution, stage: wardleyStage(evolution) }
            : { visibility, evolution },
    });
  }
  const edges: ModelEdge[] = map.edges.map((link) => ({
    id: link.id,
    from: link.from,
    to: link.to,
    kind: link.edgeType,
    ...(link.label ? { name: link.label } : {}),
  }));
  // the map's `title` line; the parser names a map without one "Untitled Map", which
  // is no title anyone gave it (as a Team Topology without a title has none)
  const title = map.config.title;
  return { notation: "wardley", nodes, edges, meta: { title: title && title !== DEFAULT_MAP_TITLE ? title : null } };
}

// ── the .tt document (Miragon/modeler-suite, modelers/team-topologies) ───────
// `{ version, title, nodes, interactions, flows, annotations }`
// (@miragon/team-topologies-schema-model TtDocument). A team is a node; an
// interaction is a shape of its own, placed between the teams it connects,
// with a `mode` (collaboration, x-as-a-service, facilitating) and no
// endpoints: the relation is spatial, so it is a node too, never an edge. A
// version 1 file's interactions without geometry (its edges) are dropped,
// like the schema model's migrate() drops them. In any other file, one
// without a version included, the schema model refuses such an interaction
// instead, so it stays in the view of the file the validator names it in.
// The teams an interaction connects are read from where it sits
// (team-topology.ts): `between` names the two it is seated on, or lies in the
// gap between, and `provider` the lower one of an x-as-a-service; an
// interaction that resolves to no pair names neither. Still no edge: todos,
// refs and the derived views stay as they are.
// A flow of change and an annotation are placed shapes too: the flow is
// named by its label, the annotation by its text, like an Event Storming
// note. An annotation's `attachedTo` survives only when it names a team,
// interaction or flow of the graph: the renderer's importer drops any other
// connector, so the canvas shows the note unattached. A label, text or title
// that is no string, or an empty one, names nothing.

const TT_EDGE_INTERACTIONS_VERSION = 1;

function extractTeamTopology(raw: string): ModelGraph {
  const data = JSON.parse(raw) as {
    version?: unknown;
    title?: unknown;
    nodes?: unknown;
    interactions?: unknown;
    flows?: unknown;
    annotations?: unknown;
  };
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  const objects = (v: unknown) => list(v).filter((i) => i !== null && typeof i === "object");
  const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const teams: ModelNode[] = list(data.nodes).map((n) => ({
    id: n.id,
    type: n.type ?? "team",
    name: n.label ?? n.name,
    extra: n.description ? { description: n.description } : undefined,
  }));
  const placed = (i: object): boolean => "position" in i && "size" in i;
  const ends = new Map(interactionEnds(data).map((e) => [e.index, e]));
  const interactions: ModelNode[] = list(data.interactions).flatMap((i, index) => {
    if (i === null || typeof i !== "object") return [];
    if (data.version === TT_EDGE_INTERACTIONS_VERSION && !placed(i)) return [];
    const { between, provider } = ends.get(index) ?? {};
    return [
      {
        id: i.id,
        type: "interaction",
        name: i.label,
        extra: { mode: i.mode, ...(between ? { between: [...between] } : {}), ...(provider ? { provider } : {}) },
      },
    ];
  });
  const flows: ModelNode[] = objects(data.flows).map((f) => ({ id: f.id, type: "flow", name: text(f.label) }));
  const attachable = new Set([...teams, ...interactions, ...flows].map((n) => n.id));
  const annotations: ModelNode[] = objects(data.annotations).map((a) => ({
    id: a.id,
    type: "annotation",
    name: text(a.text),
    extra: typeof a.attachedTo === "string" && attachable.has(a.attachedTo) ? { attachedTo: a.attachedTo } : undefined,
  }));
  return {
    notation: "team-topology",
    nodes: [...teams, ...interactions, ...flows, ...annotations],
    edges: [],
    meta: { title: text(data.title) ?? null },
  };
}

// ── the .storm DSL (Miragon/modeler-suite, modelers/event-storming) ──────────
// One statement per line: `title …` / `style …` / `level …` config lines,
// `<kind> <Label> [x, y] (suffixes)` stickies (kinds: event command actor
// aggregate policy readmodel external hotspot), `note <Text> [x, y]`,
// `line [[x, y], …]` freeform drawings and `A -> B; label` arrows that
// reference stickies by NAME or `#id`; `//` and `/* */` comments, cut where
// the DSL cuts them (an apostrophe quotes a marker). Ids mirror the DSL
// parser's allocation (`<prefix>_<slug>`, `_2` on collision, an explicit
// `(id …)` suffix wins unless the board's own ids reserve it) so ModelGraph
// ids equal the renderer's element ids (test/storm-ids.test.ts). Lenient like the DSL itself: an uninterpretable line is
// skipped and an unresolved arrow dropped — the canvas has no such edge.

const STORM_ID_PREFIX: Record<string, string> = {
  event: "event",
  command: "cmd",
  actor: "actor",
  aggregate: "agg",
  policy: "policy",
  readmodel: "read",
  external: "ext",
  hotspot: "hot",
};
/** stickies that can carry a pinned actor/hotspot/note — `(on <Host>)` */
const STORM_HOST_KINDS = new Set(["event", "command", "aggregate", "policy", "readmodel", "external"]);
const STORM_ATTACHABLE_KINDS = new Set(["actor", "hotspot", "note"]);
const STORM_COORDS = /\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/;
const STORM_POINTS = /\[\s*(\[[^[\]]*\](?:\s*,\s*\[[^[\]]*\])+)\s*\]/;

/** ids the canvas keeps for the board itself: an explicit `(id …)` naming one gets a new id */
const STORM_ENGINE_ID = /^(?:event-storming-root$|__implicitroot)/;

/** a line without its `//` comment, which a URL's `://` does not start */
function stormWithoutLineComment(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] === "'") inQuote = !inQuote;
    else if (!inQuote && line[i] === "/" && line[i + 1] === "/" && line[i - 1] !== ":") return line.slice(0, i);
  }
  return line;
}

/**
 * `line` without its block comments outside quotes, each one a space, in one pass;
 * `open`: a comment starts and does not end on this line. Rebuilding the line and
 * searching it again from its start per comment was quadratic on `/**\/` repeated
 * (review of H3).
 */
export function stormStripBlockComments(line: string): { kept: string; open: boolean } {
  let kept = "";
  let from = 0;
  let inQuote = false;
  for (let i = 0; i + 1 < line.length; i++) {
    if (line[i] === "'") {
      inQuote = !inQuote;
      continue;
    }
    if (inQuote || line[i] !== "/" || line[i + 1] !== "*") continue;
    const close = line.indexOf("*/", i + 2);
    if (close < 0) return { kept: kept + line.slice(from, i), open: true };
    kept += `${line.slice(from, i)} `;
    from = close + 2;
    i = close + 1;
  }
  return { kept: kept + line.slice(from), open: false };
}

/** `text` with every parenthesised part a space, as `/\([^)]*\)/g` replaced them, in
 *  one pass: with no `)` after a `(`, no later `(` has one either */
export function stormWithoutParens(text: string): string {
  let out = "";
  let from = 0;
  for (let open = text.indexOf("("); open !== -1; open = text.indexOf("(", from)) {
    const close = text.indexOf(")", open + 1);
    if (close === -1) break;
    out += `${text.slice(from, open)} `;
    from = close + 1;
  }
  return out + text.slice(from);
}

/** the board's lines without their comments, cut the way the DSL cuts them */
function stormCodeLines(raw: string): string[] {
  const lines: string[] = [];
  let inBlockComment = false;
  for (const source of raw.split(/\r?\n/)) {
    let working = source;
    if (inBlockComment) {
      const close = working.indexOf("*/");
      if (close < 0) continue;
      working = working.slice(close + 2);
      inBlockComment = false;
    }
    const { kept, open } = stormStripBlockComments(working);
    if (open) inBlockComment = true;
    lines.push(stormWithoutLineComment(kept).trim());
  }
  return lines;
}

const stormSlug = (label: string): string =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_/, "")
    .replace(/_$/, "") || "x";

/** the `(on <Host>)` / `(id <id>)` / `(color <c>)` suffixes of a sticky line;
 *  `rest` is the text with EVERY parenthesised suffix removed (size/align are
 *  note layout — irrelevant to the graph) */
function stormSuffixes(text: string): { host?: string; id?: string; color?: string; rest: string } {
  let host: string | undefined;
  let rest = text;
  const on = /\(\s*on\s+/i.exec(text);
  if (on) {
    // the DSL reads the host up to the LAST closing paren of the line
    const start = on.index + on[0].length;
    const close = text.lastIndexOf(")");
    if (close >= start && text.slice(start, close).trim()) {
      host = text.slice(start, close).trim();
      rest = `${text.slice(0, on.index)} ${text.slice(close + 1)}`;
    }
  }
  const id = /\(\s*id\s+([A-Za-z0-9_-]+)\s*\)/i.exec(rest)?.[1];
  const color = /\(\s*color\s+(#[0-9a-fA-F]{3,8}|[a-zA-Z][\w-]*)\s*\)/i.exec(rest)?.[1];
  return { host, id, color, rest: stormWithoutParens(rest) };
}

function extractEventStorming(raw: string): ModelGraph {
  const nodes: ModelNode[] = [];
  const edges: ModelEdge[] = [];
  let title: string | null = null;
  let level: string | null = null;
  const used = new Set<string>();
  const nameToId = new Map<string, string>();
  const claim = (id: string | undefined): string | undefined => {
    if (!id || used.has(id) || STORM_ENGINE_ID.test(id)) return undefined;
    used.add(id);
    return id;
  };
  const alloc = (prefix: string, label: string): string => {
    const base = `${prefix}_${stormSlug(label)}`;
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    used.add(id);
    return id;
  };
  const decode = (name: string): string => name.replace(/\\n/g, "\n");
  const arrows: Array<{ from: string; to: string; label?: string }> = [];
  const pins: Array<{ node: ModelNode; host: string }> = [];

  for (const line of stormCodeLines(raw)) {
    if (!line) continue;
    const kw = (/^[A-Za-z][\w-]*/.exec(line)?.[0] ?? "").toLowerCase();
    const after = line.slice(kw.length).trim();
    const semi = line.indexOf(";");
    const core = (semi >= 0 ? line.slice(0, semi) : line).trim();
    const arrowAt = core.indexOf("->");
    // the DSL's own precedence: a coordinate-free `A -> B` line is an arrow
    // whatever its first word — except `title`, which is only an arrow when
    // its left side names a sticky already on the board
    if (arrowAt > 0 && !STORM_COORDS.test(core)) {
      const from = core.slice(0, arrowAt).trim();
      const to = core.slice(arrowAt + 2).trim();
      if (from && to && (kw !== "title" || nameToId.has(decode(from)))) {
        const label = semi >= 0 ? line.slice(semi + 1).trim() : "";
        arrows.push({ from, to, ...(label ? { label } : {}) });
        continue;
      }
    }
    if (kw === "title") {
      title = after;
    } else if (kw === "level") {
      const value = after.toLowerCase();
      if (["big-picture", "process", "design"].includes(value)) level = value;
    } else if (Object.hasOwn(STORM_ID_PREFIX, kw) || kw === "note") {
      const at = STORM_COORDS.exec(after);
      if (!at && after.includes("[")) continue; // malformed coordinates
      const x = at ? Number(at[1]) : 0;
      const y = at ? Number(at[2]) : 0;
      if (Number.isNaN(x) || Number.isNaN(y)) continue;
      // with coordinates the name is everything before them (suffixes come
      // after); without, the suffixes are stripped out of the name
      const name = decode(at ? after.slice(0, at.index).trim() : stormSuffixes(after).rest.trim());
      const { host, id: explicit, color } = stormSuffixes(at ? after.slice(at.index + at[0].length) : after);
      if (kw !== "note" && !name) continue;
      const id = kw === "note" ? alloc("note", name || "note") : (claim(explicit) ?? alloc(STORM_ID_PREFIX[kw]!, name));
      const node: ModelNode = { id, type: kw, name, extra: { x, y, ...(color ? { color } : {}) } };
      nodes.push(node);
      if (kw !== "note" && !nameToId.has(name)) nameToId.set(name, id);
      if (host && STORM_ATTACHABLE_KINDS.has(kw)) pins.push({ node, host });
    } else if (kw === "line") {
      const points = STORM_POINTS.exec(after)?.[1];
      const tuples = points ? [...points.matchAll(/\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/g)] : [];
      if (tuples.length < 2) continue;
      nodes.push({
        id: alloc("draw", "line"),
        type: "drawing",
        extra: { x: Number(tuples[0]![1]), y: Number(tuples[0]![2]), points: tuples.length },
      });
    }
    // anything else (`style`, unknown lines) is passthrough — not graph-shaped
  }

  const resolve = (token: string): ModelNode | undefined => {
    const id = token.startsWith("#") ? token.slice(1) : nameToId.get(decode(token));
    return id === undefined ? undefined : nodes.find((n) => n.id === id);
  };
  for (const { node, host } of pins) {
    const target = resolve(host);
    if (target && STORM_HOST_KINDS.has(target.type)) node.extra = { ...node.extra, attachedTo: target.id };
  }
  let n = 0;
  for (const arrow of arrows) {
    const from = resolve(arrow.from);
    const to = resolve(arrow.to);
    // arrows connect STICKIES — a note or drawing endpoint is no edge
    if (!from || !to || !Object.hasOwn(STORM_ID_PREFIX, from.type) || !Object.hasOwn(STORM_ID_PREFIX, to.type)) {
      continue;
    }
    let id = `arrow_${++n}`;
    while (used.has(id)) id = `arrow_${++n}`;
    edges.push({ id, from: from.id, to: to.id, kind: "arrow", name: arrow.label });
  }
  return { notation: "event-storming", nodes, edges, meta: { title, level } };
}

// ── the .cm.json document (Miragon/modeler-suite, modelers/context-maps) ─────
// One JSON object: `{ version, title, contexts, relationships }`
// (@miragon/context-maps-schema-model CmDocument). A bounded context is a
// box (`label`, `subdomainType` core/supporting/generic, `team`, geometry);
// a relationship is an edge `from` → `to` carrying a context-mapping
// `pattern` — for the asymmetric patterns (customer-supplier,
// upstream-downstream) `from` is upstream and the integration roles
// (`upstreamRoles` OHS/PL, `downstreamRoles` ACL/CF) decorate the ends.
// Ids are the document's own — ModelGraph ids ARE the renderer's element
// ids. Lenient like the schema-model's migrate(): a missing container is
// empty, a context without an id is skipped, an edge without one gets
// `rel-<index>`.

const CM_SUBDOMAIN_TYPES = new Set(["core", "supporting", "generic"]);

function extractContextMap(raw: string): ModelGraph {
  const parsed: unknown = JSON.parse(raw);
  const data = (parsed !== null && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  const contexts = (Array.isArray(data.contexts) ? data.contexts : []) as Array<Record<string, any>>;
  const relationships = (Array.isArray(data.relationships) ? data.relationships : []) as Array<Record<string, any>>;
  const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const roles = (v: unknown): string[] => (Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : []);

  const nodes: ModelNode[] = [];
  for (const c of contexts) {
    if (c === null || typeof c !== "object" || typeof c.id !== "string" || c.id === "") continue;
    const subdomainType = text(c.subdomainType);
    const team = text(c.team);
    const description = text(c.description);
    nodes.push({
      id: c.id,
      // the subdomain classification IS the palette's element kind (the
      // box colour) — a context without one is a plain "context", like a
      // team-topology node without a type is a plain "team"
      type: subdomainType && CM_SUBDOMAIN_TYPES.has(subdomainType) ? subdomainType : "context",
      name: text(c.label),
      extra: {
        ...(team ? { team } : {}),
        ...(description ? { description } : {}),
        x: num(c.position?.x) ?? 0,
        y: num(c.position?.y) ?? 0,
        width: num(c.size?.width) ?? 0,
        height: num(c.size?.height) ?? 0,
      },
    });
  }
  const edges: ModelEdge[] = [];
  for (const [i, r] of relationships.entries()) {
    if (r === null || typeof r !== "object") continue;
    const upstreamRoles = roles(r.upstreamRoles);
    const downstreamRoles = roles(r.downstreamRoles);
    const implementationTechnology = text(r.implementationTechnology);
    const description = text(r.description);
    const extra = {
      ...(upstreamRoles.length > 0 ? { upstreamRoles } : {}),
      ...(downstreamRoles.length > 0 ? { downstreamRoles } : {}),
      ...(implementationTechnology ? { implementationTechnology } : {}),
      ...(description ? { description } : {}),
    };
    edges.push({
      id: text(r.id) ?? `rel-${i}`,
      from: text(r.from) ?? "",
      to: text(r.to) ?? "",
      kind: text(r.pattern) ?? "relationship",
      name: text(r.label),
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    });
  }
  return { notation: "context-map", nodes, edges, meta: { title: text(data.title) ?? null } };
}

// ── the .vc.json document (Miragon/modeler-suite, modelers/value-chain) ──────
// `{ schemaVersion, meta, elements, connections }`
// (@miragon/value-chain-schema-model ValueChainDocument): a `step` or
// `orgUnit` element is labelled by its `name`, the schema has no other label.

function extractValueChain(raw: string): ModelGraph {
  const data = JSON.parse(raw) as { meta?: { name?: unknown }; elements?: any[]; connections?: any[] };
  const name = data.meta?.name;
  return {
    notation: "value-chain",
    meta: { name: typeof name === "string" && name.trim() !== "" ? name : null },
    nodes: (data.elements ?? []).map((el) => ({
      id: el.id,
      type: el.elementType ?? "element",
      name: el.name,
    })),
    edges: (data.connections ?? []).map((c, i) => ({
      id: c.id ?? `conn-${i}`,
      from: c.source,
      to: c.target,
      kind: c.connectionType ?? "connection",
    })),
  };
}

// ── the .board file (@miragon/board-schema-model): JSON lines, one element per line ──
// A node (`kind` node) is a model of the repository shown in place, an image
// (both name their file by its repo-relative `file`), a note (`text`, its
// Markdown) or a group (`text`, its label); an edge (`kind` edge) is an arrow
// from `source` to `target`. The decode is the total one of a listing: a graph
// is read from whatever the file holds, and an element of a kind the board
// does not know is no node and no edge. A model node carries the notation
// and the model id its file names (`extra.notation`, `extra.model`) where the
// file is a model of a registered notation; a group's member its `parent`.

function extractBoard(raw: string): ModelGraph {
  const { elements, meta } = decodeBoard(raw);
  const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
  const nodes: ModelNode[] = [];
  const edges: ModelEdge[] = [];
  for (const id of Object.keys(elements).sort()) {
    const attrs = elements[id] ?? {};
    if (attrs.kind === "node" && typeof attrs.type === "string") {
      const file = text(attrs.file);
      const body = text(attrs.text);
      const parent = text(attrs.parent);
      const notation = attrs.type === "model" && file ? byExtension(file)?.id : undefined;
      // a model or an image is named by its path, a note by its first line, a group by its label
      const name = file ?? body?.split("\n").find((line) => line.trim() !== "");
      const extra = {
        ...(file ? { file } : {}),
        ...(notation && file ? { notation, model: modelStem(file) } : {}),
        ...(body && attrs.type === "text" ? { text: body } : {}),
        ...(parent ? { parent } : {}),
      };
      nodes.push({
        id,
        type: attrs.type,
        ...(name ? { name } : {}),
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      });
    } else if (attrs.kind === "edge" && typeof attrs.source === "string" && typeof attrs.target === "string") {
      const name = text(attrs.label);
      edges.push({ id, from: attrs.source, to: attrs.target, kind: "arrow", ...(name ? { name } : {}) });
    }
  }
  return { notation: "board", meta: { title: text(meta.title) ?? null }, nodes, edges };
}

const EXTRACTORS: Record<string, (raw: string) => ModelGraph> = {
  bpmn: extractBpmn,
  dmn: extractDmn,
  wardley: extractWardley,
  "team-topology": extractTeamTopology,
  "event-storming": extractEventStorming,
  "context-map": extractContextMap,
  "value-chain": extractValueChain,
  board: extractBoard,
};

/** notation id or file path in, ModelGraph out; undefined = no extractor registered */
export function extractModelGraph(notationOrPath: string, raw: string): ModelGraph | undefined {
  const notation: NotationDescriptor | undefined = byId(notationOrPath) ?? byExtension(notationOrPath);
  const extractor = notation && EXTRACTORS[notation.id];
  return extractor ? extractor(raw) : undefined;
}
