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
 * view, never taken from the message unchecked. Pure.
 */
import { analyzeDecision, type DecisionFinding } from "@designiq/decisions/analyze";
import { type DecisionView, type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { cut } from "../kit/report.ts";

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
 * the analysis's own messages quote, makes no finding new.
 */
export function addedFindings(before: Analysis, after: Analysis): AddedFinding[] {
  const left = new Map<string, number>();
  for (const f of before.findings) {
    const key = `${f.severity} ${findingWords(f, before.view).line}`;
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  const added: AddedFinding[] = [];
  for (const f of after.findings) {
    const { line, place } = findingWords(f, after.view);
    const key = `${f.severity} ${line}`;
    const n = left.get(key) ?? 0;
    if (n > 0) left.set(key, n - 1);
    else added.push({ finding: f, line, place });
  }
  return added;
}

/** where a finding sits, in ids the outline shows */
export interface FindingPlace {
  readonly decision?: string;
  readonly rule?: string;
  readonly column?: string;
}

/** a column the analysis names by its label, its name or `#n` */
function columnOf(
  decision: DecisionView,
  name: string | undefined,
  kinds: readonly ("input" | "output")[],
): { kind: "input" | "output"; n: number; id: string } | undefined {
  if (name === undefined) return undefined;
  const place = /^#(\d+)$/.exec(name);
  for (const kind of kinds) {
    const columns = kind === "input" ? decision.inputs : decision.outputs;
    const n = columns.findIndex(
      (c) => (kind === "input" ? (c as { label: string }).label : (c as { name: string }).name) === name,
    );
    if (n !== -1) return { kind, n, id: columns[n]!.id };
  }
  if (place) {
    const n = Number(place[1]) - 1;
    for (const kind of kinds) {
      const columns = kind === "input" ? decision.inputs : decision.outputs;
      if (columns[n]) return { kind, n, id: columns[n]!.id };
    }
  }
  return undefined;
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

type RuleView = DecisionView["rules"][number];

/** a view's decisions and each decision's rules by id: a finding looks its places up in constant time */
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

/** a finding in the engine's words, and where it sits */
export function findingWords(f: DecisionFinding, view: DerivedDecision): { line: string; place: FindingPlace } {
  const index = indexOf(view);
  const decision = f.decision !== undefined ? index.decisions.get(f.decision) : undefined;
  const rules = f.decision !== undefined ? index.rules.get(f.decision) : undefined;
  const d = cut(f.decision ?? "");
  const rule = f.rule !== undefined ? rules?.get(f.rule) : undefined;
  const r = cut(f.rule ?? "");
  const kinds: ("input" | "output")[] =
    f.code === "output-empty" || f.code === "output-value-not-allowed"
      ? ["output"]
      : f.code === "input-expression-missing" || f.rule === undefined
        ? ["input"]
        : ["input", "output"];
  const column = decision ? columnOf(decision, f.column, kinds) : undefined;
  const c = column ? cut(column.id) : "a column";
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
  const isRule = (id: string): boolean => rules?.has(id) ?? false;
  const isDrg = (id: string): boolean => index.decisions.has(id) || index.inputData.has(id);
  let line: string;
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
      const [other] = quotedIds(f.message, isRule, f.rule);
      line = `rule ${r} of decision ${d} tests exactly the same inputs as ${other ? `the earlier ${cut(other)}` : "an earlier rule"}`;
      break;
    }
    case "rule-shadowed": {
      const [other] = quotedIds(f.message, isRule, f.rule);
      const earlier = other ? `the earlier ${cut(other)}` : "an earlier rule";
      const policy = decision?.hitPolicy ?? "UNIQUE";
      line =
        policy === "UNIQUE" || policy === "ANY"
          ? `rule ${r} of decision ${d} can only fire together with ${earlier}, which matches whenever it does, so every match breaks ${policy}`
          : `rule ${r} of decision ${d} can never fire: ${earlier} matches whenever it does`;
      break;
    }
    case "requirement-dangling":
      line = `decision ${d} requires an element this file does not have`;
      break;
    case "requirement-unused": {
      const [other] = quotedIds(f.message, isDrg, f.decision);
      if (other === undefined) line = `decision ${d} requires an element whose value it never reads`;
      else if (index.inputData.has(other)) {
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
    place: {
      ...(f.decision !== undefined ? { decision: f.decision } : {}),
      ...(f.rule !== undefined ? { rule: f.rule } : {}),
      ...(column ? { column: column.id } : {}),
    },
  };
}
