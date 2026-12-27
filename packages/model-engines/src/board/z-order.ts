/**
 * The z keys of new nodes, as the canvas gives them: a node on top of every
 * node, a group behind every node (fractionalIndexBetween), each with a key that
 * sorts there whatever keys the file holds.
 */
import { fractionalIndexBetween, isNodeAttrs } from "@miragon/board-schema-model";

import type { Attrs } from "./elements.ts";

/** the z keys of the nodes a board's canvas draws */
export class ZOrder {
  readonly #keys: readonly string[];

  constructor(elements: ReadonlyMap<string, Attrs>) {
    const keys: string[] = [];
    for (const a of elements.values()) if (isNodeAttrs(a)) keys.push(a.z);
    this.#keys = keys;
  }

  /** a key on top of every drawn node (the canvas's zOnTop) */
  onTop(): string {
    const top = this.#keys.reduce((max, z) => (z > max ? z : max), "");
    try {
      const key = fractionalIndexBetween(top);
      if (key > top) return key;
    } catch {
      // a key the canvas would not have written: the fallback below sorts after it all the same
    }
    return `${top}i`;
  }

  /** a key behind every drawn node (the canvas's key for a new group); a tie with the lowest where none sorts before it */
  behind(): string {
    if (this.#keys.length === 0) return fractionalIndexBetween();
    const low = this.#keys.reduce((min, z) => (z < min ? z : min));
    try {
      const key = fractionalIndexBetween(undefined, low);
      if (key < low) return key;
    } catch {
      // no key sorts before it: a tie, which the canvas breaks by element id
    }
    return low;
  }
}
