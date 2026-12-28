/** A box on the canvas: an element's, one it may take, or the one around several. */
import type { Point, Rect, Size } from "@miragon/modeler-operations";

/**
 * Its right and bottom edges are the sums of what it holds, also where it was
 * made from the edges (`around`): an edge kept beside the width can differ from
 * their sum in its last bit, and what is placed next to it with it.
 */
export class Box implements Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;

  constructor(rect: Rect) {
    this.x = rect.x;
    this.y = rect.y;
    this.width = rect.width;
    this.height = rect.height;
  }

  /** an element's box */
  static of({ position, size }: { readonly position: Point; readonly size: Size }): Box {
    return new Box({ x: position.x, y: position.y, width: size.width, height: size.height });
  }

  /** the box around `rects`, or undefined for none */
  static around(rects: Iterable<Rect>): Box | undefined {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rects) {
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.width);
      y1 = Math.max(y1, r.y + r.height);
    }
    return x0 === Infinity ? undefined : new Box({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }

  get right(): number {
    return this.x + this.width;
  }

  get bottom(): number {
    return this.y + this.height;
  }

  get position(): Point {
    return { x: this.x, y: this.y };
  }

  get size(): Size {
    return { width: this.width, height: this.height };
  }

  /** the box moved by a distance, which is added to its corner: a corner given anew can differ from the sum in its last bit */
  shifted(dx: number, dy: number): Box {
    return new Box({ x: this.x + dx, y: this.y + dy, width: this.width, height: this.height });
  }
}
