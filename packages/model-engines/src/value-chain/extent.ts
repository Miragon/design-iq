/** The box around several boxes of a value chain. */
import type { Rect } from "@miragon/modeler-operations";

/** without a box its left and top are Infinity, its right and bottom -Infinity */
export class Extent {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;

  /** a loop, since a value chain can hold more elements than a spread call takes */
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

  get rect(): Rect {
    return { x: this.left, y: this.top, width: this.right - this.left, height: this.bottom - this.top };
  }
}
