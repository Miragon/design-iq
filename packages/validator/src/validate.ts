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
// the reader's declarations travel with this module into every program that checks it (the
// Live Host's, the MCP server's): bpmn-moddle, dmn-moddle and moddle-xml type no main entry
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- an import cannot carry ambient modules
/// <reference path="./moddle.d.ts" />
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, posix, relative, resolve, sep } from "node:path";

import { feelSizeWords, feelTokens, isTooLarge } from "@designiq/decisions/feel-size";
import { byExtension, byId, movedModelPath } from "@designiq/notations";
import { kindOf } from "@designiq/notations/bpmn-kinds";
import { stickyModdle } from "@designiq/notations/bpmn-sticky";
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
import { mermaidHeader, mermaidHeaderWord } from "@designiq/notations/mermaid";
import { hasRefs, type ModelRef, refsOf } from "@designiq/notations/refs";
import { interactionEnds } from "@designiq/notations/team-topology";
import {
  parseDocumentText as parseContextMap,
  validateDocument as contextMapRules,
} from "@miragon/context-maps-schema-model";
import { parseDSLWithDiagnostics as readStormWithDiagnostics } from "@miragon/event-storming-dsl";
import { parseDocument as parseTeamTopology, type TtDocument } from "@miragon/team-topologies-schema-model";
import { documentIssues as valueChainIssues } from "@miragon/value-chain-schema-model";
import { parseDSLWithDiagnostics as readWardleyWithDiagnostics } from "@miragon/wardley-dsl";
import { BpmnModdle } from "bpmn-moddle";
import { DmnModdle } from "dmn-moddle";
import { Reader } from "moddle-xml";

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

/** the readers under bpmn-js (with the sticky extension the editor and the
 *  widget give it) and dmn-js, built once: moddle keeps nothing per parse */
let bpmnReaderModel: object | undefined;
let dmnReaderModel: object | undefined;

/**
 * What the reader under bpmn-js or dmn-js (bpmn-moddle, dmn-moddle) reports
 * reading `raw`: the warnings their import gives. Read synchronously:
 * moddle-xml parses inside its promise's executor, so the warnings are all
 * in the parse's context once fromXML returns (the pinned versions; a reader
 * that parsed later would report no root, and model-integrity.test.ts would
 * fail). undefined when it reads no root of its own (another namespace, a
 * DMN 1.1 or 1.2 file among them: dmn-js 18 migrates none, it refuses such a
 * file as "unsupported DMN 1.x file detected; only DMN 1.3 files can be
 * opened", dmn-js-shared's Manager).
 */
function moddleWarnings(raw: string, family: "bpmn" | "dmn"): Array<{ message: string }> | undefined {
  const model =
    family === "bpmn" ? (bpmnReaderModel ??= BpmnModdle({ sticky: stickyModdle })) : (dmnReaderModel ??= DmnModdle());
  const reader = new Reader({ model, lax: true });
  const root = reader.handler(family === "bpmn" ? "bpmn:Definitions" : "dmn:Definitions");
  // the outcome is read from the handler below; the promise only repeats it
  reader.fromXML(raw, root).catch(() => undefined);
  if (!root.element || !root.context) return undefined;
  return root.context.warnings;
}

/** moddle-xml's report of an element it could not read */
const UNPARSABLE = /^unparsable content ([\s\S]*?) ?detected\n\tline: (\d+)\n\tcolumn: \d+\n\tnested error: ([\s\S]*)$/;

/**
 * What the visual editor cannot read of a BPMN or DMN file (review of H17):
 * bpmn-js and dmn-js import through moddle, which leaves out an element whose
 * id is no XML id it accepts (non-ASCII letters, a leading digit, a space), a
 * second element of an id (a sticky's included: it shares the model's id
 * space), and an element where the schema has none. The canvas cannot show
 * them, and a save from it would drop them: each is an ERROR, and the canvas
 * locks while its text holds one. Text in an element that takes none is
 * dropped without a lock: a WARN. What moddle reads and keeps (an attribute
 * it does not know) or drops without a loss (a reference to nothing) is no
 * finding. A duplicate checkXmlNames named already is not named twice.
 */
