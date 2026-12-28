/** The interactions a layout mode would leave on other teams than those they connected. */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import { cut, idList } from "@miragon/modeler-operations";
import type { TtDocument } from "@miragon/team-topologies-schema-model";

import { type Pair, PairEnds } from "./ends.ts";

/** how many of them a refusal names after the first */
const FEW = 3;

export class Parted {
  /** the first of them, by id */
  readonly first: string;
  /** the teams it connected, undefined where it connected no pair */
  readonly pair: Pair | undefined;
  /** the teams it would connect */
  readonly #now: Pair | undefined;
  readonly #others: readonly string[];

  private constructor(ids: readonly [string, ...string[]], before: PairEnds, after: PairEnds) {
    [this.first, ...this.#others] = ids;
    this.pair = before.byId.get(this.first)?.between;
    this.#now = after.byId.get(this.first)?.between;
  }

  /** what a mode that left `doc` as it is parted of the pairs `before` it, undefined where it kept every one */
  static in(doc: TtDocument, before: PairEnds): Parted | undefined {
    const after = new PairEnds(doc);
    const broken = (id: string, ends: InteractionEnds): boolean => !PairEnds.same(ends, after.byId.get(id));
    const [first, ...others] = [...before.byId]
      .filter(([id, ends]) => broken(id, ends))
      .map(([id]) => id)
      .sort();
    return first === undefined ? undefined : new Parted([first, ...others], before, after);
  }

  /** the ids a refusal hands on: the first interaction and its teams */
  get ids(): string[] {
    return [this.first, ...(this.pair ?? this.#now ?? [])].map((id) => cut(id));
  }

  /** what a mode would do to the first where it connected no pair: `connect int_a to team_a and team_b, ...` */
  get connecting(): string {
    const teams = this.#now ? `${cut(this.#now[0])} and ${cut(this.#now[1])}` : "two teams";
    return `connect ${cut(this.first)} to ${teams}, which it did not connect`;
  }

  /** the rest, to go on a refusal: `; so would int_b`, or nothing */
  get soWould(): string {
    return this.#others.length > 0 ? `; so would ${idList(this.#others, FEW)}` : "";
  }
}
