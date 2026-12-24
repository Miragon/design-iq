/**
 * The slots a context can take on a map (docs/local-designiq-phase-2.md, 3.5 and
 * 4.1): next to a neighbour on one of its sides, or a cell of the grid. A slot is
 * free when it keeps MARGIN to every other context, and clean when besides no
 * relationship's line runs through it and its own lines run through no other
 * context (lines.ts). A clean slot goes before one that is only free, and behind
 * every one of them stands the rule that looks at the contexts alone, at the gap
 * of CLOSE: so neither a line nor the wider gap ever makes a refusal.
 */
import { type BoundedContext, MAX_COORDINATE } from "@miragon/context-maps-schema-model";
import { NEAR, type Rect, Rectangle, type Side, SWEEP_TRIES } from "@miragon/modeler-operations";

import { Boxes, Lines, type Placed, type Scene } from "./lines.ts";

/**
 * The gap to a neighbour: room for a relationship's marks between the two boxes,
 * at each end its letter and its role chips. The widest pair the rules allow, OHS
 * and PL upstream of an ACL on a horizontal line, takes 156.4 (measured in the
 * renderer; 127.3 for OHS and ACL alone, 125.7 for the widest pair on a vertical
 * line). In a narrower gap one chip covers another or slides under a box.
 */
export const GAP = 160;
/**
 * The gap where GAP has no room, as between two contexts of a row the modeler drew:
 * its autoPlace keeps 50 (and draws its new relationship without roles). Next to
 * the neighbour with cramped chips says more than behind another context, or than a
 * refusal.
 */
export const CLOSE = 50;
/** the schema model's bound for a coordinate: no context of the engine's reaches past it, its far edges included */
export const BOUND = MAX_COORDINATE;
/** the CML import's grid: columns, cell size, origin */
export const GRID = { columns: 3, width: 320, height: 220, x: 60, y: 80 } as const;
/** how far a sweep steps, and how far it goes at most */
const STEP = 30;
const FURTHEST = SWEEP_TRIES * STEP;
/** the room a placed context keeps around it */
const MARGIN = 20;
/** the grid cells a default placement tries before it goes below everything */
const GRID_TRIES = 300;
/** how many cells past the first free one are looked at for a clean one: four rows, about a screen */
const GRID_LOOKS_ON = 12;

/**
 * What a slot next to a neighbour is worth, the best first: clean for every line of
 * the context's own; clean for the one to the neighbour, though another of its lines
 * runs through a context; the first slot at GAP, on another's line; the first at
 * CLOSE; a clean one that no longer faces the neighbour; whatever the sweep at CLOSE
 * comes to
 */
const RANK = { clean: 0, cleanToNeighbour: 1, beside: 2, close: 3, further: 4, swept: 5 } as const;

/** a slot found on a side of a neighbour: `swept` past the first one tried */
export interface Found {
  readonly side: Side;
  readonly rect: Rect;
  readonly swept: boolean;
  readonly rank: (typeof RANK)[keyof typeof RANK];
}

/**
 * The slots next to `neighbour`, the best one of each side. A new context's are
 * swept, a moved one takes the first slot of a gap as it is or none: past what lies
 * there it would stand next to that instead.
 */
export class NeighbourSlots {
  readonly #scene: Scene;
  readonly #id: string;
  readonly #neighbour: Placed;
  readonly #size: { readonly width: number; readonly height: number };
  readonly #sweeps: boolean;
  readonly #boxes: Boxes;
  /** the lines around the slots that face the neighbour; none for the rule that looks at the contexts alone */
  readonly #lines: Lines | undefined;
  /** each side looked at once */
  readonly #found = new Map<Side, Found | undefined>();
  readonly #taken = new Map<Side, readonly string[]>();

  constructor(scene: Scene, c: BoundedContext, neighbour: Placed, verb: "add" | "move") {
    this.#scene = scene;
    this.#id = c.id;
    this.#neighbour = neighbour;
    this.#size = c.size;
    this.#sweeps = verb === "add";
    this.#boxes = new Boxes(scene.boxes, c.id, this.#region(FURTHEST), MARGIN);
    if (scene.judgesLines) this.#lines = this.#linesWithin(Math.max(...NEAR.map((side) => this.#facing(side))));
  }

  /** the best slot on a side; undefined where a sweep at CLOSE finds none, or a move's is taken or past the bounds */
  on(side: Side): Found | undefined {
    if (!this.#found.has(side)) {
      this.#found.set(side, (this.#lines && this.#nextTo(side, this.#lines)) ?? this.#close(side));
    }
    return this.#found.get(side);
  }

  /** the contexts that lie where a move would go, by id; none where that is past the bounds */
  taken(side: Side): readonly string[] {
    this.on(side);
    return this.#taken.get(side) ?? [];
  }

