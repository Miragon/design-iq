/**
 * What moves with a step: the step with its sub-steps, at every depth, and the org
 * units only they are assigned to.
 */
import type { Rect } from "@miragon/modeler-operations";

import type { ChainRoute, ChainShape } from "./elements.ts";
import { Extent } from "./extent.ts";

export class StepGroup {
  /** the steps, `head` first, then the org units */
  readonly members: readonly ChainShape[];
  readonly #held: ReadonlySet<ChainShape>;

  constructor(head: ChainShape) {
    const held = new Set([head]);
    // a set's walk comes to what is added on the way: the sub-steps of sub-steps
    for (const step of held) {
      for (const r of step.outgoing) if (r.type === "hierarchy" && r.target.type === "step") held.add(r.target);
    }
    // each org unit judged once: one assigned to thousands of the steps is not read again for each of them
    const judged = new Set<ChainShape>();
    for (const step of [...held]) {
      for (const unit of StepGroup.#assigned(step)) {
        if (unit.type !== "orgUnit" || judged.has(unit)) continue;
        judged.add(unit);
        if (StepGroup.#assigned(unit).every((s) => held.has(s))) held.add(unit);
      }
    }
    this.#held = held;
    this.members = [...held];
  }

  has(shape: ChainShape): boolean {
    return this.#held.has(shape);
  }

  /** the box around its members */
  get rect(): Rect {
    return new Extent(this.members).rect;
  }

  /** what a step or an org unit has an assignment with */
  static #assigned(end: ChainShape): ChainShape[] {
    const other = (r: ChainRoute): ChainShape => (r.source === end ? r.target : r.source);
    return [...end.outgoing, ...end.incoming].filter((r) => r.type === "assignment").map(other);
  }
}
