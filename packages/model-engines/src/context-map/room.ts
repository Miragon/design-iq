/**
 * The room a pass over a map lays its contexts out with (place.ts, tidy.ts): the
 * wide gap first, and the rule that never refuses more than the contexts' boxes do.
 */
import { isEngineRefusal, type Rect } from "@miragon/modeler-operations";

import type { BoundedContext, CmDocument } from "./draft.ts";

/** a map whose contexts a pass moves */
export class MapRoom {
  readonly #doc: CmDocument;

  constructor(doc: CmDocument) {
    this.#doc = doc;
  }

  /** the box of a context */
  static rectOf(c: BoundedContext): Rect {
    return { x: c.position.x, y: c.position.y, ...c.size };
  }

  /**
   * Runs `lay` with the gap that has room for a relationship's marks, and where that
   * is `no-room` once more from where the contexts stood, by the rule that looks at
   * the contexts alone, at the gap of CLOSE. So neither the wider gap nor a line ever
   * refuses a batch or a tidy, not even through where it puts the contexts before the
   * one without room, and what is refused is refused by that rule.
   */
  layOut(lay: (wide: boolean) => string[]): string[] {
    const stood = this.#doc.contexts.map((c) => c.position);
    try {
      return lay(true);
    } catch (e) {
      if (!isEngineRefusal(e) || e.code !== "no-room") throw e;
    }
    for (const [i, c] of this.#doc.contexts.entries()) c.position = stood[i]!;
    return lay(false);
  }
}
