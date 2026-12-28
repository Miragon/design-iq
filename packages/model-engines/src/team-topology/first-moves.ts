/**
 * The move to send before a connect whose teams do not stand so that an interaction
 * fits: the first that would itself pass, and the connect after it. Never one of a
 * team drawn inside another, which it would take out.
 */
import { type Side, whole } from "@miragon/modeler-operations";
import type { InteractionMode } from "@miragon/team-topologies-schema-model";

import type { KeptPairs } from "./kept-pairs.ts";
import type { Rehearsal } from "./rehearsal.ts";
import type { Anchor, ConnectRequest, OpSkeleton } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** a team to move, and where to */
interface FirstMove {
  readonly team: string;
  readonly hint: Anchor;
}

export class FirstMoves {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #rehearse: Rehearsal | undefined;

  constructor(scene: Scene, pairs: KeptPairs, rehearse: Rehearsal | undefined) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#rehearse = rehearse;
  }

  /** the move before `connect`, undefined where none passes */
  offer(connect: ConnectRequest, mode: InteractionMode): OpSkeleton | undefined {
    const rehearse = this.#rehearse;
    if (rehearse === undefined) return undefined;
    const before = this.#pairs.ends();
    for (const { team, hint } of FirstMoves.#candidates(connect, mode)) {
      if (!whole(team) || !whole(hint.anchor) || this.#scene.around(team).length > 0) continue;
      try {
        rehearse(this.#scene.fork(), {
          requests: [
            { kind: "move", ids: [team], op: 0, hint },
            { ...connect, op: 1 },
          ],
          before,
        });
        return { op: "move", ids: [team], [hint.side]: hint.anchor };
      } catch {
        // not this one
      }
    }
    return undefined;
  }

  /** an x-as-a-service stacks its teams, the provider below; any other mode takes every side, the second team first */
  static *#candidates({ ends: [p, q] }: ConnectRequest, mode: InteractionMode): Generator<FirstMove> {
    if (mode === "x-as-a-service") {
      yield { team: p, hint: { side: "below", anchor: q } };
      yield { team: q, hint: { side: "above", anchor: p } };
      return;
    }
    const sides: readonly Side[] = ["rightOf", "below", "leftOf", "above"];
    for (const side of sides) yield { team: q, hint: { side, anchor: p } };
    for (const side of sides) yield { team: p, hint: { side, anchor: q } };
  }
}
