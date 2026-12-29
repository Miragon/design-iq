/** The refusals of an op of a batch: each starts with the op and hands on which one it is. */
import {
  type At,
  cut,
  EngineRefusal,
  opAt,
  type RefusalCategory,
  type RefusalDetails,
} from "@miragon/modeler-operations";

/** what a refusal names besides the op: ids, cut in its details as in its words, and an op to send instead */
interface About {
  readonly ids?: readonly string[];
  readonly send?: Readonly<Record<string, unknown>> | undefined;
}

export class OpRefusals {
  readonly #at: At | undefined;

  /** `at`: undefined for what no op asked for (an element the batch added that the placement places by its kind) */
  constructor(at: At | undefined) {
    this.#at = at;
  }

  /** where a line of the op points: `op 3 (connect): `, or nothing without an op */
  get where(): string {
    return this.#at === undefined ? "" : `${opAt(this.#at.op, this.#at.verb)}: `;
  }

  /** a refusal of the op: `what` in words */
  refusal(code: string, what: string, category: RefusalCategory, { ids, send }: About = {}): EngineRefusal {
    const details: RefusalDetails = {
      ...(this.#at ? { op: this.#at.op } : {}),
      ...(ids ? { ids: ids.map((id) => cut(id)) } : {}),
      ...(send ? { send } : {}),
    };
    return new EngineRefusal(code, `${this.where}${what}`, category, details);
  }
}
