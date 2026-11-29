/**
 * Deterministic validation of a content repository (the slim contract).
 *
 * A content repo is a root `designiq.yml` naming the folder its BPMN processes
 * live in (@designiq/notations/content); a process IS a `.bpmn` file there. This
 * checks the mechanical invariants that make each model trustworthy and
 * editable: well-formed XML, sound BPMN flow structure, and a COMPLETE BPMNDI
 * section (every flow node has a shape — Hard Rule 2, or the visual editor
 * breaks). It also cross-checks callActivity → calledElement against the other
 * processes in the repo. Nothing else about the layout is assumed. Every other
 * notation gets its own check through checkModel: the schema model of a
 * Miragon JSON notation, the strict reader of a board (its codec's check),
 * the parse baseline of the rest.
 *
 * Library use:  import { checkBpmnXml } from "@miragon/design-iq-validator" — a PURE function
 * over a single BPMN XML string (no filesystem, no process.exit). The CLI lives
 * in src/cli.ts (a dedicated entry, so importing this module never runs it).
 */
import { readFileSync } from "node:fs";
import { posix, relative, resolve } from "node:path";

import { byExtension, byId, movedModelPath } from "@designiq/notations";
import { kindOf } from "@designiq/notations/bpmn-kinds";
import { cliRoot, notContentRepoError } from "@designiq/notations/cli";
import { docCodecFor } from "@designiq/notations/codecs";
import {
  asArray,
  extractModelGraph,
  parseXml,
  parseXmlQualified,
  readBpmn,
  requirementHref,
  XMLValidator,
} from "@designiq/notations/extract";
import { markdownFences } from "@designiq/notations/markdown";
import { mermaidHeader } from "@designiq/notations/mermaid";
import { hasRefs, type ModelRef, refsOf } from "@designiq/notations/refs";
import {
  parseDocumentText as parseContextMap,
  validateDocument as contextMapRules,
} from "@miragon/context-maps-schema-model";
import { parseDocument as parseTeamTopology } from "@miragon/team-topologies-schema-model";
import { documentIssues as valueChainIssues } from "@miragon/value-chain-schema-model";

export type Severity = "ERROR" | "WARN";
export interface Finding {
  severity: Severity;
  /** stable rule family id, e.g. "bpmn/flow", "dmn/di", "refs/dangling" —
   *  the hook for per-repo severity config (epic #118) */
  ruleId: string;
  /** the file/label the finding is about (checkBpmnXml uses opts.file, else "<bpmn>") */
  file: string;
  message: string;
}

/** collect DI element refs from every <keys> element anywhere under root —
 *  recursive, so drilldown planes of collapsed sub-processes are included; the
 *  descent is deliberately unconditional (it also enters matched shape records).
 *  One walk for BPMNDI and DMNDI (they differ only in key pair and attribute). */
function collectDiRefs(root: unknown, keys: readonly string[], attr: string): Set<string> {
  const di = new Set<string>();
  (function collect(v: unknown): void {
    if (Array.isArray(v)) {
      v.forEach(collect);
      return;
    }
    if (v === null || typeof v !== "object") return;
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if (keys.includes(k)) {
        for (const s of asArray(child as Record<string, string> | Record<string, string>[])) {
          if (s[attr]) di.add(s[attr]);
        }
      }
      collect(child);
    }
  })(root);
  return di;
}

/** the OMG specifications' namespaces (BPMN, DMN, their DI, DC and DI): the
 *  elements whose ids bpmn-js and dmn-js keep in ONE id space per file. An
 *  extension's own `id` (a Camunda form field) is no id of theirs */
const isSpecNamespace = (uri: string | undefined): boolean =>
  uri !== undefined && /^https?:\/\/www\.omg\.org\/spec\//.test(uri);

/** the shapes of BPMNDI and DMNDI: each needs its bounds */
const SHAPES = new Set(["BPMNShape", "DMNShape"]);

/** what the names of an XML file's elements and attributes tell (xmlFacts) */
interface XmlFacts {
  /** prefixes a tag or an attribute uses without a declaration in scope */
  undeclared: Set<string>;
  /** id → the local names of the specification's elements that carry it, in document order */
  ids: Map<string, string[]>;
  /** the shapes without dc:Bounds: their local name, id and the element they draw */
  unbounded: Array<{ shape: string; id?: string; draws?: string }>;
}

const prefixOf = (name: string): string | undefined => {
  const at = name.indexOf(":");
  return at < 0 ? undefined : name.slice(0, at);
};
const localOf = (name: string): string => name.slice(name.indexOf(":") + 1);
const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;

/**
 * One walk over the parsed tree with every name as written: comments and
 * processing instructions are not in it, and CDATA and text are only text,
 * so a payload example in a documentation (`<inv:Invoice inv:id="1"/>`), an
 * element commented out or an escaped one in a text never counts (review
 * M13). A namespace declaration counts where it is in scope: on the element
 * and below it.
 */
