/** Spans along one axis, to ask of many extents whether each crosses any of them. */

/** where a span starts and ends */
export type Span = readonly [number, number];

export class Spans {
  /** their union, sorted; spans that only touch are merged */
  readonly #union: readonly Span[];

  constructor(spans: Iterable<Span>) {
    const union: [number, number][] = [];
    for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
      const last = union.at(-1);
      if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
      else union.push([start, end]);
    }
    this.#union = union;
  }

  /** whether an extent crosses one with some width; one of no width on the seam of two crosses them too: more to look at, never less */
  cross(from: number, to: number): boolean {
    let low = 0;
    let high = this.#union.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#union[middle]![1] > from) high = middle;
      else low = middle + 1;
    }
    const next = this.#union[low];
    return next !== undefined && next[0] < to;
  }
}
