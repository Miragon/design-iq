/**
 * New ids (docs/local-designiq-phase-2.md, 3.4): readable and deterministic,
 * never random. The notation's house prefix plus a slug of the name
 * (kebabOf, with its `-` swapped for the notation's separator), a collision
 * numbered `_2`, `_3`; a name without a Latin letter or digit gets the prefix
 * plus the smallest free number (`ctx_1`), never the bare prefix. Every id is
 * checked by the notation's own rule (its reserved ids) before it is taken; an
 * explicit id also by explicitIdProblem, the same for every engine. Pure.
 */
import { cut } from "./report.ts";

/**
 * The kebab slug of a name: accents and `ß` spelled in Latin letters, lower
 * case, every run of other characters one `-`, none at either end; "" for a name
 * without a Latin letter or digit. A copy of @designiq/notations'
 * processIdFromName, the rule a model's file stem is made by, so that the kit
 * imports nothing of designIQ (ADR 0011, S0): test/kit-ids.test.ts holds the
 * two equal while both exist.
 */
export function kebabOf(name: string): string {
  return name
    .normalize("NFKD") // decompose accents (\u00e4 -> a + combining mark), stripped next
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u00df/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, ""); // each run is one "-" by now: one at either end at most
}

/**
 * Why an op's explicit id cannot be the id of a new element, or undefined when
 * it can: one that starts with "$" is read as an alias by every later reference
 * (kit/address.ts), and one that is blank as a line shows it (white space or
 * control characters only) shows as nothing; no later op could name either.
 */
export function explicitIdProblem(id: string): string | undefined {
  if (id.startsWith("$")) {
    return `the id ${cut(id)} starts with "$", which a reference reads as an alias; name another id or none`;
  }
  if (cut(id).trim() === "") return "the id is blank; name another id or none";
  return undefined;
}

/** the slug of a name with `separator` between its words; "" for a name without a Latin letter or digit */
export const slugOf = (name: string, separator = "_"): string => kebabOf(name).replaceAll("-", separator);

/** `base`, or `base_2`, `base_3`, ... : the first that `taken` and `refused` leave */
export function freeId(
  base: string,
  taken: (id: string) => boolean,
  refused: (id: string) => boolean = () => false,
): string {
  if (!taken(base) && !refused(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}_${n}`;
    if (!taken(id) && !refused(id)) return id;
  }
}

/** `prefix` plus the slug of `name`, or plus the smallest free number when the name has no slug */
export function idFromName(
  prefix: string,
  name: string,
  taken: (id: string) => boolean,
  refused: (id: string) => boolean = () => false,
): string {
  const slug = slugOf(name);
  if (slug !== "") return freeId(`${prefix}${slug}`, taken, refused);
  for (let n = 1; ; n++) {
    const id = `${prefix}${n}`;
    if (!taken(id) && !refused(id)) return id;
  }
}
