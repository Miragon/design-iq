/**
 * References in an operation (docs/local-designiq-phase-2.md, 3.4, E12 (a)): an
 * id, a `$alias` an earlier op gave with "as", or an exact unique name, which
 * resolves with a note (`"Payments" resolved to ctx_payments`). Several elements
 * of that name are `ambiguous`, with their ids; none is `not-found`, with up to
 * five ids closest to the reference, a search bounded by the work it does. A
 * reference of the shape the engine gives a new element (its catalog's id
 * patterns) that is no typo of an id there (none is one character off but its
 * numbered sibling, `Rule_x_1` for `Rule_x_2`) and names nothing the file
 * holds or held (AddressSpace.held) may be one a dry run answered, which saves
 * nothing: the refusal says so in a clause (DRY_RUN_IDS). A refusal names the caller's reference and the notation's ids,
 * each cut as the outline cuts it, nothing else of the file. Pure.
 */
import { EngineRefusal } from "../core/contract.ts";
import { cut, idList, NAME_CAP, opAt, quoted } from "./report.ts";

/** an element a reference may name: its id and, where it has one, its name */
export interface Named {
  readonly id: string;
  readonly name?: string | undefined;
}

/** where references resolve: the elements by id, all of them for names, the batch's aliases */
export interface AddressSpace<T extends Named> {
  byId(id: string): T | undefined;
  all(): Iterable<T>;
  readonly aliases: ReadonlyMap<string, string>;
  /** what an id names, for a refusal: "context or relationship" */
  readonly what: string;
  /** the shapes of the ids the engine gives new elements, its catalog's (`ctx_<slug>`) */
  readonly newIds?: readonly string[];
  /**
   * whether the file holds `id` beyond what this space resolves (another kind of element) or held it
   * until an earlier op of the batch removed it: such an id is no dry run's answer
   */
  held?(id: string): boolean;
}

/** what a not-found refusal of a reference of a new id's shape adds: a dry run's answer names ids it never saved */
export const DRY_RUN_IDS = "ids a dry run answered were never saved";

/** the op a reference stands in */
export interface At {
  readonly op: number;
  readonly verb: string;
}

/** how many of the closest ids a not-found refusal offers */
const CANDIDATES = 5;

/**
 * the most cells of the distance table one search fills: an id of every
 * element of a topology near the size cap, compared whole, fits it; ids of
 * NAME_CAP characters fit it some hundreds of times; past it the search ends
 * with the candidates it found so far
 */
export const SEARCH_CELLS = 8_000_000;

/**
 * Edit distances (Levenshtein) between references and ids, and the cells of the
 * distance tables they filled, which bound a search
 */
class EditDistances {
  #cells = 0;

  /** the cells of the distance tables filled so far */
  get cells(): number {
    return this.#cells;
  }

  /** what the search compares of a reference or an id: its first NAME_CAP characters, the most the outline shows of an id */
  static shown(text: string): string {
    return text.slice(0, NAME_CAP).toLowerCase();
  }

  /** the edit distance of two strings (Levenshtein), at most `limit + 1`; `cells` counts the cells it fills */
  between(a: string, b: string, limit: number): number {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        const value = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
        row.push(value);
        best = Math.min(best, value);
      }
      this.#cells += b.length;
      if (best > limit) return limit + 1;
      previous = row;
    }
    return previous[b.length]!;
  }
}

/**
 * Up to CANDIDATES ids closest to `ref` with their distances, closest first, then
 * by id. The search compares what the outline shows of each (its first NAME_CAP
 * characters) and fills at most about SEARCH_CELLS cells of the distance table;
 * past them it ends with what it found, so one mistyped reference among long ids
 * answers at once.
 */
export function closestScored(ref: string, ids: Iterable<string>): [distance: number, id: string][] {
  const wanted = EditDistances.shown(ref);
  const limit = Math.max(3, Math.ceil(wanted.length / 2));
  const scored: [number, string][] = [];
  const work = new EditDistances();
  for (const id of ids) {
    if (work.cells >= SEARCH_CELLS) break;
    const d = work.between(wanted, EditDistances.shown(id), limit);
    if (d <= limit) scored.push([d, id]);
  }
  return scored.sort(([a, x], [b, y]) => a - b || x.localeCompare(y)).slice(0, CANDIDATES);
}

/** Up to CANDIDATES ids closest to `ref`, closest first, then by id (closestScored) */
export const closestIds = (ref: string, ids: Iterable<string>): string[] => closestScored(ref, ids).map(([, id]) => id);

/**
 * A reference an operation gives, as a not-found refusal weighs it: whether it is
 * an id's numbered sibling, whether it has the shape of a new id
 */
