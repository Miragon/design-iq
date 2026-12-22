/**
 * designIQ local's model tools over stdio (src/mcp/outline-tools.ts, edit-tools.ts,
 * decision-tools.ts): get_outline per notation and view, edit_text round trips on
 * the three text-lane notations with their refusals, edit_model and layout_model on
 * BPMN processes, describe_operations, the DMN tools on process-documentation's
 * decision and its tests, the BPMN engine's worker (its URL injectable, the process
 * ending with the connection), and at the end a sweep: no model-visible result and
 * no stderr line carries file syntax or a canary. The two bounded views are exempt
 * as the design says: a Wardley or Event Storming element's own DSL line may carry
 * its brackets, a Markdown section its own text; the canaries sit where neither
 * shows them.
 *
 * Fixtures: a temp copy of process-documentation plus one model of every other
 * notation (packages/notations' fixtures, a board, a Markdown guide), canaries in
 * comments, foreign fields and extension elements, and broken files with the
 * canary on the broken line. A failing assertion names the fixture, the tool and
 * the view, never a canary or the file's text.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { baseVersionOf } from "@designiq/content-core";
import {
  type BpmnEngineRunner,
  type EngineOutput,
  EngineRefusal,
  type EngineRegistry,
  InlineRunner,
  type ModelEngine,
} from "@designiq/model-engines";
import { EDIT_NOTATIONS } from "@designiq/model-engines/engines";
import { byExtension } from "@designiq/notations";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import { OUTLINE_BUDGET, SECTION_PAGE } from "../src/domain/outline/types.ts";
import { ANSWER_LIMIT } from "../src/domain/text-edit/index.ts";
import { createLocalServer } from "../src/mcp/create-server.ts";
import { bpmnProcess, canary } from "./fixtures.ts";
import {
  exampleCopy,
  FILE_SYNTAX,
  homeDir,
  leaks,
  type Recorded,
  SERVER,
  Session,
  type SessionOptions,
  type ToolAnswer,
} from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const fixture = (path: string): string => readFileSync(join(REPO, path), "utf8");

const BPMN = "processes/order-to-cash.bpmn";
const SUB = "processes/subprocesses/invoice-handling.bpmn";
const DMN = "processes/credit-limit-check.dmn";
const STORM = "processes/order-to-cash.storm";
const OWM = "processes/tea.owm";
const TT = "processes/sample.tt";
const CM = "processes/conference.cm.json";
const VC = "processes/porter.vc.json";
const BOARD = "processes/discovery.board";
const GUIDE = "processes/guide.md";
const LARGE = "processes/large.bpmn";
const BROKEN_BPMN = "processes/broken.bpmn";
const LOSSY_BPMN = "processes/lossy.bpmn";
const BROKEN_TT = "processes/broken.tt";
const BROKEN_OWM = "processes/broken.owm";

const NEW_TOOLS = [
  "get_outline",
  "edit_text",
  "edit_model",
  "describe_operations",
  "layout_model",
  "simulate_decision",
  "analyze_decision",
  "run_decision_tests",
];

const recorded: Recorded[] = [];
const sessions: Session[] = [];
/** canaries where no result may show them */
const hidden: string[] = [];
/** the raw answers exempt from the bracket check only: the bounded views (a DSL element's own line) and the
 *  DMN tools' JSON, whose number arrays ("boundaries":[0,3]) are no coordinates */
const boundedViews = new Set<string>();
let content = "";
let rootId = "";
let plugin: Session;

async function open(label: string, opts: SessionOptions = {}): Promise<Session> {
  const s = await Session.open(label, recorded, opts);
  sessions.push(s);
  return s;
}

const disk = (path: string): string => readFileSync(join(content, path), "utf8");
const bytes = (text: string): number => Buffer.byteLength(text, "utf8");
const hide = (): string => {
  const c = canary();
  hidden.push(c);
  return c;
};

