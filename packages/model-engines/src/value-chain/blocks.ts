/**
 * The blocks of a redraw: a step with all it holds, its sub-steps and org units at
 * every depth, laid out below it.
 *
 * - Sub-steps under their parent: a column right of its middle (10 past it, as
 *   the modeler appends a first child), 45 below it and 30 apart, each with its
 *   own sub-steps and org units under it; the rake the canvas draws to a column
 *   runs down from the parent's middle.
 * - Org units under their step: one centred 45 below a step without sub-steps,
 *   more of them in a row 20 apart; at the head of the column under a step with
 *   sub-steps.
 *
 * A step under several parents is drawn under the first one reached, level by level
 * from the head of the block, an org unit assigned to several steps under the first.
 */
import { ChainShape } from "./elements.ts";
import { APPEND_GAP, FIRST_CHILD_OFFSET, STACK_GAP } from "./place.ts";

/** the gap between org units in a row */
export const ORG_GAP = 20;

/** where an element lies relative to the step it is drawn under */
interface Offset {
  readonly parent: ChainShape;
  readonly dx: number;
  readonly dy: number;
}

/** what a step holds below it, relative to its corner: the left and right edge, the bottom */
export interface BlockExtent {
  readonly minX: number;
  readonly maxX: number;
  readonly bottom: number;
  /** whether anything lies below the step */
  readonly hasBody: boolean;
}

/** the steps and org units drawn under a step, each in reading order */
interface Held {
  readonly kids: readonly ChainShape[];
  readonly units: readonly ChainShape[];
}

/** the box around what a step holds below it, as its members are placed */
class Body {
  readonly #step: ChainShape;
  #minX = Number.POSITIVE_INFINITY;
  #maxX = Number.NEGATIVE_INFINITY;
  #bottom: number;

  constructor(step: ChainShape) {
    this.#step = step;
    this.#bottom = step.height;
  }

  /** grows it over a member at its place relative to the step, with all that lies below that one */
  cover({ dx, dy }: Offset, member: Omit<BlockExtent, "hasBody">): void {
    this.#minX = Math.min(this.#minX, dx + member.minX);
    this.#maxX = Math.max(this.#maxX, dx + member.maxX);
    this.#bottom = Math.max(this.#bottom, dy + member.bottom);
  }

  /** the body with the step above it */
  get extent(): BlockExtent {
    return {
      minX: Math.min(0, this.#minX),
      maxX: Math.max(this.#step.width, this.#maxX),
      bottom: this.#bottom,
      hasBody: Number.isFinite(this.#minX),
    };
  }
}

export class Blocks {
  /** the elements drawn: a step takes what no step before it took */
  readonly #claimed = new Set<ChainShape>();
  readonly #offsets = new Map<ChainShape, Offset>();
  /** every member of a block after the step it is drawn under */
  readonly #members: ChainShape[] = [];

  /** whether a block holds the element */
  has(shape: ChainShape): boolean {
    return this.#claimed.has(shape);
  }

  get members(): readonly ChainShape[] {
    return this.#members;
  }

  /** where a member lies under a step; undefined for the head of a block */
  offsetOf(member: ChainShape): Offset | undefined {
    return this.#offsets.get(member);
  }

  /**
   * The block of `head`: every step and org unit it holds claimed level by level,
   * so a step under several parents goes to the one nearest the head, and each
   * placed relative to the step it is drawn under, the lowest level first.
   */
  add(head: ChainShape): BlockExtent {
    this.#claimed.add(head);
    const steps: ChainShape[] = [head];
    const held: Held[] = [];
    // the steps queue up behind the head, each held one for its step at the same index
    for (const s of steps) {
      const under = this.#claimUnder(s);
      held.push(under);
      for (const kid of under.kids) steps.push(kid);
    }
    const extents = new Map<ChainShape, BlockExtent>();
    for (let i = steps.length - 1; i >= 0; i--) extents.set(steps[i]!, this.#layOut(steps[i]!, held[i]!, extents));
    for (const [i, s] of steps.entries()) {
      this.#members.push(s);
      for (const unit of held[i]!.units) this.#members.push(unit);
    }
    return extents.get(head)!;
  }

  /** the steps and org units drawn under `s`, before any of them is laid out */
  #claimUnder(s: ChainShape): Held {
    const kids = s.outgoing
      .filter((r) => r.type === "hierarchy" && r.target.type === "step" && this.#claim(r.target))
      .map((r) => r.target);
    const units = [...s.outgoing, ...s.incoming]
      .filter((r) => r.type === "assignment")
      .map((r) => (r.source === s ? r.target : r.source))
      .filter((unit) => unit.type === "orgUnit" && this.#claim(unit));
    return { kids: kids.sort(ChainShape.byReadingOrder), units: units.sort(ChainShape.byReadingOrder) };
  }

  /** takes an element for a block; false where one has it */
  #claim(shape: ChainShape): boolean {
    if (this.#claimed.has(shape)) return false;
    this.#claimed.add(shape);
    return true;
  }

  /** places what `s` holds below it; `extents`: those of its sub-steps, laid out before it */
  #layOut(s: ChainShape, { kids, units }: Held, extents: ReadonlyMap<ChainShape, BlockExtent>): BlockExtent {
    const body = new Body(s);
    const put = (member: ChainShape, dx: number, dy: number): void => {
      const offset = { parent: s, dx, dy };
      this.#offsets.set(member, offset);
      body.cover(offset, extents.get(member) ?? { minX: 0, maxX: member.width, bottom: member.height });
    };
    const top = Math.ceil(s.height + APPEND_GAP);
    if (kids.length === 0) {
      let x = Math.round(s.width / 2 - (units[0]?.width ?? 0) / 2);
      for (const unit of units) {
        put(unit, x, top);
        x = Math.ceil(x + unit.width + ORG_GAP);
      }
      return body.extent;
    }
    const column = Math.round(s.width / 2) + FIRST_CHILD_OFFSET;
    let y = top;
    for (const unit of units) {
      put(unit, column, y);
      y = Math.ceil(y + unit.height + STACK_GAP);
    }
    for (const kid of kids) {
      const { minX, bottom } = extents.get(kid)!;
      put(kid, column - Math.min(0, minX), y);
      y = Math.ceil(y + bottom + STACK_GAP);
    }
    return body.extent;
  }
}
