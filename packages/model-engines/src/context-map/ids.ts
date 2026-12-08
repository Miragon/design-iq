/**
 * The Context Map engine's new ids (docs/local-designiq-phase-2.md, 4.1): a
 * context `ctx_<slug>` of its name, a relationship `rel_<up>_<down>` of its ends'
 * ids without their `ctx_` (`rel_auth_cfp`), a collision numbered `_2`. An id
 * the canvas reserves (its root, a built-in object property) is never taken.
 */
import { isReservedId } from "@miragon/context-maps-schema-model";

import { freeId, idFromName, slugOf } from "../kit/ids.ts";

/** a new context's id */
export const contextId = (name: string, taken: (id: string) => boolean): string =>
  idFromName("ctx_", name, taken, isReservedId);

/** an end's part of a relationship id: its id without `ctx_`, as a slug */
const endPart = (id: string): string => slugOf(id.startsWith("ctx_") ? id.slice(4) : id) || "context";

/** a new relationship's id, from its ends (upstream first, or the two partners in their order) */
export const relationshipId = (from: string, to: string, taken: (id: string) => boolean): string =>
  freeId(`rel_${endPart(from)}_${endPart(to)}`, taken, isReservedId);
