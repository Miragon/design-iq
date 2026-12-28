/**
 * Value Chain's extract (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/value-chain-operations): a `.vc.json` text as the reading kit's ModelGraph, under the
 * notation id both sides use, "value-chain". Plain JSON and no package: the SPA and the published MCP
 * server load it with extract.ts.
 *
 * The document is `{ schemaVersion, meta, elements, connections }` (@miragon/value-chain-schema-model
 * ValueChainDocument). A `step` or `orgUnit` element is labelled by its `name`, the schema has no
 * other label. A connection without an id gets `conn-<index>`, marked as made up (`extra.placeId`):
 * the canvas refuses such a file, so nothing there has it.
 */
import type { ModelEdge, ModelGraph, ModelNode } from "@miragon/modeler-operations";

/**
 * The parsed file with the types its schema wants, optional where the graph has a default. Nothing is
 * checked here: a file the schema refuses can hold any JSON in each field, and the graph hands that on
 * as it is.
 */
interface ChainFile {
  readonly meta?: { readonly name?: unknown } | null;
  readonly elements?: readonly ChainElement[] | null;
  readonly connections?: readonly ChainLink[] | null;
}

interface ChainElement {
  readonly id: string;
  readonly elementType?: string | null;
  readonly name: string;
}

interface ChainLink {
  readonly id?: string | null;
  readonly connectionType?: string | null;
  readonly source: string;
  readonly target: string;
}

/** a `.vc.json` text, read without its schema model */
export class ValueChainSource {
  readonly #raw: string;

  constructor(raw: string) {
    this.#raw = raw;
  }

  /**
   * A missing list is an empty one. A text that is no JSON, the document `null`, elements or
   * connections that are no list and one of them that is null have no graph: this throws.
   */
  graph(): ModelGraph {
    const data = JSON.parse(this.#raw) as ChainFile;
    const name = data.meta?.name;
    return {
      notation: "value-chain",
      meta: { name: typeof name === "string" && name.trim() !== "" ? name : null },
      nodes: (data.elements ?? []).map((el) => ValueChainSource.#node(el)),
      edges: (data.connections ?? []).map((c, i) => ValueChainSource.#edge(c, i)),
    };
  }

  static #node(el: ChainElement): ModelNode {
    return { id: el.id, type: el.elementType ?? "element", name: el.name };
  }

  static #edge(c: ChainLink, index: number): ModelEdge {
    return {
      id: c.id ?? `conn-${index}`,
      from: c.source,
      to: c.target,
      kind: c.connectionType ?? "connection",
      ...(c.id === undefined || c.id === null ? { extra: { placeId: true } } : {}),
    };
  }
}
