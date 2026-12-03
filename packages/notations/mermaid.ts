/**
 * How Mermaid reads a diagram's text: the conventions of the pinned renderer
 * (MERMAID_VERSION, apps/web's exact version), so the validator and the web
 * app agree on ONE reading without either loading mermaid:
 *
 *   - mermaidCode        the text mermaid's diagram parsers see: its
 *                        preprocess drops the front matter, the %%{…}%%
 *                        directives and, for every type but the two that
 *                        keep them (KEEPS_COMMENTS), the %% comment lines
 *   - mermaidSourceLine  a line of that text back in the source: mermaid's
 *                        parse errors count lines of mermaidCode, so a title
 *                        in the front matter would shift every error line
 *   - mermaidFrontMatterLines
 *                        the lines the front matter takes: the errors
 *                        agentflow raises itself count them as well
 *   - mermaidHeader      the first line, the one that names the diagram type,
 *                        in a casing mermaid draws (ANY_CASE_AFTER), followed
 *                        by what its detector reads after it (HEADER_ENDS)
 *   - mermaidHeaderWord  the word of a header that names no type, as a
 *                        message quotes it
 *   - mermaidKeywordPattern, mermaidHeaderPattern
 *                        a type's header keyword in those casings, alone and
 *                        with what may follow it, for a reader that matches
 *                        it itself (the source editor)
 *
 * Syntax knowledge, not a checker: the validator turns an unknown header
 * into a finding, the web renderer (apps/web/src/lib/mermaid-render.ts) words
 * its errors with it. Pure string logic, zero-dep and browser-safe like the
 * package index (the SPA imports it). A mermaid bump fails apps/web's
 * test/mermaid-engine.test.ts until MERMAID_VERSION follows it: re-read
 * mermaid's src/preprocess.ts and its detectors against this file first, and
 * the casings its grammars read a header keyword in. The same test parses
 * every type in other casings and fails where this file reads one otherwise.
 */

/** the mermaid release this file mirrors: apps/web's exact pin */
export const MERMAID_VERSION = "12.4.1";

/**
 * Every diagram type MERMAID_VERSION renders, spelled as its header keyword
 * (its diagram detectors, minus the spellings the detector matches but the
 * grammar then refuses: a bare `architecture` or `requirement`). zenuml is
 * an external plugin mermaid does not bundle, so it is not here.
 */
export const MERMAID_DIAGRAM_TYPES: readonly string[] = [
  "flowchart",
  "flowchart-elk",
  "graph",
  "sequenceDiagram",
  "classDiagram",
  "classDiagram-v2",
  "stateDiagram",
  "stateDiagram-v2",
  "erDiagram",
  "journey",
  "gantt",
  "pie",
  "quadrantChart",
  "requirementDiagram",
  "gitGraph",
  "C4Context",
  "C4Container",
  "C4Component",
  "C4Dynamic",
  "C4Deployment",
  "mindmap",
  "timeline",
  "sankey",
  "sankey-beta",
  "xychart",
  "xychart-beta",
  "block",
  "block-beta",
  "packet",
  "packet-beta",
  "kanban",
  "architecture-beta",
  "radar-beta",
  "treemap",
  "treemap-beta",
  "info",
  "swimlane-beta",
  "treeView-beta",
  "eventmodeling",
  "ishikawa",
  "ishikawa-beta",
  "venn-beta",
  "wardley-beta",
  "cynefin-beta",
  "railroad-beta",
  "railroad-ebnf-beta",
  "railroad-abnf-beta",
  "railroad-peg-beta",
  "usecase-beta",
  "agentflow",
  "agentflow-beta",
];

// mermaid's own patterns (src/diagram-api/regexes.ts, src/diagram-api/comments.ts);
// its front matter pattern, /^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s, is
// read by frontMatterLength below in linear time
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
// and its comment lines, /^\s*%%(?!{)[^\n]+\n?/gm, by stripCommentLines: as a pattern it
// backtracks quadratically over blank lines

/**
 * The diagram types whose parser reads the comment lines too: their db sets
 * preserveCommentsWhenParsing (src/Diagram.ts), so their errors count those
 * lines. mermaid's detectors for them (src/diagrams/eventmodeling/detector.ts,
 * src/diagrams/agentflow/afDetector.ts: `agentflow`, and `agentflow-beta` as
 * its alias since 12.4), against the header line.
 */
const KEEPS_COMMENTS = /^(?:eventmodeling|agentflow(?:-beta)?(?=\s|;|$))/;