/** a BPMN chain of `n` user tasks between a start and an end event, all drawn */
function chain(n: number): string {
  const ids = ["Start", ...Array.from({ length: n }, (_, i) => `Task_${i + 1}`), "End"];
  const nodes = ids.map((id, i) => {
    const kind = i === 0 ? "startEvent" : i === ids.length - 1 ? "endEvent" : "userTask";
    const name = i === 0 ? "Request received" : i === ids.length - 1 ? "Request done" : `Check item ${i}`;
    const io = [
      ...(i > 0 ? [`<bpmn:incoming>Flow_${i}</bpmn:incoming>`] : []),
      ...(i < ids.length - 1 ? [`<bpmn:outgoing>Flow_${i + 1}</bpmn:outgoing>`] : []),
    ].join("");
    return `<bpmn:${kind} id="${id}" name="${name}">${io}</bpmn:${kind}>`;
  });
  const flows = ids
    .slice(1)
    .map((id, i) => `<bpmn:sequenceFlow id="Flow_${i + 1}" sourceRef="${ids[i]}" targetRef="${id}" />`);
  const shapes = ids.map((id, i) => {
    const event = i === 0 || i === ids.length - 1;
    return (
      `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${100 + i * 150}" y="${event ? 102 : 80}" ` +
      `width="${event ? 36 : 100}" height="${event ? 36 : 80}" /></bpmndi:BPMNShape>`
    );
  });
  const edges = ids.slice(1).map((_, i) => {
    const x1 = 100 + i * 150 + (i === 0 ? 36 : 100);
    const x2 = 100 + (i + 1) * 150;
    return (
      `<bpmndi:BPMNEdge id="Flow_${i + 1}_di" bpmnElement="Flow_${i + 1}"><di:waypoint x="${x1}" y="120" />` +
      `<di:waypoint x="${x2}" y="120" /></bpmndi:BPMNEdge>`
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_large" targetNamespace="http://bpmn.io/schema/bpmn">
<bpmn:process id="large" name="Large" isExecutable="false">
${[...nodes, ...flows].join("\n")}
</bpmn:process>
<bpmndi:BPMNDiagram id="BPMNDiagram_1"><bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="large">
${[...shapes, ...edges].join("\n")}
</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

const BOARD_TEXT = (extra: string): string =>
  [
    { format: "structured-model", meta: { title: "Discovery board", version: 1, extra }, version: 1 },
    { id: "e_1", kind: "edge", label: "feeds", source: "n_model", target: "n_note" },
    { id: "n_model", kind: "node", type: "model", file: BPMN, x: 10, y: 20, width: 300, height: 200, z: "b" },
    {
      id: "n_note",
      kind: "node",
      type: "text",
      text: "Ask finance about the limit",
      x: 400,
      y: 20,
      width: 200,
      height: 100,
      z: "c",
    },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n") + "\n";

before(async () => {
  content = exampleCopy();
  const write = (path: string, text: string): void => writeFileSync(join(content, path), text);
  const plant = (path: string, edit: (text: string) => string): void => write(path, edit(disk(path)));
  plant(BPMN, (t) => t.replace("?>\n", () => `?>\n<!-- ${hide()} -->\n`));
  plant(SUB, (t) => t.replace("?>\n", () => `?>\n<!-- ${hide()} -->\n`));
  plant(DMN, (t) => t.replace("?>\n", () => `?>\n<!-- ${hide()} -->\n`));
  plant("processes/credit-limit-check.tests.yaml", (t) => `${t}# ${hide()}\n`);
  plant(STORM, (t) => `${t}// ${hide()}\n`);
  write(OWM, `${fixture("packages/notations/test/fixtures/tea.owm")}// ${hide()}\n`);
  const foreign = (path: string): string => {
    const data = JSON.parse(fixture(path)) as Record<string, unknown>;
    return `${JSON.stringify({ ...data, "x-designiq-test": hide() }, null, 2)}\n`;
  };
  write(TT, foreign("packages/notations/test/fixtures/sample.tt"));
  write(CM, foreign("packages/notations/test/fixtures/conference.cm.json"));
  write(VC, foreign("packages/notations/test/fixtures/porter.vc.json"));
  write(BOARD, BOARD_TEXT(hide()));
  write(
    GUIDE,
    `# Guide\n\nIntro for everyone.\n\n## Install\n\nRun it. ${hide()}\n\n## Use\n\nOpen the modeler and draw.\n\n` +
      "## Notes\n\nThe modeler saves on its own.\n",
  );
  write(LARGE, chain(300));
  // broken files, the canary on the broken line
  write(BROKEN_BPMN, `${hide()} hello\n`);
  const lossy = hide();
  write(
    LOSSY_BPMN,
    disk(SUB).replace(/<bpmn:userTask ([^>]*)>/, (m) => `${m}<bpmn:${lossy}>x</bpmn:${lossy}>`),
  );
  write(BROKEN_TT, `{"version": 3, "title": ${hide()}}\n`);
  write(BROKEN_OWM, `title Broken\ncomponent Tea [0.63, 0.81]\ncomponent ${hide()} [0.5\n`);
  const files = [BPMN, SUB, DMN, "processes/credit-limit-check.tests.yaml", STORM, OWM, TT, CM, VC, BOARD, GUIDE];
  const planted = [...files, BROKEN_BPMN, LOSSY_BPMN, BROKEN_TT, BROKEN_OWM].map(disk).join("\n");
  assert.ok(
    hidden.every((c) => planted.includes(c)),
    "fixture: every canary is planted",
  );
  rootId = rootIdOf(realpathSync.native(content));
  plugin = await open("plugin", { kind: "plugin", env: { DESIGNIQ_ROOT: content } });
});

after(async () => {
  for (const s of sessions) await s.close().catch(() => undefined);
});

const outline = (s: Session, path: string, view?: Record<string, unknown>): Promise<ToolAnswer> =>
  s.call("get_outline", view === undefined ? { path } : { path, view });

/** the version get_outline names on its second line */
const versionOf = (answer: ToolAnswer): string => /^baseVersion (\S+)$/m.exec(answer.text)?.[1] ?? "";

// ── registration ────────────────────────────────────────────────────────────

test("both kinds list the model tools, each description names designIQ", async () => {
  const mcpb = await open("mcpb", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: content } });
  for (const s of [plugin, mcpb]) {
    const { tools } = await s.client.listTools();
    for (const name of NEW_TOOLS) {
      const t = tools.find((x) => x.name === name);
      assert.ok(t, `${s.label}: ${name} is listed`);
      assert.ok(t.description?.includes("designIQ"), `${s.label}: ${name} names designIQ`);
      assert.equal((t._meta as { ui?: unknown } | undefined)?.ui, undefined, `${s.label}: ${name} is model-visible`);
      assert.ok(bytes(t.description ?? "") < 1200, `${s.label}: ${name}'s description stays short`);
    }
  }
});

// ── get_outline ─────────────────────────────────────────────────────────────

test("get_outline: an overview of every notation within the budget, with its counts and version, never the file", async () => {
  const cases: Array<[string, string, RegExp]> = [
    [BPMN, "bpmn", /userTask Task_validate_order "Validate order"/],
    [DMN, "dmn", /Rule_key_account/],
    [OWM, "wardley", /Cup of Tea/],
    [STORM, "event-storming", /event event_order_placed "Order Placed"/],
    [TT, "team-topology", /Checkout & Payments/],
    [CM, "context-map", /User Access/],
    [VC, "value-chain", /\S/],
    [BOARD, "board", /Ask finance about the limit/],
    [GUIDE, "markdown", /## Install/],
  ];
  for (const [path, notation, shows] of cases) {
    const answer = await outline(plugin, path);
    assert.equal(answer.isError, false, `${notation} overview: answered`);
    assert.ok(answer.text.startsWith(`${path} · `), `${notation} overview: the header names the path`);
    assert.equal(versionOf(answer), baseVersionOf(disk(path)), `${notation} overview: the version line`);
    assert.match(answer.text, shows, `${notation} overview: shows the model`);
    assert.ok(bytes(answer.text) <= OUTLINE_BUDGET, `${notation} overview: within the budget`);
    const structured = answer.structured as { notation?: string; text?: string; counts?: object; view?: string };
    assert.equal(structured.notation, notation, `${notation} overview: structured notation`);
    assert.equal(structured.view, "overview", `${notation} overview: structured view`);
    assert.equal(structured.text, answer.text, `${notation} overview: structuredContent repeats the text`);
    assert.ok(Object.keys(structured.counts ?? {}).length > 0, `${notation} overview: counts`);
  }
});

test("get_outline: the views per notation, and the views a notation does not have refused", async () => {
  const ok = async (path: string, view: Record<string, unknown>, shows: RegExp, label: string): Promise<ToolAnswer> => {
    const answer = await outline(plugin, path, view);
    assert.equal(answer.isError, false, `${label}: answered`);
    assert.match(answer.text, shows, `${label}: shows what it asks for`);
    assert.ok(bytes(answer.text) <= OUTLINE_BUDGET, `${label}: within the budget`);
    return answer;
  };
  const refused = async (path: string, view: Record<string, unknown>, code: string, label: string): Promise<void> => {
    const answer = await outline(plugin, path, view);
    assert.equal(answer.isError, true, `${label}: refused`);
    assert.equal(answer.structured?.code, code, `${label}: code`);
  };

  await ok(BPMN, { kind: "element", id: "Task_check_credit" }, /calledDecision=credit-limit-check/, "bpmn element");
  await ok(BPMN, { kind: "around", id: "Task_check_credit", depth: 1 }, /around Task_check_credit/, "bpmn around");
  await ok(BPMN, { kind: "scope", id: "EventSubProcess_customer_support" }, /Task_handle_inquiry/, "bpmn scope");
  await ok(BPMN, { kind: "find", text: "invoice" }, /CallActivity_invoice_handling/, "bpmn find");
  await refused(BPMN, { kind: "rules" }, "outline/view-not-supported", "bpmn rules");
  await refused(BPMN, { kind: "section", id: "s1" }, "outline/view-not-supported", "bpmn section");
  await refused(BPMN, { kind: "element", id: "Task_nope" }, "bpmn-edit/not-found", "bpmn unknown element");

  await ok(DMN, { kind: "rules", from: 2, to: 3 }, /Rule_too_many_overdue[\s\S]*Rule_key_account/, "dmn rules");
  await ok(DMN, { kind: "element", id: "Rule_key_account" }, /Rule_key_account/, "dmn element");
  await ok(DMN, { kind: "find", text: "segment" }, /Customer segment/, "dmn find");

  const tea = await ok(OWM, { kind: "element", id: "Tea" }, /L\d+: component Tea \[0\.63, 0\.81\]/, "wardley element");
  boundedViews.add(tea.raw);
  await ok(OWM, { kind: "around", id: "Cup of Tea" }, /Hot Water/, "wardley around");
  await ok(OWM, { kind: "find", text: "water" }, /Hot Water/, "wardley find");
  await refused(OWM, { kind: "rules" }, "outline/view-not-supported", "wardley rules");

  const shipped = await ok(
    STORM,
    { kind: "element", id: "Order Shipped" },
    /L\d+: event Order Shipped \[/,
    "storm element",
  );
  boundedViews.add(shipped.raw);
  await ok(TT, { kind: "find", text: "checkout" }, /Checkout/, "team topology find");
  await ok(CM, { kind: "find", text: "access" }, /User Access/, "context map find");
  await ok(BOARD, { kind: "find", text: "note" }, /n_note/, "board find");
  await refused(TT, { kind: "section", id: "s1" }, "outline/view-not-supported", "team topology section");

  const overview = await outline(plugin, GUIDE);
  const use = /\b(s\d+) ## Use\b/.exec(overview.text)?.[1];
  assert.ok(use, "markdown overview: names the Use section");
  const section = await outline(plugin, GUIDE, { kind: "section", id: use });
  assert.equal(section.isError, false, "markdown section: answered");
  assert.match(section.text, /Open the modeler and draw\./, "markdown section: the section's own text");
  assert.ok(bytes(section.text) <= SECTION_PAGE + 80, "markdown section: one page and the version line");
  await refused(GUIDE, { kind: "section", id: "s99" }, "outline/unknown", "markdown unknown section");
});

test("get_outline: a large BPMN process is cut to the budget and names the views that show the rest", async () => {
  const answer = await outline(plugin, LARGE);
  assert.equal(answer.isError, false, "large bpmn: answered");
  assert.ok(bytes(answer.text) <= OUTLINE_BUDGET, "large bpmn: within the budget");
  assert.equal(answer.structured?.truncated, true, "large bpmn: truncated");
  assert.match(answer.text.split("\n").at(-1) ?? "", /^\+\d+ more lines \(use view element, around, scope or find\)$/);
  const around = await outline(plugin, LARGE, { kind: "around", id: "Task_150", depth: 2 });
  assert.match(around.text, /Task_148[\s\S]*Task_152/, "large bpmn around: the neighbourhood");
});

test("get_outline: a file that does not read is refused with rule ids and lines, never the parser's words", async () => {
  const [broken, lossy, json] = [
    await outline(plugin, BROKEN_BPMN),
    await outline(plugin, LOSSY_BPMN),
    await outline(plugin, BROKEN_TT),
  ];
  assert.equal(broken.isError, true, "broken bpmn: refused");
  assert.match(broken.text, /validate names the line/, "broken bpmn: points to validate");
  assert.equal(lossy.isError, false, "lossy bpmn: outlined");
  assert.match(
    lossy.text,
    /^import: the engine cannot read 1 part of the file/m,
    "lossy bpmn: the import line counted",
  );
  assert.equal(json.structured?.code, "outline/unreadable", "broken team topology: refused");
  assert.match(json.text, /json\/parse line 1/, "broken team topology: the rule and the line");
});

// ── edit_text ───────────────────────────────────────────────────────────────

/** the exact DSL line view element names for `id` */
async function dslLine(path: string, id: string): Promise<string> {
  const answer = await outline(plugin, path, { kind: "element", id });
  boundedViews.add(answer.raw);
  const line = /^\s+L\d+: (.*)$/m.exec(answer.text)?.[1];
  assert.ok(line, `${path} element ${id}: a DSL line`);
  return line;
}

test("edit_text: a Wardley Map, an Event Storming board and a Markdown document round trip, the report derived", async () => {
  // Wardley: a component added after an anchor line taken from view element
  const anchor = await dslLine(OWM, "Public");
  const before = disk(OWM);
  const added = await plugin.call("edit_text", {
    path: OWM,
    find: anchor,
    replace: `${anchor}\ncomponent Milk [0.6, 0.5]`,
  });
  assert.equal(added.isError, false, "wardley edit_text: saved");
  assert.deepEqual((added.structured as { report: { added: string[] } }).report.added, ["Milk"], "wardley: the report");
  assert.equal(added.structured?.baseVersion, baseVersionOf(disk(OWM)), "wardley: the new version is the disk's");
  assert.equal(disk(OWM).split("\n").length, before.split("\n").length + 1, "wardley: one line more, nothing else");
  assert.ok(!added.text.includes("[0.6, 0.5]"), "wardley: the answer holds no replaced text");
  const milk = await outline(plugin, OWM, { kind: "find", text: "milk" });
  assert.match(milk.text, /Milk/, "wardley: the outline shows the new component");

  // Event Storming: the hotspot renamed through its own DSL line
  const hotspot = await dslLine(STORM, "Double payment on retry?");
  const renamed = await plugin.call("edit_text", {
    path: STORM,
    find: hotspot,
    replace: hotspot.replace("Double payment on retry?", "Payment charged twice?"),
  });
  assert.equal(renamed.isError, false, "storm edit_text: saved");
  assert.deepEqual(
    (renamed.structured as { report: { renamed: unknown[] } }).report.renamed,
    [{ from: "Double payment on retry?", to: "Payment charged twice?" }],
    "storm: the rename in the report",
  );

  // Markdown: one sentence in one section
  const notes = await plugin.call("edit_text", {
    path: GUIDE,
    find: "The modeler saves on its own.",
    replace: "The modeler saves on its own, 1.5 s after the last edit.",
  });
  assert.equal(notes.isError, false, "markdown edit_text: saved");
  assert.match(String((notes.structured as { report: { section?: string } }).report.section), /^s\d+$/);
  assert.match(disk(GUIDE), /1\.5 s after the last edit/, "markdown: the disk has the edit");
  for (const answer of [added, renamed, notes]) {
    assert.ok(bytes(JSON.stringify(answer.structured)) <= ANSWER_LIMIT, "edit_text: the answer within 4 KB");
  }
});

test("edit_text: refusals leave the file as it was and carry counts and ids, never text", async () => {
  const refuse = async (
    path: string,
    find: string,
    replace: string,
    code: string,
    label: string,
  ): Promise<ToolAnswer> => {
    const before = disk(path);
    const answer = await plugin.call("edit_text", { path, find, replace });
    assert.equal(answer.isError, true, `${label}: refused`);
    assert.equal(answer.structured?.code, code, `${label}: code`);
    assert.equal(disk(path), before, `${label}: the file is unchanged`);
    return answer;
  };
  const hotWater = await dslLine(OWM, "Hot Water");
  const loss = await refuse(
    OWM,
    hotWater,
    hotWater.replace("Hot Water", "Boiling Water"),
    "text-edit/loss",
    "wardley rename that leaves links dangling",
  );
  assert.ok(Array.isArray(loss.structured?.ids), "loss: names what got lost");
  const tea = await dslLine(OWM, "Tea");
  await refuse(OWM, tea, tea.replace(/\]$/, ""), "text-edit/parse", "wardley line that no longer reads");
  const nowhere = await refuse(STORM, "no such sticky anywhere", "x", "text-edit/no-match", "storm no match");
  assert.equal(nowhere.structured?.count, 0, "no match: count 0");
  const ambiguous = await refuse(GUIDE, "modeler", "editor", "text-edit/ambiguous", "markdown ambiguous");
  assert.ok(Number(ambiguous.structured?.count) >= 2, "ambiguous: the count");
  assert.ok(
    (ambiguous.structured?.ids as string[]).every((id) => /^s\d+$/.test(id)),
    "ambiguous: section ids",
  );
  await refuse(
    GUIDE,
    "Intro for everyone.\n\n## Install",
    "Intro.\n\n## Setup",
    "text-edit/spans-sections",
    "markdown spans",
  );
  const bpmn = await refuse(BPMN, "Validate order", "Check order", "text-edit/not-text-lane", "bpmn edit_text");
  assert.match(bpmn.text, /edit_model/, "bpmn edit_text: points to edit_model");

  // a pinned version that is not the file's is a conflict: nothing written
  const before = disk(STORM);
  const stale = await plugin.call("edit_text", {
    path: STORM,
    find: "title Order to Cash",
    replace: "title Order to Cash (draft)",
    baseVersion: baseVersionOf("an older text"),
  });
  assert.equal(stale.structured?.conflict, true, "pinned stale version: a conflict");
  assert.equal(disk(STORM), before, "pinned stale version: nothing written");

  // a file that already has a parse problem: the edit elsewhere saves, the old problem is listed by line
  const mended = await plugin.call("edit_text", {
    path: BROKEN_OWM,
    find: "title Broken",
    replace: "title Mended later",
  });
  assert.equal(mended.isError, false, "broken wardley: an edit elsewhere saves");
  assert.match(mended.text, /wardley\/parse line \d+/, "broken wardley: the problem the file already had, by line");
});

// ── edit_model, layout_model, describe_operations ───────────────────────────

test("edit_model on a BPMN process: add a task, rename one, a dry run, a refused op, a pinned conflict", async () => {
  const add = await plugin.call("edit_model", {
    path: BPMN,
    ops: [{ op: "add", kind: "userTask", name: "Pack goods", after: "Task_fulfill_order", as: "$pack" }],
  });
  assert.equal(add.isError, false, "add: answered");
  const added = add.structured as { written: boolean; created: string[]; aliases: string[]; baseVersion: string };
  assert.equal(added.written, true, "add: saved");
  assert.ok(
    added.created.some((c) => c.startsWith('userTask userTask_packGoods "Pack goods"')),
    "add: created",
  );
  assert.deepEqual(added.aliases, ["$pack = userTask_packGoods"], "add: the alias");
  assert.equal(added.baseVersion, baseVersionOf(disk(BPMN)), "add: the new version is the disk's");
  const shown = await outline(plugin, BPMN, { kind: "element", id: "userTask_packGoods" });
  assert.match(shown.text, /userTask userTask_packGoods "Pack goods"/, "add: the outline shows it");

  const rename = await plugin.call("edit_model", {
    path: BPMN,
    ops: [{ op: "set", id: "Task_validate_order", set: { name: "Check order" } }],
  });
  assert.ok(
    (rename.structured as { changed: string[] }).changed.some((c) => c.includes("Task_validate_order")),
    "rename: changed",
  );
  assert.match(disk(BPMN), /name="Check order"/, "rename: on disk");

  const before = disk(BPMN);
  const dry = await plugin.call("edit_model", {
    path: BPMN,
    ops: [{ op: "add", kind: "userTask", name: "Wrap goods", after: "userTask_packGoods" }],
    dryRun: true,
  });
  const dryOut = dry.structured as { written: boolean; dryRun: boolean; wouldSave: boolean; created: string[] };
  assert.deepEqual([dryOut.written, dryOut.dryRun, dryOut.wouldSave], [false, true, true], "dry run: not written");
  assert.ok(dryOut.created.length > 0, "dry run: the same report as an edit");
  assert.equal(disk(BPMN), before, "dry run: the file is unchanged");

  const unknown = await plugin.call("edit_model", {
    path: BPMN,
    ops: [{ op: "set", id: "Task_nope", set: { name: "x" } }],
  });
  assert.equal(unknown.isError, true, "refused op: an error");
  assert.equal(unknown.structured?.code, "bpmn-edit/not-found", "refused op: the engine's code");
  assert.match(unknown.text, /get_outline/, "refused op: local tool words");
  assert.ok(!/get_process_outline|edit_process|validate_bpmn/.test(unknown.text), "refused op: no Live Host words");
  const badOp = await plugin.call("edit_model", { path: BPMN, ops: [{ op: "rename", id: "Task_1" }] });
  assert.equal(badOp.structured?.code, "bpmn-edit/usage", "an unknown op: the engine's usage refusal");
  assert.equal(disk(BPMN), before, "refused ops: the file is unchanged");

  const stale = await plugin.call("edit_model", {
    path: BPMN,
    ops: [{ op: "set", id: "Task_fulfill_order", set: { name: "Ship order" } }],
    baseVersion: baseVersionOf("an older text"),
  });
  assert.deepEqual([stale.structured?.ok, stale.structured?.conflict], [false, true], "pinned stale: conflict");
  assert.equal(disk(BPMN), before, "pinned stale: nothing written");

  const storm = await plugin.call("edit_model", { path: STORM, ops: [{ op: "add" }] });
  assert.equal(storm.structured?.code, "edit-model/no-engine", "event storming: no engine in phase 1");
  assert.match(storm.text, /edit_text/, "event storming: points to edit_text");
  const tt = await plugin.call("edit_model", { path: TT, ops: [{ op: "add" }] });
  assert.equal(tt.structured?.code, "team-topology-edit/usage", "team topology: its engine reads the ops");
  assert.doesNotMatch(tt.text, /open_team_topology_modeler/, "team topology: no longer only its modeler's");
});

test("edit_model: an engine that cannot read or would drop content says so without quoting the file", async () => {
  for (const path of [BROKEN_BPMN, LOSSY_BPMN]) {
    const before = disk(path);
    for (const tool of ["edit_model", "layout_model"] as const) {
      const answer =
        tool === "edit_model"
          ? await plugin.call(tool, { path, ops: [{ op: "set", id: "Task_x", set: { name: "x" } }] })
          : await plugin.call(tool, { path, mode: "tidy" });
      assert.equal(answer.isError, true, `${path} ${tool}: refused`);
      assert.match(answer.text, /validate names/, `${path} ${tool}: points to validate`);
      assert.equal(disk(path), before, `${path} ${tool}: unchanged`);
    }
  }
});

test("layout_model: tidy and redraw on a BPMN process; expand only with redraw", async () => {
  const tidy = await plugin.call("layout_model", { path: SUB, mode: "tidy" });
  assert.equal(tidy.isError, false, "tidy: answered");
  const before = disk(SUB);
  const redraw = await plugin.call("layout_model", { path: SUB, mode: "redraw" });
  assert.equal(redraw.isError, false, "redraw: answered");
  const out = redraw.structured as { written: boolean; drawing: string[]; baseVersion: string };
  assert.ok(out.drawing.length > 0, "redraw: what the drawing ops did");
  if (out.written) assert.notEqual(disk(SUB), before, "redraw: the geometry changed");
  assert.equal(out.baseVersion, baseVersionOf(disk(SUB)), "redraw: the version is the disk's");
  const usage = await plugin.call("layout_model", { path: SUB, mode: "tidy", expand: ["x"] });
  assert.equal(usage.structured?.code, "bpmn-edit/usage", "expand with tidy: refused");

  const large = await plugin.call("layout_model", { path: LARGE, mode: "redraw", dryRun: true });
  assert.equal(large.isError, false, "large redraw dry run: answered");
  assert.ok(bytes(JSON.stringify(large.structured)) <= ANSWER_LIMIT, "large redraw: the report within 4 KB");
  assert.ok(bytes(large.text) <= ANSWER_LIMIT, "large redraw: the text within 4 KB");
});

test("layout_model: a mode the notation does not have is refused, naming the modes it has", async () => {
  const before = disk(SUB);
  const repair = await plugin.call("layout_model", { path: SUB, mode: "repair" });
  assert.equal(repair.isError, true, "repair on BPMN: refused");
  assert.equal(repair.structured?.code, "layout-model/mode", "repair on BPMN: the mode refusal");
  assert.match(repair.text, /\btidy, redraw\b/, "repair on BPMN: it names BPMN's modes");
  assert.equal(disk(SUB), before, "repair on BPMN: nothing written");
});

test("edit_model on a Context Map through the shipped engine: add, set, a dry run, a refused op, a rule, a pinned conflict", async () => {
  const path = "processes/round-trip.cm.json";
  const data = JSON.parse(fixture("packages/notations/test/fixtures/conference.cm.json")) as Record<string, unknown>;
  writeFileSync(join(content, path), `${JSON.stringify({ ...data, "x-designiq-test": hide() }, null, 2)}\n`);

  const add = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "add", kind: "generic", name: "Payments", as: "$pay" },
      {
        op: "connect",
        pattern: "customer-supplier",
        upstream: "ctx_submission",
        downstream: "$pay",
        set: { downstreamRoles: ["ACL"] },
      },
    ],
  });
  assert.equal(add.isError, false, "add: answered");
  const added = add.structured as {
    written: boolean;
    notation: string;
    created: string[];
    aliases: string[];
    warnings: string[];
    drawing: string[];
    baseVersion: string;
  };
  assert.equal(added.written, true, "add: saved");
  assert.equal(added.notation, "context-map", "add: the notation");
  assert.deepEqual(
    added.created,
    [
      'generic context ctx_payments "Payments"',
      "customer-supplier relationship rel_submission_payments: ctx_submission upstream, ctx_payments downstream (ACL)",
    ],
    "add: created",
  );
  assert.deepEqual(added.aliases, ["$pay = ctx_payments"], "add: the alias");
  assert.deepEqual(
    added.drawing,
    ["placed ctx_payments right of ctx_submission, further along where it was free"],
    "add: where it went, past the line right of its upstream",
  );
  assert.ok(
    added.warnings.some((w) => w.startsWith("protect-or-cooperate: rel_submission_payments: ")),
    "add: the rule's warning, in the engine's words",
  );
  assert.equal(added.baseVersion, baseVersionOf(disk(path)), "add: the new version is the disk's");
  assert.match(disk(path), /"x-designiq-test"/, "add: a foreign field survives");
  const shown = await outline(plugin, path, { kind: "find", text: "Payments" });
  assert.match(shown.text, /ctx_payments/, "add: the outline shows it");

  const set = await plugin.call("edit_model", { path, ops: [{ op: "set", id: "Payments", set: { team: "Billing" } }] });
  const setOut = set.structured as { changed: string[]; notes: string[] };
  assert.deepEqual(setOut.changed, ["context ctx_payments: set team"], "set: changed");
  assert.ok(setOut.notes.includes('"Payments" resolved to ctx_payments'), "set: the name resolved, in a note");

  const before = disk(path);
  const dry = await plugin.call("edit_model", {
    path,
    ops: [{ op: "add", kind: "supporting", name: "Refunds", near: "ctx_payments" }],
    dryRun: true,
  });
  const dryOut = dry.structured as { written: boolean; dryRun: boolean; wouldSave: boolean; created: string[] };
  assert.deepEqual([dryOut.written, dryOut.dryRun, dryOut.wouldSave], [false, true, true], "dry run: not written");
  assert.deepEqual(dryOut.created, ['supporting context ctx_refunds "Refunds"'], "dry run: the same report as an edit");
  assert.equal(disk(path), before, "dry run: the file is unchanged");

  const unknown = await plugin.call("edit_model", {
    path,
    ops: [{ op: "set", id: "ctx_payment", set: { name: "x" } }],
  });
  assert.equal(unknown.isError, true, "not found: an error");
  assert.equal(unknown.structured?.code, "context-map-edit/not-found", "not found: the engine's code");
  assert.match(unknown.text, /candidates: ctx_payments/, "not found: the closest ids");
  const ruled = await plugin.call("edit_model", {
    path,
    ops: [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }],
    lint: "warn",
  });
  assert.equal(ruled.structured?.code, "context-map-edit/rule", "a second relationship on a pair: refused under warn");
  assert.equal(ruled.structured?.rule, "one-relationship-per-pair", "a rule refusal: the rule");
  assert.match(ruled.text, /send instead \{"op":"set","id":"rel_cfp_submission"/, "a rule refusal: the op to send");
  const placed = await plugin.call("edit_model", { path, ops: [{ op: "add", kind: "core", name: "X", x: 10 }] });
  assert.equal(placed.structured?.code, "context-map-edit/usage", "a coordinate: usage");
  assert.equal(disk(path), before, "refused ops: the file is unchanged");

  const stale = await plugin.call("edit_model", {
    path,
    ops: [{ op: "title", name: "Conference" }],
    baseVersion: baseVersionOf("an older text"),
  });
  assert.deepEqual([stale.structured?.ok, stale.structured?.conflict], [false, true], "pinned stale: conflict");
  assert.equal(disk(path), before, "pinned stale: nothing written");

  for (const mode of ["tidy", "redraw"]) {
    const laid = await plugin.call("layout_model", { path, mode });
    assert.equal(laid.isError, false, `layout_model ${mode}: answered`);
    assert.equal(laid.structured?.notation, "context-map", `layout_model ${mode}: the notation`);
  }
  const repair = await plugin.call("layout_model", { path, mode: "repair" });
  assert.equal(repair.structured?.code, "layout-model/mode", "layout_model repair: no Context Map mode");
  assert.match(repair.text, /\btidy, redraw\b/, "layout_model repair: names the Context Map's modes");
});

