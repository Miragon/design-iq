/**
 * The BPMN engine's words as designIQ local says them (ADR 0010,
 * docs/local-designiq-design.md#server-guarantees). @designiq/model-engines
 * words its outlines, change reports and refusals for the Live Host's tools
 * (get_process_outline, edit_process, save_bpmn_xml, ...), and two of its
 * messages quote the file: bpmn-moddle's import warnings ("unparsable content
 * <text> detected", "unknown type <bpmn:X>") and the parser's first line in
 * E_PARSE. Everything the engine says passes through here before the model sees
 * it:
 *
 * - the Live Host's tool names become designIQ local's;
 * - an import warning or a parser message keeps no word of the file: a fixed
 *   sentence, and validate names the line;
 * - a platform validator finding inside an engine message (`[design-iq] rule:
 *   message`, `- [rule] message`) gets the sanitizer's fixed message of its rule.
 *
 * A registered engine of @designiq/model-engines/engines words its texts in
 * local tool words (it is handed them, LOCAL_TOOL_WORDS) and never quotes the
 * file (docs/local-designiq-phase-2.md, 3.6), so its lines get only the last of
 * these, and only on a line the gate wrote (modelEngineText): a BPMN rewrite
 * would turn an engine's own "unknown type" into "content the engine cannot
 * read" and lose its "send instead", and a tool word or a gate's prefix in a
 * line of its own is the model's (a value "edit_process" in a decision's
 * example, shown as "edit_model", was an input no rule matches).
 *
 * Pure: no I/O.
 */
import { sanitizeFinding } from "./sanitize.ts";