class Reference {
  readonly #ref: string;

  constructor(ref: string) {
    this.#ref = ref;
  }

  /**
   * `text` without its trailing digits, by a loop: a regular expression anchored at the end
   * (`/\d+$/`) tries again from every digit of a run that does not end the text, which an id
   * from the file can hold many thousands of
   */
  static #withoutNumber(text: string): string {
    let end = text.length;
    while (end > 0 && text.charCodeAt(end - 1) >= 48 && text.charCodeAt(end - 1) <= 57) end--;
    return text.slice(0, end);
  }

  /**
   * an id pattern of a catalog (`rel_<up>_<down>`) as a regular expression: each placeholder one or
   * more id characters; a placeholder holds no `<`, so the split stays linear on any pattern
   */
  static #idShape(pattern: string): RegExp {
    const parts = pattern.split(/<[^<>]+>/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`^${parts.join("[A-Za-z0-9_.-]+")}$`);
  }

  /** a numbered sibling: two ids that differ in their trailing number alone (`Rule_x_1`, `Rule_x_2`), as an engine numbers a new one */
  numbered(id: string): boolean {
    const ref = this.#ref;
    if (ref === id) return false;
    const stem = Reference.#withoutNumber(ref);
    return stem.length < ref.length && stem === Reference.#withoutNumber(id);
  }

  /** whether the reference has the shape of id `pattern` of a catalog */
  hasShape(pattern: string): boolean {
    return Reference.#idShape(pattern).test(this.#ref);
  }
}

/**
 * whether `ref` is a typo of an id of `ids`: one character off it (an edit distance of at most 1 to what
 * the outline shows) and not its numbered sibling, which an engine gives a new element of the same name
 */
export function oneOff(ref: string, ids: readonly string[]): boolean {
  return ids.some(
    (id) =>
      !new Reference(ref).numbered(id) &&
      new EditDistances().between(EditDistances.shown(ref), EditDistances.shown(id), 1) <= 1,
  );
}

/** what a reference resolved to, and the note a name's resolution adds */
export interface Resolved<T> {
  readonly element: T;
  readonly note?: string;
}

/** the element `ref` names in `space`, or the refusal that says why none */
export function resolve<T extends Named>(ref: string, at: At, space: AddressSpace<T>): Resolved<T> {
  const where = opAt(at.op, at.verb);
  if (ref.startsWith("$")) {
    const id = space.aliases.get(ref);
    if (id === undefined) {
      throw new EngineRefusal(
        "not-found",
        `${where}: no ${cut(ref)}; an earlier op of the batch names an element with "as"`,
        "usage",
        { op: at.op },
      );
    }
    const element = space.byId(id);
    if (element === undefined) {
      throw new EngineRefusal(
        "not-found",
        `${where}: ${cut(ref)} named ${cut(id)}, which an earlier op removed`,
        "usage",
        { op: at.op, ids: [cut(id)] },
      );
    }
    return { element };
  }
  const byId = space.byId(ref);
  if (byId !== undefined) return { element: byId };
  const named: T[] = [];
  for (const element of space.all()) if (element.name === ref) named.push(element);
  if (named.length === 1) return { element: named[0]!, note: `${quoted(ref)} resolved to ${cut(named[0]!.id)}` };
  if (named.length > 1) {
    const ids = named.map((e) => e.id).sort();
    throw new EngineRefusal(
      "ambiguous",
      `${where}: ${quoted(ref)} names ${named.length} elements; candidates: ${idList(ids)}`,
      "usage",
      { op: at.op, ids: ids.slice(0, 10).map((id) => cut(id)) },
    );
  }
  const scored = closestScored(
    ref,
    (function* () {
      for (const element of space.all()) yield element.id;
    })(),
  );
  const candidates = scored.map(([, id]) => id);
  // the shape of a new id, no typo of one there and nothing the file holds or held: perhaps one a dry run answered
  const typo = scored.some(([d, id]) => d <= 1 && !new Reference(ref).numbered(id));
  const unsaved =
    !typo && (space.newIds ?? []).some((pattern) => new Reference(ref).hasShape(pattern)) && space.held?.(ref) !== true;
  throw new EngineRefusal(
    "not-found",
    `${where}: no ${space.what} ${cut(ref)}${unsaved ? `; ${DRY_RUN_IDS}` : ""}` +
      (candidates.length > 0 ? `; candidates: ${idList(candidates)}` : ""),
    "usage",
    { op: at.op, ...(candidates.length > 0 ? { ids: candidates.map((id) => cut(id)) } : {}) },
  );
}
