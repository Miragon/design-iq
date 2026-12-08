/**
 * The outline ids off the server's thread (src/application/outline-ids.ts): the
 * element ids a model's outline shows, the only ids a sanitized finding keeps
 * (domain/sanitize.ts), are read where the server reads them. A text over
 * IDS_OFF_THREAD_CHARS goes to the reader the server hands in (src/server.ts:
 * the store's worker, WorkerRunner.graphIds), anything smaller is read here, and
 * a reader that fails falls back to here. The sanitizer keeps exactly the ids it
 * kept before: a differential test against a copy of the old code (idsOf,
 * outlineIds and namedIds as they were at 325a7f3) over the engine kit's fixture
 * folder (packages/model-engines/test/fixtures), the folders the outline-leak
 * test sweeps, every template, the outline-leak test's own documents (its canary
 * documents, the files it breaks on a canary's line and its large model per
 * notation, leak-models.ts), a CRLF copy and a copy cut in half of each, through
 * the reader here and through the worker, and the old namedIds against the new
 * one over every such text's findings, messages that name its ids in every
 * neighbourhood, and random messages. One text near the size cap per notation
 * Claude edits is held to the old ids too, read here and in the worker as the
 * server reads it (its findings are the smaller texts' kinds: the word search
 * does not depend on a text's size). The engine kit's own subjects are built in
 * its test files, which run in their package: K16 holds the worker's graph ids
 * of each to the inline read there. The one case where the ids kept change on
 * purpose, an id that is no string, has its own test at the end. An edit, a dry
 * run, a tidy, a validate and two saves of a board over the threshold answer the
 * same with the server's reader (a large text's ids read in a change worker) as
 * with every text read here.
 *
 * Whether the server's own thread still reads a model graph during a change is
 * server-thread.test.ts's, on the server's CPU profile.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

import { type GraphIds, graphIdsOf, InlineRunner } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { WorkerRunner } from "@designiq/model-engines/node";
import { byExtension, byId } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";

import { KIT_MAX_DOC_BYTES } from "../../../packages/model-engines/test/engine-kit.ts";
import type { RepoContext } from "../src/application/context.ts";
import { type EditEngines, editModel, layoutModel } from "../src/application/edit-model.ts";
import { saveModelText } from "../src/application/models.ts";
import { eachOnce, IDS_OFF_THREAD_CHARS, idsOf, type IdsReader, idsReader } from "../src/application/outline-ids.ts";
import { validateModels } from "../src/application/validate.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { DIAGNOSTICS_CAP, sanitizeFinding } from "../src/domain/sanitize.ts";
import { bpmnProcess, contextFor, makeRepo } from "./fixtures.ts";
import {
  BROKEN_DOCUMENTS,
  canaries,
  CANARY_DOCUMENTS,
  type Case,
  LARGE,
  largeCases,
  markdownWithCanaries,
  teamTopologyForEngine,
  words,
} from "./leak-models.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");

// ── the old code, as it was at 325a7f3 (apps/local/src/application/models.ts idsOf, domain/sanitize.ts) ──

function oldOutlineIds(
  graph:
    | {
        notation?: string;
        nodes: ReadonlyArray<{ id: string; name?: string }>;
        edges: ReadonlyArray<{ id: string; name?: string }>;
      }
    | undefined,
): Set<string> {
  const ids = new Set<string>();
  const edges = graph?.notation === "dmn" ? [] : (graph?.edges ?? []);
  for (const item of [...(graph?.nodes ?? []), ...edges]) {
    if (item.id) ids.add(item.id);
  }
  return ids;
}

function oldIdsOf(path: string, text: string): Set<string> {
  try {
    return oldOutlineIds(extractModelGraph(path, text));
  } catch {
    return new Set();
  }
}

const oldEscape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function oldNamedIds(message: string, ids: ReadonlySet<string> | undefined): string[] {
  if (ids === undefined || ids.size === 0) return [];
  const found: Array<[number, string]> = [];
  for (const id of ids) {
    if (id === "") continue;
    const at = new RegExp(`(?:^|[^A-Za-z0-9_-])(${oldEscape(id)})(?=$|[^A-Za-z0-9_-])`).exec(message);
    if (at) found.push([at.index + at[0].length - id.length, id]);
  }
  found.sort((a, b) => a[0] - b[0] || b[1].length - a[1].length);
  const out: string[] = [];
  for (const [, id] of found) if (!out.includes(id) && out.length < 5) out.push(id);
  return out;
}

// ── the texts ───────────────────────────────────────────────────────────────

interface Text {
  readonly name: string;
  readonly path: string;
  readonly text: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/**
 * The engine kit's fixture folder and the folders the outline-leak test sweeps (a `.cm` web fixture under a
 * `.cm.json` path, as the kit runs it), every notation's template, the outline-leak test's canary documents, broken
 * files and large models, and a CRLF copy and a copy cut in half of each
 */
