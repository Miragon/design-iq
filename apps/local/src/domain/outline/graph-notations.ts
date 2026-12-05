/**
 * The graph outlines of Team Topology, Context Map, Value Chain and Board,
 * from their ModelGraph (@designiq/notations/extract). A document that misses
 * its schema can hold any JSON where an id, a name or a type belongs: only
 * strings and numbers are shown, never an object, and never what the graph
 * carries for the canvas (positions, sizes, colours).
 */
import type { ModelEdge, ModelGraph, ModelNode } from "@designiq/notations/extract";

import { cut } from "./budget.ts";
import type { GraphModel, Item, Link } from "./graph.ts";

export interface NotationOutline {
  readonly model: GraphModel;
  readonly counts: Record<string, number>;
}

/** a value shown as text: a non-empty string or a finite number, nothing else */
export const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== ""
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;

const idOf = (node: ModelNode | ModelEdge): string => str(node.id) ?? "(no id)";
const titleOf = (graph: ModelGraph, key = "title"): string | null => str(graph.meta?.[key]) ?? null;

export function teamTopologyModel(graph: ModelGraph): NotationOutline {
  const special = new Set(["interaction", "flow", "annotation"]);
  const items: Item[] = graph.nodes.map((n) => {
    const type = str(n.type) ?? "team";
    const name = str(n.name);
    if (type === "annotation") {
      const on = str(n.extra?.attachedTo);
      return { id: idOf(n), type, block: "annotations", ...(name ? { text: name } : {}), ...(on ? { on } : {}) };
    }
    if (type === "interaction") {
      const mode = str(n.extra?.mode);
      return { id: idOf(n), type, block: "interactions", ...(name ? { name } : {}), ...(mode ? { detail: mode } : {}) };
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
      ...(count("interactions") > 0
        ? {
            notes: [
              "Interactions sit between the teams they connect on the canvas; the file names no ends, so no links are listed.",
            ],
          }
        : {}),
    },
  };
}

export function contextMapModel(graph: ModelGraph): NotationOutline {
  const items: Item[] = graph.nodes.map((n) => {
    const name = str(n.name);
    const team = str(n.extra?.team);
    const description = str(n.extra?.description);
    return {
      id: idOf(n),
      type: str(n.type) ?? "context",
      block: "contexts",
      ...(name ? { name } : {}),
      ...(team ? { detail: `team "${cut(team)}"` } : {}),
      ...(description ? { text: description } : {}),
    };
  });
  const roles = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((r): r is string => typeof r === "string").map((r) => cut(r, 20)) : [];
  const links: Link[] = graph.edges.map((e) => {
    const upstream = roles(e.extra?.upstreamRoles);
    const downstream = roles(e.extra?.downstreamRoles);
    const technology = str(e.extra?.implementationTechnology);
    const description = str(e.extra?.description);
    const label = str(e.name);
    const detail = [
      str(e.kind) ?? "relationship",
      ...(upstream.length > 0 ? [`upstream ${upstream.join(", ")}`] : []),
      ...(downstream.length > 0 ? [`downstream ${downstream.join(", ")}`] : []),
      ...(technology ? [`via "${cut(technology)}"`] : []),
    ].join(" · ");
    return {
      id: idOf(e),
      from: str(e.from) ?? "",
      to: str(e.to) ?? "",
      detail,
      ...(label ? { label } : {}),
      ...(description ? { text: description } : {}),
    };
  });
  return {
    counts: { contexts: items.length, relationships: links.length },
    model: {
      title: titleOf(graph),
      blocks: [{ key: "contexts", title: "contexts" }],
      items,
      links,
      linkNoun: ["relationship", "relationships"],
    },
  };
}

const VC_BLOCKS: Readonly<Record<string, string>> = { step: "steps", orgUnit: "org units" };

export function valueChainModel(graph: ModelGraph): NotationOutline {
  const items: Item[] = graph.nodes.map((n) => {
    const type = str(n.type) ?? "element";
    const name = str(n.name);
    return { id: idOf(n), type, block: VC_BLOCKS[type] ?? "other elements", ...(name ? { name } : {}) };
  });
  const links: Link[] = graph.edges.map((e) => ({
    id: idOf(e),
    from: str(e.from) ?? "",
    to: str(e.to) ?? "",
    detail: str(e.kind) ?? "connection",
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
 * `strictProblem`: why the board's strict reader refuses the text (the line
 * only, never the reason's words, which can quote the file), undefined when
 * it reads.
 */
export function boardModel(graph: ModelGraph, strictProblem: string | undefined): NotationOutline {
  const items: Item[] = graph.nodes.map((n) => {
    const type = str(n.type) ?? "node";
    const file = str(n.extra?.file);
    const parent = str(n.extra?.parent);
    const within = parent ? { in: parent } : {};
    if (type === "model") {
      const notation = str(n.extra?.notation);
      const model = str(n.extra?.model);
      return {
        id: idOf(n),
        type,
        block: "models",
        ...(file ? { name: file } : {}),
        ...(notation ? { detail: `${notation}${model ? ` ${cut(model)}` : ""}` } : {}),
        ...within,
      };
    }
    if (type === "text") {
      const text = str(n.extra?.text);
      return { id: idOf(n), type: "note", block: "notes", ...(text ? { text } : {}), ...within };
    }
    if (type === "image") return { id: idOf(n), type, block: "images", ...(file ? { name: file } : {}), ...within };
    const name = str(n.name);
    return { id: idOf(n), type, block: type === "group" ? "groups" : "other", ...(name ? { name } : {}), ...within };
  });
  const links: Link[] = graph.edges.map((e) => {
    const label = str(e.name);
    return { id: idOf(e), from: str(e.from) ?? "", to: str(e.to) ?? "", ...(label ? { label } : {}) };
  });
  const count = (block: string): number => items.filter((i) => i.block === block).length;
  return {
    counts: {
      models: count("models"),
      notes: count("notes"),
      images: count("images"),
      groups: count("groups"),
      arrows: links.length,
    },
    model: {
      title: titleOf(graph),
      blocks: [
        { key: "groups", title: "groups" },
        { key: "models", title: "models" },
        { key: "notes", title: "notes" },
        { key: "images", title: "images" },
        { key: "other", title: "other elements" },
      ],
      items,
      links,
      linkNoun: ["arrow", "arrows"],
      ...(strictProblem
        ? {
            notes: [
              `! board/parse ${strictProblem}: the board does not read strictly, so designIQ refuses to save it as it is (validate).`,
            ],
          }
        : {}),
    },
  };
}
