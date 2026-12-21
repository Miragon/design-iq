/**
 * Placement without numbers from the caller (docs/local-designiq-phase-2.md,
 * 3.5): a candidate slot next to a neighbour, then a sweep along one axis until
 * the slot is free and inside the notation's bounds, at most SWEEP_TRIES slots;
 * and tidy's walk (walkApart), which moves overlapping boxes off each other one
 * after another, at most TIDY_MOVES moves a box. Coordinates are integers; boxes
 * that only share an edge do not overlap. Obstacles are visited in the order
 * given, which the engines keep by id, so a placement is deterministic. Pure.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Size {
  readonly x: number;
  readonly y: number;
}

/** the sides a neighbour hint names */
export type Side = "rightOf" | "leftOf" | "below" | "above";

/**
 * The order the sides are tried in, by a Context Map's or Board's `near` and by
 * a refusal for another side to send instead
 */
export const NEAR: readonly Side[] = ["rightOf", "below", "leftOf", "above"];

/** the words of a side in a report line */
export const SIDE_WORDS: Readonly<Record<Side, string>> = {
  rightOf: "right of",
  leftOf: "left of",
  below: "below",
  above: "above",
};

/** the slots a sweep tries at most, the first one included */
export const SWEEP_TRIES = 50;

/** how a sweep moves on: `step` from one slot to the next, the `margin` a slot keeps to an obstacle, the `limit` it stays within */
export interface SweepStride {
  readonly step: { readonly dx: number; readonly dy: number };
  readonly margin?: number;
  readonly limit?: number;
}

/**
 * A rect and what placement asks of it: whether it lies within a bound,
 * overlaps another or is blocked, the box beside it and the sweep from it
 */
export class Rectangle {
  readonly #rect: Rect;

  constructor(rect: Rect) {
    this.#rect = rect;
  }

  /** whether the rect lies within plus or minus `limit` on both axes, its far edges included */
  within(limit: number): boolean {
    const rect = this.#rect;
    return rect.x >= -limit && rect.y >= -limit && rect.x + rect.width <= limit && rect.y + rect.height <= limit;
  }

  /** whether the rect and `b` overlap, or come closer than `margin` */
  overlaps(b: Rect, margin = 0): boolean {
    const a = this.#rect;
    return !(
      a.x + a.width + margin <= b.x ||
      b.x + b.width + margin <= a.x ||
      a.y + a.height + margin <= b.y ||
      b.y + b.height + margin <= a.y
    );
  }

  /** the first of `obstacles` that the rect overlaps (closer than `margin`), or undefined when it is free */
  blocker<T extends Rect>(obstacles: Iterable<T>, margin = 0): T | undefined {
    for (const o of obstacles) if (this.overlaps(o, margin)) return o;
    return undefined;
  }

  /** a box of `size` on `side` of the rect, `gap` away, centred on the rect's other axis */
  beside(size: Size, side: Side, gap: number): Rect {
    const anchor = this.#rect;
    const cx = Math.round(anchor.x + anchor.width / 2 - size.width / 2);
    const cy = Math.round(anchor.y + anchor.height / 2 - size.height / 2);
    switch (side) {
      case "rightOf":
        return { x: Math.round(anchor.x + anchor.width + gap), y: cy, ...size };
      case "leftOf":
        return { x: Math.round(anchor.x - gap - size.width), y: cy, ...size };
      case "below":
        return { x: cx, y: Math.round(anchor.y + anchor.height + gap), ...size };
      case "above":
        return { x: cx, y: Math.round(anchor.y - gap - size.height), ...size };
    }
  }

  /**
   * the rect, or the first slot after it, `step` apart, that no obstacle blocks and
   * that lies within `limit` (a notation's coordinate bound: a slot past it is
   * blocked too); undefined after SWEEP_TRIES slots. `swept`: whether it had to move.
   */
  sweep(obstacles: readonly Rect[], stride: SweepStride): { rect: Rect; swept: boolean } | undefined {
    const start = this.#rect;
    const { step, margin = 0, limit = Number.POSITIVE_INFINITY } = stride;
    for (let i = 0; i < SWEEP_TRIES; i++) {
      const rect = { ...start, x: start.x + i * step.dx, y: start.y + i * step.dy };
      const slot = new Rectangle(rect);
      if (slot.within(limit) && slot.blocker(obstacles, margin) === undefined) return { rect, swept: i > 0 };
    }
    return undefined;
  }
}

