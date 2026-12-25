/**
 * get_outline (ADR 0010, docs/local-designiq-design.md#tools, #outline-budget):
 * a model as compact text within its budget, never its file. BPMN's outline is
 * the BPMN engine's (bpmn-cli `show` or `find` lines, @designiq/model-engines
 * outlineProcess, on the process's one shared engine), in local words and cut to
 * the budget by fitBudget; every other notation is rendered by the outline
 * module (domain/outline). Every result names the file's version, the token
 * edit_text and edit_model take as `baseVersion`.
 *
 * The two bounded views that carry file text are the outline module's: one
 * Markdown section per call (view section) and one Wardley or Event Storming
 * element's own DSL lines (view element). BPMN has neither.
 */
import {
  type BpmnEngineRunner,
  type EngineResults,
  outlineProcess,
  type OutlineRequest,
} from "@designiq/model-engines";
import { byExtension, byId } from "@designiq/notations";
import { deriveView } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { cutLongNames, cutLongProps } from "../domain/bpmn-names.ts";
import { type EngineSeen, withoutVendorValues } from "../domain/bpmn-vendor.ts";
import { engineOutlineLines } from "../domain/engine-words.ts";
import {
  BPMN_CUT_NOTE,
  cut,
  ELEMENT_TEXT_CAP,
  fitBudget,
  NO_MORE_CUT_NOTE,
  outline,
  OUTLINE_BUDGET,
  type OutlineView,
  utf8Bytes,
} from "../domain/outline/index.ts";
import { countsLine } from "../domain/outline/outline.ts";
import { Refusal } from "../domain/refusal.ts";
import { readNamed } from "./agent-presence.ts";
import type { RepoContext } from "./context.ts";
import { asRefusal } from "./edit-model.ts";
import { modelEditIo } from "./model-io.ts";
import { eachOnce, readerOf } from "./outline-ids.ts";

export interface OutlineAnswer {
  path: string;
  /** the notation's registry id */
  notation: string;
  /** the view's kind */
  view: OutlineView["kind"];
  /** the outline: a header line, the version line, then the body */
  text: string;
  /** whether the budget cut something ("+N more …" is then the last line) */
  truncated: boolean;
  counts: Record<string, number>;
  /** the file's token, for edit_text's and edit_model's `baseVersion` */
  baseVersion: string;
}

/** the line after the header that names the version */
const versionLine = (baseVersion: string): string => `baseVersion ${baseVersion}`;

/** the version line inserted after the header line */
function withVersion(text: string, baseVersion: string): string {
  const at = text.indexOf("\n");
  return at === -1
    ? `${text}\n${versionLine(baseVersion)}`
    : `${text.slice(0, at)}\n${versionLine(baseVersion)}${text.slice(at)}`;
}

/** the outline of one model in one view */
export async function getOutline(
  ctx: RepoContext,
  engine: BpmnEngineRunner,
  req: {
    path: string;
    view?: OutlineView;
    /** bytes the caller adds after the outline (get_outline's folder line): the budget and a section's page hold with them */
    reserved?: number;
  },
): Promise<OutlineAnswer> {
  const view = req.view ?? { kind: "overview" };
  const notation = byExtension(req.path)?.id;
  const tail = Math.max(0, req.reserved ?? 0);
  if (notation === "bpmn") return bpmnOutline(ctx, engine, req.path, view, tail);
  const stored = await readNamed(ctx, req.path);
  // the version line is part of the result: the budget and a section's page hold with its bytes
  const reserved = utf8Bytes(versionLine(stored.baseVersion)) + 1 + tail;
  const result = outline({ notation: notation ?? "", path: stored.path, text: stored.content, view, reserved });
  if (!result.ok) throw new Refusal(result.code, result.message);
  return {
    path: stored.path,
    notation: notation ?? "",
    view: view.kind,
    text: withVersion(result.text, stored.baseVersion),
    truncated: result.truncated,
    counts: { ...result.counts },
    baseVersion: stored.baseVersion,
  };
}

/** a line of the engine's outline cut to `cap` characters, its indentation (the structure) kept */
function capLine(line: string, cap: number): string {
  const points = Array.from(line);
  return points.length <= cap ? line : `${points.slice(0, cap - 1).join("")}…`;
}

