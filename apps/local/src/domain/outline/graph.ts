/**
 * The graph outline every notation with elements and links shares (Wardley,
 * Team Topology, Event Storming, Context Map, Value Chain, Board): elements by
 * type with their names, links as "a -> b (label)", containers, and the views
 * overview, element, around, scope and find over them. A notation module turns
 * its ModelGraph into a GraphModel; nothing here reads a file.
 *
 * One line grammar, bpmn-cli's: `<type> <id> "<name>" <details>`, free text
 * after " · ". Every part of a line a file writes is cut: the type, the id, the
 * name, what an element is on or in, a link's ends and id at ITEM_TEXT_CAP
 * characters, the free text and a link's label at the cap the view gives
 * (ITEM_TEXT_CAP, view element ELEMENT_TEXT_CAP). A file the schema model
 * refuses can write any text where a kind word belongs: a Team Topology team's
 * or a board node's type is cut here, and the free-text parts of a detail (a
 * Value Chain connection's type, a Context Map pattern, its list of roles, a
 * team or a model it names) where its producer builds it, so a detail of short
 * parts stays whole and keeps its last facts. A cut ends in "…", the outline
 * then in CUT_NOTE, which names what view element shows further (the free text
 * and a link's label), so it holds after a cut id, name or type too; a model
 * with a link no view opens (no id) ends in FREE_TEXT_CUT_NOTE instead.
 */
import { closestElements } from "@designiq/notations/elements";

import { withArticle } from "../article.ts";
import {
  type Block,
  cut,
  CUT_NOTE,
  ELEMENT_TEXT_CAP,
  fitBlocks,
  type FittedText,
  FREE_TEXT_CUT_NOTE,
} from "./budget.ts";
import { ITEM_TEXT_CAP, type OutlineResult, type OutlineView } from "./types.ts";

export interface Item {
  readonly id: string;
  /** the notation's element type, as find matches it; can be a file's free text (itemLine cuts it) */
  readonly type: string;
  /** the overview block it is listed in; absent: counted, not listed */
  readonly block?: string;
  readonly name?: string;
  /** derived ("evo 0.62 vis 0.40 (product)", "collaboration"): never file syntax; a part a file writes (a team,
   *  a model) is cut at ITEM_TEXT_CAP where the producer builds it, and the detail is shown whole */
  readonly detail?: string;
  /** free text (a description, a note, an annotation) */
  readonly text?: string;
  /** what it is pinned or attached to */
  readonly on?: string;
  /** the container it sits in (a group, a pipeline) */
  readonly in?: string;
}

export interface Link {
  /** an id the document itself keeps: such a link is addressable by view element and found by find */
  readonly id?: string;
  readonly from: string;
  readonly to: string;
  /** a label the author wrote: free text */
  readonly label?: string;
  /** derived: the kind and its decoration ("flow", "customer-supplier · upstream OHS"); a part a file writes (a
   *  kind, a role, a technology) is cut and a list bounded where the producer builds it, and the detail is shown whole */
  readonly detail?: string;
  /** free text (a description) */
  readonly text?: string;
}

export interface BlockSpec {
  readonly key: string;
  readonly title: string;
}

/** one source line of an element in view element (Wardley, Event Storming) */
export interface DslLine {
  /** 1-based */
  readonly line: number;
  /** the line's own text without comments: an exact part of the file */
  readonly text: string;
  /** whether `text` is only the line's first ELEMENT_TEXT_CAP characters */
  readonly cut?: boolean;
}

export interface GraphModel {
  /** the model's own title, null when it carries none */
  readonly title: string | null;
  /** short derived facts shown after the title ("level process") */
  readonly titleDetail?: string;
  readonly blocks: readonly BlockSpec[];
  readonly items: readonly Item[];
  readonly links: readonly Link[];
  readonly linkNoun: readonly [singular: string, plural: string];
  /** lines after the outline (a parse warning), already safe */
  readonly notes?: readonly string[];
  /** container id → what it holds, besides the items whose `in` or `on` names it */
  readonly holds?: ReadonlyMap<string, readonly string[]>;
  /** pairs of ids the notation relates without a link (a Team Topology interaction and each
   *  team it sits between): view around walks them */
  readonly ties?: ReadonlyArray<readonly [string, string]>;
  /** element id → its neighbours in words, already safe (a Team Topology team: the teams its
   *  interactions connect it to); view element lists them */
  readonly neighbours?: ReadonlyMap<string, readonly string[]>;
  /** view element: the element's own DSL lines */
  readonly dslLines?: (item: Item) => readonly DslLine[];
}

