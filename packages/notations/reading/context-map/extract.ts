/**
 * Context Map's extract (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/context-maps-operations): a `.cm.json` text as the reading kit's ModelGraph.
 * @designiq/notations/extract dispatches to it under the notation id "context-map". Plain JSON and
 * no package: the SPA and the published MCP server load it with extract.ts.
 */
import type { ModelEdge, ModelGraph, ModelNode } from "@miragon/modeler-operations";

// ── the .cm.json document (Miragon/modeler-suite, modelers/context-maps) ─────
// One JSON object: `{ version, title, contexts, relationships }`
// (@miragon/context-maps-schema-model CmDocument). A bounded context is a
// box (`label`, `subdomainType` core/supporting/generic, `team`, geometry);
// a relationship is an edge `from` → `to` carrying a context-mapping
// `pattern`; for the asymmetric patterns (customer-supplier,
// upstream-downstream) `from` is upstream and the integration roles
// (`upstreamRoles` OHS/PL, `downstreamRoles` ACL/CF) decorate the ends.
// Ids are the document's own: ModelGraph ids ARE the renderer's element
// ids. Lenient like the schema-model's migrate(): a missing container is
// empty, a context without an id is skipped, an edge without one gets
// `rel-<index>`.

const CM_SUBDOMAIN_TYPES = new Set(["core", "supporting", "generic"]);

/** an object of the parsed file: each of its fields is checked where it is read (text, num, roles) */
type Fields = Readonly<Record<string, unknown>>;
/** a bounded context of the parsed file, its position and size objects of fields as well */
type ContextFields = Fields & { readonly position?: Fields | null; readonly size?: Fields | null };

export function extractContextMap(raw: string): ModelGraph {
  const parsed: unknown = JSON.parse(raw);
  const data = (parsed !== null && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  const contexts = (Array.isArray(data.contexts) ? data.contexts : []) as ContextFields[];
  const relationships = (Array.isArray(data.relationships) ? data.relationships : []) as Fields[];
  const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const roles = (v: unknown): string[] => (Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : []);

  const nodes: ModelNode[] = [];
  for (const c of contexts) {
    if (c === null || typeof c !== "object" || typeof c.id !== "string" || c.id === "") continue;
    const subdomainType = text(c.subdomainType);
    const team = text(c.team);
    const description = text(c.description);
    nodes.push({
      id: c.id,
      // the subdomain classification IS the palette's element kind (the
      // box colour); a context without one is a plain "context", like a
      // team-topology node without a type is a plain "team"
      type: subdomainType && CM_SUBDOMAIN_TYPES.has(subdomainType) ? subdomainType : "context",
      name: text(c.label),
      extra: {
        ...(team ? { team } : {}),
        ...(description ? { description } : {}),
        x: num(c.position?.x) ?? 0,
        y: num(c.position?.y) ?? 0,
        width: num(c.size?.width) ?? 0,
        height: num(c.size?.height) ?? 0,
      },
    });
  }
  const edges: ModelEdge[] = [];
  for (const [i, r] of relationships.entries()) {
    if (r === null || typeof r !== "object") continue;
    const upstreamRoles = roles(r.upstreamRoles);
    const downstreamRoles = roles(r.downstreamRoles);
    const implementationTechnology = text(r.implementationTechnology);
    const description = text(r.description);
    const extra = {
      ...(upstreamRoles.length > 0 ? { upstreamRoles } : {}),
      ...(downstreamRoles.length > 0 ? { downstreamRoles } : {}),
      ...(implementationTechnology ? { implementationTechnology } : {}),
      ...(description ? { description } : {}),
    };
    edges.push({
      id: text(r.id) ?? `rel-${i}`,
      from: text(r.from) ?? "",
      to: text(r.to) ?? "",
      kind: text(r.pattern) ?? "relationship",
      name: text(r.label),
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    });
  }
  return { notation: "context-map", nodes, edges, meta: { title: text(data.title) ?? null } };
}
