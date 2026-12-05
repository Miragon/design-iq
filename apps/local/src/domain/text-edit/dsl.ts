/**
 * The text lane's guard for the two text DSLs, Wardley Map and Event Storming
 * (docs/local-designiq-design.md#text-lane): the report is a diff of
 * extractModelGraph before and after (elements added, removed and renamed,
 * edges added and removed), and the edit is refused when it loses what the
 * lines outside it define, or when the canvas's own reader reports a problem
 * the file did not have (the validator's wardley/parse and
 * event-storming/parse). Answers name elements and lines, never file text.
 * Pure.
 */
import { extractModelGraph, type ModelEdge, type ModelGraph, type ModelNode } from "@designiq/notations/extract";
import { type DslDiagnostic, type DslDiagnosticKind, dslDiagnostics } from "@miragon/design-iq-validator";

import { withArticle } from "../article.ts";
import { listed } from "./fit.ts";
import { afterLineOf, blankLines, type EditRegion, inAfterRegion, lineStarts } from "./region.ts";
import type { TextEditReport, TextEditResult } from "./types.ts";

/** what the messages call a notation and the canvas its elements are on */
const WORDS: Readonly<Record<string, { label: string; canvas: string }>> = {
  wardley: { label: "Wardley Map", canvas: "map" },
  "event-storming": { label: "Event Storming", canvas: "board" },
};

/** Event Storming elements that are no sticky: an arrow names a sticky, never these */
const STORM_NOT_STICKY: ReadonlySet<string> = new Set(["note", "drawing"]);

interface Read {
  graph: ModelGraph;
  /** the extractor threw: the graph is empty */
  threw: boolean;
}

function read(notation: string, text: string): Read {
  try {
    const graph = extractModelGraph(notation, text);
    if (graph) return { graph, threw: false };
  } catch {
    /* an unreadable text has no graph; its reader's diagnostics say why */
  }
  return { graph: { notation, nodes: [], edges: [], meta: {} }, threw: true };
}

/** how an element is named in answers: its name, or its id where it has none */
const labelOf = (node: ModelNode): string => (node.name !== undefined && node.name.trim() !== "" ? node.name : node.id);

/** an element's identity across the edit: its kind and name (ids follow names in both DSLs) */
const nodeKey = (node: ModelNode): string => `${node.type}\u0000${labelOf(node)}`;

/** an edge as the guard compares it */
interface Edge {
  /** by the identity of its ends (kind and name of each element), its kind and label */
  readonly key: string;
  /** by the names of its ends only, as its line spells it: a line outside the edit keeps it */
  readonly name: string;
  /** "<from> -> <to>" by element names, as an outline shows it; a name on two elements gets the kind */
  readonly text: string;
  /** the identity of its two ends (nodeKey) */
  readonly ends: readonly [string, string];
}

/**
 * A graph's edges as "<from> -> <to>" by element names (a Wardley flow marked, a
 * label after a colon, as an outline shows them). Both DSLs bind an arrow or a
 * link by name to the first element that has it, so an edge's identity is the
 * kind and name of each end: a rename can move an untouched arrow to another
 * element of the same name, which the names alone would not show.
 */
function edgesOf(graph: ModelGraph): Edge[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const labels = countBy(graph.nodes, labelOf);
  const nameOf = (id: string): string => {
    const node = byId.get(id);
    return node ? labelOf(node) : id;
  };
  const shown = (id: string): string => {
    const node = byId.get(id);
    return node && (labels.get(labelOf(node)) ?? 0) > 1 ? `${labelOf(node)} (${node.type})` : nameOf(id);
  };
  const end = (id: string): string => {
    const node = byId.get(id);
    return node ? nodeKey(node) : `\u0000${id}`;
  };
  return graph.edges.map((edge: ModelEdge) => {
    const flow = edge.kind === "flow" ? " (flow)" : "";
    const label = edge.name !== undefined && edge.name !== "" ? `: ${edge.name}` : "";
    const ends = [end(edge.from), end(edge.to)] as const;
    return {
      key: `${ends[0]}\u0001${ends[1]}${flow}${label}\u0000${edge.kind}`,
      name: `${nameOf(edge.from)} -> ${nameOf(edge.to)}${flow}${label}\u0000${edge.kind}`,
      text: `${shown(edge.from)} -> ${shown(edge.to)}${flow}${label}`,
      ends,
    };
  });
}

/** the ids an Event Storming text declares itself (`aggregate Order [1, 2] (id agg_order_2)`) */
function explicitIds(text: string): Set<string> {
  return new Set([...text.matchAll(/\(\s*id\s+([^\s()]+)\s*\)/g)].map((m) => m[1]!));
}

