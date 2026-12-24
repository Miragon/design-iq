/**
 * The change loop's behaviour step (docs/local-designiq-phase-2.md, 3.3 step 3,
 * 4.5 and PR 10): after the gate, a change of a decision asks the host what it
 * does to the decision's stored test cases (ModelEditIo.behaviour). A case the
 * change turns red refuses the edit and its dry run alike (`tests-would-fail`,
 * decision E10 (a)) unless the batch carries an `accept` op for exactly the cases
 * it turns red: an accept for a case that stays as it was is `not-failing`, one
 * for a case the decision does not have `not-found`. The refusal names every case
 * it refuses by number, shows the host's lines and offers the accept op to send,
 * for every case the change turns red, which the caller sends only after the
 * user's yes; nothing here ever writes an expected value. A change that turns
 * more than MAX_ACCEPT cases red offers no op: a person makes it. An accepted
 * case stays red: the report's `tests` lines say so, after the host's. A host
 * that cannot run the cases within its budget says so (`unrun` "budget"), and
 * the change is refused `tests-too-large`, its dry run too, never saved
 * unchecked.
 *
 * `accept` names a case by its name (trimmed) or by its number, 1 for the test
 * file's first case. Names are free text and may repeat: a name two cases share
 * is `ambiguous`, and the op the refusal offers names such a case, and one whose
 * name its line cuts, by its number; every case, once its names make the op
 * longer than OFFER_CAP.
 *
 * Words only: case numbers, names cut as the outline cuts a name, and the host's
 * lines, which name no file text either. A refusal's message stays within
 * REFUSAL_BYTES: the host's lines that do not fit are counted. The step runs
 * inside the attempt, so a case a co-editor's change turns red on a re-applied
 * attempt is a conflict.
 */
import { AppError } from "@designiq/http-kit";
import type { AcceptedCase, ChangeReport } from "@miragon/modeler-operations";
import { cut, joinWords, opAt } from "@miragon/modeler-operations";

import type { Attempt, ModelEditIo } from "./change.ts";
import type { Applied, BehaviourDiff } from "./host-types.ts";

/** the most cases one batch accepts: a change that turns more red is a person's to make, in the modeler */
export const MAX_ACCEPT = 100;
/** a refusal names up to this many of the cases it refuses by number and name, more by number only */
const NAMED = 3;
/** the cases a refusal of a name two cases share lists, then how many more */
const LISTED = 10;
/**
 * A refusal's message stays within this many UTF-8 bytes, so its answer fits a host's answer limit
 * (designIQ local: 4,096 bytes of JSON) with its code and facts: the host's lines that do not fit are
 * counted, from the last one up. Every other part has a bound of its own (at most MAX_ACCEPT numbers,
 * OFFER_CAP), which leaves the lines at least about 1,200 bytes.
 */
export const REFUSAL_BYTES = 3_200;
/** a host's line in a refusal is cut to this many characters */
const LINE_CAP = 400;
/** the longest accept op, in UTF-8 bytes, a refusal offers with names; a longer one names every case by number */
const OFFER_CAP = 800;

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

/**
 * Every number of `numbers` (ascending, each once) in a line: "case 5", "case 5 and 7", "case 1 to 7, 9
 * and 12", three or more in a row as a range; "none" for none
 */
function numberWords(numbers: readonly number[]): string {
  if (numbers.length === 0) return "none";
  const parts: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j]! + 1) j++;
    if (j - i >= 2) {
      parts.push(`${numbers[i]} to ${numbers[j]}`);
      i = j;
    } else parts.push(String(numbers[i]));
  }
  return `case ${joinWords(parts)}`;
}

/** the first LISTED numbers in a line, then how many more */
const someNumbers = (numbers: readonly number[]): string =>
  numbers.length > LISTED
    ? `${numberWords(numbers.slice(0, LISTED))} and ${numbers.length - LISTED} more`
    : numberWords(numbers);

/** the UTF-8 length of `text` */
const bytes = (text: string): number => new TextEncoder().encode(text).length;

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
        `${at}: ${numbers.length} stored test cases are named "${cut(a.case)}" (${someNumbers(numbers)}); name ` +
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

/** the accept op a refusal offers for the cases `red`: by name where `sendable` allows, by number once that is too long */
function offered(cases: readonly string[], red: readonly number[]): { op: "accept"; failing: (string | number)[] } {
  const named = { op: "accept" as const, failing: red.map((n) => sendable(cases, n)) };
  return bytes(JSON.stringify(named)) <= OFFER_CAP ? named : { op: "accept", failing: [...red] };
}

/**
 * A refusal's message: its first line, the host's lines (each cut at LINE_CAP) as many as fit REFUSAL_BYTES
 * in their order, then how many more, and its last line
 */
