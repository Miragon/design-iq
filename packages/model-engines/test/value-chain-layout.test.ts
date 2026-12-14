/**
 * The Value Chain layouter (docs/local-designiq-phase-2.md, PR 7a and 4.3): the
 * port of @miragon/value-chain-renderer 0.11.1's VcLayouter and append rules in
 * src/value-chain/, with the layout modes `tidy`, `redraw` (PR 7b) and `repair`.
 * These tests run the engine through the gate and the change loop with a
 * registry of their own; ./engines holds it since PR 7b, with its operations
 * (engine-kit-value-chain.test.ts).
 *
 * K-VC: `repair` on a modeler-made value chain gives its bytes back; a route that
 * does not reach its two elements is routed as the renderer routes it. The routes
 * and append slots below were read from the renderer's own VcLayouter and append
 * behaviour, run on the same documents; apps/web's engine-output.browser.test.ts
 * holds the engine's outputs (test/fixtures/engine-out/value-chain/: the layouts
 * here, current by the last test here, and the catalog examples of the kit test)
 * to the renderer's layoutConnection in the browser, on every
 * renderer bump. LAYOUTS takes every branch of the rake there (SHAPES) and tidy's
 * re-routes (a moved element's routes, its siblings' rake), so a bump that moves
 * any of them fails it. What repair keeps or drops is the engine's own rule, not
 * the renderer's: the goldens here hold it.
 *
 * A failing assertion names the fixture, the mode or the id, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { baseVersionOf, type PutOutcome, type SaveCheck } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import {
  type ChainConnection,
  COORDINATE_LIMIT,
  type DiagramElement,
  parseDocumentJSON,
  serializeDocument,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { ENGINES } from "../src/engines.ts";
import {
  type Applied,
  type BpmnEngineRunner,
  editModel,
  EngineRefusal,
  gatedApply,
  type GateTask,
  InlineRunner,
  layoutModel,
  type Lint,
  type ModelEditIo,
  type ModelLayoutMode,
} from "../src/index.ts";
import { valueChainEngine } from "../src/value-chain/engine.ts";
import { appendSlot } from "../src/value-chain/place.ts";
import { chainOf, writeChanged, writeLaidOut } from "../src/value-chain/read.ts";
import { KIT_BOUND_MS, KIT_MAX_DOC_BYTES, KIT_WORDS, kitBoundOn, kitTimed, kitTook } from "./engine-kit.ts";

const PATH = "kit/chain.vc.json";
const REGISTRY = { "value-chain": valueChainEngine };
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const WEB = "../../../apps/web/test/browser/fixtures/value-chain/";

// ── the fixtures ────────────────────────────────────────────────────────────

/** made in the modeler: every route as its layouter draws it */
const PORTER = read("../../notations/test/fixtures/porter.vc.json");
const PORTER_WEB = read(`${WEB}porter.vc.json`);
/** made in an older modeler: its sequences end short of the notch the layouter crops at today */
const ORDER_TO_CASH = read(`${WEB}order-to-cash.vc.json`);
/** keys unsorted and foreign keys: not in canonical form */
const FOREIGN = read(`${WEB}order-to-cash.foreign.vc.json`);
/** coordinates past the format's three decimals */
const LOOSE = read(`${WEB}order-to-cash.loose.vc.json`);
/** written by hand: its sequences end at a step's box, not at its notch */
const VALIDATOR = read("../../validator/test/fixtures/content-repo/landscape/value-chain.vc.json");

const doc = (text: string): ValueChainDocument => parseDocumentJSON(text.replaceAll("\r\n", "\n"));
const text = (d: ValueChainDocument): string => serializeDocument(d);

type Bounds = DiagramElement["bounds"];
type Point = ChainConnection["waypoints"][number];

const step = (id: string, x: number, y: number, width = 160, height = 60): DiagramElement => ({
  id,
  elementType: "step",
  name: id,
  bounds: { x, y, width, height },
});
const org = (id: string, x: number, y: number): DiagramElement => ({
  id,
  elementType: "orgUnit",
  name: id,
  bounds: { x, y, width: 130, height: 60 },
});
/** a route that reaches neither of its elements */
const FAR: Point[] = [
  { x: -500, y: -500 },
  { x: -400, y: -500 },
];
const conn = (
  id: string,
  connectionType: ChainConnection["connectionType"],
  source: string,
  target: string,
  waypoints: Point[] = FAR,
): ChainConnection => ({ id, connectionType, source, target, waypoints });