/** how often each key occurs */
function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

/** the items of `items` beyond the count `others` has of their key, in order */
function beyond<T>(items: readonly T[], others: ReadonlyMap<string, number>, key: (item: T) => string): T[] {
  const left = new Map(others);
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else out.push(item);
  }
  return out;
}

/** where an element sits: a rename keeps it, so it pairs a removed element with an added one */
function placeOf(node: ModelNode): string {
  const extra = node.extra ?? {};
  return JSON.stringify([
    extra.x,
    extra.y,
    extra.visibility,
    extra.evolution,
    extra.evolutionStart,
    extra.evolutionEnd,
  ]);
}

/**
 * Pairs removed and added elements of one kind into renames: the same id (an
 * explicit Event Storming id), else the same place, else the last one of
 * that kind on both sides.
 */
function pairRenames(
  removed: ModelNode[],
  added: ModelNode[],
): { renamed: Array<{ from: string; to: string }>; removed: ModelNode[]; added: ModelNode[] } {
  const renamed: Array<{ from: string; to: string }> = [];
  const freeRemoved = [...removed];
  const freeAdded = [...added];
  const take = (match: (r: ModelNode, a: ModelNode) => boolean): void => {
    for (let i = 0; i < freeRemoved.length; i++) {
      const r = freeRemoved[i]!;
      const j = freeAdded.findIndex((a) => a.type === r.type && match(r, a));
      if (j < 0) continue;
      renamed.push({ from: labelOf(r), to: labelOf(freeAdded[j]!) });
      freeRemoved.splice(i--, 1);
      freeAdded.splice(j, 1);
    }
  };
  take((r, a) => r.id === a.id);
  take((r, a) => placeOf(r) === placeOf(a));
  const types = new Set(freeRemoved.map((r) => r.type));
  for (const type of types) {
    const r = freeRemoved.filter((n) => n.type === type);
    const a = freeAdded.filter((n) => n.type === type);
    if (r.length === 1 && a.length === 1) take((x, y) => x === r[0] && y === a[0]);
  }
  return { renamed, removed: freeRemoved, added: freeAdded };
}

/** the diagnostics after the edit that the text before did not have, by line and kind */
function newDiagnostics(
  before: readonly DslDiagnostic[],
  after: readonly DslDiagnostic[],
  region: EditRegion,
): { outside: DslDiagnostic[]; inside: DslDiagnostic[] } {
  const keyBefore = (d: DslDiagnostic): string => {
    if (d.line === 0) return `file:${d.kind}`;
    const line = afterLineOf(region, d.line);
    return line === undefined ? `region:${d.kind}` : `${line}:${d.kind}`;
  };
  const keyAfter = (d: DslDiagnostic): string =>
    d.line === 0 ? `file:${d.kind}` : inAfterRegion(region, d.line) ? `region:${d.kind}` : `${d.line}:${d.kind}`;
  const outside: DslDiagnostic[] = [];
  const inside: DslDiagnostic[] = [];
  for (const d of beyond(after, countBy(before, keyBefore), keyAfter)) {
    (d.line === 0 || inAfterRegion(region, d.line) ? inside : outside).push(d);
  }
  return { outside, inside };
}

const diagnosticText = (d: DslDiagnostic): string =>
  d.line === 0 ? `${d.ruleId} (whole file)` : `${d.ruleId} line ${d.line}`;

const KIND_WORDS: Readonly<Record<DslDiagnosticKind, string>> = {
  unreadable: "a line the reader cannot read",
  reference: "a name that is not there",
  duplicate: "a repeated name",
  other: "a part of a line not read as written",
};

/** the lines the diagnostics are on, in line order, without repeats */
function uniqueTexts(diagnostics: readonly DslDiagnostic[]): string[] {
  return [...new Set([...diagnostics].sort((a, b) => a.line - b.line).map(diagnosticText))];
}

export interface DslEdit {
  readonly notation: string;
  /** the path as messages show it */
  readonly shownPath: string;
  readonly before: string;
  readonly after: string;
  readonly region: EditRegion;
}

