/**
 * designIQ's engine kit (engine-kit.ts) on the Value Chain engine
 * (src/value-chain/, docs/local-designiq-phase-2.md 4.3, 7 and PR 7b): K1 to K18
 * over the template, porter.vc.json, the four Value Chain fixtures of apps/web's
 * browser tests, the validator's value chain, the outline-leak test's chain with
 * its canaries and a chain whose ids are longer than the outline shows
 * (engine-value-chain-fixtures.ts); the kit adds a CRLF copy of the first
 * canonical one. The engine runs as a host runs it: through the gate, the change
 * loop and the worker.
 *
 * Beside the kit, what designIQ's host adds to the engine: the AppError
 * `value-chain-edit/<code>` each refusal becomes (ADR 0010, E13), whatever lint
 * says; the gate's answer to the batches and layouts whose report the
 * engine-level tests read, with no line added; the gate taking every redraw of
 * their seeded random value chains; the template the engine-level tests write
 * as a literal, equal to templateFor's; and K13's gated attempts by what an
 * attempt runs, the move budget and the bridge cap near the size cap.
 * What the engine answers itself, run directly, and the browser layouter check's
 * inputs are engine-value-chain.test.ts's and engine-value-chain-layout.test.ts's.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { templateFor } from "@designiq/notations/templates";
import { type ChainConnection, type DiagramElement, serializeDocument } from "@miragon/value-chain-schema-model";

import type { GateTask, ModelLayoutMode } from "../src/index.ts";
import { valueChainEngine } from "../src/value-chain/engine.ts";
import {
  gate,
  KIT,
  KIT_BOUND_MS,
  KIT_MAX_DOC_BYTES,
  KIT_WORDS,
  kitBoundOn,
  kitGateAddsNothing,
  kitRefusalMapped,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";
import {
  AT_THE_BOUND,
  bowtie,
  boxes,
  BROKEN,
  chain,
  conn,
  doc,
  FIXTURES,
  KIN_TAIL,
  largeId,
  LEAK,
  LONG_A,
  LONG_B,
  LONG_IDS,
  LONG_KID,
  LONG_KIN,
  LONG_ORG,
  LONG_PARENT,
  org,
  OUTLINE_LEAK,
  PATH,
  PORTER,
  seededChains,
  SMALL,
  step,
  TAIL,
  TEMPLATE,
  TWINS,
  UNREADABLES,
} from "./engine-value-chain-fixtures.ts";
import {
  detached,
  FOREIGN,
  LOOSE,
  OVERLAPPING,
  pile,
  PORTER as LAYOUT_PORTER,
} from "./engine-value-chain-layout-fixtures.ts";

/** the first step of a text, by id */
const firstStep = (text: string): DiagramElement | undefined =>
  [...doc(text).elements].filter((e) => e.elementType === "step").sort((a, b) => (a.id < b.id ? -1 : 1))[0];

// ── a value chain near the size cap ─────────────────────────────────────────

const PER_ROW = 40;

/**
 * Rows of 40 steps in sequence, every third with a sub-step and the sub-step's
 * org unit, about 93 % of the size cap: what an op on a large value chain pushes,
 * re-splices and routes.
 */
function large(): string {
  const build = (n: number): string => {
    const elements: DiagramElement[] = [];
    const connections: ChainConnection[] = [];
    for (let i = 0; i < n; i++) {
      const x = 40 + (i % PER_ROW) * 220;
      const y = 40 + Math.floor(i / PER_ROW) * 400;
      elements.push({ ...step(largeId("step", i), x, y), name: `Step ${i} of the large chain` });
      if (i % PER_ROW > 0) {
        connections.push(
          conn(`seq-${i}`, "sequence", largeId("step", i - 1), largeId("step", i), [
            { x: x - 60, y: y + 30 },
            { x: x + 30, y: y + 30 },
          ]),
        );
      }
      if (i % 3 !== 0) continue;
      elements.push(step(largeId("sub", i), x, y + 120));
      connections.push(
        conn(`hier-${i}`, "hierarchy", largeId("step", i), largeId("sub", i), [
          { x: x + 80, y: y + 60 },
          { x: x + 80, y: y + 120 },
        ]),
      );
      elements.push(org(largeId("org", i), x + 15, y + 240));
      connections.push(
        conn(`assign-${i}`, "assignment", largeId("sub", i), largeId("org", i), [
          { x: x + 80, y: y + 180 },
          { x: x + 80, y: y + 240 },
        ]),
      );
    }
    return chain(elements, connections, "Large");
  };
  const SAMPLE = 600;
  const perStep = Buffer.byteLength(build(SAMPLE), "utf8") / SAMPLE;
  return build(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perStep));
}