/** the cell size of a RectIndex's finest grid, and the most cells one rect is filed under in any of its grids */
const CELL = 512;
const MAX_CELLS = 256;
/**
 * how many times wider each grid's cells are than those of the grid below it: a
 * power of two, so a coarser grid's cell number is a finer one's divided down
 * exactly, and a rect too large for one grid covers a few cells of the next
 */
const COARSER = 16;
/** the coarsest grid's level: cells of 512 * 16^8, about 2.2e12, far wider than any engine's bounds */
const TOP = 8;
/** cell numbers within this on both axes key a cell by a small integer, with no string to build */
const SMALL_CELL = 16_384;

type CellMap = Map<number | string, number[]>;

/** the edges of a span of cells, in coordinates */
interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** one grid of a RectIndex */
interface Grid {
  /** the width of its cells */
  readonly size: number;
  /** the rects filed in this grid, by the cells they cover */
  readonly cells: CellMap;
  /** the rects filed in this grid but those with a negative width or height, in the order they were added */
  readonly members: number[];
  /** the members of every finer grid, by this grid's cells: made on the first query that needs it, then kept */
  under?: CellMap;
}

/**
 * Rects filed by the grid cells they cover, so that a query on a large map looks
 * at its neighbourhood, not at every rect. `first` answers the overlapping rect
 * that was added first, as a scan in insertion order would; `all` every one, in
 * that order.
 *
 * A rect is filed in the finest grid (cells of CELL) if it covers at most
 * MAX_CELLS of its cells, else in the first coarser grid (cells COARSER times
 * as wide as the one below) where it does: a large box lies in a few cells of a
 * grid of its size, and a query meets it there. A query walks its cells in the
 * finest grid and in each coarser one that holds a rect; one that covers more
 * than MAX_CELLS cells of the finest grid walks the first grid where it covers
 * at most MAX_CELLS instead, where the rects of the finer grids are filed too
 * from the first such query on. So no query walks more than MAX_CELLS cells of
 * a grid (nor the columns of a span with no row).
 *
 * Nor does a query check more rects of a grid than the grid holds. Thin boxes
 * stacked closer than a cell lie under the same cells, each under many of them
 * (a box of 2,000,000 by 1 under 245 cells of 8,192), so a walk of those cells
 * would meet each of them many times: where the cells a query covers in a grid
 * hold more entries between them than the grid holds rects (or are more than
 * it holds), the grid's rects are scanned instead, each once. In the finest
 * grid that scan checks only the rects its walk would meet, so that it answers
 * as the walk does. Each grid then costs a query at most a count of MAX_CELLS
 * cells and a scan of its rects, where the index with one grid checked every
 * rect too large for it on every query.
 *
 * A rect whose cells a double cannot count one by one (a cell number past a safe
 * integer, where `x++` stays where it is), or that no grid takes, is filed under
 * no cell and checked on every query; a query such as that looks at every rect.
 * A rect with a negative width or height (a board file may hold one) gets the
 * answers the index gave it when it had one grid: it is found through its cells
 * of the finest grid alone, and a query of one checks every rect too large for
 * that grid.
 */
export class RectIndex<T> {
  readonly #items: { rect: Rect; value: T }[] = [];
  /** the grids by level, the finest first; a coarser one is made when a rect or a query first needs it */
  readonly #grids: Grid[] = [{ size: CELL, cells: new Map(), members: [] }];
  /** the rects filed in no grid, checked on every query */
  readonly #anywhere: number[] = [];
  /** the rects of the finest grid with a negative width or height */
  readonly #negative: number[] = [];
  /** how many grids have their `under` map */
  #unders = 0;
  /** the cells of the last #span */
  #x0 = 0;
  #x1 = 0;
  #y0 = 0;
  #y1 = 0;
  /** the query being answered: its rect and margin, the first hit so far and, for `all`, every hit */
  #query: Rect = { x: 0, y: 0, width: 0, height: 0 };
  #queryRectangle = new Rectangle(this.#query);
  #margin = 0;
  #best = Number.POSITIVE_INFINITY;
  #found: Set<number> | undefined;

