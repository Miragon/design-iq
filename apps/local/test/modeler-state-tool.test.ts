/**
 * modeler_state, the model-visible tool that tells Claude which model each designIQ
 * modeler shows (src/mcp/modeler-tools.ts, domain/modelers.ts stateLine;
 * docs/local-designiq-design.md#tools): by the ids the open results named, one line per
 * id in the order given (what it shows, what it was opened with, since when it shows it,
 * its folder), or without ids the modelers whose model changed most recently on this computer. It
 * reads the records fresh, so a move the view's server process wrote is answered by the
 * model's process at once. Paths, ids, times and folders only: never a file's text,
 * never the widget key, never an argument that is no modeler id. Only the mcpb kind
 * with its widgets and its records registers it. Part of test:portable.
 *
 * A failing assertion names the case, never a canary or the key.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { isModelerId } from "@designiq/contracts/modeler";
import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import { type BpmnEngineRunner, InlineRunner } from "@designiq/model-engines";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { fsModelers } from "../src/adapters/fs/modelers.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import { ageWords } from "../src/domain/modelers.ts";
import type { ServerDeps, WidgetDeps } from "../src/mcp/context.ts";
import { createLocalServer } from "../src/mcp/create-server.ts";
import { INSTRUCTIONS, INSTRUCTIONS_WITH_MODELERS } from "../src/mcp/instructions.ts";
import { BOOT_MARKER } from "../src/mcp/widgets.ts";
import type { Modelers } from "../src/ports/modelers.ts";
import { bpmnProcess, canary, makeRepo } from "./fixtures.ts";
import { FILE_SYNTAX, leaks, type Recorded, Session, type SessionOptions } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const TOOL = "modeler_state";
const MOVED = "widget_modeler_moved";
const X = "processes/order.bpmn";
const Y = "processes/billing.bpmn";
const DMN = "processes/credit.dmn";
const MAP = "processes/maps/tea.owm";
const END =
  "Read a model with get_outline, passing its path and, as root, the folder its line names; never read or print a " +
  "model file yourself.";
/** the closing note when a line says its folder is gone */
const END_GONE =
  "Read a model with get_outline, passing its path and, as root, the folder its line names, unless the line says " +
  "that folder is gone; never read or print a model file yourself.";
/** what a line says of a folder that holds no designIQ content repository any more, in place of its Folder line */
const GONE = (root: string): string =>
  `Its folder ${root} no longer holds a designIQ content repository (renamed, moved or its designiq.yml removed), ` +
  "so do not pass it as root; ask the user where the model is now.";
const HEADER =
  "The designIQ modelers whose model changed most recently on this computer, newest first, from any conversation " +
  "(ask about this conversation's own by their ids):";
const NONE =
  "designIQ keeps no record of a modeler on this computer: none was opened here in the last 90 days, or none could " +
  "be recorded.";
const NONE_READABLE = "designIQ keeps records of modelers on this computer, but none of them can be read.";
const UNKNOWN = (id: string): string =>
  `${id} is not known on this computer: it was opened on another computer, its record was removed as old, or the ` +
  "record cannot be read. Ask the user which model they mean.";
const DESCRIPTION =
  "designIQ modelers: which model each designIQ modeler beside the chat shows now, by the modeler ids the open_* " +
  "results name, or without ids the modelers whose model changed most recently on this computer. The user can open " +
  "other models in a modeler, and after a chat reload a modeler shows the model it showed last, so call this before " +
  "you read, change or discuss the model the user has open. Paths only, never a file's text.";
