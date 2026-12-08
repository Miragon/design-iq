/**
 * The Value Chain layouter (docs/local-designiq-phase-2.md, PR 7a and 4.3): the
 * port of @miragon/value-chain-renderer 0.11.1's VcLayouter and append rules in
 * src/value-chain/, with the layout modes `tidy` and `repair`. The engine is
 * registered in tests only (its operations come with PR 7b): these tests run it
 * through the gate and the change loop with a registry of their own, and
 * ./engines does not hold it.
 *
 * K-VC: `repair` on a modeler-made value chain gives its bytes back; a route that
 * does not reach its two elements is routed as the renderer routes it. The routes
 * and append slots below were read from the renderer's own VcLayouter and append
 * behaviour, run on the same documents; apps/web's engine-output.browser.test.ts
 * holds the engine's outputs (test/fixtures/engine-out/value-chain/, current by
 * the last test here) to the renderer's layoutConnection in the browser, on every
 * renderer bump.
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
import { KIT_BOUND_MS, KIT_MAX_DOC_BYTES, KIT_WORDS } from "./engine-kit.ts";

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
 * and one inside it.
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
};

/** porter with Outbound Logistics over Operations, Assembly over Operations and Entwicklung over Testing */
const OVERLAPPING = moved(PORTER, {
  "step-outbound": { x: 430 },
  "step-assembly": { y: 170 },
  "org-development": { y: 360 },
});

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

// ── the engine in the change loop, registered in tests only ────────────────

test("layout_model's loop runs the engine from a registry of the test's own; ./engines does not hold it", async () => {
  assert.equal(Object.hasOwn(ENGINES, "value-chain"), false, "not registered: its operations come with PR 7b");
  assert.deepEqual(valueChainEngine.layoutModes, ["tidy", "repair"]);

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

  await assert.rejects(
    layoutModel(memoryIo(PORTER), PATH, { mode: "redraw" }, { registry: REGISTRY, words: KIT_WORDS }),
    (e: unknown) => e instanceof AppError && e.code === "layout-model/mode" && /tidy, repair/.test(e.message),
  );
});

test("the engine takes no operation yet: an empty batch normalizes, an operation is usage", async () => {
  const io = memoryIo(FOREIGN);
  const out = await editModel(io, PATH, [], { registry: REGISTRY, words: KIT_WORDS });
  assert.ok(out.ok && out.written, "the foreign copy normalized");
  assert.deepEqual(routesOf(io.doc()), routesOf(FOREIGN));
  const e = await refusal(PORTER, { kind: "apply", ops: [{ op: "title", name: "x" }] });
  assert.equal(e.code, "value-chain-edit/usage");
  assert.equal(e.status, 400);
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
 * was built on (a VM where Context Map's K13 takes 0.8 to 0.9 s, 518 ms on
 * ubuntu-latest and 1,040 ms on windows-latest in PR 3's CI run) each took 1.0 to
 * 1.1 s alone and up to 1.5 s with the package's other test files running beside
 * it. G9's 2 s would leave a loaded windows-latest run no room, so the bound here
 * is 4 s; the figures print as diagnostics, and G9 is read from them on CI.
 */
test("K13: tidy and repair on a value chain near the cap, one gated attempt each", async (t) => {
  const big = largeChain();
  const bytes = Buffer.byteLength(big, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const BOUND_MS = 4_000;
  for (const mode of ["tidy", "repair"] as const) {
    const started = performance.now();
    const out = await layout(big, mode, "warn");
    const ms = Math.round(performance.now() - started);
    t.diagnostic(`K13 ${process.platform}: ${mode} on ${bytes} bytes: ${ms} ms (G9: under ${KIT_BOUND_MS} ms on CI)`);
    assert.equal(out.unchanged, false, `${mode}: it moved or routed something`);
    assert.ok(ms < BOUND_MS, `${mode}: ${ms} ms, the bound is ${BOUND_MS} ms`);
  }
});

// ── the browser layouter check's inputs ─────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/value-chain/", import.meta.url);

/** the layouts whose output apps/web's browser test holds to the renderer's layoutConnection */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "porter-detached", mode: "repair", text: detached(PORTER) },
  { name: "order-to-cash-detached", mode: "repair", text: detached(ORDER_TO_CASH) },
  { name: "shapes", mode: "repair", text: SHAPES },
  { name: "porter-overlapping", mode: "tidy", text: OVERLAPPING },
];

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
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [name, t] of expected) writeFileSync(join(dir, name), t);
  }
  assert.deepEqual(readdirSync(dir).sort(), [...expected.keys()].sort(), "one file per layout, no other");
  for (const [name, t] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), t, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
});
