/**
 * Value Chain's findings (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/value-chain-operations): a `.vc.json` text read with the schema model its canvas opens it
 * with. Everything the schema model refuses is an ERROR `document-unreadable`, a finding per issue,
 * with the issue's own message and its path. A text that is no JSON is one such finding about the
 * whole document. The host words them (designIQ's validator:
 * packages/validator/src/notations/value-chain.ts). It loads the schema model, so it is a module of
 * its own, which neither the SPA nor the published MCP server loads.
 */
import type { ReadingFinding } from "@miragon/modeler-operations";
import { documentIssues } from "@miragon/value-chain-schema-model";

/** the codes of this reading's findings, in the suite's grammar `<subject>-<problem>` */
export const VALUE_CHAIN_FINDING_CODES = ["document-unreadable"] as const;
export type ValueChainFindingCode = (typeof VALUE_CHAIN_FINDING_CODES)[number];

/** a finding on a chain; its path is the offending value's, [] the document itself */
export interface ValueChainFinding extends ReadingFinding {
  readonly code: ValueChainFindingCode;
  readonly path: readonly (string | number)[];
}

/** what the schema model finds in a `.vc.json` text */
export class ValueChainFindings {
  readonly #raw: string;

  constructor(raw: string) {
    this.#raw = raw;
  }

  all(): ValueChainFinding[] {
    let data: unknown;
    try {
      data = JSON.parse(this.#raw);
    } catch {
      // not the parser's words: they quote the file
      return [ValueChainFindings.#unreadable("not valid JSON", [])];
    }
    return documentIssues(data).map((issue) => ValueChainFindings.#unreadable(issue.message, issue.path));
  }

  static #unreadable(message: string, path: ValueChainFinding["path"]): ValueChainFinding {
    return { severity: "ERROR", code: "document-unreadable", message, path };
  }
}