function xmlFacts(raw: string): XmlFacts {
  const facts: XmlFacts = { undeclared: new Set(), ids: new Map(), unbounded: [] };
  const visit = (name: string, node: unknown, scope: ReadonlyMap<string, string>): void => {
    // an element given as its text alone has no attributes and no children
    const fields =
      node !== null && typeof node === "object" && !Array.isArray(node) ? (node as Record<string, unknown>) : {};
    const keys = Object.keys(fields);
    let inScope = scope;
    for (const key of keys) {
      if (key === "@_xmlns") inScope = new Map(inScope).set("", String(fields[key]));
      else if (key.startsWith("@_xmlns:"))
        inScope = new Map(inScope).set(key.slice("@_xmlns:".length), String(fields[key]));
    }
    const use = (prefix: string | undefined): void => {
      if (prefix !== undefined && prefix !== "xml" && prefix !== "xmlns" && !inScope.has(prefix)) {
        facts.undeclared.add(prefix);
      }
    };
    use(prefixOf(name));
    for (const key of keys) if (key.startsWith("@_")) use(prefixOf(key.slice(2)));
    const prefix = prefixOf(name);
    const local = localOf(name);
    if (isSpecNamespace(inScope.get(prefix ?? ""))) {
      const id = text(fields["@_id"]);
      if (id !== undefined) facts.ids.set(id, [...(facts.ids.get(id) ?? []), local]);
      if (SHAPES.has(local) && !keys.some((key) => !key.startsWith("@_") && localOf(key) === "Bounds")) {
        const draws = text(fields["@_bpmnElement"] ?? fields["@_dmnElementRef"]);
        facts.unbounded.push({ shape: name, ...(id !== undefined ? { id } : {}), ...(draws ? { draws } : {}) });
      }
    }
    for (const key of keys) {
      if (key.startsWith("@_") || key === "#text") continue;
      for (const child of asArray(fields[key])) visit(key, child, inScope);
    }
  };
  for (const [key, node] of Object.entries(parseXmlQualified(raw))) {
    if (key.startsWith("?")) continue; // the XML declaration and processing instructions
    for (const root of asArray(node)) visit(key, root, new Map());
  }
  return facts;
}

/**
 * The name-level checks of a BPMN or DMN file (`family`: "bpmn" or "dmn"):
 * fast-xml-parser is not namespace-aware, so every used prefix must be
 * declared; every id of the specification's elements (their DI included:
 * shapes, edges, planes, diagrams, a DMN table's rules, inputs and outputs)
 * stands once in the file, or bpmn-js and dmn-js keep the first and drop the
 * others with the next save (review H17).
 */
function checkXmlNames(facts: XmlFacts, family: "bpmn" | "dmn", err: (ruleId: string, message: string) => void): void {
  for (const prefix of facts.undeclared) {
    err(
      `${family}/xml`,
      `namespace prefix '${prefix}:' is used but never declared (missing xmlns:${prefix}=...) — strict XML parsers reject this`,
    );
  }
  for (const [id, elements] of facts.ids) {
    if (elements.length < 2) continue;
    err(
      `${family}/ids`,
      `id '${id}' is used by ${elements.length} elements (${elements.join(", ")}): an id must be unique in the file, ` +
        "or the visual editor keeps the first and drops the others with its next save",
    );
  }
}

/** a shape without dc:Bounds: the canvas cannot draw it, and bpmn-js drops it with its next save */
function checkShapeBounds(
  facts: XmlFacts,
  family: "bpmn" | "dmn",
  err: (ruleId: string, message: string) => void,
): void {
  const canvas = family === "bpmn" ? "the visual editor" : "the DRD";
  for (const { shape, id, draws } of facts.unbounded) {
    err(
      `${family}/di`,
      `${shape}${id ? ` ${id}` : ""}${draws ? ` of ${draws}` : ""} has no dc:Bounds: ${canvas} cannot draw ` +
        `${draws ?? "it"}${family === "bpmn" ? ", and drops the shape with its next save" : ""}`,
    );
  }
}

/**
 * Validate one .bpmn file's XML string (structure + BPMNDI coverage). Pure: no
 * filesystem, no process.exit. When `opts.processIds` is given, also warns on a
 * callActivity whose calledElement is not a process in the repo; `decisionIds`
 * does the same for a businessRuleTask and the repo's .dmn files. Returns the
 * findings and the ids the model references.
 */
