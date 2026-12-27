/** An op of a batch as the engine works on it: its value, and its refusals, each of which points to it. */
import {
  type At,
  cut,
  EngineRefusal,
  opAt,
  type ParsedOp,
  type RefusalCategory,
  type RefusalDetails,
} from "@miragon/modeler-operations";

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

  /** a refusal of the op: `what` in words */
  refusal(code: string, what: string, category: RefusalCategory, { ids, send }: About = {}): EngineRefusal {
    const { op, verb } = this.at;
    const details: RefusalDetails = {
      op,
      ...(ids ? { ids: ids.map((id) => cut(id)) } : {}),
      ...(send ? { send } : {}),
    };
    return new EngineRefusal(code, `${opAt(op, verb)}: ${what}`, category, details);
  }

  /** an op its kind, its target or its place does not allow */
  usage(what: string, ...ids: string[]): EngineRefusal {
    return this.refusal("usage", what, "usage", ids.length > 0 ? { ids } : {});
  }

  /** the op without its placement `hints`: a no-room refusal completes it with another side */
  without(hints: readonly string[]): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.value).filter(([k]) => !hints.includes(k)));
  }
}