let LARGE: string | undefined;
const largeChain = (): string => (LARGE ??= large());

/** K13's batch: a step spliced in after the first, which pushes nearly every element right and routes their connections */
const LARGE_OPS: Ops = [{ op: "add", kind: "step", name: "Large", after: largeId("step", 0) }];
/** a step after the first, 100 times: every one pushes nearly the whole chain, past the move budget */
const MANY_OPS: Ops = Array.from({ length: 100 }, (_, i) => ({
  op: "add",
  kind: "step",
  name: `Many ${i}`,
  after: largeId("step", 0),
}));

/**
 * step-hub with as many others on one side as fit near the cap (about 16,000):
 * `out` its successors, `in` its predecessors, `orgs` org units assigned to it,
 * `kids` its sub-steps, all in a grid right of it and below. What a splice next
 * to a large fan replaces, what a redraw lays out under one step, what a rake
 * under one parent draws.
 */
function fan(kind: "out" | "in" | "orgs" | "kids"): string {
  const build = (n: number): string => {
    const elements: DiagramElement[] = [step("step-hub", 40, 40)];
    const connections: ChainConnection[] = [];
    for (let i = 0; i < n; i++) {
      const x = 300 + (i % 100) * 220;
      const y = 140 + Math.floor(i / 100) * 100;
      const id = largeId(kind === "orgs" ? "org" : "step", i);
      elements.push(kind === "orgs" ? org(id, x, y) : step(id, x, y));
      connections.push(
        kind === "out"
          ? conn(largeId("seq", i), "sequence", "step-hub", id)
          : kind === "in"
            ? conn(largeId("seq", i), "sequence", id, "step-hub")
            : kind === "orgs"
              ? conn(largeId("assign", i), "assignment", "step-hub", id)
              : conn(largeId("hier", i), "hierarchy", "step-hub", id),
      );
    }
    return chain(elements, connections, "Fan");
  };
  const SAMPLE = 1_000;
  const perElement = Buffer.byteLength(build(SAMPLE), "utf8") / SAMPLE;
  return build(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perElement));
}

const FANS = new Map<string, string>();
const fanOf = (kind: "out" | "in" | "orgs" | "kids"): string => {
  let text = FANS.get(kind);
  if (text === undefined) FANS.set(kind, (text = fan(kind)));
  return text;
};

/** K17: a step right after Service, out of the chain: a move after Service splices it in where it stands */
const UNCHAINED = await (async () => {
  const ctx = { path: PATH, words: KIT_WORDS };
  const added = await valueChainEngine.apply(
    PORTER,
    [{ op: "add", kind: "step", name: "X", after: "step-service" }],
    ctx,
  );
  return (await valueChainEngine.apply(added.text, [{ op: "remove", ids: ["seq-service-x"] }], ctx)).text;
})();