/** the Live Host's tool words (after the engine's own toolWords) and designIQ local's; longest first */
const LOCAL_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  // bpmn-cli's "`bpmn guide ops` lists every operation" and "Run `bpmn guide kinds` for the full list"
  [/the ops in edit_process's description lists/g, "describe_operations lists"],
  [/Run the kinds in edit_process's description/g, "Run describe_operations"],
  [/the kinds in edit_process's description/g, "the kinds describe_operations lists"],
  [/the ops in edit_process's description/g, "the operations describe_operations lists"],
  [/edit_process's description/g, "describe_operations"],
  [/\bget_process_outline\b/g, "get_outline"],
  [/\bedit_process\b/g, "edit_model"],
  [/\blayout_process\b/g, "layout_model"],
  [/\bvalidate_bpmn\b/g, "validate"],
  [/\bcreate_process\b/g, "create_model"],
  [/\bsave_bpmn_xml\b/g, "open_modeler"],
];

/** the Live Host's tool names in `text` replaced by designIQ local's */
export function localWords(text: string): string {
  return LOCAL_WORDS.reduce((t, [re, words]) => t.replace(re, words), text);
}

/** what the engine says of content it cannot read, without the content */
export const UNREADABLE_CONTENT = "content the engine cannot read (validate names its line)";

/** bpmn-moddle's import warnings, which quote the file (tag names, text, ids it cannot resolve) */
const IMPORT_WARNING =
  /\b(?:unparsable content|unknown type|unresolved reference|duplicate ID|unrecognized element|illegal first char|missing namespace|unknown attribute)\b[^\n]*/g;

/** E_PARSE's message: the parser's first line follows the colon */
const PARSE_FAILURE = /Cannot parse BPMN XML: .*$/;

/** a platform rule id: lower-case kebab words around one slash */
const RULE_ID = /^[a-z0-9-]+\/[a-z0-9-]+$/;

/** a platform finding as the engine words it: `[design-iq] rule element: message (hint)` */
const DESIGN_IQ_FINDING = /\[design-iq\] ([a-z0-9-]+\/[a-z0-9-]+)((?: [^\s:]+)?): .*$/;
/** a finding the document had before a change, as the engine's refusal lists it: `- [rule] message` */
const LISTED_FINDING = /^(\s*- )\[([^\]]+)\] (.*)$/;

/** a platform finding's fixed message, with the ids of `ids` its raw message names */
function fixed(ruleId: string, raw: string, ids: ReadonlySet<string> | undefined): string {
  const d = sanitizeFinding({ severity: "ERROR", ruleId, file: "", message: raw }, ids ? { ids } : {});
  return `${d.message}${d.elements.length > 0 ? ` (${d.elements.join(", ")})` : ""}`;
}

/** one line of the BPMN engine's text, in local words and without quoted source */
function line(text: string, ids: ReadonlySet<string> | undefined): string {
  // "Cannot parse BPMN XML: <the parser's first line, which quotes the file>"
  const out = localWords(text).replace(PARSE_FAILURE, "cannot read the file as BPMN XML (validate names the line)");
  return findingLine(out.replace(IMPORT_WARNING, UNREADABLE_CONTENT), ids);
}

/** a platform finding the gate reports as a line of its own, as the gate writes it: `[design-iq] rule: message` */
const GATE_FINDING = /^\[design-iq\] ([a-z0-9-]+\/[a-z0-9-]+): /;

/** a line the gate wrote (`- [rule] message`, `[design-iq] rule: message`) with its rule's fixed message; any other as it is */
function gateLine(out: string, ids: ReadonlySet<string> | undefined): string {
  const listed = LISTED_FINDING.exec(out);
  if (listed && RULE_ID.test(listed[2]!)) return `${listed[1]}[${listed[2]}] ${fixed(listed[2]!, listed[3]!, ids)}`;
  const finding = GATE_FINDING.exec(out);
  return finding ? `[design-iq] ${finding[1]}: ${fixed(finding[1]!, out, ids)}` : out;
}

/** a platform finding in a line (`- [rule] message`, `[design-iq] rule: message`) with its rule's fixed message */
function findingLine(out: string, ids: ReadonlySet<string> | undefined): string {
  const listed = LISTED_FINDING.exec(out);
  if (listed && RULE_ID.test(listed[2]!)) return `${listed[1]}[${listed[2]}] ${fixed(listed[2]!, listed[3]!, ids)}`;
  const finding = DESIGN_IQ_FINDING.exec(out);
  if (finding) {
    const at = out.slice(0, finding.index);
    return `${at}[design-iq] ${finding[1]}${finding[2]}: ${fixed(finding[1]!, out.slice(finding.index), ids)}`;
  }
  return out;
}

/**
 * Any text the engine produced (a change line, a note, a refusal), in local
 * words and without quoted source. `ids`: the element ids the model's outline
 * shows, the only ones a sanitized finding keeps.
 */
export function engineText(text: string, ids?: ReadonlySet<string>): string {
  const lines = text.split("\n");
  // E_IMPORT_LOSSY lists the import warnings it would drop, one per line: count them instead
  if (/^E_IMPORT_LOSSY\b/.test(lines[0] ?? "")) {
    const dropped = lines.filter((l) => l.startsWith("- ")).length;
    return (
      `E_IMPORT_LOSSY: the BPMN engine would drop ${dropped} ${dropped === 1 ? "part" : "parts"} of this file it ` +
      "cannot represent, so it does not write it; validate names their lines, and the file needs that fixed " +
      "first (in the BPMN modeler, open_modeler, or by the user in an editor)"
    );
  }
  return lines.map((l) => line(l, ids)).join("\n");
}

/**
 * Any text a registered engine or the gate around it produced: its own fixed
 * words pass unchanged (docs/local-designiq-phase-2.md, 3.6), and a platform
 * finding the gate lists or reports, as a line of its own, gets its rule's
 * fixed message. None of the BPMN rewrites above: no bpmn-moddle warning or BPMN
 * parser message reaches here, an engine's line that uses one of their phrases
 * ("unknown type") is its own, and so is a Live Host tool name in it.
 */
export function modelEngineText(text: string, ids?: ReadonlySet<string>): string {
  return text
    .split("\n")
    .map((l) => gateLine(l, ids))
    .join("\n");
}

/** what an engine of `notation` says, in local words: BPMN's text through engineText, a registered engine's its own */
export type EngineWords = (text: string, ids?: ReadonlySet<string>) => string;
export const engineWordsOf = (notation: string): EngineWords => (notation === "bpmn" ? engineText : modelEngineText);

/**
 * bpmn-cli's own checks in its outline ("state: N errors, M warnings (bpmn validate
 * lists them ...)"): local validate runs the platform validator, not these, so the
 * line says what they are and where they show up instead
 */
const ENGINE_STATE = /^state: ([^()]*?)(?: \(.*\))?$/;
const ENGINE_CHECKS = "engine checks: $1 (edit_model names those a change adds)";

/**
 * The engine's outline (bpmn-cli's `show` or `find` lines) in local words: its
 * `import:` lines, which quote what the importer could not read, become one
 * line that counts them, and its state line names the engine's own checks.
 */
export function engineOutlineLines(outline: string, ids?: ReadonlySet<string>): string[] {
  const lines = outline.split("\n");
  const imports = lines.filter((l) => l.startsWith("import: ")).length;
  const rest = lines
    .filter((l) => !l.startsWith("import: "))
    .map((l) => line(l, ids).replace(ENGINE_STATE, ENGINE_CHECKS));
  return imports > 0
    ? [
        `import: the engine cannot read ${imports} ${imports === 1 ? "part" : "parts"} of the file and would drop ` +
          `${imports === 1 ? "it" : "them"} on a write; validate names the lines`,
        ...rest,
      ]
    : rest;
}
