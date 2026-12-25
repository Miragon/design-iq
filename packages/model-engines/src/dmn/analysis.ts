/**
 * The decision analysis before and after a change (docs/local-designiq-phase-2.md,
 * 4.5): @designiq/decisions/analyze (the analysis without the simulator, so
 * nothing lands on stdout) on the decision view of the text before and of the
 * text the engine writes. A finding the change ADDED counts: an ERROR refuses
 * the change (`rule`, its code the analysis's), a WARN is reported.
 *
 * The analysis's messages quote cells and ids the outline does not show (a
 * required element's href, a variable); the engine never forwards one. It words
 * each finding again from its code, its decision, rule and column, the cell cut
 * at 120 characters (the outline's slot) and, where the finding names a second
 * element, an id of the file the outline shows, checked against the decision
 * view, never taken from the message unchecked. It finds the decision, the
 * rule, the column and the earlier rule a finding is about by the finding's
 * places in the view (`decisionAt`, `ruleAt`, `inputAt`, `outputAt`,
 * earlierRuleOf): the analysis leaves an id longer than 40 characters out of
 * its fields, and two rules may share an id. A finding without places (one
 * the analysis did not write) it finds by its ids. An overlap's example input
 * (`rules-overlap`) it shows by the ids of the columns that read each of its
 * variables, each value cut at 40 characters. Pure.
 */
