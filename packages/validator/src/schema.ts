/**
 * A refusal of a Miragon schema model (src/notations/team-topology.ts, context-map.ts,
 * value-chain.ts) as a finding: an ERROR that names the offending value by its JSON path.
 */
import type { Finding } from "./finding.ts";

/** a schema model's issue location as the canvases print it ("nodes.1.id"),
 *  "(root)" for the document itself */
const issuePath = (path: readonly (string | number)[]): string => path.join(".") || "(root)";

export interface SchemaIssue {
  path: readonly (string | number)[];
  message: string;
}

export const schemaError =
  (ruleId: string, file: string) =>
  (issue: SchemaIssue): Finding => ({
    severity: "ERROR",
    ruleId,
    file,
    message: `${issuePath(issue.path)}: ${issue.message}`,
  });