function checkModdle(
  raw: string,
  facts: XmlFacts,
  family: "bpmn" | "dmn",
  err: (ruleId: string, message: string) => void,
  warn: (ruleId: string, message: string) => void,
): void {
  // an undeclared prefix is reported already, and moddle reads such a file another way
  if (facts.undeclared.size > 0) return;
  const schema = family === "bpmn" ? "BPMN" : "DMN";
  for (const { message } of moddleWarnings(raw, family) ?? []) {
    const unparsable = UNPARSABLE.exec(message);
    if (!unparsable) continue; // an unknown attribute, an unresolved reference: kept, or nothing lost
    const [, what = "", line = "0", nested = ""] = unparsable;
    const at = `line ${Number(line) + 1}`;
    const tag = what.replace(/\/?>$/, ">");
    const illegal = /^illegal ID <([\s\S]*)>$/.exec(nested);
    const duplicate = /^duplicate ID <([\s\S]*)>$/.exec(nested);
    if (illegal) {
      err(
        `${family}/ids`,
        `id '${illegal[1]}' of ${tag} (${at}) is no id the visual editor reads: an id starts with a letter or ` +
          "'_' and holds only ASCII letters, digits, '_', '-' and '.'. The editor leaves the element out and drops " +
          "it with its next save",
      );
    } else if (duplicate) {
      if ((facts.ids.get(duplicate[1] ?? "")?.length ?? 0) > 1) continue;
      err(
        `${family}/ids`,
        `id '${duplicate[1]}' of ${tag} (${at}) is taken by another element of the file (a sticky shares the ` +
          "model's ids): the visual editor keeps the first and drops the others with its next save",
      );
    } else if (/^unexpected body text/.test(nested)) {
      warn(
        `${family}/schema`,
        `text at ${at} stands in an element that holds no text in the ${schema} schema: the visual editor drops it ` +
          "with its next save",
      );
    } else {
      err(
        `${family}/schema`,
        `${tag} (${at}) stands where the ${schema} schema has no such element (${nested}): the visual editor ` +
          "cannot read it and drops it with its next save",
      );
    }
  }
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
 * and below it. The walk keeps the namespaces in scope in one Map: an element
 * sets its declarations over its ancestors' and puts theirs back after its
 * children, so a declaration costs a set and an undo, never a copy of all in
 * scope (a copy per declaration: 20,000 declarations on the definitions took
 * 18.2 s to check).
 */
function xmlFacts(qualified: Record<string, unknown>): XmlFacts {
  const facts: XmlFacts = { undeclared: new Set(), ids: new Map(), unbounded: [] };
  /** prefix ("" the default namespace) → the namespace in scope at the element visited */
  const inScope = new Map<string, string>();
  const visit = (name: string, node: unknown): void => {
    // an element given as its text alone has no attributes and no children
    const fields =
      node !== null && typeof node === "object" && !Array.isArray(node) ? (node as Record<string, unknown>) : {};
    const keys = Object.keys(fields);
    // what each declaration hid, undone in the reverse order after the children
    const hidden: Array<{ readonly prefix: string; readonly was: string | undefined }> = [];
    for (const key of keys) {
      const prefix = key === "@_xmlns" ? "" : key.startsWith("@_xmlns:") ? key.slice("@_xmlns:".length) : undefined;
      if (prefix === undefined) continue;
      hidden.push({ prefix, was: inScope.get(prefix) });
      inScope.set(prefix, String(fields[key]));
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
      if (id !== undefined) {
        // the list of an id grows in place: a copy per element was the square of the elements that share it
        const carriers = facts.ids.get(id);
        if (carriers === undefined) facts.ids.set(id, [local]);
        else carriers.push(local);
      }
      if (SHAPES.has(local) && !keys.some((key) => !key.startsWith("@_") && localOf(key) === "Bounds")) {
        const draws = text(fields["@_bpmnElement"] ?? fields["@_dmnElementRef"]);
        facts.unbounded.push({ shape: name, ...(id !== undefined ? { id } : {}), ...(draws ? { draws } : {}) });
      }
    }
    for (const key of keys) {
      if (key.startsWith("@_") || key === "#text") continue;
      for (const child of asArray(fields[key])) visit(key, child);
    }
    for (let n = hidden.length - 1; n >= 0; n--) {
      const { prefix, was } = hidden[n]!;
      if (was === undefined) inScope.delete(prefix);
      else inScope.set(prefix, was);
    }
  };
  for (const [key, node] of Object.entries(qualified)) {
    if (key.startsWith("?")) continue; // the XML declaration and processing instructions
    for (const root of asArray(node)) visit(key, root);
  }
  return facts;
}

/** an exception's message, for a finding */
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** an id several findings name is written whole up to this many characters (code points), as the decision analysis does */
const SHOWN_CHARACTERS = 40;

/**
 * `id` as a message that names it next to others writes it: whole up to
 * SHOWN_CHARACTERS, else its first ones and "...". A decision's id of 1,000,000
 * characters, named in each of its 600 rules' findings, made 600 MB of messages
 * from a file of 1.1 MB (issue #576).
 */
function shown(id: string): string {
  const points = Array.from(id.slice(0, 2 * SHOWN_CHARACTERS + 1));
  return points.length <= SHOWN_CHARACTERS ? id : `${points.slice(0, SHOWN_CHARACTERS).join("")}...`;
}

/** a container's label ("process <id>", "subProcess <id>") with its id shown */
function shownLabel(label: string): string {
  const space = label.indexOf(" ");
  return space === -1 ? shown(label) : `${label.slice(0, space + 1)}${shown(label.slice(space + 1))}`;
}

/**
 * The two parses every check of a BPMN or DMN file reads (the names as
 * written for xmlFacts, the namespace-free tree for the rest), or undefined
 * after an ERROR `<family>/xml` that says why there are none. XMLValidator
 * passes texts the parser then refuses: a DOCTYPE declaring an external entity
 * ("External entities are not supported": none is ever resolved, by any
 * reader here) and a comment left open at the end ("Comment is not closed.").
 * Such a file is a finding of its own, never an exception that ends a CLI run
 * before the other files are reported or turns a save into a 500 (review
 * L24, L13).
 */
function readXml(
  raw: string,
  family: "bpmn" | "dmn",
  err: (ruleId: string, message: string) => void,
): { qualified: Record<string, unknown>; defs: ReturnType<typeof parseXml>["definitions"] } | undefined {
  const wf = XMLValidator.validate(raw);
  if (wf !== true) {
    err(`${family}/xml`, `not well-formed XML: ${wf.err.msg}`);
    return undefined;
  }
  try {
    return { qualified: parseXmlQualified(raw), defs: parseXml(raw).definitions };
  } catch (e) {
    const doctype = /<!DOCTYPE/i.test(raw) ? ` (a ${family === "bpmn" ? "BPMN" : "DMN"} model needs no DOCTYPE)` : "";
    err(`${family}/xml`, `the XML cannot be read: ${errorText(e)}${doctype}`);
    return undefined;
  }
}

/** what opens and closes a comment, a CDATA section and a processing instruction */
const SKIPPED_SPANS: ReadonlyArray<readonly [string, string]> = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"],
];

/**
 * The line of each XML comment in `raw`, read past CDATA sections and
 * processing instructions (a `<!--` in one of them is text, no comment).
 * One pass over the text.
 */