const SUBJECT: KitSubject = {
  engine: valueChainEngine,
  path: PATH,
  fixtures: FIXTURES,
  noop: (text) => {
    const s = firstStep(text);
    return s ? [{ op: "set", id: s.id, set: { name: s.name } }] : undefined;
  },
  rename: (text) => {
    const s = firstStep(text);
    return s ? [{ op: "set", id: s.id, set: { name: `${s.name} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    {
      name: "outline-leak",
      text: OUTLINE_LEAK,
      canaries: LEAK,
      batches: [
        [{ op: "set", id: "step-a", set: { color: "#335DE5" }, unset: ["link"] }],
        [{ op: "add", kind: "step", name: "Ship", after: "step-a" }],
        [{ op: "remove", ids: ["step-a"], bridge: true }],
      ],
    },
    {
      name: "long ids",
      text: LONG_IDS,
      canaries: TAIL,
      batches: [
        [{ op: "add", kind: "step", name: "Next", after: LONG_A }],
        [{ op: "add", kind: "step", name: "Before", before: LONG_B }],
        [{ op: "connect", source: LONG_A, target: LONG_B }],
        [{ op: "connect", source: LONG_A, target: LONG_ORG, type: "hierarchy" }],
        [{ op: "connect", source: LONG_B, target: LONG_A, type: "hierarchy" }],
        [{ op: "remove", ids: [LONG_A], bridge: true }],
        [{ op: "move", ids: [LONG_B], under: LONG_A }],
        [{ op: "retype", id: LONG_ORG, kind: "step" }],
      ],
    },
    {
      name: "long ids under a parent",
      text: LONG_KIN,
      canaries: KIN_TAIL,
      batches: [
        [{ op: "remove", ids: ["step-parent"] }],
        [{ op: "remove", ids: ["step-parent"], bridge: true }],
        [{ op: "remove", ids: [LONG_PARENT] }],
        [{ op: "move", ids: ["step-parent"], under: LONG_KID }],
      ],
    },
  ],
  batch: (text, n): Ops => {
    const s = firstStep(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && s ? { op: "set", id: s.id, set: { name: `Kit ${i}` } } : { op: "add", kind: "step", name: `Kit ${i}` },
    );
  },
  unreadable: UNREADABLES,
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "step-billing", set: { name: "Invoicing" } }],
    coEdit: (text) => {
      const d = doc(text);
      return serializeDocument({ ...d, elements: d.elements.filter((e) => e.id !== "step-billing") });
    },
  },
  // K13 (docs/local-designiq-phase-2.md G9): one gated attempt that pushes nearly every element of the large
  // chain right and routes their connections anew. PR 7a set the Value Chain's bound at 4 s (kitBoundOn: 10 s
  // on windows-latest), so that a loaded run does not fail on it; PR 7b keeps it: on the VM it was built on,
  // the costliest attempts near the cap ("K13 timings" below: this one, a move before the first step, redraw,
  // a splice next to a fan of 16,000 sequences, three in one batch, a rake of 16,000 sub-steps drawn anew, a
  // redraw of 16,000 org units under one step) took 1.5 to 2.1 s alone and up to 2.6 s with the package's
  // other test files beside them. "K13 timings" prints the figures against G9's 2 s.
  large: { text: largeChain, ops: LARGE_OPS, boundMs: 4_000 },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "step", name: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "step-nowhere", set: { name: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Orders", set: { name: "y" } }] },
    exists: { on: PORTER, ops: [{ op: "add", kind: "step", name: "Inbound", id: "step-inbound" }] },
    "not-allowed": { on: PORTER, ops: [{ op: "connect", source: "step-inbound", target: "step-operations" }] },
    cycle: {
      on: PORTER,
      ops: [{ op: "connect", source: "step-assembly", target: "step-operations", type: "hierarchy" }],
    },
    "has-sub-steps": { on: PORTER, ops: [{ op: "remove", ids: ["step-operations"] }] },
    kind: { on: PORTER, ops: [{ op: "retype", id: "step-inbound", kind: "orgUnit" }] },
    "no-room": { on: AT_THE_BOUND, ops: [{ op: "add", kind: "step", name: "Past", after: "step-edge" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
  moves: [
    {
      name: "a step out of its chain",
      text: UNCHAINED,
      batches: [[{ op: "move", ids: ["step-x"], after: "step-service" }]],
    },
  ],
};

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Value Chain engine`, () => check(SUBJECT));
}

/** the AppError a gated call throws */
async function refusal(text: string, ops: Ops, lint: "block" | "warn" = "block"): Promise<AppError> {
  try {
    await gate(SUBJECT, text, { kind: "apply", ops }, lint);
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("the batch is refused");
}

// ── what the host adds ──────────────────────────────────────────────────────

test("the template the engine-level tests write is designIQ's templateFor, byte for byte", () => {
  assert.equal(templateFor("value-chain", "kit", "Kit"), TEMPLATE);
  assert.equal(
    serializeDocument({ schemaVersion: 1, meta: { name: "Kit" }, elements: [], connections: [] }),
    TEMPLATE,
    "a new value chain's text",
  );
});

test("E13: the gate answers each refusal of the engine as value-chain-edit/<code> with its status, whatever lint says", async () => {
  const answers: { code: string; status: number }[] = [];
  for (const p of Object.values(SUBJECT.provoke))
    answers.push(await kitRefusalMapped(SUBJECT, p.on, { kind: "apply", ops: p.ops }));
  answers.push(await kitRefusalMapped(SUBJECT, PORTER, { kind: "layout", mode: "expand" as ModelLayoutMode }));
  answers.push(
    await kitRefusalMapped(
      SUBJECT,
      pile(60, (i) => ({ x: 100 + i, y: 100 })),
      { kind: "layout", mode: "tidy" },
    ),
  );
  assert.deepEqual(answers, [
    { code: "value-chain-edit/usage", status: 400 },
    { code: "value-chain-edit/not-found", status: 400 },
    { code: "value-chain-edit/ambiguous", status: 400 },
    { code: "value-chain-edit/exists", status: 400 },
    { code: "value-chain-edit/not-allowed", status: 422 },
    { code: "value-chain-edit/cycle", status: 422 },
    { code: "value-chain-edit/has-sub-steps", status: 422 },
    { code: "value-chain-edit/kind", status: 422 },
    { code: "value-chain-edit/no-room", status: 422 },
    { code: "value-chain-edit/parse", status: 422 },
    { code: "value-chain-edit/usage", status: 400 },
    { code: "value-chain-edit/no-room", status: 422 },
  ]);
});

test("the gate adds no line where the engine-level tests read a report: no finding, no dropped-fields note", async () => {
  const cases: [string, GateTask][] = [
    [PORTER, { kind: "apply", ops: [{ op: "remove", ids: ["step-outbound"], bridge: true }] }],
    [
      PORTER,
      {
        kind: "apply",
        ops: [
          { op: "add", kind: "step", name: "Returns", after: "Service", as: "$returns" },
          { op: "add", kind: "orgUnit", name: "Kundendienst", for: "$returns" },
        ],
      },
    ],
    [PORTER, { kind: "apply", ops: [{ op: "add", kind: "step", name: "Quality", after: "step-operations" }] }],
    [PORTER, { kind: "apply", ops: [{ op: "move", ids: ["step-service"], before: "step-marketing" }] }],
    [
      PORTER,
      {
        kind: "apply",
        ops: [{ op: "connect", source: "step-inbound", target: "step-operations", ifAbsent: true, as: "$seq" }],
      },
    ],
    [FOREIGN, { kind: "layout", mode: "repair" }],
    [LOOSE, { kind: "layout", mode: "repair" }],
    [detached(LAYOUT_PORTER), { kind: "layout", mode: "repair" }],
    [OVERLAPPING, { kind: "layout", mode: "tidy" }],
    [LAYOUT_PORTER, { kind: "layout", mode: "redraw" }],
  ];
  for (const [text, task] of cases) await kitGateAddsNothing(SUBJECT, text, task);
});

test("the seeded random value chains through the gate: it takes each redraw and the redraw of it under lint block", async () => {
  // engine-value-chain.test.ts holds the redraws to no overlap and a fixed point; the gate refuses one that adds an
  // error or changes what no id declares
  const problems: string[] = [];
  for (const [round, text] of seededChains().entries()) {
    try {
      const out = await gate(SUBJECT, text, { kind: "layout", mode: "redraw" });
      await gate(SUBJECT, out.text, { kind: "layout", mode: "redraw" });
    } catch (e) {
      problems.push(`round ${round}: ${e instanceof AppError ? `${e.code}: ${e.message}` : String(e)}`);
    }
  }
  assert.deepEqual(problems, []);
});

// ── K13 ─────────────────────────────────────────────────────────────────────

/** G9 on this runner, for the diagnostics */
const G9_MS = kitBoundOn(KIT_BOUND_MS);

test("K13 timings: one gated attempt near the cap for each costly op, and redraw", async (t) => {
  // tidy and repair print theirs in engine-kit-value-chain-layout.test.ts, the move budget and the bridge cap in
  // their own tests below; the cheap ops (a title, an org unit, a connect) cost the read, the write and the gate,
  // which these include
  const after = (anchor: string, name: string): Record<string, unknown> => ({
    op: "add",
    kind: "step",
    name,
    after: anchor,
  });
  const tasks: [string, () => string, GateTask][] = [
    [
      "a step after the first (nearly every element pushed, its routes drawn)",
      largeChain,
      { kind: "apply", ops: LARGE_OPS },
    ],
    [
      "a step removed with bridge (its gap checked against every element)",
      largeChain,
      { kind: "apply", ops: [{ op: "remove", ids: [largeId("step", 1)], bridge: true }] },
    ],
    [
      "a step moved before the first (a re-splice and a push)",
      largeChain,
      { kind: "apply", ops: [{ op: "move", ids: [largeId("step", 3)], before: largeId("step", 0) }] },
    ],
    ["redraw", largeChain, { kind: "layout", mode: "redraw" }],
    [
      "a step after a step with a successor fan (each of its sequences replaced)",
      () => fanOf("out"),
      { kind: "apply", ops: [after("step-hub", "Fan")] },
    ],
    [
      "three steps after it, one after another, in one batch (the fan replaced three times)",
      () => fanOf("out"),
      { kind: "apply", ops: [after("step-hub", "Fan 1"), after("step-fan-1", "Fan 2"), after("step-fan-2", "Fan 3")] },
    ],
    [
      "a step before a step with a predecessor fan",
      () => fanOf("in"),
      { kind: "apply", ops: [{ op: "add", kind: "step", name: "Fan", before: "step-hub" }] },
    ],
    [
      "a sub-step under a step with a sub-step fan (its whole rake drawn anew)",
      () => fanOf("kids"),
      { kind: "apply", ops: [{ op: "add", kind: "step", name: "Fan", under: "step-hub" }] },
    ],
    ["redraw of a step with an org unit fan", () => fanOf("orgs"), { kind: "layout", mode: "redraw" }],
  ];
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const slow: string[] = [];
  for (const [what, text, task] of tasks) {
    const big = text();
    const bytes = Buffer.byteLength(big, "utf8");
    assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `${what}: near the cap, ${bytes} bytes`);
    // the gate runs the engine inline, on this thread, and each run reads the text anew
    const timing = await kitTimed(bound, async () => {
      try {
        await gate(SUBJECT, big, task, "warn");
        return "answered";
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
        return `refused ${e.code}`;
      }
    });
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)} (${timing.out}; G9 here: under ${G9_MS} ms)`);
    if (timing.ms >= bound) slow.push(`${what}: ${kitTook(timing)}`);
  }
  assert.deepEqual(slow, [], `every attempt under ${bound} ms`);
});

test("the move budget: a batch that would move more elements than it allows is no-room, not a long wait", async (t) => {
  const big = largeChain();
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const timing = await kitTimed(bound, () => refusal(big, MANY_OPS, "warn"));
  const e = timing.out;
  t.diagnostic(
    `K13 ${process.platform}: 100 steps after the first, refused at the move budget: ${kitTook(timing)} (G9 here: under ${G9_MS} ms)`,
  );
  assert.ok(timing.ms < bound, `refused in ${kitTook(timing)}`);
  assert.equal(e.code, "value-chain-edit/no-room");
  assert.match(
    e.message,
    /^op \d+ \(add\): making room for step-many-\d+ would move more than 1,000,000 elements in this batch; split the batch or move elements apart first$/,
  );
});

// ── the bridges ─────────────────────────────────────────────────────────────

/** a bowtie near the size cap: about 9,000 steps before the hub and as many after it */
function largeBowtie(): string {
  const SAMPLE = 500;
  const perPair = Buffer.byteLength(bowtie(SAMPLE, SAMPLE), "utf8") / SAMPLE;
  return bowtie(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perPair), Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perPair));
}

test("K13: a bridge near the cap that would add millions of sequences is refused under the bound", async (t) => {
  const big = largeBowtie();
  const bytes = Buffer.byteLength(big, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const tasks: [string, Ops][] = [
    ["a hub removed with bridge", [{ op: "remove", ids: ["step-hub"], bridge: true }]],
    ["a hub moved out of its chain", [{ op: "move", ids: ["step-hub"], after: "step-anchor" }]],
  ];
  for (const [what, ops] of tasks) {
    const timing = await kitTimed(bound, () => refusal(big, ops, "warn"));
    t.diagnostic(
      `K13 ${process.platform}: ${what}, refused at the bridge cap: ${kitTook(timing)} (G9 here: under ${G9_MS} ms)`,
    );
    assert.equal(timing.out.code, "value-chain-edit/no-room", what);
    assert.ok(timing.ms < bound, `${what}: refused in ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});
