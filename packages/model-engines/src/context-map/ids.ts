/**
 * The Context Map engine's new ids (docs/local-designiq-phase-2.md, 4.1): a
 * context `ctx_<slug>` of its name, a relationship `rel_<up>_<down>` of its ends'
 * ids without their `ctx_` (`rel_auth_cfp`, each part at most 40 characters), a
 * collision numbered `_2`. An id the canvas reserves (its root, a built-in object
 * property) is never taken.
 */
import { reservedIdProblem } from "@miragon/context-maps-schema-model";
import { freeId, idFromName, slugOf } from "@miragon/modeler-operations";

/** an id the canvas reserves: its root, a built-in object property */
const reservedByCanvas = (id: string): boolean => reservedIdProblem(id) !== undefined;

/** a new context's id */
export const contextId = (name: string, taken: (id: string) => boolean): string =>
  idFromName("ctx_", name, taken, reservedByCanvas);

/**
 * the most of an end's id a relationship id carries: two parts and the prefix
 * stay well within the 120 characters the outline shows of an id, so a derived
 * id never carries the tail of a long id that the outline hides
 */
const END_CAP = 40;

/** an end's part of a relationship id: its id without `ctx_`, as a slug, at most END_CAP characters */
const endPart = (id: string): string =>
  slugOf(id.startsWith("ctx_") ? id.slice(4) : id)
    .slice(0, END_CAP)
    .replace(/_+$/, "") || "context";

/** a new relationship's id, from its ends (upstream first, or the two partners in their order) */
export const relationshipId = (from: string, to: string, taken: (id: string) => boolean): string =>
  freeId(`rel_${endPart(from)}_${endPart(to)}`, taken, reservedByCanvas);