/** mermaid's default maxTextSize, which apps/web keeps (a secure key): past
 *  it, mermaid parses even those types without their comment lines */
const MAX_TEXT_SIZE = 50_000;

/**
 * The header keywords MERMAID_VERSION also draws in another casing, each with
 * the part its detector matches as written. Past that part, the detector
 * ignores case (src/diagrams/ishikawa/ishikawaDetector.ts) or matches no
 * further (src/diagrams/requirement/requirementDetector.ts stops at
 * `requirement`), and the grammar's lexer ignores case. Every other keyword
 * draws as listed only: its detector or its grammar reads it as written
 * (wardley-beta's and the railroad types' detectors ignore case, but their
 * grammars refuse `Wardley-beta`).
 */
const ANY_CASE_AFTER: ReadonlyMap<string, string> = new Map([
  ["ishikawa", ""],
  ["ishikawa-beta", ""],
  ["requirementDiagram", "requirement"],
  ["stateDiagram-v2", "stateDiagram"],
  ["xychart-beta", "xychart"],
  ["sankey-beta", "sankey"],
]);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** `text` in any casing, a character class per letter: the `i` flag would
 *  cover every keyword, and not every browser reads an inline (?i:…) group */
const anyCase = (text: string): string =>
  [...text]
    .map((character) =>
      character.toLowerCase() === character.toUpperCase()
        ? escapeRegExp(character)
        : `[${character.toLowerCase()}${character.toUpperCase()}]`,
    )
    .join("");

/**
 * The header keyword `type` (a MERMAID_DIAGRAM_TYPES entry) in every casing
 * MERMAID_VERSION draws it in, as the source of a regular expression without
 * flags or anchors: what the web app's source editor
 * (apps/web/src/lib/mermaid-monarch.ts) picks a header's family by.
 */
export function mermaidKeywordPattern(type: string): string {
  const asWritten = ANY_CASE_AFTER.get(type) ?? type;
  return escapeRegExp(asWritten) + anyCase(type.slice(asWritten.length));
}

/** what may follow a header keyword: the end of the line, a space, ":" or
 *  ";", as most detectors match the keyword alone and leave the rest to
 *  the grammar */
const HEADER_END = "(?=$|[\\s:;])";

/**
 * The detectors that read fewer characters after their keyword than
 * HEADER_END: agentflow's (src/diagrams/agentflow/afDetector.ts, since 12.4)
 * takes no ":", usecase-beta's (src/diagrams/usecase/usecaseDetector.ts)
 * neither ":" nor ";", cynefin-beta's
 * (src/diagrams/cynefin/cynefinDetector.ts) no ";". Mermaid detects no type
 * in `agentflow-beta: TB`, so the validator must not read one there either.
 */
const HEADER_ENDS: ReadonlyMap<string, string> = new Map([
  ["agentflow", "(?=$|[\\s;])"],
  ["agentflow-beta", "(?=$|[\\s;])"],
  ["usecase-beta", "(?=$|\\s)"],
  ["cynefin-beta", "(?=$|[\\s:])"],
]);

/**
 * mermaidKeywordPattern(type) followed by what its detector reads after the
 * keyword (the end of the line, a space, ":" or ";", fewer for some), as the
 * source of a regular expression without flags or anchors that matches the
 * keyword alone. mermaidHeader reads a header with it, and so does the web
 * app's source editor: the two never disagree about a header.
 */
export function mermaidHeaderPattern(type: string): string {
  return mermaidKeywordPattern(type) + (HEADER_ENDS.get(type) ?? HEADER_END);
}

/** a header keyword in a casing mermaid draws, followed by what its detector reads after it */
const HEADER = new RegExp(`^(?:${MERMAID_DIAGRAM_TYPES.map(mermaidHeaderPattern).join("|")})`);

/** a whole word that is a header keyword in a casing mermaid draws */
const KEYWORD = new RegExp(`^(?:${MERMAID_DIAGRAM_TYPES.map(mermaidKeywordPattern).join("|")})$`);

/** the listed keyword of a header keyword HEADER read in another casing */
const LISTED_BY_LOWER_CASE = new Map(MERMAID_DIAGRAM_TYPES.map((type) => [type.toLowerCase(), type]));

/** mermaid's cleanupText: line breaks to \n, tag attributes single-quoted;
 *  the line structure stays, so the source lines can be matched against it */
function cleanup(source: string): string {
  return requoteTags(source.replace(/\r\n?/g, "\n"));
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_]/.test(c);

