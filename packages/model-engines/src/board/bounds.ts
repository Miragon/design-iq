/**
 * The board's bounds and the box around several nodes. No node goes past BOUND
 * on either axis, as the Context Map's schema model bounds its map: a slot past
 * it is taken, and a placement, push, growth or hop that would cross it is no
 * room, so the engine never writes a number the canvas would not draw (a sum
 * past what JSON keeps is written as null).
 */
import { type At, cut, EngineRefusal, opAt, type Rect, Rectangle } from "@miragon/modeler-operations";

import type { BoardDoc } from "./doc.ts";

/** the board's bounds: every node's box lies within plus or minus this on both axes, its far edges included */
const BOUND = 1_000_000;

/** the bounds for the boxes of one group (or of the top level), whose coordinates start at the group's own corner */
export class Bounds {
  readonly #x: number;
  readonly #y: number;

  constructor(doc: BoardDoc, parent: string | undefined) {
    const { x, y } = parent === undefined ? { x: 0, y: 0 } : doc.abs(parent);
    this.#x = x;
    this.#y = y;
  }

  /** whether a box in the group's coordinates lies inside the board's bounds (NaN and Infinity do not) */
  hold(r: Rect): boolean {
    return new Rectangle({ ...r, x: this.#x + r.x, y: this.#y + r.y }).within(BOUND);
  }

  /**
   * No room inside the bounds: `what` for what ("for n_x", "to push n_x aside"),
   * `id` the node it names, `at` the op that has none, undefined for a layout.
   */
  static noRoom(at: At | undefined, what: string, id: string): EngineRefusal {
    return new EngineRefusal(
      "no-room",
      `${at ? `${opAt(at.op, at.verb)}: ` : ""}no room ${what} inside the board's bounds; move nodes apart first`,
      "model",
      { ...(at ? { op: at.op } : {}), ids: [cut(id)] },
    );
  }
}

/** the box around several boxes; without one its left and top are Infinity, its right and bottom -Infinity */
export class Extent {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;

  /** a loop, since a group's members can outnumber what a spread call takes */
  constructor(boxes: Iterable<Rect>) {
    let [left, top] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    let [right, bottom] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const r of boxes) {
      left = Math.min(left, r.x);
      top = Math.min(top, r.y);
      right = Math.max(right, r.x + r.width);
      bottom = Math.max(bottom, r.y + r.height);
    }
    this.left = left;
    this.top = top;
    this.right = right;
    this.bottom = bottom;
  }
}
