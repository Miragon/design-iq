/**
 * The Board engine's new ids (docs/local-designiq-phase-2.md, 4.2): a model node
 * `n_<stem>_<notation>` of its file (`n_order_to_cash_bpmn`), a group
 * `n_group_<slug>` of its name, a note `n_note_<first 4 words>` of its text, an
 * arrow `e_<source>_<target>` of its ends' ids without their `n_`; each part at
 * most PART_CAP characters, a collision numbered `_2`, a name without a Latin
 * letter or digit numbered (`n_note_1`). The id the board's format refuses
 * (`__proto__`, which its strict reader turns down) is never taken.
 */
import type { ModelFile } from "@designiq/notations/reading/board";
import { freeId, slugOf } from "@miragon/modeler-operations";

import type { Attrs } from "./elements.ts";

/**
 * the most of a name, a file stem or an end's id a new id carries: two parts and
 * the prefix stay well within the 120 characters the outline shows of an id, so
 * a derived id never carries the tail of a long id that the outline hides
 */
const PART_CAP = 40;

/**
 * The ids a batch gives its new elements, each taken from then on. Taken before are
 * the ids of the board's elements and the ids an element names (a parent, an
 * arrow's ends) that no element has.
 */
export class NewIds {
  readonly #taken = new Set<string>();

  constructor(elements: ReadonlyMap<string, Attrs>) {
    for (const [id, a] of elements) {
      this.#taken.add(id);
      for (const named of [a.parent, a.source, a.target]) if (typeof named === "string") this.#taken.add(named);
    }
  }

  /** the id the board's format refuses */
  static isReserved(id: string): boolean {
    return id === "__proto__";
  }

  /** takes an id an op names; false where it is taken already */
  claim(id: string): boolean {
    if (this.#taken.has(id)) return false;
    this.#taken.add(id);
    return true;
  }

  /** a model node's id: its file's model id and notation */
  modelNode({ id, notation }: ModelFile): string {
    return this.#free(`n_${NewIds.#part(id) || "model"}_${NewIds.#part(notation)}`);
  }

  group(name: string): string {
    return this.#fromWords("n_group_", name);
  }

  /** a note's id: the first four words of its text */
  note(text: string): string {
    return this.#fromWords("n_note_", text.trim().split(/\s+/).slice(0, 4).join(" "));
  }

  arrow(source: string, target: string): string {
    return this.#free(`e_${NewIds.#endPart(source)}_${NewIds.#endPart(target)}`);
  }

  /** `prefix` plus the slug of `words`, or plus the smallest free number when it has none */
  #fromWords(prefix: string, words: string): string {
    const slug = NewIds.#part(words);
    if (slug !== "") return this.#free(`${prefix}${slug}`);
    let n = 1;
    while (!this.claim(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  }

  /** `base`, numbered where it is taken */
  #free(base: string): string {
    const id = freeId(base, (taken) => this.#taken.has(taken), NewIds.isReserved);
    this.#taken.add(id);
    return id;
  }

  /** the slug of `words`, at most PART_CAP characters */
  static #part(words: string): string {
    return slugOf(words).slice(0, PART_CAP).replace(/_+$/, "");
  }

  /** an end's part of an arrow id: its id without `n_`, as a slug */
  static #endPart(id: string): string {
    return NewIds.#part(id.startsWith("n_") ? id.slice(2) : id) || "node";
  }
}