test("edit_model on a board through the shipped engine: models of the repository, a group, an arrow, refusals, layouts", async () => {
  const path = "processes/round-trip.board";
  // a board saved with CRLF line endings, a canary in its meta
  writeFileSync(join(content, path), BOARD_TEXT(hide()).replaceAll("\n", "\r\n"));

  const add = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "group", ids: ["n_model"], name: "Order", as: "$order" },
      { op: "add", kind: "model", file: DMN, in: "$order", as: "$decision" },
      { op: "connect", source: "n_model", target: "$decision", label: "decides" },
      { op: "add", kind: "model", file: "processes\\order-to-cash.storm", below: "$order" },
    ],
  });
  assert.equal(add.isError, false, "add: answered");
  const added = add.structured as {
    written: boolean;
    notation: string;
    created: string[];
    aliases: string[];
    notes: string[];
    drawing: string[];
    baseVersion: string;
  };
  assert.equal(added.written, true, "add: saved");
  assert.equal(added.notation, "board", "add: the notation");
  assert.deepEqual(
    added.created,
    [
      'group n_group_order "Order" around 1 node',
      'model node n_credit_limit_check_dmn "processes/credit-limit-check.dmn"',
      'arrow e_model_credit_limit_check_dmn: n_model -> n_credit_limit_check_dmn "decides"',
      'model node n_order_to_cash_event_storming "processes/order-to-cash.storm"',
    ],
    "add: created",
  );
  assert.deepEqual(added.aliases, ["$order = n_group_order", "$decision = n_credit_limit_check_dmn"], "add: aliases");
  assert.ok(
    added.notes.includes('"processes\\order-to-cash.storm" resolved to processes/order-to-cash.storm'),
    "add: a backslash path resolved to the listed model, in a note",
  );
  assert.ok(added.drawing.includes("put n_model into n_group_order, where it was"), "add: the member kept its place");
  assert.equal(added.baseVersion, baseVersionOf(disk(path)), "add: the new version is the disk's");
  assert.ok(!disk(path).includes("\r"), "add: a board is written as its codec writes it, with LF");
  assert.match(disk(path), /"extra":/, "add: a key the board's meta holds survives");
  const shown = await outline(plugin, path, { kind: "find", text: "credit" });
  assert.match(shown.text, /n_credit_limit_check_dmn/, "add: the outline shows it");

  const before = disk(path);
  const dry = await plugin.call("edit_model", {
    path,
    ops: [{ op: "add", kind: "note", text: "Ask finance", near: "n_note", set: { color: "amber" } }],
    dryRun: true,
  });
  const dryOut = dry.structured as { written: boolean; dryRun: boolean; wouldSave: boolean; created: string[] };
  assert.deepEqual([dryOut.written, dryOut.dryRun, dryOut.wouldSave], [false, true, true], "dry run: not written");
  assert.deepEqual(dryOut.created, ['note n_note_ask_finance "Ask finance"'], "dry run: the same report as an edit");
  assert.equal(disk(path), before, "dry run: the file is unchanged");

  // the repository's models come from the store: a file that is none, a board, a Markdown document
  for (const [file, code, says] of [
    ["processes/order-to-csh.bpmn", "board-edit/not-a-model", /candidates: processes\/order-to-cash\.bpmn/],
    [BOARD, "board-edit/nested-board", /a board cannot be shown on a board/],
    [GUIDE, "board-edit/cannot-show", /a board cannot show/],
  ] as const) {
    const refused = await plugin.call("edit_model", { path, ops: [{ op: "add", kind: "model", file }] });
    assert.equal(refused.structured?.code, code, `${file}: ${code}`);
    assert.match(refused.text, says, `${file}: what it says`);
  }
  const cycle = await plugin.call("edit_model", {
    path,
    ops: [{ op: "move", ids: ["n_group_order"], in: "n_group_order" }],
  });
  assert.equal(cycle.structured?.code, "board-edit/group-cycle", "a group into itself: group-cycle");
  const image = await plugin.call("edit_model", { path, ops: [{ op: "add", kind: "image", file: "images/a.png" }] });
  assert.equal(image.structured?.code, "board-edit/unsupported", "an image: unsupported");
  assert.equal(disk(path), before, "refused ops: the file is unchanged");

  for (const mode of ["tidy", "repair"]) {
    const laid = await plugin.call("layout_model", { path, mode });
    assert.equal(laid.isError, false, `layout_model ${mode}: answered`);
    assert.equal(laid.structured?.notation, "board", `layout_model ${mode}: the notation`);
  }
  const redraw = await plugin.call("layout_model", { path, mode: "redraw" });
  assert.equal(redraw.structured?.code, "layout-model/mode", "layout_model redraw: no board mode (E22)");
  assert.match(redraw.text, /\btidy, repair\b/, "layout_model redraw: names the board's modes");
});

