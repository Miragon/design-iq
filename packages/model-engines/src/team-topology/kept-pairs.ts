/**
 * The pairs the placement pass keeps: those the topology's interactions connected
 * before the batch, and those it has seated itself.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";

import { type Pair, PairEnds } from "./ends.ts";
import { ListsByKey } from "./lists-by-key.ts";

/** an interaction and the two teams it connects, in reading order */
export interface Connection {
  readonly id: string;
  readonly pair: Pair;
}

/** the interactions the topology had, by where they sit */
interface Before {
  readonly byTeam: ListsByKey<string>;
  /** the first by id on each pair, by the pair's key */
  readonly byPair: ReadonlyMap<string, Connection>;
}

export class KeptPairs {
  /** the ends before the batch */
  readonly before: ReadonlyMap<string, InteractionEnds>;
  readonly #isThere: (interaction: string) => boolean;
  readonly #seated = new Map<string, Pair>();
  #indexed: Before | undefined;

  /** `isThere`: whether the topology still has an interaction, which the batch may have removed */
  constructor(before: ReadonlyMap<string, InteractionEnds>, isThere: (interaction: string) => boolean) {
    this.before = before;
    this.#isThere = isThere;
  }

  /** the new interactions seated so far, in the order they were */
  get seated(): ReadonlyMap<string, Pair> {
    return this.#seated;
  }

  /** a new interaction sits on its teams */
  seat(interaction: string, pair: Pair): void {
    this.#seated.set(interaction, pair);
  }

  of(interaction: string): Pair | undefined {
    return this.#seated.get(interaction) ?? this.before.get(interaction)?.between;
  }

  /** the interactions a team is on, by id */
  on(team: string): string[] {
    const ids = [...this.#index().byTeam.of(team)];
    for (const [id, pair] of this.#seated) if (pair.includes(team)) ids.push(id);
    return ids.sort();
  }

  /** the interaction on a pair, if any: of those the topology had the first by id, else the first the pass seated */
  between(a: string, b: string): Connection | undefined {
    const key = PairEnds.keyOf(a, b);
    const had = this.#index().byPair.get(key);
    if (had !== undefined) return had;
    for (const [id, pair] of this.#seated) if (PairEnds.keyOf(...pair) === key) return { id, pair };
    return undefined;
  }

  /** the ends as they are now, for a copy of the pass that goes on from here: those before, and those seated */
  ends(): ReadonlyMap<string, InteractionEnds> {
    const ends = new Map(this.before);
    for (const [id, pair] of this.#seated)
      ends.set(id, { index: -1, id, seating: "seated", between: pair, overlaps: [...pair] });
    return ends;
  }

  #index(): Before {
    this.#indexed ??= this.#read();
    return this.#indexed;
  }

  #read(): Before {
    const byTeam = new ListsByKey<string>();
    const byPair = new Map<string, Connection>();
    for (const [id, { between: pair }] of this.before) {
      if (pair === undefined || !this.#isThere(id)) continue;
      for (const team of new Set(pair)) byTeam.add(team, id);
      const key = PairEnds.keyOf(...pair);
      const first = byPair.get(key);
      if (first === undefined || id < first.id) byPair.set(key, { id, pair });
    }
    return { byTeam, byPair };
  }
}
