/**
 * The Value Chain engine's new ids (docs/local-designiq-phase-2.md, 3.4 and 4.3):
 * a step `step-<slug>` and an org unit `org-<slug>` of its name, the slug at most
 * PART_CAP characters; a connection `seq-<a>-<b>`, `hier-<a>-<b>` or
 * `assign-<a>-<b>` of its ends' ids without their `step-` or `org-`, each part a
 * slug of at most PART_CAP characters. So a derived id stays well within the
 * 120 characters the outline shows of an id, and never carries the tail of a
 * long id the outline hides. A collision is numbered `_2`, `_3`; a name without a
 * Latin letter or digit gets the prefix and the smallest free number (`step-1`).
 * An id the canvas reserves (its root, an engine root, a built-in object
 * property: the schema model's checks) is never taken.
 */
import { freeId, slugOf } from "@miragon/modeler-operations";
import { type ConnectionType, type ElementType, RESERVED_IDS } from "@miragon/value-chain-schema-model";

/** the prefix the canvas's engine gives its implicit roots (the schema model refuses an id that starts with it) */
const ENGINE_ROOT_PREFIX = "__implicitroot";

/** the most of a name or of an end's id a new id carries */
const PART_CAP = 40;

const ELEMENT_PREFIX: Readonly<Record<ElementType, string>> = { step: "step-", orgUnit: "org-" };
const CONNECTION_PREFIX: Readonly<Record<ConnectionType, string>> = {
  sequence: "seq-",
  hierarchy: "hier-",
  assignment: "assign-",
};

/**
 * The ids a batch gives what it makes: one is free where no element or connection
 * has it now, so the id of what the batch removed can be given again.
 */
export class NewIds {
  readonly #isTaken: (id: string) => boolean;

  /** `isTaken`: whether an element or a connection has an id at the time it is asked */
  constructor(isTaken: (id: string) => boolean) {
    this.#isTaken = isTaken;
  }

  /** whether the schema model refuses `id` as reserved for the diagram or as a built-in object property */
  static isReserved(id: string): boolean {
    return RESERVED_IDS.includes(id) || id.startsWith(ENGINE_ROOT_PREFIX) || Object.hasOwn(Object.prototype, id);
  }

  /** a new element's id, from its name */
  element(kind: ElementType, name: string): string {
    const prefix = ELEMENT_PREFIX[kind];
    const slug = NewIds.#part(name);
    if (slug !== "") return this.#free(`${prefix}${slug}`);
    let n = 1;
    while (this.#isTaken(`${prefix}${n}`) || NewIds.isReserved(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  }

  /** a new connection's id, from its type and its ends' ids */
  connection(type: ConnectionType, source: string, target: string): string {
    return this.#free(`${CONNECTION_PREFIX[type]}${NewIds.#endPart(source)}-${NewIds.#endPart(target)}`);
  }

  /** `base`, numbered where it is taken */
  #free(base: string): string {
    return freeId(base, this.#isTaken, NewIds.isReserved);
  }

  /** `text` as a part of an id: its slug, at most PART_CAP characters, no trailing separator */
  static #part(text: string): string {
    return slugOf(text, "-").slice(0, PART_CAP).replace(/-+$/, "");
  }

  /** an end's part of a connection id: its id without an element's prefix, as a slug */
  static #endPart(id: string): string {
    const prefix = Object.values(ELEMENT_PREFIX).find((p) => id.startsWith(p)) ?? "";
    return NewIds.#part(id.slice(prefix.length)) || "element";
  }
}