const chain = (elements: DiagramElement[], connections: ChainConnection[], name = "Kit"): string =>
  text({ schemaVersion: 1, meta: { name }, elements, connections });

/** `t` with every route replaced by one that reaches neither of its elements */
const detached = (t: string): string => {
  const d = doc(t);
  return text({ ...d, connections: d.connections.map((c) => ({ ...c, waypoints: FAR })) });
};

/** `t` with the bounds of `id` changed */
const moved = (t: string, changes: Record<string, Partial<Bounds>>): string => {
  const d = doc(t);
  return text({
    ...d,
    elements: d.elements.map((e) => (changes[e.id] ? { ...e, bounds: { ...e.bounds, ...changes[e.id] } } : e)),
  });
};

/**
 * Every kind of route the layouter draws, each detached: a sequence from tip to
 * notch and one down a slant, an assignment down into an ellipse and one from an
 * ellipse up a slant, a parent with two children on one row, one child under its
 * body, a rake of two stacked children, a child beside its parent, one above it
 * and one inside it. And every branch of the rake, at its edges: a child only 10
 * below its parent (the bar at the least drop), a parent whose middle lies 10 left
 * of its child or of its stacked children (the bar turns down under the parent),
 * a single child whose middle lies on the edge of its parent's body (a row) and
 * one just past either edge (a rake), two children whose tops lie 10 apart (a
 * row) and 11 apart (stacked); and a sequence whose detached route has a
 * bendpoint, which repair drops.
 */
const SHAPES = chain(
  [
    step("step-a", 40, 40),
    step("step-b", 260, 40),
    step("step-c", 480, 160),
    org("org-a", 55, 160),
    org("org-c", 700, 300),
    step("step-p", 40, 400, 180),
    step("step-p1", 40, 520),
    step("step-p2", 260, 520),
    step("step-q", 500, 400),
    step("step-q1", 480, 520),
    step("step-s", 800, 400),
    step("step-s1", 840, 500),
    step("step-s2", 840, 590),
    step("step-t", 1100, 400),
    step("step-t1", 1300, 420),
    step("step-u", 1100, 700),
    step("step-u1", 1100, 610),
    step("step-w", 1500, 700),
    step("step-w1", 1560, 720),
    // a child 10 below its parent, off its body on the left
    step("step-d", 140, 900),
    step("step-d1", 40, 970),
    // a child off its parent's body on the right, its left edge 10 right of the parent's middle
    step("step-e", 400, 900),
    step("step-e1", 490, 1000),
    // stacked children right of the parent's middle
    step("step-f", 700, 900),
    step("step-f1", 800, 1000),
    step("step-f2", 800, 1090),
    // a child whose middle lies on the left edge of its parent's body, and one 1 past the right edge
    step("step-g", 1000, 900),
    step("step-g1", 930, 1000),
    step("step-h", 1300, 900),
    step("step-h1", 1341, 1000),
    // two children 10 apart in height, and two 11 apart
    step("step-m", 1600, 900),
    step("step-m1", 1560, 1000),
    step("step-m2", 1780, 1010),
    step("step-n", 2000, 900),
    step("step-n1", 1960, 1000),
    step("step-n2", 2180, 1011),
    // a sequence with a bendpoint
    step("step-x", 2400, 900),
    step("step-y", 2700, 900),
  ],
  [
    conn("seq-a-b", "sequence", "step-a", "step-b"),
    conn("seq-b-c", "sequence", "step-b", "step-c"),
    conn("assign-a-a", "assignment", "step-a", "org-a"),
    conn("assign-c-c", "assignment", "org-c", "step-c"),
    conn("hier-p-p1", "hierarchy", "step-p", "step-p1"),
    conn("hier-p-p2", "hierarchy", "step-p", "step-p2"),
    conn("hier-q-q1", "hierarchy", "step-q", "step-q1"),
    conn("hier-s-s1", "hierarchy", "step-s", "step-s1"),
    conn("hier-s-s2", "hierarchy", "step-s", "step-s2"),
    conn("hier-t-t1", "hierarchy", "step-t", "step-t1"),
    conn("hier-u-u1", "hierarchy", "step-u", "step-u1"),
    conn("hier-w-w1", "hierarchy", "step-w", "step-w1"),
    conn("hier-d-d1", "hierarchy", "step-d", "step-d1"),
    conn("hier-e-e1", "hierarchy", "step-e", "step-e1"),
    conn("hier-f-f1", "hierarchy", "step-f", "step-f1"),
    conn("hier-f-f2", "hierarchy", "step-f", "step-f2"),
    conn("hier-g-g1", "hierarchy", "step-g", "step-g1"),
    conn("hier-h-h1", "hierarchy", "step-h", "step-h1"),
    conn("hier-m-m1", "hierarchy", "step-m", "step-m1"),
    conn("hier-m-m2", "hierarchy", "step-m", "step-m2"),
    conn("hier-n-n1", "hierarchy", "step-n", "step-n1"),
    conn("hier-n-n2", "hierarchy", "step-n", "step-n2"),
    conn("seq-x-y", "sequence", "step-x", "step-y", [FAR[0]!, { x: 2650, y: 800 }, FAR[1]!]),
  ],
  "Shapes",
);

