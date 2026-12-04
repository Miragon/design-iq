/**
 * A Markdown document's outline: its section tree (ids s0..sN from
 * markdownSections, headings, line ranges, fences), and view section, the
 * text of one section paged at SECTION_PAGE bytes: the one view besides an
 * element's DSL line that carries file text (ADR 0010, decided 2026-12-04).
 * A page holds the section's lines as written, line breaks included, so a
 * part of it is an exact edit_text `find`.
 */
import {
  type MarkdownFence,
  markdownFences,
  type MarkdownSection,
  markdownSections,
} from "@designiq/notations/markdown";

import { type Block, cut, cutBytes, fitBlocks, utf8Bytes } from "./budget.ts";
import { clampDepth, idList, resolveIn, type ViewContext } from "./graph.ts";
import { ITEM_TEXT_CAP, type OutlineResult, type OutlineView, SECTION_PAGE } from "./types.ts";

export interface MarkdownModel {
  readonly sections: readonly MarkdownSection[];
  readonly fences: readonly MarkdownFence[];
  /** each line's start and end offset (the end before its line break) */
  readonly lines: ReadonlyArray<readonly [start: number, end: number]>;
  readonly text: string;
}

/** a fence's language as the outline shows it: a plain word, else "other" ("plain" for a bare fence) */
const language = (fence: MarkdownFence): string =>
  fence.lang === "" ? "plain" : /^[a-z0-9][a-z0-9+#._-]{0,19}$/.test(fence.lang) ? fence.lang : "other";

/** the lines as markdownSections counts them, with their offsets in the text */
function lineOffsets(text: string): Array<readonly [number, number]> {
  const lines: Array<readonly [number, number]> = [];
  const breaks = /\r\n|\r|\n/g;
  let start = 0;
  for (let match = breaks.exec(text); match !== null; match = breaks.exec(text)) {
    lines.push([start, match.index]);
    start = match.index + match[0].length;
  }
  lines.push([start, text.length]);
  if (lines.length > 1 && start === text.length) lines.pop();
  return lines;
}

export function markdownModel(text: string): MarkdownModel {
  return { sections: markdownSections(text), fences: markdownFences(text), lines: lineOffsets(text), text };
}

export function markdownCounts(model: MarkdownModel): Record<string, number> {
  return { sections: model.sections.length, fences: model.fences.length, lines: model.lines.length };
}

const indent = (lines: readonly string[]): string[] => lines.map((line) => `  ${line}`);

function heading(section: MarkdownSection): string {
  return section.level === 0
    ? `${section.id} (before the first heading)`
    : `${section.id} ${"#".repeat(section.level)} ${cut(section.heading || "(empty heading)")}`;
}

function fencesIn(model: MarkdownModel, section: MarkdownSection): MarkdownFence[] {
  return model.fences.filter((fence) => fence.line >= section.line && fence.line <= section.endLine);
}

function sectionLine(model: MarkdownModel, section: MarkdownSection, nested = true): string {
  const fences = fencesIn(model, section);
  const fenceNote =
    fences.length > 0
      ? ` · ${fences.length} ${fences.length === 1 ? "fence" : "fences"} ${fences.map(language).join(", ")}`
      : "";
  const depth = nested ? "  ".repeat(Math.max(0, section.level - 1)) : "";
  return `${depth}${heading(section)} · lines ${section.line}-${section.endLine}${fenceNote}`;
}

/** the section's lines as written: from its first line's start to its last line's end */
function sectionText(model: MarkdownModel, section: MarkdownSection): string {
  const first = model.lines[section.line - 1];
  const last = model.lines[section.endLine - 1];
  return first && last ? model.text.slice(first[0], last[1]) : "";
}

/** room for the page's digits in the line above it */
const DIGITS_RESERVE = 24;

/** the section's text in pages of at most `capacity` UTF-8 bytes, cut between lines where a line fits */
function pages(text: string, capacity: number): string[] {
  const room = Math.max(64, capacity);
  const result: string[] = [];
  let page = "";
  let used = 0;
  const pieces = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)?.filter((piece) => piece !== "") ?? [];
  for (const piece of pieces) {
    let rest = piece;
    while (rest !== "") {
      const width = utf8Bytes(rest);
      if (used + width <= room) {
        page += rest;
        used += width;
        rest = "";
      } else if (used > 0) {
        result.push(page);
        page = "";
        used = 0;
      } else {
        const head = cutBytes(rest, room) || Array.from(rest)[0]!;
        result.push(head);
        rest = rest.slice(head.length);
      }
    }
  }
  if (page !== "" || result.length === 0) result.push(page);
  return result;
}

function children(model: MarkdownModel, id: string): MarkdownSection[] {
  return model.sections.filter((s) => s.parent === id);
}

function resolve(model: MarkdownModel, wanted: string, ctx: ViewContext) {
  const resolved = resolveIn(
    model.sections.map((s) => (s.heading ? { id: s.id, name: s.heading } : { id: s.id })),
    wanted,
    ctx,
  );
  return resolved.ok ? ({ ok: true, section: model.sections[resolved.index]! } as const) : resolved;
}

function done(ctx: ViewContext, blocks: Block[], counts = ctx.counts): OutlineResult {
  const cutSomewhere = blocks.some((block) => [...block.head, ...block.body].some((line) => line.includes("…")));
  const all = cutSomewhere
    ? [
        ...blocks,
        { head: [`… marks a heading cut at ${ITEM_TEXT_CAP} characters; view section shows it whole.`], body: [] },
      ]
    : blocks;
  const fitted = fitBlocks(ctx.header, all, ctx.budget);
  return { ok: true, text: fitted.text, truncated: fitted.truncated, counts };
}

