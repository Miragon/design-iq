/**
 * Room for what a stream-aligned team or a wider platform covers: every shape
 * there is pushed past it, then whatever those cover in turn. The whole push is
 * worked out first: one that would part a pair, take a team out of the one drawn
 * around it, leave the bounds or move too much is none, and nothing has moved.
 */
import { cut, type Rect, Rectangle } from "@miragon/modeler-operations";

import { NOTE_GAP } from "./arrangement.ts";
import { BOUND } from "./bounds.ts";
import { Box } from "./box.ts";
import type { Pair } from "./ends.ts";
import type { KeptPairs } from "./kept-pairs.ts";
import type { PassLog } from "./pass-log.ts";
import type { PlaceRequest } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** how many elements one push may move, and how many steps it may take */
export const MAX_PUSHED = 2_000;
const MAX_STEPS = 4 * MAX_PUSHED;

export type PushDirection = "right" | "down";

/** a box that makes itself room, and the element it is of */
interface Cause {
  readonly id: string;
  readonly room: Rect;
}

/** the boxes a push gives, each in the order it was first given one */
interface Push {
  readonly direction: PushDirection;
  readonly shapes: ReadonlyMap<string, Rect>;
  /** what pushed each shape last */
  readonly causes: ReadonlyMap<string, string>;
  /** the interactions that go with both their teams */
  readonly interactions: ReadonlyMap<string, Rect>;
}

/** `why` it is none; `pair`: the interaction it would part from its teams, or cover, and those teams where it connects any */
export type NoPush =
  | { readonly ok: false; readonly why: "bound" | "count" | "grouping" }
  | { readonly ok: false; readonly why: "pair"; readonly interaction: string; readonly pair: Pair | undefined };

export type PushOutcome = { readonly ok: true; readonly push: Push } | NoPush;

/** one push, worked out without a change to the scene */
class PushPlan {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #cause: Cause;
  readonly #direction: PushDirection;
  readonly #shapes = new Map<string, Rect>();
  readonly #causes = new Map<string, string>();

  constructor(scene: Scene, pairs: KeptPairs, cause: Cause, direction: PushDirection) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#cause = cause;
    this.#direction = direction;
  }

  outcome(): PushOutcome {
    const refused = this.#pushShapes();
    if (refused !== undefined) return refused;
    const interactions = this.#follow();
    if (!(interactions instanceof Map)) return interactions;
    return {
      ok: true,
      push: { direction: this.#direction, shapes: this.#shapes, causes: this.#causes, interactions },
    };
  }

  #boxOf(id: string): Rect {
    return this.#shapes.get(id) ?? this.#scene.box(id);
  }

  /** the shapes that stand in a room, by id, those it pushed where it pushed them */
  #standingIn(room: Rect, self: string): string[] {
    const ids = new Set(
      this.#scene.hits(
        room,
        (id, kind) => kind !== "interaction" && id !== self && id !== this.#cause.id && !this.#shapes.has(id),
      ),
    );
    const area = new Rectangle(room);
    for (const [id, box] of this.#shapes) if (id !== self && area.overlaps(box)) ids.add(id);
    return [...ids].sort();
  }

  /** pushes what stands in the way, first in, first out; why it cannot, where it cannot */
  #pushShapes(): NoPush | undefined {
    const queue = this.#standingIn(this.#cause.room, this.#cause.id).map((id) => ({ id, cause: this.#cause }));
    let steps = 0;
    // the walk comes to what is added on the way; the room is the cause's when it was, wherever it went since
    for (const { id, cause } of queue) {
      const box = this.#boxOf(id);
      if (!new Rectangle(box).overlaps(cause.room)) continue;
      // what meets a team inside another meets that one too
      if (this.#scene.inside(id).length > 0) return { ok: false, why: "grouping" };
      const room = this.#past(cause.room, box);
      if (!new Rectangle(room).within(BOUND)) return { ok: false, why: "bound" };
      this.#shapes.set(id, room);
      this.#causes.set(id, cause.id);
      if (this.#shapes.size > MAX_PUSHED || ++steps > MAX_STEPS) return { ok: false, why: "count" };
      const covered = this.#coveredInteraction(id, room);
      if (covered !== undefined) return { ok: false, why: "pair", interaction: covered, pair: this.#pairs.of(covered) };
      for (const next of this.#standingIn(room, id)) queue.push({ id: next, cause: { id, room } });
    }
    return undefined;
  }

  #past(room: Rect, box: Rect): Rect {
    const { right, bottom } = new Box(room);
    return this.#direction === "right"
      ? { ...box, x: Math.round(right + NOTE_GAP) }
      : { ...box, y: Math.round(bottom + NOTE_GAP) };
  }

  /** the first interaction by id that a pushed shape would cover, other than its own: its ends would change */
  #coveredInteraction(id: string, room: Rect): string | undefined {
    const own = new Set(this.#scene.kindOf(id) === "team" ? this.#pairs.on(id) : []);
    return this.#scene.hits(room, (other, kind) => kind === "interaction" && !own.has(other))[0];
  }

  /** the interactions on the teams it pushed: each goes along where both its teams go alike, else they would part */
  #follow(): Map<string, Rect> | NoPush {
    const interactions = new Map<string, Rect>();
    for (const team of [...this.#shapes.keys()].filter((id) => this.#scene.kindOf(id) === "team")) {
      for (const interaction of this.#pairs.on(team)) {
        if (interactions.has(interaction)) continue;
        const pair = this.#pairs.of(interaction)!;
        const [a, b] = [this.#shift(pair[0]), this.#shift(pair[1])];
        if (!a || !b || a.dx !== b.dx || a.dy !== b.dy) return { ok: false, why: "pair", interaction, pair };
        interactions.set(interaction, this.#scene.box(interaction).shifted(a.dx, a.dy));
      }
    }
    return interactions;
  }

  #shift(id: string): { readonly dx: number; readonly dy: number } | undefined {
    const to = this.#shapes.get(id);
    if (to === undefined) return undefined;
    const from = this.#scene.box(id);
    return { dx: to.x - from.x, dy: to.y - from.y };
  }
}

export class Pushes {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #log: PassLog;

  constructor(scene: Scene, pairs: KeptPairs, log: PassLog) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#log = log;
  }

  /** what making room for `room`, the box of `id`, would push `direction`, or why that is no way */
  roomFor(id: string, room: Rect, direction: PushDirection): PushOutcome {
    return new PushPlan(this.#scene, this.#pairs, { id, room }, direction).outcome();
  }

  /** gives everything a push moves its new box, and says so */
  commit({ direction, shapes, causes, interactions }: Push, request: PlaceRequest): void {
    const where = direction === "right" ? "right of" : "below";
    for (const [id, box] of shapes) {
      this.#scene.put(id, box);
      this.#log.did(id, `pushed ${cut(id)} ${where} ${cut(causes.get(id)!)}`, request);
    }
    for (const [id, box] of interactions) {
      this.#scene.put(id, box);
      const [a, b] = this.#pairs.of(id)!;
      this.#log.did(id, `moved ${cut(id)} with ${cut(a)} and ${cut(b)}`, request);
    }
  }
}