/** the renderer's VcLayouter on SHAPES, connection by connection */
const SHAPES_ROUTES: Record<string, [number, number][]> = {
  "seq-a-b": [
    [200, 70],
    [290, 70],
  ],
  "seq-b-c": [
    [392, 98],
    [505, 160],
  ],
  "assign-a-a": [
    [120, 100],
    [120, 160],
  ],
  "assign-c-c": [
    [729, 305],
    [604, 220],
  ],
  "hier-p-p1": [
    [130, 460],
    [130, 490],
    [120, 490],
    [120, 520],
  ],
  "hier-p-p2": [
    [130, 460],
    [130, 490],
    [340, 490],
    [340, 520],
  ],
  "hier-q-q1": [
    [580, 460],
    [580, 490],
    [560, 490],
    [560, 520],
  ],
  "hier-s-s1": [
    [880, 460],
    [880, 480],
    [815, 480],
    [815, 530],
    [870, 530],
  ],
  "hier-s-s2": [
    [880, 460],
    [880, 480],
    [815, 480],
    [815, 620],
    [870, 620],
  ],
  "hier-t-t1": [
    [1260, 430],
    [1280, 430],
    [1280, 450],
    [1300, 450],
  ],
  "hier-u-u1": [
    [1180, 700],
    [1180, 670],
  ],
  "hier-w-w1": [
    [1580, 700],
    [1580, 680],
    [1640, 680],
    [1640, 720],
  ],
  // the bar at the least drop, 10 below the parent; it turns down 25 left of the child
  "hier-d-d1": [
    [220, 960],
    [220, 970],
    [15, 970],
    [15, 1000],
    [70, 1000],
  ],
  // the parent's middle 10 left of the child: straight down under it, no bar
  "hier-e-e1": [
    [480, 960],
    [480, 1030],
    [520, 1030],
  ],
  "hier-f-f1": [
    [780, 960],
    [780, 1030],
    [830, 1030],
  ],
  "hier-f-f2": [
    [780, 960],
    [780, 1120],
    [830, 1120],
  ],
  // on the body's edge: a row
  "hier-g-g1": [
    [1080, 960],
    [1080, 980],
    [1010, 980],
    [1010, 1000],
  ],
  // 1 past the body's edge: a rake
  "hier-h-h1": [
    [1380, 960],
    [1380, 980],
    [1316, 980],
    [1316, 1030],
    [1371, 1030],
  ],
  // tops 10 apart: a row
  "hier-m-m1": [
    [1680, 960],
    [1680, 980],
    [1640, 980],
    [1640, 1000],
  ],
  "hier-m-m2": [
    [1680, 960],
    [1680, 985],
    [1860, 985],
    [1860, 1010],
  ],
  // tops 11 apart: stacked
  "hier-n-n1": [
    [2080, 960],
    [2080, 980],
    [1935, 980],
    [1935, 1030],
    [1990, 1030],
  ],
  "hier-n-n2": [
    [2080, 960],
    [2080, 980],
    [1935, 980],
    [1935, 1041],
    [2210, 1041],
  ],
  // its bendpoint dropped: tip to notch
  "seq-x-y": [
    [2560, 930],
    [2730, 930],
  ],
};

/** porter with Outbound Logistics over Operations, Assembly over Operations and Entwicklung over Testing */
const OVERLAPPING = moved(PORTER, {
  "step-outbound": { x: 430 },
  "step-assembly": { y: 170 },
  "org-development": { y: 360 },
});

/**
 * A parent with two children on one row, each route as the renderer draws it,
 * and a step over the second child: tidy moves that child down, and the rake
 * under the parent turns from a row into a stack, its other child's route along.
 */
