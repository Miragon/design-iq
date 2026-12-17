/**
 * BPMN (`.bpmn`): well-formed XML, sound flow structure per pool and embedded sub-process, a
 * COMPLETE BPMNDI section (every flow node has a shape, Hard Rule 2, or the visual editor breaks),
 * lanes, what bpmn-js leaves out or draws nowhere, workshop stickies and a process's size. The XML
 * checks it shares with DMN are ../xml.ts's; whether a call or a decision resolves in the repo is
 * the folder's (../folder.ts), unless a caller of checkBpmnXml passes the ids itself.
 */
import { kindOf } from "@designiq/notations/bpmn-kinds";
import { asArray, type BpmnModel, readBpmn } from "@designiq/notations/extract";

import { type Finding, type NotationCheck, shown } from "../finding.ts";
import {
  checkComments,
  checkModdle,
  checkShapeBounds,
  checkXmlNames,
  collectDiRefs,
  readXml,
  text,
  xmlFacts,
} from "../xml.ts";

/** how a check reports a finding of the file: its rule and message */
type Report = (ruleId: string, message: string) => void;

/** a container's label ("process <id>", "subProcess <id>") with its id shown */
function shownLabel(label: string): string {
  const space = label.indexOf(" ");
  return space === -1 ? shown(label) : `${label.slice(0, space + 1)}${shown(label.slice(space + 1))}`;
}

/** every id of an element at or below `node` (the parsed tree) */
function idsIn(node: unknown, out: Set<string>): Set<string> {
  if (node === null || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) idsIn(item, out);
    return out;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "@_id") {
      const id = text(value);
      if (id !== undefined) out.add(id);
    } else if (!key.startsWith("@_")) idsIn(value, out);
  }
  return out;
}

/**
 * The processes the diagram bpmn-js opens (the file's first) shows none of:
 * no participant names it, the plane does not, and it has no lanes (bpmn-js
 * draws a process with lanes outside the pools). Elements outside the pools,
 * as Signavio and Trisotech export them, live there. bpmn-js draws none of
 * them, and every save of a bpmn-js modeler drops their shapes and edges from
 * that diagram: a WARN, not an ERROR, since the canvas cannot show them in the
 * first place and stays editable (review of H17; live-client's xmlLosses lets
 * the same loss pass).
 */
function checkUndrawnProcesses(defs: unknown, warn: Report): void {
  /** the elements a key of a parsed element holds */
  const children = (node: unknown, key: string): Array<Record<string, unknown>> =>
    node !== null && typeof node === "object"
      ? asArray((node as Record<string, unknown>)[key]).filter(
          (child): child is Record<string, unknown> => child !== null && typeof child === "object",
        )
      : [];
  const plane = children(children(defs, "BPMNDiagram")[0], "BPMNPlane")[0];
  const opened = text(plane?.["@_bpmnElement"]);
  if (!plane || opened === undefined) return;
  const processes = children(defs, "process");
  const collaboration = children(defs, "collaboration").find((c) => text(c["@_id"]) === opened);
  // a plane of a sub-process (or of nothing) draws what is in it: no pools to miss
  if (!collaboration && !processes.some((p) => text(p["@_id"]) === opened)) return;
  const shown = new Set<string>([opened]);
  for (const participant of children(collaboration, "participant")) {
    const ref = text(participant["@_processRef"]);
    if (ref !== undefined) shown.add(ref);
  }
  const drawnBy = new Map<string, number>();
  for (const di of [...children(plane, "BPMNShape"), ...children(plane, "BPMNEdge")]) {
    const ref = text(di["@_bpmnElement"]);
    if (ref !== undefined) drawnBy.set(ref, (drawnBy.get(ref) ?? 0) + 1);
  }
  for (const process of processes) {
    const id = text(process["@_id"]);
    // beside the pools, bpmn-js draws a process that has lanes
    if (id === undefined || shown.has(id) || (collaboration && process.laneSet !== undefined)) continue;
    const ids = [...idsIn(process, new Set())].filter((element) => drawnBy.has(element));
    if (ids.length === 0) continue;
    const count = ids.reduce((sum, element) => sum + (drawnBy.get(element) ?? 0), 0);
    const named = `${ids.slice(0, 3).join(", ")}${ids.length > 3 ? ", …" : ""}`;
    const dropped = `${count} ${count === 1 ? "shape or edge" : "shapes and edges"}`;
    warn(
      "bpmn/di",
      collaboration
        ? `no pool of the diagram shows process ${id}: the visual editor draws none of its elements (${named}) ` +
            `and drops their ${dropped} with its next save. Give the process a pool, or move the elements into ` +
            "a pool's process"
        : `the diagram shows process ${opened}, not ${id}: the visual editor draws none of ${id}'s elements ` +
            `(${named}) and drops their ${dropped} with its next save. Move the elements into ${opened}, or give ` +
            "each process a pool",
    );
  }
}

