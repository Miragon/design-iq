/** A `connect` of a batch: an interaction on two teams, which the placement pass seats. */
import { cut } from "@miragon/modeler-operations";
import type { InteractionMode } from "@miragon/team-topologies-schema-model";

import type { BatchOp } from "./batch-op.ts";
import type { Pair } from "./ends.ts";
import type { BatchParts } from "./parts.ts";

export class NewInteraction {
  readonly #parts: BatchParts;
  readonly #op: BatchOp;

  constructor(parts: BatchParts, op: BatchOp) {
    this.#parts = parts;
    this.#op = op;
  }

  run(): void {
    const { draft, ids, refs, report, connections, requests } = this.#parts;
    const op = this.#op;
    const mode = op.value.mode as InteractionMode;
    const ends = this.#ends(mode);
    if (op.value.ifAbsent === true && this.#isThere(ends)) return;
    const interaction = draft.addInteraction(ids.interaction(op, ends), mode);
    const { id } = interaction;
    const label = (op.value.set as { label?: string } | undefined)?.label;
    if (label) interaction.label = label;
    connections.made(id, ends);
    refs.alias(id, op);
    report.created(id, `${mode} interaction ${cut(id)}: ${NewInteraction.#words(mode, ends)}`);
    requests.add({ kind: "connect", id, op: op.at.op, ends });
  }

  /** the two teams the op names, an x-as-a-service's provider first */
  #ends(mode: InteractionMode): Pair {
    const { refs } = this.#parts;
    const op = this.#op;
    const does = "an interaction connects two teams";
    const [first, second] = this.#names(mode);
    const a = refs.team(first, op, does).id;
    const b = refs.team(second, op, does).id;
    if (a === b) throw op.usage(`an interaction connects two teams; it names ${cut(a)} twice`, [a]);
    return [a, b];
  }

  #names(mode: InteractionMode): Pair {
    const { between, provider, consumer } = this.#op.value;
    if (mode === "x-as-a-service") {
      if (between === undefined && typeof provider === "string" && typeof consumer === "string") {
        return [provider, consumer];
      }
      throw this.#op.usage("an x-as-a-service names provider and consumer, not between");
    }
    if (provider === undefined && consumer === undefined && Array.isArray(between)) return between as [string, string];
    throw this.#op.usage(`a ${mode} interaction names its two teams in between, not provider and consumer`);
  }

  /** whether an interaction connects the two already: the op's alias names that one then */
  #isThere([a, b]: Pair): boolean {
    const { refs, report, connections } = this.#parts;
    const there = connections.between(a, b);
    if (there === undefined) return false;
    const [first, second] = there.pair;
    refs.alias(there.id, this.#op);
    report.note(`${cut(there.id)} already connects ${cut(first)} and ${cut(second)}; connect added none (ifAbsent)`);
    return true;
  }

  static #words(mode: InteractionMode, [a, b]: Pair): string {
    return mode === "x-as-a-service" ? `${cut(a)} provides to ${cut(b)}` : `between ${cut(a)} and ${cut(b)}`;
  }
}