/** the engine's request for a view; rules and section have no BPMN counterpart */
function bpmnRequest(path: string, view: OutlineView): OutlineRequest {
  const clamp = (depth: number | undefined): number => Math.min(3, Math.max(1, Math.trunc(depth ?? 1)));
  switch (view.kind) {
    case "overview":
      return {};
    case "element":
      return { element: view.id };
    case "around":
      return { around: view.id, depth: clamp(view.depth) };
    case "scope":
      return { scope: view.id };
    case "find":
      return { find: view.text };
    case "rules":
      throw new Refusal(
        "outline/view-not-supported",
        `View rules applies to a decision (DMN); ${path} is a BPMN process.`,
      );
    case "section":
      throw new Refusal(
        "outline/view-not-supported",
        `View section applies to a Markdown document; ${path} is a BPMN process.`,
      );
  }
}

/** BPMN: the engine's outline in local words, the save gate's verdict in one line, cut to the budget */
async function bpmnOutline(
  ctx: RepoContext,
  engine: BpmnEngineRunner,
  path: string,
  view: OutlineView,
  reserved: number,
): Promise<OutlineAnswer> {
  const request = bpmnRequest(path, view);
  // the outline ids of what the engine read, for the save gate's lines and the outline's own: read once
  const ids = eachOnce(readerOf(ctx));
  const io = modelEditIo(ctx, ids);
  // the engine reads the file through `io`: what it read gives the counts and the ids the sanitizer keeps
  let read: { path: string; content: string; baseVersion: string } | undefined;
  // and what it saw (show's view, find's hits) names the vendor attributes and extension elements
  let seen: EngineSeen | undefined;
  const watched: BpmnEngineRunner = {
    async run(task, owner) {
      const result = await engine.run(task, owner);
      if (task.kind === "show") seen = { view: (result as EngineResults["show"]).view };
      if (task.kind === "find") seen = { hits: (result as EngineResults["find"]).hits };
      return result;
    },
  };
  const wire = await asRefusal(() =>
    outlineProcess(
      {
        read: async (p) => (read = await io.read(p)),
        write: (p, body) => io.write(p, body),
        check: (p, body) => io.check(p, body),
        modelIds: () => io.modelIds(),
        engine: watched,
      },
      path,
      request,
    ),
  );
  const text = read?.content ?? "";
  const known = await ids(path, text);
  const counts = bpmnCounts(path, text);
  const gate = wire.saveGate;
  const errors = gate && "errors" in gate ? (gate.errors?.length ?? 0) : 0;
  const warnings = gate && "warnings" in gate ? gate.warnings.length : 0;
  const gateLine =
    gate && "refused" in gate
      ? "save gate: refuses this file as it is (validate says why)"
      : `save gate: ${errors} ${errors === 1 ? "error" : "errors"}, ${warnings} ${warnings === 1 ? "warning" : "warnings"}` +
        (errors + warnings > 0 ? " (validate lists them)" : "") +
        (errors > 0 ? "; an edit saves only without errors unless lint is warn" : "");
  const label = byId("bpmn")?.label ?? "BPMN";
  const header = `${cut(wire.path, 300)} · ${label} · ${countsLine(counts)}`;
  // a vendor attribute's or an extension element's name longer than ITEM_TEXT_CAP is cut in every view, a name
  // and a property's value (a job type, a script) in every view but element, which shows them on lines of up
  // to ELEMENT_TEXT_CAP characters: the cut note sends to view element only from another view, and a line view
  // element cuts at that cap is shown by no view
  const vendor = withoutVendorValues(wire.outline, seen);
  const named = cutLongNames(vendor.text, seen);
  const props = cutLongProps(named.text, seen);
  const engineLines = engineOutlineLines(props.text, known);
  const capped = engineLines.map((l) => capLine(l, ELEMENT_TEXT_CAP));
  const lineCut = capped.some((l, i) => l !== engineLines[i]);
  const further = named.cut || props.cut || (lineCut && view.kind !== "element");
  const note = further ? BPMN_CUT_NOTE : vendor.cut || lineCut ? NO_MORE_CUT_NOTE : undefined;
  const lines = [versionLine(wire.baseVersion), gateLine, ...capped, ...(note !== undefined ? [note] : [])];
  const fitted = fitBudget(header, lines, OUTLINE_BUDGET - reserved);
  return {
    path: wire.path,
    notation: "bpmn",
    view: view.kind,
    text: fitted.text,
    truncated: fitted.truncated,
    counts: { ...counts, errors, warnings },
    baseVersion: wire.baseVersion,
  };
}

/** a process's counts as its derived view has them (steps, events, gateways, flows, roles) */
function bpmnCounts(path: string, text: string): Record<string, number> {
  try {
    const graph = extractModelGraph(path, text);
    const stats = graph ? deriveView(graph)?.stats : undefined;
    if (stats)
      return Object.fromEntries(Object.entries(stats).filter(([, v]) => typeof v === "number")) as Record<
        string,
        number
      >;
  } catch {
    /* a file the extractor cannot read: the engine's outline says so */
  }
  return {};
}
