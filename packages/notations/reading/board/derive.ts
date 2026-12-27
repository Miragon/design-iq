/**
 * The Board's derived view (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/board-operations): what is on the board as counts and a summary line, and its models,
 * notes, images, groups and arrows in `detail`. @designiq/notations/derive dispatches to it. Pure and
 * browser-safe (the SPA loads it eagerly through derive.ts): no package but the kit's root entry
 * (@miragon/modeler-operations).
 */
import type { ModelGraph, ModelNode } from "@miragon/modeler-operations";
import { counted, type DerivedView } from "@miragon/modeler-operations";

/** what a board's graph (extract.ts) says at a glance */
export class BoardOverview {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  /**
   * A board holds files of the repository: the models it shows say what it is about, so each comes
   * with its path and the id and notation the host's other tools take; notes, images, groups and
   * arrows are the board's own.
   */
  derived(): DerivedView {
    const { edges, meta } = this.#graph;
    const models = this.#ofType("model");
    const notes = this.#ofType("text");
    const images = this.#ofType("image");
    const groups = this.#ofType("group");
    const stats: Record<string, number> = {
      models: models.length,
      notes: notes.length,
      images: images.length,
      groups: groups.length,
      arrows: edges.length,
    };
    // only what is on the board: a new one would read "0 models, 0 notes, ..."
    const present = Object.fromEntries(Object.entries(stats).filter(([, v]) => v > 0));
    const title = meta?.title;
    return {
      notation: "board",
      name: typeof title === "string" ? title : null,
      summary: `Board with ${Object.keys(present).length > 0 ? counted(present) : "no elements"}`,
      stats,
      // `element` is the board's own id of a node (an arrow's from/to), `id`
      // a shown model's id; notation and id are null for a file that is no
      // model the host knows
      detail: {
        models: models.map((n) => ({
          element: n.id,
          path: BoardOverview.#text(n, "file"),
          notation: BoardOverview.#text(n, "notation"),
          id: BoardOverview.#text(n, "model"),
          group: BoardOverview.#group(n),
        })),
        notes: notes.map((n) => ({
          element: n.id,
          text: BoardOverview.#text(n, "text") ?? "",
          group: BoardOverview.#group(n),
        })),
        images: images.map((n) => ({
          element: n.id,
          path: BoardOverview.#text(n, "file"),
          group: BoardOverview.#group(n),
        })),
        groups: groups.map((n) => ({ element: n.id, label: n.name ?? null, group: BoardOverview.#group(n) })),
        arrows: edges.map((e) => ({ element: e.id, from: e.from, to: e.to, label: e.name ?? null })),
      },
    };
  }

  #ofType(type: string): ModelNode[] {
    return this.#graph.nodes.filter((n) => n.type === type);
  }

  /** a node's group, null on the board itself */
  static #group(n: ModelNode): string | null {
    return BoardOverview.#text(n, "parent");
  }

  /** a string of a node's extra, null when absent */
  static #text(n: ModelNode, key: string): string | null {
    const value = n.extra?.[key];
    return typeof value === "string" ? value : null;
  }
}