function message(head: string, lines: readonly string[], tail: string): string {
  const all = lines.map((l) => `- ${cut(l, LINE_CAP)}`);
  let room = REFUSAL_BYTES - bytes(head) - bytes(tail) - 2;
  if (all.reduce((n, l) => n + bytes(l) + 1, 0) <= room) return [head, ...all, tail].join("\n");
  room -= bytes(`- and ${all.length} more lines`) + 1;
  const kept: string[] = [];
  for (const l of all) {
    room -= bytes(l) + 1;
    if (room < 0) break;
    kept.push(l);
  }
  return [head, ...kept, `- and ${all.length - kept.length} more lines`, tail].join("\n");
}

/**
 * The refusal of a change that turns the cases `red` red, of which the batch does not accept `refused`: every
 * refused case by number, the host's lines and the accept op for every case of `red`, in place of the batch's
 * accept ops when it has some (`replacing`)
 */
function wouldFail(
  notation: string,
  diff: BehaviourDiff,
  red: readonly number[],
  refused: readonly number[],
  replacing: boolean,
): AppError {
  const count = refused.length === 1 ? "1 stored test case" : `${refused.length} stored test cases`;
  const listed =
    refused.length <= NAMED ? joinWords(refused.map((n) => caseWords(diff.cases, n))) : numberWords(refused);
  const send = offered(diff.cases, red);
  const stays =
    red.length === 1
      ? "the case stays red until a person updates it"
      : "the cases stay red until a person updates them";
  const how = `send the same operations again ${replacing ? "with their accept ops replaced by" : "with"} ${JSON.stringify(send)}`;
  return refusal(
    `${notation}-edit/tests-would-fail`,
    message(
      `the change would turn ${count} red that the batch does not accept: ${listed}; nothing was written. The ` +
        "decision's tests:",
      diff.lines,
      `Show the user these lines. Only if they say yes, ${how}: ${stays} in the decision modeler. Never change a ` +
        "case's expected value yourself.",
    ),
    422,
    { send },
  );
}

/** the refusal of a change that turns more cases red than one batch accepts: no op to send, a person makes it */
function tooMany(notation: string, diff: BehaviourDiff, red: readonly number[]): AppError {
  return refusal(
    `${notation}-edit/tests-would-fail`,
    message(
      `the change would turn ${red.length} stored test cases red, more than one batch accepts (${MAX_ACCEPT}); ` +
        "nothing was written. The decision's tests:",
      diff.lines,
      "Show the user these lines: a person makes a change that turns this many cases red, in the decision " +
        "modeler, where the cases are updated too. Never change a case's expected value yourself.",
    ),
    422,
    {},
  );
}

/**
 * The refusal of a change the host could not check: running the stored cases on the decision before and after
 * it exceeds the host's budget. Never a save unchecked (E10): a person makes the change in the modeler.
 */
function tooLarge(notation: string, diff: BehaviourDiff): AppError {
  const why = cut(diff.lines.join("; "), LINE_CAP * 2);
  return refusal(
    `${notation}-edit/tests-too-large`,
    `the change was not checked against the decision's stored test cases, so nothing was written: ${why}. A ` +
      "person makes this change in the decision modeler, whose checks run the cases.",
    422,
    {},
  );
}

/** the gate's attempt, checked against the decision's stored test cases (see the header) */
export async function behaviourStep(io: ModelEditIo, request: BehaviourRequest): Promise<Attempt<ChangeReport>> {
  const { notation, path, before, applied } = request;
  const accepted = applied.accepted ?? [];
  // nothing changed and nothing accepted: no case can move, the host is not asked
  if (applied.unchanged && accepted.length === 0) return applied;
  const diff = await io.behaviour?.(path, before, applied.unchanged ? before : applied.text);
  if (diff?.unrun === "budget") throw tooLarge(notation, diff);
  const named = resolved(notation, accepted, diff);
  if (diff === undefined) return applied;

  const red = [...new Set(diff.newlyFailing)].sort((a, b) => a - b);
  if (red.length > MAX_ACCEPT) throw tooMany(notation, diff, red);
  for (const { op, n } of named) {
    if (!red.includes(n)) {
      throw refusal(
        `${notation}-edit/not-failing`,
        `${opAt(op, "accept")}: ${caseWords(diff.cases, n)} does not turn red with this change; accept names ` +
          `exactly the cases the change turns red (${numberWords(red)})`,
        400,
        { op },
      );
    }
  }
  const taken = new Set(named.map((a) => a.n));
  const refused = red.filter((n) => !taken.has(n));
  if (refused.length > 0) throw wouldFail(notation, diff, red, refused, accepted.length > 0);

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
