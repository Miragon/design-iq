/**
 * The Value Chain layouter (docs/local-designiq-phase-2.md, PR 7a and 4.3): the
 * port of @miragon/value-chain-renderer's VcLayouter and append rules in
 * src/value-chain/, with the layout modes `tidy`, `redraw` (PR 7b) and `repair`,
 * run directly, as Miragon/modeler-suite will run it (ADR 0011, S1). Its
 * operations are engine-value-chain.test.ts's.
 *
 * K-VC: `repair` on a modeler-made value chain gives its bytes back; a route that
 * does not reach its two elements is routed as the renderer routes it. The routes
 * and append slots below were read from the renderer's own VcLayouter and append
 * behaviour, run on the same documents; apps/web's engine-output.browser.test.ts
 * holds the engine's outputs (test/fixtures/engine-out/value-chain/: the layouts
 * here, current by the last test here, and the catalog examples of
 * engine-value-chain.test.ts) to the renderer's layoutConnection in the browser,
 * on every renderer bump. LAYOUTS takes every branch of the rake there (SHAPES)
 * and tidy's re-routes (a moved element's routes, its siblings' rake), so a bump
 * that moves any of them fails it. What repair keeps or drops is the engine's own
 * rule, not the renderer's: the goldens here hold it.
 *
 * It imports nothing of designIQ (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What designIQ's host adds, the gate, the AppError `value-chain-edit/<code>` a
 * refusal becomes, the change loop and K13's gated layouts near the cap, is
 * engine-kit-value-chain-layout.test.ts's.
 *
 * A failing assertion names the fixture, the mode or the id, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  type EngineOutput,
  type EngineRefusal,
  isEngineRefusal,
  type ModelLayoutMode,
} from "@miragon/modeler-operations";
import type { EngineTask } from "@miragon/modeler-operations/conformance";
import { COORDINATE_LIMIT } from "@miragon/value-chain-schema-model";

import { Chain } from "../src/value-chain/chain.ts";
import { ChainShape } from "../src/value-chain/elements.ts";
import { HintedPlace } from "../src/value-chain/place.ts";
import { ChainText } from "../src/value-chain/read.ts";
import { Sweep } from "../src/value-chain/sweep.ts";
import {
  boundsOf,
  chain,
  conn,
  DECIMALS,
  detached,
  doc,
  FOREIGN,
  LAYOUT,
  LOOSE,
  moved,
  ORDER_TO_CASH,
  OVERLAPPING,
  pile,
  PORTER,
  PORTER_WEB,
  routesOf,
  SHAPES,
  SHAPES_ROUTES,
  SIBLINGS,
  step,
  text,
  unreadable,
  VALIDATOR,
} from "./engine-value-chain-layout-fixtures.ts";

const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

const layout = (t: string, mode: ModelLayoutMode): Promise<EngineOutput> => LAYOUT.layout(t, mode);

/** the EngineRefusal a layout, or a batch, is refused with */
const refusal = (t: string, task: EngineTask): Promise<EngineRefusal> => LAYOUT.refusal(t, task);

// ── K-VC ────────────────────────────────────────────────────────────────────

test("K-VC: repair gives a modeler-made value chain back byte for byte, and so does tidy", async () => {
  for (const [name, t] of [
    ["porter.vc.json", PORTER],
    ["porter.vc.json of apps/web", PORTER_WEB],
    ["order-to-cash.vc.json", ORDER_TO_CASH],
    ["the validator's value-chain.vc.json", VALIDATOR],
  ] as const) {
    for (const mode of ["repair", "tidy"] as const) {
      const out = await layout(t, mode);
      assert.equal(out.unchanged, true, `${mode} on ${name}: unchanged`);
      assert.equal(out.text, t, `${mode} on ${name}: the same bytes`);
      assert.deepEqual(out.report.format ?? [], [], `${mode} on ${name}: nothing moved or routed`);
    }
  }
});