  /**
   * `near`'s slot: the best of the four sides', one as it is before a swept one of its rank, in NEAR's order. Naming no
   * side, it goes past what faces the neighbour for a clean one before it takes one of the sweep at CLOSE
   */
  near(): Found | undefined {
    const found = NEAR.map((side) => this.on(side)).filter((f) => f !== undefined);
    const best = found.sort((a, b) => a.rank - b.rank || Number(a.swept) - Number(b.swept))[0];
    return best?.rank === RANK.swept ? (this.#further() ?? best) : best;
  }

  /**
   * The slot of a new context without a hint: right, unless another one near the
   * neighbour is worth more, so that a hub's downstreams go around it, not down one
   * long column behind each other's lines. The rule that looks at the contexts alone
   * knows right only.
   */
  byDefault(): Found | undefined {
    const right = this.on("rightOf");
    if (right?.rank === RANK.clean || this.#lines === undefined) return right;
    const best = this.near();
    return best && right && right.rank <= best.rank ? right : best;
  }

  /** the first slot of a side, `gap` away on the neighbour's centre line */
  #first(side: Side, gap: number): Rect {
    return new Rectangle(this.#neighbour.rect).beside(this.#size, side, gap);
  }

  /** the rect every slot lies in, on whichever side, swept by `sweep` at most */
  #region(sweep: number): Rect {
    const { x, y, width, height } = Boxes.around(NEAR.map((side) => this.#first(side, GAP)));
    return { x, y: y - sweep, width, height: height + 2 * sweep };
  }

  #linesWithin(sweep: number): Lines {
    return new Lines(this.#scene, this.#id, this.#region(sweep), this.#neighbour);
  }

  /**
   * How far a side's sweep still faces the neighbour: as far again as its first slot at GAP stands from it, middle to
   * middle. Right and left of it a slot swept further stands below it, and below and above it one is no longer next to
   * it. A move sweeps nowhere.
   */
  #facing(side: Side): number {
    if (!this.#sweeps) return 0;
    const [n, first] = [this.#neighbour.rect, this.#first(side, GAP)];
    return side === "rightOf" || side === "leftOf"
      ? Math.abs(first.x + first.width / 2 - n.x - n.width / 2)
      : Math.abs(first.y + first.height / 2 - n.y - n.height / 2);
  }

  /** a side's slots `gap` away, free and inside the bounds, swept up to `furthest`: up for `above`, down otherwise */
  *#sweep(side: Side, gap: number, furthest: number): Generator<Omit<Found, "rank">> {
    const first = this.#first(side, gap);
    const step = side === "above" ? -STEP : STEP;
    for (let i = 0; i < SWEEP_TRIES && i * STEP <= furthest; i++) {
      const rect = { ...first, y: first.y + i * step };
      if (new Rectangle(rect).within(BOUND) && this.#boxes.free(rect, MARGIN)) yield { side, rect, swept: i > 0 };
    }
  }

  /** the first clean slot that faces the neighbour, else the first one at GAP, unless another context lies between */
  #nextTo(side: Side, lines: Lines): Found | undefined {
    let toNeighbour: Found | undefined;
    let beside: Found | undefined;
    for (const slot of this.#sweep(side, GAP, this.#facing(side))) {
      if (!lines.sees(slot.rect)) continue;
      if (!slot.swept) beside = { ...slot, rank: RANK.beside };
      if (!lines.clear(slot.rect)) continue;
      if (lines.seesOthers(slot.rect)) return { ...slot, rank: RANK.clean };
      toNeighbour ??= { ...slot, rank: RANK.cleanToNeighbour };
    }
    return toNeighbour ?? beside;
  }

  /** the first slot at GAP that is clean to the neighbour, on any side, however far a sweep goes for it */
  #further(): Found | undefined {
    if (this.#lines === undefined) return undefined;
    const lines = this.#linesWithin(FURTHEST);
    for (const side of NEAR) {
      for (const slot of this.#sweep(side, GAP, FURTHEST)) {
        if (lines.sees(slot.rect) && lines.clear(slot.rect)) return { ...slot, rank: RANK.further };
      }
    }
    return undefined;
  }

  /** the slot at CLOSE, whatever lines run there: a new context's swept until it is free, a moved one's as it is */
  #close(side: Side): Found | undefined {
    if (this.#sweeps) {
      const { value: slot } = this.#sweep(side, CLOSE, FURTHEST).next();
      return slot && { ...slot, rank: slot.swept ? RANK.swept : RANK.close };
    }
    const rect = this.#first(side, CLOSE);
    if (!new Rectangle(rect).within(BOUND)) return undefined;
    const taken = this.#boxes.blockers(rect, MARGIN).sort();
    this.#taken.set(side, taken);
    return taken.length === 0 ? { side, rect, swept: false, rank: RANK.close } : undefined;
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
  readonly #size: { readonly width: number; readonly height: number };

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
    const boxes = new Boxes(this.#scene.boxes, this.#id, this.#region(0, GRID_TRIES), MARGIN);
    const isFree = (i: number): boolean =>
      new Rectangle(this.#cell(i)).within(BOUND) && boxes.free(this.#cell(i), MARGIN);
    let first = 0;
    while (first < GRID_TRIES && !isFree(first)) first++;
    if (first === GRID_TRIES) return this.#belowAll();
    const end = Math.min(GRID_TRIES, first + 1 + GRID_LOOKS_ON);
    const lines = new Lines(this.#scene, this.#id, this.#region(first, end));
    let clear: Rect | undefined;
    for (let i = first; i < end; i++) {
      const cell = this.#cell(i);
      if (!isFree(i) || !lines.clear(cell)) continue;
      if (lines.seesOthers(cell)) return cell;
      clear ??= cell;
    }
    return clear ?? this.#cell(first);
  }

  #cell(i: number): Rect {
    return {
      x: GRID.x + (i % GRID.columns) * GRID.width,
      y: GRID.y + Math.floor(i / GRID.columns) * GRID.height,
      ...this.#size,
    };
  }

  /** the rect the rows of the cells from `first` up to `end` lie in */
  #region(first: number, end: number): Rect {
    const row = (i: number): number => i - (i % GRID.columns);
    return Boxes.around([this.#cell(row(first)), this.#cell(row(end - 1) + GRID.columns - 1)]);
  }

  #belowAll(): Rect | undefined {
    let bottom: number = GRID.y;
    for (const [id, r] of this.#scene.boxes) if (id !== this.#id) bottom = Math.max(bottom, r.y + r.height);
    const below = { x: GRID.x, y: Math.round(bottom + GRID.height - this.#size.height), ...this.#size };
    return new Rectangle(below).within(BOUND) ? below : undefined;
  }
}
