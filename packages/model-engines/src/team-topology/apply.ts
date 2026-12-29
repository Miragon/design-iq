/**
 * A batch of Team Topology operations on a topology (docs/local-designiq-phase-2.md,
 * 4.4): the model ops in their order, then the placement pass (place.ts), which
 * places what the batch added, moves what it moved, seats what it connected and
 * keeps every pair. An id never changes: a rename is a label, a retype a team's type.
 * No element changes its size but a platform that widens and an interaction the batch
 * connected and then set to another mode.
 *
 * The connect rules hold for every op that could break them, not only for connect:
 * a `set` of an interaction's mode and a `retype` (service-rules.ts), and a `remove`
 * that would leave an interaction on teams it did not connect (removed-teams.ts).
 */
import { cut, joinWords, type ParsedOp, quoted } from "@miragon/modeler-operations";
import type { TeamType } from "@miragon/team-topologies-schema-model";

import { BatchOp } from "./batch-op.ts";
import type { TtDocument } from "./draft.ts";
import { ElementWords } from "./element-words.ts";
import { KeyChanges } from "./key-changes.ts";
import { NewElement } from "./new-element.ts";
import { NewInteraction } from "./new-interaction.ts";
import { HINTS } from "./ops.ts";
import { BatchParts } from "./parts.ts";
import { Removal } from "./remove.ts";
import type { BatchReport } from "./report.ts";
import { ServiceRules } from "./service-rules.ts";

export class TopologyBatch {
  readonly #parts: BatchParts;

  /** `doc`: the batch's own, which it changes */
  constructor(doc: TtDocument) {
    this.#parts = new BatchParts(doc);
  }

  /** the topology as the batch leaves it */
  get doc(): TtDocument {
    return this.#parts.draft.doc;
  }

  /** what the ops did */
  get report(): BatchReport["result"] {
    return this.#parts.report.result;
  }

  /** the ops in their order, then the placement; answers the lines of what that did */
  run(ops: readonly ParsedOp[]): string[] {
    for (const parsed of ops) this.#run(parsed.verb, new BatchOp(parsed));
    const { draft, connections, requests, removedTeams } = this.#parts;
    removedTeams.check(draft, connections);
    return requests.run(draft, connections);
  }

  #run(verb: string, op: BatchOp): void {
    switch (verb) {
      case "add":
        new NewElement(this.#parts, op).run();
        break;
      case "connect":
        new NewInteraction(this.#parts, op).run();
        break;
      case "set":
        new KeyChanges(this.#parts, op).run();
        break;
      case "retype":
        this.#retype(op);
        break;
      case "move":
        this.#move(op);
        break;
      case "remove":
        new Removal(this.#parts, op).run();
        break;
      case "title":
        this.#title(op);
        break;
    }
  }

  #retype(op: BatchOp): void {
    const { draft, refs, report, connections } = this.#parts;
    const element = refs.element(op.value.id as string, op);
    const { id } = element.shape;
    if (element.kind !== "team") {
      const instead = element.kind === "interaction" ? " (set changes an interaction's mode)" : "";
      throw op.usage(`${cut(id)} is ${new ElementWords(element).aKind}; retype takes a team${instead}`, [id]);
    }
    const team = element.shape;
    const was = team.type;
    const type = op.value.kind as TeamType;
    if (type === was) return;
    if (type === "platform") new ServiceRules(draft, connections).checkPlatform(id, op);
    team.type = type;
    report.changed(id, `team ${cut(id)}: ${was} -> ${type}`);
  }

  #move(op: BatchOp): void {
    const { refs, requests } = this.#parts;
    const hint = refs.anchor(op);
    if (hint === undefined) throw op.usage(`move names where, with one of ${joinWords(HINTS, "or")}`);
    const ids = (op.value.ids as string[]).map((ref) => refs.element(ref, op).shape.id);
    requests.add({ kind: "move", ids, op: op.at.op, hint });
  }

  #title(op: BatchOp): void {
    const title = op.value.name as string;
    if (this.#parts.draft.setTitle(title)) this.#parts.report.changedTopology(`title ${quoted(title)}`);
  }
}
