/**
 * interactionEnds and facing (team-topology.ts). A Team Topology file names no
 * ends for an interaction: it is a shape placed between the teams it relates,
 * so its ends are read from where it sits. Pinned on the repository's
 * fixtures: every interaction of the six modeler-made files (sample.tt and the
 * web client's five) is seated on exactly two teams; the three of
 * team-topology.corridor.tt (the validator fixture before its repair) overlap
 * no team and resolve as corridor, one of them where the two teams' extents
 * only touch; the repaired validator fixture seats the same three pairs. The
 * measured seating rule (centred on the middle of the gap between the facing
 * edges and on the middle of the shared extent) holds for every seated
 * interaction of the three canonical fixtures. A team drawn around another one
 * is no party to an interaction over both.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { INTERACTION_MODES as SCHEMA_MODES, Topology } from "@miragon/team-topologies-schema-model";
import { teamTopologiesNotation } from "@miragon/team-topologies-schema-model/notation";

import {
  type Box,
  facing,
  INTERACTION_MODES,
  type InteractionEnds,
  interactionEnds,
  interactionMode,
  partiesAmong,
  surrounds,
} from "../team-topology.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(join(REPO, path), "utf8"));
const WEB = "apps/web/test/browser/fixtures/team-topology";

/** the six modeler-made files, version 2 and 3 */
const MODELER_MADE = [
  "packages/notations/test/fixtures/sample.tt",
  `${WEB}/online-shop.tt`,
  `${WEB}/online-shop.v2.tt`,
  `${WEB}/online-shop.loose.tt`,
  `${WEB}/online-shop.foreign.tt`,
  `${WEB}/ride-hailing.tt`,
];
const CORRIDOR = "packages/notations/test/fixtures/team-topology.corridor.tt";
const REPAIRED = "packages/validator/test/fixtures/content-repo/landscape/team-topology.tt";

/** [id, seating, between, arrangement, provider] of each interaction */
const brief = (ends: readonly InteractionEnds[]) =>
  ends.map((e) => [e.id, e.seating, e.between ?? null, e.arrangement ?? null, e.provider ?? null]);

const boxOf = (shape: { position: { x: number; y: number }; size: { width: number; height: number } }): Box => ({
  ...shape.position,
  ...shape.size,
});
const team = (id: string, x: number, y: number, width: number, height: number, type = "stream-aligned") => ({
  id,
  type,
  label: id,
  position: { x, y },
  size: { width, height },
});
const interaction = (id: string, x: number, y: number, width = 20, height = 20, mode = "collaboration") => ({
  id,
  mode,
  position: { x, y },
  size: { width, height },
});

test("every interaction of the six modeler-made fixtures is seated on two teams (21)", () => {
  let seated = 0;
  for (const path of MODELER_MADE) {
    const doc = read(path);
    const ends = interactionEnds(doc);
    assert.equal(ends.length, doc.interactions.length, path);
    for (const e of ends) {
      assert.equal(e.seating, "seated", `${path} ${e.id}`);
      assert.equal(e.overlaps.length, 2, `${path} ${e.id}`);
      seated++;
    }
  }
  assert.equal(seated, 21);
  assert.deepEqual(brief(interactionEnds(read(MODELER_MADE[0]!))), [
    ["int_checkout_fraud", "seated", ["team_checkout", "team_fraud"], "side-by-side", null],
    ["int_platform_checkout", "seated", ["team_checkout", "team_platform"], "stacked", "team_platform"],
    ["int_platform_discovery", "seated", ["team_discovery", "team_platform"], "stacked", "team_platform"],
    ["int_testing_discovery", "seated", ["team_test_automation", "team_discovery"], "side-by-side", null],
  ]);
  // the schema model's own sample is modeler-made too
  assert.ok(
    interactionEnds(Topology.parse(teamTopologiesNotation.exampleText).document).every((e) => e.seating === "seated"),
  );
});

