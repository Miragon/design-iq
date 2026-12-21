/**
 * A reading's finding on a model text (ADR 0011, S1: the reading kit), what a notation's findings
 * module answers before a host words it. Its `code` is the notation's own: a refusal of the whole
 * document has one in the suite's grammar `<subject>-<problem>`, a rule of a schema model keeps
 * that model's rule name. Its `message` is the source's own words, unformatted, and where the
 * finding sits comes as data, so each host builds its own text and rule id from them
 * (designIQ's validator: packages/validator/src/notations/<notation>.ts). Types only, imports
 * nothing.
 */
export interface ReadingFinding {
  /** ERROR: the canvas does not open the model as it is; WARN: it opens it and marks the finding */
  readonly severity: "ERROR" | "WARN";
  readonly code: string;
  /** the source's own words (a schema issue's, a rule's), never formatted by the reading */
  readonly message: string;
  /** a schema issue's location: the JSON path of the offending value, [] the document itself */
  readonly path?: readonly (string | number)[];
}
