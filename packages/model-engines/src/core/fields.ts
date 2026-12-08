/**
 * The dropped-fields count of a JSON notation's write (docs/local-designiq-phase-2.md,
 * 3.3 step 2.6), for the notations whose file is one JSON document (docShape
 * "text"; the gate leaves the board's JSON lines to its codec). The safety net compares model graphs, which cannot see a field
 * the serializer drops: the Context Map and Team Topology schema models keep a
 * foreign key at the top level of the document and of each element, but drop a
 * key nested in `position`. So the gate counts the keys of the input, at every
 * depth, that the output lacks, and says how many and where, never which: a
 * foreign key's name is file text (the outline-leak test plants a canary as one).
 *
 * What the operations asked for is not counted: a key at the top level of an
 * element the operations declare (an `unset`), everything of an element that
 * is gone (the safety net holds a removal to the declared ids), and a list the
 * output leaves out that held only elements the operations removed, or nothing
 * (the Team Topology serializer leaves out an empty list of annotations, so a
 * remove of the last one leaves out the key). Elements are the objects in arrays
 * that carry a string `id`, matched by it; other array items are matched by
 * index. Pure.
 */

/** the geometry keys a note may name as the place of a drop: the format's own words, never a file's */
const PLACE_WORDS: ReadonlySet<string> = new Set(["position", "size"]);

/** how many keys were dropped where: "inside a position", "inside an element", "in the document" */
export type DroppedFields = ReadonlyMap<string, number>;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

const idOf = (v: unknown): string | undefined => (isObject(v) && typeof v.id === "string" ? v.id : undefined);

/**
 * The keys of `before` (a parsed JSON document) that `after` lacks, counted by
 * place. `declared`: the ids the operations name (created, changed, removed);
 * `removed`: the ids they remove.
 */
export function droppedFields(
  before: unknown,
  after: unknown,
  declared: ReadonlySet<string>,
  removed: ReadonlySet<string> = new Set(),
): DroppedFields {
  const counts = new Map<string, number>();
  const count = (place: string): void => {
    counts.set(place, (counts.get(place) ?? 0) + 1);
  };
  /** a list that held only elements the operations removed, or nothing: leaving it out loses nothing */
  const emptied = (v: unknown): boolean =>
    Array.isArray(v) &&
    v.every((item) => {
      const id = idOf(item);
      return id !== undefined && removed.has(id);
    });

  /** `element`: inside an element, and whether the operations declare it; `top`: at its top level */
  const walk = (
    b: unknown,
    a: unknown,
    key: string | undefined,
    element: { declared: boolean } | undefined,
    top: boolean,
  ): void => {
    if (Array.isArray(b) && Array.isArray(a)) {
      const byId = new Map(a.flatMap((item) => (idOf(item) === undefined ? [] : [[idOf(item)!, item] as const])));
      b.forEach((item, i) => {
        const id = idOf(item);
        if (id === undefined) {
          if (i < a.length) walk(item, a[i], key, element, false);
          return;
        }
        // an element that is gone is a removal, not a dropped field
        if (byId.has(id)) walk(item, byId.get(id), key, { declared: declared.has(id) }, true);
      });
      return;
    }
    if (!isObject(b) || !isObject(a)) return;
    for (const k of Object.keys(b)) {
      if (Object.hasOwn(a, k)) {
        walk(b[k], a[k], k, element, false);
      } else if (!(top && element?.declared) && !emptied(b[k])) {
        count(
          key !== undefined && PLACE_WORDS.has(key) && !top
            ? `inside a ${key}`
            : element
              ? "inside an element"
              : "in the document",
        );
      }
    }
  };
  walk(before, after, undefined, undefined, true);
  return counts;
}

const fields = (n: number): string => `${n} ${n === 1 ? "field" : "fields"}`;

/** the note of a write that drops fields; undefined when it drops none */
export function droppedFieldsNote(dropped: DroppedFields, label: string): string | undefined {
  const places = [...dropped.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (places.length === 0) return undefined;
  const total = places.reduce((sum, [, n]) => sum + n, 0);
  if (places.length === 1) {
    return `the write drops ${fields(total)} ${places[0]![0]} that the ${label} format does not keep`;
  }
  const where = places.map(([place, n]) => `${n} ${place}`).join(", ");
  return `the write drops ${fields(total)} that the ${label} format does not keep (${where})`;
}
