/**
 * An Event Storming board's outline: the stickies in timeline order (read the
 * way a facilitator reads the board, left to right; the positions order the
 * list and are never shown), pinned actors, hotspots and notes, the arrows
 * between stickies, and in view element the sticky's own DSL line, the one
 * place its canvas position may appear.
 */
import { STORM_STICKY_KINDS } from "@designiq/notations/derive";
import { extractModelGraph, type ModelGraph, type ModelNode } from "@designiq/notations/extract";

import { ELEMENT_TEXT_CAP } from "./budget.ts";
import { dslLine, type SourceLine, stormLines } from "./dsl.ts";
import type { DslLine, GraphModel, Item, Link } from "./graph.ts";

const position = (n: ModelNode): [number, number] => [Number(n.extra?.x ?? 0), Number(n.extra?.y ?? 0)];

/** the stickies left to right (x, then y, then id: the schema model's Board.timeline() rule) */
function timeline(nodes: readonly ModelNode[]): ModelNode[] {
  return nodes
    .filter((n) => STORM_STICKY_KINDS.has(n.type))
    .sort((a, b) => {
      const [ax, ay] = position(a);
      const [bx, by] = position(b);
      return ax - bx || ay - by || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
}

/**
 * The line each node of `graph` was read from: every sticky, note or drawing
 * line yields exactly one node, in line order, so the k-th line that reads as
 * one node on its own is the k-th node. Undefined when that does not hold.
 */
function nodeLines(graph: ModelGraph, lines: readonly SourceLine[]): Map<string, SourceLine> | undefined {
  const producing: Array<{ source: SourceLine; node: ModelNode }> = [];
  for (const source of lines) {
    if (!source.code) continue;
    const alone = extractModelGraph("event-storming", source.code);
    if (alone?.nodes.length === 1) producing.push({ source, node: alone.nodes[0]! });
  }
  if (producing.length !== graph.nodes.length) return undefined;
  const map = new Map<string, SourceLine>();
  for (const [index, node] of graph.nodes.entries()) {
    const { source, node: alone } = producing[index]!;
    if (alone.type !== node.type || (alone.name ?? "") !== (node.name ?? "")) return undefined;
    map.set(node.id, source);
  }
  return map;
}

export interface StormOutline {
  readonly model: GraphModel;
  readonly counts: Record<string, number>;
}

export function stormModel(graph: ModelGraph, text: string): StormOutline {
  const item = (n: ModelNode, block: string | undefined): Item => {
    const on = typeof n.extra?.attachedTo === "string" ? n.extra.attachedTo : undefined;
    const isNote = n.type === "note";
    return {
      id: n.id,
      type: n.type,
      ...(block ? { block } : {}),
      ...(!isNote && n.name ? { name: n.name } : {}),
      ...(isNote && n.name ? { text: n.name } : {}),
      ...(on ? { on } : {}),
    };
  };
  const items: Item[] = [
    ...timeline(graph.nodes).map((n) => item(n, "timeline")),
    ...graph.nodes.filter((n) => n.type === "note").map((n) => item(n, "notes")),
    ...graph.nodes.filter((n) => n.type === "drawing").map((n) => item(n, undefined)),
  ];
  const links: Link[] = graph.edges.map((edge) => ({
    from: edge.from,
    to: edge.to,
    ...(edge.name ? { label: edge.name } : {}),
  }));
  const count = (type: string): number => graph.nodes.filter((n) => n.type === type).length;
  const counts: Record<string, number> = {
    events: count("event"),
    commands: count("command"),
    actors: count("actor"),
    aggregates: count("aggregate"),
    policies: count("policy"),
    readmodels: count("readmodel"),
    externals: count("external"),
    hotspots: count("hotspot"),
    notes: count("note"),
    drawings: count("drawing"),
    arrows: links.length,
  };
  let lines: Map<string, SourceLine> | undefined | null = null;
  const dslLines = (shown: Item): DslLine[] => {
    if (lines === null) lines = nodeLines(graph, stormLines(text));
    return [dslLine(lines?.get(shown.id), ELEMENT_TEXT_CAP)].filter((line): line is DslLine => line !== undefined);
  };
  const title = graph.meta?.title;
  const level = graph.meta?.level;
  return {
    counts,
    model: {
      title: typeof title === "string" && title !== "" ? title : null,
      ...(typeof level === "string" ? { titleDetail: `level ${level}` } : {}),
      blocks: [
        { key: "timeline", title: "timeline" },
        { key: "notes", title: "notes" },
      ],
      items,
      links,
      linkNoun: ["arrow", "arrows"],
      dslLines,
    },
  };
}
