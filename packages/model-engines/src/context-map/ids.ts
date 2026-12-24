/**
 * The Context Map engine's new ids (docs/local-designiq-phase-2.md, 4.1): a
 * context `ctx_<slug>` of its name, a relationship `rel_<up>_<down>` of its ends'
 * ids without their `ctx_` (`rel_auth_cfp`, each part at most 40 characters), a
 * collision numbered `_2`. An id the canvas reserves (its root, a built-in object
 * property) is never taken.
 */
import { reservedIdProblem } from "@miragon/context-maps-schema-model";
import { freeId, idFromName, slugOf } from "@miragon/modeler-operations";

/**
 * the most of an end's id a relationship id carries: two parts and the prefix
 * stay well within the 120 characters the outline shows of an id, so a derived
 * id never carries the tail of a long id that the outline hides
 */
const END_CAP = 40;

/** the ids a batch gives its new elements, none that the map holds already (`taken`) */
export class NewIds {
  readonly #taken: (id: string) => boolean;

  constructor(taken: (id: string) => boolean) {
    this.#taken = taken;
  }

  /** a new context's id */
  context(name: string): string {
    return idFromName("ctx_", name, this.#taken, NewIds.#reserved);
  }

  /** a new relationship's id, from its ends (upstream first, or the two partners in their order) */
  relationship(from: string, to: string): string {
    return freeId(`rel_${NewIds.#endPart(from)}_${NewIds.#endPart(to)}`, this.#taken, NewIds.#reserved);
  }

  /** an id the canvas reserves: its root, a built-in object property */
  static #reserved(id: string): boolean {
    return reservedIdProblem(id) !== undefined;
  }

  /** an end's part of a relationship id: its id without `ctx_`, as a slug, at most END_CAP characters */
  static #endPart(id: string): string {
    const part = slugOf(id.startsWith("ctx_") ? id.slice(4) : id)
      .slice(0, END_CAP)
      .replace(/_+$/, "");
    return part || "context";
  }
}
