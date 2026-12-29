/**
 * What the placement pass is asked for, in the order of the batch's ops. An
 * element or an interaction it names is in the document already, at its default
 * size, without a place where the batch added it.
 */
import { cut, type EngineRefusal, type Side, SWEEP_TRIES } from "@miragon/modeler-operations";

import type { Pair } from "./ends.ts";
import { OpRefusals } from "./op-refusals.ts";

/** a neighbour hint: the side, and the element it names */
export interface Anchor {
  readonly side: Side;
  readonly anchor: string;
}

/** an op without its hint, which a refusal offers with another side to send instead */
export type OpSkeleton = Readonly<Record<string, unknown>>;

/** a team, a flow or an annotation the batch added, to place */
export interface AddRequest {
  readonly kind: "add";
  readonly id: string;
  /** undefined for one the batch added that no op left to place */
  readonly op: number | undefined;
  readonly hint?: Anchor;
  readonly skeleton?: OpSkeleton;
}

/** elements to move next to a neighbour, as one */
export interface MoveRequest {
  readonly kind: "move";
  readonly ids: readonly string[];
  readonly op: number;
  readonly hint: Anchor;
}

/** an interaction the batch added, to seat on its two teams: an x-as-a-service's provider first, then the team it serves */
export interface ConnectRequest {
  readonly kind: "connect";
  readonly id: string;
  readonly op: number;
  readonly ends: Pair;
}

export type PlaceRequest = AddRequest | MoveRequest | ConnectRequest;

/** the refusals of what a request asks for; without a request they point to no op */
export class RequestRefusals extends OpRefusals {
  constructor(request: PlaceRequest | undefined) {
    super(request?.op === undefined ? undefined : { op: request.op, verb: request.kind });
  }

  /** `no-room`: a sweep that ran out of slots for `id`; `send`: the op to send instead, where there is one */
  noFreeSlot(id: string, where: string, send?: OpSkeleton): EngineRefusal {
    const way = send ? `send instead ${JSON.stringify(send)}` : "name another neighbour";
    return this.refusal("no-room", `no room for ${cut(id)} ${where} within ${SWEEP_TRIES} slots; ${way}`, "model", {
      ids: [id],
      send,
    });
  }
}
