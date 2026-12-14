/**
 * Parser and validator diagnostics without quoted source
 * (docs/local-designiq-design.md#server-guarantees). Parsers quote their input:
 * Node's JSON.parse of a broken file answers `Unexpected token 'D', "{"a": DIQ-…"
 * is not valid JSON`, a YAML error carries the lines around it, and the validator
 * passes such messages on (`baseline/parse`, `<notation>/parse`). So a finding
 * never reaches the model with its own message: it keeps its severity, its rule
 * id, the line and column its message names, the element ids it names that the
 * model's outline shows anyway, and gets a FIXED message chosen by its rule id
 * (and, for the rule ids whose validator messages are known, by the message's
 * shape). Nothing of the original message survives but numbers read as a line or
 * a column and ids found in the caller's set.
 *
 * Pure: no I/O. At most DIAGNOSTICS_CAP findings, then "+N more".
 */
import { byExtension, byId } from "@designiq/notations";

/** at most this many findings per result, then "+N more" */
export const DIAGNOSTICS_CAP = 20;
/** at most this many element ids per finding */
const IDS_PER_FINDING = 5;

/** a finding as the validator and the decision gate give it */
export interface RawFinding {
  readonly severity: "ERROR" | "WARN";
  readonly ruleId: string;
  /** repo-relative path (or a label the caller chose) */
  readonly file: string;
  readonly message: string;
}

/** a finding the model may see */
export interface Diagnostic {
  readonly severity: "ERROR" | "WARN";
  /** the rule id, or "unknown/rule" when the given one is no plain rule id */
  readonly ruleId: string;
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  /** element ids the message named that are in the caller's set (the outline shows them) */
  readonly elements: readonly string[];
  /** the fixed message of the rule */
  readonly message: string;
}

export interface SanitizeContext {
  /** ids (and names) the model's outline shows: only these survive from a message */
  readonly ids?: ReadonlySet<string>;
  /** the file's text, to turn a JSON "position N" into a line and column; never echoed */
  readonly text?: string;
}

const RULE_ID = /^[a-z0-9-]+\/[a-z0-9-]+$/;

/** [message shape, fixed message] per rule id; the last entry without a shape is the default */
type Table = Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]> | string>>;

/**
 * The validator's per-line WARNs of a DSL reader (validate.ts dslFindings, fixed
 * sentences of its own) for a notation drawn on `canvas`: a map or a board that
 * opens and reads, with a line the reader skipped, a name it cannot find or one
 * it renamed. A message of no such shape (the file does not read at all) keeps
 * the family's "does not parse".
 */
const dslReaderFindings = (canvas: string): ReadonlyArray<readonly [RegExp, string]> => [
  [/^line \d+: not read as /, "a line is not read as a statement, so the modeler does not draw it"],
  [
    /^line \d+: names an element that is not on the /,
    `a line names an element that is not on the ${canvas}, so the modeler does not draw it`,
  ],
  [
    /^line \d+: repeats a name used earlier on the /,
    "an element repeats a name used earlier: the reader renamed it, and links bind to the first one",
  ],
  [/^line \d+: part of this line is not read as written$/, "part of a line is not read as written"],
  [/^the .* reader could not read this file/, "the reader could not read the file, so the modeler cannot open it"],
  [/^\d+ more line\(s\) the .* reader did not read as written$/, "more lines the reader did not read as written"],
];

