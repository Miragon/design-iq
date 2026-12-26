/**
 * The schema model's strategic-DDD rules around a batch (docs/local-designiq-phase-2.md,
 * 4.1, E9 (a)): ContextMap.validate before and after, and the findings the batch
 * ADDED, split exactly as the schema model splits them. Every rule it files as an
 * error refuses `rule`, whatever lint says (the canvas never lets a person make
 * one of them); every rule it files as a warning is reported. Both in the
 * engine's own words (rule-words.ts). A finding is the same before and after when
 * its rule, relationship and side are; one without a relationship by its message,
 * one for one.
 */
import {
  type CmDocument,
  ContextMap,
  type SemanticFinding,
  type ValidationReport,
} from "@miragon/context-maps-schema-model";
import { EngineRefusal, opAt, type RefusalDetails } from "@miragon/modeler-operations";

import { RuleWords } from "./rule-words.ts";

/** who a finding is the doing of: the op that caused it (apply.ts, MapBatch.rules), and that op's verb */
export interface Attribution {
  op(finding: SemanticFinding): number;
  verb(op: number): string;
  /** whether the batch with `send` in place of op `op` would pass; without it no op is offered instead */
  passes?(send: Record<string, unknown>, op: number): boolean;
}

/** what the rules find on a map as it stands when this is made: its errors and warnings */
export class MapRules {
  readonly #report: ValidationReport;

  constructor(doc: CmDocument) {
    this.#report = ContextMap.of(doc).validate();
  }

  /**
   * What a batch that left `after` did to the map's rules: the warning lines it
   * added, or the `rule` refusal of the first error it added (the rest counted).
   */
  outcome(after: CmDocument, attribution: Attribution): string[] {
    const { errors, warnings } = new MapRules(after).#report;
    const words = new RuleWords(after);
    const [first, ...more] = MapRules.#added(this.#report.errors, errors);
    if (first !== undefined) throw MapRules.#refusal(first, more, words, attribution);
    return MapRules.#added(this.#report.warnings, warnings).map((f) => `${f.rule}: ${words.warning(f)}`);
  }

  static #refusal(
    first: SemanticFinding,
    more: readonly SemanticFinding[],
    inWords: RuleWords,
    attribution: Attribution,
  ): EngineRefusal {
    const op = attribution.op(first);
    const { words, ids, send: instead } = inWords.error(first);
    const send = instead !== undefined && attribution.passes?.(instead, op) === true ? instead : undefined;
    const details: RefusalDetails = { op, rule: first.rule, ids: [...ids], ...(send ? { send } : {}) };
    const others = [...new Set(more.map((f) => f.rule))].join(", ");
    return new EngineRefusal(
      "rule",
      `${opAt(op, attribution.verb(op))}: ${first.rule}: ${words}` +
        `${send ? `; send instead ${JSON.stringify(send)}` : ""}` +
        `${more.length > 0 ? `; and ${more.length} more (${others})` : ""}`,
      "model",
      details,
    );
  }

  /** the findings of `after` that `before` did not have, in the order of `after` */
  static #added(before: readonly SemanticFinding[], after: readonly SemanticFinding[]): SemanticFinding[] {
    const left = new Map<string, number>();
    for (const f of before) left.set(MapRules.#identity(f), (left.get(MapRules.#identity(f)) ?? 0) + 1);
    return after.filter((f) => {
      const n = left.get(MapRules.#identity(f)) ?? 0;
      if (n === 0) return true;
      left.set(MapRules.#identity(f), n - 1);
      return false;
    });
  }

  static #identity(f: SemanticFinding): string {
    return f.relationshipId === undefined
      ? `${f.rule}\u0000\u0000${f.message}`
      : `${f.rule}\u0000${f.relationshipId}\u0000${f.side ?? ""}`;
  }
}