test("edit_model on a Team Topology through the shipped engine: the N4 request, a dry run, the rules, a pinned conflict, layouts", async () => {
  const path = "processes/round-trip.tt";
  const data = JSON.parse(fixture("packages/notations/test/fixtures/sample.tt")) as Record<string, unknown>;
  writeFileSync(join(content, path), `${JSON.stringify({ ...data, "x-designiq-test": hide() }, null, 2)}\n`);

  // the request every user tries first (docs/local-designiq-phase-2.md 4.4): Payments, using the platform
  const add = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
      { op: "connect", mode: "x-as-a-service", provider: "Cloud Platform", consumer: "$payments" },
    ],
  });
  assert.equal(add.isError, false, "add: answered");
  const added = add.structured as {
    written: boolean;
    notation: string;
    created: string[];
    aliases: string[];
    notes: string[];
    drawing: string[];
    warnings: string[];
    baseVersion: string;
  };
  assert.equal(added.written, true, "add: saved");
  assert.equal(added.notation, "team-topology", "add: the notation");
  assert.deepEqual(
    added.created,
    [
      'stream-aligned team team_payments "Payments"',
      "x-as-a-service interaction int_platform_payments: team_platform provides to team_payments",
    ],
    "add: created",
  );
  assert.deepEqual(added.aliases, ["$payments = team_payments"], "add: the alias");
  assert.ok(added.notes.includes('"Cloud Platform" resolved to team_platform'), "add: the name resolved, in a note");
  assert.deepEqual(
    added.drawing,
    [
      "placed team_payments as the next column, right of team_fraud, the first slot that parts no seated pair",
      "widened team_platform to reach team_payments",
      "pushed ann_fraud_handover below team_platform",
      "seated int_platform_payments on team_payments and team_platform",
    ],
    "add: where it went, and what moved",
  );
  assert.deepEqual(added.warnings, [], "add: no finding");
  assert.equal(added.baseVersion, baseVersionOf(disk(path)), "add: the new version is the disk's");
  assert.match(disk(path), /"x-designiq-test"/, "add: a foreign field survives");
  const shown = await outline(plugin, path, { kind: "element", id: "team_payments" });
  assert.match(shown.text, /x-as-a-service from team_platform/, "add: the outline shows the new interaction");

  const before = disk(path);
  const dry = await plugin.call("edit_model", {
    path,
    ops: [{ op: "add", kind: "annotation", text: "New in Q3", on: "team_payments" }],
    dryRun: true,
  });
  const dryOut = dry.structured as { written: boolean; dryRun: boolean; wouldSave: boolean; created: string[] };
  assert.deepEqual([dryOut.written, dryOut.dryRun, dryOut.wouldSave], [false, true, true], "dry run: not written");
  assert.deepEqual(
    dryOut.created,
    ['annotation ann_payments "New in Q3" on team_payments'],
    "dry run: the same report as an edit",
  );
  assert.equal(disk(path), before, "dry run: the file is unchanged");

  for (const [ops, code, says] of [
    [
      [{ op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "team_test_automation" }],
      "team-topology-edit/not-facing",
      /team_platform and team_test_automation do not face each other/,
    ],
    [
      [{ op: "connect", mode: "collaboration", between: ["team_checkout", "team_fraud"] }],
      "team-topology-edit/pair-exists",
      /int_checkout_fraud already connects team_checkout and team_fraud/,
    ],
    [
      [{ op: "retype", id: "team_checkout", kind: "platform" }],
      "team-topology-edit/direction",
      /team_checkout sits above team_platform/,
    ],
    [
      [{ op: "move", ids: ["team_fraud"], leftOf: "team_test_automation" }],
      "team-topology-edit/pair-broken",
      /would part int_checkout_fraud from team_checkout and team_fraud/,
    ],
    [
      [{ op: "move", ids: ["team_fraud"], below: "team_platform" }],
      "team-topology-edit/no-room",
      /ann_fraud_handover lies below team_platform, where team_fraud would go/,
    ],
    [[{ op: "add", kind: "enabling", name: "X", x: 10 }], "team-topology-edit/usage", /positions are computed/],
    [
      [{ op: "set", id: "team_paymets", set: { name: "x" } }],
      "team-topology-edit/not-found",
      /candidates: team_payments/,
    ],
  ] as const) {
    const refused = await plugin.call("edit_model", { path, ops, lint: "warn" });
    assert.equal(refused.isError, true, `${code}: refused`);
    assert.equal(refused.structured?.code, code, `${code}: the engine's code`);
    assert.match(refused.text, says, `${code}: what it says`);
  }
  assert.equal(disk(path), before, "refused ops: the file is unchanged");

  const stale = await plugin.call("edit_model", {
    path,
    ops: [{ op: "title", name: "Online shop" }],
    baseVersion: baseVersionOf("an older text"),
  });
  assert.deepEqual([stale.structured?.ok, stale.structured?.conflict], [false, true], "pinned stale: conflict");
  assert.equal(disk(path), before, "pinned stale: nothing written");

  for (const mode of ["tidy", "repair"]) {
    const laid = await plugin.call("layout_model", { path, mode });
    assert.equal(laid.isError, false, `layout_model ${mode}: answered`);
    assert.equal(laid.structured?.notation, "team-topology", `layout_model ${mode}: the notation`);
  }
  // redraw draws the columns anew, every team at its size: the platform the request widened would reach
  // two of its three columns there, so redraw widens it under the third, every interaction seated (3.5)
  const laidOut = disk(path);
  const redraw = await plugin.call("layout_model", { path, mode: "redraw" });
  assert.equal(redraw.isError, false, "layout_model redraw: answered");
  assert.equal(redraw.structured?.notation, "team-topology", "layout_model redraw: the notation");
  const drawing = (redraw.structured as { drawing: string[] }).drawing;
  assert.ok(drawing.includes("widened team_platform to reach team_checkout"), "layout_model redraw: widened, said");
  assert.notEqual(disk(path), laidOut, "layout_model redraw: written");
  assert.match(disk(path), /"x-designiq-test"/, "layout_model redraw: a foreign field survives");
  const redrawn = disk(path);
  const again = await plugin.call("layout_model", { path, mode: "redraw" });
  assert.equal(again.isError, false, "layout_model redraw again: answered");
  assert.equal(disk(path), redrawn, "layout_model redraw again: a redraw of the redraw changes nothing");
});

