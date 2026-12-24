/**
 * Context Map's outline (ADR 0011, S1 and decision 16: the reading Miragon/modeler-suite takes into
 * @miragon/context-maps-operations): a map's ModelGraph as the reading kit's GraphModel, its
 * contexts as items and its relationships as links whose detail names the pattern, the roles of
 * each end and the technology. A document that misses its schema can hold any JSON where an id, a
 * name or a type belongs: only strings and numbers are shown, and each part a file writes is cut
 * where it enters the detail, the list of roles after MAX_ROLES. designIQ local's outline
 * (apps/local/src/domain/outline/outline.ts) draws its views over it. Pure, no package but the kit's
 * root entry (@miragon/modeler-operations).
 */
import type { ModelEdge, ModelGraph, ModelNode } from "@miragon/modeler-operations";
import {
  cutText,
  idOf,
  type Item,
  ITEM_TEXT_CAP,
  type Link,
  type NotationOutline,
  str,
  titleOf,
} from "@miragon/modeler-operations";

/** a Context Map relationship's roles shown per end; the rest are counted ("+N more") */
const MAX_ROLES = 8;

/** a map's graph as an outline draws it */
export class ContextMapOutline {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  model(): NotationOutline {
    const items = this.#graph.nodes.map((n) => ContextMapOutline.#item(n));
    const links = this.#graph.edges.map((e) => ContextMapOutline.#link(e));
    return {
      counts: { contexts: items.length, relationships: links.length },
      model: {
        title: titleOf(this.#graph),
        blocks: [{ key: "contexts", title: "contexts" }],
        items,
        links,
        linkNoun: ["relationship", "relationships"],
      },
    };
  }

  static #item(n: ModelNode): Item {
    const name = str(n.name);
    const team = str(n.extra?.team);
    const description = str(n.extra?.description);
    return {
      id: idOf(n),
      type: str(n.type) ?? "context",
      block: "contexts",
      ...(name ? { name } : {}),
      ...(team ? { detail: `team "${cutText(team)}"` } : {}),
      ...(description ? { text: description } : {}),
    };
  }

  static #link(e: ModelEdge): Link {
    const technology = str(e.extra?.implementationTechnology);
    const description = str(e.extra?.description);
    const label = str(e.name);
    const detail = [
      cutText(str(e.kind) ?? "relationship", ITEM_TEXT_CAP),
      ...ContextMapOutline.#roles("upstream", e.extra?.upstreamRoles),
      ...ContextMapOutline.#roles("downstream", e.extra?.downstreamRoles),
      ...(technology ? [`via "${cutText(technology)}"`] : []),
    ].join(" · ");
    return {
      id: idOf(e),
      from: str(e.from) ?? "",
      to: str(e.to) ?? "",
      detail,
      ...(label ? { label } : {}),
      ...(description ? { text: description } : {}),
    };
  }

  /** an end's roles: each cut at 20 characters, the first MAX_ROLES, then "+N more" */
  static #roles(end: "upstream" | "downstream", value: unknown): string[] {
    const list = Array.isArray(value) ? value.filter((r): r is string => typeof r === "string") : [];
    if (list.length === 0) return [];
    const shown = list.slice(0, MAX_ROLES).map((r) => cutText(r, 20));
    const more = list.length > MAX_ROLES ? ` +${list.length - MAX_ROLES} more` : "";
    return [`${end} ${shown.join(", ")}${more}`];
  }
}
