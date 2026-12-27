/**
 * The Board's extract (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/board-operations): a `.board` text as the reading kit's ModelGraph, a node per node of the
 * board and an edge per arrow, under the notation id both sides use, "board". It reads a board with
 * its schema model (@miragon/board-schema-model), so derive.ts and outline.ts, which take the graph,
 * do not import it.
 *
 * A node (`kind` node) is a model of the repository shown in place, an image (both name their file by
 * its repo-relative `file`), a note (`text`, its Markdown) or a group (`text`, its label); an edge
 * (`kind` edge) is an arrow from `source` to `target`. An element of a kind the board does not know is
 * no node and no edge. A model node carries the notation and the model id its file names
 * (`extra.notation`, `extra.model`) where the host knows the file as a model (ModelFiles); a group's
 * member its `parent`.
 */
import { type BoardSnapshot, decodeBoard } from "@miragon/board-schema-model";
import type { ModelEdge, ModelGraph, ModelNode } from "@miragon/modeler-operations";

import type { ModelFiles } from "./files.ts";

/** an element of the file: each of its attributes is checked where it is read */
type Attributes = BoardSnapshot["elements"][string];

/** a `.board` text, read whatever it holds: the total decode of a listing skips the lines it cannot read */
export class BoardSource {
  readonly #raw: string;
  readonly #files: ModelFiles;

  constructor(raw: string, files: ModelFiles) {
    this.#raw = raw;
    this.#files = files;
  }

  graph(): ModelGraph {
    return new BoardElements(decodeBoard(this.#raw), this.#files).graph();
  }
}

/** the elements of a board whose text is read already (BoardSource, and findings.ts after the strict reader) */
export class BoardElements {
  readonly #board: BoardSnapshot;
  readonly #files: ModelFiles;

  constructor(board: BoardSnapshot, files: ModelFiles) {
    this.#board = board;
    this.#files = files;
  }

  /** its nodes and its arrows, both by element id */
  graph(): ModelGraph {
    const { elements, meta } = this.#board;
    const nodes: ModelNode[] = [];
    const edges: ModelEdge[] = [];
    for (const id of Object.keys(elements).sort()) {
      const attrs = elements[id] ?? {};
      if (attrs.kind === "node" && typeof attrs.type === "string") {
        nodes.push(this.#node(id, attrs.type, attrs));
      } else if (attrs.kind === "edge" && typeof attrs.source === "string" && typeof attrs.target === "string") {
        const name = BoardElements.#text(attrs.label);
        edges.push({ id, from: attrs.source, to: attrs.target, kind: "arrow", ...(name ? { name } : {}) });
      }
    }
    return { notation: "board", meta: { title: BoardElements.#text(meta.title) ?? null }, nodes, edges };
  }

  #node(id: string, type: string, attrs: Attributes): ModelNode {
    const file = BoardElements.#text(attrs.file);
    const body = BoardElements.#text(attrs.text);
    const parent = BoardElements.#text(attrs.parent);
    const model = type === "model" && file ? this.#files.modelAt(file) : undefined;
    // a model or an image is named by its path, a note by its first line, a group by its label
    const name = file ?? body?.split("\n").find((line) => line.trim() !== "");
    const extra = {
      ...(file ? { file } : {}),
      ...(model ? { notation: model.notation, model: model.id } : {}),
      ...(body && type === "text" ? { text: body } : {}),
      ...(parent ? { parent } : {}),
    };
    return { id, type, ...(name ? { name } : {}), ...(Object.keys(extra).length > 0 ? { extra } : {}) };
  }

  static #text(value: unknown): string | undefined {
    return typeof value === "string" && value !== "" ? value : undefined;
  }
}