/**
 * #117: sticky extension elements (bpmiq:sticky — legacy-name-ok) are
 * DISCUSSION artifacts — never process content (every other check of a BPMN
 * file ignores extensionElements), but residue worth SURFACING before a
 * release: warn-only, never blocks.
 */
function checkWorkshopResidue(raw: string, warn: Report): void {
  // the prefix is resolved from the namespace DECLARATION — a foreign tool may
  // have re-bound the sticky URI to another alias. Namespace URI and default
  // prefix are FROZEN identifiers: both are stored in customer .bpmn files and
  // must never follow a product rename.
  const prefix = /xmlns:([A-Za-z_][\w.-]*)="https:\/\/bpmiq\.io\/schema\/1\.0\/bpmiq"/.exec(raw)?.[1] ?? "bpmiq"; // legacy-name-ok: persisted in customer .bpmn files
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stickyCount = raw.match(new RegExp(`<${escaped}:sticky[\\s/>]`, "g"))?.length ?? 0;
  if (stickyCount === 0) return;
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

/**
 * The flow of each container (each pool and embedded sub-process is its own graph): its start and
 * end events, the flows that name a node that is not there, the nodes no flow reaches or leaves,
 * and a boundary event attached to nothing. `nodes`: every flow node of every container.
 */
function checkContainerFlows(model: BpmnModel, nodes: ReadonlyMap<string, string>, err: Report): void {
  const boundaries = new Map<string, string>();
  for (const n of model.nodes) if (n.tag === "boundaryEvent") boundaries.set(n.id, n.attachedTo ?? "");
  const eventSubProcesses = new Set(
    model.containers.filter((c) => c.isSubProcess && c.triggeredByEvent && c.id).map((c) => c.id!),
  );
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
    const where = shownLabel(c.label);
    for (const [fid, [s, t]] of flowMap) {
      for (const ref of [s, t]) {
        if (!c.nodes.has(ref)) err("bpmn/flow", `sequenceFlow ${fid} references missing node '${ref}' (${where})`);
      }
      out.set(s, (out.get(s) ?? 0) + 1);
      inc.set(t, (inc.get(t) ?? 0) + 1);
    }
    if (c.nodes.size === 0) continue; // empty pool / collapsed reference — nothing to check
    const starts = [...c.nodes.values()].filter((n) => n.tag === "startEvent").length;
    if (!c.isSubProcess && starts !== 1)
      err("bpmn/flow", `expected exactly one start event in ${where}, found ${starts}`);
    if (c.isSubProcess && !c.triggeredByEvent && starts > 1) err("bpmn/flow", `${where} has ${starts} start events`);
    for (const [id, { tag }] of c.nodes) {
      // an event sub-process attaches to its own trigger, not the parent flow —
      // it is legitimately unconnected to the parent's sequence flow
      if (eventSubProcesses.has(id)) continue;
      if (tag === "startEvent" && (inc.get(id) ?? 0) > 0) err("bpmn/flow", `start event ${id} has incoming flows`);
      if (tag === "endEvent" && (out.get(id) ?? 0) > 0) err("bpmn/flow", `end event ${id} has outgoing flows`);
      if (tag !== "startEvent" && tag !== "boundaryEvent" && (inc.get(id) ?? 0) === 0)
        err("bpmn/flow", `${id} is unreachable (no incoming flow, ${where})`);
      if (tag !== "endEvent" && id !== freshDraftStart && (out.get(id) ?? 0) === 0)
        err("bpmn/flow", `${id} is a dead end (no outgoing flow, ${where})`);
    }
  }
  for (const [b, attached] of boundaries) {
    if (!nodes.has(attached)) err("bpmn/flow", `boundary event ${b} attached to missing '${attached}'`);
  }
}