const TEA = readFileSync(new URL("../../../packages/notations/test/fixtures/tea.owm", import.meta.url), "utf8");
const DMN_TEXT = (planted: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${planted} -->
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="credit" name="Credit" namespace="x">
  <decision id="credit" name="Credit"><decisionTable id="t"><output id="o" typeRef="string"/></decisionTable></decision>
</definitions>
`;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const recorded: Recorded[] = [];
const sessions: Session[] = [];
const canaries = { bpmn: canary(), dmn: canary(), arg: canary() };
let repo = "";

async function open(label: string, opts: SessionOptions): Promise<Session> {
  const s = await Session.open(label, recorded, opts);
  sessions.push(s);
  return s;
}

before(() => {
  const planted = (text: string, c: string): string => text.replace("?>\n", () => `?>\n<!-- ${c} -->\n`);
  repo = realpathSync.native(
    makeRepo({
      [X]: planted(bpmnProcess("order", "Order"), canaries.bpmn),
      [Y]: planted(bpmnProcess("billing", "Billing"), canaries.bpmn),
      [DMN]: DMN_TEXT(canaries.dmn),
      [MAP]: TEA,
    }),
  );
});

after(async () => {
  for (const s of sessions) await s.close().catch(() => undefined);
});

/** a folder that is a content repository (its designiq.yml), as the open call resolves one: a record's root */
function contentRoot(prefix: string): string {
  const root = realpathSync.native(tempDir(prefix));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  return root;
}

/** a line's age, which a run's own clock decides, as AGE */
const aged = (text: string): string => text.replace(/just now|\d+ min ago/g, "AGE");

/** the record of `id` in a state folder, as on disk */
const recordOf = (state: string, id: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(state, "modelers", `${id}.json`), "utf8")) as Record<string, unknown>;

test("by ids: one line per id (switched, same, switched to another notation, never reported, unknown, invalid counted not echoed); structuredContent repeats the text and each row; no canary, no file syntax, no widget key", async () => {
  const state = tempDir("designiq-state-");
  const s = await open("by ids", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: repo, DESIGNIQ_STATE_DIR: state } });
  // the session plays host and widget: it opens, and moves its modelers as their views would
  const opened = async (tool: string, path: string): Promise<{ id: string; repo: string }> => {
    const r = await s.call(tool, { path });
    const id = String(r.structured?.modelerId);
    assert.ok(isModelerId(id), `fixture: ${tool} names a modeler`);
    return { id, repo: String(r.structured?.repo) };
  };
  const switched = await opened("open_modeler", X);
  const repoId = switched.repo;
  await s.app(MOVED, { modeler: switched.id, notation: "bpmn", repo: repoId, path: X, via: "shown" });
  await s.app(MOVED, { modeler: switched.id, notation: "bpmn", repo: repoId, path: Y, via: "open" });
  const same = await opened("open_decision_modeler", DMN);
  await s.app(MOVED, { modeler: same.id, notation: "dmn", repo: repoId, path: DMN, via: "shown" });
  // opened with a process, the user opened a decision in it: the line names what it shows, and what it was opened
  // with in that model's own notation
  const crossed = await opened("open_modeler", Y);
  await s.app(MOVED, { modeler: crossed.id, notation: "bpmn", repo: repoId, path: Y, via: "shown" });
  await s.app(MOVED, { modeler: crossed.id, notation: "dmn", repo: repoId, path: DMN, via: "open" });
  const silent = await opened("open_wardley_modeler", MAP);
  const unknown = "mdl-ZZZZZZZZZZ";

  const r = await s.call(TOOL, {
    ids: [switched.id, "../state", same.id, crossed.id, silent.id, unknown, canaries.arg, switched.id],
  });
  assert.equal(r.isError, false, "answered");
  assert.equal(
    aged(r.text),
    [
      `${switched.id} (BPMN 2.0) shows ${Y}; it was opened with ${X}, and the user opened the other model since. ` +
        `Shown since AGE. Folder: ${repo}`,
      `${same.id} (DMN) shows ${DMN}, the model it was opened with. Shown since AGE. Folder: ${repo}`,
      `${crossed.id} (DMN) shows ${DMN}; it was opened with ${Y} (BPMN 2.0), and the user opened the other model ` +
        `since. Shown since AGE. Folder: ${repo}`,
      `${silent.id} (Wardley Map) shows ${MAP}, the model it was opened with AGE; it may still be loading it. ` +
        `Folder: ${repo}`,
      UNKNOWN(unknown),
      "2 of the ids given are not modeler ids; an id looks like mdl-7KQ2ZX4WPA.",
      END,
    ].join("\n"),
    "one line per id in the order given, once each; the invalid ones counted",
  );
  // structuredContent repeats the text and each row: what the text says and nothing more
  const shownSince = (id: string): unknown => {
    const record = recordOf(state, id);
    return record.reportedAt ?? record.openedAt;
  };
  const row = (id: string, notation: string, label: string, opened: string, shows: string, reported: boolean) => ({
    id,
    known: true,
    notation,
    label,
    root: repo,
    opened,
    shows,
    reported,
    shownSince: shownSince(id),
  });
  // and the text itself, so a client that hands the model structuredContent alone keeps every caveat and hint
  assert.deepEqual(r.structured, {
    text: r.text,
    listed: "ids",
    modelers: [
      row(switched.id, "bpmn", "BPMN 2.0", X, Y, true),
      row(same.id, "dmn", "DMN", DMN, DMN, true),
      // the notation and label of what it shows; those it was opened with only beside them, when they differ
      { ...row(crossed.id, "dmn", "DMN", Y, DMN, true), openedNotation: "bpmn", openedLabel: "BPMN 2.0" },
      row(silent.id, "wardley", "Wardley Map", MAP, MAP, false),
    ],
    unknown: [unknown],
    invalid: 2,
  });
  for (const m of r.structured?.modelers as Array<{ shownSince: string }>) assert.match(m.shownSince, ISO, "ISO times");
  // an argument that is no modeler id is never echoed
  assert.ok(!r.raw.includes("../state"), "the invalid id is not echoed");
  assert.deepEqual(leaks(recorded, [canaries.arg]), [], "the canary passed as an id is not echoed");
  assert.deepEqual(
    leaks(
      recorded.filter((x) => x.where.includes(` ${TOOL}(`)),
      [...FILE_SYNTAX, canaries.bpmn, canaries.dmn, s.key!],
    ),
    [],
    "no file syntax, no canary and no widget key in modeler_state's answers",
  );
});

test("two processes: after the view's process moved, the model's process answers the move at once", async () => {
  const state = tempDir("designiq-state-");
  const keyDir = tempDir("designiq-key-");
  const a = await open("two A", {
    kind: "mcpb",
    ui: true,
    keyDir,
    clientName: "local-agent-mode-test",
    env: { DESIGNIQ_ROOT: repo, DESIGNIQ_STATE_DIR: state },
  });
  const b = await open("two B", {
    kind: "mcpb",
    ui: true,
    keyDir,
    clientName: "claude-ai",
    env: { DESIGNIQ_STATE_DIR: state },
  });
  const id = String((await a.call("open_modeler", { path: X })).structured?.modelerId);
  assert.ok(isModelerId(id), "A names a modeler");
  const before = await a.call(TOOL, { ids: [id] });
  assert.ok(
    aged(before.text).startsWith(
      `${id} (BPMN 2.0) shows ${X}, the model it was opened with AGE; it may still be loading it. Folder: ${repo}\n`,
    ),
    "nothing reported yet, just opened: still loading",
  );
  // the view mounts in B: its first read from the record's folder, its first landing, then another model
  const first = await b.app<{ repo: string }>("get_model_content", { path: X, root: repo, notation: "bpmn" });
  await b.app(MOVED, { modeler: id, notation: "bpmn", repo: first.repo, path: X, via: "shown" });
  await b.app(MOVED, { modeler: id, notation: "bpmn", repo: first.repo, path: Y, via: "open" });
  const after = await a.call(TOOL, { ids: [id] });
  assert.ok(
    aged(after.text).startsWith(
      `${id} (BPMN 2.0) shows ${Y}; it was opened with ${X}, and the user opened the other model since. Shown since AGE. ` +
        `Folder: ${repo}\n`,
    ),
    "A answers B's move at once",
  );
  const recent = await a.call(TOOL);
  assert.equal(recent.structured?.listed, "recent", "without ids: the recent ones");
  assert.equal((recent.structured?.modelers as Array<{ id: string }>)[0]?.id, id, "the one B moved is the newest");
});

test("a modeler of another folder: its line names that folder, and the closing note passes it to get_outline as root", async () => {
  const other = realpathSync.native(makeRepo({ [X]: bpmnProcess("order", "Order of the other folder") }));
  const s = await open("other folder", {
    kind: "mcpb",
    ui: true,
    env: { DESIGNIQ_ROOT: repo, DESIGNIQ_STATE_DIR: tempDir("designiq-state-") },
  });
  const id = String((await s.call("open_modeler", { path: X, root: other })).structured?.modelerId);
  assert.ok(isModelerId(id), "fixture: the open names a modeler");
  const lines = (await s.call(TOOL, { ids: [id] })).text.split("\n");
  assert.ok(lines[0]?.endsWith(` Folder: ${other}`), "the line names the modeler's folder");
  assert.equal(lines.at(-1), END, "the closing note: its path and that folder as root");
  // as the note says: with that folder as root get_outline reads the modeler's model, with the path alone the session's
  assert.match((await s.call("get_outline", { path: X, root: other })).text, /Order of the other folder/);
  assert.doesNotMatch((await s.call("get_outline", { path: X })).text, /Order of the other folder/);
});

test("a modeler whose folder lost its designiq.yml or was renamed: its line says the folder holds no content repository any more and not to pass it as root, its row says gone, the closing note says unless; by ids and without; back in place, the plain line and note again", async () => {
  const parent = realpathSync.native(makeRepo({ [X]: bpmnProcess("order", "Order of the parent") }));
  const models = join(parent, "models");
  mkdirSync(join(models, "processes"), { recursive: true });
  writeFileSync(join(models, "designiq.yml"), "models: processes\n");
  writeFileSync(join(models, X), bpmnProcess("order", "Order of the nested folder"));
  const s = await open("gone folder", {
    kind: "mcpb",
    ui: true,
    env: { DESIGNIQ_ROOT: repo, DESIGNIQ_STATE_DIR: tempDir("designiq-state-") },
  });
  const id = String((await s.call("open_modeler", { path: X, root: models })).structured?.modelerId);
  assert.ok(isModelerId(id), "fixture: the open names a modeler");
  const head = `${id} (BPMN 2.0) shows ${X}, the model it was opened with AGE; it may still be loading it.`;
  const answered = async (args: Record<string, unknown>, label: string, lines: string[]): Promise<void> => {
    const r = await s.call(TOOL, args);
    assert.equal(r.isError, false, `${label}: answered`);
    assert.equal(aged(r.text), lines.join("\n"), label);
    assert.equal(r.structured?.text, r.text, `${label}: structuredContent repeats the text`);
  };
  const rowOf = async (): Promise<Record<string, unknown>> =>
    ((await s.call(TOOL, { ids: [id] })).structured?.modelers as Array<Record<string, unknown>>)[0]!;
  // its designiq.yml removed: get_outline with that root would climb to the parent repository's model
  rmSync(join(models, "designiq.yml"));
  await answered({ ids: [id] }, "removed, by ids", [`${head} ${GONE(models)}`, END_GONE]);
  await answered({}, "removed, without ids", [HEADER, `${head} ${GONE(models)}`, END_GONE]);
  const row = await rowOf();
  assert.deepEqual([row.root, row.folder], [models, "gone"], "removed: the row");
  // renamed
  writeFileSync(join(models, "designiq.yml"), "models: processes\n");
  renameSync(models, `${models}-2024`);
  await answered({ ids: [id] }, "renamed", [`${head} ${GONE(models)}`, END_GONE]);
  assert.equal((await rowOf()).folder, "gone", "renamed: the row");
  // back in its place
  renameSync(`${models}-2024`, models);
  await answered({ ids: [id] }, "back", [`${head} Folder: ${models}`, END]);
  assert.equal((await rowOf()).folder, undefined, "back: no state in the row");
});

test("mcpb only, read-only annotations, description starts designIQ modelers:", async () => {
  const desk = await open("mcpb", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: repo } });
  const { tools } = await desk.client.listTools();
  const t = tools.find((x) => x.name === TOOL);
  assert.ok(t, "mcpb: registered");
  assert.equal(t.title, "What the designIQ modelers show");
  assert.equal(t.description, DESCRIPTION);
  assert.ok(t.description?.startsWith("designIQ modelers: "), "the lead the install dialog drops");
  assert.deepEqual(t.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  // model-visible: no ui meta
  assert.equal((t._meta as { ui?: unknown } | undefined)?.ui, undefined, "model-visible");
  const ids = (t.inputSchema as { properties?: Record<string, Record<string, unknown>> }).properties?.ids;
  assert.deepEqual(Object.keys((t.inputSchema as { properties?: object }).properties ?? {}), ["ids"], "one argument");
  assert.equal(ids?.type, "array");
  assert.equal(ids?.maxItems, 20, "at most twenty ids");
  assert.equal((ids?.items as { maxLength?: number } | undefined)?.maxLength, 40, "each at most 40 characters");
  assert.equal((t.inputSchema as { required?: string[] }).required?.includes("ids") ?? false, false, "optional");
  // the schema refuses more, never echoing what it was given
  const long = `mdl-${canaries.arg}${"A".repeat(20)}`;
  const tooLong = await desk.call(TOOL, { ids: [long] });
  assert.ok(tooLong.isError, "an id longer than 40 characters: refused");
  assert.ok(!tooLong.raw.includes(canaries.arg), "the refusal does not echo it");
  const tooMany = await desk.call(TOOL, { ids: Array.from({ length: 21 }, () => "mdl-ZZZZZZZZZZ") });
  assert.ok(tooMany.isError, "21 ids: refused");
  const plugin = await open("plugin", { kind: "plugin", ui: true, env: { DESIGNIQ_ROOT: repo } });
  const names = (await plugin.client.listTools()).tools.map((x) => x.name);
  assert.ok(!names.includes(TOOL), "plugin: not registered");
  const refused = await plugin.call(TOOL, {});
  assert.ok(refused.isError, "plugin: no such tool");
});

// ── in this process: the clock, the order, the registration ─────────────────

const NOW = Date.parse("2026-12-11T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test("ageWords: just now, minutes below an hour, hours below two days, then days", () => {
  const cases: Array<[number, string]> = [
    [-5000, "just now"],
    [Number.NaN, "just now"],
    [0, "just now"],
    [MIN - 1, "just now"],
    [MIN, "1 min ago"],
    [3 * MIN + 59_000, "3 min ago"],
    [59 * MIN + 59_999, "59 min ago"],
    [HOUR, "1 h ago"],
    [2 * HOUR + 30 * MIN, "2 h ago"],
    [48 * HOUR - 1, "47 h ago"],
    [48 * HOUR, "2 days ago"],
    [89 * DAY, "89 days ago"],
  ];
  for (const [ms, words] of cases) assert.equal(ageWords(ms), words, `${ms} ms`);
});

/** designIQ local in this process, mcpb kind, on its own records and clock; a client to call it */
async function inProcess(opts: {
  modelers?: Modelers;
  /** false: no widgets at all; "none found": the mcpb kind's widgets, but no widget file was found */
  widgets?: boolean | "none found";
  now?: () => Date;
}): Promise<{ client: Client; call(args?: Record<string, unknown>): Promise<Answer>; close(): Promise<void> }> {
  const engine: BpmnEngineRunner = { run: () => Promise.reject(new Error("no BPMN engine in this test")) };
  const key = "0123456789abcdef".repeat(4);
  const widgets: WidgetDeps = {
    dir: undefined,
    // designIQ local's widget file, as the build writes it: a modeler can show
    html:
      opts.widgets === "none found"
        ? new Map()
        : new Map([[LOCAL_WIDGET.file, `<!doctype html><script>window.DESIGNIQ_BOOT = ${BOOT_MARKER};</script>`]]),
    key,
    keyKept: false,
    matches: (given) => given === key,
  };
  const deps: ServerDeps = {
    kind: "mcpb",
    version: "0.0.0-test",
    env: { cwd: tempDir("designiq-cwd-"), home: tempDir("designiq-home-") },
    probe: fsFolderProbe,
    store: new FileContentStore(),
    repoInit: fsRepoInit,
    importSource: fsImportSource(),
    engines: { bpmn: engine, runner: new InlineRunner({}) },
    log: () => undefined,
    runtime: {
      pid: 0,
      node: process.version,
      platform: "test",
      startedAt: "",
      kindSource: "test",
      envNames: [],
      build: { from: "source", commit: null },
    },
    ...(opts.widgets === false ? {} : { widgets }),
    ...(opts.modelers !== undefined ? { modelers: opts.modelers } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
  };
  const { server } = createLocalServer(deps);
  const client = new Client({ name: "designiq-modeler-state-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    client,
    async call(args = {}) {
      const r = await client.callTool({ name: TOOL, arguments: args });
      const content = (r.content ?? []) as Array<{ type: string; text?: string }>;
      return {
        isError: r.isError === true,
        text: content.map((c) => c.text ?? "").join("\n"),
        structured: r.structuredContent as Record<string, unknown> | undefined,
      };
    },
    close: () => client.close(),
  };
}

interface Answer {
  readonly isError: boolean;
  readonly text: string;
  readonly structured: Record<string, unknown> | undefined;
}

test("without ids: at most five, newest first, across folders, each naming its folder; the empty wording", async () => {
  const dir = join(tempDir("designiq-state-"), "modelers");
  let clock = NOW;
  const now = (): Date => new Date(clock);
  const modelers = fsModelers(dir, () => undefined, { now });
  const desk = await inProcess({ modelers, now });
  try {
    const empty = await desk.call();
    assert.equal(empty.isError, false, "answered");
    assert.equal(empty.text, `${NONE}\n${END}`, "no record yet: the empty wording");
    assert.deepEqual(empty.structured, { text: empty.text, listed: "recent", modelers: [], unknown: [], invalid: 0 });
    // an empty list of ids asks for the recent ones too
    assert.equal((await desk.call({ ids: [] })).text, `${NONE}\n${END}`, "ids: [] lists the recent ones");

    const rootA = contentRoot("designiq-a-");
    const rootB = contentRoot("designiq-b-");
    /** a modeler opened at `opened` ms before NOW, its moves at their times, its file's mtime its last write */
    const made: string[] = [];
    const modeler = (
      root: string,
      notation: string,
      path: string,
      opened: number,
      moves: Array<{ path: string; via: "shown" | "open"; at: number }> = [],
    ): string => {
      clock = NOW - opened;
      const id = modelers.mint({ root, notation, path });
      assert.ok(id !== undefined, "fixture: minted");
      let last = NOW - opened;
      for (const m of moves) {
        clock = NOW - m.at;
        last = clock;
        assert.ok(modelers.moved(id, { path: m.path, via: m.via }), "fixture: moved");
      }
      utimesSync(join(dir, `${id}.json`), new Date(last), new Date(last));
      made.push(id);
      return id;
    };
    // seven modelers, two folders; the two oldest by their last move are left out
    modeler(rootA, "bpmn", X, 20 * DAY);
    modeler(rootB, "dmn", DMN, 10 * DAY, [{ path: DMN, via: "shown", at: 10 * DAY }]);
    const days = modeler(rootA, "bpmn", X, 5 * DAY, [
      { path: X, via: "shown", at: 5 * DAY },
      { path: Y, via: "open", at: 3 * DAY },
    ]);
    const hours47 = modeler(rootB, "wardley", MAP, 48 * HOUR, [{ path: MAP, via: "shown", at: 47 * HOUR + 30 * MIN }]);
    const hours2 = modeler(rootA, "dmn", DMN, 3 * HOUR, [{ path: DMN, via: "shown", at: 2 * HOUR }]);
    const min3 = modeler(rootB, "bpmn", Y, 4 * HOUR, [
      { path: Y, via: "shown", at: 4 * HOUR },
      { path: X, via: "open", at: 3 * MIN },
    ]);
    const min1 = modeler(rootA, "wardley", MAP, MIN + 5000);
    clock = NOW;

    const r = await desk.call();
    assert.equal(r.isError, false, "answered");
    assert.equal(
      r.text,
      [
        HEADER,
        `${min1} (Wardley Map) shows ${MAP}, the model it was opened with 1 min ago; it may still be loading it. ` +
          `Folder: ${rootA}`,
        `${min3} (BPMN 2.0) shows ${X}; it was opened with ${Y}, and the user opened the other model since. Shown since ` +
          `3 min ago. Folder: ${rootB}`,
        `${hours2} (DMN) shows ${DMN}, the model it was opened with. Shown since 2 h ago. Folder: ${rootA}`,
        `${hours47} (Wardley Map) shows ${MAP}, the model it was opened with. Shown since 47 h ago. Folder: ${rootB}`,
        `${days} (BPMN 2.0) shows ${Y}; it was opened with ${X}, and the user opened the other model since. Shown since ` +
          `3 days ago. Folder: ${rootA}`,
        END,
      ].join("\n"),
      "the five newest, newest first, each with its folder",
    );
    const rows = r.structured?.modelers as Array<{ id: string; shownSince: string; root: string }>;
    assert.equal(r.structured?.listed, "recent");
    assert.equal(r.structured?.text, r.text, "structuredContent: the text with its header");
    assert.deepEqual(
      rows.map((m) => m.id),
      [min1, min3, hours2, hours47, days],
      "structuredContent: the same five, in order",
    );
    assert.deepEqual(
      rows.map((m) => m.shownSince),
      [NOW - MIN - 5000, NOW - 3 * MIN, NOW - 2 * HOUR, NOW - 47 * HOUR - 30 * MIN, NOW - 3 * DAY].map((t) =>
        new Date(t).toISOString(),
      ),
      "shownSince: the last move, else the open, as ISO",
    );
    // by ids, the oldest is still there, in the order given
    const byIds = await desk.call({ ids: [made[0]!, min1] });
    assert.equal(byIds.structured?.listed, "ids");
    assert.deepEqual(
      (byIds.structured?.modelers as Array<{ id: string }>).map((m) => m.id),
      [made[0], min1],
      "by ids: any record, in the order given",
    );
    assert.match(byIds.text, /^mdl-[A-Z2-7]{10} \(BPMN 2\.0\) was opened with .* 20 days ago and has not shown/);
    // a record that cannot be read is no modeler: unknown
    writeFileSync(join(dir, `${made[1]!}.json`), "{ not json");
    const corrupt = await desk.call({ ids: [made[1]!] });
    assert.equal(corrupt.text, `${UNKNOWN(made[1]!)}\n${END}`, "a corrupt record reads as unknown");
    assert.deepEqual(corrupt.structured?.unknown, [made[1]], "structured: unknown");
    assert.equal(corrupt.structured?.text, corrupt.text, "structured: the unknown line's advice");
    // one id, invalid: the singular
    const one = await desk.call({ ids: ["nope"] });
    assert.equal(one.text, `1 of the ids given is not a modeler id; an id looks like mdl-7KQ2ZX4WPA.\n${END}`);
    assert.deepEqual(one.structured, { text: one.text, listed: "ids", modelers: [], unknown: [], invalid: 1 });
  } finally {
    await desk.close();
  }
});

test("by ids: a newer modeler of the same model, opened after this one's last move, that shows another model is named", async () => {
  // a host that calls the open again on a chat reload mounts a new modeler of the opened model, while the
  // conversation still holds the first open's id: that id's record names what the gone modeler showed last
  const dir = join(tempDir("designiq-state-"), "modelers");
  let clock = NOW;
  const now = (): Date => new Date(clock);
  const modelers = fsModelers(dir, () => undefined, { now });
  const desk = await inProcess({ modelers, now });
  const at = (ms: number): string => {
    clock = NOW + ms;
    return new Date(clock).toISOString();
  };
  const mint = (root: string, path: string, ms: number): string => {
    at(ms);
    const id = modelers.mint({ root, notation: "bpmn", path });
    assert.ok(id !== undefined, "fixture: minted");
    return id;
  };
  const move = (id: string, path: string, via: "shown" | "open", ms: number): void => {
    at(ms);
    assert.ok(modelers.moved(id, { path, via }), "fixture: moved");
  };
  try {
    const root = contentRoot("designiq-a-");
    const other = contentRoot("designiq-b-");
    const first = mint(root, X, 0);
    move(first, X, "shown", 10_000);
    // opened before the first one's last move: the first one moved after it, so no reload replaced it
    const earlier = mint(root, X, 30_000);
    move(first, Y, "open", 60_000);
    // the same path in another folder, after the last move: another model
    mint(other, X, 2 * MIN);
    const again = mint(root, X, 5 * MIN);
    move(again, X, "shown", 5 * MIN + 10_000);
    at(6 * MIN);

    const r = await desk.call({ ids: [first, again, earlier] });
    const [firstLine, againLine, earlierLine] = r.text.split("\n");
    assert.equal(
      firstLine,
      `${first} (BPMN 2.0) shows ${Y}; it was opened with ${X}, and the user opened the other model since. Shown since ` +
        `5 min ago. Since then, ${again} was opened with the same model in the same folder (1 min ago) and shows ` +
        `${X}: if a chat reload opened it in this one's place, the user sees that, so ask the user which model they ` +
        `see. Folder: ${root}`,
      "the newer modeler of the same model is named, with what it shows",
    );
    assert.equal(
      againLine,
      `${again} (BPMN 2.0) shows ${X}, the model it was opened with. Shown since just now. Folder: ${root}`,
      "the newest one: no note",
    );
    assert.ok(!earlierLine?.includes("Since then"), "a modeler that shows what the newer one shows: no note");
    const rows = r.structured?.modelers as Array<{ id: string; newer?: unknown }>;
    assert.deepEqual(
      rows[0]?.newer,
      { id: again, shows: X, openedAt: new Date(NOW + 5 * MIN).toISOString() },
      "structuredContent: the newer modeler",
    );
    assert.equal("newer" in (rows[1] ?? {}), false, "no newer: no field");

    // the newer one moved on to what the first one shows: no doubt which model, no note
    move(again, Y, "open", 6 * MIN);
    at(7 * MIN);
    const same = await desk.call({ ids: [first] });
    assert.ok(!same.text.includes("Since then"), "both show the same model: no note");
    // the first one used again after the newer one's open: it is in use, no note
    move(again, X, "open", 7 * MIN);
    move(first, X, "open", 8 * MIN);
    move(first, Y, "open", 8 * MIN + 1000);
    at(9 * MIN);
    const inUse = await desk.call({ ids: [first] });
    assert.ok(!inUse.text.includes("Since then"), "used after the newer one's open: no note");
    // without ids: no note, both are listed
    const recent = await desk.call();
    assert.ok(!recent.text.includes("Since then"), "the recent list names each modeler on its own line");
  } finally {
    await desk.close();
  }
});

