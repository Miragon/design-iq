/**
 * Value Chain (`.vc.json`): the file read with the schema model its canvas opens it with, each
 * issue an ERROR `value-chain/schema`.
 */
import { documentIssues as valueChainIssues } from "@miragon/value-chain-schema-model";

import type { Finding } from "../finding.ts";
import { schemaError } from "../schema.ts";

/** the Value Chain check of a text that is JSON (the baseline's) */
export function checkValueChain(raw: string, file: string): Finding[] {
  return valueChainIssues(JSON.parse(raw)).map(schemaError("value-chain/schema", file));
}
