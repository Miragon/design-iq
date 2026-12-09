/**
 * A decision model's outline: the compact grid. Input data, knowledge sources
 * and business knowledge models (read, never a table), then per decision its
 * requirements, hit policy, input and output columns and its rules as rows
 * ("1 Rule_a | "gold" | >= 100 => 0.1 · annotation"). Rules are numbered
 * through the file in document order (one table per file is the rule, so the
 * numbers are the table's), and view rules shows a range of them; view
 * element shows a rule's cells up to ELEMENT_TEXT_CAP. A requirement is named
 * by its ends, never by its id. What the diagram does not draw is flagged
 * "not drawn", and a file without a diagram says so once. From deriveDecision
 * and the DMN graph of extractModelGraph: no XML, no DMNDI (only whether it
 * draws an element), no extension elements reach the outline.
 */
import { type DecisionView, type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import type { ModelGraph } from "@designiq/notations/extract";

import { type Block, cut, CUT_MARK, DMN_CUT_NOTE, ELEMENT_TEXT_CAP, fitBlocks } from "./budget.ts";
import { clampDepth, idList, resolveIn, type ViewContext } from "./graph.ts";
import { ITEM_TEXT_CAP, type OutlineResult, type OutlineView } from "./types.ts";

/** a DRD element the decision view leaves out: a knowledge source or a business knowledge model */
interface Other {
  readonly id: string;
  readonly name: string | null;
  readonly type: "knowledgeSource" | "businessKnowledgeModel";
}

type RequirementKind = "information" | "knowledge" | "authority";

/** a requirement by its ends: from the element required to the one that requires it */
interface Requirement {
  readonly from: string;
  readonly to: string;
  readonly kind: RequirementKind;
  readonly drawn: boolean;
}

/** the decision view, and what of the requirements diagram it leaves out */
export interface DmnModel extends DerivedDecision {
  readonly knowledgeSources: readonly Other[];
  readonly businessKnowledgeModels: readonly Other[];
  readonly requirements: readonly Requirement[];
  /** whether the file draws anything at all (a DMNDI that names an element) */
  readonly diagram: boolean;
  /** the DRD elements the diagram draws no shape for; empty without a diagram */
  readonly undrawn: ReadonlySet<string>;
}

const KINDS: Readonly<Record<string, RequirementKind>> = {
  informationRequirement: "information",
  knowledgeRequirement: "knowledge",
  authorityRequirement: "authority",
};

/** how a line names a requirement of each kind at the end that requires (in) and at the end required (out) */
const WORDS: Readonly<Record<RequirementKind, { readonly in: string; readonly out: string }>> = {
  information: { in: "requires", out: "required by" },
  knowledge: { in: "invokes", out: "invoked by" },
  authority: { in: "authority", out: "authority for" },
};

/** the outline's model of a DMN file: the decision view plus the graph's other elements, requirements and drawn flags */
export function dmnModel(graph: ModelGraph): DmnModel {
  const drd = (type: Other["type"]): Other[] =>
    graph.nodes.filter((n) => n.type === type).map((n) => ({ id: n.id, name: n.name || null, type }));
  const requirements = graph.edges.flatMap((e): Requirement[] => {
    const kind = KINDS[e.kind];
    return kind ? [{ from: e.from, to: e.to, kind, drawn: e.extra?.drawn === true }] : [];
  });
  const diagram = graph.meta?.diagram === true;
  const undrawn = new Set(
    diagram ? graph.nodes.filter((n) => n.extra?.drawn === false && n.id !== "").map((n) => n.id) : [],
  );
  return {
    ...deriveDecision(graph),
    knowledgeSources: drd("knowledgeSource"),
    businessKnowledgeModels: drd("businessKnowledgeModel"),
    requirements,
    diagram,
    undrawn,
  };
}

interface Row {
  /** 1-based, through the file */
  readonly n: number;
  readonly decision: DecisionView;
  readonly rule: DecisionView["rules"][number];
}

const cell = (feel: string, cap = ITEM_TEXT_CAP): string => (feel.trim() === "" ? "-" : cut(feel, cap));
const quoted = (name: string | null): string => (name ? ` "${cut(name)}"` : "");
const values = (list: readonly string[]): string => (list.length > 0 ? ` · values ${cut(list.join(", "))}` : "");
const indent = (lines: readonly string[]): string[] => lines.map((line) => `  ${line}`);

/** " · not drawn" when the diagram draws no shape for the element */
const undrawnMark = (model: DmnModel, id: string): string => (model.undrawn.has(id) ? " · not drawn" : "");

/** the ends of the requirements into `id` the diagram draws no edge for (none without a diagram) */
function undrawnInto(model: DmnModel, id: string): string[] {
  if (!model.diagram) return [];
  return model.requirements.filter((r) => r.to === id && !r.drawn).map((r) => r.from);
}

/** the knowledge and authority requirements at `id`, as "invokes …", "invoked by …", "authority …", "authority for …" */
function otherLinks(model: DmnModel, id: string, kinds: readonly RequirementKind[]): string[] {
  const parts: string[] = [];
  for (const kind of kinds) {
    const into = model.requirements.filter((r) => r.kind === kind && r.to === id).map((r) => r.from);
    const out = model.requirements.filter((r) => r.kind === kind && r.from === id).map((r) => r.to);
    if (into.length > 0) parts.push(`${WORDS[kind].in} ${idList(into)}`);
    if (out.length > 0) parts.push(`${WORDS[kind].out} ${idList(out)}`);
  }
  return parts;
}

/** what a one-line element adds after its own words: its links, whether it is drawn, the requirements into it that are not */
function lineTail(model: DmnModel, id: string, links: readonly string[]): string {
  const undrawn = undrawnInto(model, id);
  return [
    ...links.map((link) => ` · ${link}`),
    undrawnMark(model, id),
    undrawn.length > 0 ? ` · requirements not drawn: ${idList(undrawn)}` : "",
  ].join("");
}

/** a knowledge source or a business knowledge model: `knowledgeSource <id> "<name>" · <links>` */
function otherLine(model: DmnModel, other: Other): string {
  return `${other.type} ${cut(other.id, ITEM_TEXT_CAP)}${quoted(other.name)}${lineTail(model, other.id, otherLinks(model, other.id, ["information", "knowledge", "authority"]))}`;
}

function rowsOf(model: DerivedDecision): Row[] {
  const rows: Row[] = [];
  for (const decision of model.decisions)
    for (const rule of decision.rules) rows.push({ n: rows.length + 1, decision, rule });
  return rows;
}

function rowLine(row: Row): string {
  const { rule } = row;
  const line = `${row.n} ${cut(rule.id, ITEM_TEXT_CAP)} | ${rule.when.map((feel) => cell(feel)).join(" | ")} => ${rule.then.map((feel) => cell(feel)).join(" | ")}`;
  return rule.description ? `${line} · ${cut(rule.description)}` : line;
}

function gridHeader(decision: DecisionView): string {
  const inputs = decision.inputs.map((i) => cut(i.label || i.expression || i.id, 40));
  const outputs = decision.outputs.map((o) => cut(o.label || o.name || o.id, 40));
  return `# id | ${inputs.join(" | ")} => ${outputs.join(" | ")} · annotation`;
}

function requiredBy(model: DerivedDecision, id: string): string[] {
  return model.decisions
    .filter((d) => d.requires.decisions.includes(id) || d.requires.inputData.includes(id))
    .map((d) => d.id);
}

function decisionLine(decision: DecisionView): string {
  return `decision ${cut(decision.id, ITEM_TEXT_CAP)}${quoted(decision.name)} -> ${cut(decision.variable, 60)}: ${cut(decision.typeRef, 40)}`;
}

/** a decision's line where it stands for itself: flagged when the diagram does not draw it */
const decisionEntry = (model: DmnModel, decision: DecisionView): string =>
  `${decisionLine(decision)}${undrawnMark(model, decision.id)}`;

/** a decision's header: what it reads, its kind, its columns */
function decisionHead(model: DmnModel, decision: DecisionView, rows: readonly Row[]): string[] {
  const lines = [decisionEntry(model, decision)];
  const requires = [...decision.requires.inputData, ...decision.requires.decisions];
  if (requires.length > 0) lines.push(`  requires ${idList(requires)}`);
  const by = requiredBy(model, decision.id);
  if (by.length > 0) lines.push(`  required by ${idList(by)}`);
  for (const link of otherLinks(model, decision.id, ["knowledge", "authority"])) lines.push(`  ${link}`);
  const undrawn = undrawnInto(model, decision.id);
  if (undrawn.length > 0) lines.push(`  requirements not drawn: ${idList(undrawn)}`);
  if (decision.kind === "literalExpression") {
    lines.push(`  literal expression: ${cut(decision.expression ?? "")}`);
  } else if (decision.kind === "none") {
    lines.push("  no decision logic");
  } else {
    const own = rows.filter((row) => row.decision === decision);
    const range = own.length > 0 ? `rules ${own[0]!.n}-${own[own.length - 1]!.n}` : "no rules";
    const policy = `${decision.hitPolicy ?? "UNIQUE"}${decision.aggregation ? ` ${decision.aggregation}` : ""}`;
    lines.push(
      `  table ${policy} · ${decision.inputs.length} ${decision.inputs.length === 1 ? "input" : "inputs"} · ${decision.outputs.length} ${decision.outputs.length === 1 ? "output" : "outputs"} · ${range}`,
    );
    for (const input of decision.inputs) lines.push(`  ${inputLine(input)}`);
    for (const output of decision.outputs) lines.push(`  ${outputLine(output)}`);
  }
  return lines;
}

/** an input column: `in <id> "<label>" <expression>: <type>` */
function inputLine(input: DecisionView["inputs"][number]): string {
  const label = input.label && input.label !== input.expression ? ` "${cut(input.label)}"` : "";
  return `in ${cut(input.id, ITEM_TEXT_CAP)}${label} ${cut(input.expression || "-")}: ${cut(input.typeRef, 40)}${values(input.inputValues)}`;
}

/** an output column: `out <id> "<label>" <name>: <type>` */
function outputLine(output: DecisionView["outputs"][number]): string {
  const label = output.label && output.label !== output.name ? ` "${cut(output.label)}"` : "";
  return `out ${cut(output.id, ITEM_TEXT_CAP)}${label} ${cut(output.name || "-")}: ${cut(output.typeRef, 40)}${values(output.outputValues)}`;
}

function inputDataLine(model: DmnModel, input: DerivedDecision["inputData"][number]): string {
  const by = requiredBy(model, input.id);
  const links = [
    ...(by.length > 0 ? [`required by ${idList(by)}`] : []),
    ...otherLinks(model, input.id, ["authority"]),
  ];
  return `inputData ${cut(input.id, ITEM_TEXT_CAP)}${quoted(input.name)} ${cut(input.variable, 60)}: ${cut(input.typeRef, 40)}${lineTail(model, input.id, links)}`;
}

/** the rows of one decision as a block whose cut names the next rule */
function rulesBlock(decision: DecisionView, rows: readonly Row[], head: string[]): Block {
  return {
    head: rows.length > 0 ? [...head, `  ${gridHeader(decision)}`] : head,
    body: indent(rows.map(rowLine)),
    more: (n) => `${n} more rules (use view rules from ${rows[rows.length - n]?.n ?? 1})`,
  };
}

/** the cut note of a rule's element view: it shows a cell and its text up to ELEMENT_TEXT_CAP, and no view more */
const RULE_CUT_NOTE = `${CUT_MARK} marks text cut: a cell or the text at ${ELEMENT_TEXT_CAP} characters, an id, a name or a label sooner.`;

/** the blocks fitted to the budget, ending in `note` when a line holds a cut */
function done(ctx: ViewContext, blocks: Block[], counts = ctx.counts, note = DMN_CUT_NOTE): OutlineResult {
  const cutSomewhere = blocks.some((block) => [...block.head, ...block.body].some((line) => line.includes("…")));
  const fitted = fitBlocks(ctx.header, cutSomewhere ? [...blocks, { head: [note], body: [] }] : blocks, ctx.budget);
  return { ok: true, text: fitted.text, truncated: fitted.truncated, counts };
}

type Found =
  | { kind: "decision"; decision: DecisionView }
  | { kind: "inputData"; input: DerivedDecision["inputData"][number] }
  | { kind: "other"; other: Other }
  | { kind: "column"; decision: DecisionView; line: string }
  | { kind: "rule"; row: Row };

/** the knowledge sources, then the business knowledge models */
const othersOf = (model: DmnModel): Other[] => [...model.knowledgeSources, ...model.businessKnowledgeModels];

function resolve(
  model: DmnModel,
  rows: readonly Row[],
  wanted: string,
  ctx: ViewContext,
): { ok: true; found: Found } | { ok: false; result: OutlineResult } {
  const found: Found[] = [];
  const candidates: Array<{ id: string; name?: string }> = [];
  const add = (entry: Found, id: string, name?: string | null): void => {
    found.push(entry);
    candidates.push(name ? { id, name } : { id });
  };
  for (const decision of model.decisions) add({ kind: "decision", decision }, decision.id, decision.name);
  for (const input of model.inputData) add({ kind: "inputData", input }, input.id, input.name);
  for (const other of othersOf(model)) add({ kind: "other", other }, other.id, other.name);
  for (const decision of model.decisions) {
    // the column's own line, as the decision's head words it (never a line found by an id's prefix)
    for (const input of decision.inputs)
      add({ kind: "column", decision, line: inputLine(input) }, input.id, input.label);
    for (const output of decision.outputs)
      add({ kind: "column", decision, line: outputLine(output) }, output.id, output.label);
  }
  for (const row of rows) add({ kind: "rule", row }, row.rule.id);
  const resolved = resolveIn(candidates, wanted, ctx);
  return resolved.ok ? { ok: true, found: found[resolved.index]! } : resolved;
}

function elementView(model: DmnModel, rows: readonly Row[], wanted: string, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, rows, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const found = resolved.found;
  switch (found.kind) {
    case "decision": {
      const own = rows.filter((row) => row.decision === found.decision);
      const hint =
        own.length > 0
          ? [
              `rules ${own[0]!.n}-${own[own.length - 1]!.n}: view rules from ${own[0]!.n} to ${own[own.length - 1]!.n}, or view scope ${cut(found.decision.id, ITEM_TEXT_CAP)}`,
            ]
          : [];
      return done(ctx, [{ head: [...decisionHead(model, found.decision, rows), ...hint], body: [] }]);
    }
    case "inputData":
      return done(ctx, [{ head: [inputDataLine(model, found.input)], body: [] }]);
    case "other":
      return done(ctx, [{ head: [otherLine(model, found.other)], body: [] }]);
    case "column":
      return done(ctx, [{ head: [found.line, `of ${decisionLine(found.decision)}`], body: [] }]);
    case "rule": {
      const { row } = found;
      const { decision, rule } = row;
      const lines = [
        `rule ${row.n} ${cut(rule.id, ITEM_TEXT_CAP)} of decision ${cut(decision.id, ITEM_TEXT_CAP)}${quoted(decision.name)} (${decision.hitPolicy ?? "UNIQUE"})`,
      ];
      // a cell whole up to ELEMENT_TEXT_CAP: the overview's rows cut it at ITEM_TEXT_CAP
      decision.inputs.forEach((input, i) =>
        lines.push(
          `  when ${cut(input.label || input.expression || input.id, 60)}: ${cell(rule.when[i] ?? "", ELEMENT_TEXT_CAP)}`,
        ),
      );
      decision.outputs.forEach((output, i) =>
        lines.push(
          `  then ${cut(output.label || output.name || output.id, 60)}: ${cell(rule.then[i] ?? "", ELEMENT_TEXT_CAP)}`,
        ),
      );
      if (rule.description) lines.push(`text: ${cut(rule.description, ELEMENT_TEXT_CAP)}`);
      return done(ctx, [{ head: lines, body: [] }], ctx.counts, RULE_CUT_NOTE);
    }
  }
}

function rulesView(
  model: DerivedDecision,
  rows: readonly Row[],
  view: { from?: number; to?: number },
  ctx: ViewContext,
): OutlineResult {
  if (rows.length === 0) return done(ctx, [{ head: ["no rules"], body: [] }]);
  const from = Math.max(1, Math.floor(Number.isFinite(view.from) ? view.from! : 1));
  if (from > rows.length) {
    return ctx.refuse("outline/unknown", `No rule ${from} in ${ctx.path}: it has ${rows.length} (1-${rows.length}).`);
  }
  const to = Math.max(from, Math.min(rows.length, Math.floor(Number.isFinite(view.to) ? view.to! : rows.length)));
  const shown = rows.slice(from - 1, to);
  const blocks: Block[] = [{ head: [`rules ${from}-${to} of ${rows.length}`], body: [] }];
  for (const decision of model.decisions) {
    const own = shown.filter((row) => row.decision === decision);
    if (own.length === 0) continue;
    blocks.push(rulesBlock(decision, own, [`${decisionLine(decision)} · ${decision.hitPolicy ?? "UNIQUE"}`]));
  }
  return done(ctx, blocks);
}

function overview(model: DmnModel, rows: readonly Row[], ctx: ViewContext): OutlineResult {
  const blocks: Block[] = [];
  if (model.name) blocks.push({ head: [`title "${cut(model.name)}"`], body: [] });
  if (!model.diagram) {
    blocks.push({
      head: ["no diagram: nothing in this file is drawn, and the requirements diagram opens empty"],
      body: [],
    });
  }
  if (model.inputData.length > 0) {
    blocks.push({
      head: [`input data (${model.inputData.length}):`],
      body: indent(model.inputData.map((input) => inputDataLine(model, input))),
      more: (n) => `${n} more input data (use view find or element)`,
    });
  }
  for (const [list, title] of [
    [model.knowledgeSources, "knowledge sources"],
    [model.businessKnowledgeModels, "business knowledge models"],
  ] as const) {
    if (list.length === 0) continue;
    blocks.push({
      head: [`${title} (${list.length}):`],
      body: indent(list.map((other) => otherLine(model, other))),
      more: (n) => `${n} more ${title} (use view find or element)`,
    });
  }
  for (const decision of model.decisions) {
    blocks.push(
      rulesBlock(
        decision,
        rows.filter((row) => row.decision === decision),
        decisionHead(model, decision, rows),
      ),
    );
  }
  return done(ctx, blocks);
}

function scope(model: DmnModel, rows: readonly Row[], wanted: string, ctx: ViewContext): OutlineResult {
  const resolved = resolve(model, rows, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const found = resolved.found;
  if (found.kind !== "decision") {
    const what =
      found.kind === "inputData"
        ? inputDataLine(model, found.input)
        : found.kind === "other"
          ? otherLine(model, found.other)
          : found.kind === "column"
            ? found.line
            : rowLine(found.row);
    return done(ctx, [{ head: [what, "holds nothing; view scope lists a decision's table"], body: [] }]);
  }
  const own = rows.filter((row) => row.decision === found.decision);
  return done(ctx, [rulesBlock(found.decision, own, decisionHead(model, found.decision, rows))]);
}

function around(
  model: DmnModel,
  rows: readonly Row[],
  wanted: string,
  depthAsked: number | undefined,
  ctx: ViewContext,
): OutlineResult {
  const resolved = resolve(model, rows, wanted, ctx);
  if (!resolved.ok) return resolved.result;
  const found = resolved.found;
  const center =
    found.kind === "inputData"
      ? found.input.id
      : found.kind === "other"
        ? found.other.id
        : found.kind === "rule"
          ? found.row.decision.id
          : found.decision.id;
  // the information requirements as the decision view lists them, then the knowledge and authority ones
  const edges: Array<{ from: string; to: string; kind: RequirementKind }> = [
    ...model.decisions.flatMap((d) =>
      [...d.requires.inputData, ...d.requires.decisions].map((from) => ({
        from,
        to: d.id,
        kind: "information" as const,
      })),
    ),
    ...model.requirements.filter((r) => r.kind !== "information"),
  ];
  const drawn = (edge: { from: string; to: string; kind: RequirementKind }): boolean =>
    !model.diagram ||
    model.requirements.some((r) => r.kind === edge.kind && r.from === edge.from && r.to === edge.to && r.drawn);
  const depth = clampDepth(depthAsked);
  const hop = new Map<string, number>([[center, 0]]);
  let frontier = [center];
  for (let d = 1; d <= depth && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of edges) {
        const other = edge.from === id ? edge.to : edge.to === id ? edge.from : undefined;
        if (other === undefined || hop.has(other)) continue;
        hop.set(other, d);
        next.push(other);
      }
    }
    frontier = next;
  }
  const lineOf = (id: string): string => {
    const decision = model.decisions.find((d) => d.id === id);
    if (decision) return decisionEntry(model, decision);
    const input = model.inputData.find((i) => i.id === id);
    if (input) return inputDataLine(model, input);
    const other = othersOf(model).find((o) => o.id === id);
    return other ? otherLine(model, other) : `${cut(id, ITEM_TEXT_CAP)} (not in this file)`;
  };
  const shownEdges = edges.filter((e) => hop.has(e.from) && hop.has(e.to));
  const blocks: Block[] = [
    {
      head: [
        `around ${cut(center, ITEM_TEXT_CAP)}, depth ${depth}: ${hop.size - 1} ${hop.size === 2 ? "neighbour" : "neighbours"}`,
        lineOf(center),
      ],
      body: [],
    },
  ];
  for (let d = 1; d <= depth; d++) {
    const ids = [...hop].filter(([, at]) => at === d).map(([id]) => id);
    if (ids.length === 0) continue;
    const hops = `${d} ${d === 1 ? "hop" : "hops"}`;
    blocks.push({
      head: [`${hops} (${ids.length}):`],
      body: indent(ids.map(lineOf)),
      more: (n) => `${n} more at ${hops} (use a smaller depth, or view element on an id)`,
    });
  }
  if (shownEdges.length > 0) {
    blocks.push({
      head: [`requirements (${shownEdges.length}):`],
      body: indent(
        shownEdges.map(
          (e) =>
            `${cut(e.from, ITEM_TEXT_CAP)} -> ${cut(e.to, ITEM_TEXT_CAP)}${e.kind === "information" ? "" : ` (${e.kind})`}${drawn(e) ? "" : " · not drawn"}`,
        ),
      ),
      more: (n) => `${n} more requirements (use a smaller depth)`,
    });
  }
  return done(ctx, blocks);
}

