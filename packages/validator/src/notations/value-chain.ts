/**
 * Value Chain (`.vc.json`): the findings of its reading (ValueChainFindings of
 * @miragon/value-chain-operations, ADR 0011, S1) in the validator's words. What the schema model its
 * canvas opens it with refuses is an ERROR `value-chain/schema` per issue, named by its JSON path. The
 * rule id stays a literal here, where rule-ids.test.ts finds it. The package's ./findings loads the
 * schema model and its zod, not the engine: the Live Host runs this module.
 */
import { ValueChainFindings } from "@miragon/value-chain-operations/findings";

import type { Finding } from "../finding.ts";
import { schemaError } from "../schema.ts";

export function checkValueChain(raw: string, file: string): Finding[] {
  return new ValueChainFindings(raw).all().map(schemaError("value-chain/schema", file));
}
