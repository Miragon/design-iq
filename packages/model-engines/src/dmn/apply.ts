/**
 * A batch of DMN operations on a read file (docs/local-designiq-phase-2.md, 4.5
 * and PR 9b): rules and columns added, set, moved and removed, a decision's
 * hit policy, aggregation, name, variable and literal expression, an input
 * data's or a knowledge source's name, the file's title. Every op reports in
 * lines of the ids the DMN outline shows (decisions, input data, knowledge
 * sources, columns, rules), cut as it cuts them, kind words, names and a cell cut
 * at 120 characters; never the id of an entry, an expression, the decision
 * table, a requirement or the diagram.
 *
 * What an op touched is recorded: after the batch, the cell checks (cells.ts)
 * run on what the batch touched, against the same checks of the table as it
 * was, so a problem the file had stays the file's and a problem a later op of
 * the batch fixes is none; a new one is refused in the words of the op that
 * caused it. Each op costs time in the size of what it names and of its table,
 * never in the square of it.
 */
import { EngineRefusal } from "../core/contract.ts";
import { type AddressSpace, type Named, resolve } from "../kit/address.ts";
import type { ParsedOp } from "../kit/ops.ts";
import { cut, idList, joinWords, opAt, quoted } from "../kit/report.ts";
import {
  type CellCode,
  type CellProblem,
  cellRefusal,
  type DecisionTableElement,
  literalProblems,
  tableProblems,
} from "./cells.ts";
import { isVariableName, renameVariable } from "./feel.ts";
import { cellId, columnId, columnPartId, ruleId } from "./ids.ts";
import { ADD_KEYS, type AddKind, HINTS, SET_KEYS, UNSET_KEYS } from "./ops.ts";
import type {
  DecisionElement,
  DecisionRule,
  DecisionTable,
  DefinitionsElement,
  FeelElement,
  InputClause,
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

/** a problem's identity: the same problem before and after the batch is the file's, not the batch's */
const problemKey = (p: CellProblem): string => `${p.code}\u0000${p.what}\u0000${p.ids.join("\u0000")}`;

export class DmnBatch {
  readonly out: BatchResult = {
    created: [],
    changed: [],
    removed: [],
    notes: [],
    aliases: {},
    ids: { created: [], changed: [], removed: [] },
  };
  /** whether an op changed what the decision analysis reads: a title alone does not */
  analysed = false;
  private readonly index = new Map<string, Entry>();
  private readonly aliases = new Map<string, string>();
  private readonly touches: Touch[] = [];
  /** each table as it was before the first op that touched it, by decision id */
  private readonly before = new Map<string, DecisionTableElement>();
  /** each literal expression as it was before the first op that set it, by decision id */
  private readonly literalsBefore = new Map<string, string>();

  private readonly root: DefinitionsElement;
  /** every id of the file: a new id takes none of them */
  private readonly taken: Set<string>;
  private readonly moddle: Moddle;

  constructor(root: DefinitionsElement, taken: Set<string>, moddle: Moddle) {
    this.root = root;
    this.taken = taken;
    this.moddle = moddle;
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
    let t = this.touches.find((x) => x.op === op.index && x.decision === id);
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
    }
    const table = decision.decisionLogic;
    if (isTable(table) && !this.before.has(id)) this.before.set(id, snapshotOf(table));
    if (isLiteral(table) && !this.literalsBefore.has(id)) this.literalsBefore.set(id, table.text ?? "");
    this.analysed = true;
    return t;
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
    if (id && !this.out.ids.changed.includes(id)) this.out.ids.changed.push(id);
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
    for (const op of ops) {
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
      el.name = set.name;
      (entry as { name?: string }).name = set.name;
      // a decision without a variable is read by its name: the analysis looks again
      this.analysed = true;
      this.changed(`${word} ${e}: name ${quoted(set.name)}`, entry.id);
    }
    if (typeof set.variable === "string") this.renameVariable(op, entry, set.variable);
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
    const other = (this.root.drgElement ?? []).find(
      (drg) =>
        drg !== el &&
        drg.$type !== "dmn:KnowledgeSource" &&
        ((drg as DecisionElement).variable?.name === to || drg.name === to),
    );
    if (other !== undefined) {
      throw new EngineRefusal(
        "exists",
        `${opAt(op.index, op.verb)}: ${variableWords(to)} is the ${(other as DecisionElement).variable?.name === to ? "variable" : "name"} of ${cut(other.id ?? "")}; give the variable a name no other element of the file has`,
        "usage",
        { op: op.index, ids: [cut(entry.id), cut(other.id ?? "")] },
      );
    }
    if (el.variable === undefined) {
      el.variable = this.moddle.create<VariableElement>("dmn:InformationItem", {
        id: this.take(columnPartId("Variable_", entry.id, this.isTaken)),
        name: to,
      });
    } else {
      el.variable.name = to;
    }
    this.analysed = true;
    const href = `#${entry.id}`;
    const reads = (r: RequirementElement): boolean =>
      r.requiredInput?.href === href || r.requiredDecision?.href === href;
    let rewritten = 0;
    let binding = 0;
    const readers: string[] = [];
    for (const drg of this.root.drgElement ?? []) {
      if (drg.$type !== "dmn:Decision") continue;
      const decision = drg as DecisionElement;
      if (!(decision.informationRequirement ?? []).some(reads)) continue;
      let here = 0;
      const rename = (holder: FeelElement | undefined, as: "unary" | "expression"): void => {
        if (holder?.text === undefined) return;
        const outcome = renameVariable(holder.text, as, from, to);
        if (outcome.kind === "binds") binding++;
        if (outcome.kind !== "renamed") return;
        holder.text = outcome.text;
        here++;
      };
      const logic = decision.decisionLogic;
      if (isTable(logic)) {
        for (const c of logic.input ?? []) rename(c.inputExpression, "expression");
        for (const rule of logic.rule ?? []) {
          for (const e of rule.inputEntry ?? []) rename(e, "unary");
          for (const e of rule.outputEntry ?? []) rename(e, "expression");
        }
      } else if (isLiteral(logic)) {
        rename(logic, "expression");
      }
      if (here > 0) {
        rewritten += here;
        readers.push(decision.id ?? "");
        this.touch(op, decision);
        if (decision.id && !this.out.ids.changed.includes(decision.id)) this.out.ids.changed.push(decision.id);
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
    const d = cut(decision.id ?? "");
    const moving = new Set(entries.map((e) => e.el));
    if (place.hint !== "at") {
      const n = this.neighbour(op, place.ref, kind, decision);
      if (moving.has(n.el)) throw this.usage(op, `${cut(n.id)} is moved itself, so nothing goes next to it`, [n.id]);
    }
    this.touch(op, decision);
    if (kind === "rule") {
      const rules = table.rule ?? [];
      const kept = rules.filter((r) => !moving.has(r));
      const at = this.indexAt(kept, place, (ref) => this.neighbour(op, ref, "rule", decision).el as DecisionRule);
      const moved = entries.map((e) => e.el as DecisionRule);
      table.rule = [...kept.slice(0, at), ...moved, ...kept.slice(at)];
      for (const e of entries) {
        this.changed(
          `rule ${cut(e.id)} of decision ${d}: row ${table.rule.indexOf(e.el as DecisionRule) + 1} of ${table.rule.length}`,
          e.id,
        );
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
    if (kind === "input") {
      table.input = permute(table.input ?? []);
      for (const rule of table.rule ?? []) rule.inputEntry = permute(rule.inputEntry ?? []);
    } else {
      table.output = permute(table.output ?? []);
      for (const rule of table.rule ?? []) rule.outputEntry = permute(rule.outputEntry ?? []);
    }
    const after: readonly ModdleElement[] = (kind === "input" ? table.input : table.output) ?? [];
    for (const e of entries) {
      this.changed(`${kind} ${cut(e.id)} of decision ${d}: column ${after.indexOf(e.el) + 1} of ${after.length}`, e.id);
    }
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
    for (const ref of v.ids as string[]) {
      let entry: Entry;
      try {
        entry = this.find(ref, op);
      } catch (e) {
        if (v.ifExists === true && e instanceof EngineRefusal && e.code === "not-found") continue;
        throw e;
      }
      if (entry.kind === "rule") this.removeRule(op, entry);
      else if (entry.kind === "input" || entry.kind === "output")
        this.removeColumn(op, entry, v.dropConditions === true);
      else {
        throw this.usage(
          op,
          `remove takes rules and columns; ${cut(entry.id)} is ${KIND_NOUNS[entry.kind]}, which goes with the requirements diagram's operations`,
          [entry.id],
        );
      }
    }
  }

  /** an element's id and the ids of the parts it holds: free again once it is gone */
  private release(...elements: (ModdleElement | undefined)[]): void {
    for (const el of elements) if (el?.id) this.taken.delete(el.id);
  }

  private removeRule(op: ParsedOp, entry: Entry): void {
    const decision = entry.decision!;
    const table = this.tableOf(decision, op);
    this.touch(op, decision);
    const rule = entry.el as DecisionRule;
    table.rule = (table.rule ?? []).filter((r) => r !== rule);
    this.index.delete(entry.id);
    this.release(rule, ...(rule.inputEntry ?? []), ...(rule.outputEntry ?? []));
    this.out.removed.push(`rule ${cut(entry.id)} of decision ${cut(decision.id ?? "")}`);
    this.out.ids.removed.push(entry.id);
  }

  private removeColumn(op: ParsedOp, entry: Entry, dropConditions: boolean): void {
    const decision = entry.decision!;
    const table = this.tableOf(decision, op);
    const kind = entry.kind as "input" | "output";
    const d = cut(decision.id ?? "");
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
      const had = new Map<string, number>();
      for (const p of tableProblems(id, before, scope)) had.set(problemKey(p), (had.get(problemKey(p)) ?? 0) + 1);
      for (const p of tableProblems(id, table, scope)) {
        const key = problemKey(p);
        const left = had.get(key) ?? 0;
        if (left > 0) {
          had.set(key, left - 1);
          continue;
        }
        // a cell problem only where an op touched that cell, its rule or its column
        const touch = this.causeOf(p, id);
        found.push({ problem: p, touch });
      }
    }
    for (const [id, before] of this.literalsBefore) {
      const logic = (this.index.get(id)?.el as DecisionElement | undefined)?.decisionLogic;
      if (!isLiteral(logic)) continue;
      const had = new Set(literalProblems(id, before).map(problemKey));
      for (const p of literalProblems(id, logic.text ?? "")) {
        if (!had.has(problemKey(p))) found.push({ problem: p, touch: this.causeOf(p, id) });
      }
    }
    if (found.length === 0) return;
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
    } else if (code === "feel-syntax" || code === "feel-exponent") {
      caused = (t) => t.literal;
    } else {
      caused = () => false;
    }
    const t = this.lastOf(decision, caused);
    return t ? { op: t.op, verb: t.verb } : undefined;
  }
}
