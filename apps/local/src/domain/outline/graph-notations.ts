/**
 * The graph outlines of Team Topology, Context Map, Value Chain and Board,
 * from their ModelGraph (@designiq/notations/extract). A document that misses
 * its schema can hold any JSON where an id, a name or a type belongs: only
 * strings and numbers are shown, never an object, each cut at ITEM_TEXT_CAP
 * (an id, a name, a team's or an element's type where the line is built,
 * itemLine and linkLine; a connection's type, a relationship's pattern, each
 * role and its technology here, where the detail is built, the list of roles
 * after MAX_ROLES), and never what the graph carries for the canvas
 * (positions, sizes, colours). A Team Topology
 * interaction names the two teams it sits on or between in words, read from
 * the canvas by the extract (`extra.between`), never the geometry itself, and
 * its mode only when it is one of the notation's three: a file the schema
 * model refuses can hold any text there.
 */
import type { ModelEdge, ModelGraph, ModelNode } from "@designiq/notations/extract";
import { interactionMode } from "@designiq/notations/team-topology";

import { cut } from "./budget.ts";
import type { GraphModel, Item, Link } from "./graph.ts";
import { ITEM_TEXT_CAP } from "./types.ts";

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

/** a Context Map relationship's roles shown per end; the rest are counted ("+N more") */
const MAX_ROLES = 8;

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
    Array.isArray(value) ? value.filter((r): r is string => typeof r === "string") : [];
  /** a list of roles: each cut at 20 characters, the first MAX_ROLES, then "+N more" */
  const roleList = (list: readonly string[]): string =>
    list
      .slice(0, MAX_ROLES)
      .map((r) => cut(r, 20))
      .join(", ") + (list.length > MAX_ROLES ? ` +${list.length - MAX_ROLES} more` : "");
  const links: Link[] = graph.edges.map((e) => {
    const upstream = roles(e.extra?.upstreamRoles);
    const downstream = roles(e.extra?.downstreamRoles);
    const technology = str(e.extra?.implementationTechnology);
    const description = str(e.extra?.description);
    const label = str(e.name);
    const detail = [
      cut(str(e.kind) ?? "relationship", ITEM_TEXT_CAP),
      ...(upstream.length > 0 ? [`upstream ${roleList(upstream)}`] : []),
      ...(downstream.length > 0 ? [`downstream ${roleList(downstream)}`] : []),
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
