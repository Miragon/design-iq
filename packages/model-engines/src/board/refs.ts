/**
 * What the references of a batch's ops name on its board: by id, `$alias` or exact
 * unique name (the kit's resolve). Elements the outline does not show (a kind the
 * board does not know, an arrow without its ends) are named by none.
 */
import { type AddressSpace, cut, joinWords, type Named, resolve, type Side } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { BoardDoc } from "./doc.ts";
import { CATALOG } from "./ops.ts";
import type { Where } from "./place.ts";
import type { BatchReport } from "./report.ts";

export class BoardRefs implements AddressSpace<Named> {
  readonly what = "node or arrow";
  readonly newIds = CATALOG.ids;
  readonly #doc: BoardDoc;
  readonly #report: BatchReport;
  readonly #aliases = new Map<string, string>();

  constructor(doc: BoardDoc, report: BatchReport) {
    this.#doc = doc;
    this.#report = report;
  }

  get aliases(): ReadonlyMap<string, string> {
    return this.#aliases;
  }

  byId(id: string): Named | undefined {
    return this.#isShown(id) ? { id, name: this.#doc.words(id).name } : undefined;
  }

  *all(): Iterable<Named> {
    for (const id of this.#doc.elements.keys()) {
      if (this.#isShown(id)) yield { id, name: this.#doc.words(id).name };
    }
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.#report.hasRemoved(id);
  }

  /** gives an element the alias its op names ("as"), if any */
  alias(id: string, op: BatchOp): void {
    const { as } = op.value;
    if (typeof as !== "string") return;
    this.#aliases.set(as, id);
    this.#report.alias(as, cut(id));
  }

  /** the element `ref` names */
  element(ref: string, op: BatchOp): string {
    const { element, note } = resolve(ref, op.at, this);
    if (note !== undefined) this.#report.note(note);
    return element.id;
  }

  /** a node `ref` names, not an arrow; `does`: what the op takes one for, a refusal's words */
  node(ref: string, op: BatchOp, does: string): string {
    const id = this.element(ref, op);
    if (this.#doc.isArrow(id)) throw op.usage(`${cut(id)} is an arrow; ${does}`, id);
    return id;
  }

  /** a node `ref` names that the canvas draws: one with a place */
  drawn(ref: string, op: BatchOp, does: string): string {
    const id = this.node(ref, op, does);
    if (this.#doc.isDrawn(id)) return id;
    throw op.usage(`${cut(id)} is not on the canvas (its kind or its place does not read); set or remove it`, id);
  }

  /** a group `ref` names */
  group(ref: string, op: BatchOp, does: string): string {
    const id = this.node(ref, op, does);
    if (this.#doc.isGroup(id)) return id;
    throw op.usage(`${cut(id)} is ${this.#doc.words(id).aNoun}; ${does}`, id);
  }

  /** where the one placement hint of an op among `hints` leads; undefined without one */
  where(op: BatchOp, hints: readonly string[]): Where | undefined {
    const [hint, ...more] = hints.filter((h) => op.value[h] !== undefined);
    if (more.length > 0) throw op.usage(`one placement hint at most (${joinWords(hints, "or")})`);
    if (hint === undefined) return undefined;
    if (hint === "out") return { kind: "out" };
    const ref = op.value[hint] as string;
    if (hint === "in") return { kind: "in", group: this.group(ref, op, "in names a group") };
    return { kind: hint as Side | "near", anchor: this.drawn(ref, op, "a node is placed next to a node") };
  }

  /** a node or an arrow the outline shows */
  #isShown(id: string): boolean {
    return this.#doc.isNode(id) || this.#doc.isArrow(id);
  }
}