const SIBLINGS = chain(
  [step("step-p", 40, 40), step("step-c1", 0, 160), step("step-c2", 220, 160), step("step-o", 300, 150)],
  [
    conn("hier-p-c1", "hierarchy", "step-p", "step-c1", [
      { x: 120, y: 100 },
      { x: 120, y: 130 },
      { x: 80, y: 130 },
      { x: 80, y: 160 },
    ]),
    conn("hier-p-c2", "hierarchy", "step-p", "step-c2", [
      { x: 120, y: 100 },
      { x: 120, y: 130 },
      { x: 300, y: 130 },
      { x: 300, y: 160 },
    ]),
  ],
  "Siblings",
);

/**
 * Positions with decimals, each route detached: a rake's bar halfway between two
 * of them lies between two of the format's three decimals, and the route repair
 * writes holds it at three, as a save in the modeler would.
 */
const DECIMALS = chain(
  [
    step("step-p", 40.125, 40.001),
    step("step-p1", 60.1, 200.002),
    step("step-p2", 60.1, 300.003),
    step("step-q", 400.3, 40.001),
    org("org-q", 433.7, 180.006),
    step("step-r", 700.1, 40.2),
    step("step-s", 951.7, 77.35),
  ],
  [
    conn("hier-p-p1", "hierarchy", "step-p", "step-p1"),
    conn("hier-p-p2", "hierarchy", "step-p", "step-p2"),
    conn("assign-q-q", "assignment", "step-q", "org-q"),
    conn("seq-r-s", "sequence", "step-r", "step-s"),
  ],
  "Decimals",
);

const routesOf = (t: string): Map<string, [number, number][]> =>
  new Map(doc(t).connections.map((c) => [c.id, c.waypoints.map((p): [number, number] => [p.x, p.y])]));
const boundsOf = (t: string): Map<string, Bounds> => new Map(doc(t).elements.map((e) => [e.id, e.bounds]));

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

/** the AppError a gated call throws */
async function refusal(t: string, task: GateTask): Promise<AppError> {
  try {
    await gatedApply(t, {
      notation: "value-chain",
      engine: valueChainEngine,
      runner: new InlineRunner(REGISTRY),
      task,
      path: PATH,
      lint: "block",
      words: KIT_WORDS,
    });
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("refused");
}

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

/** `n` steps, the i-th at `at(i)`, each in sequence after the one before, its route on both */
const pile = (n: number, at: (i: number) => { x: number; y: number }, name = "Pile"): string => {
  const id = (i: number): string => `step-${String(i).padStart(6, "0")}`;
  const elements: DiagramElement[] = [];
  const connections: ChainConnection[] = [];
  for (let i = 0; i < n; i++) {
    const { x, y } = at(i);
    elements.push({ ...step(id(i), x, y), name: `Step ${i} of the pile` });
    if (i > 0) {
      connections.push(
        conn(`seq-${String(i).padStart(6, "0")}`, "sequence", id(i - 1), id(i), [
          { x: x + 80, y: y + 30 },
          { x: x + 81, y: y + 30 },
        ]),
      );
    }
  }
  return chain(elements, connections, name);
};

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
  assert.equal(e.code, "value-chain-edit/no-room");
  assert.equal(e.status, 422);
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
  assert.equal(e.code, "value-chain-edit/no-room");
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
  assert.equal(r.code, "value-chain-edit/no-room");
  assert.equal(r.status, 422);
  assert.equal(
    r.message,
    "repair: the route of seq-1 would leave the value chain's bounds; move step-a or step-b with edit_model first",
  );
});

// ── the words of a report ───────────────────────────────────────────────────

const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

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

test("parse: an unreadable value chain is refused without its text; nothing is written", async () => {
  const hidden = canary();
  const broken = [
    `{"schemaVersion": 1, "meta": {"name": "${hidden}"}, "elements": [`,
    chain([step(hidden, 0, 0), step(hidden, 200, 0)], []),
    chain([step("step-a", 0, 0)], [conn(hidden, "assignment", "step-a", "step-a")]),
  ];
  for (const [i, t] of broken.entries()) {
    for (const task of [
      { kind: "layout", mode: "tidy" },
      { kind: "layout", mode: "repair" },
      { kind: "apply", ops: [] },
    ] as GateTask[]) {
      const e = await refusal(t, task);
      assert.equal(e.code, "value-chain-edit/parse", `text ${i}: the parse refusal`);
      assert.ok(!`${e.message}${JSON.stringify(e.details ?? {})}`.includes(hidden), `text ${i}: no canary`);
    }
    const io = memoryIo(t);
    await assert.rejects(
      layoutModel(io, PATH, { mode: "repair" }, { registry: REGISTRY, words: KIT_WORDS }),
      (err: unknown) => err instanceof AppError && err.code === "value-chain-edit/parse",
    );
    assert.equal(io.writes, 0, `text ${i}: nothing written`);
  }
});

