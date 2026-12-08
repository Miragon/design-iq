/**
 * Which findings a change ADDED. A platform finding names no element and no line
 * (the validator's Finding: rule, message), so a finding after the change is one
 * the document had before when its rule and message are the same, one for one.
 * A message that carries a count keeps its identity while the count does not
 * grow: improving 3 start events to 2 adds no error, 3 to 4 or to 0 does.
 *
 * BPMN's validator inside bpmn-cli (bpmn/validator.ts) keys its findings with
 * countedKey; the gate of the other engines (core/gate.ts) compares with
 * addedFindings, the same identity as bpmn-cli's own comparison of a host
 * validator's findings (one for one, by key or message, and severity).
 */
import type { Finding } from "@miragon/design-iq-validator";

/**
 * A counted finding after the change is the one before when its count stayed,
 * or shrank without reaching the expected one: 3 start events to 2 is the same
 * problem, to 0 (no start at all) or to 4 a new one.
 */
export const sameProblem = (count: number, before: number | undefined): boolean =>
  before !== undefined && (count === before || (count > 1 && count < before));

/** design-iq messages that carry a count: the count changes while the problem stays the same one */
const COUNTED = [
  /^(expected exactly one start event in .+, found )(\d+)$/,
  /^(.+ has )(\d+)( start events)$/,
  /^()(\d+)( activities — .*)$/,
];

/** a counted message's identity without its count, and the count; undefined for a message without one */
export function countedKey(ruleId: string, message: string): { key: string; count: number } | undefined {
  for (const re of COUNTED) {
    const m = re.exec(message);
    if (m) return { key: `${ruleId}:${m[1]}#${m[3] ?? ""}`, count: Number(m[2]) };
  }
  return undefined;
}

/** a finding's identity: its counted key, or its rule and message */
function identity(f: Finding): { id: string; count?: number } {
  const counted = countedKey(f.ruleId, f.message);
  return counted ? { id: `key|${counted.key}`, count: counted.count } : { id: `message|${f.ruleId}|${f.message}` };
}

/**
 * The findings of `after` that `before` did not have, in the order of `after`:
 * each finding before stands for one after of the same severity and identity (a
 * counted one also while its count is the same problem, sameProblem).
 */
export function addedFindings(before: readonly Finding[], after: readonly Finding[]): Finding[] {
  const left = before.map((f) => ({ severity: f.severity, ...identity(f) }));
  return after.filter((f) => {
    const { id, count } = identity(f);
    const index = left.findIndex(
      (b) => b.severity === f.severity && b.id === id && (count === undefined || sameProblem(count, b.count)),
    );
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}