test("edit_model on a Team Topology: a move says only what it did (N4.3 after N4.1), refused in words where it cannot", async () => {
  const path = "processes/moves.tt";
  writeFileSync(join(content, path), fixture("packages/notations/test/fixtures/sample.tt"));
  const n4 = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
      { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
    ],
  });
  assert.equal(n4.structured?.written, true, "N4.1: saved");
  const saved = disk(path);
  const version = baseVersionOf(saved);
  /** an answer's lines without the folder line that ends it */
  const lines = (answer: ToolAnswer): string[] => {
    const all = answer.text.split("\n");
    assert.match(all.at(-1) ?? "", /^Folder: /, "the answer ends with its folder");
    return all.slice(0, -1);
  };
  const tail = "; name another neighbour, or a person makes room in the Team Topology modeler";

  for (const dryRun of [false, true]) {
    const run = dryRun ? "a dry run" : "an edit";
    // (a) Checkout lies right of Test Automation already, Discovery between them: refused, not moved 20 points
    const right = await plugin.call("edit_model", {
      path,
      ops: [{ op: "move", ids: ["team_checkout"], rightOf: "team_test_automation" }],
      dryRun,
    });
    assert.equal(right.isError, true, `${run} (a): refused`);
    assert.equal(right.structured?.code, "team-topology-edit/no-room", `${run} (a): the code`);
    assert.deepEqual(
      lines(right),
      [`op 0 (move): team_discovery lies right of team_test_automation, where team_checkout would go${tail}`],
      `${run} (a): what it says`,
    );
    // (b) Test Automation lies left of Checkout already, Discovery between them: refused, no line beside "nothing changed"
    const left = await plugin.call("edit_model", {
      path,
      ops: [{ op: "move", ids: ["team_test_automation"], leftOf: "team_checkout" }],
      dryRun,
    });
    assert.equal(left.isError, true, `${run} (b): refused`);
    assert.equal(left.structured?.code, "team-topology-edit/no-room", `${run} (b): the code`);
    assert.deepEqual(
      lines(left),
      [`op 0 (move): team_discovery lies left of team_checkout, where team_test_automation would go${tail}`],
      `${run} (b): what it says`,
    );
    // a move that leaves Discovery where it stands, next to Test Automation: it says only that nothing changed
    const stays = await plugin.call("edit_model", {
      path,
      ops: [{ op: "move", ids: ["team_discovery"], rightOf: "team_test_automation" }],
      dryRun,
    });
    assert.equal(stays.isError, false, `${run}: a move that changes nothing is answered`);
    assert.deepEqual(
      lines(stays),
      [
        dryRun
          ? `Dry run on ${path} (Team Topology): dry run, nothing would change, baseVersion ${version}.`
          : `Edited ${path} (Team Topology): nothing changed, nothing saved, baseVersion ${version}.`,
      ],
      `${run}: nothing changed, and no drawing line`,
    );
    assert.deepEqual((stays.structured as { drawing: string[] }).drawing, [], `${run}: no drawing line as data`);
    // N4.1 placed Payments right of Fraud Detection: a move there keeps the add's gap and changes nothing either
    const payments = await plugin.call("edit_model", {
      path,
      ops: [{ op: "move", ids: ["team_payments"], rightOf: "team_fraud" }],
      dryRun,
    });
    assert.equal(payments.isError, false, `${run}: Payments right of Fraud Detection is answered`);
    assert.deepEqual(lines(payments), lines(stays), `${run}: Payments stays where N4.1 put it`);
  }
  assert.equal(disk(path), saved, "no move wrote anything");
});

test("edit_model on a Team Topology: a move refused next to a neighbour offers the free side to send instead, which saves", async () => {
  const path = "processes/sends.tt";
  writeFileSync(join(content, path), fixture("packages/notations/test/fixtures/sample.tt"));
  const n4 = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
      { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
    ],
  });
  assert.equal(n4.structured?.written, true, "N4.1: saved");
  const saved = disk(path);

  // N4.1 put Payments right of Fraud Detection: Checkout cannot go there, left of Fraud Detection it can
  const refused = await plugin.call("edit_model", {
    path,
    ops: [{ op: "move", ids: ["team_checkout"], rightOf: "team_fraud" }],
  });
  assert.equal(refused.isError, true, "refused");
  assert.equal(refused.structured?.code, "team-topology-edit/no-room", "the code");
  const send = { op: "move", ids: ["team_checkout"], leftOf: "team_fraud" };
  assert.equal(
    refused.text.split("\n")[0],
    `op 0 (move): team_payments lies right of team_fraud, where team_checkout would go; send instead ${JSON.stringify(send)}`,
    "the op to send instead, in the message's words",
  );
  assert.equal(disk(path), saved, "the refusal wrote nothing");

  // the op as the refusal words it is sent as is, and saves
  const sent = await plugin.call("edit_model", {
    path,
    ops: [JSON.parse(/send instead (\{.*\})$/m.exec(refused.text)![1]!)],
  });
  assert.equal(sent.isError, false, "the op sent instead is answered");
  assert.equal(sent.structured?.written, true, "and saved");
  assert.deepEqual((sent.structured as { drawing: string[] }).drawing, [
    "moved team_checkout left of team_fraud",
    "re-seated int_checkout_fraud on team_checkout and team_fraud",
    "re-seated int_platform_checkout on team_checkout and team_platform",
  ]);
});

test("edit_model on a DMN decision: a move that leaves the rows in their order says only that nothing moved", async () => {
  const path = "processes/idle-move.dmn";
  writeFileSync(join(content, path), disk(DMN));
  const move = [{ op: "move", ids: ["Rule_small_order"], at: "last" }];
  // the first move writes the decision in its canonical form, Small Order last
  const first = await plugin.call("edit_model", { path, ops: move });
  assert.equal(first.structured?.written, true, "the first move: saved");
  const saved = disk(path);
  const version = baseVersionOf(saved);
  for (const dryRun of [false, true]) {
    const run = dryRun ? "a dry run" : "an edit";
    const again = await plugin.call("edit_model", { path, ops: move, dryRun });
    assert.equal(again.isError, false, `${run}: answered`);
    const all = again.text.split("\n");
    assert.match(all.at(-1) ?? "", /^Folder: /, "the answer ends with its folder");
    assert.deepEqual(
      all.slice(0, -1),
      [
        dryRun
          ? `Dry run on ${path} (DMN): dry run, nothing would change, baseVersion ${version}.`
          : `Edited ${path} (DMN): nothing changed, nothing saved, baseVersion ${version}.`,
        "notes:",
        "- op 0 (move): rule Rule_small_order of decision credit-limit-check is row 5 of 5 already; nothing moved",
      ],
      `${run}: nothing changed, and no changed line beside it`,
    );
    assert.deepEqual((again.structured as { changed: string[] }).changed, [], `${run}: no changed line as data`);
  }
  assert.equal(disk(path), saved, "the second move wrote nothing");
});

test("edit_model on a Value Chain through the shipped engine: N3's step and org unit, a splice, refusals, every layout", async () => {
  const path = "processes/round-trip.vc.json";
  const data = JSON.parse(fixture("packages/notations/test/fixtures/porter.vc.json")) as Record<string, unknown>;
  writeFileSync(join(content, path), `${JSON.stringify({ ...data, "x-designiq-test": hide() }, null, 2)}\n`);

  // N3 (docs/local-designiq-phase-2.md): "add Returns after Service and assign it the org unit Kundendienst"
  const add = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "add", kind: "step", name: "Returns", after: "Service", as: "$returns" },
      { op: "add", kind: "orgUnit", name: "Kundendienst", for: "$returns" },
    ],
  });
  assert.equal(add.isError, false, "add: answered");
  const added = add.structured as {
    written: boolean;
    notation: string;
    created: string[];
    aliases: string[];
    drawing: string[];
    notes: string[];
  };
  assert.equal(added.written, true, "add: saved");
  assert.equal(added.notation, "value-chain", "add: the notation");
  assert.deepEqual(
    added.created,
    [
      'step step-returns "Returns"',
      "sequence seq-service-returns: step-service -> step-returns",
      'org unit org-kundendienst "Kundendienst"',
      "assignment assign-returns-kundendienst: step-returns -> org-kundendienst",
    ],
    "add: created",
  );
  assert.deepEqual(added.aliases, ["$returns = step-returns"], "add: the alias");
  assert.deepEqual(
    added.drawing,
    ["placed step-returns after step-service", "placed org-kundendienst below step-returns"],
    "add: where they went",
  );
  assert.match(disk(path), /"x-designiq-test"/, "add: a foreign field survives");
  const repaired = await plugin.call("layout_model", { path, mode: "repair" });
  assert.equal(repaired.structured?.unchanged, true, "N3: a repair after it changes nothing");

  const splice = await plugin.call("edit_model", {
    path,
    ops: [{ op: "add", kind: "step", name: "Quality", after: "step-operations" }],
  });
  const spliced = splice.structured as { removed: string[]; drawing: string[] };
  assert.deepEqual(
    spliced.removed,
    ["sequence seq-2: step-operations -> step-outbound, replaced by seq-operations-quality and seq-quality-outbound"],
    "a splice: the connection it replaced",
  );
  assert.ok(
    spliced.drawing.includes("moved step-outbound right to make room for step-quality"),
    "a splice: the chain right of it pushed",
  );

  const before = disk(path);
  for (const [ops, code] of [
    [[{ op: "connect", source: "step-inbound", target: "step-assembly", type: "sequence", id: "seq-1" }], "exists"],
    [[{ op: "connect", source: "step-quality", target: "step-outbound" }], "not-allowed"],
    [[{ op: "connect", source: "step-testing", target: "step-operations", type: "hierarchy" }], "cycle"],
    [[{ op: "remove", ids: ["step-operations"] }], "has-sub-steps"],
    [[{ op: "retype", id: "org-kundendienst", kind: "step" }], "kind"],
    [[{ op: "add", kind: "step", name: "X", x: 10 }], "usage"],
  ] as const) {
    const refused = await plugin.call("edit_model", { path, ops: [...ops] });
    assert.equal(refused.structured?.code, `value-chain-edit/${code}`, `${code}: refused`);
  }
  assert.equal(disk(path), before, "refused ops: the file is unchanged");

  for (const mode of ["tidy", "redraw", "repair"]) {
    const laid = await plugin.call("layout_model", { path, mode });
    assert.equal(laid.isError, false, `layout_model ${mode}: answered`);
    assert.equal(laid.structured?.notation, "value-chain", `layout_model ${mode}: the notation`);
  }
});

