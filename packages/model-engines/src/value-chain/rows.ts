/**
 * The rows of a redraw: a top step (one under no parent) that no other top step
 * precedes starts a row, in reading order, and the row goes on with its successor
 * highest up (then furthest left), 45 right of it; every other successor starts a
 * row of its own below, 45 right of the step it follows. A top step on no chain is
 * a row of its own. The org units no step is assigned share one last row.
 *
 * Rows lie 60 apart, every block of a row (a step with all it holds, blocks.ts)
 * clear of the one before it by 45. A hierarchy running in a circle (which the
 * format reads) is drawn from the step that comes first in reading order. Linear in
 * the elements and connections, save the sorts.
 */
import type { Point } from "@miragon/modeler-operations";

import { type BlockExtent, Blocks, ORG_GAP } from "./blocks.ts";
import { ChainShape } from "./elements.ts";
import { APPEND_GAP } from "./place.ts";

/** the gap between two rows */
const ROW_GAP = 60;

/** a successor that starts a row of its own, right of the step it follows */
interface Branch {
  readonly first: ChainShape;
  readonly after: ChainShape;
}

/** a row as its blocks are set into it, each clear of those before it */
class Row {
  readonly #left: number;
  #headRight = Number.NEGATIVE_INFINITY;
  #bodyRight = Number.NEGATIVE_INFINITY;
  #bodyTop = Number.POSITIVE_INFINITY;
  #height = 0;

  /** `left`: where its first block's left edge lies */
  constructor(left: number) {
    this.#left = left;
  }

  get height(): number {
    return this.#height;
  }

  /** sets the block of `head` into the row; where its head starts */
  add(head: ChainShape, { minX, maxX, bottom, hasBody }: BlockExtent): number {
    let x = Math.max(this.#left - minX, Math.ceil(this.#headRight + APPEND_GAP - minX));
    if (hasBody && Number.isFinite(this.#bodyRight)) x = Math.max(x, Math.ceil(this.#bodyRight + APPEND_GAP - minX));
    if (head.height > this.#bodyTop) x = Math.max(x, Math.ceil(this.#bodyRight + APPEND_GAP));
    this.#headRight = Math.max(this.#headRight, x + head.width);
    if (hasBody) {
      this.#bodyRight = Math.max(this.#bodyRight, x + maxX);
      this.#bodyTop = Math.min(this.#bodyTop, head.height + APPEND_GAP);
    }
    this.#height = Math.max(this.#height, bottom);
    return x;
  }
}

/** the elements of a value chain in rows, drawn from the corner 0, 0 */
export class Rows {
  readonly #blocks = new Blocks();
  /** where each element lies in the drawing */
  readonly #at = new Map<ChainShape, Point>();
  /** the row of each element that heads a block, and of each org unit no step holds, from 1 */
  readonly #rowOf = new Map<ChainShape, number>();
  /** the org units no step holds */
  readonly #loose: readonly ChainShape[];
  #count = 0;
  /** where the next row goes */
  #nextY = 0;

  constructor(shapes: Iterable<ChainShape>) {
    const inOrder = [...shapes].sort(ChainShape.byReadingOrder);
    const steps = inOrder.filter((s) => s.type === "step");
    const tops = steps.filter((s) => !s.incoming.some((r) => r.type === "hierarchy"));
    const isTop = new Set(tops);
    const starts = tops.filter((s) => !s.incoming.some((r) => r.type === "sequence" && isTop.has(r.source)));
    this.#draw(starts, isTop);
    // a sequence in a circle: each of its steps is preceded, so none started a row
    this.#draw(tops, isTop);
    // a hierarchy in a circle: every step in it has a parent, so none is a top step
    this.#draw(steps, new Set(steps));
    this.#loose = inOrder.filter((s) => !this.#blocks.has(s));
    this.#drawLoose();
    this.#placeMembers();
  }

  /** every element, one after the step it is drawn under; those of no block last */
  get members(): readonly ChainShape[] {
    return [...this.#blocks.members, ...this.#loose];
  }

  at(member: ChainShape): Point {
    return this.#at.get(member)!;
  }

  /** the row of an element that no step holds */
  rowOf(member: ChainShape): number | undefined {
    return this.#rowOf.get(member);
  }

  /** the step an element is drawn under, if any */
  parentOf(member: ChainShape): ChainShape | undefined {
    return this.#blocks.offsetOf(member)?.parent;
  }

  /** a row from each of `starts` not drawn yet, and from every step its chain branches to; a row goes on with steps `among` */
  #draw(starts: readonly ChainShape[], among: ReadonlySet<ChainShape>): void {
    for (const start of starts) {
      if (this.#blocks.has(start)) continue;
      const branches = this.#drawRow(start, 0, among);
      for (const { first, after } of branches) {
        if (this.#blocks.has(first)) continue;
        const left = Math.ceil(this.at(after).x + after.width + APPEND_GAP);
        for (const branch of this.#drawRow(first, left, among)) branches.push(branch);
      }
    }
  }

  /** the row from `first`, its left edge at `left`; the branches it leaves for rows after it */
  #drawRow(first: ChainShape, left: number, among: ReadonlySet<ChainShape>): Branch[] {
    const row = new Row(left);
    const branches: Branch[] = [];
    this.#count += 1;
    let step: ChainShape | undefined = first;
    while (step !== undefined) {
      const after: ChainShape = step;
      const x = row.add(after, this.#blocks.add(after));
      this.#at.set(after, { x, y: this.#nextY });
      this.#rowOf.set(after, this.#count);
      const [next, ...more] = after.outgoing
        .filter((r) => r.type === "sequence" && among.has(r.target) && !this.#blocks.has(r.target))
        .map((r) => r.target)
        .sort(ChainShape.byReadingOrder);
      for (const branch of more) branches.push({ first: branch, after });
      step = next;
    }
    this.#nextY = Math.ceil(this.#nextY + row.height + ROW_GAP);
    return branches;
  }

  #drawLoose(): void {
    let x = 0;
    for (const unit of this.#loose) {
      this.#at.set(unit, { x, y: this.#nextY });
      this.#rowOf.set(unit, this.#count + 1);
      x = Math.ceil(x + unit.width + ORG_GAP);
    }
  }

  /** every member of a block at its parent's place plus its offset: the parents come first */
  #placeMembers(): void {
    for (const member of this.#blocks.members) {
      const offset = this.#blocks.offsetOf(member);
      if (offset === undefined) continue;
      const { x, y } = this.at(offset.parent);
      this.#at.set(member, { x: x + offset.dx, y: y + offset.dy });
    }
  }
}
