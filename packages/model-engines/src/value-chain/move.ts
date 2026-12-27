/**
 * A `move` of a batch: each step it names leaves its chain, bridged, and goes in by
 * the rules an add places by, with its sub-steps and the org units only they are
 * assigned to. A step spliced in where it stands is "put" there, not "moved".
 */
import { cut, joinWords } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import { ChainRoute, type ChainShape } from "./elements.ts";
import { StepGroup } from "./group.ts";
import { STEP_HINTS, type StepHint } from "./ops.ts";
import type { BatchParts } from "./parts.ts";
import { HintedPlace } from "./place.ts";

export class Move {
  readonly #parts: BatchParts;
  readonly #op: BatchOp;

  constructor(parts: BatchParts, op: BatchOp) {
    this.#parts = parts;
    this.#op = op;
  }

  /** the steps in the order the op names them: after a step they line up, each after the one before */
  run(): void {
    const op = this.#op;
    const hint = this.#hint();
    let anchor = this.#parts.refs.step(hint, op);
    for (const ref of op.value.ids as string[]) {
      const step = this.#step(ref);
      const group = new StepGroup(step);
      this.#refuseOwnGroup(step, group, hint, anchor);
      const there = this.#thereAlready(step, hint, anchor);
      if (there === undefined) this.#moveStep(step, group, new HintedPlace(hint, anchor));
      else this.#parts.report.note(`${op.words}: ${there}; nothing moved`);
      if (hint === "after") anchor = step;
    }
  }

  /** the hint the op names: a move needs one */
  #hint(): StepHint {
    const hint = this.#op.stepHint();
    if (hint === undefined) throw this.#op.usage(`move names where, with one of ${joinWords(STEP_HINTS, "or")}`);
    return hint;
  }

  #step(ref: string): ChainShape {
    const item = this.#parts.refs.item(ref, this.#op);
    if (item instanceof ChainRoute) {
      throw this.#op.usage(`${cut(item.id)} is a connection; move takes steps (connect it anew instead)`);
    }
    if (item.type !== "step") {
      throw this.#op.usage(`${cut(item.id)} is an org unit; move takes steps, and an org unit moves with its step`);
    }
    return item;
  }

  /** refuses a place under or next to the step itself or anything that moves with it */
  #refuseOwnGroup(step: ChainShape, group: StepGroup, hint: StepHint, anchor: ChainShape): void {
    if (!group.has(anchor)) return;
    const [id, to] = [cut(step.id), cut(anchor.id)];
    if (hint === "under") {
      const lies = anchor === step ? "" : `${to} is under ${id}; `;
      const what = `${lies}a step does not go under itself or its own sub-steps`;
      throw this.#op.refusal("cycle", what, "model", { ids: [step.id, anchor.id] });
    }
    if (anchor === step) throw this.#op.usage(`${id} is not placed next to itself`);
    throw this.#op.usage(`${to} moves with ${id} (it lies under it); name a step outside it`);
  }

  #moveStep(step: ChainShape, group: StepGroup, place: HintedPlace): void {
    const op = this.#op;
    const { report, room, connections } = this.#parts;
    const { hint, anchor } = place;
    const line = report.later();
    // the slot of its new place, read before anything changes: a new parent's rake without it
    const was = step.rect;
    const corner = place.corner(step);
    const [dx, dy] = [corner.x - was.x, corner.y - was.y];
    const around = group.rect;
    const box = { ...around, x: around.x + dx, y: around.y + dy };
    room.insideBounds(op, step.id, { box, where: place.words, anchor: anchor.id });

    connections.cutOut(op, step);
    connections.adopt(op, step, hint === "under" ? [anchor] : anchor.parents, `, as ${cut(step.id)} moves`);
    if (place.line !== undefined) room.push(op, place.line, box, group.members);
    room.carry(op, group.members, dx, dy);
    const swept = room.settle(op, group.members, place.words);
    if (step.x === was.x && step.y === was.y) {
      line.say(`put ${cut(step.id)} ${place.words}, where it was`);
    } else {
      line.say(`moved ${cut(step.id)} ${place.words}${swept ? ", further down where it was free" : ""}`);
      for (const m of group.members) if (m !== step) report.drew(`moved ${cut(m.id)} along with ${cut(step.id)}`);
    }

    if (hint === "after") connections.spliceAfter(op, anchor, step);
    else if (hint === "before") connections.spliceBefore(op, anchor, step);
  }

  /** what makes a move needless, in words: the step stands in that relation to the anchor */
  #thereAlready(step: ChainShape, hint: StepHint, anchor: ChainShape): string | undefined {
    const { draft } = this.#parts;
    const [id, to] = [cut(step.id), cut(anchor.id)];
    switch (hint) {
      case "after":
        return draft.between("sequence", anchor, step).length > 0 ? `${id} follows ${to} already` : undefined;
      case "before":
        return draft.between("sequence", step, anchor).length > 0 ? `${id} comes before ${to} already` : undefined;
      case "under":
        return draft.between("hierarchy", anchor, step).length > 0 ? `${id} lies under ${to} already` : undefined;
    }
  }
}