export function checkBpmnXml(
  raw: string,
  opts: { file?: string; processIds?: Set<string>; decisionIds?: Set<string> } = {},
): {
  findings: Finding[];
  called: string[];
  decides: string[];
} {
  const file = opts.file ?? "<bpmn>";
  const findings: Finding[] = [];
  const err = (ruleId: string, message: string): void => {
    findings.push({ severity: "ERROR", ruleId, file, message });
  };
  const warn = (ruleId: string, message: string): void => {
    findings.push({ severity: "WARN", ruleId, file, message });
  };

  const wf = XMLValidator.validate(raw);
  if (wf !== true) {
    err("bpmn/xml", `not well-formed XML: ${wf.err.msg}`);
    return { findings, called: [], decides: [] };
  }
  const facts = xmlFacts(raw);
  checkXmlNames(facts, "bpmn", err);

  // #117: sticky extension elements (bpmiq:sticky — legacy-name-ok) are
  // DISCUSSION artifacts — never process content (every checker below ignores
  // extensionElements), but residue worth SURFACING before a release:
  // warn-only, never blocks. The prefix is resolved from the namespace
  // DECLARATION — a foreign tool may have re-bound the sticky URI to another alias.
  // Namespace URI and default prefix are FROZEN identifiers: both are stored
  // in customer .bpmn files and must never follow a product rename.
  const prefix = /xmlns:([A-Za-z_][\w.-]*)="https:\/\/bpmiq\.io\/schema\/1\.0\/bpmiq"/.exec(raw)?.[1] ?? "bpmiq"; // legacy-name-ok: persisted in customer .bpmn files
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stickyCount = raw.match(new RegExp(`<${escaped}:sticky[\\s/>]`, "g"))?.length ?? 0;
  if (stickyCount > 0) {
    // each sticky start tag up to its own `>`, read once: a pattern from every start to
    // `kind=` backtracked quadratically through a comment full of `<prefix:sticky`
    let questions = 0;
    const tag = `<${prefix}:sticky`;
    for (let at = raw.indexOf(tag); at !== -1; at = raw.indexOf(tag, at + tag.length)) {
      if (!/[\s/]/.test(raw[at + tag.length] ?? "")) continue;
      const close = raw.indexOf(">", at);
      if (close === -1) break;
      if (/\bkind="question"/.test(raw.slice(at, close))) questions++;
      at = close - tag.length;
    }
    warn(
      "bpmn/workshop-residue",
      `open discussion: ${stickyCount} ${stickyCount === 1 ? "sticky remains" : "stickies remain"}` +
        (questions > 0 ? ` (${questions} open ${questions === 1 ? "question" : "questions"})` : ""),
    );
  }

  const defs = parseXml(raw).definitions;
  // collaborations have one <bpmn:process> per pool — always treat as a list
  const processes = asArray(defs?.process as Record<string, unknown>[]);
  if (processes.length === 0) {
    err("bpmn/structure", "no <bpmn:process> element");
    return { findings, called: [], decides: [] };
  }

  // the ONE walk (@designiq/notations/extract) — everything below is a pure
  // consumer of the shared model; the validator's byte-identical copy of the
  // traversal is gone
  const model = readBpmn(defs ?? {});
  const diRequired = model.diRequired;
  const topContainers = model.containers.filter((c) => !c.isSubProcess);
  const boundaries = new Map<string, string>();
  for (const n of model.nodes) if (n.tag === "boundaryEvent") boundaries.set(n.id, n.attachedTo ?? "");
  const called = model.nodes.filter((n) => n.tag === "callActivity" && n.calledElement).map((n) => n.calledElement!);
  const decides = model.nodes
    .filter((n) => n.tag === "businessRuleTask" && n.decisionRef)
    .map((n) => ({ id: n.id, ref: n.decisionRef! }));
  const eventSubProcesses = new Set(
    model.containers.filter((c) => c.isSubProcess && c.triggeredByEvent && c.id).map((c) => c.id!),
  );

  /** every flow node of every container (incl. embedded sub-processes) */
  const nodes = new Map<string, string>();
  for (const c of model.containers) for (const [id, n] of c.nodes) nodes.set(id, n.tag);
  // a model holding nothing but one none start event, and no flow at all, is a
  // fresh draft (the blank template of a new model, #183): that start event is
  // no dead end yet. A second flow node anywhere or any flow, and every rule applies
  const [onlyNode, ...otherNodes] = model.nodes;
  const freshDraftStart =
    otherNodes.length === 0 &&
    onlyNode?.tag === "startEvent" &&
    onlyNode.eventDefinitions === undefined &&
    model.flows.length === 0 &&
    model.collaborations.every((collab) => collab.messageFlows.length === 0)
      ? onlyNode.id
      : undefined;

  // structural checks — per container: each pool / embedded sub-process is its own graph
  for (const c of model.containers) {
    // the model keeps flows as a walk-ordered array; the Map preserves the
    // historical last-wins on a duplicate (or missing) flow id
    const flowMap = new Map(c.flows.map((f) => [f.id, [f.from, f.to] as [string, string]]));
    const inc = new Map<string, number>();
    const out = new Map<string, number>();
    for (const [fid, [s, t]] of flowMap) {
      for (const ref of [s, t]) {
        if (!c.nodes.has(ref)) err("bpmn/flow", `sequenceFlow ${fid} references missing node '${ref}' (${c.label})`);
      }
      out.set(s, (out.get(s) ?? 0) + 1);
      inc.set(t, (inc.get(t) ?? 0) + 1);
    }
    if (c.nodes.size === 0) continue; // empty pool / collapsed reference — nothing to check
    const starts = [...c.nodes.values()].filter((n) => n.tag === "startEvent").length;
    if (!c.isSubProcess && starts !== 1)
      err("bpmn/flow", `expected exactly one start event in ${c.label}, found ${starts}`);
    if (c.isSubProcess && !c.triggeredByEvent && starts > 1) err("bpmn/flow", `${c.label} has ${starts} start events`);
    for (const [id, { tag }] of c.nodes) {
      // an event sub-process attaches to its own trigger, not the parent flow —
      // it is legitimately unconnected to the parent's sequence flow
      if (eventSubProcesses.has(id)) continue;
      if (tag === "startEvent" && (inc.get(id) ?? 0) > 0) err("bpmn/flow", `start event ${id} has incoming flows`);
      if (tag === "endEvent" && (out.get(id) ?? 0) > 0) err("bpmn/flow", `end event ${id} has outgoing flows`);
      if (tag !== "startEvent" && tag !== "boundaryEvent" && (inc.get(id) ?? 0) === 0)
        err("bpmn/flow", `${id} is unreachable (no incoming flow, ${c.label})`);
      if (tag !== "endEvent" && id !== freshDraftStart && (out.get(id) ?? 0) === 0)
        err("bpmn/flow", `${id} is a dead end (no outgoing flow, ${c.label})`);
    }
  }
  for (const [b, attached] of boundaries) {
    if (!nodes.has(attached)) err("bpmn/flow", `boundary event ${b} attached to missing '${attached}'`);
  }

  // collaboration: participants need DI, message flows must connect real
  // elements. Participants and messageFlow ids join diRequired HERE, per
  // collaboration, in this order — the DI-error order is wire-visible
  const participantIds = new Set<string>();
  for (const collab of model.collaborations) {
    for (const pl of collab.pools) {
      if (pl.id) {
        participantIds.add(pl.id);
        diRequired.add(pl.id);
      }
    }
    for (const mf of collab.messageFlows) {
      if (mf.id) diRequired.add(mf.id);
      for (const ref of [mf.from, mf.to]) {
        if (ref && !nodes.has(ref) && !participantIds.has(ref)) {
          err("bpmn/flow", `messageFlow ${mf.id} references missing element '${ref}'`);
        }
      }
    }
  }

  // DI coverage — collect bpmnElement refs from all BPMNShape/BPMNEdge anywhere
  // (drilldown planes of collapsed sub-processes included: the walk is recursive)
  const di = collectDiRefs(defs, ["BPMNShape", "BPMNEdge"], "@_bpmnElement");
  for (const id of diRequired) {
    if (!di.has(id)) err("bpmn/di", `${id} has no BPMNDI shape/edge (breaks the visual editor)`);
  }
  checkShapeBounds(facts, "bpmn", err);

  // lanes: if present, every top-level node must be assigned, and lanes render → need DI
  for (let i = 0; i < processes.length; i++) {
    const lanes = model.lanes.filter((l) => l.processIndex === i);
    if (lanes.length === 0) continue;
    const laned = new Set<string>();
    for (const lane of lanes) {
      if (lane.id && !di.has(lane.id)) err("bpmn/di", `lane ${lane.id} has no BPMNDI shape (breaks the visual editor)`);
      for (const ref of lane.nodeIds) laned.add(ref);
    }
    const topContainer = topContainers[i];
    if (topContainer)
      for (const [id, { tag }] of topContainer.nodes) {
        // boundary events belong to their host activity's lane implicitly and
        // are routinely omitted from flowNodeRef by editors — don't flag them
        if (tag === "boundaryEvent") continue;
        if (!laned.has(id)) err("bpmn/lanes", `${id} is not assigned to any lane`);
      }
  }

  // the count runs over the id-deduped union of all containers' nodes — the
  // shared taxonomy makes adHocSubProcess/transaction count like deriveProcess
  // always did (the two classifiers had drifted; stats.steps said 10 while
  // this warning stayed silent)
  const activities = [...nodes.values()].filter((tag) => kindOf(tag) === "activity").length;
  if (activities > 9)
    warn("bpmn/complexity", `${activities} activities — consider extracting a sub-process (7±2 rule)`);

  // link integrity: a callActivity should reference a process that exists in the repo
  if (opts.processIds) {
    for (const ref of called) {
      if (!opts.processIds.has(ref)) {
        warn(
          "refs/dangling",
          `callActivity calls '${ref}', which is not a process in this repo (external or dangling?)`,
        );
      }
    }
  }
  // …and the same for a business rule task and the repo's decisions
  if (opts.decisionIds) {
    for (const { id, ref } of decides) {
      if (!opts.decisionIds.has(ref)) {
        warn(
          "refs/dangling",
          `businessRuleTask ${id} decides '${ref}', which is not a decision in this repo (external or dangling?)`,
        );
      }
    }
  }

  return { findings, called, decides: decides.map((d) => d.ref) };
}

