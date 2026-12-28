/**
 * A `remove` of a batch: a team goes with its interactions, and an annotation on
 * what goes is detached.
 */
import { cut, isEngineRefusal, quoted } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { TeamNode, TextAnnotation } from "./draft.ts";
import { ElementWords } from "./element-words.ts";
import type { TopologyElement } from "./elements.ts";
import { ListsByKey } from "./lists-by-key.ts";
import type { BatchParts } from "./parts.ts";
import type { AddRequest, MoveRequest } from "./requests.ts";

/** what hangs on the elements before the op removes any: read once, however many it removes */
interface Dependents {
  /** the first op that places next to each element */
  readonly requests: ReadonlyMap<string, AddRequest | MoveRequest>;
  /** the annotations on each element, in the topology's order */
  readonly annotations: ListsByKey<TextAnnotation>;
}

export class Removal {
  readonly #parts: BatchParts;
  readonly #op: BatchOp;
  readonly #dependents: Dependents;

  constructor(parts: BatchParts, op: BatchOp) {
    this.#parts = parts;
    this.#op = op;
    const annotations = new ListsByKey<TextAnnotation>();
    for (const a of parts.draft.annotations()) if (a.attachedTo !== undefined) annotations.add(a.attachedTo, a);
    this.#dependents = { requests: parts.requests.byNeighbour(), annotations };
  }

  run(): void {
    for (const ref of this.#op.value.ids as string[]) {
      const element = this.#element(ref);
      if (element?.kind === "team") this.#removeTeam(element.shape);
      else if (element !== undefined) this.#remove(element);
    }
  }

  /** undefined for one that is not there, where the op says `ifExists` */
  #element(ref: string): TopologyElement | undefined {
    try {
      return this.#parts.refs.element(ref, this.#op);
    } catch (e) {
      if (isEngineRefusal(e) && e.code === "not-found" && this.#op.value.ifExists === true) return undefined;
      throw e;
    }
  }

  #removeTeam(team: TeamNode): void {
    const { draft, report, connections, removedTeams } = this.#parts;
    // read before the team goes
    const interactions = connections.on(team.id);
    this.#drop({ kind: "team", shape: team });
    report.removed(team.id, `${team.type} team ${cut(team.id)} ${quoted(team.label)}`);
    removedTeams.add(team.id, this.#op);
    for (const id of interactions) {
      const element = draft.elements.get(id)!;
      // none for an id the batch gave on to an element of another kind: it fails here, and nothing is written
      const interaction = draft.interaction(id);
      this.#drop(element);
      report.removed(id, `${interaction!.mode} interaction ${cut(id)}, with ${cut(team.id)}`);
    }
  }

  #remove(element: TopologyElement): void {
    const { id } = element.shape;
    const { kind, name } = new ElementWords(element);
    this.#drop(element);
    const named = name !== undefined && element.kind !== "interaction" ? ` ${quoted(name)}` : "";
    this.#parts.report.removed(id, `${kind} ${cut(id)}${named}`);
  }

  #drop(element: TopologyElement): void {
    const { draft, report, connections } = this.#parts;
    const { id } = element.shape;
    this.#checkNeighbour(id);
    if (element.kind === "interaction") connections.forget(id);
    draft.drop(element);
    if (element.kind === "annotation") return;
    for (const annotation of this.#dependents.annotations.of(id)) {
      if (annotation.attachedTo !== id || !draft.holds(annotation)) continue;
      delete annotation.attachedTo;
      report.changed(annotation.id, `annotation ${cut(annotation.id)}: detached, ${cut(id)} removed`);
    }
  }

  /** an earlier op places next to it */
  #checkNeighbour(id: string): void {
    const request = this.#dependents.requests.get(id);
    if (request === undefined) return;
    const what =
      `op ${request.op} (${request.kind}) places next to ${cut(id)}; name another neighbour there, or remove ` +
      `${cut(id)} in an op before it`;
    throw this.#op.usage(what, [id]);
  }
}
