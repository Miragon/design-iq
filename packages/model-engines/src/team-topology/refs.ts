/**
 * What the references of a batch's ops name in its topology: by id, `$alias` or
 * exact unique name (the kit's resolve).
 */
import { type AddressSpace, cut, type Named, resolve } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { TeamNode } from "./draft.ts";
import { ElementWords } from "./element-words.ts";
import type { TopologyElement } from "./elements.ts";
import { CATALOG } from "./ops.ts";
import type { BatchReport } from "./report.ts";
import type { Anchor } from "./requests.ts";
import type { TopologyDraft } from "./topology-draft.ts";

export class TopologyRefs implements AddressSpace<Named> {
  readonly what = "team, interaction, flow or annotation";
  readonly newIds = CATALOG.ids;
  readonly #draft: TopologyDraft;
  readonly #report: BatchReport;
  readonly #aliases = new Map<string, string>();

  constructor(draft: TopologyDraft, report: BatchReport) {
    this.#draft = draft;
    this.#report = report;
  }

  get aliases(): ReadonlyMap<string, string> {
    return this.#aliases;
  }

  byId(id: string): Named | undefined {
    const element = this.#draft.elements.get(id);
    return element && { id, name: new ElementWords(element).name };
  }

  *all(): Iterable<Named> {
    for (const [id, element] of this.#draft.elements) yield { id, name: new ElementWords(element).name };
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.#report.hasRemoved(id);
  }

  /** gives an element the alias its op names ("as"), if any */
  alias(id: string, { value: { as } }: BatchOp): void {
    if (typeof as !== "string") return;
    this.#aliases.set(as, id);
    this.#report.alias(as, id);
  }

  /** the element `ref` names */
  element(ref: string, op: BatchOp): TopologyElement {
    const { element, note } = resolve(ref, op.at, this);
    if (note !== undefined) this.#report.note(note);
    return this.#draft.elements.get(element.id)!;
  }

  /** the team `ref` names; `does`: what the op does with one, a refusal's words */
  team(ref: string, op: BatchOp, does: string): TeamNode {
    const element = this.element(ref, op);
    if (element.kind === "team") return element.shape;
    const { id } = element.shape;
    throw op.usage(`${cut(id)} is ${new ElementWords(element).aKind}; ${does}`, [id]);
  }

  /** the id of what an annotation notes: a team, an interaction or a flow */
  noted(ref: string, op: BatchOp): string {
    const { kind, shape } = this.element(ref, op);
    if (kind !== "annotation") return shape.id;
    const what = `${cut(shape.id)} is an annotation; an annotation notes a team, an interaction or a flow`;
    throw op.usage(what, [shape.id]);
  }

  /** the neighbour the op's hint names, if it has one */
  anchor(op: BatchOp): Anchor | undefined {
    const side = op.hint();
    return side && { side, anchor: this.element(op.value[side] as string, op).shape.id };
  }
}
