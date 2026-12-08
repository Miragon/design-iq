/**
 * Placement without numbers from the caller (docs/local-designiq-phase-2.md,
 * 3.5): a candidate slot next to a neighbour, then a sweep along one axis until
 * the slot is free and inside the notation's bounds, at most SWEEP_TRIES slots.
 * Coordinates are integers; boxes that only share an edge do not overlap.
 * Obstacles are visited in the order given, which the engines keep by id, so a
 * placement is deterministic. Pure.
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

/** the words of a side in a report line */
export const SIDE_WORDS: Readonly<Record<Side, string>> = {
  rightOf: "right of",
  leftOf: "left of",
  below: "below",
  above: "above",
};

/** the slots a sweep tries at most, the first one included */
export const SWEEP_TRIES = 50;

/** whether `rect` lies within plus or minus `limit` on both axes, its far edges included */
export function within(rect: Rect, limit: number): boolean {
  return rect.x >= -limit && rect.y >= -limit && rect.x + rect.width <= limit && rect.y + rect.height <= limit;
}

/** whether `a` and `b` overlap, or come closer than `margin` */
export function overlaps(a: Rect, b: Rect, margin = 0): boolean {
  return !(
    a.x + a.width + margin <= b.x ||
    b.x + b.width + margin <= a.x ||
    a.y + a.height + margin <= b.y ||
    b.y + b.height + margin <= a.y
  );
}

/** the first of `obstacles` that `rect` overlaps (closer than `margin`), or undefined when it is free */
export function blocker<T extends Rect>(rect: Rect, obstacles: Iterable<T>, margin = 0): T | undefined {
  for (const o of obstacles) if (overlaps(rect, o, margin)) return o;
  return undefined;
}

/** a box of `size` on `side` of `anchor`, `gap` away, centred on the anchor's other axis */
export function beside(anchor: Rect, size: Size, side: Side, gap: number): Rect {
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
 * `start`, or the first slot after it, `step` apart, that no obstacle blocks and
 * that lies within `limit` (a notation's coordinate bound: a slot past it is
 * blocked too); undefined after SWEEP_TRIES slots. `swept`: whether it had to move.
 */
export function sweep(
  start: Rect,
  obstacles: readonly Rect[],
  step: { readonly dx: number; readonly dy: number },
  margin = 0,
  limit = Number.POSITIVE_INFINITY,
): { rect: Rect; swept: boolean } | undefined {
  for (let i = 0; i < SWEEP_TRIES; i++) {
    const rect = { ...start, x: start.x + i * step.dx, y: start.y + i * step.dy };
    if (within(rect, limit) && blocker(rect, obstacles, margin) === undefined) return { rect, swept: i > 0 };
  }
  return undefined;
}

/** the cell size of a RectIndex, and the most cells one rect is filed under before it is checked on every query */
const CELL = 512;
const MAX_CELLS = 256;

/**
 * Rects filed by the grid cells they cover, so that a query on a large map looks
 * at its neighbourhood, not at every rect. `first` answers the overlapping rect
 * that was added first, as a scan in insertion order would; `all` every one, in
 * that order. A rect that covers more than MAX_CELLS cells, or whose cells a
 * double cannot count one by one (a cell number past a safe integer, where `x++`
 * stays where it is), is filed under no cell and checked on every query; a query
 * such as that looks at every rect.
 */
export class RectIndex<T> {
  readonly #cells = new Map<string, number[]>();
  readonly #oversized: number[] = [];
  readonly #items: { rect: Rect; value: T }[] = [];

  /** the cells `r` covers, or undefined when they are too many to walk, or cannot be walked one by one */
  #span(r: Rect): { x0: number; x1: number; y0: number; y1: number } | undefined {
    const s = {
      x0: Math.floor(r.x / CELL),
      x1: Math.floor((r.x + r.width) / CELL),
      y0: Math.floor(r.y / CELL),
      y1: Math.floor((r.y + r.height) / CELL),
    };
    if (![s.x0, s.x1, s.y0, s.y1].every(Number.isSafeInteger)) return undefined;
    return (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1) > MAX_CELLS ? undefined : s;
  }

  add(rect: Rect, value: T): void {
    const i = this.#items.push({ rect, value }) - 1;
    const s = this.#span(rect);
    if (s === undefined) {
      this.#oversized.push(i);
      return;
    }
    for (let x = s.x0; x <= s.x1; x++) {
      for (let y = s.y0; y <= s.y1; y++) {
        const key = `${x},${y}`;
        const cell = this.#cells.get(key);
        if (cell) cell.push(i);
        else this.#cells.set(key, [i]);
      }
    }
  }

  /** calls `visit` with the index of every rect added that may overlap `rect` grown by `margin`, some more than once */
  #candidates(rect: Rect, margin: number, visit: (i: number) => void): void {
    const grown = {
      x: rect.x - margin,
      y: rect.y - margin,
      width: rect.width + 2 * margin,
      height: rect.height + 2 * margin,
    };
    for (const i of this.#oversized) visit(i);
    const s = this.#span(grown);
    if (s === undefined) {
      for (let i = 0; i < this.#items.length; i++) visit(i);
    } else {
      for (let x = s.x0; x <= s.x1; x++) {
        for (let y = s.y0; y <= s.y1; y++) for (const i of this.#cells.get(`${x},${y}`) ?? []) visit(i);
      }
    }
  }

  /** the first rect added that overlaps `rect` (closer than `margin`), or undefined */
  first(rect: Rect, margin = 0): { rect: Rect; value: T } | undefined {
    let best = Number.POSITIVE_INFINITY;
    this.#candidates(rect, margin, (i) => {
      if (i < best && overlaps(rect, this.#items[i]!.rect, margin)) best = i;
    });
    return Number.isFinite(best) ? this.#items[best] : undefined;
  }

  /** every rect added that overlaps `rect` (closer than `margin`), in the order they were added */
  all(rect: Rect, margin = 0): { rect: Rect; value: T }[] {
    const found = new Set<number>();
    this.#candidates(rect, margin, (i) => {
      if (!found.has(i) && overlaps(rect, this.#items[i]!.rect, margin)) found.add(i);
    });
    return [...found].sort((a, b) => a - b).map((i) => this.#items[i]!);
  }
}
