/**
 * The text lane's guard for Markdown (docs/local-designiq-design.md#text-lane):
 * a document has no extractor, so an edit stays inside one section (a heading
 * and the lines up to the next heading, markdownSections), must leave the
 * heading tree outside that section as it was and must neither open nor break
 * a code fence (markdownFences). The report names the section and the
 * headings the edit added, removed or renamed, never text. Pure.
 */
import {
  markdownFences,
  markdownHtmlBlocks,
  type MarkdownSection,
  markdownSections,
} from "@designiq/notations/markdown";

import { afterLineOf, type EditRegion, inAfterRegion } from "./region.ts";
import type { TextEditReport, TextEditResult } from "./types.ts";

/** the id of the section a line lies in; "s0" before the first heading (also when it holds only blank lines) */
export function sectionAt(sections: readonly MarkdownSection[], line: number): string {
  let id = "s0";
  for (const section of sections) {
    if (section.level === 0) continue;
    if (section.line > line) break;
    id = section.id;
  }
  return id;
}

/** what each line is to the code fences: an opening run, content, a closing run, or nothing ("") */
function fenceRoles(text: string): { role: (line: number) => string; unclosed: number } {
  const roles = new Map<number, string>();
  let unclosed = 0;
  for (const fence of markdownFences(text)) {
    roles.set(fence.line, "open");
    const lastContent = fence.closed ? fence.endLine - 1 : fence.endLine;
    for (let line = fence.line + 1; line <= lastContent; line++) roles.set(line, "content");
    if (fence.closed) roles.set(fence.endLine, "close");
    else unclosed++;
  }
  return { role: (line) => roles.get(line) ?? "", unclosed };
}

/** which lines lie in a raw HTML block (a comment, a raw tag), and how many blocks nothing ends */
function htmlLines(text: string): { inside: (line: number) => boolean; unclosed: number } {
  const lines = new Set<number>();
  let unclosed = 0;
  for (const block of markdownHtmlBlocks(text)) {
    for (let line = block.line; line <= block.endLine; line++) lines.add(line);
    if (!block.closed) unclosed++;
  }
  return { inside: (line) => lines.has(line), unclosed };
}

/** the headings outside the edit, each with its level, text and parent (the index of an outside
 *  heading, "edited" for one in the edit, "" for none): equal before and after when the tree is */
function outsideTree(sections: readonly MarkdownSection[], inEdit: (line: number) => boolean): string[] {
  const headings = sections.filter((s) => s.level > 0);
  const outside = headings.filter((s) => !inEdit(s.line));
  const index = new Map(outside.map((s, i) => [s.id, i]));
  const lineOf = new Map(headings.map((s) => [s.id, s.line]));
  return outside.map((s) => {
    const parentLine = s.parent === undefined ? undefined : lineOf.get(s.parent);
    const parent =
      s.parent === undefined
        ? ""
        : parentLine !== undefined && inEdit(parentLine)
          ? "edited"
          : String(index.get(s.parent));
    return JSON.stringify([s.level, s.heading, parent]);
  });
}

export interface MarkdownEdit {
  /** the path as messages show it */
  readonly shownPath: string;
  readonly before: string;
  readonly after: string;
  readonly region: EditRegion;
  /** the sections of `before` */
  readonly sections: readonly MarkdownSection[];
}

/** the section a `find` lies in, or the refusal when it spans more than one */
export function sectionOfMatch(
  shownPath: string,
  sections: readonly MarkdownSection[],
  region: EditRegion,
): { ok: true; section: string } | Extract<TextEditResult, { ok: false }> {
  const first = sectionAt(sections, region.start);
  const last = sectionAt(sections, region.end);
  if (first === last) return { ok: true, section: first };
  return {
    ok: false,
    code: "text-edit/spans-sections",
    message:
      `edit_text refused for ${shownPath}: find spans sections ${first} to ${last}. ` +
      `edit_text changes one section per call: get_outline with view "section" shows the text of one.`,
  };
}