export type Refuse = (code: Extract<OutlineResult, { ok: false }>["code"], message: string) => OutlineResult;

export interface ViewContext {
  readonly header: string;
  readonly path: string;
  readonly budget: number;
  /** the bytes a Markdown section's page may take, the header and the line above it included */
  readonly page: number;
  readonly counts: Readonly<Record<string, number>>;
  readonly refuse: Refuse;
}

/** an element's line: every part cut at ITEM_TEXT_CAP but the detail (its producer's), its free text (when `withText`) at `cap` */
export function itemLine(item: Item, cap: number = ITEM_TEXT_CAP, withText = true): string {
  const parts = [cut(item.type, ITEM_TEXT_CAP), cut(item.id, ITEM_TEXT_CAP)];
  if (item.name) parts.push(`"${cut(item.name, ITEM_TEXT_CAP)}"`);
  if (item.detail) parts.push(item.detail);
  if (item.on) parts.push(`on ${cut(item.on, ITEM_TEXT_CAP)}`);
  if (item.in) parts.push(`in ${cut(item.in, ITEM_TEXT_CAP)}`);
  const line = parts.join(" ");
  return withText && item.text ? `${line} · ${cut(item.text, cap)}` : line;
}

/** a link's line: its id and ends cut at ITEM_TEXT_CAP, its detail as its producer built it, its label and free text at `cap` */
export function linkLine(link: Link, cap: number = ITEM_TEXT_CAP): string {
  const parts = [`${cut(link.from, ITEM_TEXT_CAP)} -> ${cut(link.to, ITEM_TEXT_CAP)}`];
  if (link.label) parts.push(`(${cut(link.label, cap)})`);
  if (link.detail) parts.push(link.detail);
  const line = (link.id ? `${cut(link.id, ITEM_TEXT_CAP)}: ` : "") + parts.join(" ");
  return link.text ? `${line} · ${cut(link.text, cap)}` : line;
}

const indent = (lines: readonly string[], by = "  "): string[] => lines.map((line) => `${by}${line}`);

/**
 * The fitted outline plus the cut note when a listed text was cut. A link
 * without an id (Wardley, Event Storming) is opened by no view, so the note
 * of a model with one promises no more of a link's label.
 */
function finish(model: GraphModel, ctx: ViewContext, blocks: Block[], counts = ctx.counts): OutlineResult {
  const cutSomewhere = blocks.some((block) => [...block.head, ...block.body].some((line) => line.includes("…")));
  const note = model.links.every((link) => link.id !== undefined) ? CUT_NOTE : FREE_TEXT_CUT_NOTE;
  const all: Block[] = cutSomewhere ? [...blocks, { head: [note], body: [] }] : blocks;
  const fitted: FittedText = fitBlocks(ctx.header, all, ctx.budget);
  return { ok: true, text: fitted.text, truncated: fitted.truncated, counts };
}

/** the items each container holds: its `holds` plus every item whose `in` or `on` names it */
function containment(model: GraphModel): Map<string, string[]> {
  const holds = new Map<string, string[]>();
  for (const [id, children] of model.holds ?? []) holds.set(id, [...children]);
  for (const item of model.items) {
    for (const parent of [item.in, item.on]) {
      if (parent === undefined) continue;
      const list = holds.get(parent) ?? [];
      if (!list.includes(item.id)) list.push(item.id);
      holds.set(parent, list);
    }
  }
  return holds;
}

export type Resolved = { kind: "item"; item: Item } | { kind: "link"; link: Link };

/**
 * An element by id, else by its name (exact, then ignoring case). A name more
 * than one element carries is refused with their ids; an unknown one with the
 * closest ids. Messages list ids only.
 */