/**
 * What mermaid's `/<(\w+)([^>]*)>/g` replace does in cleanupText (each tag's
 * attribute values single-quoted), in one pass: as a pattern, every `<` with no
 * `>` after it scanned to the end of the text, quadratic on `<a<a<a…` (review of
 * H3). A tag runs from its name to the next `>`; with no `>` after it, no later
 * tag has one either, and the scan ends.
 */
export function requoteTags(text: string): string {
  let out = "";
  let from = 0;
  let at = text.indexOf("<");
  while (at !== -1) {
    let nameEnd = at + 1;
    while (isWordChar(text[nameEnd])) nameEnd++;
    if (nameEnd === at + 1) {
      at = text.indexOf("<", at + 1);
      continue;
    }
    const close = text.indexOf(">", nameEnd);
    if (close === -1) break;
    out += text.slice(from, nameEnd) + text.slice(nameEnd, close).replace(/="([^"]*)"/g, "='$1'") + ">";
    from = close + 1;
    at = text.indexOf("<", from);
  }
  return out + text.slice(from);
}

/** the first line that is neither blank nor a bare `%%` comment (mermaid's
 *  type detection skips those too), -1 when there is none */
function headerIndex(lines: readonly string[]): number {
  return lines.findIndex((l) => l.trim() !== "" && !l.trim().startsWith("%%"));
}

const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);

/**
 * The length of the front matter mermaid's pattern (above) finds at the start of
 * `text`, 0 for none. The pattern itself backtracks quadratically over a `---`
 * followed by many line breaks and no closing `---`: 80 KB of them held a host's
 * event loop for seconds (review H3). This reads the same match in one pass.
 * `text` has `\n` line breaks only (cleanup).
 *
 * The opening: an indent (whitespace but line breaks), `---`, then a run of
 * whitespace with a line break in it; the content starts after one of those
 * breaks, the last first. The closing: a line break, the same indent, `---`, a
 * run of whitespace with a line break in it, the match ending after its last
 * break; the first closing at or after the content's start wins.
 */
export function frontMatterLength(text: string): number {
  let indentEnd = 0;
  while (indentEnd < text.length && text[indentEnd] !== "\n" && isSpace(text[indentEnd])) indentEnd++;
  const indent = text.slice(0, indentEnd);
  if (!text.startsWith("---", indentEnd)) return 0;
  let runEnd = indentEnd + 3;
  while (runEnd < text.length && isSpace(text[runEnd])) runEnd++;
  // where the content may start: after a line break of the opening run
  const starts: number[] = [];
  for (let i = indentEnd + 3; i < runEnd; i++) if (text[i] === "\n") starts.push(i + 1);
  if (starts.length === 0) return 0;
  /** where a closing at the line break `at` ends the match, or -1 */
  const closingEnd = (at: number): number => {
    const dashes = at + 1 + indent.length;
    if (!text.startsWith(indent, at + 1) || !text.startsWith("---", dashes)) return -1;
    let end = -1;
    for (let i = dashes + 3; i < text.length && isSpace(text[i]); i++) if (text[i] === "\n") end = i + 1;
    return end;
  };
  // the first closing at or after the last start
  const last = starts.at(-1)!;
  for (let at = text.indexOf("\n", last); at !== -1; at = text.indexOf("\n", at + 1)) {
    const end = closingEnd(at);
    if (end !== -1) return end;
  }
  // none: an earlier start reaches only a closing whose break lies in the opening
  // run, the one right before its indent and the `---` that ends the run
  const inRun = runEnd - 1 - indent.length;
  if (inRun >= starts[0]! && inRun < last && text[inRun] === "\n") return Math.max(closingEnd(inRun), 0);
  return 0;
}

/** where JavaScript's multiline `^` matches: after these */
const isLineBreak = (c: string | undefined): boolean => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";

/**
 * `text` without its comment lines, as mermaid's pattern (above) removes them
 * with `replace`, in one pass: from the start of a line, a run of whitespace
 * (blank lines too), `%%` not followed by `{`, the rest of the line (at least one
 * character) and its line break. A start whose run leads to no comment fails for
 * every other start in the same run, so the scan goes on after it.
 */
