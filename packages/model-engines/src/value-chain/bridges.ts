/**
 * The sequences that join what comes before a step that goes to what follows it.
 * A bridge joins every step before to every step after, so a step between many
 * grows the file by their product: the bridges of a batch are counted against one
 * cap, each before any of its op is made.
 */
import type { EngineRefusal } from "@miragon/modeler-operations";

import type { ChainDraft } from "./draft.ts";
import type { ChainRoute, ChainShape } from "./elements.ts";

/** the most sequences the bridges of a batch may add (a remove with bridge, a step a move takes out of its chain) */
export const BRIDGE_CAP = 2_000;

/** the sequences the bridges of a batch may still add */
export class BridgeBudget {
  #left = BRIDGE_CAP;

  /** takes one; false where none is left */
  take(): boolean {
    this.#left -= 1;
    return this.#left >= 0;
  }
}

/** a sequence that joins two steps around one that goes */
interface Bridge {
  readonly source: ChainShape;
  readonly target: ChainShape;
  readonly around: ChainShape;
}

/** the bridges of one op, planned while what goes is still there */
export class Bridges {
  readonly #draft: ChainDraft;
  readonly #goes: ReadonlySet<ChainRoute>;
  readonly #budget: BridgeBudget;
  readonly #joined = new Map<ChainShape, Set<ChainShape>>();
  readonly #planned: Bridge[] = [];

  /** `goes`: the connections the op removes, which join no steps any more */
  constructor(draft: ChainDraft, goes: ReadonlySet<ChainRoute>, budget: BridgeBudget) {
    this.#draft = draft;
    this.#goes = goes;
    this.#budget = budget;
  }

  get planned(): readonly Bridge[] {
    return this.#planned;
  }

  /**
   * Every step of `before` joined to every one of `after`, but for a pair a sequence
   * joins already; past the batch's budget it is `noRoom`.
   */
  plan(
    around: ChainShape,
    before: readonly ChainShape[],
    after: readonly ChainShape[],
    noRoom: () => EngineRefusal,
  ): void {
    for (const source of before) {
      for (const target of after) {
        if (source === target || this.#isJoined(source, target)) continue;
        if (!this.#budget.take()) throw noRoom();
        this.#join(source, target);
        this.#planned.push({ source, target, around });
      }
    }
  }

  /** whether a bridge joins the two, or a sequence that stays */
  #isJoined(source: ChainShape, target: ChainShape): boolean {
    if (this.#joined.get(source)?.has(target)) return true;
    return this.#draft.between("sequence", source, target).some((r) => !this.#goes.has(r));
  }

  #join(source: ChainShape, target: ChainShape): void {
    const joined = this.#joined.get(source);
    if (joined === undefined) this.#joined.set(source, new Set([target]));
    else joined.add(target);
  }
}
