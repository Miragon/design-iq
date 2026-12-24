/**
 * The schema model's strategic-DDD rules around a batch (docs/local-designiq-phase-2.md,
 * 4.1, E9 (a)): ContextMap.validate before and after, and the findings the batch
 * ADDED, split exactly as the schema model splits them. Every rule it files as an
 * error refuses `rule`, whatever lint says (the canvas never lets a person make
 * one of them); every rule it files as a warning is reported. Both in the
 * engine's own words: the schema model's messages quote labels and teams, so a
 * line names the rule, the relationship's id and its ends' ids only. A finding
 * is the same before and after when its rule, relationship and side are; one
 * without a relationship by its message, one for one.
 */
import {
  type CmDocument,
  ContextMap,
  type Relationship,
  type SemanticFinding,
  type ValidationReport,
} from "@miragon/context-maps-schema-model";

import { EngineRefusal, type RefusalDetails } from "../core/contract.ts";
import { cut, opAt, whole } from "../kit/report.ts";

/** who a finding is the doing of: the op that caused it (apply.ts, MapBatch.rules), and that op's verb */
export interface Attribution {
  op(finding: SemanticFinding): number;
  verb(op: number): string;
  /** whether the batch with `send` in place of op `op` would pass; without it no op is offered instead */
  passes?(send: Record<string, unknown>, op: number): boolean;
}

/** the rules of a map: ContextMap.validate's errors and warnings */
export const rulesOf = (doc: CmDocument): ValidationReport => ContextMap.of(doc).validate();

const identity = (f: SemanticFinding): string =>
  f.relationshipId === undefined
    ? `${f.rule}\u0000\u0000${f.message}`
    : `${f.rule}\u0000${f.relationshipId}\u0000${f.side ?? ""}`;

/** the findings of `after` that `before` did not have, in the order of `after` */
function added(before: readonly SemanticFinding[], after: readonly SemanticFinding[]): SemanticFinding[] {
  const left = new Map<string, number>();
  for (const f of before) left.set(identity(f), (left.get(identity(f)) ?? 0) + 1);
  return after.filter((f) => {
    const n = left.get(identity(f)) ?? 0;
    if (n === 0) return true;
    left.set(identity(f), n - 1);
    return false;
  });
}

const relationshipOf = (doc: CmDocument, id: string | undefined): Relationship | undefined =>
  id === undefined ? undefined : doc.relationships.find((r) => r.id === id);

/** a rule finding in words, with the ids it names and an op that would pass instead */
interface Worded {
  words: string;
  ids: string[];
  send?: Record<string, unknown>;
}

function errorWords(f: SemanticFinding, op: number, doc: CmDocument, attribution: Attribution): Worded {
  const r = relationshipOf(doc, f.relationshipId);
  const id = cut(f.relationshipId ?? "");
  const ids = f.relationshipId === undefined ? [] : [id];
  switch (f.rule) {
    case "unique-ids":
      return { words: "two elements of the map share an id", ids };
    case "one-relationship-per-pair": {
      if (r === undefined) return { words: `${id} relates a pair that already has a relationship`, ids };
      const others = doc.relationships.filter(
        (o) => o !== r && ((o.from === r.from && o.to === r.to) || (o.from === r.to && o.to === r.from)),
      );
      const other = others[0];
      const words = `${cut(r.from)} and ${cut(r.to)} already have ${others.map((o) => cut(o.id)).join(", ")}`;
      // an op to send instead names the other relationship, so only one whose id a line shows whole
      if (other === undefined || !whole(other.id)) return { words, ids: others.map((o) => cut(o.id)) };
      const sameWay = other.from === r.from || other.pattern === r.pattern;
      const send: Record<string, unknown> = {
        op: "set",
        id: other.id,
        set: {
          pattern: r.pattern,
          ...(r.upstreamRoles?.length ? { upstreamRoles: [...r.upstreamRoles] } : {}),
          ...(r.downstreamRoles?.length ? { downstreamRoles: [...r.downstreamRoles] } : {}),
        },
      };
      const offered = sameWay && attribution.passes?.(send, op) === true;
      return { words, ids: others.map((o) => cut(o.id)), ...(offered ? { send } : {}) };
    }
    case "endpoints-on-map":
      return { words: `${id} names a context that is not on the map`, ids };
    case "no-self-relationship":
      return { words: `${id} relates ${cut(r?.from ?? "a context")} to itself`, ids };
    case "upstream-roles":
      return { words: `${id}: an upstream role is OHS or PL`, ids };
    case "downstream-roles":
      return { words: `${id}: a downstream role is ACL or CF`, ids };
    case "symmetric-integrity":
      return { words: `${id}: a ${r?.pattern ?? "symmetric"} relationship carries no OHS, PL, ACL or CF role`, ids };
    case "protect-or-conform":
      return { words: `${id}: ACL and CF together; choose one`, ids };
    case "customer-vs-conformist":
      return { words: `${id}: CF does not apply in a customer-supplier relationship; a customer can negotiate`, ids };
    case "generic-vs-custom-service":
      return {
        words: `${id}: OHS does not apply in a customer-supplier relationship; an open host service serves all alike`,
        ids,
      };
    default:
      return { words: `${id || "the map"}: the Context Map's rules refuse it`, ids };
  }
}

function warningWords(f: SemanticFinding, doc: CmDocument): string {
  const r = relationshipOf(doc, f.relationshipId);
  const id = cut(f.relationshipId ?? "the map");
  switch (f.rule) {
    case "protect-or-cooperate":
      return `${id}: an ACL in a customer-supplier relationship may be unnecessary`;
    case "protect-the-core":
      return (
        `${id}: core domain ${cut(r?.to ?? "")} conforms (CF) to ${cut(r?.from ?? "")}; ` +
        "protect the core with an ACL instead"
      );
    case "shared-kernel-team-coupling":
      return (
        `${id}: a shared kernel across two teams couples them tightly; ` +
        "consider a partnership or an upstream-downstream relationship"
      );
    default:
      return `${id}: the Context Map's rules advise against it`;
  }
}

/**
 * What a batch did to the map's rules: the warning lines it added, or the
 * `rule` refusal of the first error it added (the rest counted).
 */
export function ruleOutcome(before: ValidationReport, after: CmDocument, attribution: Attribution): string[] {
  const report = rulesOf(after);
  const errors = added(before.errors, report.errors);
  if (errors.length > 0) {
    const first = errors[0]!;
    const op = attribution.op(first);
    const { words, ids, send } = errorWords(first, op, after, attribution);
    const more = errors.slice(1).map((f) => f.rule);
    const details: RefusalDetails = { op, rule: first.rule, ids, ...(send ? { send } : {}) };
    throw new EngineRefusal(
      "rule",
      `${opAt(op, attribution.verb(op))}: ${first.rule}: ${words}` +
        `${send ? `; send instead ${JSON.stringify(send)}` : ""}` +
        `${more.length > 0 ? `; and ${more.length} more (${[...new Set(more)].join(", ")})` : ""}`,
      "model",
      details,
    );
  }
  return added(before.warnings, report.warnings).map((f) => `${f.rule}: ${warningWords(f, after)}`);
}
