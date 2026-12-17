/**
 * Context Map (`.cm.json`): the file parsed with the schema model its canvas opens it with, a
 * refusal an ERROR `context-map/schema`, the strategic-DDD rules WARNs `context-map/semantics`.
 */
import {
  parseDocumentText as parseContextMap,
  validateDocument as contextMapRules,
} from "@miragon/context-maps-schema-model";

import type { Finding } from "../finding.ts";
import { schemaError } from "../schema.ts";

/**
 * The schema model refuses what the canvas cannot draw (a repeated or
 * reserved id among them), the rest of its strategic-DDD rules are
 * advisory: the canvas opens the map and marks the finding, so a save must
 * not refuse it either.
 */
export function checkContextMap(raw: string, file: string): Finding[] {
  const parsed = parseContextMap(raw);
  if (!parsed.ok) {
    return (parsed.issues ?? [{ path: [], message: parsed.error }]).map(schemaError("context-map/schema", file));
  }
  const { errors, warnings } = contextMapRules(parsed.document);
  return [...errors, ...warnings].map((finding): Finding => ({
    severity: "WARN",
    ruleId: "context-map/semantics",
    file,
    message: `${finding.relationshipId === undefined ? "" : `relationship "${finding.relationshipId}": `}${finding.message} (${finding.rule})`,
  }));
}