test("the corridor fixture: three interactions overlap no team and sit in the gap between two teams", () => {
  const doc = read(CORRIDOR);
  const ends = interactionEnds(doc);
  assert.deepEqual(brief(ends), [
    [
      "int-payments-om",
      "corridor",
      ["team-order-management", "team-payments-platform"],
      "stacked",
      "team-payments-platform",
    ],
    [
      "int-payments-cx",
      "corridor",
      ["team-customer-experience", "team-payments-platform"],
      "stacked",
      "team-payments-platform",
    ],
    ["int-pe-om", "corridor", ["team-process-excellence", "team-order-management"], "side-by-side", null],
  ]);
  assert.ok(ends.every((e) => e.overlaps.length === 0));
  // int-payments-cx: the two teams' extents only touch (x 700), so they face each other only
  // across the interaction's own extent (x 640 to 728)
  const byId = new Map<string, Box>(doc.nodes.map((n: any) => [n.id, boxOf(n)]));
  assert.equal(facing(byId.get("team-customer-experience")!, byId.get("team-payments-platform")!), undefined);
});

test("the repaired validator fixture seats its three interactions on the corridor pairs", () => {
  assert.deepEqual(brief(interactionEnds(read(REPAIRED))), [
    [
      "int-payments-om",
      "seated",
      ["team-order-management", "team-payments-platform"],
      "stacked",
      "team-payments-platform",
    ],
    [
      "int-payments-cx",
      "seated",
      ["team-customer-experience", "team-payments-platform"],
      "stacked",
      "team-payments-platform",
    ],
    ["int-pe-om", "seated", ["team-process-excellence", "team-order-management"], "side-by-side", null],
  ]);
});

test("facing: one above the other or side by side, the gap between the facing edges and the shared extent", () => {
  const a: Box = { x: 0, y: 0, width: 100, height: 50 };
  assert.deepEqual(facing(a, { x: 40, y: 80, width: 100, height: 50 }), {
    arrangement: "stacked",
    aFirst: true,
    gap: [50, 80],
    overlap: [40, 100],
  });
  assert.deepEqual(facing({ x: 150, y: 20, width: 30, height: 100 }, a), {
    arrangement: "side-by-side",
    aFirst: false,
    gap: [100, 150],
    overlap: [20, 50],
  });
  // edges that touch face each other across an empty gap
  assert.deepEqual(facing(a, { x: 0, y: 50, width: 10, height: 10 })?.gap, [50, 50]);
  assert.deepEqual(facing(a, { x: 100, y: 0, width: 10, height: 10 }), {
    arrangement: "side-by-side",
    aFirst: true,
    gap: [100, 100],
    overlap: [0, 10],
  });
  // overlapping, diagonal, or sharing an extent of no width: no facing
  assert.equal(facing(a, { x: 50, y: 25, width: 100, height: 50 }), undefined);
  assert.equal(facing(a, { x: 120, y: 60, width: 10, height: 10 }), undefined);
  assert.equal(facing(a, { x: 100, y: 80, width: 10, height: 10 }), undefined);
  // sample.tt: the platform (x 240 to 800) and the fraud team (x 870 to 1040) share no extent
  const sample = read(MODELER_MADE[0]!);
  const byId = new Map<string, Box>(sample.nodes.map((n: any) => [n.id, boxOf(n)]));
  assert.equal(facing(byId.get("team_platform")!, byId.get("team_fraud")!), undefined);
});

test("the measured seating rule: a seated interaction is centred on the gap and on the shared extent", () => {
  for (const path of [
    "packages/notations/test/fixtures/sample.tt",
    `${WEB}/ride-hailing.tt`,
    `${WEB}/online-shop.tt`,
  ]) {
    const doc = read(path);
    const boxes = new Map<string, Box>(doc.nodes.map((n: any) => [n.id, boxOf(n)]));
    for (const e of interactionEnds(doc)) {
      const [first, second] = e.between!;
      const face = facing(boxes.get(first)!, boxes.get(second)!);
      assert.ok(face, `${path} ${e.id}: the pair faces`);
      assert.equal(face.arrangement, e.arrangement, `${path} ${e.id}`);
      assert.equal(face.aFirst, true, `${path} ${e.id}: the upper or left team comes first`);
      const box = boxOf(doc.interactions[e.index]);
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const along = (face.gap[0] + face.gap[1]) / 2;
      const across = (face.overlap[0] + face.overlap[1]) / 2;
      assert.deepEqual(
        face.arrangement === "stacked" ? { x: across, y: along } : { x: along, y: across },
        centre,
        `${path} ${e.id}`,
      );
    }
  }
});