function texts(): Text[] {
  const dirs = [
    "process-documentation/processes",
    "packages/notations/test/fixtures",
    "apps/web/test/browser/fixtures",
    "packages/validator/test/fixtures/content-repo",
    "packages/model-engines/test/fixtures",
  ];
  const files: Text[] = dirs
    .flatMap((dir) => walk(join(REPO, dir)))
    .flatMap((file) => {
      const name = relative(REPO, file).split("\\").join("/");
      const path = name.endsWith(".cm") ? `${name}.json` : name;
      return byExtension(path) ? [{ name, path, text: readFileSync(file, "utf8") }] : [];
    });
  const templates = [
    "bpmn",
    "dmn",
    "wardley",
    "team-topology",
    "event-storming",
    "context-map",
    "value-chain",
    "markdown",
    "board",
  ].map((notation) => ({
    name: `template ${notation}`,
    path: `processes/kit${byId(notation)!.extensions[0]}`,
    text: templateFor(notation, "kit", "Kit")!,
  }));
  const documents: Text[] = [
    ...CANARY_DOCUMENTS.map((d) => ({ name: `canary ${d.notation}`, path: d.path, text: d.build(canaries(d.n)) })),
    { name: "canary team-topology for the engine", path: "teams/engine.tt", text: teamTopologyForEngine(canaries(10)) },
    { name: "canary markdown", path: "docs/guide.md", text: markdownWithCanaries(canaries(3)).text },
    ...BROKEN_DOCUMENTS.map((d) => ({ name: `broken ${d.path}`, path: d.path, text: d.build(canaries(d.n)) })),
    ...largeCases(),
  ];
  const base = [...files, ...templates, ...documents];
  for (const notation of ["bpmn", "dmn", "context-map", "board", "value-chain", "team-topology", "wardley"]) {
    assert.ok(
      base.some((t) => byExtension(t.path)?.id === notation),
      `a ${notation} text`,
    );
  }
  return base.flatMap((t) => [
    t,
    { name: `${t.name}, CRLF`, path: t.path, text: t.text.replace(/\r?\n/g, "\r\n") },
    { name: `${t.name}, cut in half`, path: t.path, text: t.text.slice(0, Math.floor(t.text.length / 2)) },
  ]);
}

const TEXTS = texts();

// ── the ids ─────────────────────────────────────────────────────────────────

test("differential: the outline ids of every text are the old code's, read here and in the worker", async () => {
  const worker = new WorkerRunner();
  const offThread = idsReader((path, text) => worker.graphIds(path, text), { threshold: 0 });
  try {
    let withIds = 0;
    for (const t of TEXTS) {
      const old = oldIdsOf(t.path, t.text);
      if (old.size > 0) withIds++;
      assert.deepStrictEqual(idsOf(t.path, t.text), old, `${t.name}: idsOf`);
      assert.deepStrictEqual(await offThread(t.path, t.text), old, `${t.name}: through the worker`);
    }
    assert.ok(withIds > 50, `the texts name ids (${withIds} of ${TEXTS.length} do)`);
  } finally {
    await worker.close();
  }
});

/** `build(n)` for the largest n whose text stays within 95 % of the size cap, by the bytes of one more element */
function nearCap(build: (n: number) => Case): Case {
  const bytes = (n: number): number => Buffer.byteLength(build(n).text);
  const per = (bytes(800) - bytes(400)) / 400;
  return build(Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes(0)) / per));
}

/** a process of `n` named tasks in a row */
const largeProcess = (n: number): Case => ({
  name: "large bpmn",
  notation: "bpmn",
  path: "processes/large.bpmn",
  text: bpmnProcess(
    "large",
    "Large",
    Array.from(
      { length: n },
      (_, i) =>
        `\n    <bpmn:task id="Task_n${i}" name="${words(i)}" />` +
        `\n    <bpmn:sequenceFlow id="Flow_n${i}" sourceRef="Task_n${i}" targetRef="Task_n${i + 1}" />`,
    ).join(""),
  ),
});

