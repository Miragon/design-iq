/**
 * G9 (docs/local-designiq-phase-2.md): while one edit_model or layout_model
 * attempt runs on a model near the size cap, designIQ local's stdio server keeps
 * answering. The registered engines and their gate, and the store's save gate on
 * the write, run in a worker thread (@designiq/model-engines/node WorkerRunner,
 * src/server.ts), so the server's own thread is never blocked longer than G9's
 * bound (kitBoundOn of the engine kit: 2 s, on windows-latest 2.5 times that) and
 * MCP requests, pings and the modelers' widget calls get their answers in the
 * meantime.
 *
 * The server is started as the plugin starts it (node src/server.ts over stdio)
 * on a temp copy of process-documentation with a board, a value chain and a
 * decision table near the size cap. While an attempt runs, the client pings it over and over; the longest
 * round trip is the longest the server's event loop stood still. What the server
 * still does on its own thread (the read, the version and line endings, for a
 * decision with stored test cases the behaviour diff, the answer, the write) is
 * part of what is measured; the outline ids of a text this large it reads in
 * the saves' worker (src/application/outline-ids.ts, server-thread.test.ts).
 * Each case prints its time, its longest ping and the machine's load as
 * diagnostics: a bound missed only under load shows as such. Part of
 * test:portable: it holds on Windows, with kitBoundOn's factor.
 *
 * A second server, started as Claude Desktop starts it (--kind mcpb, a modeler
 * shown), takes the modelers' saves. Their content checks run in a worker thread
 * of their own, beside the attempts' (src/server.ts hands the store that one's
 * gate): a modeler's save of the board near the cap leaves the server's thread
 * free (the pings' round trips add up to under half the save's time; with the
 * checks on the server's thread they were nearly all of it), and while attempts
 * queue up on the board, two saves of another model answer within G9's bound,
 * one saved and one a conflict, before the attempts are done.
 *
 * A failing assertion names the case and the times, never a file's text.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { docCodecForPath } from "@designiq/notations/codecs";

import { KIT_BOUND_MS, KIT_MAX_DOC_BYTES, kitBoundOn } from "../../../packages/model-engines/test/engine-kit.ts";
import { exampleCopy, type Recorded, Session, type ToolAnswer } from "./mcp-session.ts";

const BOARD = "processes/large.board";
const CHAIN = "processes/large.vc.json";
const DECISION = "processes/large.dmn";
/** G9 on this runner */
const BOUND_MS = kitBoundOn(KIT_BOUND_MS);
/** the client's pause between two pings */
const PING_GAP_MS = 10;

/** the machine's load while a case ran, for its diagnostic (the 1-minute average; 0 where the OS has none) */
const load = (): string => `the load ${loadavg()[0]!.toFixed(1)} on ${availableParallelism()} cores`;

type Attrs = Record<string, unknown>;

/** `build(n)` for the largest n whose text stays within `share` of the size cap, by the bytes of one more element */
function nearCap(build: (n: number) => string, share: number, sample: number): string {
  const per = (Buffer.byteLength(build(sample * 2)) - Buffer.byteLength(build(sample))) / sample;
  const base = Buffer.byteLength(build(0));
  return build(Math.floor((KIT_MAX_DOC_BYTES * share - base) / per));
}

/**
 * A board of notes in rows of 200, about 95 % of the size cap, every second note
 * over half of the one before it: tidy moves half the notes (the engine kit's
 * costliest tidy near the cap, engine-kit-board.test.ts "K13 timings").
 */
function largeBoard(): string {
  const codec = docCodecForPath(BOARD);
  assert.ok(codec, "a board has its codec");
  return nearCap(
    (n) => {
      const elements: Record<string, Attrs> = {};
      for (let i = 0; i < n; i++) {
        const c = i % 200;
        const id = `n_${String(i).padStart(8, "0")}`;
        elements[id] = {
          kind: "node",
          type: "text",
          text: `Note ${id} of the large board.`,
          x: 100_000 + Math.floor(c / 2) * 720 + (c % 2) * 200,
          y: 100_000 + Math.floor(i / 200) * 240,
          width: 280,
          height: 160,
          z: "a",
        };
      }
      return codec.encode({ elements, meta: { title: "Large", version: 1 } });
    },
    0.95,
    1_000,
  );
}

