/**
 * Context Map's findings (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/context-maps-operations): a `.cm.json` text read with the schema model its canvas opens
 * it with. A refusal of the schema model is a finding per issue, an ERROR `document-unreadable`
 * with the issue's own message and its path; a finding of the strategic-DDD rules is a WARN whose
 * code is the schema model's own rule name (`protect-or-cooperate`, `endpoints-on-map`, ...), with
 * the rule's own message and the relationship it is about. Nothing here words a message: the host
 * does (designIQ's validator: packages/validator/src/notations/context-map.ts). It loads the schema
 * model, so it is a module of its own, which neither the SPA nor the published MCP server loads.
 */
import { ContextMap, parseDocumentText } from "@miragon/context-maps-schema-model";
import type { ReadingFinding } from "@miragon/modeler-operations";

/**
 * the codes this reading gives a finding itself, in the suite's grammar `<subject>-<problem>`; a rule
 *  finding's code is the schema model's rule name
 */
export const CONTEXT_MAP_FINDING_CODES = ["document-unreadable"] as const;
export type ContextMapFindingCode = (typeof CONTEXT_MAP_FINDING_CODES)[number];

/** a Context Map finding; a rule finding names the relationship it is about, when it is about one */
export interface ContextMapFinding extends ReadingFinding {
  readonly relationshipId?: string;
}

/** what the schema model finds in a `.cm.json` text */
export class ContextMapFindings {
  readonly #raw: string;

  constructor(raw: string) {
    this.#raw = raw;
  }

  /**
   * The schema model refuses what the canvas cannot draw (a repeated or
   * reserved id among them), the rest of its strategic-DDD rules are
   * advisory: the canvas opens the map and marks the finding, so a save must
   * not refuse it either.
   */
  all(): ContextMapFinding[] {
    const parsed = parseDocumentText(this.#raw);
    if (!parsed.ok) {
      return (parsed.issues ?? [{ path: [], message: parsed.error }]).map((issue): ContextMapFinding => ({
        severity: "ERROR",
        code: "document-unreadable",
        message: issue.message,
        path: issue.path,
      }));
    }
    const { errors, warnings } = ContextMap.of(parsed.document).validate();
    return [...errors, ...warnings].map((finding): ContextMapFinding => ({
      severity: "WARN",
      code: finding.rule,
      message: finding.message,
      ...(finding.relationshipId === undefined ? {} : { relationshipId: finding.relationshipId }),
    }));
  }
}
