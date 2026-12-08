/**
 * The change loop's behaviour step (docs/local-designiq-phase-2.md, 3.3 step 3,
 * 4.5 and PR 10): after the gate, a change of a decision asks the host what it
 * does to the decision's stored test cases (ModelEditIo.behaviour). A case the
 * change turns red refuses the edit and its dry run alike (`tests-would-fail`,
 * decision E10 (a)) unless the batch carries an `accept` op for exactly the cases
 * it turns red: an accept for a case that stays as it was is `not-failing`, one
 * for a case the decision does not have `not-found`. The refusal shows the host's
 * lines and the accept op to send, which the caller sends only after the user's
 * yes; nothing here ever writes an expected value. An accepted case stays red:
 * the report's `tests` lines say so, after the host's.
 *
 * `accept` names a case by its name (trimmed) or by its number, 1 for the test
 * file's first case. Names are free text and may repeat: a name two cases share
 * is `ambiguous`, and the op the refusal offers names such a case, and one whose
 * name its line cuts, by its number.
 *
 * Words only: case numbers, names cut as the outline cuts a name, and the host's
 * lines, which name no file text either. The step runs inside the attempt, so a
 * case a co-editor's change turns red on a re-applied attempt is a conflict.
 */
import { AppError } from "@designiq/http-kit";

import { cut, joinWords, opAt } from "../kit/report.ts";
import type { Attempt, ModelEditIo } from "./change.ts";
import type { AcceptedCase, Applied, BehaviourDiff, ChangeReport } from "./contract.ts";

/** the cases a refusal lists by number and name, then how many more */
const LISTED = 10;
/** the host's lines a refusal shows, then how many more */
const LINES = 20;
/** the cases the offered accept op names; more are sent by number without an offered op */
const OFFERED = 50;

export interface BehaviourRequest {
  /** the notation's descriptor id: the refusals' `<notation>-edit` */
  notation: string;
  path: string;
  /** the text the attempt was computed on, LF line endings */
  before: string;
  applied: Applied;
}

const refusal = (code: string, message: string, status: number, details: Record<string, unknown>): AppError =>
  new AppError(code, message, { status, expose: true, details });

/** `case 5 "name"`: a case in a line */
const caseWords = (cases: readonly string[], n: number): string => `case ${n} "${cut(cases[n - 1] ?? "")}"`;

/** "case 5", "case 5 and 7", "case 1, 2 and 9 and 3 more": numbers in a line */
function numberList(numbers: readonly number[]): string {
  if (numbers.length === 0) return "none";
  const shown = numbers.slice(0, LISTED).map(String);
  const more = numbers.length > LISTED ? ` and ${numbers.length - LISTED} more` : "";
  return `case ${more === "" ? joinWords(shown) : shown.join(", ")}${more}`;
}

/** the numbers of the cases named `name`, trimmed as the test file's reader trims a name */
const numbersNamed = (cases: readonly string[], name: string): number[] =>
  cases.flatMap((c, i) => (c.trim() === name.trim() ? [i + 1] : []));

/** each accept entry as a case number; a name no case or two cases have, or a number past the last, is refused */
function resolved(notation: string, accepted: readonly AcceptedCase[], diff: BehaviourDiff | undefined) {
  const out: { op: number; n: number }[] = [];
  for (const a of accepted) {
    const at = opAt(a.op, "accept");
    if (diff === undefined || diff.cases.length === 0) {
      const none =
        diff?.unrun === "unreadable"
          ? "the decision's test file does not read, so no stored test case can be accepted (validate names its line)"
          : "the decision has no stored test cases";
      throw refusal(`${notation}-edit/not-found`, `${at}: ${none}`, 400, { op: a.op });
    }
    if (typeof a.case === "number") {
      if (a.case > diff.cases.length) {
        throw refusal(
          `${notation}-edit/not-found`,
          `${at}: no stored test case has the number ${a.case}; the decision has ${diff.cases.length}`,
          400,
          { op: a.op },
        );
      }
      out.push({ op: a.op, n: a.case });
      continue;
    }
    const numbers = numbersNamed(diff.cases, a.case);
    if (numbers.length === 0) {
      throw refusal(`${notation}-edit/not-found`, `${at}: no stored test case is named "${cut(a.case)}"`, 400, {
        op: a.op,
      });
    }
    if (numbers.length > 1) {
      throw refusal(
        `${notation}-edit/ambiguous`,
        `${at}: ${numbers.length} stored test cases are named "${cut(a.case)}" (${numberList(numbers)}); name ` +
          "each by its number (1 is the test file's first case)",
        400,
        { op: a.op },
      );
    }
    out.push({ op: a.op, n: numbers[0]! });
  }
  return out;
}

