/**
 * Where the Team Topology engine puts what a batch adds or moves
 * (docs/local-designiq-phase-2.md, 3.5 and 4.4): after the batch's model
 * operations, one deterministic placement pass in op order (pass.ts), worked out
 * on a scene and written into the topology once every request has its place. Pure.
 *
 * - **What a batch adds** goes next to its hint's neighbour, else by its kind
 *   (arrivals.ts, default-places.ts), past what is in the way; the next column or
 *   lane pushes that aside instead (next-stream.ts, push.ts).
 * - **What it moves** goes next to a neighbour, never past it (moves.ts), into the
 *   slot an add's hint takes too (neighbour-slots.ts).
 * - **What it connects** is seated on its two teams (connects.ts), for which a
 *   platform may widen (widening.ts).
 * - **Every pair stays:** after the pass each interaction connects the teams it
 *   connected, in the same order, or the batch is `pair-broken` (pair-check.ts).
 * - **A team drawn around others keeps them** (grouping.ts): no push and no widening
 *   parts them, and the outer team moves only with all of them. Only a move that
 *   names an inner team takes it out, and no refusal offers one that does.
 * - **A refusal offers an op to send instead** only where that op would itself pass:
 *   another side (other-sides.ts), a move to send first (first-moves.ts).
 *
 * No team is resized but a platform that widens, and nothing goes outside the
 * engine's bounds (bounds.ts). Every line names ids cut as the outline cuts them,
 * never a number of the file.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";

import type { TtDocument } from "./draft.ts";
import { PlacementPass } from "./pass.ts";
import type { PlaceRequest } from "./requests.ts";
import { Scene } from "./scene.ts";

export class Placement {
  readonly #doc: TtDocument;
  readonly #fresh: ReadonlySet<string>;
  readonly #before: ReadonlyMap<string, InteractionEnds>;

  /** `fresh`: the ids the batch added, which have no place yet; `before`: the interactions' ends before the batch */
  constructor(doc: TtDocument, fresh: ReadonlySet<string>, before: ReadonlyMap<string, InteractionEnds>) {
    this.#doc = doc;
    this.#fresh = fresh;
    this.#before = before;
  }

  /**
   * Gives every element of the topology its place and answers the format lines.
   * Throws the refusal of the first request it cannot place, the topology as it was.
   */
  run(requests: readonly PlaceRequest[]): string[] {
    const scene = Scene.of(this.#doc, this.#fresh);
    const pass = new PlacementPass(this.#doc, scene, (copy, work) => {
      new PlacementPass(this.#doc, copy).run(work);
    });
    const lines = pass.run({ requests, before: this.#before });
    scene.write();
    return lines;
  }
}
