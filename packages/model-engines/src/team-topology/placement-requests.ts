/** What the ops of a batch leave to the placement pass, in their order. */
import type { Connections } from "./connections.ts";
import { Placement } from "./place.ts";
import type { AddRequest, MoveRequest, PlaceRequest } from "./requests.ts";
import type { TopologyDraft } from "./topology-draft.ts";

export class PlacementRequests {
  readonly #requests: PlaceRequest[] = [];

  add(request: PlaceRequest): void {
    this.#requests.push(request);
  }

  /** the first request that places next to each element, by that element */
  byNeighbour(): ReadonlyMap<string, AddRequest | MoveRequest> {
    const byNeighbour = new Map<string, AddRequest | MoveRequest>();
    for (const r of this.#requests) {
      if (r.kind === "connect" || r.hint === undefined || byNeighbour.has(r.hint.anchor)) continue;
      byNeighbour.set(r.hint.anchor, r);
    }
    return byNeighbour;
  }

  /** places what the batch still holds of them, and what it added; answers the format lines */
  run(draft: TopologyDraft, connections: Connections): string[] {
    const requests = this.#requests.flatMap((r) => PlacementRequests.#stillIn(draft, r));
    if (requests.length === 0 && draft.fresh.size === 0) return [];
    return new Placement(draft.doc, draft.fresh, connections.before).run(requests);
  }

  static #stillIn({ elements }: TopologyDraft, request: PlaceRequest): PlaceRequest[] {
    if (request.kind !== "move") return elements.has(request.id) ? [request] : [];
    const ids = request.ids.filter((id) => elements.has(id));
    return ids.length > 0 ? [{ ...request, ids }] : [];
  }
}