test("edit_model on a DMN decision through the shipped engine: the example of 4.5 refused, its dry run alike, saved with accept, the red case in validate", async () => {
  const path = "processes/round-trip.dmn";
  const tests = "processes/round-trip.tests.yaml";
  const raised = "Key account above the ceiling goes to a human";
  writeFileSync(join(content, path), disk(DMN));
  writeFileSync(join(content, tests), disk("processes/credit-limit-check.tests.yaml"));
  const raise = [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }];

  const refused = await plugin.call("edit_model", { path, ops: raise });
  assert.equal(refused.structured?.code, "dmn-edit/tests-would-fail", "without accept: refused");
  assert.match(refused.text, new RegExp(`^- case 5 "${raised}" turns red: decision 'credit-limit-check'`, "m"));
  assert.match(refused.text, /^Show the user these lines\. Only if they say yes, send the same operations again/m);
  const dry = await plugin.call("edit_model", { path, ops: raise, dryRun: true });
  assert.equal(dry.structured?.code, "dmn-edit/tests-would-fail", "the dry run: refused alike");
  assert.equal(dry.text, refused.text, "in the same words");
  assert.equal(disk(path), disk(DMN), "nothing written");

  const accepted = [...raise, { op: "accept", failing: [raised] }];
  const saved = await plugin.call("edit_model", { path, ops: accepted });
  assert.equal(saved.isError, false, "with accept: answered");
  const answer = saved.structured as { written: boolean; notation: string; changed: string[]; tests: string[] };
  assert.equal(answer.written, true, "with accept: saved");
  assert.equal(answer.notation, "dmn");
  assert.deepEqual(answer.changed, ["rule Rule_key_account: Input_order_value <= 60000"]);
  assert.deepEqual(answer.tests, [
    "7 stored test cases, run on the decision before and after the change: 1 turns red",
    `case 5 "${raised}" turns red: decision 'credit-limit-check': expected "manual-review", got "approve"; ` +
      "decision 'credit-limit-check': expected rule(s) Rule_manual_review, got Rule_key_account",
    `case 5 "${raised}" stays red, as accepted: the decision gate reports it as decision/test-failed until a ` +
      "person updates the case in the decision modeler",
  ]);
  assert.match(saved.text, /^decision tests:\n- 7 stored test cases/m, "the text lists them");
  assert.ok(!/layout score/.test(saved.text), "no layout score line");

  const checked = await plugin.call("validate", { path });
  const reported = (checked.structured?.diagnostics as Array<{ ruleId: string }>) ?? [];
  assert.equal(reported.filter((d) => d.ruleId === "decision/test-failed").length, 1, "validate: the red case");

  // the requirements diagram's layout modes (PR 11): the decision is drawn whole, so repair keeps its bytes, and a
  // redraw lays it out by requirement depth, naming what it moved
  const repaired = await plugin.call("layout_model", { path, mode: "repair" });
  assert.equal(repaired.isError, false, "layout_model repair: answered");
  const redrawn = await plugin.call("layout_model", { path, mode: "redraw" });
  assert.equal(redrawn.isError, false, "layout_model redraw: answered");
  assert.match(redrawn.text, /redrew credit-limit-check in row 1/, "layout_model redraw: the format names it");
});

test("edit_model: a hit policy set to UNIQUE on rules that match together, its answer, analyze_decision and validate name each overlap", async () => {
  // the probe of 5.20.0: saved, validate at 0 and 0, analyze_decision silent, and only simulate_decision saw it
  const path = "processes/unique.dmn";
  writeFileSync(join(content, path), disk(DMN));
  writeFileSync(join(content, "processes/unique.tests.yaml"), disk("processes/credit-limit-check.tests.yaml"));
  const set = await plugin.call("edit_model", {
    path,
    ops: [{ op: "set", id: "credit-limit-check", set: { hitPolicy: "UNIQUE" } }],
  });
  assert.equal(set.isError, false, "answered");
  const out = set.structured as { written: boolean; warnings: string[]; tests: string[] };
  assert.equal(out.written, true, "saved: an overlap is a warning, never a refusal");
  const overlaps = [
    ["Rule_too_many_overdue", "Rule_blocked_customer", 'Input_segment "blocked", Input_overdue 3'],
    [
      "Rule_key_account",
      "Rule_too_many_overdue",
      'Input_segment "key-account", Input_order_value 50000, Input_overdue 3',
    ],
    ["Rule_small_order", "Rule_blocked_customer", 'Input_segment "blocked", Input_order_value 1000, Input_overdue 0'],
    ["Rule_manual_review", "Rule_blocked_customer", 'Input_segment "blocked"'],
  ];
  assert.deepEqual(
    out.warnings,
    overlaps.map(
      ([rule, earlier, input]) =>
        `rule ${rule} of decision credit-limit-check and the earlier ${earlier} both match one input (${input}), so ` +
        "it breaks UNIQUE (rules-overlap)",
    ),
    "the warnings the change added",
  );
  assert.deepEqual(
    out.tests,
    ["7 stored test cases, run on the decision before and after the change: every verdict stays"],
    "the cases stay green: UNIQUE reports the first rule that matched",
  );

  // the DMN tools' JSON is exempt from the sweep's bracket check: its number arrays ("boundaries") are no coordinates
  const analyzed = await plugin.call("analyze_decision", { path });
  boundedViews.add(analyzed.raw);
  const analysis = analyzed.structured as {
    findings: Array<{ code: string; rule?: string; example?: Record<string, unknown> }>;
  };
  assert.deepEqual(
    analysis.findings.map((f) => [f.code, f.rule, f.example]),
    [
      ["rules-overlap", "Rule_too_many_overdue", { customerSegment: "blocked", overdueInvoices: 3 }],
      ["rules-overlap", "Rule_key_account", { customerSegment: "key-account", orderValue: 50000, overdueInvoices: 3 }],
      ["rules-overlap", "Rule_small_order", { customerSegment: "blocked", orderValue: 1000, overdueInvoices: 0 }],
      ["rules-overlap", "Rule_manual_review", { customerSegment: "blocked" }],
    ],
    "analyze_decision: each overlap with an input both rules match",
  );
  const simulation = await plugin.call("simulate_decision", { path, given: analysis.findings[2]!.example! });
  boundedViews.add(simulation.raw);
  const simulated = simulation.structured as { decisions: Array<{ matchedRules: string[]; violation?: string }> };
  assert.deepEqual(simulated.decisions[0]?.matchedRules, [
    "Rule_blocked_customer",
    "Rule_small_order",
    "Rule_manual_review",
  ]);
  assert.match(simulated.decisions[0]?.violation ?? "", /^UNIQUE hit policy violated: 3 rules matched/);

  const checked = (await plugin.call("validate", { path })).structured as {
    errors: number;
    warnings: number;
    diagnostics: Array<{ ruleId: string; message: string; elements?: string[] }>;
  };
  assert.deepEqual([checked.errors, checked.warnings], [0, 4], "validate: four warnings, no error");
  // validate names a decision's findings by the decision (the ids a DMN's outline graph holds); the answer and
  // analyze_decision name the rules
  assert.deepEqual(
    checked.diagnostics.map((d) => [d.ruleId, d.message, d.elements]),
    overlaps.map(() => [
      "decision/rules-overlap",
      "two rules match one input together, which the table's hit policy does not allow",
      ["credit-limit-check"],
    ]),
    "validate: each overlap",
  );
});

test("edit_model: the save gate's line agrees with validate, a decision's naming what validate adds, a Context Map's as it is", async () => {
  /** an answer's facts on findings, and validate's */
  type Answer = { written: boolean; warnings: string[]; save: { warnings: string[]; errors?: string[] } };
  type Checked = { errors: number; warnings: number; diagnostics: Array<{ ruleId: string; elements?: string[] }> };

  // the user's check N6.1: an input "Land" added and connected in one call, which no column reads yet
  const path = "processes/gate-line.dmn";
  writeFileSync(join(content, path), disk(DMN));
  writeFileSync(join(content, "processes/gate-line.tests.yaml"), disk("processes/credit-limit-check.tests.yaml"));
  const land = await plugin.call("edit_model", {
    path,
    ops: [
      { op: "add", kind: "inputData", name: "Land", as: "$land" },
      { op: "connect", source: "$land", target: "credit-limit-check" },
    ],
  });
  assert.equal(land.isError, false, "dmn: answered");
  const out = land.structured as Answer;
  assert.equal(out.written, true, "dmn: saved");
  assert.deepEqual(
    out.warnings,
    ["decision credit-limit-check requires InputData_land, whose variable no column reads (requirement-unused)"],
    "dmn: the decision analysis' warning the change added",
  );
  assert.match(
    land.text,
    /^save gate \(without the decision analysis and the test cases, which validate adds\): 0 errors, 0 warnings$/m,
    "dmn: the gate's line names what it leaves out",
  );
  const checked = (await plugin.call("validate", { path })).structured as Checked;
  assert.deepEqual(
    checked.diagnostics.map((d) => [d.ruleId, d.elements]),
    [["decision/requirement-unused", ["credit-limit-check", "InputData_land"]]],
    "dmn: validate reports the analysis' warning",
  );
  assert.equal(out.warnings.length + out.save.warnings.length, checked.warnings, "dmn: the answer counts validate's");
  assert.equal(out.save.errors?.length ?? 0, checked.errors, "dmn: and its errors");
  assert.deepEqual(
    out.save,
    { warnings: [], validateAdds: "the decision analysis and the test cases" },
    "dmn: the save gate's findings, and what it leaves out",
  );

  // the Context Map of N1.1: the engine words the gate's WARN in its own words, and the gate counts it as validate does
  const cm = "processes/gate-line.cm.json";
  writeFileSync(join(content, cm), fixture("packages/notations/test/fixtures/conference.cm.json"));
  const payments = await plugin.call("edit_model", {
    path: cm,
    ops: [
      { op: "add", kind: "generic", name: "Payments", as: "$pay" },
      {
        op: "connect",
        pattern: "customer-supplier",
        upstream: "ctx_submission",
        downstream: "$pay",
        set: { downstreamRoles: ["ACL"] },
      },
    ],
  });
  assert.equal(payments.isError, false, "cm: answered");
  const added = payments.structured as Answer;
  assert.ok(
    added.warnings.some((w) => w.startsWith("protect-or-cooperate: rel_submission_payments: ")),
    "cm: the engine's warning",
  );
  assert.equal(Object.hasOwn(added.save, "validateAdds"), false, "cm: the gate leaves nothing out");
  assert.match(
    payments.text,
    /^save gate: 0 errors, 1 warning\n- context-map\/semantics: a Context Map relationship contradicts its pattern \(rel_submission_payments\)$/m,
    "cm: the gate's line as it is",
  );
  const cmChecked = (await plugin.call("validate", { path: cm })).structured as Checked;
  assert.deepEqual(
    cmChecked.diagnostics.map((d) => d.ruleId),
    ["context-map/semantics"],
    "cm: validate reports the gate's warning",
  );
  assert.equal(added.save.warnings.length, cmChecked.warnings, "cm: the gate counts validate's warnings");
});