test("repair keeps every route that reaches its two elements: a foreign copy keeps its keys, a loose one is rounded", async () => {
  const foreign = await layout(FOREIGN, "repair");
  assert.deepEqual(routesOf(foreign.text), routesOf(FOREIGN), "the foreign copy's routes as stored");
  assert.match(foreign.text, /"x-vendor"/, "its foreign keys survive");
  assert.deepEqual(foreign.report.notes, [
    "the file was not in the Value Chain format's canonical form; this write normalizes it",
  ]);
  assert.deepEqual(foreign.report.format ?? [], [], "nothing routed");

  const loose = await layout(LOOSE, "repair");
  assert.deepEqual(loose.report.format, [
    "rounded org-finance's position and size to three decimals, as the format writes it",
    "rounded seq-1's route to three decimals, as the format writes it",
  ]);
  assert.deepEqual(routesOf(loose.text).get("seq-1"), [
    [220, 110],
    [252.5, 110],
  ]);
});

test("repair routes every connection whose route does not reach its elements, as the renderer's layouter does", async () => {
  const porter = await layout(detached(PORTER), "repair");
  assert.equal(porter.text, PORTER, "porter with every route detached: repair gives porter back");
  assert.deepEqual(porter.report.format, [
    "routed assign-1 anew between step-testing and org-development: its route reached neither",
    "routed hier-1 anew between step-operations and step-assembly: its route reached neither",
    "routed hier-2 anew between step-operations and step-testing: its route reached neither",
    "routed seq-1 anew between step-inbound and step-operations: its route reached neither",
    "routed seq-2 anew between step-operations and step-outbound: its route reached neither",
    "routed seq-3 anew between step-outbound and step-marketing: its route reached neither",
    "routed seq-4 anew between step-marketing and step-service: its route reached neither",
  ]);
  assert.deepEqual(porter.ids, { created: [], changed: [], removed: [] }, "a layout declares no id");

  const shapes = await layout(SHAPES, "repair");
  assert.deepEqual(Object.fromEntries(routesOf(shapes.text)), SHAPES_ROUTES, "every kind of route, the renderer's");
  assert.deepEqual(boundsOf(shapes.text), boundsOf(SHAPES), "repair moves no element");

  const decimals = routesOf((await layout(DECIMALS, "repair")).text);
  assert.deepEqual(
    decimals.get("hier-p-p1"),
    [
      [120, 100],
      [120, 150.002],
      [35.1, 150.002],
      [35.1, 230],
      [90, 230],
    ],
    "a bar between two of the format's decimals, written at three",
  );

  const orderToCash = await layout(detached(ORDER_TO_CASH), "repair");
  const routes = routesOf(orderToCash.text);
  assert.deepEqual(routes.get("seq-1"), [
    [220, 110],
    [270, 110],
  ]);
  for (const id of ["assign-1", "assign-2", "hier-1", "hier-2"]) {
    assert.deepEqual(routes.get(id), routesOf(ORDER_TO_CASH).get(id), `${id}: the route order-to-cash stores`);
  }
});

test("repair: a route that misses one end names it; a rake child's route takes its siblings' along", async () => {
  const d = doc(PORTER);
  const one = text({
    ...d,
    connections: d.connections.map((c) =>
      c.id === "seq-4"
        ? {
            ...c,
            waypoints: [
              { x: 860, y: 152 },
              { x: 1400, y: 152 },
            ],
          }
        : c,
    ),
  });
  const out = await layout(one, "repair");
  assert.equal(out.text, PORTER, "seq-4 routed as porter stores it");
  assert.deepEqual(out.report.format, [
    "routed seq-4 anew between step-marketing and step-service: its route did not reach step-service",
  ]);

  // Testing moved by hand: hier-2 misses it, and the rake under Operations is drawn as one
  const lowered = moved(PORTER, { "step-testing": { y: 500 }, "org-development": { y: 605 } });
  const raked = await layout(lowered, "repair");
  assert.deepEqual(raked.report.format, [
    "routed assign-1 anew between step-testing and org-development: its route reached neither",
    "routed hier-2 anew between step-operations and step-testing: its route did not reach step-testing",
  ]);
  const hier1Before = routesOf(lowered).get("hier-1");
  assert.deepEqual(routesOf(raked.text).get("hier-1"), hier1Before, "hier-1's rake is the same: nothing to name");

  // Testing moved left by hand: the rake under Operations goes left of it, hier-1's along with hier-2's
  const left = moved(PORTER, { "step-testing": { x: 200 } });
  const siblings = await layout(left, "repair");
  assert.deepEqual(siblings.report.format, [
    "routed assign-1 anew between step-testing and org-development: its route did not leave step-testing",
    "re-routed hier-1 with the rake under step-operations",
    "routed hier-2 anew between step-operations and step-testing: its route did not reach step-testing",
  ]);
  const routes = routesOf(siblings.text);
  assert.deepEqual(routes.get("hier-1"), [
    [355, 184],
    [355, 206.5],
    [175, 206.5],
    [175, 259],
    [410, 259],
  ]);
  assert.deepEqual(routes.get("hier-2"), [
    [355, 184],
    [355, 206.5],
    [175, 206.5],
    [175, 349],
    [230, 349],
  ]);
  assert.deepEqual(routes.get("assign-1"), [
    [331, 378],
    [420, 430],
  ]);
});

