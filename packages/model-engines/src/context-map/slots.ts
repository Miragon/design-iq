/**
 * The slots a context can take on a map (docs/local-designiq-phase-2.md, 3.5 and
 * 4.1): next to a neighbour on one of its sides, or a cell of the grid. A slot is
 * `free` when it keeps MARGIN to every other context, and `clean` when besides no
 * relationship's line runs through it and its own line to the neighbour runs
 * through no other context (lines.ts). A clean slot goes before a free one; where
 * there is none, the first free one is taken, never a refusal for a line.
 */
import { type BoundedContext, MAX_COORDINATE } from "@miragon/context-maps-schema-model";

import { NEAR, type Rect, Rectangle, type Side, type Size, SWEEP_TRIES } from "../kit/geometry.ts";
import { type Scene, Surroundings } from "./lines.ts";

/**
 * The gap to a neighbour: room for a relationship's marks between the two boxes,
 * at each end its letter and its role chips. The widest pair the rules allow, OHS
 * and PL upstream of an ACL on a horizontal line, takes 156.4 (measured in the
 * renderer; 127.3 for OHS and ACL alone, 125.7 for the widest pair on a vertical
 * line). In a narrower gap one chip covers another or slides under a box, as in
 * the 50 of the modeler's autoPlace, which draws its new relationship without
 * roles.
 */
export const GAP = 160;
/** the schema model's bound for a coordinate: no context of the engine's reaches past it, its far edges included */
export const BOUND = MAX_COORDINATE;
/** the CML import's grid: columns, cell size, origin */
export const GRID = { columns: 3, width: 320, height: 220, x: 60, y: 80 } as const;
/** how far a sweep steps */
const STEP = 30;
/** the room a placed context keeps around it */
const MARGIN = 20;
/** the grid cells a default placement tries before it goes below everything */
const GRID_TRIES = 300;
/** how many cells past the first free one are looked at for a clean one: four rows, about a screen */
const GRID_LOOKS_ON = 12;

/** a slot found for a context: `swept` past the first one tried */
export interface Found {
  readonly rect: Rect;
  readonly swept: boolean;
  readonly clean: boolean;
}

/**
 * The slots next to `neighbour`, by side. A new context's are swept: the first
 * clean one a sweep comes to, else the first free one. A moved one takes the slot
 * as it is or none: past what lies there it would stand next to that instead.
 */
export class NeighbourSlots {
  readonly #around: Surroundings;
  readonly #neighbour: Rect;
  readonly #size: Size;
  readonly #sweeps: boolean;
  /** each side looked at once */
  readonly #found = new Map<Side, Found | undefined>();
  readonly #taken = new Map<Side, readonly string[]>();

  constructor(scene: Scene, c: BoundedContext, neighbour: string, verb: "add" | "move") {
    this.#neighbour = scene.boxes.get(neighbour)!;
    this.#size = c.size;
    this.#sweeps = verb === "add";
    this.#around = new Surroundings(scene, c.id, this.#reach(), neighbour);
  }

