/**
 * What the references of a batch's ops name on its value chain: by id, `$alias` or
 * exact unique name (the kit's resolve).
 */
import { type AddressSpace, cut, type Named, resolve } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { ChainDraft } from "./draft.ts";
import { ChainRoute, type ChainShape } from "./elements.ts";
import { CATALOG } from "./ops.ts";
import type { BatchReport } from "./report.ts";

export class ChainRefs implements AddressSpace<Named> {
  readonly what = "element or connection";
  readonly newIds = CATALOG.ids;
  readonly #draft: ChainDraft;
  readonly #report: BatchReport;
  readonly #aliases = new Map<string, string>();

  constructor(draft: ChainDraft, report: BatchReport) {
    this.#draft = draft;
    this.#report = report;
  }

  get aliases(): ReadonlyMap<string, string> {
    return this.#aliases;
  }

  byId(id: string): Named | undefined {
    if (this.#draft.shapes.has(id)) return { id, name: this.#draft.nameOf(id) };
    return this.#draft.routes.has(id) ? { id } : undefined;
  }

  *all(): Iterable<Named> {
    for (const id of this.#draft.shapes.keys()) yield { id, name: this.#draft.nameOf(id) };
    for (const id of this.#draft.routes.keys()) yield { id };
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.#report.hasRemoved(id);
  }

  /** gives an element or a connection the alias its op names ("as"), if any */
  alias(id: string, op: BatchOp): void {
    const { as } = op.value;
    if (typeof as !== "string") return;
    this.#aliases.set(as, id);
    this.#report.alias(as, cut(id));
  }

  /** the element or connection `ref` names */
  item(ref: string, op: BatchOp): ChainShape | ChainRoute {
    const { element, note } = resolve(ref, op.at, this);
    if (note !== undefined) this.#report.note(note);
    return this.#draft.shapes.get(element.id) ?? this.#draft.routes.get(element.id)!;
  }

  /** the element `ref` names, not a connection; `does`: what the op does with one, a refusal's words */
  element(ref: string, op: BatchOp, does: string): ChainShape {
    const item = this.item(ref, op);
    if (item instanceof ChainRoute) throw op.usage(`${cut(item.id)} is a connection; ${does}`);
    return item;
  }

  /** the step the op's key `key` names */
  step(key: string, op: BatchOp): ChainShape {
    const item = this.item(op.value[key] as string, op);
    if (item instanceof ChainRoute) throw op.usage(`${key} names a step; ${cut(item.id)} is a connection`);
    if (item.type !== "step") throw op.usage(`${key} names a step; ${cut(item.id)} is an org unit`);
    return item;
  }
}
