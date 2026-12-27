/**
 * Value Chain (`.vc.json`): the findings of its reading (ValueChainFindings of @designiq/notations,
 * ADR 0011, S1) in the validator's words. What the schema model its canvas opens it with refuses is an
 * ERROR `value-chain/schema` per issue, named by its JSON path. The rule id stays a literal here,
 * where rule-ids.test.ts finds it.
 */
import { ValueChainFindings } from "@designiq/notations/reading/value-chain/findings";

import type { Finding } from "../finding.ts";
import { schemaError } from "../schema.ts";

export function checkValueChain(raw: string, file: string): Finding[] {
  return new ValueChainFindings(raw).all().map(schemaError("value-chain/schema", file));
}
