/**
 * The next stream-aligned team: it continues the arrangement with a column or a
 * lane and pushes what lies there, along the arrangement. Never through a pair or a
 * team drawn around others: where the push would part one, the team goes on to the
 * next slot past what is in the way.
 */
import { cut, type Rect, Rectangle, SWEEP_TRIES } from "@miragon/modeler-operations";

import type { TeamArrangement } from "./arrangement.ts";
import { BOUND } from "./bounds.ts";
import { Box } from "./box.ts";
import type { TeamNode } from "./draft.ts";
import type { PassLog } from "./pass-log.ts";
import type { Pushes } from "./push.ts";
import { type PlaceRequest, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";

export class NextStream {
  readonly #scene: Scene;
  readonly #log: PassLog;
  readonly #pushes: Pushes;

  constructor(scene: Scene, log: PassLog, pushes: Pushes) {
    this.#scene = scene;
    this.#log = log;
    this.#pushes = pushes;
  }

  /** `last`: the team the arrangement ends with */
  place(team: TeamNode, { orientation, gap }: TeamArrangement, last: TeamNode, request: PlaceRequest): void {
    const isColumns = orientation === "columns";
    const what = isColumns ? "the next column" : "the next lane";
    const end = Box.of(last);
    let slot: Rect = isColumns
      ? { x: Math.round(end.right + gap), y: Math.round(end.y), ...team.size }
      : { x: Math.round(end.x), y: Math.round(end.bottom + gap), ...team.size };
    let past: string | undefined;
    let first = "the first slot that parts no seated pair";
    for (let i = 0; i < SWEEP_TRIES && new Rectangle(slot).within(BOUND); i++) {
      const hits = this.#scene.hits(slot);
      const passed = past === undefined ? "" : `, ${isColumns ? "right of" : "below"} ${cut(past)}, ${first}`;
      const line = `placed ${cut(team.id)} as ${what}${passed}`;
      if (hits.length === 0) {
        this.#scene.put(team.id, slot);
        this.#log.did(team.id, line, request);
        return;
      }
      if (!hits.some((id) => this.#scene.kindOf(id) === "interaction")) {
        const tried = this.#pushes.roomFor(team.id, slot, isColumns ? "right" : "down");
        if (tried.ok) {
          this.#scene.put(team.id, slot);
          this.#log.did(team.id, line, request);
          this.#pushes.commit(tried.push, request);
          return;
        }
        if (tried.why === "grouping") {
          first = "the first slot that parts no seated pair and takes no team out of another";
        }
      }
      const far = (id: string): number => (isColumns ? this.#scene.box(id).right : this.#scene.box(id).bottom);
      past = hits.reduce((best, id) => (far(id) > far(best) ? id : best));
      const corner = Math.round(far(past) + gap);
      slot = isColumns ? { ...slot, x: corner } : { ...slot, y: corner };
    }
    throw new RequestRefusals(request).noFreeSlot(team.id, `as ${what}`);
  }
}