function commentLines(raw: string): number[] {
  const lines: number[] = [];
  let line = 1;
  let counted = 0;
  const lineAt = (offset: number): number => {
    for (; counted < offset; counted++) if (raw.charCodeAt(counted) === 10) line++;
    return line;
  };
  let at = raw.indexOf("<");
  while (at !== -1) {
    const span = SKIPPED_SPANS.find(([open]) => raw.startsWith(open, at));
    if (span?.[0] === "<!--") lines.push(lineAt(at));
    const end = span ? raw.indexOf(span[1], at + span[0].length) : at;
    if (end === -1) break;
    at = raw.indexOf("<", end + (span ? span[1].length : 1));
  }
  return lines;
}

/**
 * The comments of a BPMN or DMN file (review L25). bpmn-js and dmn-js read
 * none of them, so the first edit on the canvas writes the file back without
 * them, as every BPMN and DMN modeler does. They are kept nowhere else, since
 * a comment is no part of the model, its place in the text a regenerated file
 * has no counterpart for, and a canvas locked by a comment would let anyone
 * who types one stop everyone's diagram: a WARN that names where they are
 * and where a note survives, in the editor's Problems and in a save's
 * warnings, before the canvas drops them. The loss check of the canvas
 * (live-client's xmlLosses) leaves them out for the same reason.
 */
