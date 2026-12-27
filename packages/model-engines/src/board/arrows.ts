/**
 * The sides of a board's arrows (docs/local-designiq-phase-2.md, 4.2): an arrow
 * leaves and reaches the sides its ends face, as the canvas draws one it derives
 * (facingSides).
 */
import { facingSides } from "@miragon/board-schema-model";
import { cut } from "@miragon/modeler-operations";

import type { BoardDoc } from "./doc.ts";

/** the arrows of a board, turned to the sides their ends face */
export class ArrowSides {
  readonly #doc: BoardDoc;

  constructor(doc: BoardDoc) {
    this.#doc = doc;
  }

  /** the layout mode `repair`: every arrow; a line for each one that turned */
  turnAll(): string[] {
    return this.#turn(() => true);
  }

  /**
   * The arrows with an end among the `moved` nodes, and the `fresh` ones, which a
   * batch made and which are turned without a line: their created line says enough.
   */
  turnAt(moved: ReadonlySet<string>, fresh: ReadonlySet<string> = new Set()): string[] {
    if (moved.size === 0 && fresh.size === 0) return [];
    return this.#turn((id, source, target) => fresh.has(id) || moved.has(source) || moved.has(target), fresh);
  }

  /** turns the arrows between two drawn nodes that `asked` picks */
  #turn(
    asked: (id: string, source: string, target: string) => boolean,
    unsaid: ReadonlySet<string> = new Set(),
  ): string[] {
    const doc = this.#doc;
    const format: string[] = [];
    for (const [id, { source, target }] of doc.elements) {
      if (!doc.isArrow(id)) continue;
      const [from, to] = [source as string, target as string];
      if (from === to || !doc.isDrawn(from) || !doc.isDrawn(to) || !asked(id, from, to)) continue;
      const sides = facingSides(doc.abs(from), doc.abs(to));
      if (!doc.setSides(id, sides) || unsaid.has(id)) continue;
      format.push(`turned ${cut(id)} to face its ends: ${sides.sourceHandle} to ${sides.targetHandle}`);
    }
    return format;
  }
}
