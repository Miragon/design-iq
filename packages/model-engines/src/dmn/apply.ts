/**
 * A batch of DMN operations on a read file (docs/local-designiq-phase-2.md, 4.5
 * and PR 9b): rules and columns added, set, moved and removed, a decision's
 * hit policy, aggregation, name, variable and literal expression, an input
 * data's or a knowledge source's name, the file's title. Every op reports in
 * lines of the ids the DMN outline shows (decisions, input data, knowledge
 * sources, columns, rules), cut as it cuts them, kind words, names and a cell cut
 * at 120 characters; never the id of an entry, an expression, the decision
 * table, a requirement or the diagram. A move names only the rules or columns
 * whose place it changed; one that leaves the order as it was changes nothing
 * and says so in a note.
 *
 * What an op touched is recorded: after the batch, the cell checks (cells.ts)
 * run on what the batch touched, against the same checks of the table as it
 * was, so a problem the file had stays the file's and a problem a later op of
 * the batch fixes is none; a new one is refused in the words of the op that
 * caused it. Each op costs time in the size of what it names and of its table,
 * never in the square of it.
 */
import { FEEL_BUDGET } from "@designiq/decisions/feel-size";

import { EngineRefusal, isEngineRefusal } from "../core/contract.ts";
import { type AddressSpace, type Named, resolve } from "../kit/address.ts";
import type { ParsedOp } from "../kit/ops.ts";
import { cut, idList, joinWords, opAt, quoted } from "../kit/report.ts";
import {
  type CellCode,
  type CellProblem,
  cellRefusal,
  CHECKS_STOPPED,
  type DecisionTableElement,
  FeelChecks,
  literalProblems,
  newLiteralProblem,
  tableProblems,
} from "./cells.ts";
import {
  decisionReads,
  type DrgKind,
  lowerCamel,
  ReaderIndex,
  requiredProperty,
  type Requirement,
  REQUIREMENT_LISTS,
  REQUIREMENT_TYPES,
  type RequirementKind,
  requirementKind,
  requirementsHeldBy,
  requirementsOf,
  variableOf,
} from "./drd.ts";
import { isVariableName, renameVariable } from "./feel.ts";
import { cellId, columnId, columnPartId, drgId, logicId, requirementId, ruleId } from "./ids.ts";
import { ADD_KEYS, type AddKind, CATALOG, HINTS, SET_KEYS, UNSET_KEYS } from "./ops.ts";
import { type DrdChanges, ends } from "./place.ts";
import type {
  AssociationElement,
  DecisionElement,
  DecisionRule,
  DecisionServiceElement,
  DecisionTable,
  DefinitionsElement,
  FeelElement,
  HrefElement,
  InputClause,
  KnowledgeSourceElement,
  Moddle,
  ModdleElement,
  OutputClause,
  RequirementElement,
  VariableElement,
} from "./read.ts";

/** what a batch did, in lines, and the ids it declares */
export interface BatchResult {
  created: string[];
  changed: string[];
  removed: string[];
  /** the engine's own warnings: a requirement removed that a column still reads */
  warnings: string[];
  notes: string[];
  aliases: Record<string, string>;
  ids: { created: string[]; changed: string[]; removed: string[] };
}

type Kind = "decision" | "inputData" | "knowledgeSource" | "businessKnowledgeModel" | "input" | "output" | "rule";

/** an element an op may name: one the outline shows */
interface Entry extends Named {
  readonly kind: Kind;
  readonly el: ModdleElement;
  /** a column's or a rule's decision */
  readonly decision?: DecisionElement;
}

/** what an op changed of a column: every cell (a column added), its expression, type, allowed values or name */
type Aspect = "added" | "expression" | "typeRef" | "allowedValues" | "name";

/** what one op touched: the cell checks look there, and a new problem is the op's whose kind of change causes it */
interface Touch {
  readonly op: number;
  readonly verb: string;
  readonly decision: string;
  /** the rules the op added, every cell of them */
  readonly rules: Set<string>;
  /** the columns the op changed, by id, with what of each */
  readonly columns: Map<string, Set<Aspect>>;
  /** `rule column`: one cell */
  readonly cells: Set<string>;
  hitPolicy: boolean;
  literal: boolean;
}

/** what of a column causes a cell problem of each code (cells.ts): the cells a new column writes, its type, its allowed values */
const CELL_CAUSES: Readonly<Record<CellCode, readonly Aspect[]>> = {
  "feel-syntax": ["added"],
  "feel-too-long": ["added"],
  "cell-type": ["added", "typeRef"],
  "value-not-allowed": ["added", "allowedValues"],
  arity: ["added"],
  "hit-policy": ["added", "allowedValues"],
};
/** what of a column causes a problem of its own text (its expression, its allowed values) */
const COLUMN_CAUSES: readonly Aspect[] = ["added", "expression", "allowedValues"];
/** what of a column causes a decision analysis finding on one of its cells, by the finding's code */
const FINDING_CELL_CAUSES: Readonly<Record<string, readonly Aspect[]>> = {
  "feel-syntax": ["added"],
  "feel-exponent": ["added"],
  "feel-too-long": ["added"],
  "output-empty": ["added"],
  "output-value-not-allowed": ["added", "allowedValues"],
};
/** what of a column causes a decision analysis finding on the column itself (its expression) */
const FINDING_COLUMN_CAUSES: readonly Aspect[] = ["added", "expression"];

/** the moddle types of the DRG elements an op may name */
const DRG_KINDS: Readonly<Record<string, Kind>> = {
  "dmn:Decision": "decision",
  "dmn:InputData": "inputData",
  "dmn:KnowledgeSource": "knowledgeSource",
  "dmn:BusinessKnowledgeModel": "businessKnowledgeModel",
};

/** how a line names a kind of element */
const KIND_WORDS: Readonly<Record<Kind, string>> = {
  decision: "decision",
  inputData: "inputData",
  knowledgeSource: "knowledgeSource",
  businessKnowledgeModel: "businessKnowledgeModel",
  input: "input",
  output: "output",
  rule: "rule",
};
/** how a refusal names a kind of element, with its article */
const KIND_NOUNS: Readonly<Record<Kind, string>> = {
  decision: "a decision",
  inputData: "an input data",
  knowledgeSource: "a knowledge source",
  businessKnowledgeModel: "a business knowledge model",
  input: "an input column",
  output: "an output column",
  rule: "a rule",
};

/** an input cell that tests nothing */
const isAny = (text: string | undefined): boolean => (text ?? "").trim() === "" || (text ?? "").trim() === "-";
/** a cell as the outline shows it */
const cellWords = (text: string | undefined): string => ((text ?? "").trim() === "" ? "-" : cut(text ?? ""));
/** a variable's name as the outline shows it */
const variableWords = (name: string): string => cut(name, 60);
const isTable = (logic: unknown): logic is DecisionTable =>
  (logic as ModdleElement | undefined)?.$type === "dmn:DecisionTable";
const isLiteral = (logic: unknown): logic is FeelElement =>
  (logic as ModdleElement | undefined)?.$type === "dmn:LiteralExpression";
const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** how many ids a note names before it counts the rest */
const FEW = 3;

/** a table's FEEL texts as they are: the cell checks' view of the table before the batch */
function snapshotOf(table: DecisionTable): DecisionTableElement {
  const text = (e: FeelElement | undefined) => (e ? { text: e.text } : undefined);
  return {
    ...(table.hitPolicy !== undefined ? { hitPolicy: table.hitPolicy } : {}),
    ...(table.aggregation !== undefined ? { aggregation: table.aggregation } : {}),
    input: (table.input ?? []).map((c) => ({
      id: c.id,
      label: c.label,
      inputExpression: c.inputExpression
        ? { text: c.inputExpression.text, typeRef: c.inputExpression.typeRef }
        : undefined,
      inputValues: text(c.inputValues),
    })),
    output: (table.output ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      label: c.label,
      typeRef: c.typeRef,
      outputValues: text(c.outputValues),
    })),
    rule: (table.rule ?? []).map((r) => ({
      id: r.id,
      inputEntry: (r.inputEntry ?? []).map((e) => ({ text: e.text })),
      outputEntry: (r.outputEntry ?? []).map((e) => ({ text: e.text })),
    })),
  };
}

/** how many requirements the file's DRG elements hold, of every kind and href, and whether one has no id */
function requirementCount(root: DefinitionsElement): { count: number; idless: boolean } {
  let count = 0;
  let idless = false;
  for (const el of root.drgElement ?? []) {
    for (const list of Object.values(REQUIREMENT_LISTS)) {
      for (const r of ((el as unknown as Record<string, unknown>)[list] ?? []) as RequirementElement[]) {
        count++;
        if (!r.id) idless = true;
      }
    }
  }
  return { count, idless };
}

/** the problems of one code and words, then of each id in turn: how many end here, and the ones that go on */
interface ProblemNode {
  n: number;
  next?: Map<string, ProblemNode>;
}

/**
 * Problems counted by their identity (code, words and ids): the same problem
 * before and after the batch is the file's, not the batch's. Filed by the code
 * and the words, then by each id in turn, an id a key of its own: a key that
 * joined the ids made every problem copy each id whole (4,000 problems of an
 * output column whose id has 100,000 letters, 4.1 s), and a list of the
 * problems of the same words compared each with the others (the words cut an
 * id, so 27,000 rules whose ids share 150 letters, 15 s).
 */
class ProblemCount {
  readonly #byWords = new Map<string, ProblemNode>();

  #node(p: CellProblem, make: boolean): ProblemNode | undefined {
    const words = `${p.code}\u0000${p.what}`;
    let node: ProblemNode | undefined = this.#byWords.get(words);
    if (node === undefined) {
      if (!make) return undefined;
      this.#byWords.set(words, (node = { n: 0 }));
    }
    for (const id of p.ids) {
      let next: ProblemNode | undefined = node.next?.get(id);
      if (next === undefined) {
        if (!make) return undefined;
        (node.next ??= new Map()).set(id, (next = { n: 0 }));
      }
      node = next;
    }
    return node;
  }

  add(p: CellProblem): void {
    this.#node(p, true)!.n++;
  }

  /** whether `p` is one counted, at least once */
  has(p: CellProblem): boolean {
    return (this.#node(p, false)?.n ?? 0) > 0;
  }

  /** whether `p` is one counted and not yet taken, taking it */
  take(p: CellProblem): boolean {
    const node = this.#node(p, false);
    if (node === undefined || node.n === 0) return false;
    node.n--;
    return true;
  }
}

/**
 * The DRG elements by the names FEEL reads them by: each element's variable's
 * name and its own name. Knowledge sources hold neither. A batch makes it the
 * first time an op looks a name up and keeps it as ops add, rename and remove
 * elements, so filing an element and looking a name up cost time in the
 * elements of that name, never in the file (a new element's free variable was
 * a scan of the file per name tried: one add to a file of 20,000 taken names
 * took 16 seconds). The elements of a name are a set: filing one costs the
 * same wherever it stands in the file, and the first of them in the file's
 * order is looked for only where a refusal names it.
 */
class NameIndex {
  readonly #byName = new Map<string, Set<ModdleElement>>();
  readonly #place: (el: ModdleElement) => number;
  /** per base of a new variable, the first name not known to be taken (1: the base itself); a name freed lowers it */
  readonly #next = new Map<string, number>();

  constructor(elements: readonly ModdleElement[], place: (el: ModdleElement) => number) {
    this.#place = place;
    for (const el of elements) this.add(el);
  }