export function resolveIn(
  candidates: ReadonlyArray<{ id: string; name?: string }>,
  wanted: string,
  ctx: Pick<ViewContext, "path" | "refuse">,
): { ok: true; index: number } | { ok: false; result: OutlineResult } {
  const byId = candidates.findIndex((c) => c.id === wanted);
  if (byId >= 0) return { ok: true, index: byId };
  for (const same of [
    (name: string) => name === wanted,
    (name: string) => name.toLowerCase() === wanted.toLowerCase(),
  ]) {
    const hits = candidates.flatMap((c, index) => (c.name !== undefined && same(c.name) ? [index] : []));
    if (hits.length === 1) return { ok: true, index: hits[0]! };
    if (hits.length > 1) {
      const ids = hits.map((index) => candidates[index]!.id);
      return {
        ok: false,
        result: ctx.refuse(
          "outline/ambiguous",
          `"${cut(wanted, ITEM_TEXT_CAP)}" names ${ids.length} elements in ${ctx.path}: ${idList(ids)}. Pass one id.`,
        ),
      };
    }
  }
  const closest = closestElements(
    candidates.map((c) => (c.name === undefined ? { id: c.id } : { id: c.id, name: c.name })),
    wanted,
  ).map((c) => c.id);
  return {
    ok: false,
    result: ctx.refuse(
      "outline/unknown",
      `No element "${cut(wanted, ITEM_TEXT_CAP)}" in ${ctx.path}.` +
        (closest.length > 0 ? ` Closest ids: ${idList(closest)}.` : "") +
        " Use view find to list ids.",
    ),
  };
}

/** ids for a message: at most 20, cut, then "+N more" */
export function idList(ids: readonly string[]): string {
  const shown = ids.slice(0, 20).map((id) => cut(id, ITEM_TEXT_CAP));
  return ids.length > 20 ? `${shown.join(", ")} +${ids.length - 20} more` : shown.join(", ");
}

function resolve(
  model: GraphModel,
  wanted: string,
  ctx: ViewContext,
): { ok: true; found: Resolved } | { ok: false; result: OutlineResult } {
  const links = model.links.filter((link) => link.id !== undefined);
  const candidates = [
    ...model.items.map((item) => ({ id: item.id, ...(item.name ? { name: item.name } : {}) })),
    ...links.map((link) => ({ id: link.id! })),
  ];
  const resolved = resolveIn(candidates, wanted, ctx);
  if (!resolved.ok) return resolved;
  return resolved.index < model.items.length
    ? { ok: true, found: { kind: "item", item: model.items[resolved.index]! } }
    : { ok: true, found: { kind: "link", link: links[resolved.index - model.items.length]! } };
}

const plural = (n: number, [singular, many]: readonly [string, string]): string => `${n} ${n === 1 ? singular : many}`;

function overview(model: GraphModel, ctx: ViewContext): OutlineResult {
  const blocks: Block[] = [];
  if (model.title !== null || model.titleDetail) {
    const title = model.title !== null ? `title "${cut(model.title, ITEM_TEXT_CAP)}"` : "";
    const detail = model.titleDetail ? cut(model.titleDetail, ITEM_TEXT_CAP) : "";
    blocks.push({ head: [[title, detail].filter(Boolean).join(" · ")], body: [] });
  }
  for (const spec of model.blocks) {
    const items = model.items.filter((item) => item.block === spec.key);
    if (items.length === 0) continue;
    blocks.push({
      head: [`${spec.title} (${items.length}):`],
      body: indent(items.map((item) => itemLine(item))),
      more: (n) => `${n} more ${spec.title} (use view find or element)`,
    });
  }
  if (model.links.length > 0) {
    blocks.push({
      head: [`${model.linkNoun[1]} (${model.links.length}):`],
      body: indent(model.links.map((link) => linkLine(link))),
      more: (n) => `${n} more ${model.linkNoun[1]} (use view around or element on an id)`,
    });
  }
  if (model.notes?.length) blocks.push({ head: [...model.notes], body: [] });
  return finish(model, ctx, blocks);
}