/** how the offered accept op names case `n`: its name when it is the only case so named and its line shows it whole */
function sendable(cases: readonly string[], n: number): string | number {
  const name = cases[n - 1]?.trim() ?? "";
  return name !== "" && cut(name) === name && numbersNamed(cases, name).length === 1 ? name : n;
}

/** the refusal of a change that turns cases red the batch does not accept */
function wouldFail(notation: string, diff: BehaviourDiff, red: readonly number[]): AppError {
  const count = red.length === 1 ? "1 stored test case" : `${red.length} stored test cases`;
  const listed = red.slice(0, LISTED).map((n) => caseWords(diff.cases, n));
  const more = red.length > LISTED ? ` and ${red.length - LISTED} more` : "";
  const lines = diff.lines.slice(0, LINES).map((l) => `- ${l}`);
  if (diff.lines.length > LINES) lines.push(`- and ${diff.lines.length - LINES} more lines`);
  const send = red.length <= OFFERED ? { op: "accept", failing: red.map((n) => sendable(diff.cases, n)) } : undefined;
  const stays =
    red.length === 1
      ? "the case stays red until a person updates it"
      : "the cases stay red until a person updates them";
  const how = send
    ? `send the same operations again with ${JSON.stringify(send)}`
    : `send the same operations again with an accept op that names these ${red.length} cases by number (1 is ` +
      "the test file's first case)";
  return refusal(
    `${notation}-edit/tests-would-fail`,
    [
      `the change would turn ${count} red that the batch does not accept: ${listed.join(", ")}${more}; nothing was ` +
        "written. The decision's tests:",
      ...lines,
      `Show the user these lines. Only if they say yes, ${how}: ${stays} in the decision modeler. Never change a ` +
        "case's expected value yourself.",
    ].join("\n"),
    422,
    send ? { send } : {},
  );
}

/** the gate's attempt, checked against the decision's stored test cases (see the header) */
export async function behaviourStep(io: ModelEditIo, request: BehaviourRequest): Promise<Attempt<ChangeReport>> {
  const { notation, path, before, applied } = request;
  const accepted = applied.accepted ?? [];
  // nothing changed and nothing accepted: no case can move, the host is not asked
  if (applied.unchanged && accepted.length === 0) return applied;
  const diff = await io.behaviour?.(path, before, applied.unchanged ? before : applied.text);
  const named = resolved(notation, accepted, diff);
  if (diff === undefined) return applied;

  const red = new Set(diff.newlyFailing);
  for (const { op, n } of named) {
    if (!red.has(n)) {
      throw refusal(
        `${notation}-edit/not-failing`,
        `${opAt(op, "accept")}: ${caseWords(diff.cases, n)} does not turn red with this change; accept names ` +
          `exactly the cases the change turns red (${numberList([...red].sort((a, b) => a - b))})`,
        400,
        { op },
      );
    }
  }
  const taken = new Set(named.map((a) => a.n));
  const refused = [...red].filter((n) => !taken.has(n)).sort((a, b) => a - b);
  if (refused.length > 0) throw wouldFail(notation, diff, refused);

  const stays = [...taken]
    .sort((a, b) => a - b)
    .map(
      (n) =>
        `${caseWords(diff.cases, n)} stays red, as accepted: the decision gate reports it as decision/test-failed ` +
        "until a person updates the case in the decision modeler",
    );
  const tests = [...diff.lines, ...stays];
  return tests.length > 0 ? { ...applied, report: { ...applied.report, tests } } : applied;
}