  /** the names an element is read by: its variable's and its own, once each */
  static #namesOf(el: ModdleElement): string[] {
    if (el.$type === "dmn:KnowledgeSource") return [];
    const variable = (el as DecisionElement).variable?.name;
    const names = typeof variable === "string" ? [variable] : [];
    if (typeof el.name === "string" && el.name !== variable) names.push(el.name);
    return names;
  }

  /** files `el` under its names */
  add(el: ModdleElement): void {
    for (const name of NameIndex.#namesOf(el)) {
      let holders = this.#byName.get(name);
      if (holders === undefined) this.#byName.set(name, (holders = new Set()));
      holders.add(el);
    }
  }

  /** takes `el` out under the names it has now: before an op renames it, or as it is removed */
  drop(el: ModdleElement): void {
    for (const name of NameIndex.#namesOf(el)) {
      const holders = this.#byName.get(name);
      if (holders?.delete(el) !== true) continue;
      if (holders.size === 0) this.#byName.delete(name);
      this.#freed(name);
    }
  }

  /**
   * `name` may be free again: each base whose numbered names hold it (the
   * base itself, or the base and a number from 2 on, written without a
   * leading zero) starts its next search there, not past it. A number of
   * more than 15 digits is no number a search reached.
   */
  #freed(name: string): void {
    if (this.#next.size === 0) return;
    this.#lower(name, 1);
    let digits = name.length;
    while (digits > 0 && name.length - digits < 15 && isDigit(name.charCodeAt(digits - 1))) digits--;
    for (let at = digits; at < name.length; at++) {
      if (name[at] === "0") continue;
      const n = Number(name.slice(at));
      if (n >= 2) this.#lower(name.slice(0, at), n);
    }
  }

  #lower(base: string, n: number): void {
    const next = this.#next.get(base);
    if (next !== undefined && next > n) this.#next.set(base, n);
  }

  /** whether an element `accept` takes is read by `name` */
  #holds(name: string, accept: (el: ModdleElement) => boolean): boolean {
    for (const el of this.#byName.get(name) ?? []) if (accept(el)) return true;
    return false;
  }

  /** the first element of the file read by `name` that `accept` takes */
  first(name: string, accept: (el: ModdleElement) => boolean): ModdleElement | undefined {
    let first: ModdleElement | undefined;
    for (const el of this.#byName.get(name) ?? []) {
      if (accept(el) && (first === undefined || this.#place(el) < this.#place(first))) first = el;
    }
    return first;
  }

  /**
   * The first of `base`, `base2`, `base3`, ... that no element `accept` takes
   * is read by. Each base remembers where its last answer was found, so a
   * batch of adds of one name tries each name once; a name an op frees
   * (drop) sends the bases whose names hold it back to that name.
   */
  free(base: string, accept: (el: ModdleElement) => boolean): string {
    for (let n = this.#next.get(base) ?? 1; ; n++) {
      const name = n === 1 ? base : `${base}${n}`;
      if (this.#holds(name, accept)) continue;
      this.#next.set(base, n);
      return name;
    }
  }
}

/** whether a UTF-16 code is one of the digits 0 to 9 */
const isDigit = (code: number): boolean => code >= 48 && code <= 57;

/**
 * The decisions whose information requirements point at an href (by their
 * requiredInput or requiredDecision), with how many of their requirements do:
 * the decisions whose cells a rename of the element of that href rewrites. A
 * batch makes it with the first rename and keeps it as ops connect, disconnect
 * and remove, so a rename costs time in the decisions that require the
 * element, never in the file (a scan of every decision and of its
 * requirements per rename: renaming each of 20,000 decisions took 275 s).
 */
class RequirerIndex {
  readonly #byHref = new Map<string, Map<ModdleElement, number>>();

  constructor(elements: readonly ModdleElement[]) {
    for (const el of elements) {
      if (el.$type !== "dmn:Decision") continue;
      for (const r of (el as DecisionElement).informationRequirement ?? []) this.add(el, r);
    }
  }

  /** the hrefs a requirement points at, once each */
  static #hrefsOf(r: RequirementElement): string[] {
    const input = r.requiredInput?.href;
    const decision = r.requiredDecision?.href;
    if (input === undefined) return decision === undefined ? [] : [decision];
    return decision === undefined || decision === input ? [input] : [input, decision];
  }

  /** `decision` holds the information requirement `r` */
  add(decision: ModdleElement, r: RequirementElement): void {
    for (const href of RequirerIndex.#hrefsOf(r)) {
      let holders = this.#byHref.get(href);
      if (holders === undefined) this.#byHref.set(href, (holders = new Map()));
      holders.set(decision, (holders.get(decision) ?? 0) + 1);
    }
  }

  /** `decision` no longer holds the information requirement `r` */
  remove(decision: ModdleElement, r: RequirementElement): void {
    for (const href of RequirerIndex.#hrefsOf(r)) {
      const holders = this.#byHref.get(href);
      const n = holders?.get(decision);
      if (n === undefined) continue;
      if (n > 1) holders!.set(decision, n - 1);
      else holders!.delete(decision);
      if (holders!.size === 0) this.#byHref.delete(href);
    }
  }

  /** `decision` left the file: it requires nothing any more */
  drop(decision: ModdleElement): void {
    for (const r of (decision as DecisionElement).informationRequirement ?? []) {
      for (const href of RequirerIndex.#hrefsOf(r)) this.#byHref.get(href)?.delete(decision);
    }
  }

  /** the decisions that hold an information requirement on `href`, in no order */
  holders(href: string): ModdleElement[] {
    return [...(this.#byHref.get(href)?.keys() ?? [])];
  }
}

/** the order of a holder's requirement lists (requirementsHeldBy reads them in it): a kind's place among them */
const KIND_ORDER = Object.fromEntries(Object.keys(REQUIREMENT_LISTS).map((kind, n) => [kind, n])) as Readonly<
  Record<RequirementKind, number>
>;

export class DmnBatch {
  readonly out: BatchResult = {
    created: [],
    changed: [],
    removed: [],
    warnings: [],
    notes: [],
    aliases: {},
    ids: { created: [], changed: [], removed: [] },
  };
  /** whether an op changed what the decision analysis reads: a title alone does not */
  analysed = false;
  /** what the ops changed of the requirements diagram: the drawing pass (place.ts) draws and erases it */
  readonly drd: DrdChanges = { added: [], linked: [], unlinked: [], erased: [] };
  /** whether an op added or removed a requirement: ids of requirements without one shift (see `fallbackIds`) */
  requirementsChanged = false;
  private readonly index = new Map<string, Entry>();
  private readonly aliases = new Map<string, string>();
  private readonly touches: Touch[] = [];
  /** each touch by its op and decision, and a decision's touches by its id: a lookup, never a walk of every touch */
  private readonly touchAt = new Map<string, Touch>();
  private readonly touchesOf = new Map<string, Touch[]>();
  /** the ids `out.ids.changed` holds */
  private readonly changedIds = new Set<string>();
  /** each DRG element's place in the file: the order of the requirements on an element */
  private readonly places = new Map<ModdleElement, number>();
  /**
   * What a connect, a disconnect and a remove read, made when one first needs
   * it and kept with the batch (an op costs time in the requirements of the
   * elements it names, never in all of the file's or of a holder's): the
   * requirements by the element each requires and the element that holds it
   * (each holder's in the file's order), the associations by the element each
   * joins, and the decisions that read a variable (made again after an op that
   * adds or changes FEEL).
   */
  private sources: Map<string, Map<ModdleElement, Requirement[]>> | undefined;
  private associationIndex: Map<string, AssociationElement[]> | undefined;
  /** the associations the batch removed */
  private readonly goneAssociations = new Set<ModdleElement>();
  private readers: ReaderIndex | undefined;
  private services: DecisionServiceElement[] | undefined;
  /** the DRG elements by the names FEEL reads them by: made when an op first looks a name up, kept with the batch */
  private nameIndex: NameIndex | undefined;
  /** the decisions that require each element, by its href (RequirerIndex): made with the first rename */
  private requirerIndex: RequirerIndex | undefined;
  /**
   * The requirements the ops took out, by the element that holds them: its
   * lists drop them at once when an op reads them or the batch ends, so taking
   * many out of one holder filters its lists once, not once per requirement.
   */
  private readonly unlinked = new Map<ModdleElement, Set<RequirementElement>>();
  /**
   * The rules removes took out, by table: the table's list drops them at
   * once, when an op reads it (settleRules) or the batch ends, so removing
   * many rules of one table, one op each or mixed with other ids, filters its
   * list once, not once per rule or op.
   */
  private readonly goneRules = new Map<DecisionTable, Set<DecisionRule>>();
  /** each table as it was before the first op that touched it, by decision id */
  private readonly before = new Map<string, DecisionTableElement>();
  /** each literal expression as it was before the first op that set it, by decision id */
  private readonly literalsBefore = new Map<string, string>();
  /**
   * The FEEL the batch parses, each text once, within the steps of FEEL one batch may take: the cell checks before
   * the batch and after it, a rename's texts, the reads of a variable a disconnect or a remove looks for
   */
  private readonly feel = new FeelChecks();

  private readonly root: DefinitionsElement;
  /** every id of the file: a new id takes none of them */
  private readonly taken: Set<string>;
  private readonly moddle: Moddle;

  /** how many requirements the file held before the batch, and whether one of them had no id */
  private readonly requirementsBefore: number;
  private readonly idlessBefore: boolean;

  constructor(root: DefinitionsElement, taken: Set<string>, moddle: Moddle) {
    this.root = root;
    this.taken = taken;
    this.moddle = moddle;
    const before = requirementCount(root);
    this.requirementsBefore = before.count;
    this.idlessBefore = before.idless;
    for (const [i, el] of (root.drgElement ?? []).entries()) this.places.set(el, i);
    for (const el of root.drgElement ?? []) {
      const kind = DRG_KINDS[el.$type];
      if (kind === undefined || !el.id) continue;
      this.index.set(el.id, { id: el.id, name: el.name, kind, el });
      if (kind !== "decision") continue;
      const decision = el as DecisionElement;
      const table = decision.decisionLogic;
      if (!isTable(table)) continue;
      for (const c of table.input ?? [])
        if (c.id) this.index.set(c.id, { id: c.id, name: c.label, kind: "input", el: c, decision });
      for (const c of table.output ?? []) {
        if (c.id) this.index.set(c.id, { id: c.id, name: c.label ?? c.name, kind: "output", el: c, decision });
      }
      for (const r of table.rule ?? []) if (r.id) this.index.set(r.id, { id: r.id, kind: "rule", el: r, decision });
    }
  }

  // ── references ────────────────────────────────────────────────────────────

  private space(
    filter?: (e: Entry) => boolean,
    what = "decision, input data, knowledge source, column or rule",
  ): AddressSpace<Entry> {
    const index = this.index;
    return {
      byId: (id) => {
        const e = index.get(id);
        return e && (!filter || filter(e)) ? e : undefined;
      },
      all: function* () {
        for (const e of index.values()) if (!filter || filter(e)) yield e;
      },
      aliases: this.aliases,
      what,
      newIds: CATALOG.ids,
      // an id of another kind than the filter takes, or one an earlier op removed
      held: (id) => this.taken.has(id) || this.out.ids.removed.includes(id),
    };
  }

  /** the element `ref` names, its resolution's note kept */
  private find(ref: string, op: ParsedOp, filter?: (e: Entry) => boolean, what?: string): Entry {
    const { element, note } = resolve(ref, { op: op.index, verb: op.verb }, this.space(filter, what));
    if (note !== undefined) this.out.notes.push(note);
    return element;
  }

  /** the refusal that `key` of an op names one element twice: a slip of the caller, never a second move, remove or cell */
  private twice(op: ParsedOp, key: string, entry: Entry): EngineRefusal {
    return this.usage(op, `${cut(entry.id)} is named twice in ${key}`, [entry.id]);
  }

  /**
   * The refusal when `refs` name one element twice, by id, alias or name; a
   * reference that does not resolve is left to the op, which refuses it in
   * its turn (or passes it over, under ifExists).
   */
  private onceEach(op: ParsedOp, refs: readonly string[], key: string): void {
    const seen = new Set<ModdleElement>();
    for (const ref of refs) {
      let entry: Entry;
      try {
        entry = resolve(ref, { op: op.index, verb: op.verb }, this.space()).element;
      } catch {
        continue;
      }
      if (seen.has(entry.el)) throw this.twice(op, key, entry);
      seen.add(entry.el);
    }
  }

  private usage(op: ParsedOp, what: string, ids: string[] = []): EngineRefusal {
    return new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${what}`, "usage", {
      op: op.index,
      ...(ids.length > 0 ? { ids: ids.map((id) => cut(id)) } : {}),
    });
  }

  private model(code: string, op: ParsedOp, what: string, ids: string[]): EngineRefusal {
    return new EngineRefusal(code, `${opAt(op.index, op.verb)}: ${what}`, "model", {
      op: op.index,
      ids: ids.map((id) => cut(id)),
    });
  }

  /** the decision's table, or the refusal that it has none */
  private tableOf(decision: DecisionElement, op: ParsedOp): DecisionTable {
    const table = decision.decisionLogic;
    if (!isTable(table)) {
      throw this.usage(
        op,
        `decision ${cut(decision.id ?? "")} has no decision table; rules and columns go into a decision table`,
        [decision.id ?? ""],
      );
    }
    return table;
  }

  /** the touch record of `op` on `decision`, made once */
  private touch(op: ParsedOp, decision: DecisionElement): Touch {
    const id = decision.id ?? "";
    const t = this.touchOn(op, id);
    const table = decision.decisionLogic;
    if (isTable(table) && !this.before.has(id)) this.before.set(id, snapshotOf(table));
    if (isLiteral(table) && !this.literalsBefore.has(id)) this.literalsBefore.set(id, table.text ?? "");
    this.analysed = true;
    return t;
  }

  /** the touch record of `op` on the element `id`, made once */
  private touchOn(op: ParsedOp, id: string): Touch {
    const key = `${op.index}\u0000${id}`;
    let t = this.touchAt.get(key);
    if (t === undefined) {
      t = {
        op: op.index,
        verb: op.verb,
        decision: id,
        rules: new Set(),
        columns: new Map(),
        cells: new Set(),
        hitPolicy: false,
        literal: false,
      };
      this.touches.push(t);
      this.touchAt.set(key, t);
      let mine = this.touchesOf.get(id);
      if (mine === undefined) this.touchesOf.set(id, (mine = []));
      mine.push(t);
    }
    return t;
  }

  /** declares the element `id` changed, once */
  private markChanged(id: string | undefined): void {
    if (!id || this.changedIds.has(id)) return;
    this.changedIds.add(id);
    this.out.ids.changed.push(id);
  }

  /** records that `op` changed `aspect` of the column `id` of `decision` */
  private touchColumn(op: ParsedOp, decision: DecisionElement, id: string, aspect: Aspect): void {
    const columns = this.touch(op, decision).columns;
    let aspects = columns.get(id);
    if (aspects === undefined) columns.set(id, (aspects = new Set()));
    aspects.add(aspect);
  }

  private changed(line: string, id: string | undefined): void {
    this.out.changed.push(line);
    this.markChanged(id);
  }

  private alias(as: unknown, id: string): void {
    if (typeof as !== "string") return;
    this.aliases.set(as, id);
    this.out.aliases[as] = id;
  }

  /** the one placement hint an op gives, if any */
  private placeOf(
    op: ParsedOp,
  ): { hint: "before" | "after"; ref: string } | { hint: "at"; end: "first" | "last" } | undefined {
    const given = HINTS.filter((h) => op.value[h] !== undefined);
    if (given.length > 1) throw this.usage(op, `name one place: ${joinWords([...HINTS], "or")}`);
    const hint = given[0];
    if (hint === undefined) return undefined;
    if (hint === "at") return { hint, end: op.value.at as "first" | "last" };
    return { hint, ref: op.value[hint] as string };
  }

  /** where in `list` (without the elements that move) they go: before or after a neighbour, or at an end */
  private indexAt<T>(
    list: readonly T[],
    place: ReturnType<DmnBatch["placeOf"]>,
    neighbour: (ref: string) => T,
  ): number {
    if (place === undefined || (place.hint === "at" && place.end === "last")) return list.length;
    if (place.hint === "at") return 0;
    const n = list.indexOf(neighbour(place.ref));
    return place.hint === "before" ? n : n + 1;
  }

  // ── the ops ───────────────────────────────────────────────────────────────

  apply(ops: readonly ParsedOp[]): void {
    try {
      this.applyEach(ops);
    } finally {
      this.dropRules();
      this.dropUnlinked();
    }
  }

  private applyEach(ops: readonly ParsedOp[]): void {
    for (const op of ops) {
      // an add or a set may write FEEL: the decisions that read a variable are looked up anew
      if (op.verb === "add" || op.verb === "set") this.readers = undefined;
      switch (op.verb) {
        case "add":
          this.add(op);
          break;
        case "set":
          this.set(op);
          break;
        case "move":
          this.move(op);
          break;
        case "remove":
          this.remove(op);
          break;
        case "title":
          this.title(op);
          break;
        case "connect":
          this.connect(op);
          break;
        case "disconnect":
          this.disconnect(op);
          break;
      }
    }
  }

  /** the decision an add goes into: named, a neighbour's, or the file's only decision table */
  private decisionFor(op: ParsedOp): DecisionElement {
    const v = op.value;
    if (typeof v.decision === "string") {
      const entry = this.find(v.decision, op, (e) => e.kind === "decision", "decision");
      return entry.el as DecisionElement;
    }
    const neighbour = (v.before ?? v.after) as string | undefined;
    if (neighbour !== undefined) {
      const entry = this.find(neighbour, op);
      if (entry.decision) return entry.decision;
    }
    const tables = [...this.index.values()].filter(
      (e) => e.kind === "decision" && isTable((e.el as DecisionElement).decisionLogic),
    );
    if (tables.length === 1) return tables[0]!.el as DecisionElement;
    if (tables.length === 0) throw this.usage(op, "the file has no decision table");
    throw this.usage(
      op,
      `name the decision (decision); candidates: ${idList(tables.map((e) => e.id))}`,
      tables.map((e) => e.id),
    );
  }

  /** a neighbour of the same kind in the same decision */
  private neighbour(op: ParsedOp, ref: string, kind: Kind, decision: DecisionElement): Entry {
    const entry = this.find(ref, op);
    if (entry.kind !== kind || entry.decision !== decision) {
      throw this.usage(
        op,
        `${cut(ref)} is no ${kind === "rule" ? "rule" : `${kind} column`} of decision ${cut(decision.id ?? "")}, so nothing goes next to it`,
        [entry.id],
      );
    }
    return entry;
  }

  /** an explicit id, checked to be free */
  private freeExplicit(op: ParsedOp, id: string): string {
    if (this.taken.has(id)) {
      throw new EngineRefusal(
        "exists",
        `${opAt(op.index, op.verb)}: ${cut(id)} is taken; give another id or none`,
        "usage",
        {
          op: op.index,
          ids: [cut(id)],
        },
      );
    }
    return id;
  }

  private take(id: string): string {
    this.taken.add(id);
    return id;
  }

  private readonly isTaken = (id: string): boolean => this.taken.has(id);

  private add(op: ParsedOp): void {
    const v = op.value;
    const kind = v.kind as AddKind;
    const allowed = ADD_KEYS[kind];
    const foreign = Object.keys(v).filter((k) => k !== "op" && k !== "kind" && !allowed.includes(k));
    if (foreign.length > 0) {
      throw this.usage(
        op,
        `${KIND_NOUNS[kind]} takes ${joinWords([...allowed], "and")}, not ${joinWords(
          foreign.map((k) => cut(k, 40)),
          "or",
        )}`,
      );
    }
    if (kind === "decision" || kind === "inputData" || kind === "knowledgeSource") return this.addDrg(op, kind);
    if (kind === "input" && (v.label === undefined || v.expression === undefined)) {
      throw this.usage(op, "an input column needs label and expression");
    }
    if (kind === "output" && v.name === undefined) throw this.usage(op, "an output column needs a name");
    const place = this.placeOf(op);
    const decision = this.decisionFor(op);
    const table = this.tableOf(decision, op);
    if (kind === "rule") this.addRule(op, decision, table, place);
    else this.addColumn(op, kind, decision, table, place);
  }

  /** a column of the decision's `kind` columns that `ref` names, for a cell */
  private column(op: ParsedOp, ref: string, kind: "input" | "output", decision: DecisionElement): Entry {
    const what = `${kind} column of decision ${cut(decision.id ?? "")}`;
    return this.find(ref, op, (e) => e.kind === kind && e.decision === decision, what);
  }

  private addRule(
    op: ParsedOp,
    decision: DecisionElement,
    table: DecisionTable,
    place: ReturnType<DmnBatch["placeOf"]>,
  ): void {
    const v = op.value;
    const d = decision.id ?? "";
    this.settleRules(table);
    const rules = (table.rule ??= []);
    const inputs = table.input ?? [];
    const outputs = table.output ?? [];
    const when = new Map<InputClause, string>();
    for (const [ref, text] of Object.entries((v.when ?? {}) as Record<string, string>)) {
      const column = this.column(op, ref, "input", decision);
      if (when.has(column.el as InputClause)) throw this.twice(op, "when", column);
      when.set(column.el as InputClause, text);
    }
    const then = new Map<OutputClause, string>();
    for (const [ref, text] of Object.entries((v.then ?? {}) as Record<string, string>)) {
      const column = this.column(op, ref, "output", decision);
      if (then.has(column.el as OutputClause)) throw this.twice(op, "then", column);
      then.set(column.el as OutputClause, text);
    }
    const at = this.indexAt(rules, place, (ref) => this.neighbour(op, ref, "rule", decision).el as DecisionRule);
    const annotation = typeof v.annotation === "string" && v.annotation.trim() !== "" ? v.annotation : undefined;
    const id = this.take(typeof v.id === "string" ? this.freeExplicit(op, v.id) : ruleId(annotation, d, this.isTaken));
    const t = this.touch(op, decision);
    const rule = this.moddle.create<DecisionRule>("dmn:DecisionRule", {
      id,
      ...(annotation !== undefined ? { description: annotation } : {}),
      inputEntry: inputs.map((c, n) =>
        this.moddle.create<FeelElement>("dmn:UnaryTests", {
          id: this.take(cellId("input", id, c.id ?? String(n + 1), this.isTaken)),
          text: when.get(c) ?? "-",
        }),
      ),
      outputEntry: outputs.map((c, n) =>
        this.moddle.create<FeelElement>("dmn:LiteralExpression", {
          id: this.take(cellId("output", id, c.id ?? String(n + 1), this.isTaken)),
          text: then.get(c) ?? "",
        }),
      ),
    });
    rules.splice(at, 0, rule);
    this.index.set(id, { id, kind: "rule", el: rule, decision });
    t.rules.add(id);
    this.alias(v.as, id);
    this.out.created.push(`rule ${cut(id)} of decision ${cut(d)}, row ${at + 1} of ${rules.length}`);
    this.out.ids.created.push(id);
  }

  private addColumn(
    op: ParsedOp,
    kind: "input" | "output",
    decision: DecisionElement,
    table: DecisionTable,
    place: ReturnType<DmnBatch["placeOf"]>,
  ): void {
    const v = op.value;
    const d = decision.id ?? "";
    this.settleRules(table);
    this.wholeRules(op, table, kind, decision, "the new column's cells could not be told apart from the others");
    const words = (kind === "input" ? v.label : v.name) as string;
    const id = this.take(typeof v.id === "string" ? this.freeExplicit(op, v.id) : columnId(kind, words, this.isTaken));
    this.touchColumn(op, decision, id, "added");
    const rules = table.rule ?? [];
    let at: number;
    let count: number;
    let column: InputClause | OutputClause;
    if (kind === "input") {
      const columns = (table.input ??= []);
      at = this.indexAt(columns, place, (ref) => this.neighbour(op, ref, "input", decision).el as InputClause);
      column = this.moddle.create<InputClause>("dmn:InputClause", {
        id,
        label: v.label as string,
        inputExpression: this.moddle.create<FeelElement>("dmn:LiteralExpression", {
          id: this.take(columnPartId("InputExpression_", id, this.isTaken)),
          ...(typeof v.typeRef === "string" ? { typeRef: v.typeRef } : {}),
          text: v.expression as string,
        }),
        ...(typeof v.allowedValues === "string"
          ? {
              inputValues: this.moddle.create<FeelElement>("dmn:UnaryTests", {
                id: this.take(columnPartId("InputValues_", id, this.isTaken)),
                text: v.allowedValues,
              }),
            }
          : {}),
      });
      columns.splice(at, 0, column as InputClause);
      count = columns.length;
      for (const rule of rules) {
        const entry = this.moddle.create<FeelElement>("dmn:UnaryTests", {
          id: this.take(cellId("input", rule.id ?? "rule", id, this.isTaken)),
          text: "-",
        });
        (rule.inputEntry ??= []).splice(at, 0, entry);
      }
    } else {
      const columns = (table.output ??= []);
      at = this.indexAt(columns, place, (ref) => this.neighbour(op, ref, "output", decision).el as OutputClause);
      column = this.moddle.create<OutputClause>("dmn:OutputClause", {
        id,
        name: v.name as string,
        ...(typeof v.label === "string" ? { label: v.label } : {}),
        ...(typeof v.typeRef === "string" ? { typeRef: v.typeRef } : {}),
        ...(typeof v.allowedValues === "string"
          ? {
              outputValues: this.moddle.create<FeelElement>("dmn:UnaryTests", {
                id: this.take(columnPartId("OutputValues_", id, this.isTaken)),
                text: v.allowedValues,
              }),
            }
          : {}),
      });
      columns.splice(at, 0, column as OutputClause);
      count = columns.length;
      for (const rule of rules) {
        const entry = this.moddle.create<FeelElement>("dmn:LiteralExpression", {
          id: this.take(cellId("output", rule.id ?? "rule", id, this.isTaken)),
          text: typeof v.fill === "string" ? v.fill : "",
        });
        (rule.outputEntry ??= []).splice(at, 0, entry);
      }
    }
    const name = kind === "input" ? (column as InputClause).label : (column as OutputClause).name;
    this.index.set(id, {
      id,
      name: kind === "input" ? name : ((column as OutputClause).label ?? name),
      kind,
      el: column,
      decision,
    });
    this.alias(v.as, id);
    this.out.created.push(
      `${kind} ${cut(id)} ${quoted(name ?? "")} of decision ${cut(d)}, column ${at + 1} of ${count}`,
    );
    this.out.ids.created.push(id);
  }

  private set(op: ParsedOp): void {
    const v = op.value;
    const entry = this.find(v.id as string, op);
    const set = (v.set ?? {}) as Record<string, unknown>;
    const unset = (v.unset ?? []) as string[];
    const keys = SET_KEYS[entry.kind] ?? [];
    const unsetKeys = UNSET_KEYS[entry.kind] ?? [];
    const wrong = [
      ...Object.keys(set).filter((k) => !keys.includes(k)),
      ...unset.filter((k) => !unsetKeys.includes(k)),
    ];
    if (wrong.length > 0) {
      const takes = `${KIND_NOUNS[entry.kind]} takes ${joinWords([...keys], "and")}${unsetKeys.length > 0 ? `; unset ${joinWords([...unsetKeys], "and")}` : ""}`;
      throw this.usage(
        op,
        `${takes}, not ${joinWords(
          wrong.map((k) => cut(k, 40)),
          "or",
        )}`,
        [entry.id],
      );
    }
    const both = unset.filter((k) => set[k] !== undefined);
    if (both.length > 0) throw this.usage(op, `${joinWords(both)} is both set and unset`, [entry.id]);
    switch (entry.kind) {
      case "rule":
        return this.setRule(op, entry, set, unset);
      case "input":
      case "output":
        return this.setColumn(op, entry, set, unset);
      default:
        return this.setDrg(op, entry, set, unset);
    }
  }

  private setRule(op: ParsedOp, entry: Entry, set: Record<string, unknown>, unset: string[]): void {
    const decision = entry.decision!;
    const table = this.tableOf(decision, op);
    const rule = entry.el as DecisionRule;
    const r = cut(entry.id);
    for (const kind of ["input", "output"] as const) {
      const cells = (kind === "input" ? set.when : set.then) as Record<string, string> | undefined;
      if (cells === undefined) continue;
      const columns: readonly (InputClause | OutputClause)[] = (kind === "input" ? table.input : table.output) ?? [];
      const entries = (kind === "input" ? rule.inputEntry : rule.outputEntry) ?? [];
      const named = new Set<ModdleElement>();
      for (const [ref, text] of Object.entries(cells)) {
        const column = this.column(op, ref, kind, decision);
        if (named.has(column.el)) throw this.twice(op, kind === "input" ? "when" : "then", column);
        named.add(column.el);
        const n = columns.indexOf(column.el as InputClause & OutputClause);
        if (entries.length !== columns.length) {
          throw this.model(
            "arity",
            op,
            `rule ${r} has ${plural(entries.length, `${kind} cell`)}, but the table of decision ${cut(decision.id ?? "")} has ${plural(columns.length, `${kind} column`)}, so its cells cannot be told apart; nothing is written into it`,
            [decision.id ?? "", entry.id],
          );
        }
        const cell = entries[n]!;
        if (cell.text === text) continue;
        this.touch(op, decision).cells.add(`${entry.id}\u0000${column.id}`);
        cell.text = text;
        this.changed(`rule ${r}: ${cut(column.id)} ${cellWords(text)}`, entry.id);
      }
    }
    if (typeof set.annotation === "string") {
      const annotation = set.annotation.trim() === "" ? undefined : set.annotation;
      if (annotation !== rule.description) {
        if (annotation === undefined) delete rule.description;
        else rule.description = annotation;
        this.changed(
          annotation === undefined ? `rule ${r}: annotation removed` : `rule ${r}: annotation ${quoted(annotation)}`,
          entry.id,
        );
      }
    }
    if (unset.includes("annotation") && rule.description !== undefined) {
      delete rule.description;
      this.changed(`rule ${r}: annotation removed`, entry.id);
    }
  }

  private setColumn(op: ParsedOp, entry: Entry, set: Record<string, unknown>, unset: string[]): void {
    const decision = entry.decision!;
    const c = cut(entry.id);
    const word = KIND_WORDS[entry.kind];
    const touched = (aspect: Aspect): void => this.touchColumn(op, decision, entry.id, aspect);
    if (entry.kind === "input") {
      const column = entry.el as InputClause;
      const expression = (): FeelElement =>
        (column.inputExpression ??= this.moddle.create<FeelElement>("dmn:LiteralExpression", {
          id: this.take(columnPartId("InputExpression_", entry.id, this.isTaken)),
          text: "",
        }));
      if (typeof set.label === "string" && set.label !== column.label) {
        column.label = set.label;
        (entry as { name?: string }).name = set.label;
        // the engine binds an input's label as a name, so the analysis looks again (a long one is feel-too-long)
        this.analysed = true;
        this.changed(`input ${c}: label ${quoted(set.label)}`, entry.id);
      }
      if (typeof set.expression === "string" && set.expression !== column.inputExpression?.text) {
        touched("expression");
        expression().text = set.expression;
        this.changed(`input ${c}: expression ${cut(set.expression)}`, entry.id);
      }
      if (typeof set.typeRef === "string" && set.typeRef !== column.inputExpression?.typeRef) {
        touched("typeRef");
        expression().typeRef = set.typeRef;
        this.changed(`input ${c}: typeRef ${cut(set.typeRef, 40)}`, entry.id);
      }
      if (typeof set.allowedValues === "string" && set.allowedValues !== column.inputValues?.text) {
        touched("allowedValues");
        (column.inputValues ??= this.moddle.create<FeelElement>("dmn:UnaryTests", {
          id: this.take(columnPartId("InputValues_", entry.id, this.isTaken)),
          text: "",
        })).text = set.allowedValues;
        this.changed(`input ${c}: allowed values ${cut(set.allowedValues)}`, entry.id);
      }
      if (unset.includes("label") && column.label !== undefined) {
        delete column.label;
        (entry as { name?: string }).name = undefined;
        this.changed(`input ${c}: label removed`, entry.id);
      }
      if (unset.includes("typeRef") && column.inputExpression?.typeRef !== undefined) {
        touched("typeRef");
        delete column.inputExpression.typeRef;
        this.changed(`input ${c}: typeRef removed`, entry.id);
      }
      if (unset.includes("allowedValues") && column.inputValues !== undefined) {
        touched("allowedValues");
        delete column.inputValues;
        this.changed(`input ${c}: allowed values removed`, entry.id);
      }
      return;
    }
    const column = entry.el as OutputClause;
    if (typeof set.name === "string" && set.name !== column.name) {
      touched("name");
      column.name = set.name;
      if (column.label === undefined) (entry as { name?: string }).name = set.name;
      this.changed(`${word} ${c}: name ${quoted(set.name)}`, entry.id);
    }
    if (typeof set.label === "string" && set.label !== column.label) {
      column.label = set.label;
      (entry as { name?: string }).name = set.label;
      this.changed(`${word} ${c}: label ${quoted(set.label)}`, entry.id);
    }
    if (typeof set.typeRef === "string" && set.typeRef !== column.typeRef) {
      touched("typeRef");
      column.typeRef = set.typeRef;
      this.changed(`${word} ${c}: typeRef ${cut(set.typeRef, 40)}`, entry.id);
    }
    if (typeof set.allowedValues === "string" && set.allowedValues !== column.outputValues?.text) {
      touched("allowedValues");
      (column.outputValues ??= this.moddle.create<FeelElement>("dmn:UnaryTests", {
        id: this.take(columnPartId("OutputValues_", entry.id, this.isTaken)),
        text: "",
      })).text = set.allowedValues;
      this.changed(`${word} ${c}: allowed values ${cut(set.allowedValues)}`, entry.id);
    }
    if (unset.includes("label") && column.label !== undefined) {
      delete column.label;
      (entry as { name?: string }).name = column.name;
      this.changed(`${word} ${c}: label removed`, entry.id);
    }
    if (unset.includes("typeRef") && column.typeRef !== undefined) {
      touched("typeRef");
      delete column.typeRef;
      this.changed(`${word} ${c}: typeRef removed`, entry.id);
    }
    if (unset.includes("allowedValues") && column.outputValues !== undefined) {
      touched("allowedValues");
      delete column.outputValues;
      this.changed(`${word} ${c}: allowed values removed`, entry.id);
    }
  }

  private setDrg(op: ParsedOp, entry: Entry, set: Record<string, unknown>, unset: string[]): void {
    const el = entry.el;
    const word = KIND_WORDS[entry.kind];
    const e = cut(entry.id);
    if (typeof set.name === "string" && set.name !== el.name) {
      this.nameIndex?.drop(el);
      el.name = set.name;
      this.nameIndex?.add(el);
      (entry as { name?: string }).name = set.name;
      // a decision without a variable is read by its name: the analysis looks again
      this.analysed = true;
      this.changed(`${word} ${e}: name ${quoted(set.name)}`, entry.id);
    }
    if (typeof set.variable === "string") this.renameVariable(op, entry, set.variable);
    if (entry.kind === "decision" || entry.kind === "inputData") this.setTypeRef(op, entry, set, unset);
    if (entry.kind === "knowledgeSource") {
      const source = el as KnowledgeSourceElement;
      if (typeof set.sourceType === "string" && set.sourceType !== source.type) {
        source.type = set.sourceType;
        this.changed(`knowledgeSource ${e}: type ${quoted(set.sourceType)}`, entry.id);
      }
      if (unset.includes("sourceType") && source.type !== undefined) {
        delete source.type;
        this.changed(`knowledgeSource ${e}: type removed`, entry.id);
      }
    }
    if (entry.kind !== "decision") return;
    const decision = el as DecisionElement;
    if (typeof set.hitPolicy === "string" || typeof set.aggregation === "string" || unset.includes("aggregation")) {
      const table = this.tableOf(decision, op);
      if (typeof set.hitPolicy === "string" && set.hitPolicy !== (table.hitPolicy ?? "UNIQUE")) {
        this.touch(op, decision).hitPolicy = true;
        table.hitPolicy = set.hitPolicy;
        this.changed(`decision ${e}: hit policy ${set.hitPolicy}`, entry.id);
      }
      if (typeof set.aggregation === "string" && set.aggregation !== table.aggregation) {
        this.touch(op, decision).hitPolicy = true;
        table.aggregation = set.aggregation;
        this.changed(`decision ${e}: aggregation ${set.aggregation}`, entry.id);
      }
      if (unset.includes("aggregation") && table.aggregation !== undefined) {
        this.touch(op, decision).hitPolicy = true;
        delete table.aggregation;
        this.changed(`decision ${e}: aggregation removed`, entry.id);
      }
    }
    if (typeof set.expression === "string") {
      const literal = decision.decisionLogic;
      if (!isLiteral(literal)) {
        throw this.usage(
          op,
          `decision ${e} has no literal expression; a decision table's columns and rules take its FEEL`,
          [entry.id],
        );
      }
      if (literal.text !== set.expression) {
        this.touch(op, decision).literal = true;
        literal.text = set.expression;
        this.changed(`decision ${e}: literal expression ${cut(set.expression)}`, entry.id);
      }
    }
  }

  /** every FEEL name that reads the variable of an input data or a decision, in the decisions that require it */
  private renameVariable(op: ParsedOp, entry: Entry, to: string): void {
    if (!isVariableName(to)) {
      throw this.usage(op, "variable is a FEEL name of one word (letters, digits and _, no FEEL keyword)", [entry.id]);
    }
    const el = entry.el as DecisionElement;
    const from = el.variable?.name ?? el.name ?? "";
    if (from === to) return;
    // another element's variable or name: the cells that read both would read one
    const other = this.names().first(to, (drg) => drg !== el);
    if (other !== undefined) {
      throw new EngineRefusal(
        "exists",
        `${opAt(op.index, op.verb)}: ${variableWords(to)} is the ${(other as DecisionElement).variable?.name === to ? "variable" : "name"} of ${cut(other.id ?? "")}; give the variable a name no other element of the file has`,
        "usage",
        { op: op.index, ids: [cut(entry.id), cut(other.id ?? "")] },
      );
    }
    this.nameIndex?.drop(el);
    if (el.variable === undefined) {
      el.variable = this.moddle.create<VariableElement>("dmn:InformationItem", {
        id: this.take(columnPartId("Variable_", entry.id, this.isTaken)),
        name: to,
      });
    } else {
      el.variable.name = to;
    }
    this.nameIndex?.add(el);
    this.analysed = true;
    let rewritten = 0;
    let binding = 0;
    const readers: string[] = [];
    // the decisions that require it, in the file's order
    const requirers = this.requirers()
      .holders(`#${entry.id}`)
      .sort((a, b) => this.placeOfDrg(a) - this.placeOfDrg(b));
    for (const drg of requirers) {
      const decision = drg as DecisionElement;
      let here = 0;
      // `where` names the text (`what` it is, then where it sits) and its ids, for a refusal: a text over the cap that
      // holds the name is not parsed
      const rename = (
        holder: FeelElement | undefined,
        as: "unary" | "expression",
        where: () => { what: string; words: string; ids: string[] },
      ): void => {
        if (holder?.text === undefined) return;
        const outcome = renameVariable(holder.text, as, from, to, this.feel);
        if (outcome.kind === "unchecked") {
          throw new EngineRefusal(
            "feel-too-long",
            `${opAt(op.index, op.verb)}: the texts that may read ${variableWords(from)} take more than ${FEEL_BUDGET.toLocaleString("en-US")} steps of FEEL to read, the bound of one batch, so the variable is not renamed; rename it in a file of fewer such texts`,
            "model",
            { op: op.index, ids: [cut(entry.id)] },
          );
        }
        if (outcome.kind === "too-long") {
          const at = where();
          throw new EngineRefusal(
            "feel-too-long",
            `${opAt(op.index, op.verb)}: ${at.what}${at.words} may read ${variableWords(from)} and holds ${outcome.size}, so the variable is not renamed; shorten ${at.what} first`,
            "model",
            { op: op.index, ids: at.ids.map((id) => cut(id)) },
          );
        }
        if (outcome.kind === "binds") binding++;
        if (outcome.kind !== "renamed") return;
        holder.text = outcome.text;
        here++;
      };
      const logic = decision.decisionLogic;
      const d = decision.id ?? "";
      if (isTable(logic)) {
        this.settleRules(logic);
        const inputs = logic.input ?? [];
        const outputs = logic.output ?? [];
        const column = (c: { id?: string } | undefined, n: number, kind: string): string =>
          c?.id ? cut(c.id) : `${kind} column ${n + 1}`;
        inputs.forEach((c, n) =>
          rename(c.inputExpression, "expression", () => ({
            what: "the expression",
            words: ` of ${column(c, n, "input")}`,
            ids: [d, c.id ?? ""].filter((id) => id !== ""),
          })),
        );
        (logic.rule ?? []).forEach((rule, r) => {
          const cell = (c: { id?: string } | undefined, n: number, kind: string) => () => ({
            what: "the cell",
            words: ` of ${rule.id ? cut(rule.id) : `rule ${r + 1} of decision ${cut(d)}`} in ${column(c, n, kind)}`,
            ids: [d, rule.id ?? "", c?.id ?? ""].filter((id) => id !== ""),
          });
          (rule.inputEntry ?? []).forEach((e, n) => rename(e, "unary", cell(inputs[n], n, "input")));
          (rule.outputEntry ?? []).forEach((e, n) => rename(e, "expression", cell(outputs[n], n, "output")));
        });
      } else if (isLiteral(logic)) {
        rename(logic, "expression", () => ({
          what: "the literal expression",
          words: ` of decision ${cut(d)}`,
          ids: [d],
        }));
      }
      if (here > 0) {
        rewritten += here;
        readers.push(decision.id ?? "");
        this.touch(op, decision);
        this.markChanged(decision.id);
      }
    }
    const tail =
      rewritten > 0
        ? `, rewritten in ${plural(rewritten, "cell")} of ${joinWords(readers.slice(0, 5).map((d) => cut(d)))}${readers.length > 5 ? ` and ${readers.length - 5} more` : ""}`
        : "";
    this.changed(
      `${KIND_WORDS[entry.kind]} ${cut(entry.id)}: variable ${variableWords(from)} -> ${variableWords(to)}${tail}`,
      entry.id,
    );
    if (binding > 0) {
      this.out.notes.push(
        binding === 1
          ? `${opAt(op.index, op.verb)}: 1 cell binds the name ${variableWords(from)} itself (for, some, every, a function's parameter) and stays as it is`
          : `${opAt(op.index, op.verb)}: ${binding} cells bind the name ${variableWords(from)} themselves (for, some, every, a function's parameter) and stay as they are`,
      );
    }
  }

  private move(op: ParsedOp): void {
    const refs = op.value.ids as string[];
    const entries = refs.map((ref) => this.find(ref, op));
    const seen = new Set<ModdleElement>();
    for (const entry of entries) {
      if (seen.has(entry.el)) throw this.twice(op, "ids", entry);
      seen.add(entry.el);
    }
    const first = entries[0]!;
    const kind = first.kind;
    if (
      !(kind === "rule" || kind === "input" || kind === "output") ||
      entries.some((e) => e.kind !== kind || e.decision !== first.decision)
    ) {
      throw this.usage(
        op,
        "move takes rules, or columns of one kind, of one decision",
        entries.map((e) => e.id),
      );
    }
    const place = this.placeOf(op);
    if (place === undefined) throw this.usage(op, `name one place: ${joinWords([...HINTS], "or")}`);
    const decision = first.decision!;
    const table = this.tableOf(decision, op);
    this.settleRules(table);
    const d = cut(decision.id ?? "");
    const moving = new Set(entries.map((e) => e.el));
    if (place.hint !== "at") {
      const n = this.neighbour(op, place.ref, kind, decision);
      if (moving.has(n.el)) throw this.usage(op, `${cut(n.id)} is moved itself, so nothing goes next to it`, [n.id]);
    }
    if (kind === "rule") {
      const rules = table.rule ?? [];
      const kept = rules.filter((r) => !moving.has(r));
      const at = this.indexAt(kept, place, (ref) => this.neighbour(op, ref, "rule", decision).el as DecisionRule);
      const moved = entries.map((e) => e.el as DecisionRule);
      const order = [...kept.slice(0, at), ...moved, ...kept.slice(at)];
      if (this.inPlace(op, entries, rules, order, decision)) return;
      this.touch(op, decision);
      table.rule = order;
      for (const e of entries) {
        const row = order.indexOf(e.el as DecisionRule);
        // a rule the move leaves in its row is no change of it
        if (row === rules.indexOf(e.el as DecisionRule)) continue;
        this.changed(`rule ${cut(e.id)} of decision ${d}: row ${row + 1} of ${order.length}`, e.id);
      }
      return;
    }
    const columns: (InputClause | OutputClause)[] = (kind === "input" ? table.input : table.output) ?? [];
    this.wholeRules(op, table, kind, decision, "a column move would mix up its cells");
    const keptIdx = columns.map((_, n) => n).filter((n) => !moving.has(columns[n]!));
    const kept = keptIdx.map((n) => columns[n]!);
    const at = this.indexAt(
      kept,
      place,
      (ref) => this.neighbour(op, ref, kind, decision).el as InputClause & OutputClause,
    );
    const movedIdx = entries.map((e) => columns.indexOf(e.el as InputClause & OutputClause));
    const permutation = [...keptIdx.slice(0, at), ...movedIdx, ...keptIdx.slice(at)];
    const permute = <T>(list: T[]): T[] => permutation.map((n) => list[n]!);
    if (this.inPlace(op, entries, columns, permute(columns), decision)) return;
    this.touch(op, decision);
    if (kind === "input") {
      table.input = permute(table.input ?? []);
      for (const rule of table.rule ?? []) rule.inputEntry = permute(rule.inputEntry ?? []);
    } else {
      table.output = permute(table.output ?? []);
      for (const rule of table.rule ?? []) rule.outputEntry = permute(rule.outputEntry ?? []);
    }
    const after: readonly ModdleElement[] = (kind === "input" ? table.input : table.output) ?? [];
    for (const e of entries) {
      const column = after.indexOf(e.el);
      // a column the move leaves where it is is no change of it
      if (column === columns.indexOf(e.el as InputClause & OutputClause)) continue;
      this.changed(`${kind} ${cut(e.id)} of decision ${d}: column ${column + 1} of ${after.length}`, e.id);
    }
  }

  /**
   * Whether a move leaves `list` in its order (`order` is the order it would
   * give): then nothing changes, and a note, not a changed line, says where the
   * moved rules or columns stand already
   */
  private inPlace(
    op: ParsedOp,
    entries: readonly Entry[],
    list: readonly ModdleElement[],
    order: readonly ModdleElement[],
    decision: DecisionElement,
  ): boolean {
    if (order.some((el, n) => el !== list[n])) return false;
    const kind = entries[0]!.kind;
    const several = entries.length > 1;
    const what = `${kind}${several ? "s" : ""} ${idList(
      entries.map((e) => e.id),
      FEW,
      "and",
    )} of decision ${cut(decision.id ?? "")}`;
    // where they stand, by number, for as many as the line names
    const where =
      entries.length > FEW
        ? "stand where the move puts them"
        : `${several ? "are" : "is"} ${kind === "rule" ? "row" : "column"}${several ? "s" : ""} ` +
          `${joinWords(entries.map((e) => String(list.indexOf(e.el) + 1)))} of ${list.length}`;
    this.out.notes.push(`${opAt(op.index, op.verb)}: ${what} ${where} already; nothing moved`);
    return true;
  }

  /** every rule of the table has a cell per column of `kind`, or the refusal that names the first that has not */
  private wholeRules(
    op: ParsedOp,
    table: DecisionTable,
    kind: "input" | "output",
    decision: DecisionElement,
    why: string,
  ): void {
    const columns = ((kind === "input" ? table.input : table.output) ?? []).length;
    for (const [n, rule] of (table.rule ?? []).entries()) {
      const cells = ((kind === "input" ? rule.inputEntry : rule.outputEntry) ?? []).length;
      if (cells === columns) continue;
      const name = rule.id ? `rule ${cut(rule.id)}` : `rule ${n + 1} of decision ${cut(decision.id ?? "")}`;
      throw this.model(
        "arity",
        op,
        `${name} has ${plural(cells, `${kind} cell`)}, but the table has ${plural(columns, `${kind} column`)}; ${why}`,
        [decision.id ?? "", ...(rule.id ? [rule.id] : [])],
      );
    }
  }

  private remove(op: ParsedOp): void {
    const v = op.value;
    this.onceEach(op, v.ids as string[], "ids");
    // the DRG elements and associations the op removes leave the file's lists together, once
    const gone = new Set<ModdleElement>();
    for (const ref of v.ids as string[]) {
      let entry: Entry;
      try {
        entry = this.find(ref, op);
      } catch (e) {
        if (v.ifExists === true && isEngineRefusal(e) && e.code === "not-found") continue;
        throw e;
      }
      if (entry.kind === "rule") this.removeRule(op, entry);
      else if (entry.kind === "input" || entry.kind === "output")
        this.removeColumn(op, entry, v.dropConditions === true);
      else if (entry.kind === "businessKnowledgeModel") {
        throw this.usage(
          op,
          `${cut(entry.id)} is a business knowledge model, which stays: remove takes rules, columns, decisions, input data and knowledge sources`,
          [entry.id],
        );
      } else this.removeDrg(op, entry, gone);
    }
    if (gone.size === 0) return;
    this.root.drgElement = (this.root.drgElement ?? []).filter((d) => !gone.has(d));
    if (this.root.artifact?.some((a) => gone.has(a)))
      this.root.artifact = this.root.artifact.filter((a) => !gone.has(a));
  }

  /** the rules removes took out of `logic`, a decision's table, leave its list: filtered once for all of them */
  private settleRules(logic: unknown): void {
    if (!isTable(logic)) return;
    const gone = this.goneRules.get(logic);
    if (gone === undefined) return;
    logic.rule = (logic.rule ?? []).filter((r) => !gone.has(r));
    this.goneRules.delete(logic);
  }

  /** the rules removes took out leave every table they were in, each table's list filtered once */
  private dropRules(): void {
    for (const table of [...this.goneRules.keys()]) this.settleRules(table);
  }

  /** an element's id and the ids of the parts it holds: free again once it is gone */
  private release(...elements: (ModdleElement | undefined)[]): void {
    for (const el of elements) if (el?.id) this.taken.delete(el.id);
  }

  /** a rule's id and its cells': a loop, not a spread, as a rule may hold more cells than a call takes arguments */
  private releaseRule(rule: DecisionRule): void {
    this.release(rule);
    for (const cell of rule.inputEntry ?? []) this.release(cell);
    for (const cell of rule.outputEntry ?? []) this.release(cell);
  }

  private removeRule(op: ParsedOp, entry: Entry): void {
    const decision = entry.decision!;
    const table = this.tableOf(decision, op);
    this.touch(op, decision);
    const rule = entry.el as DecisionRule;
    let gone = this.goneRules.get(table);
    if (gone === undefined) this.goneRules.set(table, (gone = new Set()));
    gone.add(rule);
    this.index.delete(entry.id);
    this.releaseRule(rule);
    this.out.removed.push(`rule ${cut(entry.id)} of decision ${cut(decision.id ?? "")}`);
    this.out.ids.removed.push(entry.id);
  }

  private removeColumn(op: ParsedOp, entry: Entry, dropConditions: boolean): void {
    const decision = entry.decision!;
    const table = this.tableOf(decision, op);
    const kind = entry.kind as "input" | "output";
    const d = cut(decision.id ?? "");
    this.settleRules(table);
    this.wholeRules(op, table, kind, decision, "its cells cannot be told apart from the column's");
    const t = this.touch(op, decision);
    let conditions = 0;
    if (kind === "input") {
      const columns = table.input ?? [];
      const n = columns.indexOf(entry.el as InputClause);
      const testing = (table.rule ?? []).filter((r) => !isAny(r.inputEntry?.[n]?.text));
      if (testing.length > 0 && !dropConditions) {
        const ids = testing.map((r) => r.id).filter((id): id is string => !!id);
        throw this.model(
          "still-tested",
          op,
          `${cut(entry.id)} is tested by ${plural(testing.length, "rule")} (${idList(ids, 5)}); dropConditions: true removes the column with these conditions`,
          [decision.id ?? "", entry.id, ...ids.slice(0, 5)],
        );
      }
      conditions = testing.length;
      const column = columns[n]!;
      table.input = columns.filter((_, i) => i !== n);
      for (const rule of table.rule ?? []) {
        this.release(rule.inputEntry?.[n]);
        rule.inputEntry = (rule.inputEntry ?? []).filter((_, i) => i !== n);
      }
      this.release(column, column.inputExpression, column.inputValues);
    } else {
      const columns = table.output ?? [];
      if (columns.length === 1) {
        throw this.model(
          "last-output",
          op,
          `${cut(entry.id)} is the last output column of decision ${d}; a decision table keeps one (add another first)`,
          [decision.id ?? "", entry.id],
        );
      }
      const n = columns.indexOf(entry.el as OutputClause);
      const column = columns[n]!;
      table.output = columns.filter((_, i) => i !== n);
      for (const rule of table.rule ?? []) {
        this.release(rule.outputEntry?.[n]);
        rule.outputEntry = (rule.outputEntry ?? []).filter((_, i) => i !== n);
      }
      this.release(column, column.outputValues);
      t.hitPolicy = true;
    }
    this.index.delete(entry.id);
    const held = conditions > 0 ? `, with the ${plural(conditions, "condition")} it held` : "";
    this.out.removed.push(`${kind} ${cut(entry.id)} of decision ${d}${held}`);
    this.out.ids.removed.push(entry.id);
  }

  // ── the requirements diagram (PR 11) ─────────────────────────────────────

  /** records that `op` changed what the analysis reads at a DRG element: a finding there is the op's */
  private touchDrg(op: ParsedOp, el: ModdleElement): void {
    if (el.$type === "dmn:Decision") {
      this.touch(op, el as DecisionElement);
      return;
    }
    this.touchOn(op, el.id ?? "");
    this.analysed = true;
  }

  /** the DRG element `ref` names, or the usage refusal that it names none */
  private drgEntry(op: ParsedOp, ref: string): Entry {
    const entry = this.find(ref, op);
    if (entry.kind === "rule" || entry.kind === "input" || entry.kind === "output") {
      throw this.usage(
        op,
        `${cut(entry.id)} is ${KIND_NOUNS[entry.kind]}; ${op.verb} joins decisions, input data, knowledge sources and business knowledge models`,
        [entry.id],
      );
    }
    return entry;
  }

  /** a DRG element's place in the file: the ones the batch added come after the file's, in the order added */
  private readonly placeOfDrg = (el: ModdleElement): number => this.places.get(el) ?? Number.MAX_SAFE_INTEGER;

  /** the DRG elements by the names FEEL reads them by, made once a batch (NameIndex) */
  private names(): NameIndex {
    return (this.nameIndex ??= new NameIndex(this.root.drgElement ?? [], this.placeOfDrg));
  }

  /** the decisions that require each element, made once a batch (RequirerIndex) from the lists as they are now */
  private requirers(): RequirerIndex {
    if (this.requirerIndex === undefined) {
      this.dropUnlinked();
      this.requirerIndex = new RequirerIndex(this.root.drgElement ?? []);
    }
    return this.requirerIndex;
  }

  /** the elements whose names a new variable may not take: every one but a decision service (and a knowledge source) */
  private static readonly holdsVariable = (el: ModdleElement): boolean => el.$type !== "dmn:DecisionService";

  /** the first element of the file whose variable or name `name` is, the way the analysis binds them */
  private variableHolder(name: string): ModdleElement | undefined {
    return this.names().first(name, DmnBatch.holdsVariable);
  }

  /** a new element's variable: the one given, checked, or the lowerCamel of its name, numbered where it is taken */
  private newVariable(op: ParsedOp, given: unknown, name: string): string {
    if (typeof given === "string") {
      if (!isVariableName(given)) {
        throw this.usage(op, "variable is a FEEL name of one word (letters, digits and _, no FEEL keyword)");
      }
      const other = this.variableHolder(given);
      if (other !== undefined) {
        throw new EngineRefusal(
          "exists",
          `${opAt(op.index, op.verb)}: ${variableWords(given)} is the variable or name of ${cut(other.id ?? "")}; give the variable a name no other element of the file has`,
          "usage",
          { op: op.index, ids: [cut(other.id ?? "")] },
        );
      }
      return given;
    }
    return this.names().free(lowerCamel(name), DmnBatch.holdsVariable);
  }

  private addDrg(op: ParsedOp, kind: "decision" | "inputData" | "knowledgeSource"): void {
    const v = op.value;
    if (typeof v.name !== "string") throw this.usage(op, `${KIND_NOUNS[kind]} needs a name`);
    const name = v.name;
    let logic: string | undefined;
    if (kind === "decision") {
      logic = (v.logic as string | undefined) ?? (v.expression !== undefined ? "literal" : "table");
      if (logic === "literal" && v.expression === undefined) {
        throw this.usage(op, "a decision of logic literal needs its expression");
      }
      if (logic !== "literal" && v.expression !== undefined) {
        throw this.usage(op, "expression is a literal decision's; a decision table takes rules and columns");
      }
      if (logic !== "table" && v.hitPolicy !== undefined) throw this.usage(op, "hitPolicy goes with logic table");
    }
    const near = typeof v.near === "string" ? this.drgEntry(op, v.near).id : undefined;
    const id = this.take(typeof v.id === "string" ? this.freeExplicit(op, v.id) : drgId(kind, name, this.isTaken));
    let el: ModdleElement;
    if (kind === "knowledgeSource") {
      el = this.moddle.create<KnowledgeSourceElement>("dmn:KnowledgeSource", {
        id,
        name,
        ...(typeof v.sourceType === "string" ? { type: v.sourceType } : {}),
      });
    } else {
      const variable = this.moddle.create<VariableElement>("dmn:InformationItem", {
        id: this.take(columnPartId("Variable_", id, this.isTaken)),
        name: this.newVariable(op, v.variable, name),
        ...(typeof v.typeRef === "string" ? { typeRef: v.typeRef } : {}),
      });
      if (kind === "inputData") {
        el = this.moddle.create<ModdleElement & { variable: VariableElement }>("dmn:InputData", { id, name, variable });
      } else {
        const decision = this.moddle.create<DecisionElement>("dmn:Decision", { id, name, variable });
        if (logic === "literal") {
          // a text over the cap is never parsed, so the analysis would only warn: refused as a set of it would be
          const tooLong = typeof v.expression === "string" ? newLiteralProblem(id, v.expression) : undefined;
          if (tooLong) throw cellRefusal(tooLong, { op: op.index, verb: op.verb });
          decision.decisionLogic = this.moddle.create<FeelElement>("dmn:LiteralExpression", {
            id: this.take(logicId("LiteralExpression_", id, this.isTaken)),
            text: v.expression as string,
          });
        } else if (logic === "table") {
          const output = this.moddle.create<OutputClause>("dmn:OutputClause", {
            id: this.take(columnId("output", variable.name ?? name, this.isTaken)),
            name: variable.name,
            ...(typeof v.typeRef === "string" ? { typeRef: v.typeRef } : {}),
          });
          decision.decisionLogic = this.moddle.create<DecisionTable>("dmn:DecisionTable", {
            id: this.take(logicId("DecisionTable_", id, this.isTaken)),
            ...(typeof v.hitPolicy === "string" ? { hitPolicy: v.hitPolicy } : {}),
            input: [],
            output: [output],
            rule: [],
          });
          if (output.id) {
            this.index.set(output.id, { id: output.id, name: output.name, kind: "output", el: output, decision });
          }
        }
        el = decision;
      }
    }
    (this.root.drgElement ??= []).push(el);
    this.places.set(el, this.places.size);
    this.nameIndex?.add(el);
    this.index.set(id, { id, name, kind, el });
    this.alias(v.as, id);
    this.touchDrg(op, el);
    this.drd.added.push({
      el,
      id,
      kind,
      ...(near !== undefined ? { near } : {}),
      op: { index: op.index, verb: op.verb },
    });
    this.out.created.push(`${kind} ${cut(id)} ${quoted(name)}`);
    this.out.ids.created.push(id);
  }

  /** the requirement `target` holds on `source`, of any kind: the first of them in the file's order */
  private requirementBetween(source: Entry, target: Entry): Requirement | undefined {
    return this.requirementIndex().get(source.id)?.get(target.el)?.[0];
  }

  private connect(op: ParsedOp): void {
    const source = this.drgEntry(op, op.value.source as string);
    const target = this.drgEntry(op, op.value.target as string);
    if (source.el === target.el) throw this.usage(op, `${cut(source.id)} cannot require itself`, [source.id]);
    const kind = requirementKind(source.kind as DrgKind, target.kind as DrgKind);
    if (kind === undefined) {
      throw this.usage(
        op,
        `no requirement goes from ${KIND_NOUNS[source.kind]} to ${KIND_NOUNS[target.kind]} (${ends(source.id, target.id)}); the decision modeler joins neither way round`,
        [source.id, target.id],
      );
    }
    const there = this.requirementBetween(source, target);
    if (there !== undefined) {
      throw new EngineRefusal(
        "exists",
        `${opAt(op.index, op.verb)}: the ${there.kind} requirement ${ends(source.id, target.id)} is there already`,
        "usage",
        { op: op.index, ids: [cut(source.id), cut(target.id)] },
      );
    }
    const id = this.take(requirementId(kind, source.id, target.id, this.isTaken));
    const property = requiredProperty(kind, source.kind as DrgKind);
    const el = this.moddle.create<RequirementElement>(REQUIREMENT_TYPES[kind], {
      id,
      [property]: this.moddle.create<HrefElement>("dmn:DMNElementReference", { href: `#${source.id}` }),
    });
    const holder = target.el as unknown as Record<string, RequirementElement[] | undefined>;
    (holder[REQUIREMENT_LISTS[kind]] ??= []).push(el);
    this.fileRequirement({ el, kind, from: source.id, to: target.id, holder: target.el });
    if (kind === "information" && target.el.$type === "dmn:Decision") this.requirerIndex?.add(target.el, el);
    this.requirementsChanged = true;
    this.touchDrg(op, target.el);
    this.drd.linked.push({ el, kind, source: source.el, target: target.el });
    this.out.created.push(`${kind} requirement ${ends(source.id, target.id)}`);
    this.out.ids.created.push(id);
    this.markChanged(target.id);
  }

  /**
   * Takes a requirement out of the element that holds it, its ids released:
   * out of the indexes at once, out of the holder's list with the others taken
   * out of it (dropUnlinked).
   */
  private unlink(r: Requirement, source: ModdleElement | undefined): void {
    let taken = this.unlinked.get(r.holder);
    if (taken === undefined) this.unlinked.set(r.holder, (taken = new Set()));
    taken.add(r.el);
    const on = this.sources?.get(r.from);
    const held = on?.get(r.holder);
    const at = held?.findIndex((x) => x.el === r.el) ?? -1;
    if (at !== -1) {
      held!.splice(at, 1);
      if (held!.length === 0) on!.delete(r.holder);
    }
    if (r.kind === "information") this.requirerIndex?.remove(r.holder, r.el);
    this.release(r.el, r.el.requiredDecision, r.el.requiredInput, r.el.requiredKnowledge, r.el.requiredAuthority);
    this.requirementsChanged = true;
    if (source !== undefined) this.drd.unlinked.push({ el: r.el, kind: r.kind, source, target: r.holder });
    else this.drd.erased.push(r.el);
  }

  private disconnect(op: ParsedOp): void {
    const source = this.drgEntry(op, op.value.source as string);
    const target = this.drgEntry(op, op.value.target as string);
    const r = this.requirementBetween(source, target);
    if (r === undefined) {
      if (op.value.ifExists === true) return;
      throw new EngineRefusal(
        "not-found",
        `${opAt(op.index, op.verb)}: no requirement goes from ${cut(source.id)} to ${cut(target.id)}; get_outline names each one by its ends`,
        "usage",
        { op: op.index, ids: [cut(source.id), cut(target.id)] },
      );
    }
    this.unlink(r, source.el);
    this.touchDrg(op, target.el);
    this.out.removed.push(`${r.kind} requirement ${ends(source.id, target.id)}`);
    if (r.el.id) this.out.ids.removed.push(r.el.id);
    this.markChanged(target.id);
    const variable = variableOf(source.el);
    if (target.kind === "decision") this.settleRules((target.el as DecisionElement).decisionLogic);
    if (
      target.kind === "decision" &&
      variable !== undefined &&
      decisionReads(target.el as DecisionElement, variable, this.feel)
    ) {
      this.out.warnings.push(
        `${opAt(op.index, op.verb)}: decision ${cut(target.id)} still reads ${cut(source.id)} (its variable ${variableWords(variable)}) in its cells; the diagram no longer shows that it does`,
      );
    }
  }

  /**
   * The requirements unlink took out leave the lists of `holder`, or of every
   * holder when none is given: each list is filtered once for all of them.
   */
  private dropUnlinked(holder?: ModdleElement): void {
    const holders = holder === undefined ? [...this.unlinked.keys()] : this.unlinked.has(holder) ? [holder] : [];
    for (const h of holders) {
      const taken = this.unlinked.get(h)!;
      const lists = h as unknown as Record<string, RequirementElement[] | undefined>;
      for (const list of Object.values(REQUIREMENT_LISTS)) {
        const now = lists[list];
        if (now?.some((x) => taken.has(x))) lists[list] = now.filter((x) => !taken.has(x));
      }
      this.unlinked.delete(h);
    }
  }

  /** the ids a decision's logic holds: its table's, columns', rules' and cells', or its literal expression's */
  private releaseLogic(decision: DecisionElement): void {
    const logic = decision.decisionLogic;
    this.settleRules(logic);
    if (isTable(logic)) {
      this.release(logic);
      for (const c of logic.input ?? []) this.release(c, c.inputExpression, c.inputValues);
      for (const c of logic.output ?? []) this.release(c, c.outputValues);
      for (const rule of logic.rule ?? []) this.releaseRule(rule);
    } else if (logic !== undefined) {
      this.release(logic);
    }
  }

  /**
   * The requirement `r`, filed by the element it requires and the element that
   * holds it once an op has made the index: after the ones of its holder of
   * its kind or a kind written before it, as the holder's list puts a new one.
   */
  private fileRequirement(r: Requirement): void {
    if (this.sources === undefined) return;
    let on = this.sources.get(r.from);
    if (on === undefined) this.sources.set(r.from, (on = new Map()));
    let held = on.get(r.holder);
    if (held === undefined) on.set(r.holder, (held = []));
    let at = held.length;
    while (at > 0 && KIND_ORDER[held[at - 1]!.kind] > KIND_ORDER[r.kind]) at--;
    held.splice(at, 0, r);
  }

  /** the requirements by the element each requires and the element that holds it, made once a batch */
  private requirementIndex(): Map<string, Map<ModdleElement, Requirement[]>> {
    if (this.sources === undefined) {
      this.sources = new Map();
      for (const r of requirementsOf(this.root)) this.fileRequirement(r);
    }
    return this.sources;
  }

  /**
   * The requirements elements other than `except` hold on the element `id`, in
   * the file's order (the order of their holders, then of the kinds, then of
   * the holder's list): the index is made with the first op that needs it and
   * kept as requirements come and go, each holder's requirements in their
   * order (fileRequirement), so only the holders are put in order.
   */
  private requirementsOn(id: string, except: ModdleElement): Requirement[] {
    const holders = [...(this.requirementIndex().get(id) ?? [])].filter(([holder]) => holder !== except);
    if (holders.length > 1) holders.sort(([a], [b]) => this.placeOfDrg(a) - this.placeOfDrg(b));
    const list: Requirement[] = [];
    for (const [, held] of holders) for (const r of held) list.push(r);
    return list;
  }

  /** the associations that join the element of `href`, in the file's order; the index is made once a batch */
  private associationsOn(href: string): AssociationElement[] {
    if (this.associationIndex === undefined) {
      this.associationIndex = new Map();
      for (const a of this.root.artifact ?? []) {
        if (a.$type !== "dmn:Association") continue;
        const assoc = a as AssociationElement;
        for (const end of new Set([assoc.sourceRef?.href, assoc.targetRef?.href])) {
          if (end === undefined) continue;
          let list = this.associationIndex.get(end);
          if (list === undefined) this.associationIndex.set(end, (list = []));
          list.push(assoc);
        }
      }
    }
    return (this.associationIndex.get(href) ?? []).filter((a) => !this.goneAssociations.has(a));
  }

  private removeDrg(op: ParsedOp, entry: Entry, gone: Set<ModdleElement>): void {
    const el = entry.el;
    const variable = entry.kind === "knowledgeSource" ? undefined : variableOf(el);
    if (variable !== undefined) {
      this.readers ??= new ReaderIndex(this.root);
      // a decision's rules the batch removed read nothing: each one looked at leaves its table first
      const readers = this.readers.readersOf(variable, el, (d) => this.settleRules(d.decisionLogic), this.feel);
      if (readers.length > 0) {
        const ids = readers.map((d) => d.id ?? "");
        throw this.model(
          "still-read",
          op,
          `${cut(entry.id)} is still read by decision${ids.length === 1 ? "" : "s"} ${idList(ids, 5)} (its variable ${variableWords(variable)}); remove or rewrite the cells that read it first, in the same batch`,
          [entry.id, ...ids.slice(0, 5)],
        );
      }
    }
    const href = `#${entry.id}`;
    this.services ??= (this.root.drgElement ?? []).filter(
      (d): d is DecisionServiceElement => d.$type === "dmn:DecisionService",
    );
    const service = this.services.find((s) =>
      [s.outputDecision, s.encapsulatedDecision, s.inputDecision, s.inputData].some((list) =>
        (list ?? []).some((ref) => ref.href === href),
      ),
    );
    if (service !== undefined) {
      throw this.usage(
        op,
        `${cut(entry.id)} is part of a decision service, which this version does not edit; remove it in the decision modeler`,
        [entry.id],
      );
    }
    // its own requirements go with it; those other elements hold on it are taken out of them
    this.dropUnlinked(el);
    const own = requirementsHeldBy(el);
    const others = this.requirementsOn(entry.id, el);
    // all of them leave the index at once: the requirements on it, and its own by the element each requires
    this.sources?.delete(entry.id);
    for (const r of own) this.sources?.get(r.from)?.delete(el);
    for (const r of own) this.unlink(r, undefined);
    for (const r of others) {
      this.unlink(r, el);
      this.touchDrg(op, r.holder);
      this.markChanged(r.holder.id);
    }
    // the associations of a text annotation that point at it
    const associations = this.associationsOn(href);
    for (const a of associations) {
      gone.add(a);
      this.goneAssociations.add(a);
      this.release(a);
      this.drd.erased.push(a);
    }
    gone.add(el);
    this.readers?.drop(el);
    this.nameIndex?.drop(el);
    if (el.$type === "dmn:Decision") this.requirerIndex?.drop(el);
    this.drd.erased.push(el);
    // one this batch added is drawn by no one: the drawing pass draws what the file still has
    const added = this.drd.added.findIndex((p) => p.el === el);
    if (added !== -1) this.drd.added.splice(added, 1);
    this.release(el, (el as DecisionElement).variable);
    if (entry.kind === "decision") this.releaseLogic(el as DecisionElement);
    this.forget(entry);
    this.analysed = true;
    const all = [...own, ...others];
    const listed = all
      .slice(0, 5)
      .map((r) => ends(r.from, r.to))
      .join(", ");
    const more = all.length > 5 ? ` and ${all.length - 5} more` : "";
    const parts = [
      ...(all.length > 0 ? [`${plural(all.length, "requirement")} (${listed}${more})`] : []),
      ...(associations.length === 0
        ? []
        : [
            associations.length === 1
              ? "1 association of a text annotation"
              : `${associations.length} associations of text annotations`,
          ]),
    ];
    this.out.removed.push(
      `${KIND_WORDS[entry.kind]} ${cut(entry.id)}${parts.length > 0 ? `, with ${parts.join(" and ")}` : ""}`,
    );
    // one push each: an element may be required more times than a call takes arguments
    this.out.ids.removed.push(entry.id);
    for (const r of all) if (r.el.id) this.out.ids.removed.push(r.el.id);
  }

  /** takes a removed DRG element out of the index, with the columns and rules of its table */
  private forget(entry: Entry): void {
    if (this.index.get(entry.id)?.el === entry.el) this.index.delete(entry.id);
    const logic = (entry.el as DecisionElement).decisionLogic;
    if (entry.kind !== "decision" || !isTable(logic)) return;
    for (const part of [...(logic.input ?? []), ...(logic.output ?? []), ...(logic.rule ?? [])]) {
      if (part.id && this.index.get(part.id)?.decision === entry.el) this.index.delete(part.id);
    }
  }

  /** a decision's or an input data's typeRef: its variable's */
  private setTypeRef(op: ParsedOp, entry: Entry, set: Record<string, unknown>, unset: string[]): void {
    const el = entry.el as DecisionElement;
    const word = KIND_WORDS[entry.kind];
    if (typeof set.typeRef === "string" && set.typeRef !== el.variable?.typeRef) {
      if (el.variable === undefined) {
        this.nameIndex?.drop(el);
        el.variable = this.moddle.create<VariableElement>("dmn:InformationItem", {
          id: this.take(columnPartId("Variable_", entry.id, this.isTaken)),
          name: el.name ?? entry.id,
        });
        this.nameIndex?.add(el);
      }
      el.variable.typeRef = set.typeRef;
      this.touchDrg(op, el);
      this.changed(`${word} ${cut(entry.id)}: typeRef ${cut(set.typeRef, 40)}`, entry.id);
    }
    if (unset.includes("typeRef") && el.variable?.typeRef !== undefined) {
      delete el.variable.typeRef;
      this.touchDrg(op, el);
      this.changed(`${word} ${cut(entry.id)}: typeRef removed`, entry.id);
    }
  }

  /**
   * The ids the model graph gives requirements without an id of their own: a
   * place in the file (`req-<n>`), which every requirement added or removed
   * before it shifts. The safety net reads them as changed, so a batch that adds
   * or removes a requirement in a file with such a requirement declares them.
   */
  fallbackIds(): string[] {
    if (!this.requirementsChanged) return [];
    const now = requirementCount(this.root);
    if (!this.idlessBefore && !now.idless) return [];
    return Array.from({ length: Math.max(now.count, this.requirementsBefore) }, (_, i) => `req-${i}`);
  }

  private title(op: ParsedOp): void {
    const name = op.value.name as string;
    if (this.root.name === name) return;
    this.root.name = name;
    this.out.changed.push(`title ${quoted(name)}`);
  }

  // ── the cell checks ───────────────────────────────────────────────────────

  /** whether `t` changed what of the column `id` `causes` names */
  private static changedColumn(t: Touch, id: string, causes: readonly Aspect[]): boolean {
    const aspects = t.columns.get(id);
    return aspects !== undefined && causes.some((a) => aspects.has(a));
  }

  /** whether `t` changed an output column in what `causes` names */
  private changedOutput(t: Touch, causes: readonly Aspect[]): boolean {
    for (const id of t.columns.keys()) {
      if (this.index.get(id)?.kind === "output" && DmnBatch.changedColumn(t, id, causes)) return true;
    }
    return false;
  }

  /** whether `t` added the rule `rule` or set one of its cells */
  private static changedRule(t: Touch, rule: string): boolean {
    if (t.rules.has(rule)) return true;
    for (const cell of t.cells) if (cell.startsWith(`${rule}\u0000`)) return true;
    return false;
  }

  /** the last of `decision`'s touches that `caused` holds for, else its last touch at all */
  private lastOf(decision: string | undefined, caused: (t: Touch) => boolean): Touch | undefined {
    const mine = this.touches.filter((t) => decision === undefined || t.decision === decision);
    return mine.filter(caused).at(-1) ?? mine.at(-1) ?? this.touches.at(-1);
  }

  /**
   * The op a cell problem is: the last one whose kind of change causes it. A
   * cell's problem is the op's that set the cell, added its rule, or changed
   * what of its column the problem's code checks against (a new column's
   * cells, its type for cell-type, its allowed values for value-not-allowed);
   * a column's own text the op's that added it or set that text; the hit
   * policy's needs the op's that set the hit policy or the aggregation,
   * removed an output column, added one or changed its allowed values; a
   * literal expression the op's that set it.
   */
  private causeOf(p: CellProblem, decision: string): Touch | undefined {
    const [, a, b] = p.ids;
    if (a !== undefined && b !== undefined) {
      return this.lastOf(
        decision,
        (t) => t.cells.has(`${a}\u0000${b}`) || t.rules.has(a) || DmnBatch.changedColumn(t, b, CELL_CAUSES[p.code]),
      );
    }
    if (a !== undefined && this.index.get(a)?.kind === "rule")
      return this.lastOf(decision, (t) => DmnBatch.changedRule(t, a));
    if (a !== undefined) return this.lastOf(decision, (t) => DmnBatch.changedColumn(t, a, COLUMN_CAUSES));
    if (p.code === "hit-policy") {
      return this.lastOf(decision, (t) => t.hitPolicy || this.changedOutput(t, CELL_CAUSES["hit-policy"]));
    }
    return this.lastOf(decision, (t) => t.literal);
  }

  /**
   * The cell checks on what the batch touched, each table against itself before
   * the batch: the first new problem, by the op that caused it, is refused.
   * They parse with the batch's checks (`feel`): a text the batch read already
   * is not parsed again, and past their bound a text is not checked, which a
   * note says.
   */
  checkCells(): void {
    const found: { problem: CellProblem; touch: Touch | undefined }[] = [];
    for (const [id, before] of this.before) {
      const entry = this.index.get(id);
      const table = (entry?.el as DecisionElement | undefined)?.decisionLogic;
      if (!isTable(table)) continue;
      const mine = this.touches.filter((t) => t.decision === id);
      const rules = new Set<string>();
      const columns = new Set<string>();
      let hitPolicy = false;
      for (const t of mine) {
        for (const r of t.rules) rules.add(r);
        for (const c of t.columns.keys()) columns.add(c);
        for (const cell of t.cells) rules.add(cell.split("\u0000")[0]!);
        hitPolicy ||= t.hitPolicy;
      }
      if (rules.size === 0 && columns.size === 0 && !hitPolicy) continue;
      const scope = { hitPolicy, columns: [...columns], rules: [...rules] };
      const had = new ProblemCount();
      for (const p of tableProblems(id, before, scope, this.feel)) had.add(p);
      for (const p of tableProblems(id, table, scope, this.feel)) {
        if (had.take(p)) continue;
        // a cell problem only where an op touched that cell, its rule or its column
        const touch = this.causeOf(p, id);
        found.push({ problem: p, touch });
      }
    }
    for (const [id, before] of this.literalsBefore) {
      const logic = (this.index.get(id)?.el as DecisionElement | undefined)?.decisionLogic;
      if (!isLiteral(logic)) continue;
      const had = new ProblemCount();
      for (const p of literalProblems(id, before, this.feel)) had.add(p);
      for (const p of literalProblems(id, logic.text ?? "", this.feel)) {
        if (!had.has(p)) found.push({ problem: p, touch: this.causeOf(p, id) });
      }
    }
    if (found.length === 0) {
      if (this.feel.stopped) this.out.notes.push(CHECKS_STOPPED);
      return;
    }
    const first = found.reduce((a, b) => ((b.touch?.op ?? Infinity) < (a.touch?.op ?? Infinity) ? b : a));
    throw cellRefusal(first.problem, first.touch ? { op: first.touch.op, verb: first.touch.verb } : undefined);
  }

  /**
   * The op a decision analysis finding is, by the same rule as a cell
   * problem's (causeOf): a cell's finding the op's that set the cell, added
   * its rule or changed what of its column the code depends on; a column's the
   * op's that added it or set its expression; a rule's the op's that added it
   * or set one of its cells; output-unnamed the op's that added an output
   * column; a literal expression's the op's that set it. A finding no op's
   * kind of change explains is the last op's that touched its decision.
   */
  touchOf(
    code: string,
    decision: string | undefined,
    rule: string | undefined,
    column: string | undefined,
  ): { op: number; verb: string } | undefined {
    let caused: (t: Touch) => boolean;
    if (rule !== undefined && column !== undefined) {
      const causes = FINDING_CELL_CAUSES[code] ?? [];
      caused = (t) =>
        t.cells.has(`${rule}\u0000${column}`) || t.rules.has(rule) || DmnBatch.changedColumn(t, column, causes);
    } else if (column !== undefined) {
      caused = (t) => DmnBatch.changedColumn(t, column, FINDING_COLUMN_CAUSES);
    } else if (rule !== undefined) {
      caused = (t) => DmnBatch.changedRule(t, rule);
    } else if (code === "output-unnamed") {
      caused = (t) => this.changedOutput(t, ["added"]);
    } else if (code === "feel-syntax" || code === "feel-exponent" || code === "feel-too-long") {
      caused = (t) => t.literal;
    } else {
      caused = () => false;
    }
    const t = this.lastOf(decision, caused);
    return t ? { op: t.op, verb: t.verb } : undefined;
  }
}