  /** a cell's key in a grid's map */
  static #cellKey(x: number, y: number): number | string {
    return x > -SMALL_CELL && x < SMALL_CELL && y > -SMALL_CELL && y < SMALL_CELL
      ? x * (2 * SMALL_CELL) + y
      : `${x},${y}`;
  }

  /** grid `level`, made (with every grid below it) if it is not yet */
  #grid(level: number): Grid {
    while (this.#grids.length <= level) {
      this.#grids.push({ size: CELL * COARSER ** this.#grids.length, cells: new Map(), members: [] });
    }
    return this.#grids[level]!;
  }

  /**
   * the cells of `size` from `left` to `right` and from `top` to `bottom` of `edges`, kept
   * in #x0 to #y1; answers how many (a negative width or height may give none,
   * or a product of two negative counts: a span with no column or no row, which
   * #file and #walk pass over at once, however many rows or columns it has), or
   * NaN where a cell number is past a safe integer
   */
  #span(edges: Edges, size: number): number {
    const { left, top, right, bottom } = edges;
    const x0 = Math.floor(left / size);
    const x1 = Math.floor(right / size);
    const y0 = Math.floor(top / size);
    const y1 = Math.floor(bottom / size);
    if (!(
      Number.isSafeInteger(x0) &&
      Number.isSafeInteger(x1) &&
      Number.isSafeInteger(y0) &&
      Number.isSafeInteger(y1)
    )) {
      return Number.NaN;
    }
    this.#x0 = x0;
    this.#x1 = x1;
    this.#y0 = y0;
    this.#y1 = y1;
    return (x1 - x0 + 1) * (y1 - y0 + 1);
  }

  /** the cells of `size` that rect `r` covers (see #span) */
  #spanOf(r: Rect, size: number): number {
    return this.#span({ left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height }, size);
  }

  /** files rect `i` in `cells` under the cells of the last #span: none where it has no column or no row */
  #file(cells: CellMap, i: number): void {
    if (this.#x1 < this.#x0 || this.#y1 < this.#y0) return;
    for (let x = this.#x0; x <= this.#x1; x++) {
      for (let y = this.#y0; y <= this.#y1; y++) {
        const key = RectIndex.#cellKey(x, y);
        const cell = cells.get(key);
        if (cell) cell.push(i);
        else cells.set(key, [i]);
      }
    }
  }

  /** files member `i` of grid `level` in the `under` map of every coarser grid that has one */
  #fileUnder(level: number, i: number): void {
    if (this.#unders === 0) return;
    const r = this.#items[i]!.rect;
    for (let g = level + 1; g < this.#grids.length; g++) {
      const grid = this.#grids[g]!;
      if (grid.under === undefined) continue;
      this.#spanOf(r, grid.size);
      this.#file(grid.under, i);
    }
  }

  /** the `under` map of grid `level`, made from the members of every finer grid if it is not yet */
  #under(level: number): CellMap {
    const grid = this.#grids[level]!;
    if (grid.under !== undefined) return grid.under;
    const under: CellMap = new Map();
    for (let g = 0; g < level; g++) {
      for (const i of this.#grids[g]!.members) {
        this.#spanOf(this.#items[i]!.rect, grid.size);
        this.#file(under, i);
      }
    }
    grid.under = under;
    this.#unders++;
    return under;
  }

  add(rect: Rect, value: T): void {
    const i = this.#items.push({ rect, value }) - 1;
    const negative = !(rect.width >= 0 && rect.height >= 0);
    const cells = this.#spanOf(rect, CELL);
    if (cells <= MAX_CELLS) {
      const fine = this.#grids[0]!;
      this.#file(fine.cells, i);
      if (negative) this.#negative.push(i);
      else {
        fine.members.push(i);
        this.#fileUnder(0, i);
      }
      return;
    }
    if (!negative && !Number.isNaN(cells)) {
      for (let level = 1; level <= TOP; level++) {
        if (this.#spanOf(rect, CELL * COARSER ** level) > MAX_CELLS) continue;
        const grid = this.#grid(level);
        this.#file(grid.cells, i);
        grid.members.push(i);
        this.#fileUnder(level, i);
        return;
      }
    }
    this.#anywhere.push(i);
  }

  /** checks rect `i` against the query */
  #visit(i: number): void {
    const found = this.#found;
    if (found === undefined) {
      if (i < this.#best && this.#queryRectangle.overlaps(this.#items[i]!.rect, this.#margin)) this.#best = i;
    } else if (!found.has(i) && this.#queryRectangle.overlaps(this.#items[i]!.rect, this.#margin)) found.add(i);
  }

  /** checks every rect in `cells` under the cells of the last #span: none where it has no column or no row */
  #walk(cells: CellMap): void {
    if (cells.size === 0 || this.#x1 < this.#x0 || this.#y1 < this.#y0) return;
    for (let x = this.#x0; x <= this.#x1; x++) {
      for (let y = this.#y0; y <= this.#y1; y++) {
        const cell = cells.get(RectIndex.#cellKey(x, y));
        if (cell !== undefined) for (const i of cell) this.#visit(i);
      }
    }
  }

  /**
   * whether the cells of the last #span hold at most `limit` entries in `cells`
   * between them, a rect once for each of those cells it lies under: whether a
   * #walk there checks no more rects than a scan of `limit`. A single cell does,
   * and a span with no column or no row; a count stops as soon as it passes
   * `limit`.
   */
  #few(cells: CellMap, limit: number): boolean {
    const x0 = this.#x0;
    const x1 = this.#x1;
    const y0 = this.#y0;
    const y1 = this.#y1;
    if (x1 < x0 || y1 < y0 || (x0 === x1 && y0 === y1)) return true;
    let entries = 0;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        entries += cells.get(RectIndex.#cellKey(x, y))?.length ?? 0;
        if (entries > limit) return false;
      }
    }
    return true;
  }

  /** whether rect `i` of the finest grid lies under a cell of the last #span there: whether a #walk there meets it */
  #meets(i: number): boolean {
    const r = this.#items[i]!.rect;
    return (
      Math.max(Math.floor(r.x / CELL), this.#x0) <= Math.min(Math.floor((r.x + r.width) / CELL), this.#x1) &&
      Math.max(Math.floor(r.y / CELL), this.#y0) <= Math.min(Math.floor((r.y + r.height) / CELL), this.#y1)
    );
  }

  /**
   * checks the rects of the finest grid under the cells of the last #span there:
   * by a #walk, or where those cells hold more entries than the grid holds rects,
   * by a scan of the rects the walk would meet, each once
   */
  #walkFine(): void {
    const fine = this.#grids[0]!;
    if (this.#few(fine.cells, fine.members.length + this.#negative.length)) {
      this.#walk(fine.cells);
      return;
    }
    for (const i of fine.members) if (this.#meets(i)) this.#visit(i);
    for (const i of this.#negative) if (this.#meets(i)) this.#visit(i);
  }

  /**
   * checks the members of `grid` that a query within `edges` (from left to right
   * and from top to bottom) may overlap: those under its cells there, or every one
   * where they are fewer than those cells, or than the entries those cells hold
   */
  #walkOrScan(grid: Grid, edges: Edges): void {
    const members = grid.members;
    if (members.length === 0) return;
    if (this.#span(edges, grid.size) <= members.length && this.#few(grid.cells, members.length)) {
      this.#walk(grid.cells);
    } else for (const i of members) this.#visit(i);
  }

  /**
   * checks every rect added that may overlap the query, some more than once. In
   * the finest grid the query covers the cells of its rect grown by the margin,
   * as the index walked them when it had one grid; in a coarser one the cells
   * from its near edges less the margin to its far edges plus the margin, summed
   * as `overlaps` sums them: a member it overlaps (by that test) then shares a
   * cell with it, in floating point too, as long as no size and no margin is
   * negative. A query with one is answered as the one-grid index answered it.
   */
  #ask(): void {
    const q = this.#query;
    const margin = this.#margin;
    const left = q.x - margin;
    const top = q.y - margin;
    for (const i of this.#anywhere) this.#visit(i);
    const cells = this.#span(
      { left, top, right: left + (q.width + 2 * margin), bottom: top + (q.height + 2 * margin) },
      CELL,
    );
    if (Number.isNaN(cells)) {
      for (let i = 0; i < this.#items.length; i++) this.#visit(i);
      return;
    }
    const plain = q.width >= 0 && q.height >= 0 && margin >= 0;
    const right = q.x + q.width + margin;
    const bottom = q.y + q.height + margin;
    const edges: Edges = { left, top, right, bottom };
    const grids = this.#grids;
    if (cells <= MAX_CELLS) {
      this.#walkFine();
      for (let level = 1; level < grids.length; level++) {
        const grid = grids[level]!;
        if (plain) this.#walkOrScan(grid, edges);
        else for (const i of grid.members) this.#visit(i);
      }
      return;
    }
    // too large for the finest grid: the first grid where it covers at most MAX_CELLS cells, with the finer
    // grids' members filed there too
    let level = 1;
    while (level <= TOP && !(this.#span(edges, CELL * COARSER ** level) <= MAX_CELLS)) level++;
    if (!plain || level > TOP) {
      for (let i = 0; i < this.#items.length; i++) this.#visit(i);
      return;
    }
    const grid = this.#grid(level);
    const under = this.#under(level);
    this.#walkOrScan(grid, edges);
    this.#span(edges, grid.size);
    let finer = 0;
    for (let g = 0; g < level; g++) finer += grids[g]!.members.length;
    if (this.#few(under, finer)) this.#walk(under);
    else for (let g = 0; g < level; g++) for (const i of grids[g]!.members) this.#visit(i);
    for (let coarser = level + 1; coarser < grids.length; coarser++) {
      this.#walkOrScan(grids[coarser]!, edges);
    }
    for (const i of this.#negative) this.#visit(i);
  }

  /** the first rect added that overlaps `rect` (closer than `margin`), or undefined */
  first(rect: Rect, margin = 0): { rect: Rect; value: T } | undefined {
    this.#query = rect;
    this.#queryRectangle = new Rectangle(rect);
    this.#margin = margin;
    this.#best = Number.POSITIVE_INFINITY;
    this.#found = undefined;
    this.#ask();
    return Number.isFinite(this.#best) ? this.#items[this.#best] : undefined;
  }

  /** every rect added that overlaps `rect` (closer than `margin`), in the order they were added */
  all(rect: Rect, margin = 0): { rect: Rect; value: T }[] {
    const found = new Set<number>();
    this.#query = rect;
    this.#queryRectangle = new Rectangle(rect);
    this.#margin = margin;
    this.#found = found;
    this.#ask();
    this.#found = undefined;
    return [...found].sort((a, b) => a - b).map((i) => this.#items[i]!);
  }
}

/** the moves tidy gives one box at most: 3.5's bound on a sweep */
export const TIDY_MOVES = SWEEP_TRIES;

/** one move of a tidy walk: where a box goes off the one it overlaps, and the ways it went (bits the engine names) */
export interface TidyMove {
  readonly to: Rect;
  readonly ways: number;
}

/** what tidy's walk asks of an engine */
export interface TidyRules<T> {
  /** the box of an element where it is now */
  readonly rectOf: (item: T) => Rect;
  /** puts an element at the corner of `rect`, a box of its size */
  readonly put: (item: T, rect: Rect) => void;
  /**
   * where an element at `at` goes off `hit`, the first element kept that it
   * overlaps there: a box of its size, never left of `at`, in its lane. It reads
   * of the element only `at`, and its id for a refusal. Throws the engine's
   * no-room where the element has none.
   */
  readonly move: (item: T, at: Rect, hit: T) => TidyMove;
  /** the engine's no-room for an element that still overlaps `hit` after TIDY_MOVES moves */
  readonly stuck: (item: T, hit: T) => Error;
  /**
   * what every move keeps of a box besides its size, where the engine's moves
   * keep more (a Context Map's row): an element comes only to boxes of the lane
   * it starts in
   */
  readonly lane?: (rect: Rect) => string;
}

/** an element tidy's walk moved: the element it overlapped where it was, and the ways it went */
export interface Walked<T> {
  readonly item: T;
  readonly first: T;
  readonly ways: number;
}

/** where the walk of an element went on from a box it passed: where it ended, and how it got there */
interface Walk<T> {
  readonly to: Rect;
  /** the element it overlapped at that box */
  readonly hit: T;
  /** the ways it went from that box on */
  readonly ways: number;
}

/**
 * Tidy's walk: the elements in the order given (the engine's reading order),
 * each kept where it ends; one that overlaps one already kept moves off the first
 * of them (the one kept first) as the engine's `move` says, until it overlaps
 * none. An element moves at most TIDY_MOVES times: one that still overlaps is the
 * engine's `stuck` refusal. Answers the elements that moved, in that order.
 *
 * An element that comes to a box an earlier element of its size passed takes
 * that element's walk on from there in one step: the elements kept before that
 * one were kept first, so each of them is still the first an element on that
 * walk overlaps, and the walk is the same up to where that one ended, where it
 * overlaps that one. So a pile (every element at one spot, say) is taken apart
 * in one step an element, with the result of moving one box at a time; those
 * steps are not counted as its moves. A walk that comes to no such box (a pile
 * drawn on a diagonal, each element a little off the one before) goes one box at
 * a time, every move counted.
 *
 * Where a walk went on from a box is kept only while an element still to come
 * can come to that box: one of its lane (its size, and what else the engine's
 * moves keep) that starts left of it or at it, since no walk goes left. So a map
 * whose walks no other element meets (tight columns side by side, each context
 * moving past every one above it) keeps none and costs what its moves cost.
 */
export function walkApart<T>(items: readonly T[], rules: TidyRules<T>): Walked<T>[] {
  return new TidyWalk(items, rules).walk();
}

/**
 * One tidy walk (walkApart) over the elements in the engine's reading order,
 * under the engine's rules
 */
class TidyWalk<T> {
  readonly #items: readonly T[];
  readonly #rules: TidyRules<T>;

  constructor(items: readonly T[], rules: TidyRules<T>) {
    this.#items = items;
    this.#rules = rules;
  }

  /** a box as a walk passes it, in its lane: where it is */
  static #boxKey(r: Rect): string {
    return `${r.x},${r.y}`;
  }

  /** the lane of a box: its size, and what else the engine's moves keep */
  #laneOf(r: Rect): string {
    return `${r.width},${r.height},${this.#rules.lane?.(r) ?? ""}`;
  }

  walk(): Walked<T>[] {
    const items = this.#items;
    const rules = this.#rules;
    const lanes = items.map((item) => this.#laneOf(rules.rectOf(item)));
    /** for each element, the leftmost x an element after it in its lane starts at */
    const reach = new Float64Array(items.length);
    const leftmost = new Map<string, number>();
    for (let i = items.length - 1; i >= 0; i--) {
      const lane = lanes[i]!;
      reach[i] = leftmost.get(lane) ?? Number.POSITIVE_INFINITY;
      leftmost.set(lane, Math.min(reach[i]!, rules.rectOf(items[i]!).x));
    }
    const kept = new RectIndex<T>();
    /** by lane, where the walks went on from the boxes they passed */
    const walks = new Map<string, Map<string, Walk<T>>>();
    const walked: Walked<T>[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      const inLane = walks.get(lanes[i]!);
      let first: T | undefined;
      let ways = 0;
      let moves = 0;
      /**
       * the boxes the element passed that an element still to come can come to
       * (no walk goes left, so every box after the first of them is one too), the
       * element it overlapped at each and the ways it went on
       */
      const passed: { box: string; hit: T; ways: number }[] = [];
      const from = reach[i]!;
      let at = rules.rectOf(item);
      for (;;) {
        /** the key of the box the element is at, where a walk may have passed it or one may come to it */
        let box = inLane !== undefined || at.x >= from ? TidyWalk.#boxKey(at) : undefined;
        const walk = box === undefined ? undefined : inLane?.get(box);
        if (box !== undefined && walk !== undefined) {
          if (at.x >= from) passed.push({ box, hit: walk.hit, ways: walk.ways });
          first ??= walk.hit;
          ways |= walk.ways;
          rules.put(item, walk.to);
          at = rules.rectOf(item);
          box = undefined;
        }
        const hit = kept.first(at)?.value;
        if (hit === undefined) break;
        first ??= hit;
        if (moves === TIDY_MOVES) throw rules.stuck(item, hit);
        const step = rules.move(item, at, hit);
        if (at.x >= from) passed.push({ box: box ?? TidyWalk.#boxKey(at), hit, ways: step.ways });
        ways |= step.ways;
        rules.put(item, step.to);
        at = rules.rectOf(item);
        moves++;
      }
      // every box the element passed leads to where it ended, with the ways it went from there on
      if (passed.length > 0) {
        let lane = inLane;
        if (lane === undefined) walks.set(lanes[i]!, (lane = new Map()));
        let on = 0;
        for (let j = passed.length - 1; j >= 0; j--) {
          const p = passed[j]!;
          on |= p.ways;
          lane.set(p.box, { to: at, hit: p.hit, ways: on });
        }
      }
      if (first !== undefined) walked.push({ item, first, ways });
      kept.add(at, item);
    }
    return walked;
  }
}
