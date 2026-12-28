/**
 * The moves of a batch. A move shifts its elements as one into the slot next to the
 * neighbour it names, never past it: what lies there would still lie between the
 * two, and no line could say that the move did what it asked. A move into the place
 * the elements have already changes nothing and says nothing.
 *
 * An interaction seated on two of them follows; one seated on one of them is
 * re-seated where its teams still face each other.
 */
import { cut, type EngineRefusal, idList, type Rect, Rectangle, SIDE_WORDS } from "@miragon/modeler-operations";

import { BOUND } from "./bounds.ts";
import { Box } from "./box.ts";
import type { KeptPairs } from "./kept-pairs.ts";
import { MODELER } from "./modeler.ts";
import { NeighbourSlots } from "./neighbour-slots.ts";
import type { OtherSides } from "./other-sides.ts";
import { PartedPair } from "./parted-pair.ts";
import type { PassLog } from "./pass-log.ts";
import { type MoveRequest, type OpSkeleton, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** how many ids a line names before it counts the rest */
const FEW = 3;
/** how many teams left behind a refusal names: enough to send the move again with all of them */
const NAMED = 12;

/** the interactions on the teams a move names, by id */
interface OnItsTeams {
  /** those on two of them */
  readonly follow: ReadonlySet<string>;
  /** those on one of them */
  readonly reseat: readonly string[];
}

export class Moves {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #log: PassLog;
  readonly #otherSides: OtherSides;
  readonly #slots: NeighbourSlots;

  constructor(scene: Scene, pairs: KeptPairs, log: PassLog, otherSides: OtherSides) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#log = log;
    this.#otherSides = otherSides;
    this.#slots = new NeighbourSlots(scene);
  }

  /** `request` with each id it moves once; they and the neighbour have their places */
  place(request: MoveRequest): void {
    const { ids } = request;
    const moving = new Set(ids);
    this.#checkNeighbour(request);
    this.#checkInteractions(request, moving);
    const teams = ids.filter((id) => this.#scene.kindOf(id) === "team");
    this.#checkInner(request, teams, moving);
    const onTeams = this.#interactionsOn(teams, moving);
    const group = Box.around(ids.map((id) => this.#scene.box(id)))!;
    const slot = this.#slot(request, group, new Set([...ids, ...onTeams.follow, ...onTeams.reseat]));
    const [dx, dy] = [slot.x - group.x, slot.y - group.y];
    if (dx === 0 && dy === 0) return;
    this.#shift(request, onTeams.follow, dx, dy);
    this.#reseat(request, onTeams.reseat);
  }

  // ── what a move may name ──

  #checkNeighbour(request: MoveRequest): void {
    const { side, anchor } = request.hint;
    if (!request.ids.includes(anchor)) return;
    const what = `${cut(anchor)} cannot move ${SIDE_WORDS[side]} itself; name a neighbour that stays`;
    throw new RequestRefusals(request).refusal("usage", what, "usage", { ids: [anchor] });
  }

  /** an interaction moves only with both its teams, one on no pair only by hand */
  #checkInteractions(request: MoveRequest, moving: ReadonlySet<string>): void {
    for (const id of request.ids) {
      if (this.#scene.kindOf(id) !== "interaction") continue;
      const pair = this.#pairs.of(id);
      if (pair === undefined) {
        const what =
          `${cut(id)} sits on no pair of teams, so the engine does not move it; a person places it in ` +
          `${MODELER}, or remove it first`;
        throw new RequestRefusals(request).refusal("pair-broken", what, "model", { ids: [id] });
      }
      if (!pair.every((team) => moving.has(team))) throw this.#parted(request, id);
    }
  }

  /** a team drawn around others moves only with all of them */
  #checkInner(request: MoveRequest, teams: readonly string[], moving: ReadonlySet<string>): void {
    for (const outer of teams) {
      const behind = this.#scene.inside(outer).filter((id) => !moving.has(id));
      if (behind.length === 0) continue;
      const them = behind.length === 1 ? "it" : "them";
      const what =
        `${cut(outer)} is drawn around ${idList(behind, NAMED, "and")}, and the move would leave ${them} behind; ` +
        `name ${them} in the move too, or a person moves them in ${MODELER}`;
      throw new RequestRefusals(request).refusal("grouping", what, "model", {
        ids: [outer, ...behind.slice(0, NAMED)],
      });
    }
  }

  // ── where it goes ──

  #slot(request: MoveRequest, group: Box, own: ReadonlySet<string>): Rect {
    const { rect } = this.#slots.of(request.ids, group.size, request.hint);
    if (!new Rectangle(rect).within(BOUND)) throw this.#outside(request);
    const taken = this.#scene.hits(rect, (id) => !own.has(id));
    if (taken.length > 0) throw this.#taken(request, taken);
    return rect;
  }

  #outside(request: MoveRequest): EngineRefusal {
    const { ids, hint } = request;
    const send = this.#instead(request);
    const what =
      `no room for ${idList(ids, FEW, "and")} ${SIDE_WORDS[hint.side]} ${cut(hint.anchor)} inside the area the engine ` +
      `works in; ${send ? `send instead ${JSON.stringify(send)}` : "name another neighbour"}`;
    return new RequestRefusals(request).refusal("no-room", what, "model", { ids: [...ids, hint.anchor], send });
  }

  /** `taken`: what lies there; the refusal names its teams, flows and notes, its interactions where nothing else does */
  #taken(request: MoveRequest, taken: readonly string[]): EngineRefusal {
    const { ids, hint } = request;
    const send = this.#instead(request);
    const shapes = taken.filter((id) => this.#scene.kindOf(id) !== "interaction");
    const named = shapes.length > 0 ? shapes : taken;
    const what =
      `${idList(named, FEW, "and")} ${named.length === 1 ? "lies" : "lie"} ${SIDE_WORDS[hint.side]} ${cut(hint.anchor)}, ` +
      `where ${idList(ids, FEW, "and")} would go; ` +
      (send ? `send instead ${JSON.stringify(send)}` : `name another neighbour, or a person makes room in ${MODELER}`);
    return new RequestRefusals(request).refusal("no-room", what, "model", {
      ids: [...ids, hint.anchor, ...named.slice(0, FEW)],
      send,
    });
  }

  #instead(request: MoveRequest): OpSkeleton | undefined {
    return this.#otherSides.offer(request, request.hint, { op: "move", ids: request.ids });
  }

  // ── what goes with it ──

  #interactionsOn(teams: readonly string[], moving: ReadonlySet<string>): OnItsTeams {
    const on = [...new Set(teams.flatMap((team) => this.#pairs.on(team)))].sort();
    const isFollower = (id: string): boolean => this.#pairs.of(id)!.every((team) => moving.has(team));
    return { follow: new Set(on.filter(isFollower)), reseat: on.filter((id) => !isFollower(id)) };
  }

  #shift(request: MoveRequest, follow: ReadonlySet<string>, dx: number, dy: number): void {
    const { side, anchor } = request.hint;
    for (const id of request.ids) {
      if (follow.has(id)) continue;
      this.#scene.put(id, this.#scene.box(id).shifted(dx, dy));
      this.#log.did(id, `moved ${cut(id)} ${SIDE_WORDS[side]} ${cut(anchor)}`, request);
    }
    for (const id of follow) {
      this.#scene.put(id, this.#scene.box(id).shifted(dx, dy));
      const [a, b] = this.#pairs.of(id)!;
      this.#log.did(id, `moved ${cut(id)} with ${cut(a)} and ${cut(b)}`, request);
    }
  }

  #reseat(request: MoveRequest, interactions: readonly string[]): void {
    for (const id of interactions) {
      const pair = this.#pairs.of(id)!;
      const was = this.#scene.box(id);
      const seat = this.#scene.seatOn(pair, was, this.#pairs.before.get(id)?.arrangement);
      if (!seat.ok) throw this.#parted(request, id);
      if (seat.box.x === was.x && seat.box.y === was.y) continue;
      this.#scene.put(id, seat.box);
      this.#log.did(id, `re-seated ${cut(id)} on ${cut(pair[0])} and ${cut(pair[1])}`, request);
    }
  }

  #parted(request: MoveRequest, interaction: string): EngineRefusal {
    return new PartedPair(interaction, this.#pairs.of(interaction)).refusal(this.#scene, request, "the move");
  }
}