export function stripCommentLines(text: string): string {
  let out = "";
  let kept = 0;
  let p = 0;
  while (p <= text.length) {
    if (p > 0 && !isLineBreak(text[p - 1])) {
      // the next line start
      let next = p;
      while (next < text.length && !isLineBreak(text[next])) next++;
      if (next >= text.length) break;
      p = next + 1;
      continue;
    }
    let q = p;
    while (q < text.length && isSpace(text[q])) q++;
    if (text.startsWith("%%", q) && q + 2 < text.length && text[q + 2] !== "{" && text[q + 2] !== "\n") {
      let end = q + 2;
      while (end < text.length && text[end] !== "\n") end++;
      if (text[end] === "\n") end++;
      out += text.slice(kept, p);
      kept = end;
      if (end === p) break;
      p = end;
      continue;
    }
    // no comment from here: neither from a later start inside this run
    if (q >= text.length) break;
    p = q + 1;
  }
  return out + text.slice(kept);
}

/** past this many line breaks in one run of whitespace, mermaid's own comment
 *  pattern takes seconds (it is quadratic in the run); no diagram needs it */
const MAX_BLANK_RUN = 1000;
/** breaks times length of one run of whitespace: what mermaid's comment pattern pays */
const MAX_RUN_COST = 2_000_000;
/** `<word` with no `>` after them, or `%%{` with no `}%%`: each costs mermaid a scan to the end */
const MAX_UNCLOSED = 100;

/**
 * Why mermaid itself (the library, in a browser) should not be handed `source`,
 * or undefined: its own front matter and comment patterns are quadratic in a
 * `---` with no closing one and in a long run of blank lines. An unclosed front
 * matter mermaid fails on anyway; the line is 1-based in the source.
 */
export function mermaidSourceHazard(source: string): { line: number; message: string } | undefined {
  const text = cleanup(source);
  let indentEnd = 0;
  while (indentEnd < text.length && text[indentEnd] !== "\n" && isSpace(text[indentEnd])) indentEnd++;
  if (text.startsWith("---", indentEnd) && frontMatterLength(text) === 0) {
    return { line: 1, message: "The front matter has no closing `---` line." };
  }
  // past mermaid's maxTextSize (the web app keeps the default) it draws nothing anyway
  if (source.length > MAX_TEXT_SIZE) {
    return { line: 1, message: `Longer than the ${MAX_TEXT_SIZE} characters a diagram may have. Split it.` };
  }
  // its comment pattern scans from every line start through the run of whitespace
  // after it: the cost is the breaks of a run times its length (a multiline `^`
  // starts after every JavaScript line terminator)
  let breaks = 0;
  let runStart = 0;
  let line = 1;
  /** the line after the run's first break: its first blank line */
  let firstBlank = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    if (!isSpace(c)) {
      breaks = 0;
      continue;
    }
    if (breaks === 0) runStart = i;
    if (isLineBreak(c)) {
      if (++breaks === 1) firstBlank = line;
      if (breaks > MAX_BLANK_RUN || breaks * (i - runStart) > MAX_RUN_COST) {
        return { line: firstBlank, message: `Too many blank lines in a row. Remove them.` };
      }
    }
  }
  // its tag pattern scans from every `<word` with no `>` after it to the end, and
  // its directive pattern from every `%%{` with no `}%%` after it
  const lastClose = text.lastIndexOf(">");
  const openTags = (text.slice(lastClose + 1).match(/<[A-Za-z0-9_]/g) ?? []).length;
  const lastDirectiveEnd = text.lastIndexOf("}%%");
  const openDirectives = (text.slice(lastDirectiveEnd + 1).match(/%%\{/g) ?? []).length;
  if (openTags > MAX_UNCLOSED || openDirectives > MAX_UNCLOSED) {
    return {
      line: 1,
      message: openTags > MAX_UNCLOSED ? "Too many `<` without a closing `>`." : "Too many `%%{` without `}%%`.",
    };
  }
  return undefined;
}

/** mermaid's preprocess (src/preprocess.ts), step by step */
function preprocess(source: string) {
  const text = cleanup(source);
  const frontMatter = text.slice(0, frontMatterLength(text));
  const body = text.slice(frontMatter.length);
  const withComments = body.replace(DIRECTIVE, "");
  const cleaned = stripCommentLines(withComments).trimStart();
  const cleanedLines = cleaned.split("\n");
  const header = cleanedLines[headerIndex(cleanedLines)]?.trim() ?? "";
  const keepsComments = KEEPS_COMMENTS.test(header) && withComments.length <= MAX_TEXT_SIZE;
  return {
    text,
    frontMatterLines: frontMatter.split("\n").length - 1,
    body,
    keepsComments,
    code: keepsComments ? withComments : cleaned,
  };
}