const FIXED: Table = {
  "bpmn/flow": [
    [/^sequenceFlow .* references missing node/, "a sequence flow points at a node that does not exist"],
    [/^expected exactly one start event/, "a process needs exactly one start event"],
    [/ has \d+ start events$/, "a sub-process has more than one start event"],
    [/^start event .* has incoming flows/, "a start event has incoming flows"],
    [/^end event .* has outgoing flows/, "an end event has outgoing flows"],
    [/ is unreachable \(no incoming flow/, "an element has no incoming flow"],
    [/ is a dead end \(no outgoing flow/, "an element has no outgoing flow"],
    [/^boundary event .* attached to missing/, "a boundary event is attached to an element that does not exist"],
    [/^messageFlow .* references missing element/, "a message flow points at an element that does not exist"],
  ],
  "bpmn/di": [[/has no dc:Bounds/, "a diagram shape has no bounds, so the visual editor cannot draw it"]],
  "bpmn/lanes": "an element is not assigned to any lane",
  "bpmn/structure": "the file holds no BPMN process",
  "bpmn/complexity": "the process has many activities; consider extracting a sub-process",
  "bpmn/workshop-residue": "workshop stickies or open questions remain in the process",
  "bpmn/comment": "an XML comment the visual editor drops with its next save",
  "bpmn/ids": "an id is used by more than one element",
  "bpmn/xml": "the file is not well-formed BPMN XML",
  "dmn/structure": [
    [/^no <decision> element/, "the file holds no decision"],
    [/has no id$/, "a decision has no id"],
    [/has no output column/, "a decision table has no output column"],
    [/neither a decisionTable nor a literalExpression/, "a decision has neither a table nor a literal expression"],
  ],
  "dmn/rules": "a rule has a different number of entries than its table has columns",
  "dmn/requirements": "a decision requires an element that does not exist in this file",
  "dmn/di": [
    [/^no DMNDI section/, "the file has no DMNDI section, so the DRD opens empty"],
    [/has no dc:Bounds/, "a DRD shape has no bounds, so the DRD cannot draw it"],
  ],
  "dmn/comment": "an XML comment the visual editor drops with its next save",
  "dmn/ids": "an id is used by more than one element",
  "dmn/xml": "the file is not well-formed DMN XML",
  "dmn/feel-size":
    "a FEEL text is too large for the decision analysis and the engine (its tokens, its nesting or its names), so " +
    "it is not checked and the engine does not evaluate the decision",
  "refs/dangling": "a reference names a model this repository does not have",
  "refs/stale-path": "a reference names a model by a path it has moved from",
  "board/parse": "a line of the board does not read as its canvas reads it",
  "wardley/parse": dslReaderFindings("map"),
  "event-storming/parse": dslReaderFindings("board"),
  "board/nested-board": "a board node shows another board, which a board cannot show",
  "context-map/semantics": "a Context Map relationship contradicts its pattern",
  "team-topology/interaction-ends": [
    [
      /^interaction .* sits in the gap between /,
      "an interaction sits in the gap between two teams without overlapping either",
    ],
    [/^/, "an interaction is not seated on two teams, so the teams it connects are unknown"],
  ],
  "team-topology/interaction-duplicate": "two interactions connect the same two teams",
  "team-topology/interaction-direction":
    "an x-as-a-service interaction has a platform team above the team it serves; the provider sits below",
  "mermaid/diagram-type": "a mermaid fence names a diagram type Mermaid does not know",
  "decision/test-failed": "a test case fails",
  "decision/test-pending": "a test case has no expectation yet",
  "decision/no-tests": "the decision has no test cases",
  "decision/tests-invalid": "the decision's test file does not read as a test suite",
  "decision/tests-not-run":
    "the engine does not evaluate the decision, as a FEEL text or a name in it is too long or its FEEL costs too " +
    "much, so its test cases do not run",
  "decision/feel-too-long":
    "a FEEL text is too large for the analysis (its tokens, its nesting or its names), or an input's name longer " +
    "than the engine binds",
  "decision/feel-unchecked": "the FEEL syntax check stopped at its bound: some texts are not checked",
  "decision/uncovered-rule": "a rule that no test case makes decide",
  "decision/rules-overlap": "two rules match one input together, which the table's hit policy does not allow",
  "decision/unreadable": "the decision does not read as DMN",
  "content/duplicate-id": "two model files of one notation have the same file name",
  "content/models-folder-link": "the models folder leaves the repository through a symlink",
  "content/config-conflict": "designiq.yml and bpmiq.yml name different models folders",
  "content/legacy-config-name": "the contract file has its legacy name bpmiq.yml",
  "content/unreadable": "the file cannot be read",
};

/** the fixed message of a rule id the table does not name */
function familyMessage(ruleId: string, file: string): string {
  const [family = "", rule = ""] = ruleId.split("/");
  const label = byId(family)?.label ?? byExtension(file)?.label;
  if (rule === "parse") return `the file does not parse as ${label ?? "its notation"}`;
  if (rule === "xml") return `the file is not well-formed ${label ?? "XML"}`;
  if (rule === "schema") return `the file does not match the ${label ?? "notation"} schema`;
  if (family === "decision") return `the decision analysis reports ${rule.replace(/-/g, " ")}`;
  return `${ruleId} finding`;
}

function fixedMessage(ruleId: string, file: string, message: string): string {
  const entry = Object.hasOwn(FIXED, ruleId) ? FIXED[ruleId] : undefined;
  if (typeof entry === "string") return entry;
  for (const [shape, fixed] of entry ?? []) if (shape.test(message)) return fixed;
  return familyMessage(ruleId, file);
}

/** a line and column a parser's message names, as numbers only: "line 3", "line 3, column 5",
 *  "(line 3 column 5)", "Line: 3", or a JSON "position N" counted in `text` */
export function positionOf(message: string, text?: string): { line?: number; column?: number } {
  const lc =
    /\blines? (\d+)(?:,? col(?:umn)? (\d+))?/i.exec(message) ??
    /\bLine: ?(\d+)(?:,? ?Col(?:umn)?: ?(\d+))?/.exec(message);
  if (lc) return { line: Number(lc[1]), ...(lc[2] !== undefined ? { column: Number(lc[2]) } : {}) };
  const at = /\bposition (\d+)\b/.exec(message);
  if (at && text !== undefined) {
    const offset = Math.min(Number(at[1]), text.length);
    const before = text.slice(0, offset);
    const line = before.split(/\r\n|\r|\n/).length;
    const column = offset - Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r"));
    return { line, column };
  }
  return {};
}

/** a character that continues an id as a word: next to one, an id is part of a longer word */
const WORD = /[A-Za-z0-9_-]/;

/** where the message first names `id` as a whole word (not next to a WORD character), or -1 */
function wordAt(message: string, id: string): number {
  for (let at = message.indexOf(id); at !== -1; at = message.indexOf(id, at + 1)) {
    const end = at + id.length;
    if ((at === 0 || !WORD.test(message[at - 1]!)) && (end === message.length || !WORD.test(message[end]!))) return at;
  }
  return -1;
}

/**
 * The ids of `ids` the message names as whole words, in the order they appear. Asked of every id the
 * outline shows, which near the size cap are tens of thousands: a search per id, not a pattern built
 * per id (that took the server's thread a second and more for 20 findings on a board near the cap)
 */
function namedIds(message: string, ids: ReadonlySet<string> | undefined): string[] {
  if (ids === undefined || ids.size === 0) return [];
  const found: Array<[number, string]> = [];
  for (const id of ids) {
    if (id === "") continue;
    const at = wordAt(message, id);
    if (at !== -1) found.push([at, id]);
  }
  // a longer id that holds a shorter one at the same place wins
  found.sort((a, b) => a[0] - b[0] || b[1].length - a[1].length);
  const out: string[] = [];
  for (const [, id] of found) if (!out.includes(id) && out.length < IDS_PER_FINDING) out.push(id);
  return out;
}

/** the place the YAML reader names, which ends the first line of its words (the lines it quotes follow) */
const YAML_PLACE = / at line (\d+), column (\d+):?$/;

/**
 * Where a decision's finding names a place in the file. Only a reader's words
 * do: the DMN reader's (decision/unreadable), and the YAML reader's in a test
 * file's (decision/tests-invalid: `<file>: not valid YAML`, a dash and its
 * words), whose place ends the first line of its words. Every other word names
 * rules, cells, variables, cases or the path, and is no place: an overlap's
 * example of a variable "Number of lines" of 10 read as line 10, and so did a
 * test case of that name in a file of 3 lines.
 */
function decisionPlace(f: RawFinding, text?: string): { line?: number; column?: number } {
  if (f.ruleId === "decision/unreadable") return positionOf(f.message, text);
  // the test suite's own words start with the file too, and quote a case's name, which may hold the YAML reader's
  const yaml = `${f.file}: not valid YAML \u2014 `;
  if (f.ruleId !== "decision/tests-invalid" || !f.message.startsWith(yaml)) return {};
  const place = YAML_PLACE.exec(f.message.slice(yaml.length).split("\n", 1)[0]!);
  return place ? { line: Number(place[1]), column: Number(place[2]) } : {};
}

/** one finding without its message */
export function sanitizeFinding(f: RawFinding, ctx: SanitizeContext = {}): Diagnostic {
  const ruleId = RULE_ID.test(f.ruleId) ? f.ruleId : "unknown/rule";
  const { line, column } = ruleId.startsWith("decision/")
    ? decisionPlace(f, ctx.text)
    : positionOf(f.message, ctx.text);
  return {
    severity: f.severity === "ERROR" ? "ERROR" : "WARN",
    ruleId,
    file: f.file,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    elements: namedIds(f.message, ctx.ids),
    message: fixedMessage(ruleId, f.file, f.message),
  };
}

/** findings without their messages, ERRORs first, at most `cap`; `more` counts the rest */
export function sanitizeFindings(
  findings: readonly RawFinding[],
  ctx: SanitizeContext = {},
  cap: number = DIAGNOSTICS_CAP,
): { diagnostics: Diagnostic[]; more: number } {
  const ordered = [
    ...findings.filter((f) => f.severity === "ERROR"),
    ...findings.filter((f) => f.severity !== "ERROR"),
  ];
  return {
    diagnostics: ordered.slice(0, cap).map((f) => sanitizeFinding(f, ctx)),
    more: Math.max(0, ordered.length - cap),
  };
}

/** a diagnostic as one line: `bpmn/flow line 12: an element has no outgoing flow (Task_1)` */
export function diagnosticLine(d: Diagnostic): string {
  const where = d.line !== undefined ? ` line ${d.line}${d.column !== undefined ? ` column ${d.column}` : ""}` : "";
  const ids = d.elements.length > 0 ? ` (${d.elements.join(", ")})` : "";
  return `${d.ruleId}${where}: ${d.message}${ids}`;
}

/** findings as lines (diagnosticLine), capped, with a last "+N more" line when some were left out */
export function diagnosticLines(
  findings: readonly RawFinding[],
  ctx: SanitizeContext = {},
  cap: number = DIAGNOSTICS_CAP,
): string[] {
  const { diagnostics, more } = sanitizeFindings(findings, ctx, cap);
  return [...diagnostics.map(diagnosticLine), ...(more > 0 ? [`+${more} more`] : [])];
}

/** the ids of a model graph's nodes and edges: what its outline shows anyway. Names are left
 *  out on purpose: a name like "Order" would match the validator's own words. A DMN graph's
 *  edges are its requirements, which the outline names by their ends only, never by their own
 *  id (docs/local-designiq-phase-2.md 4.5), so a DMN file gives its nodes' ids alone */
export function outlineIds(
  graph:
    | {
        notation?: string;
        nodes: ReadonlyArray<{ id: string; name?: string }>;
        edges: ReadonlyArray<{ id: string; name?: string }>;
      }
    | undefined,
): Set<string> {
  return outlineIdsOf(
    graph && { notation: graph.notation, nodes: graph.nodes.map((n) => n.id), edges: graph.edges.map((e) => e.id) },
  );
}

/**
 * outlineIds of a graph given by its ids alone (@designiq/model-engines GraphIds, as the store's worker reads them).
 * Strings only: the JSON notations' extractors pass a file's raw id on, so a number or an array can reach the
 * graph, and such an id is none the outline shows
 */
export function outlineIdsOf(
  graph: { notation?: string; nodes: readonly unknown[]; edges: readonly unknown[] } | undefined,
): Set<string> {
  const ids = new Set<string>();
  const edges = graph?.notation === "dmn" ? [] : (graph?.edges ?? []);
  for (const id of [...(graph?.nodes ?? []), ...edges]) {
    if (typeof id === "string" && id !== "") ids.add(id);
  }
  return ids;
}