/**
 * Validate one .dmn file's XML string — the MECHANICAL invariants, the same
 * class this module checks for BPMN: well-formed XML, declared namespaces, a
 * decision to speak of, rule rows that line up with the columns, complete
 * DMNDI (Hard Rule 2: no shape, no visual editor) and information
 * requirements that point at elements which exist.
 *
 * Deliberately NOT here: FEEL semantics, hit-policy reachability, dead wiring.
 * Those need the FEEL engine and live in @designiq/decisions (`analyze_decision`),
 * which would drag a browser-side dependency into this CLI.
 */
export function checkDmnXml(raw: string, opts: { file?: string } = {}): { findings: Finding[] } {
  const file = opts.file ?? "<dmn>";
  const findings: Finding[] = [];
  const err = (ruleId: string, message: string): void => {
    findings.push({ severity: "ERROR", ruleId, file, message });
  };
  const warn = (ruleId: string, message: string): void => {
    findings.push({ severity: "WARN", ruleId, file, message });
  };

  const wf = XMLValidator.validate(raw);
  if (wf !== true) {
    err("dmn/xml", `not well-formed XML: ${wf.err.msg}`);
    return { findings };
  }
  const facts = xmlFacts(raw);
  checkXmlNames(facts, "dmn", err);

  const defs = parseXml(raw).definitions;
  const decisions = asArray(defs?.decision as Record<string, any>[]);
  const inputData = asArray(defs?.inputData as Record<string, any>[]);
  if (decisions.length === 0) {
    err("dmn/structure", "no <decision> element");
    return { findings };
  }

  // every id an information requirement may point at
  const known = new Set<string>();
  for (const el of [...decisions, ...inputData]) if (el["@_id"]) known.add(String(el["@_id"]));

  const diRequired = new Set<string>();
  for (const decision of decisions) {
    const id = decision["@_id"] ? String(decision["@_id"]) : "(anonymous)";
    if (!decision["@_id"]) err("dmn/structure", "a <decision> has no id");
    else diRequired.add(id);

    const table = decision.decisionTable;
    if (!table && !decision.literalExpression) {
      warn(
        "dmn/structure",
        `decision ${id} has neither a decisionTable nor a literalExpression — it cannot produce a result`,
      );
    }
    if (table) {
      const inputs = asArray(table.input as Record<string, unknown>[]).length;
      const outputs = asArray(table.output as Record<string, unknown>[]).length;
      if (outputs === 0) err("dmn/structure", `decision ${id} has no output column`);
      for (const rule of asArray(table.rule as Record<string, any>[])) {
        const ruleId = rule["@_id"] ? String(rule["@_id"]) : "(anonymous rule)";
        const given = asArray(rule.inputEntry as unknown[]).length;
        const produced = asArray(rule.outputEntry as unknown[]).length;
        if (given !== inputs)
          err("dmn/rules", `rule ${ruleId} of decision ${id} has ${given} input entries, expected ${inputs}`);
        if (produced !== outputs) {
          err("dmn/rules", `rule ${ruleId} of decision ${id} has ${produced} output entries, expected ${outputs}`);
        }
      }
    }

    for (const req of asArray(decision.informationRequirement as Record<string, any>[])) {
      const r = requirementHref(req);
      if (r === undefined) continue;
      const target = r.href.replace(/^#/, "");
      // an href into another file (namespace-qualified) is out of scope here
      if (r.local && !known.has(target)) {
        err("dmn/requirements", `decision ${id} requires '${target}', which does not exist in this file`);
      }
    }
  }
  for (const input of inputData) if (input["@_id"]) diRequired.add(String(input["@_id"]));

  // DMNDI coverage — collect dmnElementRef from every DMNShape/DMNEdge
  const di = collectDiRefs(defs, ["DMNShape", "DMNEdge"], "@_dmnElementRef");
  // a DMN with no DMNDI at all is a decision table authored outside a modeler —
  // legal and common, so report it ONCE instead of per element
  if (di.size === 0) {
    warn("dmn/di", "no DMNDI section — the DRD opens empty in the visual editor");
  } else {
    for (const id of diRequired) {
      if (!di.has(id)) err("dmn/di", `${id} has no DMNDI shape (breaks the visual editor)`);
    }
  }
  checkShapeBounds(facts, "dmn", err);

  return { findings };
}

/** the Mermaid types the header message names: the common ones, not every one */
const COMMON_MERMAID_TYPES =
  "flowchart, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt, pie, mindmap";

/**
 * Mermaid's own first step (its type detection, @designiq/notations/mermaid
 * mirrors it) for a ```mermaid fence opening on document line `line`: after
 * the front matter, directives and comments, the diagram's first line must
 * start with a diagram type. Light on purpose: the grammar itself needs
 * mermaid and a DOM, which the validator never loads; the Markdown view
 * shows those errors live. The message names the document's line (a Finding
 * has no line of its own).
 */
function mermaidFenceProblem(content: string, line: number): string | undefined {
  const header = mermaidHeader(content);
  if (!header) {
    return `line ${line}: empty Mermaid diagram: the first line must name a diagram type (${COMMON_MERMAID_TYPES}, …)`;
  }
  if (header.diagramType) return undefined;
  const word = header.text.split(/[\s:;]/, 1)[0];
  return `line ${line + header.line}: '${word}' is not a Mermaid diagram type (${COMMON_MERMAID_TYPES}, …)`;
}

/**
 * Baseline parse gate for models WITHOUT a dedicated checker (any registered
 * notation that is not .bpmn/.dmn): a discovered model must at minimum parse
 * per its notation's mediaKind — a broken .tt/.vc.json used to pass
 * validation untouched. Pure: no filesystem, no process.exit. Deliberately
 * mechanical: notation-specific structure checks are the per-notation
 * checkers' (epic #118, step 3; checkSchemaModel runs this gate first).
 */
export function checkModelBaseline(raw: string, opts: { file?: string; notation: string }): Finding[] {
  const file = opts.file ?? `<${opts.notation}>`;
  const findings: Finding[] = [];
  // a STRUCTURED notation's at-rest text is its codec's canonical format
  // (the board's JSON lines), NOT a plain mediaKind document: the mediaKind
  // parse gate would false-positive on every valid file. The text is read as
  // strictly as its canvas reads it back (the codec's check): a line the
  // total decode would skip, a second header or a repeated id is content the
  // next save would drop, an ERROR under `<notation>/parse` ("board/parse")
  if (byId(opts.notation)?.docShape === "structured") {
    const reason = docCodecFor(opts.notation)?.check?.(raw);
    if (reason !== undefined) {
      findings.push({ severity: "ERROR", ruleId: `${opts.notation}/parse`, file, message: reason });
    }
    return findings;
  }
  const err = (message: string): void => {
    findings.push({ severity: "ERROR", ruleId: "baseline/parse", file, message });
  };
  switch (byId(opts.notation)?.mediaKind) {
    case "json":
      try {
        JSON.parse(raw);
      } catch (e) {
        err(`not parseable as JSON: ${(e as Error).message}`);
      }
      break;
    case "xml": {
      const wf = XMLValidator.validate(raw);
      if (wf !== true) err(`not well-formed XML: ${wf.err.msg}`);
      break;
    }
    case "dsl":
      // DSL extractors are lenient by design (unknown lines are ignored) —
      // the gate only catches a parser that throws outright
      try {
        extractModelGraph(opts.notation, raw);
      } catch (e) {
        err(`not parseable: ${(e as Error).message}`);
      }
      break;
    case "markdown":
      // every text parses; a document's diagrams are its ```mermaid fences,
      // and one whose first line names no diagram type draws nothing. A
      // WARN, never an ERROR: a fence may be a deliberate snippet (a syntax
      // example, a zenuml diagram mermaid does not bundle), and must neither
      // fail a repo's CI nor make a save refuse the document
      for (const fence of markdownFences(raw)) {
        const problem = fence.lang === "mermaid" ? mermaidFenceProblem(fence.content, fence.line) : undefined;
        if (problem) findings.push({ severity: "WARN", ruleId: "mermaid/diagram-type", file, message: problem });
      }
      break;
  }
  return findings;
}

/** a schema model's issue location as the canvases print it ("nodes.1.id"),
 *  "(root)" for the document itself */
const issuePath = (path: readonly (string | number)[]): string => path.join(".") || "(root)";

interface SchemaIssue {
  path: readonly (string | number)[];
  message: string;
}

const schemaError =
  (ruleId: string, file: string) =>
  (issue: SchemaIssue): Finding => ({
    severity: "ERROR",
    ruleId,
    file,
    message: `${issuePath(issue.path)}: ${issue.message}`,
  });

function checkTeamTopology(raw: string, file: string): Finding[] {
  const parsed = parseTeamTopology(JSON.parse(raw));
  return parsed.ok ? [] : parsed.issues.map(schemaError("team-topology/schema", file));
}

/**
 * The schema model refuses what the canvas cannot draw (a repeated or
 * reserved id among them), the rest of its strategic-DDD rules are
 * advisory: the canvas opens the map and marks the finding, so a save must
 * not refuse it either.
 */
function checkContextMap(raw: string, file: string): Finding[] {
  const parsed = parseContextMap(raw);
  if (!parsed.ok) {
    return (parsed.issues ?? [{ path: [], message: parsed.error }]).map(schemaError("context-map/schema", file));
  }
  const { errors, warnings } = contextMapRules(parsed.document);
  return [...errors, ...warnings].map((finding): Finding => ({
    severity: "WARN",
    ruleId: "context-map/semantics",
    file,
    message: `${finding.relationshipId === undefined ? "" : `relationship "${finding.relationshipId}": `}${finding.message} (${finding.rule})`,
  }));
}

function checkValueChain(raw: string, file: string): Finding[] {
  return valueChainIssues(JSON.parse(raw)).map(schemaError("value-chain/schema", file));
}

interface SchemaCheck {
  /** the rule a refusal of the schema model is reported under */
  ruleId: string;
  check: (raw: string, file: string) => Finding[];
}

/** each JSON notation's schema model, read the way its canvas reads the file
 *  (a Map, not an object: the notation id may be a caller's free text such
 *  as "constructor") */
const SCHEMA_CHECKS: ReadonlyMap<string, SchemaCheck> = new Map([
  ["team-topology", { ruleId: "team-topology/schema", check: checkTeamTopology }],
  ["context-map", { ruleId: "context-map/schema", check: checkContextMap }],
  ["value-chain", { ruleId: "value-chain/schema", check: checkValueChain }],
]);

/**
 * The schema check of a Miragon JSON notation (Team Topology, Context Map,
 * Value Chain): the file is parsed with the notation's schema model, the
 * same parse its canvas opens it with, so everything the model refuses (a
 * duplicate or reserved id, a coordinate out of range, a newer version) is
 * an ERROR — a save would otherwise land a file the canvas cannot open.
 * Text that is no JSON keeps the baseline's finding, and a notation without
 * a schema model gets the baseline alone. Pure: no filesystem, no
 * process.exit.
 */
export function checkSchemaModel(raw: string, opts: { file?: string; notation: string }): Finding[] {
  const baseline = checkModelBaseline(raw, opts);
  const schema = SCHEMA_CHECKS.get(opts.notation);
  // a structured notation's text is its codec's format, not the schema
  // model's document (the baseline skips it for the same reason)
  if (!schema || baseline.length > 0 || byId(opts.notation)?.docShape === "structured") return baseline;
  const file = opts.file ?? `<${opts.notation}>`;
  try {
    return schema.check(raw, file);
  } catch (error) {
    // a schema model that throws must not end the CLI run or turn a save
    // into a 500; its canvas cannot open that file either
    const reason = error instanceof Error ? error.message : String(error);
    return [{ severity: "ERROR", ruleId: schema.ruleId, file, message: `(root): could not be checked: ${reason}` }];
  }
}

/** what checkModel knows about the surrounding repo */
export interface CheckContext {
  /** repo-relative path — selects the notation AND labels the findings */
  path: string;
  /** explicit notation id — for callers whose `path` is a free-form label
   *  rather than a real file path (e.g. the validate_bpmn tool) */
  notation?: string;
  /** repo-wide model ids per notation id (discoverModels) — enables the
   *  cross-model link warnings (callActivity → process, decisionRef →
   *  decision); absent = link checks are skipped (unless `models` is given,
   *  whose ids then stand in) */
  modelIds?: ReadonlyMap<string, ReadonlySet<string>>;
  /** the repo's listed models (discoverModels): lets a reference that names
   *  its target by path (a board's model node) tell a model that moved to
   *  another folder ("moved to …") from one that is gone */
  models?: ReadonlyArray<{ path: string; notation: string; id: string }>;
  /** the models folder designiq.yml names ("." = the root, as
   *  loadContentConfig normalizes it): a path a reference names outside it
   *  is said to be there, since only the files in it are models */
  modelsFolder?: string;
}

/**
 * THE one check dispatch: the platform check for whatever notation `ctx.path`
 * is — full checkers for BPMN/DMN, the schema model for the Miragon JSON
 * notations, the codec's strict reader for a board (and what it shows that
 * its canvas cannot), the mediaKind baseline for everything else, plus the
 * generic dangling-reference rule for ANY notation with a refs emitter; `undefined`
 * when the path matches no registered notation (the file is not a model;
 * nothing to check) or `ctx.notation` names none (a mistyped id must not
 * pass a file unchecked). Consumed by the CLI (runCli) AND the Live Host's
 * save gate (application/content.ts) so both always agree.
 */
export function checkModel(raw: string, ctx: CheckContext): Finding[] | undefined {
  const notation = ctx.notation ?? byExtension(ctx.path)?.id;
  if (!notation || !byId(notation)) return undefined;
  const base =
    notation === "bpmn"
      ? checkBpmnXml(raw, { file: ctx.path }).findings
      : notation === "dmn"
        ? checkDmnXml(raw, { file: ctx.path }).findings
        : checkSchemaModel(raw, { file: ctx.path, notation });
  // what a board shows that its canvas cannot, on a board its reader takes
  const board = notation === "board" && !base.some((f) => f.severity === "ERROR") ? checkBoardNodes(raw, ctx.path) : [];
  return [...base, ...board, ...checkRefs(notation, raw, ctx)];
}

/**
 * A board shows the repository's models, never another board: the board
 * renderer has no editor for one and draws the node as a file it cannot
 * show. A WARN, as everything else on the board opens and saves; such a
 * node is no "shows" reference either (@designiq/notations/refs).
 */
function checkBoardNodes(raw: string, file: string): Finding[] {
  const graph = extractModelGraph("board", raw);
  return (graph?.nodes ?? [])
    .filter((n) => n.type === "model" && n.extra?.notation === "board")
    .map((n) => ({
      severity: "WARN",
      ruleId: "board/nested-board",
      file,
      message: `board node ${n.id} shows the board '${String(n.extra?.file)}', and a board cannot be shown on a board`,
    }));
}

/** the model ids per notation of a list of models (CheckContext.models) */
function idsOf(models: NonNullable<CheckContext["models"]>): Map<string, Set<string>> {
  const ids = new Map<string, Set<string>>();
  for (const m of models) (ids.get(m.notation) ?? ids.set(m.notation, new Set()).get(m.notation)!).add(m.id);
  return ids;
}

/**
 * The generic dangling-reference rule: every REQUIRED reference the model
 * emits (@designiq/notations/refs) must resolve against the repo-wide ids —
 * ONE rule for every notation, replacing the bespoke processIds/decisionIds
 * plumbing. Skipped without ctx.modelIds or ctx.models (single-file use has
 * no repo view). A reference that names its target by path as well (a
 * board's) is also checked against the models folder (ctx.modelsFolder) and
 * where the model is now (ctx.models).
 */
function checkRefs(notation: string, raw: string, ctx: CheckContext): Finding[] {
  const modelIds = ctx.modelIds ?? (ctx.models ? idsOf(ctx.models) : undefined);
  if (!modelIds || !hasRefs(notation)) return []; // no emitter → skip the extract entirely
  // mirror the xml checkers' early return: no refs verdict on a file whose
  // well-formedness already failed (the lenient parser would still see nodes)
  if (byId(notation)?.mediaKind === "xml" && XMLValidator.validate(raw) !== true) return [];
  // the same for a structured text its strict reader refuses: the total
  // decode would still see the lines it kept
  if (byId(notation)?.docShape === "structured" && docCodecFor(notation)?.check?.(raw) !== undefined) return [];
  let graph;
  try {
    graph = extractModelGraph(notation, raw);
  } catch {
    return []; // unparseable — the notation's own checker already errored
  }
  if (!graph) return [];
  const findings: Finding[] = [];
  for (const ref of refsOf(graph)) {
    if (ref.strength !== "required") continue;
    const resolved = ref.to.notation
      ? (modelIds.get(ref.to.notation)?.has(ref.to.id) ?? false)
      : [...modelIds.values()].some((ids) => ids.has(ref.to.id));
    // a path outside the models folder names no model, even where one of its
    // notation and stem is in the folder: that one is not the file the
    // source names, and nothing moved
    if (!resolved || outsideModelsFolder(ref, ctx)) {
      findings.push({ severity: "WARN", ruleId: "refs/dangling", file: ctx.path, message: danglingMessage(ref, ctx) });
      continue;
    }
    // resolved by id, but named by a path that is no listed model: the model
    // moved (a move keeps the id), and the source still names where it was
    const moved = ref.to.path !== undefined && ctx.models ? movedModelPath(ref.to.path, ctx.models) : undefined;
    if (moved !== undefined) {
      findings.push({
        severity: "WARN",
        ruleId: "refs/stale-path",
        file: ctx.path,
        message: stalePathMessage(ref, moved),
      });
    }
  }
  return findings;
}

/** whether a repo-relative path lies in the models folder, after its `.`
 *  and `..` segments (a path that climbs out of the repo lies nowhere in it) */
function inModelsFolder(path: string, folder: string): boolean {
  const normal = posix.normalize(path);
  if (normal === ".." || normal.startsWith("../") || normal.startsWith("/")) return false;
  return folder === "." || normal.startsWith(`${folder}/`);
}

/** whether a reference names its target by a path outside the models folder */
const outsideModelsFolder = (ref: ModelRef, ctx: CheckContext): boolean =>
  ref.to.path !== undefined && ctx.modelsFolder !== undefined && !inModelsFolder(ref.to.path, ctx.modelsFolder);

/** the source element as the messages name it */
const sourceOf = (ref: ModelRef): string =>
  ref.rel === "shows" && ref.fromElement ? `board node ${ref.fromElement}` : (ref.fromElement ?? "the model");

function stalePathMessage(ref: ModelRef, moved: string): string {
  const verb = ref.rel === "shows" ? "shows" : "names";
  return `${sourceOf(ref)} ${verb} '${ref.to.path}', which moved to '${moved}'`;
}

/** rel-specific wording, pinned to the historical link warnings — the texts
 *  are wire-visible (save results, CLI output) and must not drift */
function danglingMessage(ref: ModelRef, ctx: CheckContext): string {
  // only the files in the models folder are models: one outside it is not
  // missing, it is somewhere the platform does not look
  if (outsideModelsFolder(ref, ctx)) {
    const verb = ref.rel === "shows" ? "shows" : "names";
    return `${sourceOf(ref)} ${verb} '${ref.to.path}', which is outside the models folder '${ctx.modelsFolder}' (only the files there are models of this repo)`;
  }
  if (ref.rel === "shows" && ref.fromElement) {
    return `board node ${ref.fromElement} shows ${ref.to.notation ?? "model"} '${ref.to.id}', which is not a model in this repo (deleted or renamed?)`;
  }
  if (ref.rel === "calls") {
    return `callActivity calls '${ref.to.id}', which is not a process in this repo (external or dangling?)`;
  }
  if (ref.rel === "decides" && ref.fromElement) {
    return `businessRuleTask ${ref.fromElement} decides '${ref.to.id}', which is not a decision in this repo (external or dangling?)`;
  }
  const target = ref.to.notation ? `${ref.to.notation} '${ref.to.id}'` : `'${ref.to.id}'`;
  return `${ref.fromElement ?? "the model"} references ${target}, which does not resolve in this repo (${ref.rel})`;
}

// ── CLI (invoked by src/cli.ts — the dedicated bin entry) ───────────────────────

export async function runCli(): Promise<void> {
  const argv = process.argv.slice(2);
  /** content root: the checkout being validated (defaults to the cwd) */
  const ROOT = cliRoot(argv);
  /** optional single-model filter (a model file stem) */
  const only = argv[0];

  const rel = (p: string): string => (p.startsWith("/") ? relative(ROOT, p) : p);

  const {
    CONTENT_CONFIG_FILE,
    contentConfigConflict,
    legacyContentConfigFile,
    loadContentConfig,
    modelsFolderRefusal,
    scanModels,
  } = await import("@designiq/notations/content");
  const cfg = loadContentConfig(ROOT);
  if (!cfg) {
    console.error(notContentRepoError(ROOT));
    console.error("\n1 error(s), 0 warning(s) — FAIL (0 model(s) checked)");
    process.exit(1);
  }

  const { models, duplicates } = await scanModels(ROOT, cfg);
  const all = models.filter((m) => m.notation === "bpmn");
  const allDecisions = models.filter((m) => m.notation === "dmn");
  const allOthers = models.filter((m) => m.notation !== "bpmn" && m.notation !== "dmn");
  const processes = only ? all.filter((p) => p.id === only) : all;
  const decisions = only ? allDecisions.filter((d) => d.id === only) : allDecisions;
  const others = only ? allOthers.filter((m) => m.id === only) : allOthers;
  if (only && processes.length === 0 && decisions.length === 0 && others.length === 0) {
    const available = models.map((m) => m.id).join(", ") || "(none)";
    console.error(`[ERROR] unknown model '${only}'. Available: ${available}`);
    process.exit(1);
  }

  const modelIds = new Map<string, Set<string>>();
  for (const m of models) (modelIds.get(m.notation) ?? modelIds.set(m.notation, new Set()).get(m.notation)!).add(m.id);
  const findings: Finding[] = [];
  // two contract files naming different folders: this run (and the platform)
  // reads one, a tool that predates its name reads the other and sees other
  // models — a repo-level warning, whatever the single-model filter says
  // a models folder linked out of the checkout or into .git is read by no tool:
  // say so, instead of passing with no model checked
  const folderRefused = modelsFolderRefusal(ROOT, cfg.models);
  if (folderRefused) {
    findings.push({
      severity: "ERROR",
      ruleId: "content/models-folder-link",
      file: cfg.models,
      message: `the models folder ${folderRefused}: designIQ reads no model in it`,
    });
  }
  const conflict = contentConfigConflict(ROOT);
  if (conflict) {
    const show = (folder: string | undefined): string => (folder === undefined ? "no usable folder" : `'${folder}'`);
    findings.push({
      severity: "WARN",
      ruleId: "content/config-conflict",
      file: conflict.used,
      message:
        `names a different models folder than ${conflict.ignored} ` +
        `(${show(conflict.usedFolder)} vs ${show(conflict.ignoredFolder)}) — ${conflict.used} wins; ` +
        `tools that predate ${conflict.used} read only ${conflict.ignored}`,
    });
  }
  // read from the legacy file name alone: still fully valid, but the platform
  // only ever writes the documented name — nudge once, never fail the gate
  const legacy = legacyContentConfigFile(ROOT);
  if (legacy) {
    findings.push({
      severity: "WARN",
      ruleId: "content/legacy-config-name",
      file: legacy,
      message:
        `legacy contract file name — rename it to ${CONTENT_CONFIG_FILE} ` +
        `(git mv ${legacy} ${CONTENT_CONFIG_FILE}); still read`,
    });
  }
  // a second file of a notation and stem a model has is in no listing of
  // designIQ: it opens nowhere, and no link reaches it. An ERROR naming both
  // paths, and the file is checked all the same (review M11)
  const shadowed = only ? duplicates.filter((d) => d.id === only) : duplicates;
  for (const d of shadowed) {
    findings.push({
      severity: "ERROR",
      ruleId: "content/duplicate-id",
      file: d.path,
      message:
        `has the same ${d.notation} id '${d.id}' as ${d.kept} (a model's id is its file name): designIQ lists, ` +
        `opens and links only ${d.kept}. Rename or remove one of them`,
    });
  }
  for (const model of [...processes, ...decisions, ...others, ...shadowed]) {
    const abs = resolve(ROOT, model.path);
    const ctx = { path: rel(abs), modelIds, models, modelsFolder: cfg.models };
    findings.push(...(checkModel(readFileSync(abs, "utf8"), ctx) ?? []));
  }

  for (const f of findings.sort((a, b) => a.file.localeCompare(b.file))) {
    console.log(`[${f.severity}] ${f.file}: ${f.message}`);
  }
  const errorCount = findings.filter((f) => f.severity === "ERROR").length;
  const warnCount = findings.length - errorCount;
  const verdict = errorCount === 0 ? "OK" : "FAIL";
  const checked = [
    `${processes.length} process(es)`,
    ...(decisions.length > 0 ? [`${decisions.length} decision(s)`] : []),
    ...(others.length > 0 ? [`${others.length} other model(s)`] : []),
  ].join(", ");
  console.log(`\n${errorCount} error(s), ${warnCount} warning(s) — ${verdict} (${checked} checked)`);
  process.exit(errorCount === 0 ? 0 : 1);
}