/** The text mermaid's diagram parser reads: the source after mermaid's
 *  preprocess, its front matter and directives removed and, for all but the
 *  KEEPS_COMMENTS types, its comment lines and leading whitespace too. */
export function mermaidCode(source: string): string {
  return preprocess(source).code;
}

/** The lines the front matter takes (mermaid's frontmatterLineOffset). */
export function mermaidFrontMatterLines(source: string): number {
  return preprocess(source).frontMatterLines;
}

/**
 * The 1-based source line of the 1-based line `codeLine` of mermaidCode(source).
 * The preprocess only removes lines (and joins the two ends of a directive
 * that spans lines), so the code is the source's lines in order: each code
 * line is matched to the next source line with the same text. A line the
 * preprocess rewrote matches nothing and takes the next line; a line past the
 * end clamps to the last one. Code that kept its comment lines lost no line
 * but the front matter's and a directive's inner line breaks, so its lines
 * are counted instead: matching by text would take a line a directive
 * emptied for a later blank line.
 */
export function mermaidSourceLine(source: string, codeLine: number): number {
  const { text, frontMatterLines, body, keepsComments, code } = preprocess(source);
  const sourceLines = text.split("\n").map((l) => l.trim());
  if (keepsComments) {
    const joined = new Set<number>();
    for (const directive of body.matchAll(DIRECTIVE)) {
      for (let i = directive.index; i < directive.index + directive[0].length; i++) {
        if (body[i] === "\n") joined.add(i);
      }
    }
    let line = frontMatterLines;
    for (let i = 0, breaks = 0; i < body.length && breaks < codeLine - 1; i++) {
      if (body[i] !== "\n") continue;
      line++;
      if (!joined.has(i)) breaks++;
    }
    return Math.min(line, sourceLines.length - 1) + 1;
  }
  const codeLines = code.split("\n");
  // where each trimmed text stands in the source, ascending: a code line finds its
  // source line by a search, not a walk to the end (quadratic on lines a directive
  // rewrote, which match no source line; review of H3)
  const linesOf = new Map<string, number[]>();
  sourceLines.forEach((text, i) => (linesOf.get(text) ?? linesOf.set(text, []).get(text)!).push(i));
  /** the first line at or after `from` whose text is `text`, or -1 */
  const firstAt = (text: string, from: number): number => {
    const lines = linesOf.get(text);
    if (!lines) return -1;
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid]! < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < lines.length ? lines[lo]! : -1;
  };
  // the code starts after the front matter (the match ends on its last line
  // break): a YAML line must never be taken for a line of the diagram
  let next = frontMatterLines;
  let at = next;
  for (let i = 0; i < Math.min(codeLine, codeLines.length); i++) {
    const k = firstAt(codeLines[i]!.trim(), next);
    at = k !== -1 ? k : next;
    next = at + 1;
  }
  return Math.min(at, sourceLines.length - 1) + 1;
}

export interface MermaidHeader {
  /** 1-based source line */
  line: number;
  /** the header line's text, trimmed */
  text: string;
  /** the MERMAID_DIAGRAM_TYPES keyword it starts with, before what that
   *  type's detector reads after it, spelled as listed (`Ishikawa` names
   *  `ishikawa`), undefined when none (`agentflow-beta: TB` names none) */
  diagramType: string | undefined;
}

/**
 * The line that names the diagram type: the first line of mermaidCode that
 * is neither blank nor a bare `%%` comment (mermaid's type detection skips
 * those too). undefined when there is none: the source is empty, or nothing
 * but front matter, directives and comments.
 */
export function mermaidHeader(source: string): MermaidHeader | undefined {
  const lines = mermaidCode(source).split("\n");
  const index = headerIndex(lines);
  if (index < 0) return undefined;
  const text = lines[index]!.trim();
  const keyword = HEADER.exec(text)?.[0];
  return {
    line: mermaidSourceLine(source, index + 1),
    text,
    diagramType: keyword === undefined ? undefined : LISTED_BY_LOWER_CASE.get(keyword.toLowerCase()),
  };
}

/**
 * The word of a header line (MermaidHeader.text) that a message quotes when
 * the header names no type: the text up to a space, ":" or ";", one
 * character further where a keyword stands before a ":" or ";" its detector
 * does not read (`agentflow-beta:`), since the keyword alone is a type.
 */
export function mermaidHeaderWord(text: string): string {
  const word = /^[^\s:;]*/.exec(text)![0];
  return KEYWORD.test(word) && !HEADER.test(text) ? text.slice(0, word.length + 1) : word;
}
