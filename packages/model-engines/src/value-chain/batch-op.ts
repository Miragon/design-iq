/** An op of a batch as the engine works on it: its value, and its refusals, each of which points to it. */
import {
  type At,
  cut,
  EngineRefusal,
  joinWords,
  opAt,
  type ParsedOp,
  type RefusalCategory,
  type RefusalDetails,
} from "@miragon/modeler-operations";

import { STEP_HINTS, type StepHint } from "./ops.ts";

/** what a refusal names besides the op: ids, cut in its details as in its words, and an op to send instead */
interface About {
  readonly ids?: readonly string[];
  readonly send?: Record<string, unknown> | undefined;
}

export class BatchOp {
  /** where a line or a refusal points */
  readonly at: At;
  readonly value: Readonly<Record<string, unknown>>;

  constructor({ index, verb, value }: ParsedOp) {
    this.at = { op: index, verb };
    this.value = value;
  }

  /** the op in a line: `op 3 (connect)` */
  get words(): string {
    return opAt(this.at.op, this.at.verb);
  }

  /** the one hint of STEP_HINTS the op places a step by; undefined without one */
  stepHint(): StepHint | undefined {
    const [hint, ...more] = STEP_HINTS.filter((h) => typeof this.value[h] === "string");
    if (more.length > 0) throw this.usage(`one placement hint at most (${joinWords(STEP_HINTS, "or")})`);
    return hint;
  }

  /** a refusal of the op: `what` in words */
  refusal(code: string, what: string, category: RefusalCategory, { ids, send }: About = {}): EngineRefusal {
    const details: RefusalDetails = {
      op: this.at.op,
      ...(ids ? { ids: ids.map((id) => cut(id)) } : {}),
      ...(send ? { send } : {}),
    };
    return new EngineRefusal(code, `${this.words}: ${what}`, category, details);
  }

  /** an op its kind, its target or its hints do not allow */
  usage(what: string): EngineRefusal {
    return this.refusal("usage", what, "usage");
  }
}