test("a record designIQ keeps but cannot read: the unknown line and the empty wording hold for it too", async () => {
  const dir = join(tempDir("designiq-state-"), "modelers");
  const modelers = fsModelers(dir, () => undefined);
  const desk = await inProcess({ modelers });
  try {
    const id = modelers.mint({ root: contentRoot("designiq-a-"), notation: "bpmn", path: X });
    assert.ok(id !== undefined, "fixture: minted");
    // a newer designIQ's record: kept, never written over, not read
    const file = join(dir, `${id}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), version: 3 }));
    assert.equal((await desk.call({ ids: [id] })).text, `${UNKNOWN(id)}\n${END}`, "by its id: unknown, for any reason");
    assert.equal(
      (await desk.call()).text,
      `${NONE_READABLE}\n${END}`,
      "without ids: none of the kept ones can be read",
    );
  } finally {
    await desk.close();
  }
});

test("never reported: still loading below two minutes after the open, may not show in this client from then on", async () => {
  const dir = join(tempDir("designiq-state-"), "modelers");
  let clock = NOW;
  const now = (): Date => new Date(clock);
  const modelers = fsModelers(dir, () => undefined, { now });
  const desk = await inProcess({ modelers, now });
  try {
    const root = contentRoot("designiq-a-");
    const id = modelers.mint({ root, notation: "bpmn", path: X });
    assert.ok(id !== undefined, "fixture: minted");
    const loading = (age: string): string =>
      `${id} (BPMN 2.0) shows ${X}, the model it was opened with ${age}; it may still be loading it. Folder: ${root}`;
    const silent = (age: string): string =>
      `${id} (BPMN 2.0) was opened with ${X} ${age} and has not shown a model since: it may not show in this ` +
      `client, so ask the user what they see. Folder: ${root}`;
    for (const [after, line] of [
      [0, loading("just now")],
      [5000, loading("just now")],
      [MIN + 30_000, loading("1 min ago")],
      [2 * MIN - 1, loading("1 min ago")],
      [2 * MIN, silent("2 min ago")],
      [3 * HOUR, silent("3 h ago")],
    ] as const) {
      clock = NOW + after;
      const r = await desk.call({ ids: [id] });
      assert.equal(r.text.split("\n")[0], line, `${after} ms after the open`);
    }
    // once it has said what it shows, its age no longer matters
    clock = NOW + 10_000;
    assert.ok(modelers.moved(id, { path: X, via: "shown" }), "fixture: shown");
    const shown = await desk.call({ ids: [id] });
    assert.equal(
      shown.text.split("\n")[0],
      `${id} (BPMN 2.0) shows ${X}, the model it was opened with. Shown since just now. Folder: ${root}`,
      "reported: shows it",
    );
  } finally {
    await desk.close();
  }
});

test("an id as the open result printed it: a stray space, quotes or backticks around it and the line's period are let go", async () => {
  const modelers = fsModelers(join(tempDir("designiq-state-"), "modelers"), () => undefined);
  const desk = await inProcess({ modelers });
  try {
    const root = contentRoot("designiq-a-");
    const id = modelers.mint({ root, notation: "bpmn", path: X });
    assert.ok(id !== undefined, "fixture: minted");
    const given = [` ${id}`, `${id}.`, `\`${id}\``, `"${id}."`, `'${id}' `, `\t${id}\n`];
    const r = await desk.call({ ids: given });
    const lines = r.text.split("\n");
    assert.equal(lines.length, 2, "one line for the id, once, and the closing note");
    assert.ok(lines[0]?.startsWith(`${id} (BPMN 2.0) `), "the id's line");
    assert.equal(r.structured?.invalid, 0, "none counted as invalid");
    // anything else stays no modeler id, counted and never echoed
    const odd = [id.toLowerCase(), `${id}..`, `${id} x`, `"${id}'`, `${id}A`, `x${id}`, `"${id}`];
    const refused = await desk.call({ ids: odd });
    assert.equal(refused.structured?.invalid, odd.length, "each counted");
    assert.deepEqual(refused.structured?.modelers, [], "none read");
    assert.ok(!refused.text.includes(id), "none echoed");
  } finally {
    await desk.close();
  }
});

test("registered only with the mcpb kind's widgets and records; the instructions name it only then", async () => {
  const modelers = fsModelers(join(tempDir("designiq-state-"), "modelers"), () => undefined);
  for (const [label, opts, has] of [
    ["widgets and records", { modelers }, true],
    ["no records", {}, false],
    ["no widgets", { modelers, widgets: false }, false],
    // the mcpb kind always has its widget deps, but every open says no modeler can show when the widget file was not found
    ["no widget file found", { modelers, widgets: "none found" }, false],
  ] as const) {
    const desk = await inProcess(opts);
    try {
      const names = (await desk.client.listTools()).tools.map((t) => t.name);
      assert.equal(names.includes(TOOL), has, `${label}: modeler_state`);
      assert.equal(
        desk.client.getInstructions(),
        has ? INSTRUCTIONS_WITH_MODELERS : INSTRUCTIONS,
        `${label}: the instructions`,
      );
    } finally {
      await desk.close();
    }
  }
});
