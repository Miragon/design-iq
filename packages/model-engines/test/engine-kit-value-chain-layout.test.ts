/**
 * designIQ's host on the Value Chain layouter, which the engine's package
 * (@miragon/value-chain-operations, ADR 0011, S1) tests directly
 * (test/layout.test.ts in Miragon/modeler-suite): the layout modes through the gate
 * and the change loop with a registry of their own, as designIQ local runs them. The loop's layout_model
 * writes a repair, a dry run writes nothing, a CRLF copy that repair leaves is
 * not written, and an unreadable value chain is refused as
 * `value-chain-edit/parse` with nothing written; an empty batch normalizes a
 * foreign copy; and K13: one gated layout near the cap, tidy and repair, tidy on
 * a pile and on steps far larger than the index's cells.
 *
 * A failing assertion names the fixture, the mode or the id, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

import { baseVersionOf, type PutOutcome, type SaveCheck } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { valueChainEngine } from "@miragon/value-chain-operations";
import type { ChainConnection, DiagramElement } from "@miragon/value-chain-schema-model";

import { ENGINES } from "../src/engines.ts";
import {
  type Applied,
  type BpmnEngineRunner,
  editModel,
  gatedApply,
  InlineRunner,
  layoutModel,
  type Lint,
  type ModelEditIo,
  type ModelLayoutMode,
} from "../src/index.ts";
import { KIT_BOUND_MS, KIT_MAX_DOC_BYTES, KIT_WORDS, kitBoundOn, kitTimed, kitTook } from "./engine-kit.ts";
import { FOREIGN, org, PATH, PORTER } from "./engine-kit-value-chain-fixtures.ts";
import {
  boundsOf,
  chain,
  conn,
  detached,
  OVERLAPPING,
  pile,
  routesOf,
  step,
  unreadable,
} from "./engine-kit-value-chain-layout-fixtures.ts";

const REGISTRY = { "value-chain": valueChainEngine };

// ── running the engine as a host does ───────────────────────────────────────

const layout = (t: string, mode: ModelLayoutMode, lint: Lint = "block"): Promise<Applied> =>
  gatedApply(t, {
    notation: "value-chain",
    engine: valueChainEngine,
    runner: new InlineRunner(REGISTRY),
    task: { kind: "layout", mode },
    path: PATH,
    lint,
    words: KIT_WORDS,
  });

/** a document in memory, as the change loop's io */
function memoryIo(content: string): ModelEditIo & { engine: BpmnEngineRunner; doc: () => string; writes: number } {
  let current = content;
  const io = {
    writes: 0,
    doc: () => current,
    engine: { run: () => Promise.reject(new Error("no BPMN here")) } as BpmnEngineRunner,
    read: async (p: string) => ({ path: p, content: current, baseVersion: baseVersionOf(current) }),
    write: async (p: string, body: { content: string; baseVersion: string }): Promise<PutOutcome> => {
      io.writes++;
      const previous = current;
      current = body.content;
      return {
        ok: true,
        result: { path: p, baseVersion: baseVersionOf(current), warnings: [] },
        previous,
        next: current,
      };
    },
    check: async (): Promise<SaveCheck> => ({ ok: true, warnings: [] }),
    modelIds: async () => undefined,
  };
  return io;
}

// ── the engine in the change loop ───────────────────────────────────────────

test("layout_model's loop runs the engine, which ./engines registers, with redraw among its modes", async () => {
  assert.equal(ENGINES["value-chain"], valueChainEngine, "registered as its package gives it");
  assert.deepEqual(valueChainEngine.layoutModes, ["tidy", "redraw", "repair"]);

  const io = memoryIo(detached(PORTER));
  const out = await layoutModel(io, PATH, { mode: "repair" }, { registry: REGISTRY, words: KIT_WORDS });
  assert.ok(out.ok && out.written, "repaired and written");
  assert.equal(io.doc(), PORTER);

  const dry = memoryIo(OVERLAPPING);
  const dried = await layoutModel(dry, PATH, { mode: "tidy" }, { registry: REGISTRY, words: KIT_WORDS, dryRun: true });
  assert.ok(dried.ok && !dried.written, "a dry run");
  assert.equal(dry.writes, 0, "writes nothing");

  const crlf = memoryIo(PORTER.replaceAll("\n", "\r\n"));
  const kept = await layoutModel(crlf, PATH, { mode: "repair" }, { registry: REGISTRY, words: KIT_WORDS });
  assert.ok(kept.ok && kept.unchanged, "a CRLF copy of porter is unchanged");
  assert.equal(crlf.writes, 0);

  const redrawn = memoryIo(PORTER);
  const drawn = await layoutModel(redrawn, PATH, { mode: "redraw" }, { registry: REGISTRY, words: KIT_WORDS });
  assert.ok(drawn.ok && drawn.written, "redrawn and written");
});

