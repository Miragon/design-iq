/**
 * A sweep past what lies in the way (the modeler's deconflict): elements placed
 * together go down slot by slot until they keep clear of every other element.
 */
import { Rectangle, RectIndex } from "@miragon/modeler-operations";

import type { ChainShape } from "./elements.ts";

/** how far a taken slot sweeps down, how many slots it tries, and the room it keeps around it */
const SWEEP_STEP = 30;
export const SWEEP_TRIES = 50;
export const SWEEP_MARGIN = 10;
/** a group this large or larger is swept with an index of the other elements, a smaller one by a scan */
const INDEXED_GROUP = 8;

/** a group of elements at the slot it was placed on, among the elements that stay */
export class Sweep {
  readonly #group: readonly ChainShape[];
  readonly #others: readonly ChainShape[];
  readonly #index: RectIndex<ChainShape> | undefined;

  /** `shapes`: every element, the group's own or not */
  constructor(group: readonly ChainShape[], shapes: Iterable<ChainShape>) {
    const own = new Set(group);
    this.#group = group;
    this.#others = [...shapes].filter((s) => !own.has(s));
    if (group.length < INDEXED_GROUP) return;
    this.#index = new RectIndex<ChainShape>();
    for (const s of this.#others) this.#index.add(s.rect, s);
  }

  /**
   * The group on its slot, or down by SWEEP_STEP until it keeps SWEEP_MARGIN from
   * every other element; past SWEEP_TRIES slots it stays on the last one, taken or
   * not (`under` tells). `move`: moves a member down by that much, as whoever keeps
   * the elements does it. Whether it had to move.
   */
  run(move: (member: ChainShape, down: number) => void): boolean {
    let swept = false;
    for (let i = 1; i < SWEEP_TRIES && this.#group.some((m) => this.under(m, SWEEP_MARGIN) !== undefined); i++) {
      for (const m of this.#group) move(m, SWEEP_STEP);
      swept = true;
    }
    return swept;
  }

  /** the first other element that a member lies on, or closer to than `margin` */
  under(member: ChainShape, margin = 0): ChainShape | undefined {
    if (this.#index !== undefined) return this.#index.first(member.rect, margin)?.value;
    const box = new Rectangle(member.rect);
    return this.#others.find((s) => box.overlaps(s, margin));
  }
}