test("differential: near the size cap, a text of each notation Claude edits has the old code's ids, here and in the worker", async () => {
  const worker = new WorkerRunner();
  // as the server reads them: a text this large in the worker
  const reader = idsReader((path, text) => worker.graphIds(path, text));
  try {
    for (const build of [largeProcess, ...Object.keys(ENGINES).map((notation) => LARGE[notation]!)]) {
      const t = nearCap(build);
      assert.ok(t.text.length > IDS_OFF_THREAD_CHARS * 10, `${t.name}: near the cap (${t.text.length} characters)`);
      const old = oldIdsOf(t.path, t.text);
      assert.ok(old.size > 0, `${t.name}: its outline ids (${old.size})`);
      assert.deepStrictEqual(idsOf(t.path, t.text), old, `${t.name}: idsOf`);
      assert.deepStrictEqual(await reader(t.path, t.text), old, `${t.name}: through the worker`);
    }
  } finally {
    await worker.close();
  }
});

// ── the sanitizer ───────────────────────────────────────────────────────────

/** the ids a finding with `message` keeps, as the sanitizer gives them */
const kept = (message: string, ids: ReadonlySet<string> | undefined): readonly string[] =>
  sanitizeFinding({ severity: "WARN", ruleId: "refs/dangling", file: "f", message }, ids ? { ids } : {}).elements;

/** messages that name `id` in every neighbourhood the old pattern tells apart */
function around(id: string, other: string): string[] {
  return [
    id,
    `${id} `,
    ` ${id}`,
    `x${id}`,
    `${id}x`,
    `-${id}`,
    `${id}-`,
    `_${id}`,
    `${id}_`,
    `9${id}`,
    `${id}9`,
    `.${id}.`,
    `(${id})`,
    `"${id}"`,
    `'${id}': ${other}`,
    `é${id}é`,
    `😀${id}😀`,
    `\n${id}\r\n`,
    `${id}${id}`,
    `x${id} ${id}`,
    `${id.slice(0, -1)} ${id.slice(1)}`,
    `element ${other} names ${id}, which is gone`,
    `${other}${id} and ${id}${other}`,
  ];
}

test("differential: every finding of every fixture keeps the ids the old sanitizer kept", () => {
  let compared = 0;
  for (const t of TEXTS) {
    const ids = oldIdsOf(t.path, t.text);
    let findings: readonly { message: string }[];
    try {
      findings = checkModel(t.text, { path: t.path, models: [], modelsFolder: "processes" }) ?? [];
    } catch {
      findings = [];
    }
    const listed = [...ids];
    const messages = [
      ...findings.map((f) => f.message),
      ...listed.slice(0, 40).flatMap((id, i) => around(id, listed[(i + 1) % listed.length]!)),
      listed.slice(0, 8).join(" "),
      listed.slice(0, 8).reverse().join(", "),
    ];
    for (const message of messages) {
      assert.deepStrictEqual(kept(message, ids), oldNamedIds(message, ids), `${t.name}: a message's ids`);
      compared++;
    }
  }
  assert.ok(compared > 10_000, `${compared} messages compared`);
});

/** mulberry32: a seeded PRNG, so a failure repeats */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("differential: random messages over ids of every shape keep the ids the old sanitizer kept", () => {
  const POOL = [
    "a",
    "ab",
    "abc",
    "b",
    "a-b",
    "a_b",
    "a.b",
    "A",
    "Task_1",
    "Task_10",
    "Task_1_di",
    "Flow_1",
    "x y",
    "(p)",
    "[q]",
    "a+b",
    "$1",
    "^",
    "a\\b",
    "é",
    "Ünï",
    "😀",
    "id😀",
    "-",
    "_",
    "1",
    "",
  ];
  const BETWEEN = [" ", "-", "_", ".", ",", ":", "(", ")", '"', "'", "é", "😀", "\n", "\r", "\t", "x", "1", "", ""];
  const rnd = prng(0x51d5);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  for (let i = 0; i < 20_000; i++) {
    const ids = new Set(POOL.filter(() => rnd() < 0.4));
    const parts: string[] = [];
    const n = 1 + Math.floor(rnd() * 12);
    for (let j = 0; j < n; j++) parts.push(rnd() < 0.6 ? pick(POOL) : pick(BETWEEN));
    const message = parts.join("");
    const label = `random message ${i} over ${ids.size} ids`;
    assert.deepStrictEqual(kept(message, ids), oldNamedIds(message, ids), label);
  }
  assert.deepStrictEqual(kept("a b", undefined), oldNamedIds("a b", undefined), "no ids");
  assert.deepStrictEqual(kept("a b", new Set()), oldNamedIds("a b", new Set()), "an empty set");
});

