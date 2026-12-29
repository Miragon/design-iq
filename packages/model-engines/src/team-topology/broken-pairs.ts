/**
 * `pair-broken` for the interactions the pass would leave on other teams. It is put
 * on the request that caused it: the one that placed or moved an element that would
 * come between the two teams, with a way out for that request, else the one that
 * moved the interaction or one of its teams.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import { cut, EngineRefusal, idList } from "@miragon/modeler-operations";

import type { Pair } from "./ends.ts";
import type { KeptPairs } from "./kept-pairs.ts";
import { MODELER } from "./modeler.ts";
import type { OtherSidesInBatch } from "./other-sides.ts";
import type { BrokenPair } from "./pair-check.ts";
import { PartedPair } from "./parted-pair.ts";
import type { PassLog } from "./pass-log.ts";
import { type OpSkeleton, type PlaceRequest, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** how many of them a refusal names after the first */
const FEW = 3;

/** an element that comes between the two teams of an interaction, and the request that put it there */
interface Intruder {
  readonly id: string;
  readonly request: PlaceRequest;
}

export class BrokenPairs {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #log: PassLog;
  readonly #otherSides: OtherSidesInBatch;

  constructor(scene: Scene, pairs: KeptPairs, log: PassLog, otherSides: OtherSidesInBatch) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#log = log;
    this.#otherSides = otherSides;
  }

  /** the refusal of the first, which counts the others too */
  refusal([first, ...others]: readonly [BrokenPair, ...BrokenPair[]]): EngineRefusal {
    const { code, message, category, details } = this.#ofOne(first);
    const more =
      others.length > 0
        ? `; it would part ${idList(
            others.map(({ id }) => id),
            FEW,
          )} as well`
        : "";
    return new EngineRefusal(code, `${message}${more}`, category, details);
  }

  #ofOne({ id, now }: BrokenPair): EngineRefusal {
    const pair = this.#pairs.of(id);
    const intruder = this.#intruder(pair, now);
    if (intruder !== undefined) return this.#comesBetween(intruder, id, pair, now?.between);
    const cause = [id, ...(pair ?? [])].map((moved) => this.#log.causeOf(moved)).find((r) => r !== undefined);
    return new PartedPair(id, pair, now?.between).refusal(this.#scene, cause, "the placement");
  }

  /** the first team the interaction would sit on that is none of its pair and that a request put there */
  #intruder(pair: Pair | undefined, now: InteractionEnds | undefined): Intruder | undefined {
    for (const id of [...(now?.between ?? []), ...(now?.overlaps ?? [])]) {
      const request = this.#log.causeOf(id);
      if (request !== undefined && !pair?.includes(id)) return { id, request };
    }
    return undefined;
  }

  #comesBetween(intruder: Intruder, id: string, pair: Pair | undefined, now: Pair | undefined): EngineRefusal {
    const { request } = intruder;
    const send = this.#instead(request);
    const way = send ? `send instead ${JSON.stringify(send)}` : BrokenPairs.#byHand(request);
    const what =
      pair !== undefined
        ? `${cut(intruder.id)} would come between ${cut(pair[0])} and ${cut(pair[1])} and part ${cut(id)} from them; ${way}`
        : `with ${cut(intruder.id)} where the placement puts it, ${cut(id)} would connect ` +
          `${now ? `${cut(now[0])} and ${cut(now[1])}` : "teams"}, which it did not connect; ${way}` +
          (send ? "" : `, or a person places ${cut(id)} in ${MODELER}`);
    const ids = [id, ...(pair ?? now ?? []), intruder.id];
    return new RequestRefusals(request).refusal("pair-broken", what, "model", { ids, send });
  }

  #instead(request: PlaceRequest): OpSkeleton | undefined {
    if (request.kind === "connect") return undefined;
    if (request.kind === "add") return this.#otherSides.offer(request, request.skeleton, [request.id]);
    const { ids } = request;
    return this.#otherSides.offer(request, { op: "move", ids }, ids);
  }

  static #byHand(request: PlaceRequest): string {
    switch (request.kind) {
      case "add":
        return `name another neighbour for ${cut(request.id)}`;
      case "move":
        return "name another neighbour for the move";
      case "connect":
        return `a person places the teams in ${MODELER}`;
    }
  }
}
