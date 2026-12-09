/**
 * Shared decision-test wording of the SPA Checks panel (components/
 * decision-checks-panel.tsx) and the DMN widget (mcp-app/dmn-checks.ts) —
 * the derivations and status names both frontends must phrase identically,
 * and the value the panel's scenario field states (scenarioValue).
 * Only the drawing stays per frontend (Tailwind classes + lucide-react vs
 * widget CSS classes + inline Lucide SVG), on the same CI tokens.
 * Framework-free, like lib/todo-view.ts.
 */
import { isUntyped, type RawValue, valueOfText } from "@designiq/decisions";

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