/** a section's pages and the line above each: together with the header at most SECTION_PAGE bytes */
function sectionPages(model: MarkdownModel, section: MarkdownSection, header: string) {
  const meta = (n: number, m: number): string =>
    `${heading(section)} · lines ${section.line}-${section.endLine} · page ${n} of ${m}` +
    (n < m ? ` (next: view section ${section.id} page ${n + 1})` : "");
  const capacity = SECTION_PAGE - utf8Bytes(header) - 1 - utf8Bytes(meta(1, 2)) - DIGITS_RESERVE - 1;
  return { pages: pages(sectionText(model, section), capacity), meta };
}

function sectionView(
  model: MarkdownModel,
  wanted: string,
  pageAsked: number | undefined,
  ctx: ViewContext,
): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const section = resolved.section;
  const { pages: all, meta } = sectionPages(model, section, ctx.header);
  const page = Math.max(1, Math.floor(Number.isFinite(pageAsked) ? pageAsked! : 1));
  if (page > all.length) {
    return ctx.refuse(
      "outline/unknown",
      `No page ${page} of section ${section.id} in ${ctx.path}: it has ${all.length}.`,
    );
  }
  return {
    ok: true,
    text: `${ctx.header}\n${meta(page, all.length)}\n${all[page - 1]}`,
    truncated: false,
    counts: { ...ctx.counts, page, pages: all.length },
  };
}

function elementView(model: MarkdownModel, wanted: string, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const section = resolved.section;
  const bytes = utf8Bytes(sectionText(model, section));
  const count = sectionPages(model, section, ctx.header).pages.length;
  const lines = [`${sectionLine(model, section, false)} · ${bytes} bytes`];
  const parent = model.sections.find((s) => s.id === section.parent);
  if (parent) lines.push(`in ${heading(parent)}`);
  const kids = children(model, section.id);
  if (kids.length > 0) lines.push(`holds ${idList(kids.map((k) => k.id))}`);
  lines.push(`view section ${section.id} shows its text (${count} ${count === 1 ? "page" : "pages"})`);
  const fences = fencesIn(model, section).map(
    (fence) => `fence lines ${fence.line}-${fence.endLine} ${language(fence)}${fence.closed ? "" : " (not closed)"}`,
  );
  return done(ctx, [{ head: lines, body: fences, more: (n) => `${n} more fences (use view section ${section.id})` }]);
}

function scope(model: MarkdownModel, wanted: string, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const section = resolved.section;
  const body: string[] = [];
  const walk = (id: string, level: number): void => {
    for (const child of children(model, id)) {
      body.push(`${"  ".repeat(level)}${sectionLine(model, child, false)}`);
      walk(child.id, level + 1);
    }
  };
  walk(section.id, 1);
  return done(ctx, [
    {
      head: [sectionLine(model, section, false), body.length > 0 ? `holds (${body.length}):` : "holds no subsection"],
      body,
      more: (n) => `${n} more sections (use view scope on one of them)`,
    },
  ]);
}

function around(model: MarkdownModel, wanted: string, depthAsked: number | undefined, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const depth = clampDepth(depthAsked);
  const at = model.sections.indexOf(resolved.section);
  const shown = new Set<string>();
  for (let s: MarkdownSection | undefined = resolved.section; s; s = model.sections.find((p) => p.id === s!.parent))
    shown.add(s.id);
  model.sections.slice(Math.max(0, at - depth), at + depth + 1).forEach((s) => shown.add(s.id));
  const lines = model.sections.filter((s) => shown.has(s.id)).map((s) => sectionLine(model, s));
  return done(ctx, [
    {
      head: [
        `around ${resolved.section.id}, depth ${depth}: its ancestors and ${depth} ${depth === 1 ? "section" : "sections"} either side`,
      ],
      body: indent(lines),
      more: (n) => `${n} more sections (use a smaller depth)`,
    },
  ]);
}

function find(model: MarkdownModel, text: string, ctx: ViewContext): OutlineResult {
  const needle = text.toLowerCase();
  const hits = model.sections.filter((s) => [s.id, s.heading, "section"].some((v) => v.toLowerCase().includes(needle)));
  return done(
    ctx,
    [
      {
        head: [
          `${hits.length} ${hits.length === 1 ? "match" : "matches"} for "${cut(text, ITEM_TEXT_CAP)}" (id or heading):`,
        ],
        body: indent(hits.map((s) => sectionLine(model, s, false))),
        more: (n) => `${n} more matches (use a longer text)`,
      },
    ],
    { ...ctx.counts, matches: hits.length },
  );
}

function overview(model: MarkdownModel, ctx: ViewContext): OutlineResult {
  if (model.sections.length === 0) return done(ctx, [{ head: ["no sections (the document is empty)"], body: [] }]);
  return done(ctx, [
    {
      head: [`sections (${model.sections.length}):`],
      body: indent(model.sections.map((s) => sectionLine(model, s))),
      more: (n) => `${n} more sections (use view scope, find or section)`,
    },
  ]);
}

export function markdownView(model: MarkdownModel, view: OutlineView, ctx: ViewContext): OutlineResult {
  switch (view.kind) {
    case "overview":
      return overview(model, ctx);
    case "section":
      return sectionView(model, view.id, view.page, ctx);
    case "element":
      return elementView(model, view.id, ctx);
    case "scope":
      return scope(model, view.id, ctx);
    case "around":
      return around(model, view.id, view.depth, ctx);
    case "find":
      return find(model, view.text, ctx);
    default:
      return ctx.refuse(
        "outline/view-not-supported",
        `View ${view.kind} does not apply to a Markdown document (${ctx.path}); use overview, section, element, scope, around or find.`,
      );
  }
}
