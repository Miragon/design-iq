/**
 * References in an operation (docs/local-designiq-phase-2.md, 3.4, E12 (a)): an
 * id, a `$alias` an earlier op gave with "as", or an exact unique name, which
 * resolves with a note (`"Payments" resolved to ctx_payments`). Several elements
 * of that name are `ambiguous`, with their ids; none is `not-found`, with up to
 * five ids closest to the reference. A refusal names the caller's reference and
 * the notation's ids, each cut as the outline cuts it, nothing else of the file. Pure.
 */
import { EngineRefusal } from "../core/contract.ts";
import { cut, idList, opAt, quoted } from "./report.ts";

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
}

/** the op a reference stands in */
export interface At {
  readonly op: number;
  readonly verb: string;
}

/** how many of the closest ids a not-found refusal offers */
const CANDIDATES = 5;

/** the edit distance of two strings (Levenshtein), at most `limit + 1` */
function distance(a: string, b: string, limit: number): number {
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
    if (best > limit) return limit + 1;
    previous = row;
  }
  return previous[b.length]!;
}

/** up to CANDIDATES ids closest to `ref`, closest first, then by id */
export function closestIds(ref: string, ids: Iterable<string>): string[] {
  const limit = Math.max(3, Math.ceil(ref.length / 2));
  const scored: [number, string][] = [];
  for (const id of ids) {
    const d = distance(ref.toLowerCase(), id.toLowerCase(), limit);
    if (d <= limit) scored.push([d, id]);
  }
  return scored
    .sort(([a, x], [b, y]) => a - b || x.localeCompare(y))
    .slice(0, CANDIDATES)
    .map(([, id]) => id);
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
  const candidates = closestIds(
    ref,
    (function* () {
      for (const element of space.all()) yield element.id;
    })(),
  );
  throw new EngineRefusal(
    "not-found",
    `${where}: no ${space.what} ${cut(ref)}${candidates.length > 0 ? `; candidates: ${idList(candidates)}` : ""}`,
    "usage",
    { op: at.op, ...(candidates.length > 0 ? { ids: candidates.map((id) => cut(id)) } : {}) },
  );
}
