/**
 * The Value Chain layouter's fixtures (engine-value-chain-layout.test.ts) and the
 * engine run directly: what its engine-level tests and designIQ's host on the
 * layouter (engine-kit-value-chain-layout.test.ts) share. Not a test file
 * itself, and like the engine-level tests it imports nothing of designIQ (pnpm
 * arch: engine-level-tests-import-nothing-of-designiq).
 */
import { readFileSync } from "node:fs";

import {
  type ChainConnection,
  type DiagramElement,
  parseDocumentJSON,
  serializeDocument,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { valueChainEngine } from "../src/value-chain/engine.ts";
import { engineRun, KIT_WORDS } from "./engine-level.ts";

export const PATH = "kit/chain.vc.json";
export const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
export const WEB = "../../../apps/web/test/browser/fixtures/value-chain/";

// ── the fixtures ────────────────────────────────────────────────────────────

/** made in the modeler: every route as its layouter draws it */
export const PORTER = read("../../notations/test/fixtures/porter.vc.json");
export const PORTER_WEB = read(`${WEB}porter.vc.json`);
/** made in an older modeler: its sequences end short of the notch the layouter crops at today */
export const ORDER_TO_CASH = read(`${WEB}order-to-cash.vc.json`);
/** keys unsorted and foreign keys: not in canonical form */
export const FOREIGN = read(`${WEB}order-to-cash.foreign.vc.json`);
/** coordinates past the format's three decimals */
export const LOOSE = read(`${WEB}order-to-cash.loose.vc.json`);
/** written by hand: its sequences end at a step's box, not at its notch */
export const VALIDATOR = read("../../validator/test/fixtures/content-repo/landscape/value-chain.vc.json");

export const doc = (text: string): ValueChainDocument => parseDocumentJSON(text.replaceAll("\r\n", "\n"));
export const text = (d: ValueChainDocument): string => serializeDocument(d);

export type Bounds = DiagramElement["bounds"];
export type Point = ChainConnection["waypoints"][number];

export const step = (id: string, x: number, y: number, width = 160, height = 60): DiagramElement => ({
  id,
  elementType: "step",
  name: id,
  bounds: { x, y, width, height },
});
export const org = (id: string, x: number, y: number): DiagramElement => ({
  id,
  elementType: "orgUnit",
  name: id,
  bounds: { x, y, width: 130, height: 60 },
});
/** a route that reaches neither of its elements */
export const FAR: Point[] = [
  { x: -500, y: -500 },
  { x: -400, y: -500 },
];
export const conn = (
  id: string,
  connectionType: ChainConnection["connectionType"],
  source: string,
  target: string,
  waypoints: Point[] = FAR,
): ChainConnection => ({ id, connectionType, source, target, waypoints });

export const chain = (elements: DiagramElement[], connections: ChainConnection[], name = "Kit"): string =>
  text({ schemaVersion: 1, meta: { name }, elements, connections });

/** `t` with every route replaced by one that reaches neither of its elements */
export const detached = (t: string): string => {
  const d = doc(t);
  return text({ ...d, connections: d.connections.map((c) => ({ ...c, waypoints: FAR })) });
};

/** `t` with the bounds of `id` changed */
export const moved = (t: string, changes: Record<string, Partial<Bounds>>): string => {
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
export const SHAPES = chain(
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
export const SHAPES_ROUTES: Record<string, [number, number][]> = {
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
export const OVERLAPPING = moved(PORTER, {
  "step-outbound": { x: 430 },
  "step-assembly": { y: 170 },
  "org-development": { y: 360 },
});

/**
 * A parent with two children on one row, each route as the renderer draws it,
 * and a step over the second child: tidy moves that child down, and the rake
 * under the parent turns from a row into a stack, its other child's route along.
 */
export const SIBLINGS = chain(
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
export const DECIMALS = chain(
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

export const routesOf = (t: string): Map<string, [number, number][]> =>
  new Map(doc(t).connections.map((c) => [c.id, c.waypoints.map((p): [number, number] => [p.x, p.y])]));
export const boundsOf = (t: string): Map<string, Bounds> => new Map(doc(t).elements.map((e) => [e.id, e.bounds]));

/** `n` steps, the i-th at `at(i)`, each in sequence after the one before, its route on both */
export const pile = (n: number, at: (i: number) => { x: number; y: number }, name = "Pile"): string => {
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

/** three value chains the canvas would not read, each with `hidden` where its reader stops */
export const unreadable = (hidden: string): string[] => [
  `{"schemaVersion": 1, "meta": {"name": "${hidden}"}, "elements": [`,
  chain([step(hidden, 0, 0), step(hidden, 200, 0)], []),
  chain([step("step-a", 0, 0)], [conn(hidden, "assignment", "step-a", "step-a")]),
];

/** the Value Chain engine, run directly on texts under PATH with designIQ local's tool words */
export const LAYOUT = engineRun(valueChainEngine, { path: PATH, words: KIT_WORDS });