// ── tidy ────────────────────────────────────────────────────────────────────

test("tidy moves what overlaps right or down, whichever is shorter, and re-routes what it carries", async () => {
  const out = await layout(OVERLAPPING, "tidy");
  const bounds = boundsOf(out.text);
  assert.equal(bounds.get("step-outbound")!.x, 485, "Outbound Logistics right past Operations, 45 apart");
  assert.equal(bounds.get("step-assembly")!.y, 214, "Assembly down past Operations, 30 apart");
  assert.equal(bounds.get("org-development")!.y, 409, "Entwicklung down past Testing, 30 apart");
  assert.deepEqual(out.report.format, [
    "moved step-outbound right, off its overlap with step-operations",
    "moved step-assembly down, off its overlap with step-operations",
    "moved org-development down, off its overlap with step-testing",
    "re-routed assign-1: org-development moved",
    "re-routed hier-1: step-assembly moved",
    "re-routed seq-2: step-outbound moved",
    "re-routed seq-3: step-outbound moved",
  ]);
  const routes = routesOf(out.text);
  assert.deepEqual(routes.get("assign-1"), [
    [460, 379],
    [460, 409],
  ]);
  assert.deepEqual(routes.get("hier-1"), [
    [355, 184],
    [355, 244],
    [410, 244],
  ]);
  assert.deepEqual(routes.get("seq-2"), [
    [440, 152],
    [517, 152],
  ]);
  assert.deepEqual(routes.get("seq-3"), [
    [655, 152],
    [722, 152],
  ]);
  for (const id of ["hier-2", "seq-1", "seq-4"]) {
    assert.deepEqual(routes.get(id), routesOf(PORTER).get(id), `${id}: as stored`);
  }
  const again = await layout(out.text, "tidy");
  assert.equal(again.unchanged, true, "tidy is done in one pass");
});

test("tidy keeps a sequence's bendpoints, as the modeler does when a step moves", async () => {
  const bent = chain(
    [step("step-a", 40, 40), step("step-b", 190, 40)],
    [
      conn("seq-a-b", "sequence", "step-a", "step-b", [
        { x: 144, y: 40 },
        { x: 175, y: 0 },
        { x: 230, y: 0 },
        { x: 219, y: 40 },
      ]),
    ],
  );
  const out = await layout(bent, "tidy");
  assert.equal(boundsOf(out.text).get("step-b")!.x, 245, "Step b right past step a");
  assert.deepEqual(out.report.format, [
    "moved step-b right, off its overlap with step-a",
    "re-routed seq-a-b: step-b moved",
  ]);
  assert.deepEqual(routesOf(out.text).get("seq-a-b"), [
    [144, 40],
    [175, 0],
    [230, 0],
    [284, 40],
  ]);
});

test("tidy re-routes the rake under the parent of an element it moves: a sibling's route goes along", async () => {
  assert.deepEqual(
    routesOf((await layout(SIBLINGS, "repair")).text),
    routesOf(SIBLINGS),
    "the routes as the renderer draws them before",
  );
  const out = await layout(SIBLINGS, "tidy");
  assert.deepEqual(boundsOf(out.text).get("step-c2"), { x: 220, y: 240, width: 160, height: 60 }, "down past the step");
  assert.deepEqual(out.report.format, [
    "moved step-c2 down, off its overlap with step-o",
    "re-routed hier-p-c1 with the rake under step-p",
    "re-routed hier-p-c2: step-c2 moved",
  ]);
  assert.deepEqual(Object.fromEntries(routesOf(out.text)), {
    "hier-p-c1": [
      [120, 100],
      [120, 130],
      [-25, 130],
      [-25, 190],
      [30, 190],
    ],
    "hier-p-c2": [
      [120, 100],
      [120, 130],
      [-25, 130],
      [-25, 270],
      [250, 270],
    ],
  });
  assert.equal((await layout(out.text, "tidy")).unchanged, true, "tidy is done in one pass");
});

