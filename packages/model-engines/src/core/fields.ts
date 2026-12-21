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

/** where a walk of `droppedFields` is: under which key, inside which element, and whether at its top level */
interface WalkPlace {
  readonly key: string | undefined;
  /** inside an element, and whether the operations declare it */
  readonly element: { declared: boolean } | undefined;
  /** at its top level */
  readonly top: boolean;
}

/**
 * The count of droppedFields: the keys of a document that its write lacks, by
 * place, but those the operations asked to lose
 */
class DroppedFieldsCount {
  readonly #declared: ReadonlySet<string>;
  readonly #removed: ReadonlySet<string>;
  readonly #counts = new Map<string, number>();

  constructor(declared: ReadonlySet<string>, removed: ReadonlySet<string>) {
    this.#declared = declared;
    this.#removed = removed;
  }

  get counts(): DroppedFields {
    return this.#counts;
  }

  static #isObject(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  static #idOf(v: unknown): string | undefined {
    return DroppedFieldsCount.#isObject(v) && typeof v.id === "string" ? v.id : undefined;
  }

  #count(place: string): void {
    this.#counts.set(place, (this.#counts.get(place) ?? 0) + 1);
  }

  /** a list that held only elements the operations removed, or nothing: leaving it out loses nothing */
  #emptied(v: unknown): boolean {
    return (
      Array.isArray(v) &&
      v.every((item) => {
        const id = DroppedFieldsCount.#idOf(item);
        return id !== undefined && this.#removed.has(id);
      })
    );
  }

  /** counts the keys of `b` that `a` lacks, at `place` */
  walk(b: unknown, a: unknown, place: WalkPlace): void {
    const { key, element, top } = place;
    const idOf = DroppedFieldsCount.#idOf;
    if (Array.isArray(b) && Array.isArray(a)) {
      const byId = new Map(a.flatMap((item) => (idOf(item) === undefined ? [] : [[idOf(item)!, item] as const])));
      b.forEach((item, i) => {
        const id = idOf(item);
        if (id === undefined) {
          if (i < a.length) this.walk(item, a[i], { key, element, top: false });
          return;
        }
        // an element that is gone is a removal, not a dropped field
        if (byId.has(id))
          this.walk(item, byId.get(id), { key, element: { declared: this.#declared.has(id) }, top: true });
      });
      return;
    }
    if (!DroppedFieldsCount.#isObject(b) || !DroppedFieldsCount.#isObject(a)) return;
    for (const k of Object.keys(b)) {
      if (Object.hasOwn(a, k)) {
        this.walk(b[k], a[k], { key: k, element, top: false });
      } else if (!(top && element?.declared) && !this.#emptied(b[k])) {
        this.#count(
          key !== undefined && PLACE_WORDS.has(key) && !top
            ? `inside a ${key}`
            : element
              ? "inside an element"
              : "in the document",
        );
      }
    }
  }
}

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
  const count = new DroppedFieldsCount(declared, removed);
  count.walk(before, after, { key: undefined, element: undefined, top: true });
  return count.counts;
}

/**
 * The note of a write that drops fields: how many, and where
 */
class DroppedFieldsNote {
  readonly #dropped: DroppedFields;
  readonly #label: string;

  constructor(dropped: DroppedFields, label: string) {
    this.#dropped = dropped;
    this.#label = label;
  }

  static #fields(n: number): string {
    return `${n} ${n === 1 ? "field" : "fields"}`;
  }

  /** the note; undefined when the write drops none */
  text(): string | undefined {
    const label = this.#label;
    const places = [...this.#dropped.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (places.length === 0) return undefined;
    const total = places.reduce((sum, [, n]) => sum + n, 0);
    if (places.length === 1) {
      return `the write drops ${DroppedFieldsNote.#fields(total)} ${places[0]![0]} that the ${label} format does not keep`;
    }
    const where = places.map(([place, n]) => `${n} ${place}`).join(", ");
    return `the write drops ${DroppedFieldsNote.#fields(total)} that the ${label} format does not keep (${where})`;
  }
}

/** the note of a write that drops fields; undefined when it drops none */
export function droppedFieldsNote(dropped: DroppedFields, label: string): string | undefined {
  return new DroppedFieldsNote(dropped, label).text();
}