function checkComments(raw: string, family: "bpmn" | "dmn", warn: (ruleId: string, message: string) => void): void {
  const lines = commentLines(raw);
  if (lines.length === 0) return;
  const where = `${lines.length === 1 ? "line" : "lines"} ${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""}`;
  const keep = family === "bpmn" ? "a documentation or a text annotation" : "a description or a text annotation";
  warn(
    `${family}/comment`,
    `${lines.length === 1 ? "an XML comment" : `${lines.length} XML comments`} (${where}): the visual editor ` +
      `keeps no comment and drops ${lines.length === 1 ? "it" : "them"} with its next save. Keep a note in ${keep} instead`,
  );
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
function checkUndrawnProcesses(defs: unknown, warn: (ruleId: string, message: string) => void): void {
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

  const read = readXml(raw, "bpmn", err);
  if (!read) return { findings, called: [], decides: [] };
  const facts = xmlFacts(read.qualified);
  checkXmlNames(facts, "bpmn", err);
  checkModdle(raw, facts, "bpmn", err, warn);
  checkComments(raw, "bpmn", warn);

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
  checkUndrawnProcesses(defs, warn);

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

/** a FEEL text as the parse holds it: a tag's value, which the parser may have read as a number, or its #text */
function feelText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return feelText((value as Record<string, unknown>)["#text"]);
  return String(value);
}

/** a key of a parsed XML element, or undefined where there is no element */
const childOf = (node: unknown, key: string): unknown =>
  node !== null && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined;

/**
 * dmn/feel-size: each FEEL text of a decision the analysis and the engine hand feelin (an input's expression, a rule's
 * cell, a literal expression) that is too large for it (isTooLarge of @designiq/decisions/feel-size: more than 2,000
 * tokens, brackets nested deeper than 500, or names that alone take more steps of FEEL than a file may), weighed in
 * one pass and never parsed, a WARN that names it by the ids of its decision, rule and column (their place where one
 * has none) and says what makes it too large, never quoting it. The decision analysis does not check such a text,
 * and the engine does not evaluate a decision that holds one. A column's allowed values are no such text: the
 * analysis and the engine read them without feelin, however many they are.
 */
function checkFeelSizes(
  decision: Record<string, unknown>,
  decisionId: string,
  warn: (ruleId: string, message: string) => void,
): void {
  const weigh = (element: unknown, where: string): void => {
    const text = feelText(childOf(element, "text"));
    if (text.trim() === "") return;
    const size = feelTokens(text);
    if (!isTooLarge(size)) return;
    warn(
      "dmn/feel-size",
      `${where} holds ${feelSizeWords(size)}: it is not checked, and the engine does not evaluate the decision`,
    );
  };
  const named = (element: unknown, place: number): string => {
    const id = childOf(element, "@_id");
    return id === undefined || id === "" ? String(place) : shown(String(id));
  };
  const at = `decision ${decisionId}`;
  const table = decision.decisionTable;
  if (table) {
    const inputs = asArray(childOf(table, "input") as unknown[] | undefined);
    const outputs = asArray(childOf(table, "output") as unknown[] | undefined);
    inputs.forEach((c, n) => weigh(childOf(c, "inputExpression"), `${at}: the expression of input ${named(c, n + 1)}`));
    asArray(childOf(table, "rule") as unknown[] | undefined).forEach((rule, r) => {
      const words = `rule ${named(rule, r + 1)} of ${at}`;
      asArray(childOf(rule, "inputEntry") as unknown[] | undefined).forEach((e, n) => {
        weigh(e, `${words}: the cell in input ${named(inputs[n], n + 1)}`);
      });
      asArray(childOf(rule, "outputEntry") as unknown[] | undefined).forEach((e, n) => {
        weigh(e, `${words}: the cell in output ${named(outputs[n], n + 1)}`);
      });
    });
  }
  if (decision.literalExpression) weigh(decision.literalExpression, `${at}: the literal expression`);
}

/**
 * Validate one .dmn file's XML string — the MECHANICAL invariants, the same
 * class this module checks for BPMN: well-formed XML, declared namespaces, a
 * decision to speak of, rule rows that line up with the columns, complete
 * DMNDI (Hard Rule 2: no shape, no visual editor) and information
 * requirements that point at elements which exist.
 *
 * Deliberately NOT here: FEEL semantics, hit-policy reachability, dead wiring.
 * Those need the FEEL engine and live in @designiq/decisions (`analyze_decision`).
 * The CLI runs them with `--decisions` (decisionGateOf), loaded on demand, so
 * neither this library nor a run without the flag loads the engine. What it
 * checks of the FEEL is its size alone, from one pass over each text without
 * the engine (@designiq/decisions/feel-size, checkFeelSizes): a text too large
 * for the engine is a WARN (`dmn/feel-size`), never a reason to refuse a save.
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

  const read = readXml(raw, "dmn", err);
  if (!read) return { findings };
  const facts = xmlFacts(read.qualified);
  checkXmlNames(facts, "dmn", err);
  checkModdle(raw, facts, "dmn", err, warn);
  checkComments(raw, "dmn", warn);

  const defs = read.defs;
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
    // named in each of its rules' and requirements' findings
    const decisionId = shown(id);
    if (!decision["@_id"]) err("dmn/structure", "a <decision> has no id");
    else diRequired.add(id);

    const table = decision.decisionTable;
    if (!table && !decision.literalExpression) {
      warn(
        "dmn/structure",
        `decision ${id} has neither a decisionTable nor a literalExpression — it cannot produce a result`,
      );
    }
    checkFeelSizes(decision, decisionId, warn);
    if (table) {
      const inputs = asArray(table.input as Record<string, unknown>[]).length;
      const outputs = asArray(table.output as Record<string, unknown>[]).length;
      if (outputs === 0) err("dmn/structure", `decision ${id} has no output column`);
      for (const rule of asArray(table.rule as Record<string, any>[])) {
        const ruleId = rule["@_id"] ? String(rule["@_id"]) : "(anonymous rule)";
        const given = asArray(rule.inputEntry as unknown[]).length;
        const produced = asArray(rule.outputEntry as unknown[]).length;
        if (given !== inputs)
          err("dmn/rules", `rule ${ruleId} of decision ${decisionId} has ${given} input entries, expected ${inputs}`);
        if (produced !== outputs) {
          err(
            "dmn/rules",
            `rule ${ruleId} of decision ${decisionId} has ${produced} output entries, expected ${outputs}`,
          );
        }
      }
    }

    for (const req of asArray(decision.informationRequirement as Record<string, any>[])) {
      const r = requirementHref(req);
      if (r === undefined) continue;
      const target = r.href.replace(/^#/, "");
      // an href into another file (namespace-qualified) is out of scope here
      if (r.local && !known.has(target)) {
        err("dmn/requirements", `decision ${decisionId} requires '${target}', which does not exist in this file`);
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
  return `line ${line + header.line}: '${mermaidHeaderWord(header.text)}' is not a Mermaid diagram type (${COMMON_MERMAID_TYPES}, …)`;
}

/** what a DSL reader's finding is about: its message is a fixed sentence per kind, since
 *  the reader's own words quote the source line */
export type DslDiagnosticKind = "unreadable" | "reference" | "duplicate" | "other";

/** one finding of a text DSL's own reader (Wardley Map, Event Storming), without its words */
export interface DslDiagnostic {
  /** `<notation>/parse` */
  ruleId: string;
  /** 1-based; 0 when the reader refused the whole text */
  line: number;
  kind: DslDiagnosticKind;
}

interface DslReader {
  /** "Wardley Map": the reader's name in a message */
  label: string;
  /** what a line that is not read is not ("a Wardley Map statement") */
  statement: string;
  /** what holds the elements ("map") */
  canvas: string;
  read: (raw: string) => ReadonlyArray<{ line: number; message: string }>;
  /** the reader's messages by kind, matched at their start (the quoted source comes later);
   *  any other message is "other". The DSLs are pinned exactly, and test/dsl-parse.test.ts
   *  holds these patterns against their messages, so a bump that rewords one fails there */
  kinds: ReadonlyArray<readonly [RegExp, DslDiagnosticKind]>;
}

/**
 * The readers the canvases open a text DSL with, beside the lenient extractors
 * the graph comes from (extract.ts): what they could not read as written, a
 * name they renamed, a reference to an element that is not there. Keyed by a
 * Map like SCHEMA_CHECKS (the notation id may be a caller's free text).
 */
const DSL_READERS: ReadonlyMap<string, DslReader> = new Map([
  [
    "wardley",
    {
      label: "Wardley Map",
      statement: "a Wardley Map statement",
      canvas: "map",
      read: (raw: string) => readWardleyWithDiagnostics(raw).diagnostics,
      kinds: [
        [/^Duplicate name "/, "duplicate"],
        [/^(?:Link:|[a-z]+: component) "[\s\S]*" not found/, "reference"],
        [/^(?:Line not understood|Unknown statement ")/, "unreadable"],
      ],
    },
  ],
  [
    "event-storming",
    {
      label: "Event Storming",
      statement: "an Event Storming statement",
      canvas: "board",
      read: (raw: string) => readStormWithDiagnostics(raw).diagnostics,
      kinds: [
        [/^(?:This arrow (?:starts at|points to) “|There's no “)/, "reference"],
        [/^Couldn't read this line\./, "unreadable"],
      ],
    },
  ],
]);

/**
 * The findings of a text DSL's own reader (`parseDSLWithDiagnostics` of
 * @miragon/wardley-dsl and @miragon/event-storming-dsl, the readers the
 * canvases open the file with), as rule, line and kind: never the reader's
 * words, which quote the source. [] for a notation without such a reader. A
 * reader that throws gives one diagnostic at line 0. designIQ local's text
 * lane compares them before and after an edit; checkModelBaseline reports
 * them as WARNs.
 */
export function dslDiagnostics(raw: string, opts: { notation: string }): DslDiagnostic[] {
  const reader = DSL_READERS.get(opts.notation);
  if (!reader) return [];
  const ruleId = `${opts.notation}/parse`;
  let found: ReadonlyArray<{ line: number; message: string }>;
  try {
    found = reader.read(raw);
  } catch {
    return [{ ruleId, line: 0, kind: "unreadable" }];
  }
  return found.map(({ line, message }) => ({
    ruleId,
    line,
    kind: reader.kinds.find(([pattern]) => pattern.test(message))?.[1] ?? "other",
  }));
}

/** the WARNs one file's DSL findings report at most; the rest is one more WARN that counts them */
const DSL_FINDINGS_CAP = 25;

/** a DSL reader's findings as WARNs: one per line and kind, in line order, a fixed sentence each */
function dslFindings(raw: string, notation: string, file: string): Finding[] {
  const reader = DSL_READERS.get(notation);
  if (!reader) return [];
  const sentence: Record<DslDiagnosticKind, string> = {
    unreadable: `not read as ${reader.statement}: the modeler does not draw it`,
    reference: `names an element that is not on the ${reader.canvas}: the modeler does not draw it`,
    duplicate: `repeats a name used earlier on the ${reader.canvas}: the reader renamed this element, and links bind to the first one`,
    other: "part of this line is not read as written",
  };
  const seen = new Set<string>();
  const unique: DslDiagnostic[] = [];
  for (const d of dslDiagnostics(raw, { notation }).sort((a, b) => a.line - b.line)) {
    const key = `${d.line}:${d.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(d);
  }
  const findings = unique.slice(0, DSL_FINDINGS_CAP).map((d): Finding => ({
    severity: "WARN",
    ruleId: d.ruleId,
    file,
    message:
      d.line === 0
        ? `the ${reader.label} reader could not read this file: the modeler cannot open it`
        : `line ${d.line}: ${sentence[d.kind]}`,
  }));
  const rest = unique.length - findings.length;
  if (rest > 0) {
    findings.push({
      severity: "WARN",
      ruleId: `${notation}/parse`,
      file,
      message: `${rest} more line(s) the ${reader.label} reader did not read as written`,
    });
  }
  return findings;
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
      // the gate catches a parser that throws outright as an ERROR, and
      // what the canvas's own reader could not read as written (a line it
      // keeps but does not draw, a reference to nothing, a renamed
      // duplicate) as WARNs: the canvas opens such a file, so neither a
      // repo's CI nor a save fails on them
      try {
        extractModelGraph(opts.notation, raw);
      } catch (e) {
        err(`not parseable: ${(e as Error).message}`);
        break;
      }
      for (const f of dslFindings(raw, opts.notation, file)) findings.push(f);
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
  return parsed.ok
    ? interactionFindings(parsed.document, file)
    : parsed.issues.map(schemaError("team-topology/schema", file));
}

/** at most this many team ids in one interaction finding */
const TEAMS_NAMED = 5;

/** what an unresolved interaction overlaps, in words */
function overlapWords(overlaps: readonly string[]): string {
  if (overlaps.length === 0) return "it overlaps no team and lies in no single gap between two";
  if (overlaps.length === 1) return `it overlaps only "${overlaps[0]}"`;
  const named = overlaps.slice(0, TEAMS_NAMED).map((id) => `"${id}"`);
  const more = overlaps.length > TEAMS_NAMED ? ` and ${overlaps.length - TEAMS_NAMED} more` : "";
  return `it overlaps ${overlaps.length} teams: ${named.join(", ")}${more}`;
}

/**
 * A Team Topology's interactions name no ends: each is a shape placed between
 * the teams it relates (@designiq/notations/team-topology reads them from
 * where it sits). The canvas opens a file whatever its interactions overlap,
 * so these are WARNs, on a document the schema model takes:
 *  - `team-topology/interaction-ends`: one not seated on exactly two teams,
 *    naming the two whose gap it lies in when there is one;
 *  - `team-topology/interaction-duplicate`: a second interaction on a pair;
 *  - `team-topology/interaction-direction`: an x-as-a-service whose upper
 *    team is a platform. The renderer draws the glyph apex up, so the lower
 *    team provides, and the file stores no provider: only the team types
 *    say that the picture is upside down.
 */
function interactionFindings(doc: TtDocument, file: string): Finding[] {
  const types = new Map(doc.nodes.map((team) => [team.id, team.type]));
  const pairs = new Map<string, string>();
  const findings: Finding[] = [];
  const warn = (ruleId: string, message: string): void => {
    findings.push({ severity: "WARN", ruleId, file, message });
  };
  for (const ends of interactionEnds(doc)) {
    const id = ends.id ?? `#${ends.index}`;
    if (ends.seating === "corridor" && ends.between) {
      const [a, b] = ends.between;
      warn(
        "team-topology/interaction-ends",
        `interaction "${id}" sits in the gap between "${a}" and "${b}" without overlapping either: place it over the edges of both`,
      );
    } else if (ends.seating === "unresolved") {
      warn(
        "team-topology/interaction-ends",
        `interaction "${id}" is not seated on two teams (${overlapWords(ends.overlaps)}), so the teams it connects are unknown`,
      );
    }
    if (!ends.between) continue;
    const [a, b] = ends.between;
    const key = JSON.stringify([a, b].sort());
    const earlier = pairs.get(key);
    if (earlier === undefined) pairs.set(key, id);
    else {
      warn(
        "team-topology/interaction-duplicate",
        `interaction "${id}" connects "${a}" and "${b}", which interaction "${earlier}" connects already`,
      );
    }
    // a provider is named on a stacked pair only, the upper team first
    if (ends.provider !== undefined && types.get(a) === "platform") {
      warn(
        "team-topology/interaction-direction",
        `x-as-a-service interaction "${id}" has the platform team "${a}" above "${b}": the provider sits below the team it serves, so it reads as "${b}" providing to "${a}"`,
      );
    }
  }
  return findings;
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
  try {
    const base =
      notation === "bpmn"
        ? checkBpmnXml(raw, { file: ctx.path }).findings
        : notation === "dmn"
          ? checkDmnXml(raw, { file: ctx.path }).findings
          : checkSchemaModel(raw, { file: ctx.path, notation });
    // what a board shows that its canvas cannot, on a board its reader takes
    const board =
      notation === "board" && !base.some((f) => f.severity === "ERROR") ? checkBoardNodes(raw, ctx.path) : [];
    return [...base, ...board, ...checkRefs(notation, raw, ctx)];
  } catch (e) {
    // the last line of defence: a reader that throws on a text it cannot read
    // makes that file's ERROR, never a CLI run that ends before the other
    // files are reported or a save that answers 500 (review L13)
    const ruleId = byId(notation)?.mediaKind === "xml" ? `${notation}/xml` : `${notation}/parse`;
    return [{ severity: "ERROR", ruleId, file: ctx.path, message: `could not be read: ${errorText(e)}` }];
  }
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
    const message = `callActivity calls '${ref.to.id}', which is not a process in this repo (external or dangling?)`;
    // a Camunda 8 processId is a process's id, which a file's stem need not be
    return ref.via
      ? `${message}: designIQ resolves a call by the called model's file stem, so the ${ref.via} must be the stem of a .bpmn file in the models folder`
      : message;
  }
  if (ref.rel === "decides" && ref.fromElement) {
    return `businessRuleTask ${ref.fromElement} decides '${ref.to.id}', which is not a decision in this repo (external or dangling?)`;
  }
  const target = ref.to.notation ? `${ref.to.notation} '${ref.to.id}'` : `'${ref.to.id}'`;
  return `${ref.fromElement ?? "the model"} references ${target}, which does not resolve in this repo (${ref.rel})`;
}

// ── CLI (invoked by src/cli.ts — the dedicated bin entry) ───────────────────────

export const CLI_USAGE = `Usage: designiq-validate [--root <dir>] [--decisions] [--format text|json] [--sanitize] [<model-id>]

Validates a designIQ content repository: the checkout at --root (default: the
current directory), whose root designiq.yml names the models folder. Reads the
checkout as data and runs none of its code.

  <model-id>       check one model only (its file stem)
  --root <dir>     the checkout to validate
  --decisions      also run the decision gate on every .dmn: the FEEL analysis
                   (invalid FEEL, rules that never decide, dead requirements)
                   and the test cases in <decision>.tests.yaml next to it; a
                   failing case is an ERROR (rule ids decision/...)
  --format json    one JSON object on stdout: { ok, errors, warnings, checked,
                   findings: [{ severity, ruleId, file, message }] }
  --sanitize       print each finding as its severity, file, line and rule id,
                   without its message, which may quote model source (for an
                   AI assistant's tools); the summary and exit code stay
  --help, -h       this text
  --version, -v    the validator's version

Exit code: 0 no errors (warnings allowed), 1 errors found, 2 wrong usage.`;

/** what --format json prints: the run as one object, each finding with its rule id */
export interface CliReport {
  ok: boolean;
  root: string;
  errors: number;
  warnings: number;
  checked: { processes: number; decisions: number; others: number };
  /** with --decisions: the decision test cases run, how many of them failed, and the cases the engine did not run as
   *  it does not evaluate their decision (decision/tests-not-run; only where there are any) */
  decisionCases?: { run: number; failed: number; notRun?: number };
  /** with --sanitize: without their messages */
  findings: (Finding | SanitizedFinding)[];
}

/** a finding as --sanitize shows it: no message, the line its message names as a number */
export interface SanitizedFinding {
  severity: Severity;
  ruleId: string;
  file: string;
  line?: number;
}

/**
 * A finding without its message (--sanitize). Parsers quote their input, and the
 * validator passes such messages on, so of the message only a line number it
 * names survives ("line 3", "lines 3, 5", "Line: 3"), and a rule id of another
 * shape than family/rule becomes "unknown/rule".
 */
export function sanitizedFinding(f: Finding): SanitizedFinding {
  const at = /\blines? (\d+)/i.exec(f.message) ?? /\bLine: ?(\d+)/.exec(f.message);
  return {
    severity: f.severity,
    ruleId: /^[a-z0-9-]+\/[a-z0-9-]+$/.test(f.ruleId) ? f.ruleId : "unknown/rule",
    file: f.file,
    ...(at ? { line: Number(at[1]) } : {}),
  };
}

/** one --sanitize line: `[ERROR] processes/order.bpmn line 12: bpmn/flow` */
export function sanitizedLine(f: Finding): string {
  const s = sanitizedFinding(f);
  return `[${s.severity}] ${s.file}${s.line !== undefined ? ` line ${s.line}` : ""}: ${s.ruleId}`;
}

/** what ends a run of the CLI (exitWith): its exit code is set, and runCli returns */
class CliExit extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`designiq-validate ends with exit code ${code}`);
    this.code = code;
  }
}

/**
 * Ends a run of the CLI with `code`: the process ends once stdout and stderr have
 * taken what the run wrote. On a pipe they write asynchronously, and a
 * process.exit right after the report dropped what still waited: `| wc -c`
 * counted 65,627 bytes of a report of 600 MB, without its summary line (issue #576).
 */
function exitWith(code: number): never {
  process.exitCode = code;
  throw new CliExit(code);
}

/** whether stdout's reader is gone (a write failed): the report writes no more */
let stdoutGone = false;

/**
 * Takes the write errors of stdout for the run. A reader that closes the pipe
 * before the report ends (`| head -1`, `| grep -q`) fails the next write with
 * EPIPE, emitted a tick later: unheard, it ended the process with a stack trace
 * and exit 1, also for a repository without errors. Such an error ends the
 * report, and the exit code stays the report's own; another one is said on
 * stderr.
 */
function stdoutFailed(e: NodeJS.ErrnoException): void {
  stdoutGone = true;
  if (e.code !== "EPIPE") console.error(`designiq-validate: the report could not be written: ${e.message}`);
}

/**
 * One line of the text report on stdout. While a pipe has not taken what came
 * before (stdout's buffer is full), the next line waits, so a report of several
 * hundred megabytes is not held whole in memory; a reader that closes the pipe
 * ends the wait and the report (stdoutFailed).
 */
async function reportLine(line: string): Promise<void> {
  if (stdoutGone) return;
  console.log(line);
  const out = process.stdout;
  if (!out.writableNeedDrain || out.destroyed) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      out.off("drain", done);
      out.off("close", done);
      out.off("error", done);
      resolve();
    };
    out.on("drain", done);
    out.on("close", done);
    out.on("error", done);
  });
}