const stepId = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(6, "0")}`;

/**
 * Rows of 40 steps in sequence, every third with a sub-step and its org unit,
 * about 93 % of the size cap (engine-kit-value-chain.test.ts's large chain): a
 * splice after the first step pushes nearly every element and routes its
 * connections, a redraw lays the whole chain out anew.
 */
function largeChain(): string {
  const box = (x: number, y: number, width: number) => ({ x, y, width, height: 60 });
  const route = (x1: number, y1: number, x2: number, y2: number) => [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ];
  return nearCap(
    (n) => {
      const elements: Attrs[] = [];
      const connections: Attrs[] = [];
      for (let i = 0; i < n; i++) {
        const x = 40 + (i % 40) * 220;
        const y = 40 + Math.floor(i / 40) * 400;
        const step = stepId("step", i);
        elements.push({ id: step, elementType: "step", name: `Step ${i} of the large chain`, bounds: box(x, y, 160) });
        if (i % 40 > 0) {
          connections.push({
            id: `seq-${i}`,
            connectionType: "sequence",
            source: stepId("step", i - 1),
            target: step,
            waypoints: route(x - 60, y + 30, x + 30, y + 30),
          });
        }
        if (i % 3 !== 0) continue;
        const sub = stepId("sub", i);
        const org = stepId("org", i);
        elements.push({ id: sub, elementType: "step", name: sub, bounds: box(x, y + 120, 160) });
        elements.push({ id: org, elementType: "orgUnit", name: org, bounds: box(x + 15, y + 240, 130) });
        connections.push(
          {
            id: `hier-${i}`,
            connectionType: "hierarchy",
            source: step,
            target: sub,
            waypoints: route(x + 80, y + 60, x + 80, y + 120),
          },
          {
            id: `assign-${i}`,
            connectionType: "assignment",
            source: sub,
            target: org,
            waypoints: route(x + 80, y + 180, x + 80, y + 240),
          },
        );
      }
      return `${JSON.stringify({ schemaVersion: 1, meta: { name: "Large" }, elements, connections }, null, 2)}\n`;
    },
    0.93,
    600,
  );
}

const SEGMENTS = ['"gold"', '"silver"', '"bronze"', '"gold","silver"'];

/**
 * A decision table of rules on three inputs, about 92 % of the size cap, written
 * as dmn-moddle formats it (engine-kit-dmn.test.ts's large table): a rule added at
 * its top and a cell set run dmn-moddle's read and write, the cell checks, the
 * analysis before and after and the gate's validation of both texts. No stored
 * test cases sit next to it, so the behaviour step runs none.
 */
function largeDecision(): string {
  return nearCap(
    (n) => {
      const rules: string[] = [];
      for (let i = 0; i < n; i++) {
        const id = String(i).padStart(8, "0");
        const entry = (tag: string, entryId: string, text: string): string =>
          `        <${tag} id="${entryId}">\n          <text>${text}</text>\n        </${tag}>`;
        rules.push(
          [
            `      <rule id="Rule_${id}">`,
            `        <description>Rule ${i} of the large table.</description>`,
            entry("inputEntry", `UnaryTests_${id}_segment`, SEGMENTS[i % SEGMENTS.length]!),
            entry("inputEntry", `UnaryTests_${id}_amount`, `[${i}..${i + 10}]`),
            entry("inputEntry", `UnaryTests_${id}_count`, i % 3 === 0 ? "-" : `&lt; ${i % 7}`),
            entry("outputEntry", `LiteralExpression_${id}`, i % 2 === 0 ? '"approve"' : '"reject"'),
            "      </rule>",
          ].join("\n"),
        );
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="Definitions_large" name="Large" namespace="http://designiq.dev/dmn/large">
  <inputData id="InputData_segment" name="Segment">
    <variable id="Variable_segment" name="segment" typeRef="string" />
  </inputData>
  <decision id="large" name="Large">
    <variable id="Variable_large" name="result" typeRef="string" />
    <informationRequirement id="InformationRequirement_segment">
      <requiredInput href="#InputData_segment" />
    </informationRequirement>
    <decisionTable id="DecisionTable_large" hitPolicy="FIRST">
      <input id="Input_segment" label="Segment">
        <inputExpression id="InputExpression_segment" typeRef="string">
          <text>segment</text>
        </inputExpression>
        <inputValues id="InputValues_segment">
          <text>"gold","silver","bronze"</text>
        </inputValues>
      </input>
      <input id="Input_amount" label="Amount">
        <inputExpression id="InputExpression_amount" typeRef="number">
          <text>amount</text>
        </inputExpression>
      </input>
      <input id="Input_count" label="Count">
        <inputExpression id="InputExpression_count" typeRef="number">
          <text>count</text>
        </inputExpression>
      </input>
      <output id="Output_result" name="result" typeRef="string">
        <outputValues id="OutputValues_result">
          <text>"approve","reject"</text>
        </outputValues>
      </output>
${rules.join("\n")}
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_large">
      <dmndi:DMNShape id="DMNShape_large" dmnElementRef="large">
        <dc:Bounds height="80" width="180" x="160" y="100" />
      </dmndi:DMNShape>
      <dmndi:DMNShape id="DMNShape_segment" dmnElementRef="InputData_segment">
        <dc:Bounds height="45" width="125" x="187" y="260" />
      </dmndi:DMNShape>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;
    },
    0.92,
    1_000,
  );
}

const recorded: Recorded[] = [];
/** the plugin's server: the attempts */
let s: Session;
/** Claude Desktop's server with a modeler shown: the modelers' saves */
let desk: Session;
/** the board near the cap, as both servers' folders hold it */
let board: string;

before(async () => {
  const content = exampleCopy();
  board = largeBoard();
  for (const [path, text] of [
    [BOARD, board],
    [CHAIN, largeChain()],
    [DECISION, largeDecision()],
  ] as const) {
    const bytes = Buffer.byteLength(text);
    assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `${path} lies near the cap`);
    writeFileSync(join(content, path), text);
  }
  s = await Session.open("stall", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: content } });
  const desktop = exampleCopy("desk");
  writeFileSync(join(desktop, BOARD), board);
  desk = await Session.open("stall desk", recorded, { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: desktop } });
  // the folder is found on the first call: not part of what is measured
  assert.equal((await s.call("list_models")).isError, false, "list_models answered");
  assert.equal((await desk.call("list_models")).isError, false, "list_models answered on the desk");
});

after(async () => {
  await s?.close().catch(() => undefined);
  await desk?.close().catch(() => undefined);
});

/**
 * `call` on `on`'s server while the client pings it: the answer, the call's time, the longest ping round trip and
 * all of them added up (`stood`: about the time the server's thread was busy while the call ran)
 */
async function whileRunning(
  call: () => Promise<ToolAnswer>,
  on: Session = s,
): Promise<{ answer: ToolAnswer; ms: number; longest: number; stood: number; pings: number }> {
  let done = false;
  let longest = 0;
  let stood = 0;
  let pings = 0;
  const started = performance.now();
  const running = call().finally(() => {
    done = true;
  });
  while (!done) {
    const sent = performance.now();
    await on.client.ping();
    const rtt = performance.now() - sent;
    longest = Math.max(longest, rtt);
    stood += rtt;
    pings++;
    await new Promise((resolve) => setTimeout(resolve, PING_GAP_MS));
  }
  const answer = await running;
  return { answer, ms: performance.now() - started, longest, stood, pings };
}

const CASES: [string, () => Promise<ToolAnswer>][] = [
  [
    "edit_model on the board: a note and an arrow to it",
    () =>
      s.call("edit_model", {
        path: BOARD,
        ops: [
          { op: "add", kind: "note", text: "Large", as: "$large" },
          { op: "connect", source: "n_00000000", target: "$large", label: "feeds" },
        ],
      }),
  ],
  ["layout_model on the board: tidy moves half the notes", () => s.call("layout_model", { path: BOARD, mode: "tidy" })],
  [
    "edit_model on the value chain: three steps spliced in after the first, a step moved before it",
    () =>
      s.call("edit_model", {
        path: CHAIN,
        ops: [
          { op: "add", kind: "step", name: "Large 1", after: stepId("step", 0) },
          { op: "add", kind: "step", name: "Large 2", after: stepId("step", 0) },
          { op: "add", kind: "step", name: "Large 3", after: stepId("step", 0) },
          { op: "move", ids: [stepId("step", 3)], before: stepId("step", 0) },
        ],
      }),
  ],
  [
    "layout_model on the value chain: redraw lays it out anew",
    () => s.call("layout_model", { path: CHAIN, mode: "redraw" }),
  ],
  [
    "edit_model on the decision table: a rule added at its top, a cell of the next one set",
    () =>
      s.call("edit_model", {
        path: DECISION,
        ops: [
          {
            op: "add",
            kind: "rule",
            decision: "large",
            at: "first",
            when: { Input_segment: '"gold"', Input_amount: "< 0" },
            then: { Output_result: '"reject"' },
            annotation: "Negative amounts are rejected",
          },
          { op: "set", id: "Rule_00000000", set: { when: { Input_amount: "[0..5]" } } },
        ],
      }),
  ],
];

for (const [what, call] of CASES) {
  test(`G9: the server answers pings while it runs ${what}`, async (t) => {
    const { answer, ms, longest, pings } = await whileRunning(call);
    t.diagnostic(
      `G9 ${process.platform}: ${what}: ${Math.round(ms)} ms, the longest ping ${Math.round(longest)} ms ` +
        `of ${pings} (the bound: ${BOUND_MS} ms; ${load()})`,
    );
    assert.equal(answer.isError, false, `${what}: answered (${String(answer.structured?.code ?? "")})`);
    assert.equal(answer.structured?.written, true, `${what}: written`);
    assert.ok(pings > 1, `${what}: the client pinged while it ran`);
    assert.ok(
      longest < BOUND_MS,
      `${what}: the server stood still for ${Math.round(longest)} ms, the bound is ${BOUND_MS} ms`,
    );
  });
}

const BPMN = "processes/order-to-cash.bpmn";

/** what get_model_content answers a modeler */
interface Loaded {
  repo: string;
  content: string;
  baseVersion: string;
}

/** what save_model_content answers a modeler: saved, or a conflict */
interface Saved {
  ok: boolean;
  conflict?: boolean;
  baseVersion?: string;
}

/** a modeler's save of `content` over what it loaded */
const save = (loaded: Loaded, path: string, content: string): Promise<ToolAnswer> =>
  desk.call("save_model_content", { repo: loaded.repo, path, content, baseVersion: loaded.baseVersion });

test("G9: a modeler's save of the board near the cap leaves the server's thread free: its checks run off it", async (t) => {
  // the board as the modeler loaded it (get_model_content answers its text twice, more than the SDK's stdio
  // buffer of 10 MiB takes): the folder's repo, the text's version
  const { repo } = await desk.app<Loaded>("get_model_content", { path: BPMN });
  const loaded: Loaded = { repo, content: board, baseVersion: baseVersionOf(board) };
  const codec = docCodecForPath(BOARD);
  assert.ok(codec, "a board has its codec");
  const doc = codec.decode(loaded.content);
  doc.elements["n_saved"] = { kind: "node", type: "text", text: "Saved", x: 0, y: 0, width: 280, height: 160, z: "b" };
  const { answer, ms, longest, stood, pings } = await whileRunning(() => save(loaded, BOARD, codec.encode(doc)), desk);
  t.diagnostic(
    `G9 ${process.platform}: save_model_content of the board: ${Math.round(ms)} ms, the longest ping ` +
      `${Math.round(longest)} ms of ${pings}, ${Math.round(stood)} ms in all (the bound: ${BOUND_MS} ms, and in all ` +
      `under half the save's time; ${load()})`,
  );
  assert.equal(answer.isError, false, "the save answered");
  assert.equal((JSON.parse(answer.text) as Saved).ok, true, "the board is saved");
  assert.ok(pings > 1, "the client pinged while it ran");
  assert.ok(longest < BOUND_MS, `the server stood still for ${Math.round(longest)} ms, the bound is ${BOUND_MS} ms`);
  // the checks are most of a save near the cap: on the server's thread it stood still for nearly all of the save
  assert.ok(
    stood < ms / 2,
    `the server stood still for ${Math.round(stood)} ms of the save's ${Math.round(ms)} ms: its checks ran on ` +
      "the server's thread",
  );
});