test("unresolved: an interaction on one team, on three, or in no single gap names no ends", () => {
  const doc = {
    version: 3,
    nodes: [
      team("left", 0, 0, 100, 100),
      team("right", 200, 0, 100, 100),
      team("below", 0, 300, 300, 100, "platform"),
      team("far", 1000, 1000, 100, 100),
      team("top", 0, -300, 300, 100),
    ],
    interactions: [
      // on "left" alone
      interaction("one", 90, 40),
      // over left, right and below at once
      interaction("three", 50, 50, 200, 300),
      // in no gap: nothing faces it from both sides
      interaction("alone", 600, 600),
      // between "left" and "right" (100 apart) and between "top" and "below" (500 apart): the narrower gap
      interaction("crossing", 140, 40, 20, 20),
      // a corridor across the gap between "left" and "below"
      interaction("down", 40, 150),
    ],
  };
  assert.deepEqual(
    interactionEnds(doc).map((e) => [e.id, e.seating, e.between ?? null, e.overlaps]),
    [
      ["one", "unresolved", null, ["left"]],
      ["three", "unresolved", null, ["left", "right", "below"]],
      ["alone", "unresolved", null, []],
      ["crossing", "corridor", ["left", "right"], []],
      ["down", "corridor", ["left", "below"], []],
    ],
  );
});

/** a platform drawn around two of its teams side by side, below a lane, as the suite's tt-format skill draws one */
const GROUPING = [
  team("lane", 0, 0, 600, 100),
  team("grp", 0, 150, 600, 260, "platform"),
  team("runtime", 40, 300, 240, 90, "platform"),
  team("maps", 320, 300, 240, 90, "platform"),
];

test("a team drawn around another is no party: an interaction between two teams of a platform connects those two", () => {
  const ends = (nodes: readonly unknown[], ...interactions: readonly unknown[]) =>
    interactionEnds({ nodes, interactions }).map((e) => [e.id, e.seating, e.between ?? null, e.overlaps]);
  assert.deepEqual(ends(GROUPING, interaction("inside", 260, 320, 80, 40)), [
    ["inside", "seated", ["runtime", "maps"], ["runtime", "maps"]],
  ]);
  // the platform's own edge: the lane and the platform, as before
  assert.deepEqual(ends(GROUPING, interaction("service", 260, 90, 80, 80, "x-as-a-service")), [
    ["service", "seated", ["lane", "grp"], ["lane", "grp"]],
  ]);
  // from the lane across the platform's edge onto a team inside: the inner team provides
  assert.deepEqual(
    brief(
      interactionEnds({
        nodes: GROUPING,
        interactions: [{ ...interaction("in", 100, 90, 80, 220, "x-as-a-service") }],
      }),
    ),
    [["in", "seated", ["lane", "runtime"], "stacked", "runtime"]],
  );
  // boxes in boxes: each one around the pair is left out, and one around the lane as well
  const nested = [team("org", -50, -50, 700, 500), ...GROUPING, team("sub", 20, 280, 560, 120, "platform")];
  assert.deepEqual(ends(nested, interaction("deep", 260, 320, 80, 40)), [
    ["deep", "seated", ["runtime", "maps"], ["runtime", "maps"]],
  ]);
  assert.deepEqual(ends(nested, interaction("out", 260, 90, 80, 80)), [
    ["out", "seated", ["lane", "grp"], ["lane", "grp"]],
  ]);
});

test("a team drawn around another: on it and one team inside, an interaction sits on the inner team alone", () => {
  const at = (x: number, y: number, width: number, height: number) =>
    interactionEnds({ nodes: GROUPING, interactions: [interaction("i", x, y, width, height)] }).map((e) => [
      e.seating,
      e.between ?? null,
      e.overlaps,
    ])[0];
  assert.deepEqual(at(20, 330, 40, 40), ["unresolved", null, ["runtime"]]);
  // between the two inner teams, on neither: only the platform lies under it
  assert.deepEqual(at(290, 330, 20, 20), ["unresolved", null, ["grp"]]);
  // on three teams beside each other it stays unresolved, without the one around two of them
  assert.deepEqual(at(100, 90, 300, 220), ["unresolved", null, ["lane", "runtime", "maps"]]);
});

