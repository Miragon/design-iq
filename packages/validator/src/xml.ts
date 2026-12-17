/**
 * The XML checks BPMN and DMN share (src/notations/bpmn.ts and dmn.ts): the two parses of a file,
 * the names of its elements and attributes (the namespaces in scope, one id space per file), what
 * the reader under bpmn-js and dmn-js leaves out, its comments, and the shapes of its diagram.
 * Each takes the family ("bpmn" or "dmn"), which names the rule (`bpmn/xml`, `dmn/ids`).
 */
// the reader's declarations travel with this module into every program that checks it (the
// Live Host's, the MCP server's): bpmn-moddle, dmn-moddle and moddle-xml type no main entry
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- an import cannot carry ambient modules
/// <reference path="./moddle.d.ts" />
import { stickyModdle } from "@designiq/notations/bpmn-sticky";
import { asArray, parseXml, parseXmlQualified, XMLValidator } from "@designiq/notations/extract";
import { BpmnModdle } from "bpmn-moddle";
import { DmnModdle } from "dmn-moddle";
import { Reader } from "moddle-xml";

import { errorText } from "./finding.ts";

/** collect DI element refs from every <keys> element anywhere under root —
 *  recursive, so drilldown planes of collapsed sub-processes are included; the
 *  descent is deliberately unconditional (it also enters matched shape records).
 *  One walk for BPMNDI and DMNDI (they differ only in key pair and attribute). */
export function collectDiRefs(root: unknown, keys: readonly string[], attr: string): Set<string> {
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
export function checkModdle(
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
export interface XmlFacts {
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
export const text = (value: unknown): string | undefined =>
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
export function xmlFacts(qualified: Record<string, unknown>): XmlFacts {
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
export function readXml(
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
export function checkComments(
  raw: string,
  family: "bpmn" | "dmn",
  warn: (ruleId: string, message: string) => void,
): void {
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
export function checkXmlNames(
  facts: XmlFacts,
  family: "bpmn" | "dmn",
  err: (ruleId: string, message: string) => void,
): void {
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
export function checkShapeBounds(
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