test("an empty batch normalizes a foreign copy and keeps its routes", async () => {
  const io = memoryIo(FOREIGN);
  const out = await editModel(io, PATH, [], { registry: REGISTRY, words: KIT_WORDS });
  assert.ok(out.ok && out.written, "the foreign copy normalized");
  assert.deepEqual(routesOf(io.doc()), routesOf(FOREIGN));
});

test("parse: the change loop refuses an unreadable value chain as value-chain-edit/parse; nothing is written", async () => {
  const hidden = `Q${randomBytes(12).toString("hex")}`;
  for (const [i, t] of unreadable(hidden).entries()) {
    const io = memoryIo(t);
    await assert.rejects(
      layoutModel(io, PATH, { mode: "repair" }, { registry: REGISTRY, words: KIT_WORDS }),
      (err: unknown) => err instanceof AppError && err.code === "value-chain-edit/parse",
    );
    assert.equal(io.writes, 0, `text ${i}: nothing written`);
  }
});

// ── K13 ─────────────────────────────────────────────────────────────────────

/**
 * A value chain near the size cap: rows of steps in sequence, every third
 * with a sub-step and an org unit; every tenth sub-step overlaps its parent and
 * every fifth route reaches neither of its elements (`conn`'s without one), so
 * tidy and repair work.
 */
