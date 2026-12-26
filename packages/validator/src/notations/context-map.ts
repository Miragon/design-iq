/**
 * Context Map (`.cm.json`): the findings of its reading (ContextMapFindings of @miragon/context-maps-operations,
 * ADR 0011, S1) in the validator's words. A refusal of the schema model its canvas opens it with is an ERROR
 * `context-map/schema` per issue, named by its JSON path; a finding of the strategic-DDD rules is a
 * WARN `context-map/semantics` that names its relationship and ends in its rule. The rule ids stay
 * literals here, where rule-ids.test.ts finds them.
 */
import { type ContextMapFindingCode, ContextMapFindings } from "@miragon/context-maps-operations";

import type { Finding } from "../finding.ts";
import { schemaError } from "../schema.ts";

/** the reading's code of a schema refusal; every other code is a rule's name */
const UNREADABLE: ContextMapFindingCode = "document-unreadable";

export function checkContextMap(raw: string, file: string): Finding[] {
  return new ContextMapFindings(raw).all().map((finding): Finding =>
    finding.code === UNREADABLE
      ? schemaError("context-map/schema", file)({ path: finding.path ?? [], message: finding.message })
      : {
          severity: finding.severity,
          ruleId: "context-map/semantics",
          file,
          message: `${finding.relationshipId === undefined ? "" : `relationship "${finding.relationshipId}": `}${finding.message} (${finding.code})`,
        },
  );
}
