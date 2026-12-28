/**
 * outline(input): a model as compact text, never its file (ADR 0010,
 * docs/local-designiq-design.md#tools, #outline-budget, #per-notation). Every
 * notation but BPMN is rendered here from @designiq/notations; BPMN's outline
 * is the engine's (`show` lines through fitBudget) and is refused here. The
 * header is "<path> · <notation label> · <counts>", every result fits its
 * budget in UTF-8 bytes, and a file that does not read as its notation is
 * refused with rule ids and lines only, never a parser's words (they quote
 * the file).
 */
import { byId } from "@designiq/notations";
import { docCodecFor } from "@designiq/notations/codecs";
import { extractModelGraph, type ModelGraph, parseXml, XMLValidator } from "@designiq/notations/extract";
import { TeamTopologyOutline } from "@designiq/notations/reading/team-topology/outline";
import { ContextMapOutline } from "@miragon/context-maps-operations/reading";
import { ValueChainOutline } from "@miragon/value-chain-operations/reading";

import { withArticle } from "../article.ts";
import { cut } from "./budget.ts";
import { dmnCounts, dmnModel, dmnView } from "./dmn.ts";
import { stormModel } from "./event-storming.ts";
import { graphView, type Refuse, type ViewContext } from "./graph.ts";
import { boardModel } from "./graph-notations.ts";
import { jsonErrorLine } from "./json-error.ts";
import { markdownCounts, markdownModel, markdownView } from "./markdown.ts";
import {
  ITEM_TEXT_CAP,
  OUTLINE_BUDGET,
  type OutlineInput,
  type OutlineRefusalCode,
  type OutlineResult,
  SECTION_PAGE,
} from "./types.ts";
import { wardleyModel } from "./wardley.ts";

/** how the header names a count: singular, plural */
const NOUNS: Readonly<Record<string, readonly [string, string]>> = {
  inputData: ["input data", "input data"],
  knowledgeSources: ["knowledge source", "knowledge sources"],
  businessKnowledgeModels: ["business knowledge model", "business knowledge models"],
  readmodels: ["read model", "read models"],
  orgUnits: ["org unit", "org units"],
  policies: ["policy", "policies"],
};

/** counts every header shows, even at zero; the others only when present */
const ALWAYS = new Set([
  "components",
  "links",
  "decisions",
  "rules",
  "teams",
  "contexts",
  "relationships",
  "elements",
  "connections",
  "sections",
  "lines",
]);

export function countsLine(counts: Readonly<Record<string, number>>): string {
  const shown = Object.entries(counts).filter(([key, value]) => value > 0 || ALWAYS.has(key));
  if (shown.length === 0) return "empty";
  return shown
    .map(([key, value]) => {
      const [one, many] = NOUNS[key] ?? [key.replace(/s$/, ""), key];
      return `${value} ${value === 1 ? one : many}`;
    })
    .join(", ");
}

const refusal = (code: OutlineRefusalCode, message: string): OutlineResult => ({ ok: false, code, message });

/** a JSON parse failure as a rule and a line, never the parser's words */
function jsonProblem(text: string): string {
  const line = jsonErrorLine(text);
  return line === undefined ? "json/parse" : `json/parse line ${line}`;
}

const JSON_NOTATIONS = new Set(["team-topology", "context-map", "value-chain"]);

/** the graph of a non-Markdown notation, or why the file does not read as it (rule ids and lines only) */
function readGraph(notation: string, text: string): { ok: true; graph: ModelGraph } | { ok: false; problem: string } {
  if (notation === "dmn") {
    const verdict = XMLValidator.validate(text);
    if (verdict !== true) return { ok: false, problem: `xml/${verdict.err.code} line ${verdict.err.line}` };
    if (parseXml(text).definitions === undefined) return { ok: false, problem: "dmn/no-definitions line 1" };
  }
  if (JSON_NOTATIONS.has(notation)) {
    try {
      const data: unknown = JSON.parse(text);
      if (data === null || typeof data !== "object" || Array.isArray(data)) {
        return { ok: false, problem: `${notation}/not-an-object line 1` };
      }
    } catch {
      return { ok: false, problem: jsonProblem(text) };
    }
  }
  try {
    const graph = extractModelGraph(notation, text);
    return graph ? { ok: true, graph } : { ok: false, problem: `${notation}/no-reader` };
  } catch {
    return { ok: false, problem: `${notation}/read` };
  }
}

/** why the board's strict reader refuses the text, as "line N" (its words can quote the file), or undefined */
function boardStrictProblem(text: string): string | undefined {
  const reason = docCodecFor("board")?.check?.(text);
  if (reason === undefined) return undefined;
  const line = /^line (\d+)\b/.exec(reason);
  return line ? `line ${line[1]}` : "line 1";
}

/**
 * The outline of one model in one view. Pure: the caller reads the file and
 * passes its text; the result carries the text only in view section
 * (Markdown, one page) and view element (Wardley, Event Storming: the
 * element's own DSL lines).
 */
export function outline(input: OutlineInput): OutlineResult {
  const descriptor = byId(input.notation);
  const path = cut(input.path, 300);
  if (!descriptor || descriptor.id === "bpmn") {
    return refusal(
      "outline/not-supported",
      descriptor
        ? `${path}: a BPMN outline comes from the BPMN engine, not from here.`
        : `${path}: no outline for the notation "${cut(input.notation, ITEM_TEXT_CAP)}".`,
    );
  }
  const reserved = Math.max(0, input.reserved ?? 0);
  const budget = (input.budget ?? OUTLINE_BUDGET) - reserved;
  const refuse: Refuse = (code, message) => refusal(code, message);
  const contextFor = (counts: Record<string, number>): ViewContext => ({
    header: `${path} · ${descriptor.label} · ${countsLine(counts)}`,
    path,
    budget,
    page: SECTION_PAGE - reserved,
    counts,
    refuse,
  });

  if (descriptor.id === "markdown") {
    const model = markdownModel(input.text);
    return markdownView(model, input.view, contextFor(markdownCounts(model)));
  }
  if (input.view.kind === "section") {
    return refusal(
      "outline/view-not-supported",
      `View section applies to a Markdown document; ${path} is ${withArticle(descriptor.label)}.`,
    );
  }
  if (input.view.kind === "rules" && descriptor.id !== "dmn") {
    return refusal(
      "outline/view-not-supported",
      `View rules applies to a decision (DMN); ${path} is ${withArticle(descriptor.label)}.`,
    );
  }

  const read = readGraph(descriptor.id, input.text);
  if (!read.ok) {
    return refusal(
      "outline/unreadable",
      `${path} does not read as ${withArticle(descriptor.label)}: ${read.problem}. Run validate for the findings.`,
    );
  }
  const { graph } = read;
  if (descriptor.id === "dmn") {
    const model = dmnModel(graph);
    return dmnView(model, input.view, contextFor(dmnCounts(model)));
  }
  const built =
    descriptor.id === "wardley"
      ? wardleyModel(graph, input.text)
      : descriptor.id === "event-storming"
        ? stormModel(graph, input.text)
        : descriptor.id === "team-topology"
          ? new TeamTopologyOutline(graph).model()
          : descriptor.id === "context-map"
            ? new ContextMapOutline(graph).model()
            : descriptor.id === "value-chain"
              ? new ValueChainOutline(graph).model()
              : boardModel(graph, boardStrictProblem(input.text));
  return graphView(built.model, input.view, contextFor(built.counts), descriptor.label);
}
