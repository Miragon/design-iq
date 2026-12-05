/**
 * applyTextEdit, the text lane of designIQ local (ADR 0010,
 * docs/local-designiq-design.md#text-lane): one exact, unique replacement in
 * a Wardley Map, an Event Storming board or a Markdown document. Pure: the
 * text in, the new text and a report of derived changes out, or a refusal in
 * the server's own words with the path. No answer carries file text, `find`
 * or `replace`; the host saves the new text through its write path. `find` and
 * `replace` are read in the file's dominant line ending (D8: a model writes "\n",
 * a file made on Windows has CRLF), so a CRLF file stays CRLF.
 */
import { byId } from "@designiq/notations";
import { markdownSections } from "@designiq/notations/markdown";

import { dominantEnding, withEnding } from "../line-endings.ts";
import { checkDslEdit, elementsOnLine } from "./dsl.ts";
import { fitRefusal, fitReport } from "./fit.ts";
import { checkMarkdownEdit, sectionAt, sectionOfMatch } from "./markdown.ts";
import { editRegion, lineAt, lineStarts } from "./region.ts";
import { TEXT_LANE, type TextEditInput, type TextEditResult } from "./types.ts";

/** occurrences counted at most: a find more frequent than this is reported as this many */
const COUNT_CAP = 1000;
/** the lines of an ambiguous find whose elements are named (the rest is counted) */
const LINES_NAMED = 20;
/** a path longer than this is cut in messages */
const PATH_SHOWN = 240;

type Refusal = Extract<TextEditResult, { ok: false }>;

const isTextLane = (notation: string): boolean => (TEXT_LANE as readonly string[]).includes(notation);

/** every start offset of `find`, overlapping ones too, up to COUNT_CAP */
function occurrences(text: string, find: string): number[] {
  const at: number[] = [];
  for (let i = text.indexOf(find); i !== -1 && at.length < COUNT_CAP; i = text.indexOf(find, i + 1)) at.push(i);
  return at;
}

/** where an ambiguous find lies: section ids for Markdown, element ids (or "line <n>") otherwise */
function matchedIds(notation: string, text: string, at: readonly number[]): string[] {
  const markdown = notation === "markdown";
  const starts = lineStarts(text, markdown);
  const lines = [...new Set(at.map((offset) => lineAt(starts, offset)))];
  if (markdown) {
    const sections = markdownSections(text);
    return [...new Set(lines.map((line) => sectionAt(sections, line)))];
  }
  const ids = [...new Set(lines.slice(0, LINES_NAMED).flatMap((line) => elementsOnLine(notation, text, line)))];
  const rest = lines.length - LINES_NAMED;
  return rest > 0 ? [...ids, `+${rest} more line(s)`] : ids;
}

/** the outcome of replacing the one occurrence of `find` in `text` with `replace` */
export function applyTextEdit(input: TextEditInput): TextEditResult {
  const { notation, text } = input;
  const ending = dominantEnding(text);
  const find = withEnding(input.find, ending);
  const replace = withEnding(input.replace, ending);
  const shownPath = input.path.length <= PATH_SHOWN ? input.path : `${input.path.slice(0, PATH_SHOWN - 1)}…`;
  const refuse = (refusal: Refusal): TextEditResult => fitRefusal(refusal);

  if (!isTextLane(notation)) {
    const label = byId(notation)?.label ?? "this notation";
    return refuse({
      ok: false,
      code: "text-edit/not-text-lane",
      message:
        `edit_text refused for ${shownPath}: it edits Wardley Maps, Event Storming boards and Markdown documents, ` +
        `not ${label} models. Use edit_model where the notation has one, or the modeler.`,
    });
  }
  if (find === "" || find === replace) {
    return refuse({
      ok: false,
      code: "text-edit/invalid",
      message: `edit_text refused for ${shownPath}: find must be non-empty and differ from replace.`,
    });
  }

  const view = notation === "markdown" ? 'view "section"' : 'view "element"';
  const at = occurrences(text, find);
  if (at.length === 0) {
    return refuse({
      ok: false,
      code: "text-edit/no-match",
      count: 0,
      message:
        `edit_text refused for ${shownPath}: find occurs nowhere in the file (the whole file was searched). ` +
        `Copy it exactly, line breaks and spaces included, from get_outline with ${view}.`,
    });
  }
  if (at.length > 1) {
    const times = at.length >= COUNT_CAP ? `${COUNT_CAP} or more times` : `${at.length} times`;
    const where = notation === "markdown" ? "sections" : "elements or lines";
    return refuse({
      ok: false,
      code: "text-edit/ambiguous",
      count: at.length,
      ids: matchedIds(notation, text, at),
      message:
        `edit_text refused for ${shownPath}: find occurs ${times} (ids lists the ${where} it occurs in) ` +
        `and must occur exactly once. Make it longer, for example the whole line from get_outline with ${view}.`,
    });
  }

  const offset = at[0]!;
  const after = text.slice(0, offset) + replace + text.slice(offset + find.length);
  const markdown = notation === "markdown";
  const region = editRegion(text, offset, find, replace, markdown, lineStarts(after, markdown).length);

  if (markdown) {
    const sections = markdownSections(text);
    const scope = sectionOfMatch(shownPath, sections, region);
    if (!scope.ok) return refuse(scope);
    const result = checkMarkdownEdit({ shownPath, before: text, after, region, sections }, scope.section);
    return result.ok ? { ...result, report: fitReport(result.report) } : refuse(result);
  }
  const result = checkDslEdit({ notation, shownPath, before: text, after, region });
  return result.ok ? { ...result, report: fitReport(result.report) } : refuse(result);
}
