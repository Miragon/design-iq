/**
 * Shared decision-test wording of the SPA Checks panel (components/
 * decision-checks-panel.tsx) and the DMN widget (mcp-app/dmn-checks.ts) —
 * the derivations and status names both frontends must phrase identically,
 * and the value the panel's scenario field states (scenarioValue).
 * Only the drawing stays per frontend (Tailwind classes + lucide-react vs
 * widget CSS classes + inline Lucide SVG), on the same CI tokens.
 * Framework-free, like lib/todo-view.ts.
 */
import { type DecisionFinding, isUntyped, type RawValue, shortId, valueOfText } from "@designiq/decisions";

/** a test case's state as a screen reader announces it — the status icon's
 *  label in both frontends; `unrun` = stored but never run */
export const CASE_STATUS_LABEL = {
  pass: "Passes",
  fail: "Fails",
  pending: "No expectation yet",
  unrun: "Not run yet",
} as const;
export type CaseStatus = keyof typeof CASE_STATUS_LABEL;

/** the golden-master hint under a case without an expectation */
export const pendingActualLine = (actualValue: unknown): string =>
  `no expectation — currently produces ${JSON.stringify(actualValue)}`;

/** the rules no test case decides (rule ids are "<decision>/<rule>") */
export const uncoveredRulesLine = (rules: string[]): string =>
  `No case decides: ${rules.map((r) => r.split("/").pop()).join(", ")}`;

/**
 * The value the Checks panel's field for a variable of type `typeRef` states
 * with its text `raw`: none for an empty field (the scenario leaves it unset),
 * a number or a boolean for a variable of that type, and for one the model
 * does not type (isUntyped) what valueOfText reads (`100` a number, `01067`
 * and `"80331"` a string). The server reads a string as a string, so the
 * field must say what its text is (review M10).
 */
export function scenarioValue(raw: string, typeRef: string): RawValue | undefined {
  if (raw === "") return undefined;
  if (isUntyped(typeRef)) return valueOfText(raw);
  if (typeRef === "number") {
    const n = Number(raw);
    return Number.isNaN(n) ? raw : n;
  }
  if (typeRef === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
  }
  return raw;
}

/** what a findings badge counts: the errors, else the warnings, else the notes */
export type FindingsLevel = "error" | "warning" | "note";

/**
 * The findings badge of both frontends: the errors, else the warnings, else
 * the notes (an INFO, such as an overlap check that stopped at its bound,
 * is no warning); undefined when there are none, and the decision is sound.
 */
export function findingsTally(
  findings: readonly { severity: "ERROR" | "WARN" | "INFO" }[],
): { level: FindingsLevel; count: number } | undefined {
  const count = (severity: "ERROR" | "WARN" | "INFO"): number => findings.filter((f) => f.severity === severity).length;
  const [errors, warnings, notes] = [count("ERROR"), count("WARN"), count("INFO")];
  if (errors > 0) return { level: "error", count: errors };
  if (warnings > 0) return { level: "warning", count: warnings };
  return notes > 0 ? { level: "note", count: notes } : undefined;
}

/** what a finding says about where it sits: its fields, and its places */
export type FindingAt = Pick<
  DecisionFinding,
  "decision" | "decisionAt" | "rule" | "ruleAt" | "column" | "inputAt" | "outputAt"
>;

/**
 * The decision a finding is about, as its where-line shows it: the id its field
 * holds, else (the analysis leaves an id longer than 40 characters out of its
 * fields) the id at its place among the analysis's `rules`, cut as its message
 * cuts it.
 */
export function findingDecision(f: FindingAt, rules?: readonly { decision: string }[]): string | undefined {
  if (f.decision !== undefined) return f.decision;
  const id = f.decisionAt !== undefined ? rules?.[f.decisionAt]?.decision : undefined;
  return id ? shortId(id) : undefined;
}

/**
 * The column a finding is about: the label or name its field holds, else (one
 * longer than 40 characters, or none) the column by its place, as the
 * validator's line names it ("input 2", "output 1").
 */
export function findingColumn(f: FindingAt): string | undefined {
  if (f.column !== undefined) return f.column;
  if (f.inputAt !== undefined) return `input ${f.inputAt + 1}`;
  return f.outputAt !== undefined ? `output ${f.outputAt + 1}` : undefined;
}

/**
 * Where a finding sits, as the SPA's Checks panel shows it under its message:
 * "decision · rule · column", each as the finding's field holds it. The
 * analysis leaves an id longer than 40 characters out of its fields and names
 * it by its place: such a decision reads cut, from the analysis's `rules`
 * (findingDecision), a rule as its number ("rule 4"), a column by its place
 * (findingColumn).
 */
export function findingWhere(f: FindingAt, rules?: readonly { decision: string }[]): string {
  const rule = f.rule ?? (f.ruleAt !== undefined ? `rule ${f.ruleAt + 1}` : undefined);
  return [findingDecision(f, rules), rule, findingColumn(f)].filter(Boolean).join(" · ");
}
