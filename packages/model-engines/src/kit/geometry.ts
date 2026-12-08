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

/** a box as a walk passes it, in its lane: where it is */
const boxKey = (r: Rect): string => `${r.x},${r.y}`;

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
  /** the lane of a box: its size, and what else the engine's moves keep */
  const laneOf = (r: Rect): string => `${r.width},${r.height},${rules.lane?.(r) ?? ""}`;
  const lanes = items.map((item) => laneOf(rules.rectOf(item)));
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
      let box = inLane !== undefined || at.x >= from ? boxKey(at) : undefined;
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
      if (at.x >= from) passed.push({ box: box ?? boxKey(at), hit, ways: step.ways });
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