function elementView(model: GraphModel, wanted: string, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const byId = new Map(model.items.map((item) => [item.id, item]));
  const brief = (id: string): string => {
    const item = byId.get(id);
    return item ? itemLine(item, ITEM_TEXT_CAP, false) : cut(id, ITEM_TEXT_CAP);
  };
  if (resolved.found.kind === "link") {
    const link = resolved.found.link;
    return finish(model, ctx, [
      { head: [linkLine(link, ELEMENT_TEXT_CAP)], body: [] },
      { head: [`from ${brief(link.from)}`, `to ${brief(link.to)}`], body: [] },
    ]);
  }
  const item = resolved.found.item;
  const blocks: Block[] = [{ head: [itemLine(item, ITEM_TEXT_CAP, false)], body: [] }];
  if (item.text) blocks.push({ head: [`text: ${cut(item.text, ELEMENT_TEXT_CAP)}`], body: [] });
  if (item.in) blocks.push({ head: [`in ${brief(item.in)}`], body: [] });
  if (item.on) blocks.push({ head: [`on ${brief(item.on)}`], body: [] });
  const near = model.neighbours?.get(item.id) ?? [];
  if (near.length > 0) {
    blocks.push({
      head: [`neighbours (${near.length}):`],
      body: indent(near),
      more: (n) => `${n} more neighbours (use view around ${cut(item.id, ITEM_TEXT_CAP)})`,
    });
  }
  const held = containment(model).get(item.id) ?? [];
  if (held.length > 0) {
    blocks.push({
      head: [`holds (${held.length}):`],
      body: indent(held.map(brief)),
      more: (n) => `${n} more held (use view scope ${cut(item.id, ITEM_TEXT_CAP)})`,
    });
  }
  const into = model.links.filter((link) => link.to === item.id);
  const out = model.links.filter((link) => link.from === item.id);
  for (const [title, links] of [
    [`${model.linkNoun[1]} in`, into],
    [`${model.linkNoun[1]} out`, out],
  ] as const) {
    if (links.length === 0) continue;
    blocks.push({
      head: [`${title} (${links.length}):`],
      body: indent(links.map((link) => linkLine(link))),
      more: (n) => `${n} more ${title} (use view around ${cut(item.id, ITEM_TEXT_CAP)})`,
    });
  }
  const own = model.dslLines?.(item) ?? [];
  if (own.length > 0) {
    blocks.push({
      head: [
        `DSL ${own.length === 1 ? "line" : "lines"} (exact text for edit_text):`,
        ...own.map(
          (dsl) => `  L${dsl.line}${dsl.cut ? ` (its first ${ELEMENT_TEXT_CAP} characters)` : ""}: ${dsl.text}`,
        ),
      ],
      body: [],
    });
  }
  return finish(model, ctx, blocks);
}

/** depth for view around: 1 by default, at most 3 */
export function clampDepth(depth: number | undefined): number {
  if (depth === undefined || !Number.isFinite(depth)) return 1;
  return Math.min(3, Math.max(1, Math.floor(depth)));
}

function around(model: GraphModel, wanted: string, depthAsked: number | undefined, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const depth = clampDepth(depthAsked);
  const center = resolved.found.kind === "item" ? resolved.found.item.id : resolved.found.link.from;
  const neighbours = new Map<string, Set<string>>();
  const connect = (a: string, b: string): void => {
    if (a === b) return;
    if (!neighbours.has(a)) neighbours.set(a, new Set());
    if (!neighbours.has(b)) neighbours.set(b, new Set());
    neighbours.get(a)!.add(b);
    neighbours.get(b)!.add(a);
  };
  for (const link of model.links) connect(link.from, link.to);
  for (const [a, b] of model.ties ?? []) connect(a, b);
  for (const [parent, children] of containment(model)) for (const child of children) connect(parent, child);

  const hop = new Map<string, number>([[center, 0]]);
  let frontier = [center];
  for (let d = 1; d <= depth && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of neighbours.get(id) ?? []) {
        if (hop.has(other)) continue;
        hop.set(other, d);
        next.push(other);
      }
    }
    frontier = next;
  }
  const byId = new Map(model.items.map((item) => [item.id, item]));
  const lineOf = (id: string): string => {
    const item = byId.get(id);
    return item ? itemLine(item) : `${cut(id, ITEM_TEXT_CAP)} (not an element of this model)`;
  };
  const links = model.links.filter((link) => hop.has(link.from) && hop.has(link.to));
  const blocks: Block[] = [
    {
      head: [
        `around ${cut(center, ITEM_TEXT_CAP)}, depth ${depth}: ${plural(hop.size - 1, ["neighbour", "neighbours"])}, ${plural(links.length, model.linkNoun)}`,
        lineOf(center),
      ],
      body: [],
    },
  ];
  for (let d = 1; d <= depth; d++) {
    const ids = [...hop].filter(([, at]) => at === d).map(([id]) => id);
    if (ids.length === 0) continue;
    blocks.push({
      head: [`${d} ${d === 1 ? "hop" : "hops"} (${ids.length}):`],
      body: indent(ids.map(lineOf)),
      more: (n) => `${n} more at ${d} ${d === 1 ? "hop" : "hops"} (use a smaller depth, or view element on an id)`,
    });
  }
  if (links.length > 0) {
    blocks.push({
      head: [`${model.linkNoun[1]} (${links.length}):`],
      body: indent(links.map((link) => linkLine(link))),
      more: (n) => `${n} more ${model.linkNoun[1]} (use a smaller depth)`,
    });
  }
  if (hop.size === 1 && links.length === 0) blocks.push({ head: ["no neighbours"], body: [] });
  return finish(model, ctx, blocks);
}

