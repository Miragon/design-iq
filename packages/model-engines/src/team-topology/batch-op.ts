/** An op of a batch as the engine works on it: its value, its hint and its refusals, each of which points to it. */
import { type At, type EngineRefusal, joinWords, type ParsedOp } from "@miragon/modeler-operations";

import { OpRefusals } from "./op-refusals.ts";
import { type Hint, HINTS } from "./ops.ts";
import type { OpSkeleton } from "./requests.ts";

export class BatchOp extends OpRefusals {
  /** where a line or a refusal points */
  readonly at: At;
  readonly value: Readonly<Record<string, unknown>>;

  constructor({ index, verb, value }: ParsedOp) {
    const at = { op: index, verb };
    super(at);
    this.at = at;
    this.value = value;
  }

  /** an op its kind, its target or its hints do not allow */
  usage(what: string, ids?: readonly string[]): EngineRefusal {
    return this.refusal("usage", what, "usage", ids ? { ids } : {});
  }

  /** the one placement hint of the op, undefined without one */
  hint(): Hint | undefined {
    const [hint, ...more] = HINTS.filter((h) => typeof this.value[h] === "string");
    if (more.length > 0) throw this.usage(`one placement hint at most (${joinWords(HINTS, "or")})`);
    return hint;
  }

  /** the op without its hint, which a `no-room` refusal offers with another side */
  withoutHint(): OpSkeleton {
    const isHint = (key: string): boolean => (HINTS as readonly string[]).includes(key);
    return Object.fromEntries(Object.entries(this.value).filter(([key]) => !isHint(key)));
  }
}