test("surrounds: a larger box that holds the other whole, edges may meet; an equal box does not", () => {
  const outer: Box = { x: 0, y: 0, width: 100, height: 100 };
  assert.ok(surrounds(outer, { x: 10, y: 10, width: 20, height: 20 }));
  assert.ok(surrounds(outer, { x: 0, y: 0, width: 100, height: 99 }), "three edges meet");
  assert.ok(!surrounds(outer, { ...outer }), "an equal box");
  assert.ok(!surrounds({ x: 10, y: 10, width: 20, height: 20 }, outer), "the inner one");
  for (const [x, y] of [
    [-1, 10],
    [10, -1],
    [81, 10],
    [10, 81],
  ] as const) {
    assert.ok(!surrounds(outer, { x, y, width: 20, height: 20 }), `out over an edge: ${x}, ${y}`);
  }
  // two teams at one place are both parties
  const twins = [team("a", 0, 0, 100, 100), team("b", 0, 0, 100, 100)];
  assert.deepEqual(interactionEnds({ nodes: twins, interactions: [interaction("i", 40, 40)] })[0]?.between, ["a", "b"]);
});

test("surrounds takes edges that meet at two decimals as meeting, though their sums differ in the last bit", () => {
  // 462.5 + 367.4 is 829.9, 664.1 + 165.8 is 829.9000000000001
  const nodes = [
    team("grp", 0, 462.5, 600, 367.4, "platform"),
    team("runtime", 40, 664.1, 240, 165.8, "platform"),
    team("maps", 320, 664.1, 240, 165.8, "platform"),
  ];
  const [grp, runtime] = nodes.map(boxOf) as [Box, Box, Box];
  assert.notEqual(grp.y + grp.height, runtime.y + runtime.height);
  assert.ok(surrounds(grp, runtime));
  assert.ok(!surrounds(grp, { ...runtime, height: 165.81 }), "a hundredth past the edge is out");
  assert.deepEqual(interactionEnds({ nodes, interactions: [interaction("i", 260, 700, 80, 40)] })[0]?.between, [
    "runtime",
    "maps",
  ]);
});

test("ends name the teams left out as drawn around another in `around`, and have no such key where none was", () => {
  const nested = [team("org", -50, -50, 700, 500), ...GROUPING];
  const [inside, edge, plain] = interactionEnds({
    nodes: nested,
    interactions: [
      interaction("inside", 260, 320, 80, 40),
      interaction("edge", 20, 330, 40, 40),
      interaction("out", 900, 900),
    ],
  });
  assert.deepEqual(inside?.around, ["org", "grp"]);
  assert.deepEqual([edge?.overlaps, edge?.around], [["runtime"], ["org", "grp"]]);
  assert.ok(!("around" in plain!));
});

test("partiesAmong reads up to 16 teams under an interaction, more it takes as they lie", () => {
  const stack = (count: number) =>
    Array.from({ length: count }, (_, n) => ({ n, box: { x: n, y: n, width: 100 - 2 * n, height: 100 - 2 * n } }));
  assert.deepEqual(
    partiesAmong(stack(16)).map((t) => t.n),
    [15],
    "the innermost of 16",
  );
  assert.equal(partiesAmong(stack(17)).length, 17);
  assert.deepEqual(partiesAmong([]), []);
});