  /** the slot on a side, or undefined where a sweep finds none, or a move's is taken or past the bounds */
  on(side: Side): Found | undefined {
    if (!this.#found.has(side)) {
      const first = new Rectangle(this.#neighbour).beside(this.#size, side, GAP);
      this.#found.set(side, this.#sweeps ? this.#swept(first, side) : this.#asItIs(first, side));
    }
    return this.#found.get(side);
  }

  /** the contexts that lie where a move would go, by id; none where that is past the bounds */
  taken(side: Side): readonly string[] {
    this.on(side);
    return this.#taken.get(side) ?? [];
  }

  /**
   * `near`'s side, each time the first in NEAR's order: one clean as it is, else one a sweep makes clean;
   * where no side has a clean slot, one free as it is, else one a sweep frees
   */
  near(): Side | undefined {
    return this.#clean() ?? this.#first((f) => !f.swept) ?? this.#first(() => true);
  }

  /**
   * The side of a new context without a hint: right, on a clean slot that still
   * faces the neighbour (no further below than right of it: past that it stands
   * below), as a hub's first few downstreams do; else `near`'s clean one, so that
   * a hub's next ones go around it, not down one long column behind each other's
   * lines. Without any, right on the first free slot; undefined where right has none.
   */
  byDefault(): Side | undefined {
    const right = this.on("rightOf");
    if (right?.clean && this.#faces(right.rect)) return "rightOf";
    return this.#clean() ?? (right && "rightOf");
  }

  /** the rect every slot lies in, on whichever side and however far swept */
  #reach(): Rect {
    const { x, y, width, height } = this.#neighbour;
    const dx = GAP + this.#size.width;
    const dy = GAP + this.#size.height + SWEEP_TRIES * STEP;
    return { x: x - dx, y: y - dy, width: width + 2 * dx, height: height + 2 * dy };
  }

  /** the first clean slot from `first` on (up for `above`, down otherwise), else the first free one */
  #swept(first: Rect, side: Side): Found | undefined {
    const step = side === "above" ? -STEP : STEP;
    let free: Found | undefined;
    for (let i = 0; i < SWEEP_TRIES; i++) {
      const rect = { ...first, y: first.y + i * step };
      if (!new Rectangle(rect).within(BOUND) || !this.#around.free(rect, MARGIN)) continue;
      if (this.#isClean(rect)) return { rect, swept: i > 0, clean: true };
      free ??= { rect, swept: i > 0, clean: false };
    }
    return free;
  }

  #asItIs(rect: Rect, side: Side): Found | undefined {
    if (!new Rectangle(rect).within(BOUND)) return undefined;
    const taken = this.#around.blockers(rect, MARGIN).sort();
    this.#taken.set(side, taken);
    return taken.length === 0 ? { rect, swept: false, clean: this.#isClean(rect) } : undefined;
  }

  #isClean(rect: Rect): boolean {
    return this.#around.clear(rect) && this.#around.reaches(rect);
  }

  #first(suits: (found: Found) => boolean): Side | undefined {
    return NEAR.find((side) => {
      const found = this.on(side);
      return found !== undefined && suits(found);
    });
  }

  #clean(): Side | undefined {
    return this.#first((f) => f.clean && !f.swept) ?? this.#first((f) => f.clean);
  }

  /** whether a slot right or left of the neighbour lies no further below it than beside it, middle to middle */
  #faces(slot: Rect): boolean {
    const n = this.#neighbour;
    const dx = slot.x + slot.width / 2 - (n.x + n.width / 2);
    const dy = slot.y + slot.height / 2 - (n.y + n.height / 2);
    return Math.abs(dy) <= Math.abs(dx);
  }
}

/**
 * The grid's cells for a context with no neighbour to go next to: a context
 * without a relationship, or an upstream of others. A cell is clean when the lines
 * to all of them run through no other context, and are long enough for their marks:
 * the grid leaves 120 between two columns and 110 between two rows.
 */
export class GridCells {
  readonly #scene: Scene;
  readonly #id: string;
  readonly #size: Size;

  constructor(scene: Scene, c: BoundedContext) {
    this.#scene = scene;
    this.#id = c.id;
    this.#size = c.size;
  }

  /**
   * The first free cell, unless a better one follows soon: the first clean one,
   * else the first with no line through it. Where no cell is free, a place below
   * everything; undefined where that lies past the bounds.
   */
  next(): Rect | undefined {
    const around = new Surroundings(this.#scene, this.#id, this.#region());
    let free: Rect | undefined;
    let clear: Rect | undefined;
    let last = GRID_TRIES;
    for (let i = 0; i < last; i++) {
      const rect = this.#cell(i);
      if (!new Rectangle(rect).within(BOUND) || !around.free(rect, MARGIN)) continue;
      if (free === undefined) {
        free = rect;
        last = Math.min(last, i + 1 + GRID_LOOKS_ON);
      }
      if (!around.clear(rect)) continue;
      if (around.reaches(rect)) return rect;
      clear ??= rect;
    }
    return clear ?? free ?? this.#belowAll();
  }

  #cell(i: number): Rect {
    return {
      x: GRID.x + (i % GRID.columns) * GRID.width,
      y: GRID.y + Math.floor(i / GRID.columns) * GRID.height,
      ...this.#size,
    };
  }

  /** the rect every cell lies in */
  #region(): Rect {
    const last = this.#cell(GRID_TRIES - 1);
    const width = Math.max(GRID.columns * GRID.width, last.x + last.width - GRID.x);
    return { x: GRID.x, y: GRID.y, width, height: last.y + last.height - GRID.y };
  }

  #belowAll(): Rect | undefined {
    let bottom: number = GRID.y;
    for (const [id, r] of this.#scene.boxes) if (id !== this.#id) bottom = Math.max(bottom, r.y + r.height);
    const below = { x: GRID.x, y: Math.round(bottom + GRID.height - this.#size.height), ...this.#size };
    return new Rectangle(below).within(BOUND) ? below : undefined;
  }
}