/** the outcome of a Wardley or Event Storming edit: the new text and its report, or the refusal */
export function checkDslEdit(edit: DslEdit): TextEditResult {
  const { notation, shownPath, before, after, region } = edit;
  const words = WORDS[notation] ?? { label: notation, canvas: "model" };
  const was = read(notation, before);
  const now = read(notation, after);
  const diagnosticsBefore = dslDiagnostics(before, { notation });
  const diagnosticsAfter = dslDiagnostics(after, { notation });
  const fresh = newDiagnostics(diagnosticsBefore, diagnosticsAfter, region);

  if (now.threw && !was.threw) {
    return {
      ok: false,
      code: "text-edit/parse",
      message: `edit_text refused for ${shownPath}: the edited text no longer reads as ${withArticle(words.label)}. Nothing was changed.`,
    };
  }

  // 1. the replacement's own lines read as written: checked first, as a line
  //    that does not read leaves the arrows to its element dangling too (a
  //    repeated name is a loss, below)
  const broken = fresh.inside.filter((d) => d.kind !== "duplicate");
  if (broken.length > 0) {
    const kinds = [...new Set(broken.map((d) => KIND_WORDS[d.kind]))].join(", ");
    return {
      ok: false,
      code: "text-edit/parse",
      message:
        `edit_text refused for ${shownPath}: the ${words.label} reader reports a problem the file did not have ` +
        `(${listed(uniqueTexts(broken))}: ${kinds}). Problems the file had before do not count. Nothing was changed.`,
    };
  }

  // 2. what the untouched lines define on their own survives the edit (an
  //    unclosed comment in the replacement would swallow what follows)
  const outside = read(notation, blankLines(before, region.start, region.end)).graph;
  const nodesBefore = countBy(was.graph.nodes, nodeKey);
  const nodesAfter = countBy(now.graph.nodes, nodeKey);
  const kept = (key: string, own: number, then: ReadonlyMap<string, number>): number =>
    Math.min(own, then.get(key) ?? 0);
  const lost: string[] = [];
  for (const [key, own] of countBy(outside.nodes, nodeKey)) {
    const missing = kept(key, own, nodesBefore) - (nodesAfter.get(key) ?? 0);
    const node = outside.nodes.find((n) => nodeKey(n) === key)!;
    for (let i = 0; i < missing; i++) lost.push(labelOf(node));
  }
  const edgesWere = edgesOf(was.graph);
  const edgesNow = edgesOf(now.graph);
  const edgeCountBefore = countBy(edgesWere, (e) => e.key);
  const edgeCountAfter = countBy(edgesNow, (e) => e.key);
  // an arrow or link an untouched line spells keeps its spelling (its names): with it
  // the edit must keep the elements it is bound to, or bind it to one the edit made
  // (a kind changed), never to another element of that name that was there already
  const keysBefore = new Set(was.graph.nodes.map(nodeKey));
  const moved: string[] = [];
  for (const [name, own] of countBy(edgesOf(outside), (e) => e.name)) {
    const were = edgesWere.filter((e) => e.name === name);
    const now = edgesNow.filter((e) => e.name === name);
    const missing = beyond(
      were,
      countBy(now, (e) => e.key),
      (e) => e.key,
    ).slice(0, own);
    const elsewhere = beyond(
      now,
      countBy(were, (e) => e.key),
      (e) => e.key,
    );
    missing.forEach((edge, i) => {
      const bound = elsewhere[i];
      if (bound === undefined) lost.push(edge.text);
      else if (bound.ends.some((e, k) => e !== edge.ends[k] && keysBefore.has(e))) moved.push(edge.text);
    });
  }
  // a Wardley pipeline belongs to the component of its name: renaming or removing the
  // component alone leaves an untouched pipeline without it
  if (notation === "wardley") {
    const named = (graph: ModelGraph, type: string): Set<string> =>
      new Set(graph.nodes.filter((n) => n.type === type).map(labelOf));
    const componentsBefore = named(was.graph, "component");
    const componentsAfter = named(now.graph, "component");
    for (const pipeline of named(outside, "pipeline")) {
      if (
        componentsBefore.has(pipeline) &&
        !componentsAfter.has(pipeline) &&
        named(now.graph, "pipeline").has(pipeline)
      )
        moved.push(`pipeline ${pipeline}`);
    }
  }

  // 3. a name on the canvas twice: Wardley renames the second one ("X 2", a
  //    diagnostic of its own), Event Storming binds every arrow to the first
  const duplicates: string[] = [];
  const duplicateDiagnostics = [...fresh.outside, ...fresh.inside].filter((d) => d.kind === "duplicate");
  if (notation === "event-storming") {
    const stickies = (graph: ModelGraph): ModelNode[] =>
      graph.nodes.filter((n) => !STORM_NOT_STICKY.has(n.type) && n.name !== undefined);
    const stickiesBefore = stickies(was.graph);
    const stickiesNow = stickies(now.graph);
    const idsBefore = new Set(stickiesBefore.map((n) => n.id));
    const namesBefore = countBy(stickiesBefore, (n) => n.name!);
    const explicit = explicitIds(after);
    for (const [name, n] of countBy(stickiesNow, (n) => n.name!)) {
      if (n < 2 || n <= (namesBefore.get(name) ?? 0)) continue;
      // a repeat that names its own id (the example board's aggregate Order, linked by #id)
      // loses nothing while the arrows by name stay with the sticky they were bound to:
      // the first one of that name, which the board had already
      const same = stickiesNow.filter((s) => s.name === name);
      const first = stickiesBefore.find((s) => s.name === name);
      const repeatsWithIds =
        first !== undefined &&
        same[0]!.id === first.id &&
        same.filter((s) => !idsBefore.has(s.id)).every((s) => explicit.has(s.id));
      if (!repeatsWithIds) duplicates.push(name);
    }
  } else if (duplicateDiagnostics.length > 0) {
    const names = new Set(now.graph.nodes.map(labelOf));
    const renamedCopies = beyond(now.graph.nodes, nodesBefore, nodeKey)
      .map(labelOf)
      .filter((name) => {
        const copy = /^([\s\S]+) \d+$/.exec(name);
        return copy !== null && names.has(copy[1]!);
      });
    duplicates.push(...(renamedCopies.length > 0 ? renamedCopies : uniqueTexts(duplicateDiagnostics)));
  }

  // 4. an untouched line that now reads differently: an arrow, a pin or an
  //    evolve naming an element the edit renamed or removed
  const dangling = fresh.outside.filter((d) => d.kind !== "duplicate");

  if (lost.length > 0 || moved.length > 0 || duplicates.length > 0 || dangling.length > 0) {
    const removedEdges = beyond(edgesWere, edgeCountAfter, (e) => e.key).map((e) => e.text);
    const reasons: string[] = [];
    if (dangling.length > 0) {
      const what = dangling.every((d) => d.kind === "reference")
        ? `would name elements that are no longer on the ${words.canvas}`
        : "would no longer read as written";
      reasons.push(
        `lines outside the edit ${what} (${listed(uniqueTexts(dangling))}): ` +
          "change them in the same edit, with a find that spans them, or keep the name",
      );
    }
    if (duplicates.length > 0) {
      const effect = notation === "wardley" ? "the reader would rename one of them" : "arrows bind to the first one";
      reasons.push(
        `a name would be on the ${words.canvas} twice, and ${effect}: choose a name the ${words.canvas} does not have yet`,
      );
    }
    if (moved.length > 0) {
      const what = notation === "wardley" ? "links or pipelines" : "arrows";
      reasons.push(
        `${what} that lines outside the edit define would belong to another element of the same name: ` +
          "change those lines in the same edit, or keep the name",
      );
    }
    if (lost.length > 0) {
      reasons.push("elements or arrows that lines outside the edit define would be gone, as after an unclosed comment");
    }
    return {
      ok: false,
      code: "text-edit/loss",
      message: `edit_text refused for ${shownPath}: ${reasons.join("; ")}. Nothing was changed; ids lists what would be lost.`,
      ids: [
        ...lost,
        ...moved,
        ...duplicates,
        ...(dangling.length > 0 ? [...removedEdges, ...uniqueTexts(dangling)] : []),
      ],
    };
  }

  const removedNodes = beyond(was.graph.nodes, nodesAfter, nodeKey);
  const addedNodes = beyond(now.graph.nodes, nodesBefore, nodeKey);
  const paired = pairRenames(removedNodes, addedNodes);
  const report: TextEditReport = {
    added: paired.added.map(labelOf),
    removed: paired.removed.map(labelOf),
    renamed: paired.renamed,
    edgesAdded: beyond(edgesNow, edgeCountBefore, (e) => e.key).map((e) => e.text),
    edgesRemoved: beyond(edgesWere, edgeCountAfter, (e) => e.key).map((e) => e.text),
    warnings: uniqueTexts(diagnosticsAfter),
  };
  return { ok: true, text: after, report };
}

/**
 * The elements whose statement starts on `line` of a Wardley Map or Event
 * Storming board: the ones a read of the text up to that line has and a read
 * up to the line before has not (both DSLs give ids in line order); none, as
 * "line <n>", where the line holds no element (an arrow, a comment).
 */
export function elementsOnLine(notation: string, text: string, line: number): string[] {
  const starts = lineStarts(text, false);
  const upTo = (n: number): string => text.slice(0, n < starts.length ? starts[n]! : text.length);
  const known = new Set(read(notation, upTo(line - 1)).graph.nodes.map((n) => n.id));
  const ids = read(notation, upTo(line))
    .graph.nodes.map((n) => n.id)
    .filter((id) => !known.has(id));
  return ids.length > 0 ? ids : [`line ${line}`];
}