function large(): string {
  const PER_ROW = 40;
  const id = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(6, "0")}`;
  const build = (n: number): string => {
    const elements: DiagramElement[] = [];
    const connections: ChainConnection[] = [];
    for (let i = 0; i < n; i++) {
      const x = 40 + (i % PER_ROW) * 220;
      const y = 40 + Math.floor(i / PER_ROW) * 400;
      elements.push({ ...step(id("step", i), x, y), name: `Step ${i} of the large chain` });
      if (i % PER_ROW > 0) {
        const route = [
          { x: x - 60, y: y + 30 },
          { x: x + 30, y: y + 30 },
        ];
        connections.push(
          conn(`seq-${i}`, "sequence", id("step", i - 1), id("step", i), i % 5 === 0 ? undefined : route),
        );
      }
      if (i % 3 !== 0) continue;
      elements.push(step(id("sub", i), x, y + (i % 10 === 0 ? 40 : 120)));
      const down = [
        { x: x + 80, y: y + 60 },
        { x: x + 80, y: y + 120 },
      ];
      connections.push(conn(`hier-${i}`, "hierarchy", id("step", i), id("sub", i), i % 5 === 0 ? undefined : down));
      elements.push(org(id("org", i), x + 15, y + 240));
      connections.push(
        conn(`assign-${i}`, "assignment", id("sub", i), id("org", i), [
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

/**
 * K13 (docs/local-designiq-phase-2.md, section 7 and G9): one gated layout near
 * the cap, the first on the large text (cold), timed on the work that costs:
 * parse, the pass and its routes, the two serializations (the canonical check and
 * the text written), the read-back and the gate's checks. On the machine PR 7a
 * was built on (a VM where Context Map's K13 takes 0.8 to 1.05 s, about as long as
 * on windows-latest in PR 3's CI run, 1,040 ms; 518 ms on ubuntu-latest) tidy and
 * repair took 0.9 to 1.1 s alone and 1.0 to 1.8 s with the package's other test
 * files running beside them, and tidy on the pile below 1.4 s. So a loaded run
 * may come close to G9's 2 s: the bound here is 4 s, and windows-latest, which
 * runs these tests two to four times slower than ubuntu-latest, gets the kit's
 * factor on it (kitBoundOn, 10 s). The figures print as diagnostics against G9
 * on the runner (kitBoundOn of 2 s); whether VC meets G9, and so whether it needs
 * the worker (docs/local-designiq-phase-2.md, section 5, "Worker fallback"), is
 * read from CI's. PR 7b registers the engine with this bound kept: its kit's "K13
 * timings" print the operations' costly cases and redraw beside these. The bound
 * holds the time the layout's thread ran, and a run over it is timed again, the
 * fastest of up to three counting (kitTimed): the runner shares its cores.
 */
const K13_BOUND_MS = kitBoundOn(4_000);
/** G9 on this runner, for the diagnostics */
const G9_MS = kitBoundOn(KIT_BOUND_MS);

test("K13: tidy and repair on a value chain near the cap, one gated attempt each", async (t) => {
  const big = largeChain();
  const bytes = Buffer.byteLength(big, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  for (const mode of ["tidy", "repair"] as const) {
    // the layout runs inline, on this thread, and each run reads the text anew
    const timing = await kitTimed(K13_BOUND_MS, () => layout(big, mode, "warn"));
    t.diagnostic(`K13 ${process.platform}: ${mode} on ${bytes} bytes: ${kitTook(timing)} (G9 here: under ${G9_MS} ms)`);
    assert.equal(timing.out.unchanged, false, `${mode}: it moved or routed something`);
    assert.ok(timing.ms < K13_BOUND_MS, `${mode}: ${kitTook(timing)}, the bound is ${K13_BOUND_MS} ms`);
  }
});

/** a pile near the size cap: every step at one spot, each in sequence after the one before */
function largePile(): string {
  const SAMPLE = 600;
  const perStep =
    Buffer.byteLength(
      pile(SAMPLE, () => ({ x: 100, y: 100 }), "Large pile"),
      "utf8",
    ) / SAMPLE;
  return pile(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perStep), () => ({ x: 100, y: 100 }), "Large pile");
}

/**
 * K13 on the worst file tidy meets: a hand-written or imported value chain with
 * every element at one spot, near the cap. Every element moves below the one
 * before it and every route is drawn anew, in one gated attempt under the same
 * bound.
 */
test("K13: tidy on a pile near the cap, one gated attempt", async (t) => {
  const big = largePile();
  const bytes = Buffer.byteLength(big, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const timing = await kitTimed(K13_BOUND_MS, () => layout(big, "tidy", "warn"));
  t.diagnostic(
    `K13 ${process.platform}: tidy on a pile of ${bytes} bytes: ${kitTook(timing)} (G9 here: under ${G9_MS} ms)`,
  );
  const steps = [...boundsOf(timing.out.text).values()].sort((a, b) => a.y - b.y);
  assert.ok(
    steps.every((b, i) => b.x === 100 && b.y === 100 + 90 * i),
    "every step 30 below the one before",
  );
  assert.ok(timing.ms < K13_BOUND_MS, `tidy: ${kitTook(timing)}, the bound is ${K13_BOUND_MS} ms`);
});

/**
 * K13 on steps far larger than the cells of the kit's RectIndex
 * (docs/local-designiq-phase-2.md, section 5, "Tidy near the cap"): a value
 * chain near the cap of steps of 9,000 by 9,000 (wider and taller than the 16 by
 * 16 cells of 512 the index files a box under in its finest grid), 10,000 apart
 * in rows of 198, none overlapping and none connected. Tidy asks the index once a
 * step and moves none, so the gated attempt answers the chain unchanged; it is
 * timed as the attempts above, under G9's 2 s. Before the index had a grid for
 * large boxes, each such step was checked on every query and each query checked
 * every step kept: 11.6 to 17.7 s gated on a loaded 12-core VM.
 */
test("K13: tidy near the cap on steps far larger than the index's cells, none overlapping", async (t) => {
  const ROW_OF_LARGE = 198;
  const build = (n: number): string =>
    chain(
      Array.from({ length: n }, (_, i) => ({
        ...step(
          `step-${String(i).padStart(6, "0")}`,
          40 + (i % ROW_OF_LARGE) * 10_000,
          40 + Math.floor(i / ROW_OF_LARGE) * 10_000,
          9_000,
          9_000,
        ),
        name: `Step ${i} of the large chain`,
      })),
      [],
      "Large",
    );
  const SAMPLE = 600;
  const perStep = (Buffer.byteLength(build(SAMPLE), "utf8") - Buffer.byteLength(build(0), "utf8")) / SAMPLE;
  const steps = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - Buffer.byteLength(build(0), "utf8")) / perStep);
  const big = build(steps);
  const bytes = Buffer.byteLength(big, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const timing = await kitTimed(G9_MS, () => layout(big, "tidy", "warn"));
  t.diagnostic(
    `K13 ${process.platform}: tidy on ${bytes} bytes of ${steps} steps of 9,000 by 9,000: ${kitTook(timing)} ` +
      `(G9 here: under ${G9_MS} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no step overlaps another: tidy moves none");
  assert.ok(timing.ms < G9_MS, `tidy: ${kitTook(timing)}, the bound is ${G9_MS} ms`);
});
