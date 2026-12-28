/**
 * The new interactions, each seated on its two teams by the measured rule
 * (seat.ts). It sits on exactly those two (`not-facing`), on a pair no interaction
 * connects yet (`pair-exists`), and over no other interaction (`no-room`); an
 * x-as-a-service's provider sits below the team it serves, and no platform above it
 * (`direction`). A platform may widen to be there (widening.ts).
 */
import { facing } from "@designiq/notations/team-topology";
import { cut, type EngineRefusal, type Rect } from "@miragon/modeler-operations";
import type { InteractionMode, TeamType } from "@miragon/team-topologies-schema-model";

import type { InteractionShape } from "./draft.ts";
import type { Pair } from "./ends.ts";
import { FirstMoves } from "./first-moves.ts";
import type { KeptPairs } from "./kept-pairs.ts";
import { MODELER } from "./modeler.ts";
import type { PassLog } from "./pass-log.ts";
import { Pushes } from "./push.ts";
import type { Rehearsal } from "./rehearsal.ts";
import { type ConnectRequest, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";
import type { Seat } from "./seat.ts";
import { TakenPair } from "./taken-pair.ts";
import { Widening } from "./widening.ts";

export class Connects {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #log: PassLog;
  readonly #widening: Widening;
  readonly #firstMoves: FirstMoves;

  constructor(scene: Scene, pairs: KeptPairs, log: PassLog, rehearse: Rehearsal | undefined) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#log = log;
    this.#widening = new Widening(scene, pairs, log, new Pushes(scene, pairs, log));
    this.#firstMoves = new FirstMoves(scene, pairs, rehearse);
  }

  /** seats an interaction of `mode` on the teams of `request`, which have their places */
  seat(request: ConnectRequest, { mode, size }: InteractionShape): void {
    const [p, q] = request.ends;
    this.#checkTeams(request);
    const there = this.#pairs.between(p, q);
    if (there !== undefined) throw new TakenPair(this.#scene, this.#pairs, there).refusal(request, mode);
    if (mode === "x-as-a-service" && this.#typeOf(p) === "platform" && this.#typeOf(q) === "stream-aligned") {
      this.#widening.toReach(q, p, request);
    }
    const pair = this.#inOrder(request, mode);
    const seat = this.#scene.seatOn(pair, size);
    if (!seat.ok) throw this.#notFacing(request, mode, Connects.#whyNoSeat(seat));
    this.#checkFree(request, seat.box);
    this.#scene.put(request.id, seat.box);
    this.#pairs.seat(request.id, pair);
    this.#log.did(request.id, `seated ${cut(request.id)} on ${cut(pair[0])} and ${cut(pair[1])}`, request);
  }

  #typeOf(id: string): TeamType | undefined {
    return this.#scene.team(id)?.type;
  }

  #checkTeams(request: ConnectRequest): void {
    const [p, q] = request.ends;
    if (this.#typeOf(p) !== undefined && this.#typeOf(q) !== undefined && p !== q) return;
    const what = `an interaction sits between two teams; ${cut(p)} and ${cut(q)} are not two teams`;
    throw new RequestRefusals(request).refusal("not-facing", what, "model", { ids: [p, q] });
  }

  /** the two teams in reading order, as they stand now; an x-as-a-service's provider has to be the lower one */
  #inOrder(request: ConnectRequest, mode: InteractionMode): Pair {
    const [p, q] = request.ends;
    const face = facing(this.#scene.box(p), this.#scene.box(q));
    if (face === undefined) throw this.#notFacing(request, mode);
    const pair: Pair = face.aFirst ? [p, q] : [q, p];
    if (mode !== "x-as-a-service") return pair;
    if (face.arrangement === "side-by-side") {
      const what =
        `an x-as-a-service needs its provider below the team it serves, and ${cut(p)} and ${cut(q)} ` +
        "sit side by side";
      throw this.#refusal(request, mode, "not-facing", what);
    }
    const [upper, lower] = pair;
    if (this.#typeOf(upper) === "platform") {
      const what =
        `the platform ${cut(upper)} sits above ${cut(lower)}, so the x-as-a-service would read as ` +
        `${cut(lower)} providing to a platform; a platform provides from below the team it serves`;
      throw this.#refusal(request, mode, "direction", what);
    }
    if (upper === p) {
      const what =
        `${cut(p)} sits above ${cut(q)}, so the x-as-a-service would read as ${cut(q)} providing to ${cut(p)}; ` +
        "the provider sits below the team it serves";
      throw this.#refusal(request, mode, "direction", what);
    }
    return pair;
  }

  #checkFree(request: ConnectRequest, seat: Rect): void {
    const [other] = this.#scene.hits(seat, (id, kind) => kind === "interaction" && id !== request.id);
    if (other === undefined) return;
    const [p, q] = request.ends;
    const what =
      `${cut(other)} already sits where ${cut(request.id)} would sit between ${cut(p)} and ${cut(q)}; ` +
      `move one of the teams first, or a person moves ${cut(other)} in ${MODELER}`;
    throw new RequestRefusals(request).refusal("no-room", what, "model", { ids: [other, p, q] });
  }

  static #whyNoSeat(seat: Exclude<Seat, { readonly ok: true }>): string {
    if (seat.why === "between") return `: ${cut(seat.team)} lies between them`;
    return seat.why === "gap" ? ": their gap is wider than the interaction" : "";
  }

  #notFacing(request: ConnectRequest, mode: InteractionMode, why = ""): EngineRefusal {
    const [p, q] = request.ends;
    return this.#refusal(request, mode, "not-facing", `${cut(p)} and ${cut(q)} do not face each other${why}`);
  }

  /** a refusal over where the teams stand, with the move to send first where one passes */
  #refusal(request: ConnectRequest, mode: InteractionMode, code: string, what: string): EngineRefusal {
    const send = this.#firstMoves.offer(request, mode);
    const way = send
      ? `send instead ${JSON.stringify(send)}, then this connect again`
      : `a person resizes or moves one of them in ${MODELER}`;
    return new RequestRefusals(request).refusal(code, `${what}; ${way}`, "model", { ids: request.ends, send });
  }
}