function scope(model: GraphModel, wanted: string, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  if (resolved.found.kind === "link") {
    return finish(model, ctx, [{ head: [linkLine(resolved.found.link), "a link holds nothing"], body: [] }]);
  }
  const item = resolved.found.item;
  const holds = containment(model);
  const byId = new Map(model.items.map((i) => [i.id, i]));
  const body: string[] = [];
  const seen = new Set<string>([item.id]);
  // depth first, without recursion: a hand-written file can nest groups deeper than the stack
  const stack: Array<{ id: string; level: number }> = (holds.get(item.id) ?? [])
    .map((id) => ({ id, level: 1 }))
    .reverse();
  while (stack.length > 0) {
    const { id, level } = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const found = byId.get(id);
    body.push(`${"  ".repeat(Math.min(level, 8))}${found ? itemLine(found) : cut(id, ITEM_TEXT_CAP)}`);
    for (const child of [...(holds.get(id) ?? [])].reverse()) stack.push({ id: child, level: level + 1 });
  }
  const head = [itemLine(item), body.length > 0 ? `holds (${body.length}):` : "holds nothing"];
  return finish(model, ctx, [{ head, body, more: (n) => `${n} more held (use view scope on a held element)` }]);
}

function find(model: GraphModel, text: string, ctx: ViewContext): OutlineResult {
  const needle = text.toLowerCase();
  const hit = (...values: Array<string | undefined>): boolean =>
    values.some((value) => value !== undefined && value.toLowerCase().includes(needle));
  const items = model.items.filter((item) => hit(item.id, item.name, item.type));
  const links = model.links.filter((link) => link.id !== undefined && hit(link.id, link.label));
  const total = items.length + links.length;
  const body = [...items.map((item) => itemLine(item)), ...links.map((link) => linkLine(link))];
  return finish(
    model,
    ctx,
    [
      {
        head: [`${plural(total, ["match", "matches"])} for "${cut(text, ITEM_TEXT_CAP)}" (id, name or type):`],
        body: indent(body),
        more: (n) => `${n} more matches (use a longer text)`,
      },
    ],
    { ...ctx.counts, matches: total },
  );
}

/** one view of a graph model */
export function graphView(
  model: GraphModel,
  view: OutlineView,
  ctx: ViewContext,
  notationLabel: string,
): OutlineResult {
  switch (view.kind) {
    case "overview":
      return overview(model, ctx);
    case "element":
      return elementView(model, view.id, ctx);
    case "around":
      return around(model, view.id, view.depth, ctx);
    case "scope":
      return scope(model, view.id, ctx);
    case "find":
      return find(model, view.text, ctx);
    default:
      return ctx.refuse(
        "outline/view-not-supported",
        `View ${view.kind} does not apply to ${withArticle(notationLabel)} (${ctx.path}); use overview, element, around, scope or find.`,
      );
  }
}