/** the CLI's options, out of argv (which keeps the rest: the model id) */
function cliOptions(argv: string[]): {
  format: "text" | "json";
  help: boolean;
  version: boolean;
  decisions: boolean;
  sanitize: boolean;
} {
  const opts = { format: "text" as "text" | "json", help: false, version: false, decisions: false, sanitize: false };
  for (let i = 0; i < argv.length;) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--version" || arg === "-v") opts.version = true;
    else if (arg === "--decisions") opts.decisions = true;
    else if (arg === "--sanitize") opts.sanitize = true;
    else if (arg === "--format" || arg.startsWith("--format=")) {
      const value = arg === "--format" ? argv[i + 1] : arg.slice("--format=".length);
      if (value !== "text" && value !== "json") {
        console.error(`--format takes text or json, got ${value === undefined ? "nothing" : `'${value}'`}`);
        exitWith(2);
      }
      opts.format = value;
      argv.splice(i, arg === "--format" ? 2 : 1);
      continue;
    } else if (arg.startsWith("-") && arg !== "--root") {
      console.error(`unknown option '${arg}'\n\n${CLI_USAGE}`);
      exitWith(2);
    } else {
      i += arg === "--root" ? 2 : 1;
      continue;
    }
    argv.splice(i, 1);
  }
  return opts;
}

