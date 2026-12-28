/**
 * Value Chain's derived view (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/value-chain-operations): how many elements and connections the chain has, as counts and a
 * summary line, and both lists in `detail`. @designiq/notations/derive dispatches to it. Pure and
 * browser-safe (designIQ's web app loads it with derive.ts): no package but the kit's root entry
 * (@miragon/modeler-operations).
 */
import type { ModelGraph } from "@miragon/modeler-operations";
import { counted, type DerivedView } from "@miragon/modeler-operations";

/** what a chain's graph says at a glance */
export class ValueChainView {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  derived(): DerivedView {
    const { nodes, edges, meta } = this.#graph;
    const stats = { elements: nodes.length, connections: edges.length };
    const name = meta?.name;
    return {
      notation: "value-chain",
      name: typeof name === "string" ? name : null,
      summary: `Value Chain with ${counted(stats)}`,
      stats,
      // the document's own ids: an element's is the one its canvas selects; the canvas addresses no
      // connection, so those are listed for reading only
      detail: {
        elements: nodes.map((n) => ({ id: n.id, type: n.type, name: n.name ?? null })),
        connections: edges.map((e) => ({ id: e.id, from: e.from, to: e.to, type: e.kind })),
      },
    };
  }
}
