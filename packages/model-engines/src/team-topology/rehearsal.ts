/**
 * A copy of the placement pass that tries requests on a scene of its own: no
 * refusal offers an op to send instead that would be refused in turn. A pass hands
 * its parts the copy; in the copy itself there is none, so an offer is never tried
 * out of an offer.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";

import type { PlaceRequest } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** what a placement pass is asked for */
export interface PassWork {
  readonly requests: readonly PlaceRequest[];
  /** the ends the interactions had before the batch */
  readonly before: ReadonlyMap<string, InteractionEnds>;
  /** whether an element the batch added and no request here names stays without a place */
  readonly areAlone?: boolean;
}

/** does the work on `scene` and throws what the pass throws */
export type Rehearsal = (scene: Scene, work: PassWork) => void;
