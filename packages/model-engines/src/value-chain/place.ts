/**
 * Where the Value Chain engine puts an element (docs/local-designiq-phase-2.md,
 * 3.5 and 4.3): the append rules of @miragon/value-chain-renderer
 * (src/append/VcAutoPlaceBehavior.ts). A step in sequence goes right of its source,
 * an org unit below its step, a sub-step below its parent, right of the last child
 * where the children sit in a row, else below the lowest. A step `before` a step
 * takes that step's place, and one without a hint goes right of the value chain.
 * What lies in the way there is sweep.ts's and room.ts's.
 */
import { cut, type Point, type Size } from "@miragon/modeler-operations";

import type { ChainShape } from "./elements.ts";
import { Extent } from "./extent.ts";
import { Rake } from "./layout.ts";
import type { StepHint } from "./ops.ts";

/** the gap after a step in sequence, and below a step to its org unit or first child */
export const APPEND_GAP = 45;
/** how far right of its parent's middle a first child starts */
export const FIRST_CHILD_OFFSET = 10;
/** the gap after the last child of a row */
const CHILD_GAP = 20;
/** the gap below the lowest child of a stack */
export const STACK_GAP = 30;
/** the corner of the first element of an empty value chain */
const ORIGIN: Point = { x: 40, y: 40 };

/** the place next to a step that a hint of an op names */
export class HintedPlace {
  readonly hint: StepHint | "for";
  readonly anchor: ChainShape;

  constructor(hint: StepHint | "for", anchor: ChainShape) {
    this.hint = hint;
    this.anchor = anchor;
  }

  /** the place in a line */
  get words(): string {
    return `${this.hint === "for" ? "below" : this.hint} ${cut(this.anchor.id)}`;
  }

  /** where in the sequence a step goes in, which the chain right of it makes room at; none for `under` and `for` */
  get line(): number | undefined {
    if (this.hint === "after") return this.anchor.x + this.anchor.width;
    return this.hint === "before" ? this.anchor.x : undefined;
  }

  /** the corner of an element of `size` there, before a sweep, as the canvas creates a shape at a middle (half the size rounded) */
  corner(size: Size): Point {
    const { x, y } = this.#middle(size);
    if (this.hint === "before") return { x: this.anchor.x, y: y - Math.round(size.height / 2) };
    return { x: x - Math.round(size.width / 2), y: y - Math.round(size.height / 2) };
  }

  /** where the element's middle goes (desiredPosition); of `before` only the y counts, its x is the anchor's own */
  #middle(size: Size): Point {
    const { x, y, width, height } = this.anchor;
    switch (this.hint) {
      case "after":
      case "before":
        return { x: x + width + APPEND_GAP + size.width / 2, y: y + height / 2 };
      case "for":
        return { x: x + width / 2, y: y + height + APPEND_GAP + size.height / 2 };
      case "under":
        return this.#middleOfChild(size);
    }
  }

  #middleOfChild(size: Size): Point {
    const { x, y, width, height } = this.anchor;
    const { children, isRow } = new Rake(this.anchor);
    if (children.length === 0) {
      return {
        x: x + width / 2 + FIRST_CHILD_OFFSET + size.width / 2,
        y: y + height + APPEND_GAP + size.height / 2,
      };
    }
    if (isRow) {
      const last = HintedPlace.#furthest(children, (c) => c.x + c.width);
      return { x: last.x + last.width + CHILD_GAP + size.width / 2, y: last.y + size.height / 2 };
    }
    const lowest = HintedPlace.#furthest(children, (c) => c.y + c.height);
    return { x: lowest.x + size.width / 2, y: lowest.y + lowest.height + STACK_GAP + size.height / 2 };
  }

  /** the child whose `edge` lies furthest: the first of them where several do */
  static #furthest(children: readonly ChainShape[], edge: (child: ChainShape) => number): ChainShape {
    let best = children[0]!;
    for (const c of children) if (edge(c) > edge(best)) best = c;
    return best;
  }
}

/** the place of a step without a hint: right of the value chain as it is when this is made, or its origin where it is empty */
export class ChainEnd {
  /** the place in a line */
  readonly words: string;
  readonly #corner: Point;

  constructor(shapes: ReadonlyMap<string, ChainShape>) {
    const { right, top } = new Extent(shapes.values());
    const isEmpty = shapes.size === 0;
    this.words = isEmpty ? "at the value chain's origin" : "right of the value chain";
    this.#corner = isEmpty ? ORIGIN : { x: Math.round(right + APPEND_GAP), y: top };
  }

  /** the corner of an element there, whatever its size */
  corner(): Point {
    return this.#corner;
  }
}
