/**
 * Which members of one group (or of the board's top level) a box overlaps, while
 * a cascade of pushes moves them (settle.ts).
 */
import { type Rect, Rectangle } from "@miragon/modeler-operations";

import type { BoardDoc } from "./doc.ts";

/** the cell size of a sibling grid, and the most cells a box is filed under before every query checks it */
const GRID_CELL = 512;
const GRID_MAX_CELLS = 256;
/** the movers a level scans its members for; with more it starts with a grid */
const FEW_MOVERS = 4;

/**
 * The members of one group (or of the top level), filed by the grid cells their
 * boxes cover, so that a cascade of pushes looks at each pushed node's
 * neighbourhood, not at every sibling. Kept current as a sibling moves.
 */
class SiblingGrid {
  readonly #cells = new Map<string, Set<string>>();
  readonly #oversized = new Set<string>();
  readonly #boxes = new Map<string, Rect>();

  constructor(doc: BoardDoc, parent: string | undefined) {
    for (const id of doc.childrenOf(parent)) this.set(id, doc.rect(id));
  }

  /** a sibling at its box, a new one or one that moved */
  set(id: string, r: Rect): void {
    const old = this.#boxes.get(id);
    if (old !== undefined) {
      this.#oversized.delete(id);
      for (const key of SiblingGrid.#keys(old) ?? []) this.#cells.get(key)?.delete(id);
    }
    this.#boxes.set(id, r);
    const keys = SiblingGrid.#keys(r);
    if (keys === undefined) {
      this.#oversized.add(id);
      return;
    }
    for (const key of keys) {
      const cell = this.#cells.get(key);
      if (cell) cell.add(id);
      else this.#cells.set(key, new Set([id]));
    }
  }

  /** the siblings whose boxes overlap `r`, by id */
  overlapping(r: Rect): string[] {
    const found = new Set<string>();
    const check = (id: string): void => {
      if (!found.has(id) && new Rectangle(r).overlaps(this.#boxes.get(id)!)) found.add(id);
    };
    for (const id of this.#oversized) check(id);
    const keys = SiblingGrid.#keys(r);
    if (keys === undefined) for (const id of this.#boxes.keys()) check(id);
    else for (const key of keys) for (const id of this.#cells.get(key) ?? []) check(id);
    return [...found].sort();
  }

  /** the cells a box covers, or undefined for a box too large, too far off (or not finite) to file */
  static #keys(r: Rect): string[] | undefined {
    const [x0, x1] = [Math.floor(r.x / GRID_CELL), Math.floor((r.x + r.width) / GRID_CELL)];
    const [y0, y1] = [Math.floor(r.y / GRID_CELL), Math.floor((r.y + r.height) / GRID_CELL)];
    // past 2^53 a cell's number plus one is the same number: the walk over the cells below would never end
    if (![x0, x1, y0, y1].every(Number.isSafeInteger)) return undefined;
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= GRID_MAX_CELLS)) return undefined;
    // a negative size (a board file may hold one) can leave a box no column or no row of cells, however many of the
    // other: it lies under none, and its count of none passed the check above
    if (x1 < x0 || y1 < y0) return [];
    const keys: string[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x},${y}`);
    return keys;
  }
}

/**
 * The siblings a mover overlaps, by id: a scan of the group's members while a
 * level has a node or two to settle, a SiblingGrid once a cascade of pushes
 * begins (or a level starts with many movers), so that no change scans every
 * sibling once per pushed node.
 */
export class Siblings {
  readonly #doc: BoardDoc;
  readonly #parent: string | undefined;
  #grid: SiblingGrid | undefined;

  constructor(doc: BoardDoc, parent: string | undefined, movers: number) {
    this.#doc = doc;
    this.#parent = parent;
    if (movers > FEW_MOVERS) this.#grid = new SiblingGrid(doc, parent);
  }

  overlapping(r: Rect): string[] {
    if (this.#grid) return this.#grid.overlapping(r);
    return this.#doc
      .childrenOf(this.#parent)
      .filter((id) => new Rectangle(r).overlaps(this.#doc.rect(id)))
      .sort();
  }

  /** a sibling pushed to its new box */
  moved(id: string): void {
    this.#grid ??= new SiblingGrid(this.#doc, this.#parent);
    this.#grid.set(id, this.#doc.rect(id));
  }
}
