/** An `add` of a batch: a team of a type, a flow of change or an annotation, which the placement pass places. */
import { cut, quoted } from "@miragon/modeler-operations";
import type { TeamType } from "@miragon/team-topologies-schema-model";

import type { BatchOp } from "./batch-op.ts";
import type { AddKind } from "./ops.ts";
import type { BatchParts } from "./parts.ts";

/** what an add made: its id, and its line in the report */
interface Created {
  readonly id: string;
  readonly line: string;
}

export class NewElement {
  readonly #parts: BatchParts;
  readonly #op: BatchOp;

  constructor(parts: BatchParts, op: BatchOp) {
    this.#parts = parts;
    this.#op = op;
  }

  run(): void {
    const { refs, report, requests } = this.#parts;
    const op = this.#op;
    const kind = op.value.kind as AddKind;
    if (kind === "annotation") this.#checkAnnotation();
    else this.#checkNamed(kind);
    const hint = refs.anchor(op);
    const { id, line } = this.#create(kind);
    refs.alias(id, op);
    report.created(id, line);
    requests.add({ kind: "add", id, op: op.at.op, ...(hint ? { hint } : {}), skeleton: op.withoutHint() });
  }

  #checkAnnotation(): void {
    const { name, text, on, set } = this.#op.value;
    if (name !== undefined || typeof text !== "string" || typeof on !== "string") {
      throw this.#op.usage("an annotation takes text and on (the team, interaction or flow it notes), no name");
    }
    if (set !== undefined) throw this.#op.usage("set is a team's; an annotation takes text and on");
  }

  /** a team or a flow */
  #checkNamed(kind: AddKind): void {
    const { name, text, on, set } = this.#op.value;
    const what = kind === "flow" ? "a flow" : "a team";
    if (text !== undefined || on !== undefined) {
      throw this.#op.usage(`text and on are an annotation's; ${what} takes a name`);
    }
    if (typeof name !== "string") throw this.#op.usage(`${what} takes a name`);
    if (kind === "flow" && set !== undefined) throw this.#op.usage("set is a team's; a flow takes a name");
  }

  #create(kind: AddKind): Created {
    if (kind === "annotation") return this.#annotation();
    return kind === "flow" ? this.#flow() : this.#team(kind);
  }

  #annotation(): Created {
    const { draft, ids, refs } = this.#parts;
    const text = this.#op.value.text as string;
    const on = refs.noted(this.#op.value.on as string, this.#op);
    const { id } = draft.addAnnotation(ids.annotation(this.#op, on), text, on);
    return { id, line: `annotation ${cut(id)} ${quoted(text)} on ${cut(on)}` };
  }

  #flow(): Created {
    const { draft, ids } = this.#parts;
    const name = this.#op.value.name as string;
    const { id } = draft.addFlow(ids.flow(this.#op, name), name);
    return { id, line: `flow ${cut(id)} ${quoted(name)}` };
  }

  #team(type: TeamType): Created {
    const { draft, ids } = this.#parts;
    const { name, set } = this.#op.value as { name: string; set?: Partial<Record<string, string>> };
    const team = draft.addTeam(ids.team(this.#op, name), type, name);
    for (const key of ["description", "fill", "stroke"] as const) if (set?.[key]) team[key] = set[key];
    return { id: team.id, line: `${type} team ${cut(team.id)} ${quoted(name)}` };
  }
}
