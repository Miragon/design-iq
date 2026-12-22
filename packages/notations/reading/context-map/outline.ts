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
import type { ModelGraph } from "@miragon/modeler-operations";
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
      ...(team ? { detail: `team "${cutText(team)}"` } : {}),
      ...(description ? { text: description } : {}),
    };
  });
  const roles = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((r): r is string => typeof r === "string") : [];
  /** a list of roles: each cut at 20 characters, the first MAX_ROLES, then "+N more" */
  const roleList = (list: readonly string[]): string =>
    list
      .slice(0, MAX_ROLES)
      .map((r) => cutText(r, 20))
      .join(", ") + (list.length > MAX_ROLES ? ` +${list.length - MAX_ROLES} more` : "");
  const links: Link[] = graph.edges.map((e) => {
    const upstream = roles(e.extra?.upstreamRoles);
    const downstream = roles(e.extra?.downstreamRoles);
    const technology = str(e.extra?.implementationTechnology);
    const description = str(e.extra?.description);
    const label = str(e.name);
    const detail = [
      cutText(str(e.kind) ?? "relationship", ITEM_TEXT_CAP),
      ...(upstream.length > 0 ? [`upstream ${roleList(upstream)}`] : []),
      ...(downstream.length > 0 ? [`downstream ${roleList(downstream)}`] : []),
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
