/**
 * The Board's outline (ADR 0011, S1 and decision 16: the reading Miragon/modeler-suite takes into
 * @miragon/board-operations): a board's ModelGraph as the reading kit's GraphModel, its nodes as
 * items in a block per type (a model named by its file, a note by its text, a node of an unknown type
 * among the other elements), each in its group, and its arrows as links. A file can hold any JSON
 * where an id, a name or a type belongs: only strings and numbers are shown, never an object, never a
 * position or a size, and the model id a file name holds is cut where it enters the detail. designIQ
 * local's outline (apps/local/src/domain/outline/outline.ts) draws its views over it and adds what
 * the strict reader says of the text. Pure, no package but the kit's root entry
 * (@miragon/modeler-operations).
 */
import type { ModelEdge, ModelGraph, ModelNode } from "@miragon/modeler-operations";
import { cutText, idOf, type Item, type Link, type NotationOutline, str, titleOf } from "@miragon/modeler-operations";

/** a board's graph as an outline draws it */
export class BoardOutline {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  model(): NotationOutline {
    const items = this.#graph.nodes.map((n) => BoardOutline.#item(n));
    const links = this.#graph.edges.map((e) => BoardOutline.#link(e));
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
        title: titleOf(this.#graph),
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
      },
    };
  }

  static #item(n: ModelNode): Item {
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
        ...(notation ? { detail: `${notation}${model ? ` ${cutText(model)}` : ""}` } : {}),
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
  }

  static #link(e: ModelEdge): Link {
    const label = str(e.name);
    return { id: idOf(e), from: str(e.from) ?? "", to: str(e.to) ?? "", ...(label ? { label } : {}) };
  }
}