test("edit_model: a warning the change adds keeps the id of the element the change created, on a dry run too", async () => {
  const path = "processes/created-ids.bpmn";
  writeFileSync(join(content, path), bpmnProcess("created-ids", "Created ids"));
  const ops = [
    { op: "add", kind: "businessRuleTask", name: "Check credit", after: "Task_1", set: { calledDecision: "nope" } },
  ];
  // a dry run returns the same report as the edit: its ids come from the text the save gate is asked about
  for (const dryRun of [true, false]) {
    const what = dryRun ? "dry run" : "edit";
    const before = disk(path);
    const out = await plugin.call("edit_model", { path, ops, ...(dryRun ? { dryRun } : {}) });
    assert.equal(out.isError, false, `${what}: a dangling decision is a warning`);
    const { warnings, written } = out.structured as { warnings: string[]; written: boolean };
    assert.equal(written, !dryRun, `${what}: written exactly when no dry run`);
    if (dryRun) assert.equal(disk(path), before, `${what}: nothing written`);
    assert.ok(
      warnings.some((w) => w.startsWith("[design-iq] refs/dangling") && w.includes("(businessRuleTask_checkCredit)")),
      `${what}: the added warning names the businessRuleTask the change created`,
    );
  }
});

/** a refusal of the toy in a registered engine's words: phrases the BPMN importer's warnings also use */
const TOY_REFUSAL = (i: number, verb: string): string =>
  `op ${i} (${verb}): unknown type ${verb}, the toy knows title only; send instead {"op":"title","name":"..."}`;

/** a toy Context Map engine: `title` sets the map's title; its layout modes leave the map as it is */
function toyContextMap(): ModelEngine {
  const run = (text: string, ops: readonly unknown[]): EngineOutput => {
    const doc = JSON.parse(text) as Record<string, unknown>;
    const changed: string[] = [];
    ops.forEach((raw, i) => {
      const op = raw as { op?: unknown; name?: unknown };
      if (op.op === "connect") {
        throw new EngineRefusal("rule", `op ${i} (connect): one-relationship-per-pair: a pair has one`, "model", {
          op: i,
          rule: "one-relationship-per-pair",
          ids: ["ctx_a", "ctx_b"],
          send: { op: "set", id: "rel_a_b" },
        });
      }
      if (op.op !== "title" || typeof op.name !== "string") {
        throw new EngineRefusal("usage", TOY_REFUSAL(i, String(op.op)), "usage", { op: i });
      }
      doc.title = op.name;
      changed.push(`title "${op.name}"`);
    });
    const out = `${JSON.stringify(doc, null, 2)}\n`;
    return {
      text: out,
      unchanged: out === text,
      report: { created: [], changed, removed: [], notes: [] },
      ids: { created: [], changed: [], removed: [] },
    };
  };
  return {
    notation: "context-map",
    catalog: {
      ops: [{ op: "title", schema: { shape: { op: {}, name: {} } }, doc: "name*  the map's title" }],
      kinds: {},
      placement: [],
      ids: [],
      examples: [{ on: "template", ops: [{ op: "title", name: "Payments" }] }],
      refusals: ["usage"],
    },
    layoutModes: ["tidy", "repair"],
    apply: async (text, ops) => run(text, ops),
    layout: async (text) => run(text, []),
  };
}