let gateModules: ReturnType<typeof loadDecisionGate> | undefined;

/**
 * The decision gate's modules. The engine under them loads inferno (its
 * dmn-js add-on's UI), whose development build announces itself with
 * console.info, on stdout, which carries the report (`--format json` is one
 * JSON object there): the announcement goes to stderr instead.
 */
async function loadDecisionGate() {
  const info = console.info;
  console.info = (...args: unknown[]) => console.error(...args);
  try {
    const [{ checkDecision }, { testsPathFor }] = await Promise.all([
      import("@designiq/decisions/gate"),
      import("@designiq/decisions/tests"),
    ]);
    return { checkDecision, testsPathFor };
  } finally {
    console.info = info;
  }
}

/**
 * Why the test file `file` of a decision in the checkout at `root` is not
 * read, or undefined when it may be (or does not exist: lstat throws ENOENT).
 * No link in a content repo leads out of it (walkTree lists no linked model,
 * the Live Host writes no tests through one): a link at the path, a dangling
 * one included, is no test file, and neither is a file a linked folder puts
 * outside the checkout. Read, its text would come back in the error a file
 * that is no YAML gets, in the log of the CI that runs the gate.
 */
function testsRefusal(root: string, file: string): string | undefined {
  if (!lstatSync(file).isFile()) return "is no regular file (a symlink?): the test cases are not read through it";
  const rel = relative(realpathSync(root), realpathSync(file));
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return "lies outside the repository through a symlink: the test cases are not read through it";
  }
  return undefined;
}

