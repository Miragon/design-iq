/**
 * The leak test and the canary sweep for the outline (docs/local-designiq-design.md#ci-tests):
 * every view of every model in process-documentation/processes, of every
 * notation's template and of the repository's other fixtures stays within its
 * budget and carries no file syntax ("<dmn:", "\"position\"", "\"waypoints\"",
 * "\"bounds\"", "{\"kind\":\"node\"") and no coordinate brackets, except on
 * the requested element's own DSL lines in view element (Wardley, Event
 * Storming) and in the requested Markdown section's page. Canaries are random
 * strings planted where nothing is meant to be shown (comments, DI, extension
 * elements, unused attributes), in files broken on the canary's line and past
 * the cut of a type, a pattern or a role list a file writes as free text; a
 * failure names the fixture and the view, never a canary.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

import { InlineRunner } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { byExtension, byId } from "@designiq/notations";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { markdownSections } from "@designiq/notations/markdown";
import { templateFor } from "@designiq/notations/templates";

import { type EditEngines, editModel, layoutModel } from "../src/application/edit-model.ts";
import { CUT_NOTE, utf8Bytes } from "../src/domain/outline/budget.ts";
import { outline } from "../src/domain/outline/index.ts";
import { OUTLINE_BUDGET, type OutlineResult, type OutlineView, SECTION_PAGE } from "../src/domain/outline/types.ts";
import { canaryFragments, contextFor, makeRepo } from "./fixtures.ts";
import {
  boardWithCanaries,
  BROKEN_DOCUMENTS,
  canaries,
  CANARY_DOCUMENTS,
  type Case,
  contextMapWithCanaries,
  dmnWithCanaries,
  json,
  largeCases,
  markdownWithCanaries,
  teamTopologyForEngine,
  valueChainWithCanaries,
} from "./leak-models.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");

const SYNTAX = [
  "<dmn:",
  "<bpmn:",
  "<?xml",
  "<definitions",
  "dmndi:",
  "dc:Bounds",
  "di:waypoint",
  '"position"',
  '"waypoints"',
  '"bounds"',
  '{"kind":"node"',
  '"kind":"edge"',
  '"format":"structured-model"',
];
const COORDINATES = /\[\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?/;
const DSL_LINE = /^ {2}L(\d+)(?: \(its first \d+ characters\))?: (.*)$/;
const DSL_NOTATIONS = new Set(["wardley", "event-storming"]);

const label = (c: Case, view: OutlineView): string => `${c.name} get_outline ${JSON.stringify(view)}`;

/** what the outline may not carry, as a message naming the fixture and view; undefined when clean */
function problems(c: Case, view: OutlineView, result: OutlineResult, budget = OUTLINE_BUDGET): string[] {
  const where = label(c, view);
  if (!result.ok) {
    const found: string[] = [];
    if (utf8Bytes(result.message) > 1024) found.push(`${where}: refusal message over 1 KB`);
    if (SYNTAX.some((s) => result.message.includes(s))) found.push(`${where}: refusal message carries file syntax`);
    return found;
  }
  const found: string[] = [];
  const limit = view.kind === "section" ? SECTION_PAGE : budget;
  if (utf8Bytes(result.text) > limit) found.push(`${where}: over its budget`);
  const lines = result.text.split("\n");
  const notationLabel = byId(c.notation)!.label;
  if (!lines[0]!.startsWith(`${c.path} · ${notationLabel} · `))
    found.push(`${where}: header is not "<path> · <label> · <counts>"`);
  if (result.truncated && !/^\+\d+ more .*\(use /.test(lines[lines.length - 1]!)) {
    found.push(`${where}: truncated without a last "+N more … (use …)" line`);
  }
  // a section's page is the file's text by design: only its two header lines are checked
  const checked = view.kind === "section" ? lines.slice(0, 2) : lines;
  const fileLines = c.text.split(/\r?\n/);
  for (const [index, line] of checked.entries()) {
    const dsl = view.kind === "element" && DSL_NOTATIONS.has(c.notation) ? DSL_LINE.exec(line) : null;
    if (dsl) {
      if (!c.text.includes(dsl[2]!)) found.push(`${where}: DSL line ${index} is not an exact part of the file`);
      if (!fileLines[Number(dsl[1]) - 1]?.includes(dsl[2]!))
        found.push(`${where}: DSL line ${index} is not on the line it names`);
      continue;
    }
    if (SYNTAX.some((s) => line.includes(s))) found.push(`${where}: line ${index} carries file syntax`);
    if (COORDINATES.test(line)) found.push(`${where}: line ${index} carries coordinates`);
  }
  return found;
}

/** the element ids a case's views are run on: from the overview (unbounded) and the graph */
function idsOf(c: Case): string[] {
  const ids = new Set<string>();
  const full = outline({
    notation: c.notation,
    path: c.path,
    text: c.text,
    view: { kind: "overview" },
    budget: 10_000_000,
  });
  if (full.ok) {
    for (const line of full.text.split("\n").slice(1)) {
      const link = /^\s+(\S+): \S+ -> /.exec(line);
      if (link) ids.add(link[1]!);
      else if (/^\s+\S+ \S+/.test(line) && !line.includes(" -> ")) ids.add(line.trim().split(" ")[1]!);
      const section = /^\s*(s\d+) /.exec(line);
      if (section) ids.add(section[1]!);
    }
  }
  if (c.notation === "markdown") for (const s of markdownSections(c.text)) ids.add(s.id);
  try {
    const graph = extractModelGraph(c.notation, c.text);
    for (const node of graph?.nodes ?? []) if (typeof node.id === "string") ids.add(node.id);
    if (graph && c.notation === "dmn")
      for (const d of deriveDecision(graph).decisions) for (const r of d.rules) ids.add(r.id);
  } catch {
    /* an unreadable file has no ids */
  }
  ids.delete("");
  return [...ids].slice(0, 40);
}

/** every view of a case, over its ids */
function views(c: Case): OutlineView[] {
  const ids = idsOf(c);
  const all: OutlineView[] = [
    { kind: "overview" },
    { kind: "find", text: "a" },
    { kind: "find", text: ids[0] ?? "x" },
    { kind: "find", text: "zz-no-such-thing" },
    { kind: "element", id: "zz-no-such-thing" },
    { kind: "rules" },
    { kind: "rules", from: 2, to: 3 },
    { kind: "rules", from: 99_999 },
    { kind: "section", id: "s1" },
  ];
  for (const id of ids) {
    all.push({ kind: "element", id }, { kind: "around", id }, { kind: "around", id, depth: 3 }, { kind: "scope", id });
    if (c.notation === "markdown") all.push({ kind: "section", id }, { kind: "section", id, page: 2 });
  }
  return all;
}

function sweep(c: Case, extra?: (view: OutlineView, result: OutlineResult) => string[]): string[] {
  const found: string[] = [];
  for (const view of views(c)) {
    const result = outline({ notation: c.notation, path: c.path, text: c.text, view });
    found.push(...problems(c, view, result), ...(extra?.(view, result) ?? []));
  }
  return found;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function filesUnder(...dirs: string[]): Case[] {
  return dirs
    .flatMap((dir) => walk(join(REPO, dir)))
    .flatMap((file) => {
      const notation = byExtension(file);
      if (!notation) return [];
      const path = relative(REPO, file).split("\\").join("/");
      return [{ name: path, notation: notation.id, path, text: readFileSync(file, "utf8") }];
    });
}

test("every model in process-documentation/processes: BPMN goes to the engine, every other view is clean", () => {
  const cases = filesUnder("process-documentation/processes");
  assert.ok(cases.some((c) => c.notation === "dmn") && cases.some((c) => c.notation === "event-storming"));
  const found: string[] = [];
  for (const c of cases) {
    if (c.notation === "bpmn") {
      const result = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
      assert.equal(result.ok, false, c.name);
      assert.equal(!result.ok && result.code, "outline/not-supported", c.name);
      continue;
    }
    const overview = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    assert.ok(overview.ok, `${c.name}: the overview reads`);
    found.push(...sweep(c));
  }
  assert.deepEqual(found, []);
});

test("every notation's template outlines cleanly (BPMN's is the engine's)", () => {
  const found: string[] = [];
  for (const notation of [
    "bpmn",
    "dmn",
    "wardley",
    "team-topology",
    "event-storming",
    "context-map",
    "value-chain",
    "markdown",
    "board",
  ]) {
    const text = templateFor(notation, "new-model", "New model");
    assert.ok(text !== undefined, notation);
    const descriptor = byId(notation)!;
    const c: Case = {
      name: `template ${notation}`,
      notation,
      path: `models/new-model${descriptor.extensions[0]}`,
      text,
    };
    const result = outline({ notation, path: c.path, text, view: { kind: "overview" } });
    if (notation === "bpmn") {
      assert.equal(!result.ok && result.code, "outline/not-supported");
      continue;
    }
    assert.ok(result.ok, `${c.name}: the overview reads`);
    assert.ok(result.ok && result.text.includes("New model"), `${c.name}: the title shows`);
    found.push(...sweep(c));
  }
  assert.deepEqual(found, []);
});

test("the repository's other fixtures of every notation outline cleanly", () => {
  const cases = filesUnder(
    "packages/notations/test/fixtures",
    "apps/web/test/browser/fixtures",
    "packages/validator/test/fixtures/content-repo",
  ).filter((c) => c.notation !== "bpmn");
  for (const notation of [
    "dmn",
    "wardley",
    "team-topology",
    "event-storming",
    "context-map",
    "value-chain",
    "markdown",
  ]) {
    assert.ok(
      cases.some((c) => c.notation === notation),
      `a ${notation} fixture`,
    );
  }
  const found: string[] = [];
  for (const c of cases) found.push(...sweep(c));
  assert.deepEqual(found, []);
});

// ── canaries ────────────────────────────────────────────────────────────────

function noCanary(c: Case, planted: readonly string[], exempt?: (view: OutlineView, canary: string) => boolean) {
  return (view: OutlineView, result: OutlineResult): string[] => {
    const text = result.ok ? result.text : result.message;
    return planted.flatMap((canary, index) =>
      text.includes(canary) && !exempt?.(view, canary) ? [`${label(c, view)}: canary #${index} leaked`] : [],
    );
  };
}

test("canaries in comments, DI, extension elements and unused attributes never reach an outline", () => {
  const found: string[] = [];
  const planted: Array<{ c: Case; k: string[]; shown: Set<string> }> = [];
  /** `shown`: the canaries planted in a slot the outline shows on purpose (a name), held to the budget instead */
  const make = (
    notation: string,
    path: string,
    build: (k: string[]) => string,
    n: number,
    shown: readonly number[] = [],
  ): void => {
    const k = canaries(n);
    planted.push({
      c: { name: `canary ${notation}`, notation, path, text: build(k) },
      k,
      shown: new Set(shown.map((i) => k[i]!)),
    });
  };
  for (const d of CANARY_DOCUMENTS) make(d.notation, d.path, d.build, d.n, d.shown);
  for (const { c, k, shown } of planted) {
    const overview = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    assert.ok(overview.ok, `${c.name}: the overview reads`);
    for (const canary of shown) assert.ok(overview.text.includes(canary), `${c.name}: a name the outline shows`);
    found.push(
      ...sweep(
        c,
        noCanary(c, k, (_view, canary) => shown.has(canary)),
      ),
    );
  }
  assert.deepEqual(found, []);
});

test("a Team Topology interaction's mode shows only as one of the notation's three, never as the file's text", () => {
  // a file the schema model refuses can carry any string as a mode: one seated on two teams (so it
  // reaches the overview, the team's neighbours and view around) and one on no team
  const k = canaries(2);
  const team = (id: string, type: string, y: number) => ({
    id,
    type,
    label: id,
    position: { x: 0, y },
    size: { width: 100, height: 50 },
  });
  const text = json({
    version: 3,
    title: "Modes",
    nodes: [team("a", "stream-aligned", 0), team("b", "platform", 100)],
    interactions: [
      { id: "i", mode: `${k[0]}${"x".repeat(600)}`, position: { x: 40, y: 40 }, size: { width: 20, height: 70 } },
      { id: "j", mode: k[1], position: { x: 900, y: 900 }, size: { width: 20, height: 20 } },
      { id: "s", mode: "x-as-a-service", position: { x: 70, y: 40 }, size: { width: 20, height: 70 } },
    ],
    flows: [],
    annotations: [],
  });
  const c: Case = { name: "team-topology modes", notation: "team-topology", path: "teams/modes.tt", text };
  const long = (view: OutlineView, result: OutlineResult): string[] => {
    const shown = result.ok ? result.text : result.message;
    return /x{120}/.test(shown) ? [`${label(c, view)}: a run of the mode's text reached the outline`] : [];
  };
  const found = sweep(c, (view, result) => [...noCanary(c, k)(view, result), ...long(view, result)]);
  assert.deepEqual(found, []);
  // a mode the notation knows still shows, in the overview and among the team's neighbours
  const overview = outline({ notation: c.notation, path: c.path, text, view: { kind: "overview" } });
  assert.ok(overview.ok && overview.text.includes("x-as-a-service: b provides to a"));
  const element = outline({ notation: c.notation, path: c.path, text, view: { kind: "element", id: "a" } });
  assert.ok(element.ok && element.text.includes("uses x-as-a-service from b (s)"));
});

/** `text` with every canary of `planted` whole or in part (canaryFragments) named by its index, never by itself */
function inPart(where: string, text: string, planted: readonly string[]): string[] {
  return planted.flatMap((canary, index) =>
    canaryFragments(canary).some((f) => text.includes(f))
      ? [`${where}: canary #${index} leaked, whole or in part`]
      : [],
  );
}

/** a long text a file writes where a kind word belongs: 130 characters, then the canary */
const pastTheCut = (canary: string): string => `${"x".repeat(130)}${canary}`;

/**
 * The documents whose type, kind, pattern or role list is free text in a file the schema model refuses (a Team
 * Topology team's type, a Value Chain element's and connection's type, a Context Map relationship's pattern and
 * roles, a board node's type), each a long text with a canary past the cut; and a long title, cut the same way
 */
const LONG_FIELDS: ReadonlyArray<{ notation: string; path: string; n: number; build: (k: string[]) => string }> = [
  {
    notation: "team-topology",
    path: "teams/long-types.tt",
    n: 2,
    build: (k) =>
      json({
        version: 3,
        title: pastTheCut(k[0]!),
        nodes: [
          {
            id: "team_a",
            type: pastTheCut(k[1]!),
            label: "Checkout",
            position: { x: 0, y: 0 },
            size: { width: 9, height: 9 },
          },
          {
            id: "team_b",
            type: "platform",
            label: "Platform",
            position: { x: 0, y: 99 },
            size: { width: 9, height: 9 },
          },
        ],
        interactions: [],
        flows: [],
        annotations: [],
      }),
  },
  {
    notation: "value-chain",
    path: "chains/long-types.vc.json",
    n: 3,
    build: (k) =>
      json({
        schemaVersion: 1,
        meta: { name: pastTheCut(k[0]!) },
        elements: [
          { id: "step-a", elementType: pastTheCut(k[1]!), name: "Order", bounds: { x: 0, y: 0, width: 9, height: 9 } },
          { id: "step-b", elementType: "step", name: "Deliver", bounds: { x: 20, y: 0, width: 9, height: 9 } },
        ],
        connections: [{ id: "seq-1", connectionType: pastTheCut(k[2]!), source: "step-a", target: "step-b" }],
      }),
  },
  {
    notation: "context-map",
    path: "maps/long-patterns.cm.json",
    n: 3,
    build: (k) =>
      json({
        version: 1,
        title: pastTheCut(k[0]!),
        contexts: [
          { id: "ctx_a", label: "Orders", position: { x: 0, y: 0 }, size: { width: 9, height: 9 } },
          { id: "ctx_b", label: "Billing", position: { x: 20, y: 0 }, size: { width: 9, height: 9 } },
        ],
        relationships: [
          { id: "rel_ab", from: "ctx_a", to: "ctx_b", pattern: pastTheCut(k[1]!) },
          // each role is cut at 20, but the list is as long as the file makes it: the canary is the 41st
          {
            id: "rel_ba",
            from: "ctx_b",
            to: "ctx_a",
            pattern: "customer-supplier",
            upstreamRoles: [...Array.from({ length: 40 }, () => "OHS"), k[2]!],
          },
        ],
      }),
  },
  {
    notation: "board",
    path: "boards/long-types.board",
    n: 2,
    build: (k) =>
      [
        { format: "structured-model", meta: { title: pastTheCut(k[0]!), version: 1 }, version: 1 },
        { id: "g_1", kind: "node", type: "group", text: "Discovery", x: 0, y: 0, width: 800, height: 600, z: "a" },
        { id: "n_odd", kind: "node", type: pastTheCut(k[1]!), parent: "g_1", x: 1, y: 2, width: 3, height: 4, z: "b" },
      ]
        .map((line) => `${JSON.stringify(line)}\n`)
        .join(""),
  },
];

test("a type, kind, pattern or role list a file writes as free text is cut at 120 characters in every view", () => {
  const found: string[] = [];
  for (const d of LONG_FIELDS) {
    const k = canaries(d.n);
    const c: Case = { name: `long fields ${d.notation}`, notation: d.notation, path: d.path, text: d.build(k) };
    const overview = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    assert.ok(overview.ok, `${c.name}: the overview reads`);
    assert.ok(overview.ok && overview.text.endsWith(CUT_NOTE), `${c.name}: the overview ends in the cut note`);
    found.push(
      ...sweep(c, (view, result) => {
        const shown = result.ok ? result.text : result.message;
        return [
          ...inPart(label(c, view), shown, k),
          ...(/x{120}/.test(shown) ? [`${label(c, view)}: a text past its cut at 120`] : []),
        ];
      }),
    );
  }
  assert.deepEqual(found, []);
});

/**
 * G2 of docs/local-designiq-phase-2.md: one edit_model per engine notation on its
 * canary document, here the operations that rename one of its elements (on the
 * board also the removal of the nodes whose keys of another type a removed line
 * must not name), and every layout mode its engine has
 */
const ENGINE_EDITS: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
  "context-map": [{ op: "set", id: "ctx_a", set: { name: "Orders renamed" } }],
  "value-chain": [
    { op: "set", id: "step-a", set: { name: "Order renamed" } },
    { op: "add", kind: "step", name: "Ship", after: "step-a" },
  ],
  board: [
    { op: "set", id: "n_note", set: { text: "A renamed note" } },
    { op: "remove", ids: ["n_note_file", "n_model_text", "n_image_text"] },
  ],
  "team-topology": [
    { op: "set", id: "team_a", set: { name: "Checkout renamed" } },
    { op: "add", kind: "annotation", text: "A new note", on: "int_ab" },
  ],
  dmn: [
    { op: "set", id: "discount", set: { name: "Discount renamed" } },
    {
      op: "add",
      kind: "rule",
      decision: "discount",
      when: { Input_amount: ">= 50" },
      then: { Output_discount: "0.05" },
      after: "Rule_big",
    },
    // the requirements diagram (PR 11): the knowledge source goes with its authority requirement, both next to
    // canaries; every layout mode below then runs on what is left, repair first, while shapes are missing
    { op: "remove", ids: ["Source_1"] },
  ],
};

test("an edit and every layout of an engine notation's canary document answer without a canary, and outline cleanly", async () => {
  assert.deepEqual(Object.keys(ENGINE_EDITS).sort(), Object.keys(ENGINES).sort(), "an edit for every engine notation");
  /**
   * `shown`: the canaries in a slot the outline shows on purpose (the DMN knowledge source's name); `lint`: the
   * DMN document's DI lacks shapes (dmn/di ERRORs it had before), so its edit saves with lint "warn"
   */
  const documents: Record<
    string,
    { path: string; build: (k: string[]) => string; n: number; shown?: readonly number[]; lint?: "warn" }
  > = {
    "context-map": { path: "maps/canary.cm.json", build: contextMapWithCanaries, n: 6 },
    "value-chain": { path: "chains/canary.vc.json", build: valueChainWithCanaries, n: 6 },
    board: { path: "boards/canary.board", build: boardWithCanaries, n: 8 },
    "team-topology": { path: "teams/canary.tt", build: teamTopologyForEngine, n: 10 },
    dmn: { path: "processes/discount.dmn", build: dmnWithCanaries, n: 27, shown: [8], lint: "warn" },
  };
  const engines: EditEngines = {
    bpmn: { run: () => Promise.reject(new Error("no BPMN here")) } as unknown as EditEngines["bpmn"],
    runner: new InlineRunner(ENGINES),
    registry: ENGINES,
  };
  const found: string[] = [];
  for (const [notation, ops] of Object.entries(ENGINE_EDITS)) {
    const doc = documents[notation];
    assert.ok(doc, `${notation}: a canary document`);
    const k = canaries(doc.n);
    const root = makeRepo({ [doc.path]: doc.build(k) }, { models: doc.path.split("/")[0]! });
    const ctx = contextFor(root);
    const answers = [
      await editModel(ctx, engines, { path: doc.path, ops: [...ops], ...(doc.lint ? { lint: doc.lint } : {}) }),
    ];
    // repair first: after redraw it would find nothing left to draw, and name nothing
    const modes = [...ENGINES[notation]!.layoutModes].sort((a, b) => Number(b === "repair") - Number(a === "repair"));
    for (const mode of modes) {
      answers.push(await layoutModel(ctx, engines, { path: doc.path, mode }));
    }
    if (notation === "dmn") assert.match(JSON.stringify(answers[1]), /"drew /, "dmn: repair draws what the DI lacks");
    const named = new Set((doc.shown ?? []).map((i) => k[i]!));
    for (const [i, answer] of answers.entries()) {
      assert.ok(answer.ok, `${notation}: answer ${i} answered`);
      const shown = JSON.stringify(answer);
      for (const [index, canary] of k.entries()) {
        if (shown.includes(canary)) found.push(`${notation} answer ${i}: canary #${index} leaked`);
      }
    }
    const c: Case = {
      name: `canary ${notation} after an edit and a layout`,
      notation,
      path: doc.path,
      text: readFileSync(join(root, doc.path), "utf8"),
    };
    found.push(
      ...sweep(
        c,
        noCanary(c, k, (_view, canary) => named.has(canary)),
      ),
    );
  }
  assert.deepEqual(found, []);
});

test("a Markdown canary shows only in the page of the section that holds it", () => {
  const k = canaries(3);
  const { text, sectionOf } = markdownWithCanaries(k);
  const c: Case = { name: "canary markdown", notation: "markdown", path: "docs/guide.md", text };
  const exempt = (view: OutlineView, canary: string): boolean =>
    view.kind === "section" && sectionOf.get(canary) === view.id;
  assert.deepEqual(sweep(c, noCanary(c, k, exempt)), []);
  for (const [canary, section] of sectionOf) {
    const page = outline({ notation: "markdown", path: c.path, text, view: { kind: "section", id: section } });
    assert.ok(page.ok && page.text.includes(canary), `${c.name}: view section ${section} shows its own text`);
  }
});

test("a file broken on the canary's line is refused with a rule and a line, never the parser's words", () => {
  const found: string[] = [];
  const broken: Array<{ c: Case; k: string[]; unreadable: boolean }> = [];
  const make = (notation: string, path: string, build: (k: string[]) => string, n: number, unreadable = true): void => {
    const k = canaries(n);
    broken.push({ c: { name: `broken ${notation}`, notation, path, text: build(k) }, k, unreadable });
  };
  for (const d of BROKEN_DOCUMENTS) make(d.notation, d.path, d.build, d.n, d.unreadable);
  for (const { c, k, unreadable } of broken) {
    const result = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    if (unreadable) {
      assert.ok(!result.ok && result.code === "outline/unreadable", `${c.name}: refused as unreadable`);
      assert.ok(
        !result.ok && /: [a-z-]+\/[\w-]+( line \d+)?\. Run validate/.test(result.message),
        `${c.name}: a rule id and a line`,
      );
    }
    found.push(...noCanary(c, k)({ kind: "overview" }, result));
    found.push(...sweep(c, noCanary(c, k)));
  }
  assert.deepEqual(found, []);
});

// ── large models ────────────────────────────────────────────────────────────

test("one large model per notation: its overview is cut to the budget and says what more there is", () => {
  const found: string[] = [];
  for (const c of largeCases()) {
    const view: OutlineView = { kind: "overview" };
    const result = outline({ notation: c.notation, path: c.path, text: c.text, view });
    assert.ok(result.ok, `${c.name}: the overview reads`);
    assert.ok(result.ok && result.truncated, `${c.name}: the overview is cut`);
    found.push(...problems(c, view, result));
    for (const budget of [1024, 2500]) {
      const small = outline({ notation: c.notation, path: c.path, text: c.text, view, budget });
      found.push(...problems(c, view, small, budget));
    }
    for (const wide of [
      { kind: "find", text: "e" },
      { kind: "rules", from: 100 },
    ] satisfies OutlineView[]) {
      found.push(...problems(c, wide, outline({ notation: c.notation, path: c.path, text: c.text, view: wide })));
    }
  }
  assert.deepEqual(found, []);
});

test("the views of a large model stay within the budget too", () => {
  const found: string[] = [];
  for (const c of largeCases()) {
    const ids = idsOf(c).slice(0, 6);
    for (const id of ids) {
      for (const view of [
        { kind: "element", id },
        { kind: "around", id, depth: 3 },
        { kind: "scope", id },
        { kind: "section", id },
      ] satisfies OutlineView[]) {
        found.push(...problems(c, view, outline({ notation: c.notation, path: c.path, text: c.text, view })));
      }
    }
  }
  assert.deepEqual(found, []);
});
