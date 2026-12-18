/**
 * What every check of the validator returns (validate.ts exports it), the one interface a
 * notation's module checks a model text behind (src/notations/), and the helpers the messages of
 * several checks share.
 */

/** a finding's weight: an ERROR fails the CLI's run (exit code 1), a WARN does not */
export type Severity = "ERROR" | "WARN";
export interface Finding {
  severity: Severity;
  /** stable rule family id, e.g. "bpmn/flow", "dmn/di", "refs/dangling" —
   *  the hook for per-repo severity config (epic #118) */
  ruleId: string;
  /** the file/label the finding is about (checkBpmnXml uses opts.file, else "<bpmn>") */
  file: string;
  message: string;
}

/**
 * A notation's own check of one model text (src/notations/, one module per notation): its
 * findings, each labelled `file`. Pure: no filesystem, no process.exit. What runs before it (the
 * parse baseline of the notation's media kind) and after it (the references of the folder) is
 * check.ts's.
 */
export type NotationCheck = (raw: string, file: string) => Finding[];

/** an exception's message, for a finding */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** an id several findings name is written whole up to this many characters (code points), as the decision analysis does */
const SHOWN_CHARACTERS = 40;

/**
 * `id` as a message that names it next to others writes it: whole up to
 * SHOWN_CHARACTERS, else its first ones and "...". A decision's id of 1,000,000
 * characters, named in each of its 600 rules' findings, made 600 MB of messages
 * from a file of 1.1 MB (issue #576).
 */
export function shown(id: string): string {
  const points = Array.from(id.slice(0, 2 * SHOWN_CHARACTERS + 1));
  return points.length <= SHOWN_CHARACTERS ? id : `${points.slice(0, SHOWN_CHARACTERS).join("")}...`;
}