test("in two gaps at once, the one whose facing edges are closer is the corridor; two equal gaps name no ends", () => {
  // sample.tt with both x-as-a-service interactions dragged off their teams, into the gap between the
  // stream-aligned row (bottom 298) and the platform (top 352): the enabling team on the left and the
  // complicated-subsystem team on the right face each other across them too, 690 apart
  const sample = read(MODELER_MADE[0]!);
  for (const [id, x] of [
    ["int_platform_checkout", 636],
    ["int_platform_discovery", 316],
  ] as const) {
    const moved = sample.interactions.find((i: { id: string }) => i.id === id);
    moved.position = { x, y: 300 };
    moved.size = { width: 88, height: 50 };
  }
  assert.deepEqual(brief(interactionEnds(sample)), [
    ["int_checkout_fraud", "seated", ["team_checkout", "team_fraud"], "side-by-side", null],
    ["int_platform_checkout", "corridor", ["team_checkout", "team_platform"], "stacked", "team_platform"],
    ["int_platform_discovery", "corridor", ["team_discovery", "team_platform"], "stacked", "team_platform"],
    ["int_testing_discovery", "seated", ["team_test_automation", "team_discovery"], "side-by-side", null],
  ]);
  // a gap of 100 on each axis: neither pair is nearer
  const even = {
    nodes: [
      team("north", 0, -100, 300, 100),
      team("south", 0, 100, 300, 100),
      team("west", 0, 0, 100, 100),
      team("east", 200, 0, 100, 100),
    ],
    interactions: [interaction("even", 140, 40)],
  };
  assert.deepEqual(brief(interactionEnds(even)), [["even", "unresolved", null, null, null]]);
});

test("a seated x-as-a-service names the lower team as its provider, a side-by-side one names none", () => {
  const doc = {
    nodes: [
      team("platform", 0, 200, 300, 100, "platform"),
      team("app", 0, 0, 300, 100),
      team("peer", 400, 0, 100, 100),
    ],
    interactions: [
      interaction("svc", 100, 90, 40, 120, "x-as-a-service"),
      interaction("side", 290, 40, 120, 20, "x-as-a-service"),
      interaction("talk", 200, 90, 40, 120, "collaboration"),
    ],
  };
  assert.deepEqual(brief(interactionEnds(doc)), [
    ["svc", "seated", ["app", "platform"], "stacked", "platform"],
    ["side", "seated", ["app", "peer"], "side-by-side", null],
    ["talk", "seated", ["app", "platform"], "stacked", null],
  ]);
});

test("lenient input: what is no interaction or team is skipped, a shape without geometry is no team and seats nothing", () => {
  assert.deepEqual(interactionEnds(null), []);
  assert.deepEqual(interactionEnds({}), []);
  assert.deepEqual(interactionEnds({ nodes: {}, interactions: "x" }), []);
  const doc = {
    nodes: [
      team("a", 0, 0, 100, 100),
      { id: "ghost", type: "platform", label: "Ghost" },
      { ...team("b", 0, 200, 100, 100), position: { x: "0", y: 200 } },
      { ...team("c", 0, 200, 100, 100), id: 7 },
      team("d", 0, 200, 100, -100),
      null,
    ],
    interactions: [
      null,
      interaction("i", 40, 90),
      { id: "bare", mode: "facilitating" },
      7,
      { ...interaction("x", 0, 0), id: 3 },
    ],
  };
  assert.deepEqual(
    interactionEnds(doc).map((e) => [e.index, e.id, e.seating, e.overlaps]),
    [
      [1, "i", "unresolved", ["a"]],
      [2, "bare", "unresolved", []],
      [4, undefined, "unresolved", ["a"]],
    ],
  );
});

test("the interaction modes are the schema model's three; any other value names no mode", () => {
  assert.deepEqual([...INTERACTION_MODES], [...SCHEMA_MODES]);
  for (const mode of SCHEMA_MODES) assert.equal(interactionMode(mode), mode);
  for (const value of ["", "X-as-a-service", "collaboration ", "squad", 7, null, undefined, {}, ["facilitating"]])
    assert.equal(interactionMode(value), undefined, JSON.stringify(value));
});