test("tidy takes a pile apart in one pass: every element on top of the one before, one after another", async () => {
  // every step at one spot, and every step 20 below the one before (a column drawn too tight)
  for (const [name, gap, last] of [
    ["one spot", 0, "step-000000"],
    ["a tight column", 20, "step-000026"],
  ] as const) {
    const out = await layout(
      pile(120, (i) => ({ x: 100, y: 100 + gap * i })),
      "tidy",
    );
    const bounds = boundsOf(out.text);
    for (let i = 0; i < 120; i++) {
      const b = bounds.get(`step-${String(i).padStart(6, "0")}`)!;
      assert.deepEqual([b.x, b.y], [100, 100 + 90 * i], `${name}: step ${i} 30 below the one before`);
    }
    const format = out.report.format ?? [];
    assert.equal(format[0], "moved step-000001 down, off its overlap with step-000000", name);
    // the first step a step overlapped where it started
    assert.equal(format[118], `moved step-000119 down, off its overlap with ${last}`, name);
    assert.equal(format.length, 119 + 119, `${name}: every step but the first moved, every route re-routed`);
    assert.equal((await layout(out.text, "tidy")).unchanged, true, `${name}: done in one pass`);
  }
});

test("tidy: a step that takes another's walk on went the ways that one went from there, and names them", async () => {
  // step-b goes right off step-a, into step-e, and down off it; step-c starts where step-b did, takes its walk on
  // in one step and goes down off step-b: it went right and down, as step-b did
  const out = await layout(
    chain([step("step-a", 100, 100), step("step-b", 250, 100), step("step-c", 250, 100), step("step-e", 420, 50)], []),
    "tidy",
  );
  const bounds = boundsOf(out.text);
  assert.deepEqual(
    ["step-b", "step-c"].map((id) => [bounds.get(id)!.x, bounds.get(id)!.y]),
    [
      [305, 140],
      [305, 230],
    ],
  );
  assert.deepEqual(out.report.format, [
    "moved step-b right and down, off its overlap with step-a",
    "moved step-c right and down, off its overlap with step-a",
  ]);
});

test("tidy takes a walk on for every step still to come that can come to its box, the leftmost of them too", async () => {
  // a column drawn too tight (each step 2 below the one before) and, after each of its steps in reading order,
  // a step of its size far right of it: the next step of its size starts right of every box the column passes,
  // but the column's next one left of them, so their walks are kept for it, and no step moves more than twice
  const id = (k: number): string => `step-${String(k).padStart(3, "0")}`;
  const elements = Array.from({ length: 60 }, (_, k) => [
    step(id(k), 100, 100 + 2 * k),
    step(`side-${String(k).padStart(3, "0")}`, 5_000 + 300 * k, 101 + 2 * k),
  ]).flat();
  const out = await layout(chain(elements, []), "tidy");
  const bounds = boundsOf(out.text);
  for (let k = 0; k < 60; k++) {
    assert.deepEqual(
      [bounds.get(id(k))!.x, bounds.get(id(k))!.y],
      [100, 100 + 90 * k],
      `${id(k)}: below the one before`,
    );
  }
  // the first step a step overlaps where it starts: the first one, until it starts 60 below it
  const first = (k: number): number => (2 * k < 60 ? 0 : Math.floor((2 * k - 60) / 90) + 1);
  assert.deepEqual(
    out.report.format,
    Array.from({ length: 59 }, (_, k) => `moved ${id(k + 1)} down, off its overlap with ${id(first(k + 1))}`),
  );
});

