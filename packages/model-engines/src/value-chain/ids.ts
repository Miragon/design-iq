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
 * property: the schema model's checks) is never taken. Pure.
 */
import { freeId, slugOf } from "@miragon/modeler-operations";
import { type ConnectionType, type ElementType, RESERVED_IDS } from "@miragon/value-chain-schema-model";

/** the prefix the canvas's engine gives its implicit roots (the schema model refuses an id that starts with it) */
const ENGINE_ROOT_PREFIX = "__implicitroot";

/** whether the schema model refuses `id` as reserved for the diagram or as a built-in object property */
export const isReservedId = (id: string): boolean =>
  RESERVED_IDS.includes(id) || id.startsWith(ENGINE_ROOT_PREFIX) || Object.hasOwn(Object.prototype, id);

/** the most of a name or of an end's id a new id carries */
const PART_CAP = 40;

/** `text` as a part of an id: its slug, at most PART_CAP characters, no trailing separator */
const part = (text: string): string => slugOf(text, "-").slice(0, PART_CAP).replace(/-+$/, "");

const ELEMENT_PREFIX: Readonly<Record<ElementType, string>> = { step: "step-", orgUnit: "org-" };
const CONNECTION_PREFIX: Readonly<Record<ConnectionType, string>> = {
  sequence: "seq-",
  hierarchy: "hier-",
  assignment: "assign-",
};

/** a new element's id, from its name */
export function elementId(kind: ElementType, name: string, taken: (id: string) => boolean): string {
  const prefix = ELEMENT_PREFIX[kind];
  const slug = part(name);
  if (slug !== "") return freeId(`${prefix}${slug}`, taken, isReservedId);
  for (let n = 1; ; n++) {
    const id = `${prefix}${n}`;
    if (!taken(id) && !isReservedId(id)) return id;
  }
}

/** an end's part of a connection id: its id without `step-` or `org-`, as a slug */
function endPart(id: string): string {
  const bare = id.startsWith("step-") ? id.slice(5) : id.startsWith("org-") ? id.slice(4) : id;
  return part(bare) || "element";
}

/** a new connection's id, from its type and its ends */
export const connectionId = (
  type: ConnectionType,
  source: string,
  target: string,
  taken: (id: string) => boolean,
): string => freeId(`${CONNECTION_PREFIX[type]}${endPart(source)}-${endPart(target)}`, taken, isReservedId);