function find(model: DmnModel, rows: readonly Row[], text: string, ctx: ViewContext): OutlineResult {
  const needle = text.toLowerCase();
  const hit = (...values: Array<string | null | undefined>): boolean =>
    values.some((v) => typeof v === "string" && v.toLowerCase().includes(needle));
  const lines: string[] = [];
  for (const decision of model.decisions)
    if (hit(decision.id, decision.name, "decision")) lines.push(decisionEntry(model, decision));
  for (const input of model.inputData)
    if (hit(input.id, input.name, "inputData")) lines.push(inputDataLine(model, input));
  for (const other of othersOf(model)) if (hit(other.id, other.name, other.type)) lines.push(otherLine(model, other));
  for (const decision of model.decisions) {
    for (const input of decision.inputs) {
      if (hit(input.id, input.label, "input"))
        lines.push(
          `in ${cut(input.id, ITEM_TEXT_CAP)} "${cut(input.label || input.expression)}" of ${cut(decision.id, ITEM_TEXT_CAP)}`,
        );
    }
    for (const output of decision.outputs) {
      if (hit(output.id, output.label, output.name, "output"))
        lines.push(
          `out ${cut(output.id, ITEM_TEXT_CAP)} "${cut(output.label || output.name)}" of ${cut(decision.id, ITEM_TEXT_CAP)}`,
        );
    }
  }
  for (const row of rows) if (hit(row.rule.id, "rule")) lines.push(rowLine(row));
  return done(
    ctx,
    [
      {
        head: [
          `${lines.length} ${lines.length === 1 ? "match" : "matches"} for "${cut(text, ITEM_TEXT_CAP)}" (id, name or type):`,
        ],
        body: indent(lines),
        more: (n) => `${n} more matches (use a longer text)`,
      },
    ],
    { ...ctx.counts, matches: lines.length },
  );
}

export function dmnCounts(model: DmnModel): Record<string, number> {
  return {
    decisions: model.decisions.length,
    inputData: model.inputData.length,
    // only when the file has them: most decision models have neither
    ...(model.knowledgeSources.length > 0 ? { knowledgeSources: model.knowledgeSources.length } : {}),
    ...(model.businessKnowledgeModels.length > 0
      ? { businessKnowledgeModels: model.businessKnowledgeModels.length }
      : {}),
    rules: model.stats.rules,
  };
}

export function dmnView(model: DmnModel, view: OutlineView, ctx: ViewContext): OutlineResult {
  const rows = rowsOf(model);
  switch (view.kind) {
    case "overview":
      return overview(model, rows, ctx);
    case "element":
      return elementView(model, rows, view.id, ctx);
    case "rules":
      return rulesView(model, rows, view, ctx);
    case "scope":
      return scope(model, rows, view.id, ctx);
    case "around":
      return around(model, rows, view.id, view.depth, ctx);
    case "find":
      return find(model, rows, view.text, ctx);
    default:
      return ctx.refuse(
        "outline/view-not-supported",
        `View ${view.kind} does not apply to a decision (${ctx.path}); use overview, element, around, scope, find or rules.`,
      );
  }
}