/**
 * The decision gate (--decisions) of the .dmn at `path`: its FEEL analysis
 * and the test cases next to it (@designiq/decisions/gate, the computation
 * the Live Host and the DMN editor run). Loaded on demand: the FEEL engine is
 * no part of the library or of a run without the flag.
 */
async function decisionGateOf(
  root: string,
  path: string,
  dmn: string,
): Promise<{ findings: Finding[]; cases: number; failedCases: number; notRun?: number }> {
  const { checkDecision, testsPathFor } = await (gateModules ??= loadDecisionGate());
  const testsPath = testsPathFor(path);
  const invalid = (message: string) => ({
    findings: [{ severity: "ERROR" as const, ruleId: "decision/tests-invalid", file: testsPath, message }],
    cases: 0,
    failedCases: 0,
  });
  let tests: string | undefined;
  try {
    const file = resolve(root, testsPath);
    const refused = testsRefusal(root, file);
    if (refused) return invalid(refused);
    tests = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return invalid(errorText(e));
  }
  try {
    return checkDecision(path, dmn, tests);
  } catch (e) {
    // the gate of one decision that fails ends no run: it is that file's ERROR
    return {
      findings: [{ severity: "ERROR", ruleId: "decision/unreadable", file: path, message: errorText(e) }],
      cases: 0,
      failedCases: 0,
    };
  }
}

/**
 * The CLI: validates the checkout and writes the report, then returns with
 * process.exitCode set (0 without errors, 1 with errors, 2 for wrong usage);
 * the process ends once stdout has taken the report.
 */
export async function runCli(meta: { version?: string } = {}): Promise<void> {
  if (!process.stdout.listeners("error").includes(stdoutFailed)) process.stdout.on("error", stdoutFailed);
  try {
    await cliRun(meta);
  } catch (e) {
    if (!(e instanceof CliExit)) throw e;
  }
}

