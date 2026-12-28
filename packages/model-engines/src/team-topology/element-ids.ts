/** The id of a new element: the one its op names, else one of the engine's (ids.ts). */
import { cut, explicitIdProblem } from "@miragon/modeler-operations";
import { associationId } from "@miragon/team-topologies-schema-model";

import type { BatchOp } from "./batch-op.ts";
import type { Pair } from "./ends.ts";
import { NewIds } from "./ids.ts";
import type { TopologyDraft } from "./topology-draft.ts";

export class ElementIds {
  readonly #draft: TopologyDraft;
  readonly #new: NewIds;

  constructor(draft: TopologyDraft) {
    this.#draft = draft;
    this.#new = new NewIds((id) => draft.elements.has(id));
  }

  team(op: BatchOp, name: string): string {
    return this.#named(op) ?? this.#new.team(name);
  }

  flow(op: BatchOp, name: string): string {
    return this.#named(op) ?? this.#new.flow(name);
  }

  interaction(op: BatchOp, [a, b]: Pair): string {
    return this.#named(op) ?? this.#new.interaction(a, b);
  }

  /** `on`: the element it notes; the id of the connector the modeler draws to it must be free too */
  annotation(op: BatchOp, on: string): string {
    const id = this.#named(op);
    if (id === undefined) return this.#new.annotation(on);
    const connector = associationId(id);
    if (!this.#draft.elements.has(connector)) return id;
    throw op.usage(
      `the modeler would give the connector of ${cut(id)} the id ${cut(connector)}, which is taken; ` +
        "name another id or none",
    );
  }

  /** the id an op names: one a later op can name, free, not reserved by the canvas and no annotation connector's */
  #named(op: BatchOp): string | undefined {
    const { id } = op.value;
    if (typeof id !== "string") return undefined;
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw op.usage(problem);
    if (NewIds.isReserved(id)) throw op.usage(`the id ${cut(id)} is reserved by the modeler`);
    const { elements } = this.#draft;
    const annotation = NewIds.connectorOf(id, (other) => elements.get(other)?.kind === "annotation");
    if (annotation !== undefined) {
      throw op.usage(`the id ${cut(id)} is the modeler's for the connector of ${cut(annotation)}`, [annotation]);
    }
    if (elements.has(id)) {
      throw op.refusal("exists", `${cut(id)} is taken; name another id or none`, "usage", { ids: [id] });
    }
    return id;
  }
}
