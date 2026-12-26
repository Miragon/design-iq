/**
 * Context Map's extract (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/context-maps-operations): a `.cm.json` text as the reading kit's ModelGraph.
 * The graph carries the suite's notation id, "context-maps"; @designiq/notations/extract dispatches to
 * it under designIQ's, "context-map", and gives the graph that one. Plain JSON and no package: the SPA
 * and the published MCP server load it with extract.ts.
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

const SUBDOMAIN_TYPES: ReadonlySet<string> = new Set(["core", "supporting", "generic"]);

/** an object of the parsed file: each of its fields is checked where it is read (#text, #number, #roles) */
type Fields = Readonly<Record<string, unknown>>;
/** a bounded context of the parsed file, its position and size objects of fields as well */
type ContextFields = Fields & { readonly position?: Fields | null; readonly size?: Fields | null };

/** a `.cm.json` text, read without its schema model */
export class ContextMapSource {
  readonly #raw: string;

  constructor(raw: string) {
    this.#raw = raw;
  }

  graph(): ModelGraph {
    const parsed: unknown = JSON.parse(this.#raw);
    const data = (parsed !== null && typeof parsed === "object" ? parsed : {}) as Fields;
    const contexts = (Array.isArray(data.contexts) ? data.contexts : []) as (ContextFields | null)[];
    const relationships = (Array.isArray(data.relationships) ? data.relationships : []) as (Fields | null)[];
    return {
      notation: "context-maps",
      nodes: contexts.map((c) => ContextMapSource.#node(c)).filter((n) => n !== undefined),
      edges: relationships.map((r, i) => ContextMapSource.#edge(r, i)).filter((e) => e !== undefined),
      meta: { title: ContextMapSource.#text(data.title) ?? null },
    };
  }

  static #node(c: ContextFields | null): ModelNode | undefined {
    if (c === null || typeof c !== "object" || typeof c.id !== "string" || c.id === "") return undefined;
    const subdomainType = ContextMapSource.#text(c.subdomainType);
    const team = ContextMapSource.#text(c.team);
    const description = ContextMapSource.#text(c.description);
    return {
      id: c.id,
      // the subdomain classification IS the palette's element kind (the
      // box colour); a context without one is a plain "context", like a
      // team-topology node without a type is a plain "team"
      type: subdomainType && SUBDOMAIN_TYPES.has(subdomainType) ? subdomainType : "context",
      name: ContextMapSource.#text(c.label),
      extra: {
        ...(team ? { team } : {}),
        ...(description ? { description } : {}),
        x: ContextMapSource.#number(c.position?.x),
        y: ContextMapSource.#number(c.position?.y),
        width: ContextMapSource.#number(c.size?.width),
        height: ContextMapSource.#number(c.size?.height),
      },
    };
  }

  static #edge(r: Fields | null, index: number): ModelEdge | undefined {
    if (r === null || typeof r !== "object") return undefined;
    const upstreamRoles = ContextMapSource.#roles(r.upstreamRoles);
    const downstreamRoles = ContextMapSource.#roles(r.downstreamRoles);
    const implementationTechnology = ContextMapSource.#text(r.implementationTechnology);
    const description = ContextMapSource.#text(r.description);
    const extra = {
      ...(upstreamRoles.length > 0 ? { upstreamRoles } : {}),
      ...(downstreamRoles.length > 0 ? { downstreamRoles } : {}),
      ...(implementationTechnology ? { implementationTechnology } : {}),
      ...(description ? { description } : {}),
    };
    return {
      id: ContextMapSource.#text(r.id) ?? `rel-${index}`,
      from: ContextMapSource.#text(r.from) ?? "",
      to: ContextMapSource.#text(r.to) ?? "",
      kind: ContextMapSource.#text(r.pattern) ?? "relationship",
      name: ContextMapSource.#text(r.label),
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    };
  }

  static #text(v: unknown): string | undefined {
    return typeof v === "string" && v !== "" ? v : undefined;
  }

  static #number(v: unknown): number {
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  }

  static #roles(v: unknown): string[] {
    return Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : [];
  }
}