async function cliRun(meta: { version?: string }): Promise<void> {
  const argv = process.argv.slice(2);
  const { format, help, version, decisions: withDecisions, sanitize } = cliOptions(argv);
  if (help) {
    console.log(CLI_USAGE);
    exitWith(0);
  }
  if (version) {
    console.log(meta.version ?? "unknown");
    exitWith(0);
  }
  /** content root: the checkout being validated (defaults to the cwd) */
  const ROOT = cliRoot(argv);
  /** optional single-model filter (a model file stem) */
  const only = argv[0];
  /** in --format json, a run that cannot check anything still answers with one object */
  const refuse = (ruleId: string, file: string, message: string, text: string[]): never => {
    if (format === "json") {
      const report: CliReport = {
        ok: false,
        root: ROOT,
        errors: 1,
        warnings: 0,
        checked: { processes: 0, decisions: 0, others: 0 },
        findings: [{ severity: "ERROR", ruleId, file, message }],
      };
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const line of text) console.error(line);
    }
    exitWith(1);
  };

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
    const line = notContentRepoError(ROOT);
    return refuse("content/not-a-content-repo", ".", line.slice(`[ERROR] ${ROOT}: `.length), [
      line,
      "\n1 error(s), 0 warning(s) — FAIL (0 model(s) checked)",
    ]);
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
    const message = `unknown model '${only}'. Available: ${available}`;
    return refuse("content/unknown-model", only, message, [`[ERROR] ${message}`]);
  }

  const modelIds = new Map<string, Set<string>>();
  for (const m of models) (modelIds.get(m.notation) ?? modelIds.set(m.notation, new Set()).get(m.notation)!).add(m.id);
  const findings: Finding[] = [];
  const decisionCases: { run: number; failed: number; notRun?: number } = { run: 0, failed: 0 };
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
    // the scan's path labels the findings: repo-relative and "/"-separated on
    // every platform, where an absolute or a relative() path would carry "\"
    // on Windows (review M15)
    let raw: string;
    try {
      raw = readFileSync(resolve(ROOT, model.path), "utf8");
    } catch (e) {
      findings.push({ severity: "ERROR", ruleId: "content/unreadable", file: model.path, message: errorText(e) });
      continue;
    }
    const found = checkModel(raw, { path: model.path, modelIds, models, modelsFolder: cfg.models }) ?? [];
    // one at a time: a file's findings as the arguments of one push overflowed the stack past about 125,000
    for (const f of found) findings.push(f);
    // the decision gate reads a DMN the model checks could read: an ERROR
    // dmn/xml (the file is no XML a reader takes) says all there is to say
    if (withDecisions && model.notation === "dmn" && !found.some((f) => f.ruleId === "dmn/xml")) {
      const gate = await decisionGateOf(ROOT, model.path, raw);
      for (const f of gate.findings) findings.push(f);
      decisionCases.run += gate.cases;
      decisionCases.failed += gate.failedCases;
      if (gate.notRun !== undefined) decisionCases.notRun = (decisionCases.notRun ?? 0) + gate.notRun;
    }
  }

  findings.sort((a, b) => a.file.localeCompare(b.file));
  const errorCount = findings.filter((f) => f.severity === "ERROR").length;
  const warnCount = findings.length - errorCount;
  if (format === "json") {
    const report: CliReport = {
      ok: errorCount === 0,
      root: ROOT,
      errors: errorCount,
      warnings: warnCount,
      checked: { processes: processes.length, decisions: decisions.length, others: others.length },
      ...(withDecisions ? { decisionCases } : {}),
      findings: findings.map((f) =>
        sanitize ? sanitizedFinding(f) : { severity: f.severity, ruleId: f.ruleId, file: f.file, message: f.message },
      ),
    };
    let json: string;
    try {
      json = JSON.stringify(report, null, 2);
    } catch (e) {
      // past the 512 MiB a string holds: one object that says so, its counts and what was checked
      if (!(e instanceof RangeError)) throw e;
      // one model at a time helps only where the run checked more than one
      const models = processes.length + decisions.length + others.length;
      const message =
        `the report is too large for one JSON string (${errorCount} error(s), ${warnCount} warning(s)); ` +
        `run with --format text, which writes it line by line${models > 1 ? ", or validate one model at a time" : ""}`;
      console.error(`designiq-validate: ${message}`);
      const refusal = { severity: "ERROR" as const, ruleId: "report/too-large", file: "." };
      const tooLarge: CliReport = {
        ...report,
        ok: false,
        errors: errorCount + 1,
        findings: [sanitize ? refusal : { ...refusal, message }],
      };
      console.log(JSON.stringify(tooLarge, null, 2));
      exitWith(1);
    }
    console.log(json);
    exitWith(errorCount === 0 ? 0 : 1);
  }
  for (const f of findings) {
    await reportLine(sanitize ? sanitizedLine(f) : `[${f.severity}] ${f.file}: ${f.message}`);
  }
  const verdict = errorCount === 0 ? "OK" : "FAIL";
  const checked = [
    `${processes.length} process(es)`,
    ...(decisions.length > 0 ? [`${decisions.length} decision(s)`] : []),
    ...(others.length > 0 ? [`${others.length} other model(s)`] : []),
  ].join(", ");
  const cases = withDecisions
    ? `, ${decisionCases.run} decision test case(s) run${decisionCases.failed > 0 ? `, ${decisionCases.failed} failed` : ""}` +
      (decisionCases.notRun !== undefined ? `, ${decisionCases.notRun} not run` : "")
    : "";
  await reportLine(`\n${errorCount} error(s), ${warnCount} warning(s) — ${verdict} (${checked} checked${cases})`);
  exitWith(errorCount === 0 ? 0 : 1);
}
