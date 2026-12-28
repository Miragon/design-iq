/**
 * The elements a batch added, each placed once: at its own op, or earlier where
 * something that goes next to it, or an interaction on it, needs it to stand.
 */
import { cut, EngineRefusal } from "@miragon/modeler-operations";

import type { Arrivals } from "./arrivals.ts";
import { type AddRequest, type PlaceRequest, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";

export class Adds {
  readonly #scene: Scene;
  readonly #arrivals: Arrivals;
  /** the first request to add each element */
  readonly #requests: ReadonlyMap<string, AddRequest>;
  /** those on the way: two that name each other as neighbours go by their kind, the inner one first */
  readonly #inProgress = new Set<string>();

  constructor(scene: Scene, arrivals: Arrivals, requests: readonly PlaceRequest[]) {
    this.#scene = scene;
    this.#arrivals = arrivals;
    const first = new Map<string, AddRequest>();
    for (const r of requests) if (r.kind === "add" && !first.has(r.id)) first.set(r.id, r);
    this.#requests = first;
  }

  /** places the element `id` where it has no place yet, as its own request asks for it */
  ensure(id: string): void {
    if (!this.#scene.isUnplaced(id) || this.#inProgress.has(id)) return;
    this.place(this.#requests.get(id) ?? { kind: "add", id, op: undefined });
  }

  /** places the element of `request` where it has no place yet, its neighbour or its target first */
  place(request: AddRequest): void {
    const { id, hint } = request;
    const kind = this.#scene.kindOf(id);
    if (kind === undefined || !this.#scene.isUnplaced(id)) return;
    if (kind === "interaction") {
      const { where } = new RequestRefusals(request);
      const what = `${cut(id)} is an interaction the batch did not connect; nothing was written`;
      throw new EngineRefusal("unexpected-change", `${where}${what}`, "internal");
    }
    this.#inProgress.add(id);
    try {
      if (hint !== undefined) this.ensure(hint.anchor);
      if (hint !== undefined && this.#scene.isPlaced(hint.anchor)) return this.#arrivals.beside(request, hint);
      const target = this.#scene.annotation(id)?.attachedTo;
      if (target !== undefined) this.ensure(target);
      this.#arrivals.byKind(request);
    } finally {
      this.#inProgress.delete(id);
    }
  }

  /** places what the batch added that no request named, by its kind */
  placeRest(): void {
    for (const id of this.#scene.unplaced) this.place({ kind: "add", id, op: undefined });
  }
}
