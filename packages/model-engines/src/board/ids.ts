/**
 * The Board engine's new ids (docs/local-designiq-phase-2.md, 4.2): a model node
 * `n_<stem>_<notation>` of its file (`n_order_to_cash_bpmn`), a group
 * `n_group_<slug>` of its name, a note `n_note_<first 4 words>` of its text, an
 * arrow `e_<source>_<target>` of its ends' ids without their `n_`; each part at
 * most PART_CAP characters, a collision numbered `_2`, a name without a Latin
 * letter or digit numbered (`n_note_1`). The id the board's format refuses
 * (`__proto__`, which its strict reader turns down) is never taken.
 */
import { freeId, slugOf } from "@miragon/modeler-operations";

import type { BoardFiles } from "./files.ts";

/**
 * the most of a name, a file stem or an end's id a new id carries: two parts and
 * the prefix stay well within the 120 characters the outline shows of an id, so
 * a derived id never carries the tail of a long id that the outline hides
 */
const PART_CAP = 40;

/** the id the board's format refuses */
export const isReservedId = (id: string): boolean => id === "__proto__";

/** the slug of `words`, at most PART_CAP characters */
const part = (words: string): string => slugOf(words).slice(0, PART_CAP).replace(/_+$/, "");

/** `prefix` plus the slug of `words`, or plus the smallest free number when it has none */
function fromWords(prefix: string, words: string, taken: (id: string) => boolean): string {
  const slug = part(words);
  if (slug !== "") return freeId(`${prefix}${slug}`, taken, isReservedId);
  for (let n = 1; ; n++) {
    const id = `${prefix}${n}`;
    if (!taken(id)) return id;
  }
}

/** a model node's id: its file's stem and its notation's id, by the host's rule `files` */
export function modelNodeId(file: string, files: BoardFiles, taken: (id: string) => boolean): string {
  const notation = part(files.notationOf(file) ?? "model");
  const stem = part(files.stemOf(file)) || "model";
  return freeId(`n_${stem}_${notation}`, taken, isReservedId);
}

export const groupId = (name: string, taken: (id: string) => boolean): string => fromWords("n_group_", name, taken);

/** a note's id: the first four words of its text */
export const noteId = (text: string, taken: (id: string) => boolean): string =>
  fromWords("n_note_", text.trim().split(/\s+/).slice(0, 4).join(" "), taken);

/** an end's part of an arrow id: its id without `n_`, as a slug, at most PART_CAP characters */
const endPart = (id: string): string => part(id.startsWith("n_") ? id.slice(2) : id) || "node";

export const arrowId = (source: string, target: string, taken: (id: string) => boolean): string =>
  freeId(`e_${endPart(source)}_${endPart(target)}`, taken, isReservedId);