// ── the reader ──────────────────────────────────────────────────────────────

const BOARD = "processes/large.board";

/** a board of `n` notes and a model node that names a model the repository does not have (a refs/dangling WARN) */
function board(n: number): string {
  const codec = docCodecForPath(BOARD)!;
  const elements: Record<string, Record<string, unknown>> = {
    n_gone: { kind: "node", type: "model", file: "processes/gone.bpmn", x: 0, y: 0, width: 800, height: 540, z: "a" },
  };
  for (let i = 0; i < n; i++) {
    const id = `n_${String(i).padStart(8, "0")}`;
    elements[id] = {
      kind: "node",
      type: "text",
      text: `Note ${id}`,
      x: 1_000 + (i % 100) * 400,
      y: 1_000 + Math.floor(i / 100) * 240,
      width: 280,
      height: 160,
      z: "b",
    };
  }
  return codec.encode({ elements, meta: { title: "Large", version: 1 } });
}

/**
 * A reader that records what it is asked: here (inline) or off the thread, where `read` reads (the worker's
 * graphIds, or by default graphIdsOf here, what that worker runs)
 */
function recording(
  threshold: number,
  read: (path: string, text: string) => Promise<GraphIds | undefined> = async (path, text) => graphIdsOf(path, text),
) {
  const inline: number[] = [];
  const offThread: number[] = [];
  const reader = idsReader(
    async (path, text) => {
      offThread.push(text.length);
      return read(path, text);
    },
    {
      threshold,
      inline: (path, text) => {
        inline.push(text.length);
        return idsOf(path, text);
      },
    },
  );
  return { reader, inline, offThread };
}

test("the reader reads a text up to the threshold here, a larger one off the thread, and here again when that fails", async () => {
  const path = "processes/kit.cm.json";
  const text = templateFor("context-map", "kit", "Kit")!;
  const expected = oldIdsOf(path, text);
  const small = recording(text.length);
  assert.deepStrictEqual(await small.reader(path, text), expected, "up to the threshold");
  assert.deepStrictEqual([small.inline.length, small.offThread.length], [1, 0], "read here");
  const large = recording(text.length - 1);
  assert.deepStrictEqual(await large.reader(path, text), expected, "over it");
  assert.deepStrictEqual([large.inline.length, large.offThread.length], [0, 1], "read off the thread");
  const failing = idsReader(() => Promise.reject(new Error("the worker stopped")), { threshold: 0 });
  assert.deepStrictEqual(await failing(path, text), expected, "a failing reader: read here");
  assert.ok(IDS_OFF_THREAD_CHARS >= 100_000 && IDS_OFF_THREAD_CHARS <= 1_000_000, "the threshold");
});

test("eachOnce reads a text once, by its path and content, and keeps nothing between changes", async () => {
  let reads = 0;
  const counted: IdsReader = async (path, text) => (reads++, idsOf(path, text));
  const once = eachOnce(counted);
  const text = templateFor("context-map", "kit", "Kit")!;
  const copy = `${text} `.slice(0, -1);
  await Promise.all([once("processes/a.cm.json", text), once("processes/a.cm.json", copy)]);
  assert.equal(reads, 1, "the same text twice, a copy of it included: read once");
  await once("processes/b.cm.json", text);
  assert.equal(reads, 2, "another path: read again");
  await eachOnce(counted)("processes/a.cm.json", text);
  assert.equal(reads, 3, "another change reads it again");
});

const ENGINES_HERE: EditEngines = {
  bpmn: { run: () => Promise.reject(new Error("no BPMN here")) } as unknown as EditEngines["bpmn"],
  runner: new InlineRunner(ENGINES),
  registry: ENGINES,
};

/**
 * The same call in a fresh repository holding `files`, once with `reader` and once without one (every text read
 * here): its answer or its refusal, the repository's root and id in it made the same
 */