test("G9: while attempts on the board queue, two saves of another model answer within the bound: one saved, one a conflict", async (t) => {
  // the saves' worker is up: a save before what is measured
  const first = await desk.app<Loaded>("get_model_content", { path: BPMN });
  const warmed = await save(first, BPMN, first.content.replace("?>", "?>\n<!-- warm -->"));
  assert.equal(warmed.isError, false, "a first save answered");

  const started = performance.now();
  const edits = [1, 2, 3].map((i) =>
    desk
      .call("edit_model", { path: BOARD, ops: [{ op: "add", kind: "note", text: `Queued ${i}` }] })
      .then(() => performance.now() - started),
  );
  // the first attempt runs, the other two wait for it
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const read = await desk.app<Loaded>("get_model_content", { path: BPMN });
  const sent = performance.now();
  const saves = await Promise.all(
    [1, 2].map((i) =>
      save(read, BPMN, read.content.replace("<!-- warm -->", `<!-- saved ${i} -->`)).then((answer) => ({
        answer,
        ms: performance.now() - sent,
      })),
    ),
  );
  const savedAt = performance.now() - started;
  const editsDone = await Promise.all(edits);
  t.diagnostic(
    `G9 ${process.platform}: two saves of ${BPMN} behind three attempts on the board: ` +
      `${saves.map((x) => Math.round(x.ms)).join(" and ")} ms, answered at ${Math.round(savedAt)} ms; the attempts ` +
      `done at ${editsDone.map(Math.round).join(", ")} ms (the bound: ${BOUND_MS} ms; ${load()})`,
  );
  for (const [i, { answer, ms }] of saves.entries()) {
    assert.equal(answer.isError, false, `save ${i + 1} answered without an error (no content/locked)`);
    assert.ok(ms < BOUND_MS, `save ${i + 1} took ${Math.round(ms)} ms, the bound is ${BOUND_MS} ms`);
  }
  const outcomes = saves.map(({ answer }) => JSON.parse(answer.text) as Saved);
  assert.equal(outcomes.filter((o) => o.ok).length, 1, "one save is written");
  assert.equal(outcomes.filter((o) => !o.ok && o.conflict === true).length, 1, "the other one is a conflict");
  assert.ok(savedAt < Math.max(...editsDone), "the saves answered while attempts on the board still ran");
});