/** the outcome of a Markdown edit inside `section`: the new text and its report, or the refusal */
export function checkMarkdownEdit(edit: MarkdownEdit, section: string): TextEditResult {
  const { shownPath, before, after, region, sections } = edit;

  // 1. every line outside the edit keeps its part in the code fences, and no fence is left open
  const fencesBefore = fenceRoles(before);
  const fencesAfter = fenceRoles(after);
  const beforeLines = before.split(/\r\n|\r|\n/).length;
  let broken = fencesAfter.unclosed > fencesBefore.unclosed;
  for (let line = 1; line <= beforeLines && !broken; line++) {
    const then = afterLineOf(region, line);
    if (then !== undefined && fencesBefore.role(line) !== fencesAfter.role(then)) broken = true;
  }
  if (broken) {
    const what =
      fencesAfter.unclosed > fencesBefore.unclosed
        ? "opens a code fence that nothing closes"
        : "breaks a code fence, so lines outside it would move into or out of a code block";
    return {
      ok: false,
      code: "text-edit/fence",
      message:
        `edit_text refused for ${shownPath}: the edit in section ${section} ${what}. ` +
        "Keep each fence's opening and closing run inside the replacement, or leave both as they are. Nothing was changed.",
    };
  }

  // 2. every line outside the edit stays in raw HTML or out of it: an HTML comment or a raw tag
  //    the edit leaves open swallows what follows, headings included, in the rendered view
  const htmlBefore = htmlLines(before);
  const htmlAfter = htmlLines(after);
  let swallowed = htmlAfter.unclosed > htmlBefore.unclosed;
  for (let line = 1; line <= beforeLines && !swallowed; line++) {
    const then = afterLineOf(region, line);
    if (then !== undefined && htmlBefore.inside(line) !== htmlAfter.inside(then)) swallowed = true;
  }
  if (swallowed) {
    return {
      ok: false,
      code: "text-edit/html-block",
      message:
        `edit_text refused for ${shownPath}: the edit in section ${section} opens or ends a raw HTML block ` +
        "(an HTML comment or tag at a line's start), so lines outside it would move into or out of raw HTML and " +
        "the rendered view would hide or show them. Close the comment or tag inside the replacement. Nothing was changed.",
    };
  }

  // 3. the headings outside the edit keep their levels, texts and parents
  const sectionsAfter = markdownSections(after);
  const treeBefore = outsideTree(sections, (line) => line >= region.start && line <= region.end);
  const treeAfter = outsideTree(sectionsAfter, (line) => inAfterRegion(region, line));
  if (treeBefore.length !== treeAfter.length || treeBefore.some((h, i) => h !== treeAfter[i])) {
    return {
      ok: false,
      code: "text-edit/heading-tree",
      message:
        `edit_text refused for ${shownPath}: the edit in section ${section} changes the heading tree outside it ` +
        "(a heading it adds, removes or re-levels would move the sections around it). " +
        "Change other sections' headings in their own calls. Nothing was changed.",
    };
  }

  // the headings inside the edit, before and after, by level and text: what the report names
  const headingsIn = (list: readonly MarkdownSection[], inEdit: (line: number) => boolean): MarkdownSection[] =>
    list.filter((s) => s.level > 0 && inEdit(s.line));
  const keyOf = (s: MarkdownSection): string => `${s.level}\u0000${s.heading}`;
  const was = headingsIn(sections, (line) => line >= region.start && line <= region.end);
  const now = headingsIn(sectionsAfter, (line) => inAfterRegion(region, line));
  const left = [...now];
  const removed = was.filter((h) => {
    const i = left.findIndex((n) => keyOf(n) === keyOf(h));
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
  // a heading's text, with its "#" run where the edit changed a level (a text on both sides)
  const marked = (s: MarkdownSection): string => `${"#".repeat(s.level)} ${s.heading}`;
  const texts = (list: readonly MarkdownSection[]): Set<string> => new Set(list.map((s) => s.heading));
  const shown = (s: MarkdownSection, other: ReadonlySet<string>): string =>
    other.has(s.heading) ? marked(s) : s.heading;
  // one heading out and one in: the edit renamed it, or re-levelled it ("## B" to "# B")
  const renamed =
    removed.length === 1 && left.length === 1
      ? [
          removed[0]!.level === left[0]!.level
            ? { from: removed[0]!.heading, to: left[0]!.heading }
            : { from: marked(removed[0]!), to: marked(left[0]!) },
        ]
      : [];
  const report: TextEditReport = {
    added: renamed.length > 0 ? [] : left.map((s) => shown(s, texts(removed))),
    removed: renamed.length > 0 ? [] : removed.map((s) => shown(s, texts(left))),
    renamed,
    edgesAdded: [],
    edgesRemoved: [],
    section,
    warnings: [],
  };
  return { ok: true, text: after, report };
}