async function both<T>(
  files: Record<string, string>,
  reader: IdsReader,
  call: (ctx: RepoContext) => Promise<T>,
): Promise<{ withReader: unknown; withDefault: unknown }> {
  const settle = async (ctx: RepoContext): Promise<unknown> => {
    let out: unknown;
    try {
      out = { answer: await call(ctx) };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      out = { refusal: { code: e.code, message: e.message, facts: e.facts } };
    }
    const json = JSON.stringify(out)
      .replaceAll(JSON.stringify(ctx.repo.root).slice(1, -1), "<root>")
      .replaceAll(JSON.stringify(ctx.id).slice(1, -1), "<repo>");
    return JSON.parse(json) as unknown;
  };
  return {
    withReader: await settle({ ...contextFor(makeRepo(files)), ids: reader }),
    withDefault: await settle(contextFor(makeRepo(files))),
  };
}

test("edit_model, layout_model, validate and a save over the threshold: every outline id read goes to the worker", async () => {
  const text = board(2_500);
  assert.ok(text.length > IDS_OFF_THREAD_CHARS, "the board lies over the threshold");
  const threshold = IDS_OFF_THREAD_CHARS;
  const calls: [string, (ctx: RepoContext) => Promise<unknown>][] = [
    [
      "edit_model",
      (ctx) =>
        editModel(ctx, ENGINES_HERE, {
          path: BOARD,
          ops: [
            { op: "add", kind: "note", text: "Large", as: "$large" },
            { op: "connect", source: "n_00000000", target: "$large", label: "feeds" },
          ],
        }),
    ],
    ["edit_model, a dry run", (ctx) => editModel(ctx, ENGINES_HERE, { path: BOARD, ops: [], dryRun: true })],
    ["layout_model", (ctx) => layoutModel(ctx, ENGINES_HERE, { path: BOARD, mode: "tidy" })],
    ["validate", (ctx) => validateModels(ctx, { path: BOARD })],
    [
      "the text lane's save",
      async (ctx) => {
        const stored = await ctx.store.read(ctx.repo, BOARD);
        return saveModelText(ctx, {
          path: BOARD,
          content: stored.content.replace('"title":"Large"', '"title":"Larger"'),
          baseVersion: stored.baseVersion,
          lint: "warn",
        });
      },
    ],
    [
      "a save the gate refuses",
      async (ctx) => {
        const stored = await ctx.store.read(ctx.repo, BOARD);
        return saveModelText(ctx, {
          path: BOARD,
          content: `${stored.content}not a line of a board\n`,
          baseVersion: stored.baseVersion,
        });
      },
    ],
  ];
  // the server's reader: a large text's ids read in a change worker (src/server.ts), against every text read here
  const worker = new WorkerRunner();
  try {
    for (const [what, call] of calls) {
      const r = recording(threshold, (path, text) => worker.graphIds(path, text));
      const { withReader, withDefault } = await both({ [BOARD]: text }, r.reader, call);
      assert.deepStrictEqual(withReader, withDefault, `${what}: the same answer as with every text read here`);
      assert.deepStrictEqual(
        r.inline.filter((chars) => chars > threshold),
        [],
        `${what}: no large text read here`,
      );
      assert.ok(r.offThread.length > 0, `${what}: its outline ids came from the worker`);
    }
  } finally {
    await worker.close();
  }
});

// ── validate's findings ─────────────────────────────────────────────────────

/** a board of `n` model nodes that each name a model the repository does not have: `n` refs/dangling WARNs */
function dangling(n: number): string {
  const elements: Record<string, Record<string, unknown>> = {};
  for (let i = 0; i < n; i++) {
    const id = `m_${String(i).padStart(4, "0")}`;
    elements[id] = {
      kind: "node",
      type: "model",
      file: `processes/gone-${i}.bpmn`,
      x: i,
      y: 0,
      width: 8,
      height: 5,
      z: "a",
    };
  }
  return docCodecForPath(BOARD)!.encode({ elements, meta: { title: "Gone", version: 1 } });
}

/** a set of outline ids that counts how often the sanitizer searches a message for them (it iterates the set) */
class Searched extends Set<string> {
  readonly count: { searches: number };
  constructor(ids: Iterable<string>, count: { searches: number }) {
    super(ids);
    this.count = count;
  }
  override [Symbol.iterator](): SetIterator<string> {
    this.count.searches++;
    return super[Symbol.iterator]();
  }
}

