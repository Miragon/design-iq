/**
 * The pair invariant: after the placement pass every interaction the topology had
 * connects the teams it connected, in the same order, and every new one those it
 * was seated on. The gate's safety net checks the same on the model graph.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";

import { Box } from "./box.ts";
import type { TtDocument } from "./draft.ts";
import { type Pair, PairEnds } from "./ends.ts";
import type { KeptPairs } from "./kept-pairs.ts";
import type { Scene } from "./scene.ts";
import { type Span, Spans } from "./spans.ts";

/** an interaction that does not connect what it connected; `now`: what it would */
export interface BrokenPair {
  readonly id: string;
  readonly now: InteractionEnds | undefined;
}

export class PairCheck {
  /** the topology as it was before the pass */
  readonly #doc: TtDocument;
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;

  constructor(doc: TtDocument, scene: Scene, pairs: KeptPairs) {
    this.#doc = doc;
    this.#scene = scene;
    this.#pairs = pairs;
  }

  /** the broken ones, by id */
  broken(): BrokenPair[] {
    const { before, seated } = this.#pairs;
    const after = this.#endsAfter(new Set([...before.keys(), ...seated.keys()]));
    const broken: string[] = [];
    for (const [id, ends] of before) if (after.has(id) && !PairEnds.same(ends, after.get(id))) broken.push(id);
    for (const [id, pair] of seated) if (!PairCheck.#isSeatedOn(pair, after.get(id))) broken.push(id);
    return broken.sort().map((id) => ({ id, now: after.get(id) }));
  }

  static #isSeatedOn(pair: Pair, now: InteractionEnds | undefined): boolean {
    return now?.seating === "seated" && now.between?.[0] === pair[0] && now.between[1] === pair[1];
  }

  /**
   * The ends, where the pass leaves the teams, of the interactions among `ids`
   * whose ends it may have changed; the others are not read. interactionEnds goes
   * by the teams that cross an interaction's extent across or along it, so those
   * are the ones the pass gave a box, and the ones whose extent crosses a team it
   * placed or moved, where that stood or stands now.
   */
  #endsAfter(ids: ReadonlySet<string>): ReadonlyMap<string, InteractionEnds> {
    const { given } = this.#scene;
    const teams = this.#doc.nodes.flatMap((t) => {
      const now = given.get(t.id);
      return now === undefined ? [] : [now, Box.of(t)];
    });
    const across = new Spans(teams.map((box): Span => [box.x, box.right]));
    const along = new Spans(teams.map((box): Span => [box.y, box.bottom]));
    const interactions = this.#doc.interactions.flatMap(({ id }) => {
      const box = this.#scene.box(id);
      const isAffected = given.has(id) || across.cross(box.x, box.right) || along.cross(box.y, box.bottom);
      return ids.has(id) && isAffected ? [this.#scene.interaction(id)!] : [];
    });
    return new PairEnds({ ...this.#doc, nodes: this.#scene.teams(), interactions }).byId;
  }
}