/**
 * The collaborations: participants need DI, message flows must connect real elements.
 * Participants and messageFlow ids join `model.diRequired` HERE, per collaboration, in this
 * order: the DI-error order is wire-visible.
 */
function checkCollaborations(model: BpmnModel, nodes: ReadonlyMap<string, string>, err: Report): void {
  const diRequired = model.diRequired;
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
}

/** lanes: if a process has any, every top-level node must be assigned, and lanes render, so they need DI */
function checkLanes(model: BpmnModel, processCount: number, di: ReadonlySet<string>, err: Report): void {
  const topContainers = model.containers.filter((c) => !c.isSubProcess);
  for (let i = 0; i < processCount; i++) {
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
}

/**
 * Link integrity, when the caller passes the repo's ids: a callActivity should reference a process
 * that exists in the repo, a business rule task one of its decisions.
 */
function checkLinks(
  called: readonly string[],
  decides: ReadonlyArray<{ id: string; ref: string }>,
  opts: { processIds?: Set<string>; decisionIds?: Set<string> },
  warn: Report,
): void {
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

  const read = readXml(raw, "bpmn", err);
  if (!read) return { findings, called: [], decides: [] };
  const facts = xmlFacts(read.qualified);
  checkXmlNames(facts, "bpmn", err);
  checkModdle(raw, facts, "bpmn", err, warn);
  checkComments(raw, "bpmn", warn);

  checkWorkshopResidue(raw, warn);

  const defs = read.defs;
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
  const called = model.nodes.filter((n) => n.tag === "callActivity" && n.calledElement).map((n) => n.calledElement!);
  const decides = model.nodes
    .filter((n) => n.tag === "businessRuleTask" && n.decisionRef)
    .map((n) => ({ id: n.id, ref: n.decisionRef! }));

  /** every flow node of every container (incl. embedded sub-processes) */
  const nodes = new Map<string, string>();
  for (const c of model.containers) for (const [id, n] of c.nodes) nodes.set(id, n.tag);
  checkContainerFlows(model, nodes, err);
  checkCollaborations(model, nodes, err);

  // DI coverage — collect bpmnElement refs from all BPMNShape/BPMNEdge anywhere
  // (drilldown planes of collapsed sub-processes included: the walk is recursive);
  // what needs DI includes the participants and message flows checkCollaborations added
  const di = collectDiRefs(defs, ["BPMNShape", "BPMNEdge"], "@_bpmnElement");
  for (const id of model.diRequired) {
    if (!di.has(id)) err("bpmn/di", `${id} has no BPMNDI shape/edge (breaks the visual editor)`);
  }
  checkShapeBounds(facts, "bpmn", err);
  checkUndrawnProcesses(defs, warn);
  checkLanes(model, processes.length, di, err);

  // the count runs over the id-deduped union of all containers' nodes — the
  // shared taxonomy makes adHocSubProcess/transaction count like deriveProcess
  // always did (the two classifiers had drifted; stats.steps said 10 while
  // this warning stayed silent)
  const activities = [...nodes.values()].filter((tag) => kindOf(tag) === "activity").length;
  if (activities > 9)
    warn("bpmn/complexity", `${activities} activities — consider extracting a sub-process (7±2 rule)`);

  checkLinks(called, decides, opts, warn);

  return { findings, called, decides: decides.map((d) => d.ref) };
}

/** the BPMN check of a model text (checkBpmnXml without the repo's ids: the folder resolves the references) */
export const checkBpmn: NotationCheck = (raw, file) => checkBpmnXml(raw, { file }).findings;
