/**
 * The line side of the two DSL notations (Wardley's OWM text, Event Storming's
 * .storm text): each line's code without comments, cut the way each DSL cuts
 * them, and the part of the raw line view element may show. That part is an
 * exact substring of the file (an edit_text `find` taken from it matches) and
 * holds no comment: it runs from where the line's code starts to the first
 * comment opener, trimmed. Pure string logic, no parser.
 */
import { stormStripBlockComments } from "@designiq/notations/extract";

import type { DslLine } from "./graph.ts";

export interface SourceLine {
  /** 1-based */
  readonly line: number;
  /** the code as the DSL reads it: comments out, trimmed */
  readonly code: string;
  /** the raw line from where its code starts to the first comment opener, trimmed */
  readonly shown: string;
}

/** a line split like the DSLs split it (a CR before the line break is no part of the line) */
const splitLines = (text: string): string[] => {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
};

/** the first comment opener of `text`, outside nothing: a "/*", or a "//" that no ":" precedes (a URL) */
function firstOpener(text: string): number {
  for (let i = 0; i + 1 < text.length; i++) {
    if (text[i] !== "/") continue;
    if (text[i + 1] === "*") return i;
    if (text[i + 1] === "/" && text[i - 1] !== ":") return i;
  }
  return -1;
}

/** the shown part of a raw line whose code starts at `from` */
function shownPart(raw: string, from: number): string {
  const rest = raw.slice(from);
  const opener = firstOpener(rest);
  return (opener < 0 ? rest : rest.slice(0, opener)).trim();
}

// ── Wardley (@miragon/wardley-dsl's comment rules) ───────────────────────────
// `//` starts a line comment unless a ":" precedes it (a URL), `/* … */` a
// block comment that may span lines; both are text inside a flow value
// (`+'…'`), and a `url Name [address]` line keeps its address whole.

const flowValueEnd = (line: string, at: number): number =>
  line[at] === "'" && line[at - 1] === "+" ? line.indexOf("'", at + 1) : -1;

const URL_DEFINITION = /^\s*url\s+[^[]+\[[^\]]*\]\s*$/i;

/** a Wardley line's code without its comments; `open`: a block comment starts and does not end on it */
function wardleyStrip(line: string): { code: string; open: boolean } {
  let code = "";
  let from = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const end = flowValueEnd(line, i);
    if (end > 0) {
      i = end;
      continue;
    }
    if (line[i] !== "/") continue;
    if (line[i + 1] === "/" && line[i - 1] !== ":") return { code: code + line.slice(from, i), open: false };
    if (line[i + 1] === "*") {
      const close = line.indexOf("*/", i + 2);
      if (close < 0) return { code: code + line.slice(from, i), open: true };
      code += `${line.slice(from, i)} `;
      from = close + 2;
      i = close + 1;
    }
  }
  return { code: code + line.slice(from), open: false };
}

export function wardleyLines(text: string): SourceLine[] {
  const result: SourceLine[] = [];
  let inBlock = false;
  splitLines(text).forEach((raw, index) => {
    let start = 0;
    if (inBlock) {
      const close = raw.indexOf("*/");
      if (close < 0) {
        result.push({ line: index + 1, code: "", shown: "" });
        return;
      }
      start = close + 2;
      inBlock = false;
    }
    const rest = raw.slice(start);
    if (URL_DEFINITION.test(rest)) {
      result.push({ line: index + 1, code: rest.trim(), shown: "" });
      return;
    }
    const { code, open } = wardleyStrip(rest);
    inBlock = open;
    result.push({ line: index + 1, code: code.trim(), shown: shownPart(raw, start) });
  });
  return result;
}

// ── Event Storming (@designiq/notations' reading of the .storm DSL) ──────────
// `//` starts a line comment unless a ":" precedes it, `/* … */` a block
// comment; an apostrophe quotes a marker.

function stormWithoutLineComment(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] === "'") inQuote = !inQuote;
    else if (!inQuote && line[i] === "/" && line[i + 1] === "/" && line[i - 1] !== ":") return line.slice(0, i);
  }
  return line;
}

export function stormLines(text: string): SourceLine[] {
  const result: SourceLine[] = [];
  let inBlock = false;
  splitLines(text).forEach((raw, index) => {
    let start = 0;
    if (inBlock) {
      const close = raw.indexOf("*/");
      if (close < 0) {
        result.push({ line: index + 1, code: "", shown: "" });
        return;
      }
      start = close + 2;
      inBlock = false;
    }
    const { kept, open } = stormStripBlockComments(raw.slice(start));
    inBlock = open;
    result.push({ line: index + 1, code: stormWithoutLineComment(kept).trim(), shown: shownPart(raw, start) });
  });
  return result;
}

/** a line's first word, lower-case (both DSLs' keyword rule) */
export const keywordOf = (code: string): string => (/^[A-Za-z][\w-]*/.exec(code)?.[0] ?? "").toLowerCase();

/**
 * A source line for view element: its shown part as written (white space
 * kept, so it stays an exact substring), a longer one only its first `cap`
 * characters, which are still a substring.
 */
export function dslLine(source: SourceLine | undefined, cap: number): DslLine | undefined {
  if (!source || source.shown === "") return undefined;
  const points = Array.from(source.shown);
  return points.length <= cap
    ? { line: source.line, text: source.shown }
    : { line: source.line, text: points.slice(0, cap).join(""), cut: true };
}