/** the rules above, read off every team for every interaction: the searches must find what this finds */
function everyTeamEnds(doc: { nodes: any[]; interactions: any[] }) {
  const teams = doc.nodes.map((n) => ({ id: n.id as string, box: boxOf(n) }));
  const end = { x: (b: Box) => b.x + b.width, y: (b: Box) => b.y + b.height };
  const crosses = (axis: "x" | "y", t: Box, b: Box): boolean => t[axis] < end[axis](b) && end[axis](t) > b[axis];
  const nearest = (axis: "x" | "y", box: Box) => {
    const across = axis === "x" ? "y" : "x";
    const crossing = teams.filter((t) => crosses(across, t.box, box));
    const before = crossing.filter((t) => end[axis](t.box) <= box[axis]);
    const after = crossing.filter((t) => t.box[axis] >= end[axis](box));
    const edge = Math.max(...before.map((t) => end[axis](t.box)));
    const next = Math.min(...after.map((t) => t.box[axis]));
    const closest = before.filter((t) => end[axis](t.box) === edge);
    const following = after.filter((t) => t.box[axis] === next);
    return closest.length === 1 && following.length === 1
      ? { pair: [closest[0]!.id, following[0]!.id], width: next - edge }
      : undefined;
  };
  return doc.interactions.map((i) => {
    const box = boxOf(i);
    const under = teams.filter((t) => crosses("x", t.box, box) && crosses("y", t.box, box));
    const around = (o: Box, t: Box): boolean =>
      o.x <= t.x &&
      o.y <= t.y &&
      end.x(o) >= end.x(t) &&
      end.y(o) >= end.y(t) &&
      o.width * o.height > t.width * t.height;
    const overlaps = under.length > 16 ? under : under.filter((o) => !under.some((t) => around(o.box, t.box)));
    const ids = overlaps.map((t) => t.id);
    if (overlaps.length === 2) {
      const [a, b] = overlaps as [(typeof teams)[number], (typeof teams)[number]];
      const face = facing(a.box, b.box);
      const dx = Math.max(a.box.x, b.box.x) - Math.min(end.x(a.box), end.x(b.box));
      const dy = Math.max(a.box.y, b.box.y) - Math.min(end.y(a.box), end.y(b.box));
      const arrangement = face?.arrangement ?? (dy >= dx ? "stacked" : "side-by-side");
      const [ca, cb] = [a, b].map((t) => ({ x: t.box.x + t.box.width / 2, y: t.box.y + t.box.height / 2 }));
      const aFirst =
        arrangement === "stacked"
          ? ca!.y < cb!.y || (ca!.y === cb!.y && ca!.x <= cb!.x)
          : ca!.x < cb!.x || (ca!.x === cb!.x && ca!.y <= cb!.y);
      const between = aFirst ? [a.id, b.id] : [b.id, a.id];
      const provider = i.mode === "x-as-a-service" && arrangement === "stacked" ? between[1] : null;
      return [i.id, "seated", between, arrangement, provider, ids];
    }
    if (overlaps.length === 0) {
      const vertical = nearest("y", box);
      const horizontal = nearest("x", box);
      const pick =
        vertical && (!horizontal || vertical.width < horizontal.width)
          ? { ...vertical, arrangement: "stacked" }
          : horizontal && (!vertical || horizontal.width < vertical.width)
            ? { ...horizontal, arrangement: "side-by-side" }
            : undefined;
      if (pick) {
        const provider = i.mode === "x-as-a-service" && pick.arrangement === "stacked" ? pick.pair[1] : null;
        return [i.id, "corridor", pick.pair, pick.arrangement, provider, ids];
      }
    }
    return [i.id, "unresolved", null, null, null, ids];
  });
}

test("the indexed searches find what comparing every interaction with every team finds", () => {
  // a seeded generator (mulberry32): coordinates on a coarse grid, so edges touch and tie often
  let seed = 0x7e57;
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const step = (max: number): number => Math.floor(random() * max) * 20;
  const modes = ["collaboration", "x-as-a-service", "facilitating"];
  for (let round = 0; round < 400; round++) {
    const nodes = Array.from({ length: 2 + Math.floor(random() * 25) }, (_, n) =>
      // now and then a team as wide or as tall as the canvas, like a platform under every column
      random() < 0.1
        ? team(`t${n}`, 0, step(30), 600, 20 + step(5), "platform")
        : random() < 0.05
          ? team(`t${n}`, step(30), 0, 20 + step(5), 600)
          : team(`t${n}`, step(30), step(30), 20 + step(8), 20 + step(8)),
    );
    const interactions = Array.from({ length: 1 + Math.floor(random() * 25) }, (_, n) =>
      interaction(`i${n}`, step(30), step(30), 20 + step(3), 20 + step(3), modes[n % 3]),
    );
    const doc = { version: 3, nodes, interactions };
    const found = interactionEnds(doc).map((e) => [...brief([e])[0]!, e.overlaps]);
    assert.deepEqual(found, everyTeamEnds(doc), `round ${round}`);
  }
});
