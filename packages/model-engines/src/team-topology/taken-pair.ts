/**
 * A pair of teams an interaction connects already: no second one goes between them
 * (`pair-exists`). The refusal offers to `set` the one there to the mode that was
 * asked for, where it can become that the way it sits, by the rules a connect keeps.
 */
import { facing } from "@designiq/notations/team-topology";
import { cut, type EngineRefusal, whole } from "@miragon/modeler-operations";
import type { InteractionMode } from "@miragon/team-topologies-schema-model";

import type { Pair } from "./ends.ts";
import type { Connection, KeptPairs } from "./kept-pairs.ts";
import { MODELER } from "./modeler.ts";
import { type ConnectRequest, type OpSkeleton, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";

export class TakenPair {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #there: Connection;

  constructor(scene: Scene, pairs: KeptPairs, there: Connection) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#there = there;
  }

  /** `mode`: what `request` would connect the pair as */
  refusal(request: ConnectRequest, mode: InteractionMode): EngineRefusal {
    const { id, pair } = this.#there;
    // none where the batch gave the interaction's id to an element of another kind
    const current = this.#scene.interaction(id)?.mode;
    const cannot = mode === "x-as-a-service" ? this.#cannotServe(request.ends) : undefined;
    const send: OpSkeleton | undefined =
      cannot === undefined && current !== mode && whole(id) ? { op: "set", id, set: { mode } } : undefined;
    let way = "";
    if (cannot !== undefined) {
      way = `; it cannot become an x-as-a-service${cannot}; a person moves one of them in ${MODELER}`;
    } else if (send) way = `; send instead ${JSON.stringify(send)}`;
    else if (current === mode) way = `; it is ${this.#already(mode)} already`;
    const what = `${cut(id)} already connects ${cut(pair[0])} and ${cut(pair[1])}${way}`;
    return new RequestRefusals(request).refusal("pair-exists", what, "model", { ids: [id, ...pair], send });
  }

  #already(mode: InteractionMode): string {
    return mode === "x-as-a-service" ? `an x-as-a-service from ${cut(this.#there.pair[1])}` : mode;
  }

  /** why it cannot become an x-as-a-service of `ends`, the provider first; undefined where it can */
  #cannotServe([provider, consumer]: Pair): string | undefined {
    const [upper, lower] = this.#there.pair;
    const face = facing(this.#scene.box(upper), this.#scene.box(lower));
    const arrangement = face?.arrangement ?? this.#pairs.before.get(this.#there.id)?.arrangement;
    if (arrangement !== "stacked") {
      return `: ${cut(upper)} and ${cut(lower)} sit side by side, and an x-as-a-service needs its provider below the team it serves`;
    }
    if (this.#scene.team(upper)?.type === "platform") {
      return `: the platform ${cut(upper)} sits above ${cut(lower)}, and a platform provides from below the team it serves`;
    }
    if (provider !== lower) {
      return ` from ${cut(provider)} to ${cut(consumer)}: ${cut(upper)} sits above ${cut(lower)}, and the provider sits below the team it serves`;
    }
    return undefined;
  }
}