import {
  AllowedOutputValues,
  analyzeDecision,
  type DecisionFinding,
  earlierRuleOf,
  numberDigits,
} from "@designiq/decisions/analyze";
import { FEEL_BUDGET, feelSizeWords, feelTokens, isTooLarge, MAX_KEY_UNITS } from "@designiq/decisions/feel-size";
import { type DecisionView, type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { cut } from "@miragon/modeler-operations";

import { feelProblemOf, isFeelTooLarge } from "./cells.ts";

export interface Analysis {
  readonly view: DerivedDecision;
  readonly findings: readonly DecisionFinding[];
}

/** the decision analysis of a DMN text */
export function analysisOf(text: string): Analysis {
  const view = deriveDecision(extractModelGraph("dmn", text)!);
  return { view, findings: analyzeDecision(view).findings };
}

/** a finding the change added, in the engine's words */
export interface AddedFinding {
  readonly finding: DecisionFinding;
  readonly line: string;
  readonly place: FindingPlace;
}

/**
 * The findings of `after` that `before` did not have, one for one, in the
 * engine's words. A finding is the same one when its words are: they name
 * columns by id and cells by their text, so a column's new label or name, which
 * the analysis's own messages quote, makes no finding new. An overlap is the
 * same one when its two rules are: the input that shows it may change with a
 * cell (`same`).
 */
export function addedFindings(before: Analysis, after: Analysis): AddedFinding[] {
  const left = new Map<string, number>();
  const beforeColumns = columnsOf(before);
  before.findings.forEach((f, i) => {
    const key = `${f.severity} ${findingWords(f, before.view, beforeColumns[i]).same}`;
    left.set(key, (left.get(key) ?? 0) + 1);
  });
  const added: AddedFinding[] = [];
  const afterColumns = columnsOf(after);
  after.findings.forEach((f, i) => {
    const { line, place, same } = findingWords(f, after.view, afterColumns[i]);
    const key = `${f.severity} ${same}`;
    const n = left.get(key) ?? 0;
    if (n > 0) left.set(key, n - 1);
    else added.push({ finding: f, line, place });
  });
  return added;
}

/** where a finding sits, in ids the outline shows */
export interface FindingPlace {
  readonly decision?: string;
  readonly rule?: string;
  readonly column?: string;
}

/** a column of a decision table: its kind, its place among the columns of that kind, and its id */
export interface ColumnAt {
  readonly kind: "input" | "output";
  readonly n: number;
  readonly id: string;
}

type RuleView = DecisionView["rules"][number];

/** "-" and "" test nothing: the analysis checks no such input cell */
const isAny = (text: string): boolean => text.trim() === "" || text.trim() === "-";

/** the codes whose finding names a column (DecisionFinding.column) */
const COLUMN_CODES = new Set([
  "input-expression-missing",
  "feel-syntax",
  "feel-exponent",
  "feel-too-long",
  "feel-unchecked",
  "output-empty",
  "output-value-not-allowed",
]);

/**
 * Each output column's allowed values of a decision as the analysis reads them (AllowedOutputValues), once for all
 * its findings: trimmed and compared again for each finding, the 60,000 allowed values of a column took 8 seconds
 * for 4,000 findings before an edit and after it
 */
const allowedOutputs = new WeakMap<DecisionView, (AllowedOutputValues | undefined)[]>();
function allowedOutputsOf(decision: DecisionView, n: number): AllowedOutputValues | undefined {
  const allowed = decision.outputs[n]?.outputValues ?? [];
  if (allowed.length === 0) return undefined;
  let columns = allowedOutputs.get(decision);
  if (columns === undefined) allowedOutputs.set(decision, (columns = []));
  return (columns[n] ??= new AllowedOutputValues(allowed));
}

/**
 * The columns a finding may be about, in the order the analysis checks them
 * (packages/decisions/analyze.ts): its `column` names an input column by its
 * label or its place (`#2`) for the column's expression, an input cell by its
 * label alone (none without one), and an output column and its cells by the
 * output's name or its place. So a label can be an output's name or place too,
 * and two columns can share one: the columns whose name matches are those
 * whose text has the problem the code says, checked as the analysis checks it.
 */
function candidates(f: DecisionFinding, decision: DecisionView, rule: RuleView | undefined): ColumnAt[] {
  const out: ColumnAt[] = [];
  const inputs = (name: (n: number) => string | undefined, has: (n: number) => boolean): void => {
    decision.inputs.forEach((c, n) => {
      if (name(n) === f.column && has(n)) out.push({ kind: "input", n, id: c.id });
    });
  };
  const outputs = (has: (n: number) => boolean): void => {
    decision.outputs.forEach((c, n) => {
      if ((c.name || `#${n + 1}`) === f.column && has(n)) out.push({ kind: "output", n, id: c.id });
    });
  };
  const columnName = (n: number): string => decision.inputs[n]!.label || `#${n + 1}`;
  const cellName = (n: number): string | undefined => decision.inputs[n]!.label || undefined;
  const expression = (n: number): string => decision.inputs[n]!.expression;
  const then = (n: number): string => rule?.then[n] ?? "";
  switch (f.code) {
    case "input-expression-missing":
      inputs(columnName, (n) => expression(n).trim() === "");
      break;
    case "feel-syntax":
    case "feel-exponent":
      if (rule) {
        inputs(cellName, (n) => {
          const cell = rule.when[n] ?? "";
          return !isAny(cell) && feelProblemOf("unary", cell) === f.code;
        });
        outputs((n) => then(n).trim() !== "" && feelProblemOf("expression", then(n)) === f.code);
      } else if (f.column !== undefined) {
        inputs(columnName, (n) => expression(n).trim() !== "" && feelProblemOf("expression", expression(n)) === f.code);
      }
      break;
    case "feel-too-long":
      // a text too large for feelin, or an input whose expression or label is longer than a name the engine binds
      // (weighed, never parsed: a text that is not too large has no such finding)
      if (rule) {
        inputs(cellName, (n) => isFeelTooLarge(rule.when[n] ?? ""));
        outputs((n) => isFeelTooLarge(then(n)));
      } else if (f.column !== undefined) {
        inputs(columnName, (n) => {
          const input = decision.inputs[n]!;
          const long = input.expression.length > MAX_KEY_UNITS || input.label.length > MAX_KEY_UNITS;
          return long || isFeelTooLarge(input.expression);
        });
      }
      break;
    // feel-unchecked: where the bound stopped is no text's own problem, so a finding without places has no column
    case "output-empty":
      if (rule) outputs((n) => then(n).trim() === "");
      break;
    case "output-value-not-allowed":
      if (rule) {
        outputs((n) => {
          const cell = then(n);
          const allowed = allowedOutputsOf(decision, n);
          return (
            cell.trim() !== "" &&
            feelProblemOf("expression", cell) !== "feel-syntax" &&
            allowed !== undefined &&
            !allowed.has(cell)
          );
        });
      }
      break;
  }
  return out;
}

/**
 * Each finding's column, as the analysis means it: the one its place names
 * (`inputAt`, `outputAt`); for a finding without places, the findings of one
 * rule (or of the column expressions) that share a code and a column name take
 * the matching columns in the order the analysis checked them.
 */
function columnsOf(analysis: Analysis): (ColumnAt | undefined)[] {
  const groups = new Map<string, { readonly columns: ColumnAt[]; next: number }>();
  return analysis.findings.map((f) => {
    if (!COLUMN_CODES.has(f.code)) return undefined;
    if (f.decisionAt !== undefined) return placedColumn(f, analysis.view.decisions[f.decisionAt]);
    if (f.decision === undefined) return undefined;
    // a finding without places, by its ids: the only one that needs the view's index
    const index = indexOf(analysis.view);
    const decision = index.decisions.get(f.decision);
    if (decision === undefined) return undefined;
    const rule = f.rule !== undefined ? index.rules.get(f.decision)?.get(f.rule) : undefined;
    const key = JSON.stringify([f.decision, f.rule ?? null, f.code, f.column ?? null]);
    let group = groups.get(key);
    if (group === undefined) groups.set(key, (group = { columns: candidates(f, decision, rule), next: 0 }));
    return group.columns[group.next++];
  });
}

/** the column a finding's place names in `decision` (`inputAt`, `outputAt`) */
function placedColumn(f: DecisionFinding, decision: DecisionView | undefined): ColumnAt | undefined {
  if (decision === undefined) return undefined;
  if (f.inputAt !== undefined) {
    const input = decision.inputs[f.inputAt];
    return input ? { kind: "input", n: f.inputAt, id: input.id } : undefined;
  }
  if (f.outputAt !== undefined) {
    const output = decision.outputs[f.outputAt];
    return output ? { kind: "output", n: f.outputAt, id: output.id } : undefined;
  }
  return undefined;
}

/**
 * The decision and the rule a finding is about: by its places in `view`
 * (`decisionAt`, `ruleAt`), which every finding of the analysis has; else, for
 * a finding the analysis did not write so, by its ids.
 */
function placeOf(f: DecisionFinding, view: DerivedDecision): { decision?: DecisionView; rule?: RuleView } {
  if (f.decisionAt !== undefined) {
    const decision = view.decisions[f.decisionAt];
    const rule = f.ruleAt !== undefined ? decision?.rules[f.ruleAt] : undefined;
    return { ...(decision ? { decision } : {}), ...(rule ? { rule } : {}) };
  }
  const index = indexOf(view);
  const decision = f.decision !== undefined ? index.decisions.get(f.decision) : undefined;
  const rule = f.decision !== undefined && f.rule !== undefined ? index.rules.get(f.decision)?.get(f.rule) : undefined;
  return { ...(decision ? { decision } : {}), ...(rule ? { rule } : {}) };
}

/**
 * The earlier rule a rule finding names: by its place (earlierRuleOf; a
 * message's quotes cannot tell an id that holds a quote apart, and the analysis
 * cuts a long one), else, for a finding the analysis did not write so, an
 * overlap's `earlier` or the first rule id its message quotes other than the
 * finding's own.
 */
function earlierOf(
  f: DecisionFinding,
  view: DerivedDecision,
  decision: DecisionView | undefined,
  isRule: (id: string) => boolean,
): { readonly id: string } | undefined {
  if (f.earlierAt !== undefined) {
    // the view's own rule, whose words cutId keeps; one without an id reads as "an earlier rule"
    return earlierRuleOf(f, view) ? decision?.rules[f.earlierAt] : undefined;
  }
  const id = f.earlier !== undefined && isRule(f.earlier) ? f.earlier : quotedIds(f.message, isRule, f.rule)[0];
  return id ? { id } : undefined;
}

/**
 * An id of the view as a line shows it (cut), worked out once per decision,
 * rule or column: the analysis names a long id by its place, and each finding
 * that names it again would cut it again (300 findings of a rule id of
 * 1,000,000 letters, 4,000 of a column's).
 */
const cutIds = new WeakMap<object, string>();
function cutId(element: { readonly id: string }): string {
  let shown = cutIds.get(element);
  if (shown === undefined) cutIds.set(element, (shown = cut(element.id)));
  return shown;
}

/** a column's id as a line shows it: cut once per column of the view (cutId), however many findings name it */
function columnId(column: ColumnAt, decision: DecisionView | undefined): string {
  const own =
    decision === undefined ? undefined : (column.kind === "input" ? decision.inputs : decision.outputs)[column.n];
  return own !== undefined && own.id === column.id ? cutId(own) : cut(column.id);
}

/** the ids a message quotes that `known` holds, in their order: an id the outline shows, never other text */
function quotedIds(message: string, known: (id: string) => boolean, except?: string): string[] {
  const out: string[] = [];
  for (const m of message.matchAll(/'([^']*)'/g)) {
    const id = m[1]!;
    if (id !== except && known(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * A view's decisions and each decision's rules by id, made the first time a
 * finding needs to look one up by its id (a finding without places, an
 * earlier rule or a required element a message quotes): a finding that carries
 * its places needs none of it, and a Map of ids longer than 16,383 characters,
 * which V8 hashes by their length alone, costs the square of the rules.
 */
interface ViewIndex {
  readonly decisions: ReadonlyMap<string, DecisionView>;
  readonly rules: ReadonlyMap<string, ReadonlyMap<string, RuleView>>;
  readonly inputData: ReadonlySet<string>;
}
const INDEXES = new WeakMap<DerivedDecision, ViewIndex>();
function indexOf(view: DerivedDecision): ViewIndex {
  let index = INDEXES.get(view);
  if (index === undefined) {
    index = {
      decisions: new Map(view.decisions.map((d) => [d.id, d])),
      rules: new Map(view.decisions.map((d) => [d.id, new Map(d.rules.map((r) => [r.id, r]))])),
      inputData: new Set(view.inputData.map((i) => i.id)),
    };
    INDEXES.set(view, index);
  }
  return index;
}

/**
 * A decision's input columns as an overlap's words read them, worked out once
 * per decision: each one's id as a line shows it and the variable its
 * expression names. The analysis's bound counts what a finding holds, but no
 * column's id or expression: 3,000 findings that each cut 7 ids of 200,000
 * letters again took 35 seconds, and an expression that ends in 6,000,000
 * spaces, trimmed again for each of 2,949 findings, 8.
 */
const columnWords = new WeakMap<
  DecisionView,
  { readonly ids: readonly string[]; readonly names: readonly (string | undefined)[] }
>();

/**
 * An overlap's example input in the engine's words: each value by the ids of
 * the columns of `decision` whose expression is its variable (the example
 * holds only variables such a column reads), in their order, as a FEEL literal
 * (a number without an exponent) cut at 40 characters; at most six columns,
 * then how many more.
 */
/** a value's characters an overlap's words show, the rest cut with an ellipsis */
const VALUE_CAP = 40;

/** whitespace other than a space: cut folds it into one */
const OTHER_SPACE = /[^\S ]/;

/** a hex digit: FEEL reads one right after a \u escape as part of it */
const HEX = /[0-9A-Fa-f]/;

/**
 * A string value as a literal that JSON and FEEL both read as the value and
 * that cut changes only in length: a quote, a backslash, a newline, a return
 * and a tab escaped as JSON and FEEL write them; as \u escapes every other
 * control (FEEL knows no \b or \f), each C1 control, whitespace other than a
 * space, a space after a space, a lone surrogate and a hex digit right after
 * such an escape (FEEL reads \u and up to six hex digits as one code point).
 * Cut folds a run of whitespace and turns a control into a space, which showed
 * an input the example is not ("A  B" as "A B"). Only the first VALUE_CAP + 1
 * code points are read: the words show no more (the whole of 16,382 no-break
 * spaces, escaped and cut for each of six columns, took an edit 4.4 seconds).
 */
function stringWords(value: string): string {
  const head = value.slice(0, 2 * VALUE_CAP + 2);
  let literal = '"';
  let afterEscape = false;
  for (let i = 0; i < head.length; i++) {
    const ch = head[i]!;
    const c = head.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < head.length) {
      const next = head.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        literal += head.slice(i, i + 2);
        i++;
        afterEscape = false;
        continue;
      }
    }
    const short =
      ch === '"'
        ? '\\"'
        : ch === "\\"
          ? "\\\\"
          : ch === "\n"
            ? "\\n"
            : ch === "\r"
              ? "\\r"
              : ch === "\t"
                ? "\\t"
                : undefined;
    const escaped: boolean =
      short === undefined &&
      (c < 0x20 ||
        (c >= 0x7f && c <= 0x9f) ||
        (c >= 0xd800 && c <= 0xdfff) ||
        OTHER_SPACE.test(ch) ||
        (ch === " " && head[i - 1] === " ") ||
        (afterEscape && HEX.test(ch)));
    literal += short ?? (escaped ? `\\u${c.toString(16).padStart(4, "0")}` : ch);
    afterEscape = escaped;
  }
  return cut(`${literal}"`, VALUE_CAP);
}

function exampleWords(example: DecisionFinding["example"], decision: DecisionView | undefined): string {
  if (example === undefined || decision === undefined) return "";
  let words = columnWords.get(decision);
  if (words === undefined) {
    words = {
      ids: decision.inputs.map((input) => cut(input.id)),
      // a column reads the variable its expression names, trimmed; FEEL refuses a form feed there, the one character
      // JavaScript's trim takes that it does, so such a column reads null (the analysis reports it as no valid FEEL)
      names: decision.inputs.map((i) => (i.expression.includes("\f") ? undefined : i.expression.trim())),
    };
    columnWords.set(decision, words);
  }
  const { ids, names } = words;
  const shown: string[] = [];
  let columns = 0;
  names.forEach((name, n) => {
    if (name === undefined || !Object.hasOwn(example, name)) return;
    columns++;
    if (shown.length === 6) return;
    const value = example[name]!;
    const literal =
      typeof value === "string"
        ? stringWords(value)
        : // every number as digits, which the cut ends: FEEL reads "1e-121" as 1
          cut(typeof value === "number" ? numberDigits(value) : String(value), VALUE_CAP);
    shown.push(`${ids[n]} ${literal}`);
  });
  if (shown.length === 0) return "";
  const more = columns > 6 ? ` and ${columns - 6} more` : "";
  return ` (${shown.join(", ")}${more})`;
}

/**
 * A finding in the engine's words, and where it sits; `column` is the column
 * it is about (columnsOf), when it names one. `same` is what two findings are
 * the same one by: the line, an overlap's without its example input.
 */
export function findingWords(
  f: DecisionFinding,
  view: DerivedDecision,
  column?: ColumnAt,
): { line: string; place: FindingPlace; same: string } {
  const { decision, rule } = placeOf(f, view);
  const d = decision !== undefined ? cutId(decision) : cut(f.decision ?? "");
  const r = rule !== undefined ? cutId(rule) : cut(f.rule ?? "");
  const c = column ? columnId(column, decision) : "a column";
  const cell = rule && column ? ((column.kind === "input" ? rule.when : rule.then)[column.n] ?? "") : "";
  const where =
    rule && column
      ? `the cell of ${r} in ${c}`
      : column
        ? `the expression of ${c}`
        : rule
          ? `a cell of ${r}`
          : `the literal expression of decision ${d}`;
  const text =
    rule && column ? cell : column ? (decision?.inputs[column.n]?.expression ?? "") : (decision?.expression ?? "");
  const shown = text.trim() === "" ? "" : `: ${cut(text)}`;
  const isRule = (id: string): boolean =>
    decision !== undefined && (indexOf(view).rules.get(decision.id)?.has(id) ?? false);
  const isDrg = (id: string): boolean => indexOf(view).decisions.has(id) || indexOf(view).inputData.has(id);
  let line: string;
  let same: string | undefined;
  switch (f.code) {
    case "no-decisions":
      line = "the file has no decision";
      break;
    case "hit-policy-unknown":
      line = `decision ${d} has no hit policy the evaluation knows, so it falls back to UNIQUE`;
      break;
    case "aggregation-without-collect":
      line = `decision ${d} aggregates under a hit policy other than COLLECT, which ignores the aggregation`;
      break;
    case "no-rules":
      line = `decision ${d} has no rules, so it never produces a result`;
      break;
    case "no-outputs":
      line = `decision ${d} has no output column`;
      break;
    case "output-unnamed":
      line = `decision ${d} has several output columns and not all of them are named, so its results cannot be told apart`;
      break;
    case "input-expression-missing":
      line = `${column ? `input ${c}` : "an input column"} of decision ${d} has no expression, so no rule can match on it`;
      break;
    case "feel-syntax":
      line = `${where} is no FEEL ${rule && column?.kind === "input" ? "unary test" : "expression"}${shown}`;
      break;
    case "feel-exponent":
      line = `${where} writes a number with an exponent, which FEEL does not have${shown}`;
      break;
    // the text is too long to quote: its size in words, the analysis's and the engine's (feelSizeWords)
    case "feel-too-long": {
      const size = feelTokens(text);
      const input = !rule && column?.kind === "input" ? decision?.inputs[column.n] : undefined;
      if (isTooLarge(size) || input === undefined) {
        line = `${where} holds ${feelSizeWords(size)}, so it is not checked`;
      } else {
        // a name the engine binds: the input's expression or its label
        const [what, length] =
          input.expression.length > MAX_KEY_UNITS
            ? ["an expression", input.expression.length]
            : ["a label", input.label.length];
        line = `input ${c} of decision ${d} has ${what} of ${length.toLocaleString("en-US")} characters, over the bound of ${MAX_KEY_UNITS.toLocaleString("en-US")} for a name the engine binds, so the engine does not evaluate the decision`;
      }
      break;
    }
    case "feel-unchecked":
      line = `the FEEL syntax check stopped at ${where}, at the bound of ${FEEL_BUDGET.toLocaleString("en-US")} steps of FEEL the texts of a file share, so it and the texts after it are not checked`;
      // one for the file wherever it stops: an edit that moves the place adds no warning the file did not have
      same = "the FEEL syntax check stopped";
      break;
    case "entry-arity":
      line = `rule ${r} has cells that do not match the columns of decision ${d}`;
      break;
    case "output-empty":
      line = `${where} is empty, so the rule yields null there when it fires`;
      break;
    case "output-value-not-allowed":
      line = `${where} returns ${cut(cell)}, which is not one of the column's allowed values`;
      break;
    case "duplicate-rule": {
      const other = earlierOf(f, view, decision, isRule);
      line = `rule ${r} of decision ${d} tests exactly the same inputs as ${other ? `the earlier ${cutId(other)}` : "an earlier rule"}`;
      break;
    }
    case "rule-shadowed": {
      const other = earlierOf(f, view, decision, isRule);
      const earlier = other ? `the earlier ${cutId(other)}` : "an earlier rule";
      const policy = decision?.hitPolicy ?? "UNIQUE";
      line =
        policy === "UNIQUE" || policy === "ANY"
          ? `rule ${r} of decision ${d} can only fire together with ${earlier}, which matches whenever it does, so every match breaks ${policy}`
          : `rule ${r} of decision ${d} can never fire: ${earlier} matches whenever it does`;
      break;
    }
    case "rules-overlap": {
      const other = earlierOf(f, view, decision, isRule);
      const earlier = other ? `the earlier ${cutId(other)}` : "an earlier rule";
      const policy = decision?.hitPolicy ?? "UNIQUE";
      const why = policy === "ANY" ? "and give different results, so they break ANY" : `so it breaks ${policy}`;
      const both = (input: string): string =>
        `rule ${r} of decision ${d} and ${earlier} both match one input${input}, ${why}`;
      line = both(exampleWords(f.example, decision));
      same = both("");
      break;
    }
    case "requirement-dangling":
      line = `decision ${d} requires an element this file does not have`;
      break;
    case "requirement-unused": {
      const [other] = quotedIds(f.message, isDrg, decision?.id ?? f.decision);
      if (other === undefined) line = `decision ${d} requires an element whose value it never reads`;
      else if (indexOf(view).inputData.has(other)) {
        line = `decision ${d} requires ${cut(other)}, whose variable no column reads`;
      } else line = `decision ${d} requires ${cut(other)}, whose result it never reads`;
      break;
    }
    case "requirement-cycle":
      line = `decision ${d} is part of a cycle of requirements, so none of them can evaluate`;
      break;
    case "decision-without-logic":
      line = `decision ${d} has neither a decision table nor a literal expression`;
      break;
    default:
      line = `decision ${d}: the decision analysis finds a problem`;
  }
  return {
    line: `${line} (${cut(f.code, 40)})`,
    same: `${same ?? line} (${cut(f.code, 40)})`,
    place: {
      ...(decision !== undefined
        ? { decision: decision.id }
        : f.decision !== undefined
          ? { decision: f.decision }
          : {}),
      // a rule without an id is no place of the outline
      ...(rule !== undefined && rule.id !== "" ? { rule: rule.id } : f.rule !== undefined ? { rule: f.rule } : {}),
      ...(column ? { column: column.id } : {}),
    },
  };
}
