/**
 * The graph outlines of Team Topology and Value Chain, from their ModelGraph
 * (@designiq/notations/extract), and the Board's with designIQ's note on a
 * text its strict reader refuses. The Board's outline itself is its reading's
 * (@designiq/notations/reading/board/outline), as Context Map's is
 * (@miragon/context-maps-operations/reading, ADR 0011, S1). A document
 * that misses its schema can hold any JSON where an id, a name or a type
 * belongs: only strings and numbers are shown, never an object, each cut at
 * ITEM_TEXT_CAP (an id, a name, a team's or an element's type where the line
 * is built, itemLine and linkLine; a connection's type here, where the detail
 * is built), and never what the graph carries for the canvas
 * (positions, sizes, colours). A Team Topology
 * interaction names the two teams it sits on or between in words, read from
 * the canvas by the extract (`extra.between`), never the geometry itself, and
 * its mode only when it is one of the notation's three: a file the schema
 * model refuses can hold any text there.
 */
import type { ModelGraph, ModelNode } from "@designiq/notations/extract";
import { BoardOutline } from "@designiq/notations/reading/board/outline";
import { interactionMode } from "@designiq/notations/team-topology";
import { idOf, type NotationOutline, str, titleOf } from "@miragon/modeler-operations";

import { cut } from "./budget.ts";
import type { Item, Link } from "./graph.ts";
import { ITEM_TEXT_CAP } from "./types.ts";

/** an interaction's two teams (`extra.between`), `a` the provider when `provides` */
interface Ends {
  readonly a: string;
  readonly b: string;
  readonly provides: boolean;
}

function endsOf(n: ModelNode): Ends | undefined {
  const between = n.extra?.between;
  if (!Array.isArray(between) || between.length !== 2) return undefined;
  const [first, second] = between.map(str);
  if (first === undefined || second === undefined) return undefined;
  const provider = str(n.extra?.provider);
  if (provider === second) return { a: second, b: first, provides: true };
  return { a: first, b: second, provides: provider === first };
}

/** what an interaction connects, in words: "x-as-a-service: a provides to b", "collaboration between a and b" */
function interactionDetail(mode: string | undefined, ends: Ends | undefined): string {
  if (!ends) return mode ? `${mode}, not seated on two teams` : "not seated on two teams";
  const [a, b] = [cut(ends.a), cut(ends.b)];
  if (ends.provides) return `${mode ?? "x-as-a-service"}: ${a} provides to ${b}`;
  return `${mode ? `${mode} ` : ""}between ${a} and ${b}`;
}

/** one team's neighbour through an interaction, in words from that team's side */
function neighbourLine(team: string, mode: string | undefined, ends: Ends, via: string): string {
  const other = cut(team === ends.a ? ends.b : ends.a);
  const through = `(${cut(via)})`;
  if (ends.provides) {
    return team === ends.a
      ? `provides ${mode ?? "x-as-a-service"} to ${other} ${through}`
      : `uses ${mode ?? "x-as-a-service"} from ${other} ${through}`;
  }
  return `${mode ?? "interaction"} with ${other} ${through}`;
}

export function teamTopologyModel(graph: ModelGraph): NotationOutline {
  const special = new Set(["interaction", "flow", "annotation"]);
  const ties: Array<readonly [string, string]> = [];
  const neighbours = new Map<string, string[]>();
  const items: Item[] = graph.nodes.map((n) => {
    const type = str(n.type) ?? "team";
    const name = str(n.name);
    if (type === "annotation") {
      const on = str(n.extra?.attachedTo);
      return { id: idOf(n), type, block: "annotations", ...(name ? { text: name } : {}), ...(on ? { on } : {}) };
    }
    if (type === "interaction") {
      const mode = interactionMode(n.extra?.mode);
      const ends = endsOf(n);
      if (ends) {
        for (const team of [ends.a, ends.b]) {
          ties.push([idOf(n), team]);
          neighbours.set(team, [...(neighbours.get(team) ?? []), neighbourLine(team, mode, ends, idOf(n))]);
        }
      }
      return {
        id: idOf(n),
        type,
        block: "interactions",
        ...(name ? { name } : {}),
        detail: interactionDetail(mode, ends),
      };
    }
    if (type === "flow") return { id: idOf(n), type, block: "flows", ...(name ? { name } : {}) };
    const description = str(n.extra?.description);
    return {
      id: idOf(n),
      type,
      block: "teams",
      ...(name ? { name } : {}),
      ...(description ? { text: description } : {}),
    };
  });
  const count = (block: string): number => items.filter((i) => i.block === block).length;
  return {
    counts: {
      teams: graph.nodes.filter((n) => !special.has(str(n.type) ?? "team")).length,
      interactions: count("interactions"),
      flows: count("flows"),
      annotations: count("annotations"),
    },
    model: {
      title: titleOf(graph),
      blocks: [
        { key: "teams", title: "teams" },
        { key: "interactions", title: "interactions" },
        { key: "flows", title: "flows" },
        { key: "annotations", title: "annotations" },
      ],
      items,
      links: [],
      linkNoun: ["link", "links"],
      ties,
      neighbours,
    },
  };
}

const VC_BLOCKS: Readonly<Record<string, string>> = { step: "steps", orgUnit: "org units" };

export function valueChainModel(graph: ModelGraph): NotationOutline {
  const items: Item[] = graph.nodes.map((n) => {
    const type = str(n.type) ?? "element";
    const name = str(n.name);
    // an own key only: a type named after an object's prototype ("constructor", "toString") is another element
    const block = Object.hasOwn(VC_BLOCKS, type) ? VC_BLOCKS[type]! : "other elements";
    return { id: idOf(n), type, block, ...(name ? { name } : {}) };
  });
  const links: Link[] = graph.edges.map((e) => ({
    id: idOf(e),
    from: str(e.from) ?? "",
    to: str(e.to) ?? "",
    detail: cut(str(e.kind) ?? "connection", ITEM_TEXT_CAP),
  }));
  // a hierarchy connection puts a step under another: view scope lists them
  const holds = new Map<string, string[]>();
  for (const link of links) {
    if (link.detail !== "hierarchy") continue;
    holds.set(link.from, [...(holds.get(link.from) ?? []), link.to]);
  }
  return {
    counts: {
      elements: items.length,
      steps: items.filter((i) => i.type === "step").length,
      orgUnits: items.filter((i) => i.type === "orgUnit").length,
      connections: links.length,
    },
    model: {
      title: titleOf(graph, "name"),
      blocks: [
        { key: "steps", title: "steps" },
        { key: "org units", title: "org units" },
        { key: "other elements", title: "other elements" },
      ],
      items,
      links,
      linkNoun: ["connection", "connections"],
      holds,
    },
  };
}

/**
 * The Board's outline is its reading's (BoardOutline); what designIQ does with a text the strict
 * reader refuses is said here, as the model's note. `strictProblem`: why it refuses the text (the
 * line only, never the reason's words, which can quote the file), undefined when it reads.
 */
export function boardModel(graph: ModelGraph, strictProblem: string | undefined): NotationOutline {
  const board = new BoardOutline(graph).model();
  if (!strictProblem) return board;
  const notes = [
    `! board/parse ${strictProblem}: the board does not read strictly, so designIQ refuses to save it as it is (validate).`,
  ];
  return { ...board, model: { ...board.model, notes } };
}
