/**
 * Value Chain's outline (ADR 0011, S1 and decision 16: the reading Miragon/modeler-suite takes into
 * @miragon/value-chain-operations): a chain's ModelGraph as the reading kit's GraphModel, its steps,
 * its org units and the elements of any other type in a block each, its connections as links whose
 * detail names the type, and what a hierarchy puts under a step. A document that misses its schema
 * can hold any JSON where an id, a name or a type belongs: only strings and numbers are shown, never
 * an object, and a connection's type is cut where it enters the detail. designIQ local's outline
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

/** the blocks of the notation's own element types; every other type is among the other elements */
const BLOCKS: ReadonlyMap<string, string> = new Map([
  ["step", "steps"],
  ["orgUnit", "org units"],
]);

/** a chain's graph as an outline draws it */
export class ValueChainOutline {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  model(): NotationOutline {
    const items = this.#graph.nodes.map((n) => ValueChainOutline.#item(n));
    const links = this.#graph.edges.map((e) => ValueChainOutline.#link(e));
    return {
      counts: {
        elements: items.length,
        steps: items.filter((i) => i.type === "step").length,
        orgUnits: items.filter((i) => i.type === "orgUnit").length,
        connections: links.length,
      },
      model: {
        title: titleOf(this.#graph, "name"),
        blocks: [
          { key: "steps", title: "steps" },
          { key: "org units", title: "org units" },
          { key: "other elements", title: "other elements" },
        ],
        items,
        links,
        linkNoun: ["connection", "connections"],
        holds: ValueChainOutline.#holds(links),
      },
    };
  }

  static #item(n: ModelNode): Item {
    const type = str(n.type) ?? "element";
    const name = str(n.name);
    return { id: idOf(n), type, block: BLOCKS.get(type) ?? "other elements", ...(name ? { name } : {}) };
  }

  static #link(e: ModelEdge): Link {
    return {
      id: idOf(e),
      from: str(e.from) ?? "",
      to: str(e.to) ?? "",
      detail: cutText(str(e.kind) ?? "connection", ITEM_TEXT_CAP),
    };
  }

  /** a hierarchy connection puts a step under another: what each step holds, by its id */
  static #holds(links: readonly Link[]): ReadonlyMap<string, readonly string[]> {
    const holds = new Map<string, string[]>();
    for (const link of links) {
      if (link.detail !== "hierarchy") continue;
      holds.set(link.from, [...(holds.get(link.from) ?? []), link.to]);
    }
    return holds;
  }
}