test("the engine reads back the text it writes: one the canvas would refuse is an engine bug", () => {
  const d = doc(PORTER);
  const bad = { ...d, elements: d.elements.map((e, i) => (i === 0 ? { ...e, bounds: { ...e.bounds, x: 2e9 } } : e)) };
  assert.throws(
    () => writeChanged(bad),
    (e: unknown) => e instanceof EngineRefusal && e.code === "unexpected-change" && e.category === "internal",
  );
  assert.equal(writeChanged(d), PORTER, "a value chain the canvas reads is written as the serializer writes it");

  // a layout's read-back holds what a layout writes, positions and routes, to the schema model's rules for them
  const internal = (e: unknown): boolean =>
    e instanceof EngineRefusal && e.code === "unexpected-change" && e.category === "internal";
  const far = chainOf(d);
  far.shapes.get("step-service")!.x = 2e9;
  assert.throws(() => writeLaidOut(far), internal, "a position past the limit");
  const off = chainOf(d);
  off.routes[0]!.waypoints = [
    { x: 0, y: Number.NaN },
    { x: 0, y: 0 },
  ];
  assert.throws(() => writeLaidOut(off), internal, "a route that is no number");
  const short = chainOf(d);
  short.routes[0]!.waypoints = [{ x: 0, y: 0 }];
  assert.throws(() => writeLaidOut(short), internal, "a route of one point");
  assert.equal(writeLaidOut(chainOf(d)), PORTER, "a chain the layout left as it was: the serializer's text");
});

// ── the append rules ────────────────────────────────────────────────────────

test("the append rules: the slot the modeler gives a new element next to an element, past what is in the way", () => {
  const STEP = { width: 160, height: 60 };
  const ORG = { width: 130, height: 60 };
  const porter = chainOf(doc(PORTER));
  const at = (id: string) => porter.shapes.get(id)!;
  assert.deepEqual(appendSlot(porter, at("step-service"), "sequence", STEP), { x: 1095, y: 122 }, "after Service");
  assert.deepEqual(appendSlot(porter, at("step-testing"), "assignment", ORG), { x: 395, y: 514 }, "for Testing");
  assert.deepEqual(appendSlot(porter, at("step-operations"), "hierarchy", STEP), { x: 380, y: 499 }, "stacked");
  assert.deepEqual(appendSlot(porter, at("step-service"), "hierarchy", STEP), { x: 985, y: 229 }, "a first child");
  assert.deepEqual(appendSlot(porter, at("step-inbound"), "sequence", STEP), { x: 275, y: 512 }, "swept down");
  const orderToCash = chainOf(doc(ORDER_TO_CASH));
  assert.deepEqual(
    appendSlot(orderToCash, orderToCash.shapes.get("step-order")!, "hierarchy", STEP),
    { x: 400, y: 200 },
    "children on one row: right of the last",
  );
});

// ── the engine in the change loop ───────────────────────────────────────────

test("layout_model's loop runs the engine, which ./engines registers, with redraw among its modes", async () => {
  assert.equal(ENGINES["value-chain"], valueChainEngine, "registered with its operations (PR 7b)");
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

// ── K13 ─────────────────────────────────────────────────────────────────────

/**
 * A value chain near the size cap: rows of steps in sequence, every third
 * with a sub-step and an org unit; every tenth sub-step overlaps its parent and
 * every fifth route reaches neither of its elements, so tidy and repair work.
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
        connections.push(conn(`seq-${i}`, "sequence", id("step", i - 1), id("step", i), i % 5 === 0 ? FAR : route));
      }
      if (i % 3 !== 0) continue;
      elements.push(step(id("sub", i), x, y + (i % 10 === 0 ? 40 : 120)));
      const down = [
        { x: x + 80, y: y + 60 },
        { x: x + 80, y: y + 120 },
      ];
      connections.push(conn(`hier-${i}`, "hierarchy", id("step", i), id("sub", i), i % 5 === 0 ? FAR : down));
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

/** the files of engine-out this test writes; engine-kit-value-chain.test.ts writes the examples' */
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