test("tidy moves an element at most 50 times: one that still overlaps is no-room", async () => {
  // every step 1 right of the one before: each overlaps every one before it, one after another
  const slanted = pile(60, (i) => ({ x: 100 + i, y: 100 }));
  const e = await refusal(slanted, { kind: "layout", mode: "tidy" });
  assert.equal(e.code, "no-room");
  assert.equal(e.category, "model");
  assert.equal(
    e.message,
    "tidy: step-000051 still overlaps step-000050 after 50 moves right or down; move step-000051 with edit_model, " +
      "then tidy again",
  );
  // one step fewer: the last moves 50 times, below the 50 before it
  const fifty = await layout(
    pile(51, (i) => ({ x: 100 + i, y: 100 })),
    "tidy",
  );
  assert.deepEqual(boundsOf(fifty.text).get("step-000050"), { x: 150, y: 4600, width: 160, height: 60 });
});

test("tidy and repair stay inside the format's coordinate limit", async () => {
  const edge = chain(
    [
      step("step-a", COORDINATE_LIMIT - 400, 0),
      step("step-b", COORDINATE_LIMIT - 300, 0),
      step("step-c", COORDINATE_LIMIT - 200, 0, 160, COORDINATE_LIMIT),
    ],
    [],
  );
  const e = await refusal(edge, { kind: "layout", mode: "tidy" });
  assert.equal(e.code, "no-room");
  assert.match(e.message, /^tidy: no room right of or below step-b for step-c inside the value chain's bounds; /);
  const repaired = await layout(edge, "repair");
  assert.equal(repaired.unchanged, true, "repair moves nothing, so it needs no room");

  // a route drawn anew into a step at the limit would end past it: no-room with a hint, not a
  // read-back that turns it into an engine bug
  const rim = chain(
    [step("step-a", COORDINATE_LIMIT - 300, 0), step("step-b", COORDINATE_LIMIT, 0)],
    [conn("seq-1", "sequence", "step-a", "step-b")],
  );
  const r = await refusal(rim, { kind: "layout", mode: "repair" });
  assert.equal(r.code, "no-room");
  assert.equal(r.category, "model");
  assert.equal(
    r.message,
    "repair: the route of seq-1 would leave the value chain's bounds; move step-a or step-b with edit_model first",
  );
});

// ── the words of a report ───────────────────────────────────────────────────

test("an id the outline cuts shows only as the outline shows it, in every line", async () => {
  const tail = [canary(), canary(), canary()];
  const a = `step-${"a".repeat(150)}${tail[0]}`;
  const b = `step-${"b".repeat(150)}${tail[1]}`;
  const c = `seq-${"c".repeat(150)}${tail[2]}`;
  const long = chain([step(a, 40, 40), step(b, 100, 40)], [conn(c, "sequence", a, b)]);
  for (const mode of ["tidy", "repair"] as const) {
    const out = await layout(long, mode);
    const shown = JSON.stringify(out.report);
    for (const t of tail) assert.ok(!shown.includes(t), `${mode}: no tail of a long id`);
    assert.ok((out.report.format ?? []).length > 0, `${mode}: lines that name the long ids`);
    for (const line of out.report.format ?? [])
      assert.ok(line.includes("…"), `${mode}: an id cut as the outline cuts it`);
  }
});

test("parse: an unreadable value chain is refused without its text", async () => {
  const hidden = canary();
  for (const [i, t] of unreadable(hidden).entries()) {
    for (const task of [
      { kind: "layout", mode: "tidy" },
      { kind: "layout", mode: "repair" },
      { kind: "apply", ops: [] },
    ] as EngineTask[]) {
      const e = await refusal(t, task);
      assert.equal(e.code, "parse", `text ${i}: the parse refusal`);
      assert.ok(!`${e.message}${JSON.stringify(e.details)}`.includes(hidden), `text ${i}: no canary`);
    }
  }
});

test("the engine reads back the text it writes: one the canvas would refuse is an engine bug", () => {
  const d = doc(PORTER);
  const bad = { ...d, elements: d.elements.map((e, i) => (i === 0 ? { ...e, bounds: { ...e.bounds, x: 2e9 } } : e)) };
  assert.throws(
    () => new ChainText(bad).readBack(),
    (e: unknown) => isEngineRefusal(e) && e.code === "unexpected-change" && e.category === "internal",
  );
  assert.equal(
    new ChainText(d).readBack(),
    PORTER,
    "a value chain the canvas reads is written as the serializer writes it",
  );

  // a layout's read-back holds what a layout writes, positions and routes, to the schema model's rules for them
  const internal = (e: unknown): boolean =>
    isEngineRefusal(e) && e.code === "unexpected-change" && e.category === "internal";
  const laidOut = (c: Chain): string => new ChainText(c.toDoc()).laidOut();
  const far = new Chain(d);
  far.shapes.get("step-service")!.moveTo(2e9, 122);
  assert.throws(() => laidOut(far), internal, "a position past the limit");
  const off = new Chain(d);
  off.routes[0]!.runAlong([
    { x: 0, y: Number.NaN },
    { x: 0, y: 0 },
  ]);
  assert.throws(() => laidOut(off), internal, "a route that is no number");
  const short = new Chain(d);
  short.routes[0]!.runAlong([{ x: 0, y: 0 }]);
  assert.throws(() => laidOut(short), internal, "a route of one point");
  assert.equal(laidOut(new Chain(d)), PORTER, "a chain the layout left as it was: the serializer's text");
});

// ── the append rules ────────────────────────────────────────────────────────

test("the append rules: the slot the modeler gives a new element next to an element, past what is in the way", () => {
  const STEP = { width: 160, height: 60 };
  const ORG = { width: 130, height: 60 };
  /** the corner of an element of `size` placed at `hint` of the step `id`, swept down past the elements there */
  const slot = (chain: Chain, id: string, hint: HintedPlace["hint"], size: typeof STEP): { x: number; y: number } => {
    const corner = new HintedPlace(hint, chain.shapes.get(id)!).corner(size);
    const added = new ChainShape({ id: "new", type: hint === "for" ? "orgUnit" : "step", ...corner, ...size });
    new Sweep([added], chain.shapes.values()).run((s, down) => s.moveTo(s.x, s.y + down));
    return { x: added.x, y: added.y };
  };
  const porter = new Chain(doc(PORTER));
  assert.deepEqual(slot(porter, "step-service", "after", STEP), { x: 1095, y: 122 }, "after Service");
  assert.deepEqual(slot(porter, "step-testing", "for", ORG), { x: 395, y: 514 }, "for Testing");
  assert.deepEqual(slot(porter, "step-operations", "under", STEP), { x: 380, y: 499 }, "stacked");
  assert.deepEqual(slot(porter, "step-service", "under", STEP), { x: 985, y: 229 }, "a first child");
  assert.deepEqual(slot(porter, "step-inbound", "after", STEP), { x: 275, y: 512 }, "swept down");
  assert.deepEqual(
    slot(new Chain(doc(ORDER_TO_CASH)), "step-order", "under", STEP),
    { x: 400, y: 200 },
    "children on one row: right of the last",
  );
});

// ── the browser layouter check's inputs ─────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/value-chain/", import.meta.url);

/** the layouts whose output apps/web's browser test holds to the renderer's layoutConnection */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "porter-detached", mode: "repair", text: detached(PORTER) },
  { name: "order-to-cash-detached", mode: "repair", text: detached(ORDER_TO_CASH) },
  { name: "shapes", mode: "repair", text: SHAPES },
  { name: "decimals", mode: "repair", text: DECIMALS },
  { name: "porter-overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "siblings", mode: "tidy", text: SIBLINGS },
  { name: "porter", mode: "redraw", text: PORTER },
  { name: "order-to-cash", mode: "redraw", text: ORDER_TO_CASH },
  { name: "shapes", mode: "redraw", text: SHAPES },
];

/** the files of engine-out this test writes; engine-value-chain.test.ts writes the examples' */
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.vc\.json$/;

test("the engine's layouts for the browser layouter check are in engine-out, current", async () => {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const l of LAYOUTS) {
    const out = await layout(l.text, l.mode);
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it routes something`);
    expected.set(`${l.mode}-${l.name}.vc.json`, out.text);
  }
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (LAYOUT_FILE.test(name)) rmSync(join(dir, name));
    for (const [name, t] of expected) writeFileSync(join(dir, name), t);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => LAYOUT_FILE.test(name))
      .sort(),
    [...expected.keys()].sort(),
    "one file per layout, no other",
  );
  for (const [name, t] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), t, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
});