test("validate sanitizes only the findings it returns, and answers as if it had sanitized them all", async () => {
  const flows = Array.from(
    { length: 30 },
    (_, i) => `\n    <bpmn:sequenceFlow id="Flow_gone_${i}" sourceRef="Task_1" targetRef="Task_gone_${i}" />`,
  ).join("");
  const files = {
    "processes/a-few.board": dangling(3),
    "processes/many.board": dangling(150),
    "processes/order.bpmn": bpmnProcess("order", "Order", flows),
    "processes/teams.tt": templateFor("team-topology", "teams", "Teams")!,
  };
  const count = { searches: 0 };
  const ctx: RepoContext = {
    ...contextFor(makeRepo(files)),
    ids: async (path, text) => new Searched(idsOf(path, text), count),
  };

  // every finding sanitized: what the answer of any cap is cut from
  const all = await validateModels(ctx, { cap: Number.MAX_SAFE_INTEGER });
  assert.ok(
    all.errors >= 30 && all.warnings >= 150,
    `ERRORs and WARNs in several files (${all.errors}, ${all.warnings})`,
  );
  assert.equal(all.diagnostics.length, all.errors + all.warnings, "uncapped: every finding");
  for (const cap of [undefined, 0, 1, 2, 5, 29, 31, 40, 179, 1_000]) {
    count.searches = 0;
    const shown = cap ?? DIAGNOSTICS_CAP;
    const out = await validateModels(ctx, cap === undefined ? {} : { cap });
    assert.deepStrictEqual(
      out,
      { ...all, diagnostics: all.diagnostics.slice(0, shown), more: Math.max(0, all.diagnostics.length - shown) },
      `validate, the cap ${shown}: the first ${shown} of every finding sanitized, ERRORs first`,
    );
    assert.ok(count.searches <= shown, `the cap ${shown}: ${count.searches} findings searched for outline ids`);
  }

  count.searches = 0;
  const one = await validateModels(ctx, { path: "processes/many.board" });
  assert.deepStrictEqual([one.warnings, one.diagnostics.length, one.more], [150, DIAGNOSTICS_CAP, 130]);
  assert.ok(
    one.diagnostics.every((d) => d.elements.length === 1),
    "every finding shown keeps the model node it names",
  );
  assert.ok(count.searches <= DIAGNOSTICS_CAP, `one file: ${count.searches} findings searched for outline ids`);
});

// ── ids that are no strings ─────────────────────────────────────────────────

test("an id that is no string is no outline id: validate answers, and no finding keeps one", async () => {
  // the JSON notations' extractors pass a file's raw id on, so a number or an array reaches the graph; the old
  // sanitizer threw on such an id (validate failed with a TypeError), the one case where the ids kept change
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  const team = (id: unknown) => ({
    id,
    type: "stream-aligned",
    label: "Team",
    position: { x: 0, y: 0 },
    size: { width: 100, height: 60 },
  });
  const step = (id: unknown) => ({
    id,
    elementType: "step",
    name: "Step",
    bounds: { x: 0, y: 0, width: 100, height: 60 },
  });
  const files: Record<string, [string, string]> = {
    "processes/teams.tt": [
      json({ version: 3, title: "Teams", nodes: [team("team-a"), team(5), team(["1"])], interactions: [], flows: [] }),
      "team-a",
    ],
    "processes/chain.vc.json": [
      json({
        schemaVersion: 1,
        meta: { name: "Chain" },
        elements: [step("step-a"), step(7), step(["1"])],
        connections: [],
      }),
      "step-a",
    ],
  };
  const worker = new WorkerRunner();
  const offThread = idsReader((path, text) => worker.graphIds(path, text), { threshold: 0 });
  try {
    for (const [path, [text, id]] of Object.entries(files)) {
      const graph = extractModelGraph(path, text);
      assert.ok(
        graph?.nodes.some((n) => typeof n.id !== "string"),
        `${path}: precondition, its graph carries an id that is no string`,
      );
      assert.deepStrictEqual([...idsOf(path, text)], [id], `${path}: its outline ids, read here`);
      assert.deepStrictEqual([...(await offThread(path, text))], [id], `${path}: its outline ids, read in the worker`);
    }
  } finally {
    await worker.close();
  }
  const ctx = contextFor(makeRepo(Object.fromEntries(Object.entries(files).map(([path, [text]]) => [path, text]))));
  const out = await validateModels(ctx, { cap: 1_000 });
  assert.ok(out.errors > 0, "the schema checks find the ids");
  for (const d of out.diagnostics) {
    for (const e of d.elements) assert.equal(typeof e, "string", `${d.file} ${d.ruleId}: an element kept is a string`);
  }
});
