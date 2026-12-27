/**
 * The slots a board has for a node (docs/local-designiq-phase-2.md, 3.5 and
 * 4.2), each in the coordinates of the group it lies in: beside a neighbour
 * (NeighbourSlots), in a group's next cell (GroupCells), or right of the board's
 * content (BoardContent).
 */
import { GROUP_PADDING } from "@miragon/board-schema-model";
import { NEAR, type Rect, Rectangle, type Side, type Size, SWEEP_TRIES } from "@miragon/modeler-operations";

import { Bounds, Extent } from "./bounds.ts";
import type { BoardDoc } from "./doc.ts";

/** the gap to a neighbour and to the board's content */
const GAP = 80;
/** the gap between a group's cells, and between a node and one it pushes or tidies off */
export const CELL_GAP = 32;
/** how far a sweep steps */
const STEP = 40;
/** the room a slot beside a neighbour keeps from the other nodes */
const MARGIN = 32;
/** the cells of a group's row */
const COLUMNS = 3;

/** the node a slot is for: its size, and its id where it lies on the board already, which no slot keeps clear of */
export interface SlotNode {
  readonly size: Size;
  readonly id?: string;
}

/** a slot beside a neighbour: `swept` past the first one tried */
export interface Slot {
  readonly rect: Rect;
  readonly swept: boolean;
}

/**
 * The slots beside `anchor`, in its group, GAP away and aligned with it, one a
 * side. Swept, a side's is the first free one of SWEEP_TRIES, STEP apart, up for
 * `above`, down otherwise. Not swept, it is the one next to the anchor as it is
 * or none: past what lies there a moved node would stand next to that instead. In
 * a group a slot left of or above the group's padding is no place, since a group
 * grows right and down only, and neither is one past the board's bounds.
 */
export class NeighbourSlots {
  readonly #doc: BoardDoc;
  readonly #anchor: string;
  readonly #node: SlotNode;
  readonly #sweeps: boolean;
  readonly #parent: string | undefined;
  readonly #padded: boolean;
  readonly #bounds: Bounds;
  /** the boxes a swept slot keeps clear of */
  #others: readonly Rect[] | undefined;
  /** each side looked at once */
  readonly #found = new Map<Side, Slot | undefined>();
  readonly #taken = new Map<Side, readonly string[]>();

  constructor(doc: BoardDoc, anchor: string, node: SlotNode, sweeps: boolean) {
    this.#doc = doc;
    this.#anchor = anchor;
    this.#node = node;
    this.#sweeps = sweeps;
    this.#parent = doc.parentOf(anchor);
    this.#padded = doc.isGroup(this.#parent);
    this.#bounds = new Bounds(doc, this.#parent);
  }

  /** the slot on a side; undefined where a sweep finds none, or where the one next to the anchor is taken or no place */
  on(side: Side): Slot | undefined {
    if (!this.#found.has(side)) this.#found.set(side, this.#sweeps ? this.#sweep(side) : this.#next(side));
    return this.#found.get(side);
  }

  /** the nodes that lie where a slot that is not swept would be, by id; none where that is no place */
  taken(side: Side): readonly string[] {
    this.on(side);
    return this.#taken.get(side) ?? [];
  }

  /** `near`'s side: the first one free as it is, else the first a sweep frees, in NEAR's order */
  near(): Side | undefined {
    return NEAR.find((s) => this.on(s)?.swept === false) ?? NEAR.find((s) => this.on(s) !== undefined);
  }

  #sweep(side: Side): Slot | undefined {
    this.#others ??= this.#doc
      .childrenOf(this.#parent)
      .flatMap((id) => (id === this.#node.id ? [] : [this.#doc.rect(id)]));
    const start = this.#first(side);
    const dy = side === "above" ? -STEP : STEP;
    for (let i = 0; i < SWEEP_TRIES; i++) {
      const rect = { ...start, y: start.y + i * dy };
      if (this.#isPlace(rect) && new Rectangle(rect).blocker(this.#others, MARGIN) === undefined)
        return { rect, swept: i > 0 };
    }
    return undefined;
  }

  #next(side: Side): Slot | undefined {
    const rect = this.#first(side);
    if (!this.#isPlace(rect)) return undefined;
    const taken = this.#doc
      .childrenOf(this.#parent)
      .filter((id) => id !== this.#node.id && new Rectangle(rect).overlaps(this.#doc.rect(id), MARGIN))
      .sort();
    this.#taken.set(side, taken);
    return taken.length === 0 ? { rect, swept: false } : undefined;
  }

  /** the slot next to the anchor on a side */
  #first(side: Side): Rect {
    const a = this.#doc.rect(this.#anchor);
    const { size } = this.#node;
    switch (side) {
      case "rightOf":
        return { x: a.x + a.width + GAP, y: a.y, ...size };
      case "leftOf":
        return { x: a.x - GAP - size.width, y: a.y, ...size };
      case "below":
        return { x: a.x, y: a.y + a.height + GAP, ...size };
      case "above":
        return { x: a.x, y: a.y - GAP - size.height, ...size };
    }
  }

  #isPlace(r: Rect): boolean {
    return (!this.#padded || (r.x >= GROUP_PADDING.side && r.y >= GROUP_PADDING.top)) && this.#bounds.hold(r);
  }
}

/** a group's cells, row by row, COLUMNS a row, from the group's padding on, CELL_GAP apart */
export class GroupCells {
  readonly #doc: BoardDoc;
  readonly #group: string;

  constructor(doc: BoardDoc, group: string) {
    this.#doc = doc;
    this.#group = group;
  }

  /** the next cell for a node: right of the group's last row while the row has room, else a new row below */
  next({ id: self, size }: SlotNode): Rect {
    const members = this.#doc.childrenOf(this.#group).flatMap((id) => (id === self ? [] : [this.#doc.rect(id)]));
    if (members.length === 0) return { x: GROUP_PADDING.side, y: GROUP_PADDING.top, ...size };
    const lastTop = members.reduce((top, m) => Math.max(top, m.y), Number.NEGATIVE_INFINITY);
    const row = members.filter((m) => m.y < lastTop + size.height && m.y + m.height > lastTop);
    if (row.length < COLUMNS) {
      const beside = { x: new Extent(row).right + CELL_GAP, y: lastTop, ...size };
      if (new Rectangle(beside).blocker(members) === undefined) return beside;
    }
    return { x: GROUP_PADDING.side, y: new Extent(members).bottom + CELL_GAP, ...size };
  }
}

/** what lies on the board's top level */
export class BoardContent {
  readonly #extent: Extent;

  constructor(doc: BoardDoc) {
    this.#extent = new Extent(doc.childrenOf(undefined).map((id) => doc.rect(id)));
  }

  /** whether there is none to go right of */
  get isEmpty(): boolean {
    return !Number.isFinite(this.#extent.right);
  }

  /** the slot right of the content, top-aligned; the board's origin where there is none */
  rightOf(size: Size): Rect {
    if (this.isEmpty) return { x: 0, y: 0, ...size };
    return { x: Math.round(this.#extent.right + GAP), y: Math.round(this.#extent.top), ...size };
  }
}