/** designIQ local in this process on the copy, with `registry` as its engines, and a client */
async function inProcess(registry: EngineRegistry): Promise<{
  call(name: string, args: Record<string, unknown>): Promise<ToolAnswer>;
  description(name: string): Promise<string>;
  instructions(): string;
  close(): Promise<void>;
}> {
  const bpmn: BpmnEngineRunner = { run: () => Promise.reject(new Error("no BPMN engine in this session")) };
  const { server } = createLocalServer({
    kind: "plugin",
    version: "0.0.0-test",
    env: { designiqRoot: content, cwd: tempDir("designiq-cwd-"), home: homeDir() },
    probe: fsFolderProbe,
    store: new FileContentStore(),
    repoInit: fsRepoInit,
    importSource: fsImportSource(),
    engines: { bpmn, runner: new InlineRunner(registry), registry },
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
  });
  const client = new Client({ name: "designiq-engine-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    async call(name, args) {
      const r = await client.callTool({ name, arguments: args });
      const raw = JSON.stringify(r);
      const text = ((r.content ?? []) as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n");
      recorded.push({ where: `toy engine ${name}`, text: raw, decoded: text, visible: true });
      return {
        isError: r.isError === true,
        text,
        structured: r.structuredContent as Record<string, unknown> | undefined,
        meta: r._meta as Record<string, unknown> | undefined,
        raw,
      };
    },
    async description(name) {
      return (await client.listTools()).tools.find((t) => t.name === name)?.description ?? "";
    },
    instructions: () => client.getInstructions() ?? "",
    close: () => client.close(),
  };
}

test("edit_model, describe_operations and layout_model through an injected engine: a toy Context Map engine", async () => {
  const local = await inProcess({ "context-map": toyContextMap() });
  try {
    const before = disk(CM);
    const edited = await local.call("edit_model", { path: CM, ops: [{ op: "title", name: "Conference planner" }] });
    assert.equal(edited.isError, false, "edit_model: answered");
    const out = edited.structured as { written: boolean; notation: string; changed: string[]; layout?: unknown };
    assert.equal(out.written, true, "edit_model: saved");
    assert.equal(out.notation, "context-map", "edit_model: the notation");
    assert.deepEqual(out.changed, ['title "Conference planner"'], "edit_model: the toy's report");
    assert.equal("layout" in out, false, "edit_model: no layout score for an engine that has none");
    assert.doesNotMatch(edited.text, /layout score/, "edit_model: no layout line");
    assert.match(disk(CM), /"title": "Conference planner"/, "edit_model: on disk");
    assert.notEqual(disk(CM), before, "edit_model: the file changed");

    const described = await local.call("describe_operations", { notation: "context-map" });
    assert.equal(described.structured?.engine, true, "describe_operations: an engine");
    assert.deepEqual(described.structured?.layoutModes, ["tidy", "repair"], "describe_operations: the toy's modes");
    assert.match(described.text, /^title\s+name\*/m, "describe_operations: the toy's ops table");
    assert.match(
      described.text,
      /Layout modes \(layout_model\): tidy \(.*\); repair \(/,
      "describe_operations: its modes",
    );
    assert.match(described.text, /context-map-edit\/usage/, "describe_operations: its refusal codes");

    const repaired = await local.call("layout_model", { path: CM, mode: "repair" });
    assert.equal(repaired.isError, false, "layout_model repair: answered");
    assert.equal(repaired.structured?.unchanged, true, "layout_model repair: the toy's layout changes nothing");
    const redraw = await local.call("layout_model", { path: CM, mode: "redraw" });
    assert.equal(redraw.structured?.code, "layout-model/mode", "layout_model redraw: a mode the toy lacks");
    assert.match(redraw.text, /\btidy, repair\b/, "layout_model redraw: names the toy's modes");

    const refused = await local.call("edit_model", { path: CM, ops: [{ op: "add" }] });
    assert.equal(refused.structured?.code, "context-map-edit/usage", "an op the toy refuses: its code");
    // an engine's own words pass unchanged, even where they use a phrase of the BPMN importer's warnings
    assert.ok(refused.text.startsWith(`${TOY_REFUSAL(0, "add")}\n`), "an op the toy refuses: its words, unchanged");
    assert.equal(
      String(refused.structured?.message).split("\n")[0],
      TOY_REFUSAL(0, "add"),
      "an op the toy refuses: its words in structuredContent",
    );
    assert.equal(refused.structured?.op, 0, "an op the toy refuses: its index in structuredContent");
    assert.equal("rule" in (refused.structured ?? {}), false, "an op the toy refuses: no rule but for code rule");
    const ruled = await local.call("edit_model", { path: CM, ops: [{ op: "connect" }] });
    assert.equal(ruled.structured?.code, "context-map-edit/rule", "a rule the toy refuses on: its code");
    assert.equal(ruled.structured?.op, 0, "a rule refusal: the op's index");
    assert.equal(ruled.structured?.rule, "one-relationship-per-pair", "a rule refusal: the rule");
    for (const key of ["ids", "send", "details"]) {
      assert.equal(key in (ruled.structured ?? {}), false, `a rule refusal: no ${key} beside the op and the rule`);
    }
    const named = "Duplicate ID check: unknown type of map, duplicate ID found";
    const renamed = await local.call("edit_model", { path: CM, ops: [{ op: "title", name: named }] });
    assert.deepEqual(
      (renamed.structured as { changed: string[] }).changed,
      [`title "${named}"`],
      "a name with such a phrase: unchanged",
    );
    const tt = await local.call("edit_model", { path: TT, ops: [{ op: "add" }] });
    assert.equal(tt.structured?.code, "edit-model/no-engine", "team topology: still no engine");

    for (const name of ["edit_model", "describe_operations", "layout_model"]) {
      assert.match(await local.description(name), /Context Maps/, `${name}: its description names Context Maps`);
    }
    assert.match(local.instructions(), /a BPMN process or a Context Map with `edit_model`/, "the instructions too");
  } finally {
    await local.close();
  }
  // the shipped registry, whichever engines it holds: an engine exactly for EDIT_NOTATIONS
  const shipped = [CM, TT, VC, BOARD, DMN].map((path) => ({ path, notation: byExtension(path)!.id }));
  for (const { notation } of shipped) {
    const described = await plugin.call("describe_operations", { notation });
    assert.equal(described.structured?.engine, EDIT_NOTATIONS.includes(notation), `shipped, ${notation}: engine`);
  }
  const without = shipped.find(({ notation }) => !EDIT_NOTATIONS.includes(notation));
  if (without !== undefined) {
    const plain = await plugin.call("edit_model", { path: without.path, ops: [{ op: "title", name: "x" }] });
    assert.equal(plain.structured?.code, "edit-model/no-engine", `shipped, ${without.notation}: no engine`);
  }
});

test("describe_operations: the BPMN, Context Map, board, Team Topology, Value Chain and DMN operations; notations without an engine say what to use", async () => {
  const bpmn = await plugin.call("describe_operations", { notation: "bpmn" });
  assert.equal(bpmn.structured?.engine, true, "bpmn: an engine");
  assert.match(bpmn.text, /^add\s+kind\*/m, "bpmn: the ops table");
  assert.match(bpmn.text, /Kinds: /, "bpmn: the kinds");
  assert.ok(!/edit_process|get_process_outline|layout_process/.test(bpmn.text), "bpmn: local tool words");
  for (const [notation, points] of [["wardley", /edit_text/]] as const) {
    const answer = await plugin.call("describe_operations", { notation });
    assert.equal(answer.structured?.engine, false, `${notation}: no engine yet`);
    assert.match(answer.text, points, `${notation}: what to use instead`);
  }
  const cm = await plugin.call("describe_operations", { notation: "context-map" });
  assert.equal(cm.structured?.engine, true, "context-map: an engine");
  assert.deepEqual(cm.structured?.layoutModes, ["tidy", "redraw"], "context-map: its layout modes");
  assert.match(cm.text, /^connect\s+pattern\*/m, "context-map: the ops table");
  assert.match(cm.text, /context-map-edit\/rule/, "context-map: its refusal codes");
  assert.ok(!/edit_process|get_process_outline|layout_process/.test(cm.text), "context-map: local tool words");
  const board = await plugin.call("describe_operations", { notation: "board" });
  assert.equal(board.structured?.engine, true, "board: an engine");
  assert.deepEqual(board.structured?.layoutModes, ["tidy", "repair"], "board: its layout modes, no redraw (E22)");
  assert.match(board.text, /^group\s+ids\*/m, "board: the ops table");
  assert.match(board.text, /board-edit\/nested-board/, "board: its refusal codes");
  assert.ok(!/text editor/.test(board.text), "board: no longer only a text editor's");
  const tt = await plugin.call("describe_operations", { notation: "team-topology" });
  assert.equal(tt.structured?.engine, true, "team-topology: an engine");
  assert.deepEqual(tt.structured?.layoutModes, ["tidy", "redraw", "repair"], "team-topology: its layout modes");
  assert.match(tt.text, /^connect\s+mode\*/m, "team-topology: the ops table");
  assert.match(tt.text, /team-topology-edit\/pair-broken/, "team-topology: its refusal codes");
  assert.ok(!/edit_process|get_process_outline|layout_process/.test(tt.text), "team-topology: local tool words");
  const vc = await plugin.call("describe_operations", { notation: "value-chain" });
  assert.equal(vc.structured?.engine, true, "value-chain: an engine");
  assert.deepEqual(vc.structured?.layoutModes, ["tidy", "redraw", "repair"], "value-chain: its layout modes");
  assert.match(vc.text, /^add\s+kind\*\(step\|orgUnit\)/m, "value-chain: the ops table");
  assert.match(vc.text, /value-chain-edit\/has-sub-steps/, "value-chain: its refusal codes");
  assert.ok(!/open_value_chain_modeler/.test(vc.text), "value-chain: no longer only the widget's");
  const dmn = await plugin.call("describe_operations", { notation: "dmn" });
  assert.equal(dmn.structured?.engine, true, "dmn: an engine");
  assert.deepEqual(dmn.structured?.layoutModes, ["tidy", "redraw", "repair"], "dmn: the requirements diagram's modes");
  assert.match(dmn.text, /^accept\s+failing\*/m, "dmn: accept in the ops table");
  assert.match(dmn.text, /^connect\s+source\* target\*/m, "dmn: connect in the ops table");
  assert.match(dmn.text, /dmn-edit\/tests-would-fail/, "dmn: its refusal codes");
  assert.match(dmn.text, /dmn-edit\/still-read/, "dmn: the requirements diagram's refusal codes");
  assert.match(dmn.text, /Layout modes \(layout_model\): tidy \(/, "dmn: its layout modes");
  // a board's repair turns every arrow, the ones whose sides its author set included: its promise says so
  assert.match(
    board.text,
    /repair \(moves no node that has a place; [^)]*turns[^)]*\)/,
    "board: repair's promise names the arrows it turns",
  );
});

// ── DMN ─────────────────────────────────────────────────────────────────────

test("the DMN tools: simulate, analyze and run the tests of process-documentation's decision", async () => {
  const exempt = (answer: ToolAnswer): ToolAnswer => (boundedViews.add(answer.raw), answer);
  const sim = await plugin.call("simulate_decision", {
    path: DMN,
    given: { customerSegment: "blocked", orderValue: 50, overdueInvoices: 0 },
  });
  assert.equal(sim.isError, false, "simulate: answered");
  const simulated = JSON.parse(sim.text) as { decisions: Array<{ value: unknown; matchedRules: string[] }> };
  assert.equal(simulated.decisions[0]?.value, "reject", "simulate: the outcome");
  assert.ok(simulated.decisions[0]?.matchedRules.includes("Rule_blocked_customer"), "simulate: the rule that fired");
  assert.deepEqual(sim.structured, simulated, "simulate: structuredContent repeats the text");

  exempt(sim);
  const analysis = exempt(await plugin.call("analyze_decision", { path: DMN }));
  const analyzed = JSON.parse(analysis.text) as { ok: boolean; baseVersion: string; variables: unknown[] };
  assert.equal(analyzed.ok, true, "analyze: no findings");
  assert.equal(analyzed.baseVersion, baseVersionOf(disk(DMN)), "analyze: the version it analysed");
  assert.equal(analyzed.variables.length, 3, "analyze: three variables");

  const run = exempt(await plugin.call("run_decision_tests", { path: DMN }));
  const ran = JSON.parse(run.text) as { cases: Array<{ status: string; name: string }>; testsPath: string };
  assert.equal(ran.cases.length, 7, "run: the stored suite's seven cases");
  assert.ok(
    ran.cases.every((c) => c.status === "pass"),
    "run: all pass",
  );
  assert.equal(ran.testsPath, "processes/credit-limit-check.tests.yaml", "run: the suite it ran");
  assert.ok(!/^\s*(cases|- name|given|expect):/m.test(run.text), "run: parsed cases, never the YAML");

  const trial = exempt(
    await plugin.call("run_decision_tests", {
      path: DMN,
      cases: [{ name: "a trial", given: { customerSegment: "standard", orderValue: 10, overdueInvoices: 0 } }],
    }),
  );
  const tried = JSON.parse(trial.text) as { testsPath: string | null; cases: Array<{ status: string }> };
  assert.equal(tried.testsPath, null, "trial: nothing stored");
  assert.equal(tried.cases[0]?.status, "pending", "trial: a case without an expectation is pending");

  const notDmn = await plugin.call("simulate_decision", { path: BPMN, given: {} });
  assert.equal(notDmn.structured?.code, "decision/not-dmn", "simulate on a BPMN process: refused");

  // the decision modeler's calls: {repo: <root id>, path}, no key, the Live Host's JSON as the first text block
  const mcpb = sessions.find((s) => s.label === "mcpb")!;
  await mcpb.app("get_model_content", { path: DMN });
  const widget = exempt(await mcpb.call("analyze_decision", { repo: rootId, path: DMN }));
  assert.equal(widget.isError, false, "the modeler's analyze_decision: answered");
  assert.equal((JSON.parse(widget.text) as { path: string }).path, DMN, "the modeler's analyze_decision: JSON");
  const widgetRun = exempt(await mcpb.call("run_decision_tests", { repo: rootId, path: DMN }));
  assert.equal((JSON.parse(widgetRun.text) as { cases: unknown[] }).cases.length, 7, "the modeler's run");
});

// ── the BPMN engine's worker ────────────────────────────────────────────────

test("the BPMN engine: its worker URL is injectable, and the server ends with the connection after a BPMN call", async () => {
  const worker = fileURLToPath(new URL("../../../packages/model-engines/src/bpmn/engine-worker.ts", import.meta.url));
  const given = await open("plugin worker", {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: content },
    extraArgs: ["--engine-worker", worker],
  });
  const answer = await outline(given, SUB);
  assert.equal(answer.isError, false, "--engine-worker: the engine runs on the named worker");
  const missing = await open("plugin no worker", {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: content },
    extraArgs: ["--engine-worker", join(tempDir("designiq-worker-"), "missing-worker.js")],
  });
  const failed = await outline(missing, SUB);
  assert.equal(failed.isError, true, "a missing worker: refused");
  assert.equal(failed.structured?.code, "bpmn-engine/failed", "a missing worker: the engine did not start");

  const home = homeDir();
  // a bare environment, as a client starts the server; on Windows os.homedir() reads USERPROFILE, and Node needs
  // SystemRoot there
  const windows = process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot };
  const child = spawn(process.execPath, [SERVER, "--kind", "plugin", "--root", content], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      USERPROFILE: home,
      DESIGNIQ_STATE_DIR: tempDir("designiq-state-"),
      ...windows,
    },
    cwd: tempDir("designiq-cwd-"),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  child.stdout.on("data", (d: Buffer) => (stdout += String(d)));
  child.stderr.on("data", () => undefined);
  const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  const send = (m: object): void => {
    child.stdin.write(`${JSON.stringify(m)}\n`);
  };
  const answered = (id: number): Promise<void> =>
    new Promise((done, fail) => {
      const timer = setInterval(() => {
        if (stdout.split("\n").some((l) => l.includes(`"id":${id}`))) {
          clearInterval(timer);
          clearTimeout(deadline); // a pending deadline would keep the file's process alive a minute
          done();
        }
      }, 50);
      const deadline = setTimeout(() => (clearInterval(timer), fail(new Error(`no answer to request ${id}`))), 60_000);
    });
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
  });
  await answered(1);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_outline", arguments: { path: SUB } } });
  await answered(2);
  assert.match(stdout, /callActivity|userTask/, "the BPMN call answered through the worker");
  child.stdin.end();
  const timeout = new Promise<"timeout">((done) => setTimeout(() => done("timeout"), 15_000).unref());
  const code = await Promise.race([exited, timeout]);
  if (code === "timeout") child.kill("SIGKILL");
  assert.notEqual(code, "timeout", "the server ends once the client closes, its engine worker with it");
});

// ── the sweep ───────────────────────────────────────────────────────────────

test("no model-visible result or stderr line carries file syntax or a canary", () => {
  assert.ok(recorded.filter((r) => r.visible).length > 60, "the sweep has results to look at");
  const brackets = FILE_SYNTAX.filter((n) => n instanceof RegExp);
  const syntax = FILE_SYNTAX.filter((n) => !(n instanceof RegExp));
  assert.deepEqual(leaks(recorded, syntax), [], "file syntax in a model-visible result");
  const outsideBounded = recorded.filter((r) => !boundedViews.has(r.text));
  assert.deepEqual(leaks(outsideBounded, brackets), [], "coordinate brackets outside an element's own DSL line");
  assert.deepEqual(leaks(recorded, hidden), [], "a canary in a model-visible result");
  for (const s of sessions) {
    const bad = s.stderr.filter((line) => hidden.some((x) => line.includes(x)) || /^\s+at /.test(line));
    assert.equal(bad.length, 0, `${s.label}: stderr carries a canary or a stack`);
  }
});
