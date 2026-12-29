/**
 * A team drawn around others (src/team-topology/grouping.ts, place.ts): a
 * platform drawn around the teams that make it up. An interaction between two
 * teams inside connects those two; `tidy` and `redraw` refuse the drawing; no
 * operation takes an inner team out of the outer one but a move that names it,
 * and no refusal offers to. Run directly, as the other engine-level tests, and like
 * them it imports nothing of designIQ but what the engine does.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { surrounds } from "@designiq/notations/team-topology";
import type { EngineOutput, EngineRefusal } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS, type Ops, refused } from "@miragon/modeler-operations/conformance";

import { BOUND } from "../src/team-topology/bounds.ts";
import type { TtDocument } from "../src/team-topology/draft.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import { Grouping } from "../src/team-topology/grouping.ts";
import { endsOf, GROUPING, parsed, rectOf, SAMPLE, topology } from "./engine-team-topology-fixtures.ts";

const ENGINE = new DirectEngineRun(teamTopologyEngine, { path: "kit/topology.tt", words: KIT_WORDS });

const apply = (ops: Ops, text = GROUPING): Promise<EngineOutput> => ENGINE.apply(text, ops);
const refusalOf = (ops: Ops, text = GROUPING): Promise<EngineRefusal> => refused(() => apply(ops, text));

/** the teams inside another, `outer>inner` */
function inside(doc: TtDocument): string[] {
  return doc.nodes
    .flatMap((outer) =>
      doc.nodes.filter((inner) => surrounds(rectOf(outer), rectOf(inner))).map((inner) => `${outer.id}>${inner.id}`),
    )
    .sort();
}
/** the box of the team `id` */
const boxAt = (doc: TtDocument, id: string) => rectOf(doc.nodes.find((n) => n.id === id)!);
const pairOf = (doc: TtDocument, id: string): readonly string[] | undefined => endsOf(doc).get(id)?.between;
const KEPT = ["grp_platform>team_maps", "grp_platform>team_runtime"];

/** the drawing without its interactions: none is parted by a push or a move, so only the teams inside can be lost */
const LOOSE: Ops = [{ op: "remove", ids: ["int_platform_payments", "int_runtime_maps"] }];
/** the drawing with the interaction inside the platform, and none that holds the platform to its lane */
const UNSERVED: Ops = [{ op: "remove", ids: ["int_platform_payments"] }];

test("an interaction between two teams inside a platform connects those two, one on its edge the platform", async () => {
  const doc = parsed(GROUPING);
  assert.deepEqual(inside(doc), KEPT);
  assert.deepEqual(pairOf(doc, "int_runtime_maps"), ["team_runtime", "team_maps"]);
  assert.deepEqual(pairOf(doc, "int_platform_payments"), ["team_payments", "grp_platform"]);

  const again = await refusalOf([{ op: "connect", mode: "collaboration", between: ["team_maps", "team_runtime"] }]);
  assert.equal(again.code, "pair-exists");
  assert.match(again.message, /int_runtime_maps already connects team_runtime and team_maps/);
});

test("connect seats an interaction on two teams inside a platform, where the modeler draws it", async () => {
  const bare = (await apply([{ op: "remove", ids: ["int_runtime_maps"] }])).text;
  const out = await apply([{ op: "connect", mode: "collaboration", between: ["team_runtime", "team_maps"] }], bare);
  assert.deepEqual(out.report.format, ["seated int_runtime_maps on team_runtime and team_maps"]);
  assert.equal(out.text, GROUPING);
});

test("repair re-seats an interaction between two teams inside a platform, and moves no team", async () => {
  const off = parsed(GROUPING);
  off.interactions.find((i) => i.id === "int_runtime_maps")!.position = { x: 470, y: 590 };
  const out = await ENGINE.layout(JSON.stringify(off), "repair");
  assert.deepEqual(out.report.format, ["re-seated int_runtime_maps on team_runtime and team_maps"]);
  assert.equal(out.text, GROUPING);
});

test("tidy and redraw refuse a topology with a team drawn around others, naming them and the way out", async () => {
  for (const mode of ["tidy", "redraw"] as const) {
    const e = await refused(() => ENGINE.layout(GROUPING, mode));
    assert.equal(e.code, "grouping");
    assert.equal(e.category, "model");
    assert.deepEqual(e.details.ids, ["grp_platform", "team_maps", "team_runtime"]);
    assert.equal(
      e.message,
      `${mode}: grp_platform is drawn around team_maps and team_runtime, and laying the teams out would take them ` +
        "out of it; a person arranges the drawing in the Team Topology modeler, or, where they lie there by " +
        `mistake, move them out with edit_model first, then ${mode} again`,
    );
  }
  // one team inside: the words are about it; four: the first three by id are named
  const [first, ...more] = ["team_a", "team_b", "team_c", "team_d"].map((id, n) => ({
    id,
    type: "platform" as const,
    x: 40 + n * 130,
    y: 40,
    width: 100,
    height: 60,
  }));
  const around = { id: "team_z", type: "platform" as const, x: 0, y: 0, width: 600, height: 200 };
  const one = await refused(() => ENGINE.layout(topology([first!, around]), "tidy"));
  assert.match(one.message, /^tidy: team_z is drawn around team_a, and laying the teams out would take it out of it;/);
  assert.match(one.message, /where it lies there by mistake, move it out with edit_model first/);
  const four = await refused(() => ENGINE.layout(topology([first!, ...more, around]), "tidy"));
  assert.match(four.message, /^tidy: team_z is drawn around team_a, team_b, team_c and 1 more, /);
  assert.deepEqual(four.details.ids, ["team_z", "team_a", "team_b", "team_c"]);
});

test("the way out a refused tidy names works: the team that lies there by mistake moved out, then tidy", async () => {
  const text = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350 },
    { id: "team_q", type: "platform", x: 260, y: 370, width: 100, height: 60 },
  ]);
  assert.equal((await refused(() => ENGINE.layout(text, "tidy"))).code, "grouping");
  const moved = await apply([{ op: "move", ids: ["team_q"], below: "team_p" }], text);
  assert.deepEqual(inside(parsed(moved.text)), []);
  assert.equal((await ENGINE.layout(moved.text, "tidy")).unchanged, true);
});

test("Grouping.first: two equal boxes or an overlap are none, so tidy still separates them", async () => {
  assert.equal(Grouping.first(parsed(SAMPLE).nodes), undefined);
  assert.equal(Grouping.first([]), undefined);
  const twins = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_c", type: "stream-aligned", x: 300, y: 230 },
  ]);
  assert.equal(Grouping.first(parsed(twins).nodes), undefined);
  assert.ok(((await ENGINE.layout(twins, "tidy")).report.format ?? []).length > 0);
  // the first by id where there are two, its inner teams by id
  const nested = Grouping.first(
    [
      ...parsed(
        topology([
          { id: "team_z", type: "platform", x: 0, y: 0, width: 400, height: 400 },
          { id: "team_m", type: "platform", x: 10, y: 10, width: 200, height: 200 },
          { id: "team_b", type: "platform", x: 20, y: 20, width: 50, height: 50 },
          { id: "team_a", type: "platform", x: 80, y: 80, width: 50, height: 50 },
        ]),
      ).nodes,
    ].reverse(),
  );
  assert.equal(nested?.around, "team_m");
  assert.deepEqual(nested?.inner, ["team_a", "team_b"]);
});

test("a push meets no team inside another: the new lane or column goes past them, the platform keeps its teams", async () => {
  const add = { op: "add", kind: "stream-aligned", name: "Loyalty" };
  for (const before of [[], LOOSE]) {
    const out = await apply([...before, add]);
    assert.deepEqual(out.report.format, [
      "placed team_loyalty as the next lane, below grp_platform, the first slot that parts no seated pair and " +
        "takes no team out of another",
    ]);
    const doc = parsed(out.text);
    assert.deepEqual(inside(doc), KEPT);
    for (const { id } of parsed(GROUPING).nodes) assert.deepEqual(boxAt(doc, id), boxAt(parsed(GROUPING), id));
  }
  // nor behind another team it pushes first
  const between = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
    { id: "team_c", type: "complicated-subsystem", x: 900, y: 180 },
    { id: "team_p", type: "platform", x: 1100, y: 150, width: 400, height: 260 },
    { id: "team_q", type: "platform", x: 1140, y: 300, width: 200, height: 90 },
  ]);
  const past = await apply([add], between);
  assert.deepEqual(inside(parsed(past.text)), ["team_p>team_q"]);
  assert.deepEqual(boxAt(parsed(past.text), "team_c"), boxAt(parsed(between), "team_c"));
  // a move of all three before it, in the same batch, changes nothing about that
  const batch = await apply([
    ...LOOSE,
    { op: "move", ids: ["grp_platform", "team_runtime", "team_maps"], below: "team_payments" },
    add,
  ]);
  assert.deepEqual(inside(parsed(batch.text)), KEPT);
});

test("drawings without a team around another are pushed as before: a note on a platform, a new team over a wide one", async () => {
  const noted = parsed(
    topology([
      { id: "team_a", type: "stream-aligned", x: 220, y: 150, width: 600 },
      { id: "team_b", type: "stream-aligned", x: 220, y: 276, width: 600 },
      { id: "team_p", type: "platform", x: 220, y: 426, width: 600, height: 260 },
    ]),
  );
  noted.annotations.push({
    id: "ann_note",
    text: "A note",
    position: { x: 260, y: 440 },
    size: { width: 200, height: 64 },
  });
  const lane = await apply([{ op: "add", kind: "stream-aligned", name: "Loyalty" }], JSON.stringify(noted));
  assert.deepEqual(lane.report.format, [
    "placed team_loyalty as the next lane",
    "pushed ann_note below team_p",
    "pushed team_p below ann_note",
  ]);
  const wide = topology([{ id: "team_a", type: "platform", x: -10, y: -10, width: 600, height: 400 }]);
  const first = await apply([{ op: "add", kind: "stream-aligned", name: "Loyalty" }], wide);
  assert.deepEqual(first.report.format, ["placed team_loyalty as the first stream-aligned team, above team_a"]);
  // nor does a new team without a place yet count as inside it: another side is offered
  const gap = topology(
    [
      { id: "team_a", type: "platform", x: -10, y: -10, width: 600, height: 400 },
      { id: "team_b", type: "stream-aligned", x: 700, y: 0 },
      { id: "team_c", type: "stream-aligned", x: 1500, y: 0 },
    ],
    [{ id: "int_bc", mode: "collaboration", x: 1250, y: 12 }],
  );
  const between = { op: "add", kind: "enabling", name: "Loyalty" };
  const beside = await refusalOf([{ ...between, rightOf: "team_b" }], gap);
  assert.deepEqual(beside.details.send, { ...between, below: "team_b" });
});

test("a platform with teams inside, or inside another, does not widen; one that would push such teams neither", async () => {
  const stream = (id: string, x: number) => ({ id, type: "stream-aligned" as const, x, y: 200 });
  const platform = (id: string, x: number, y: number, width: number, height: number) => ({
    id,
    type: "platform" as const,
    x,
    y,
    width,
    height,
  });
  const serve = (provider: string): Ops => [{ op: "connect", mode: "x-as-a-service", provider, consumer: "team_c" }];
  const streams = [stream("team_a", 240), stream("team_b", 560), stream("team_c", 880)];
  const drawing = topology(
    [
      ...streams,
      platform("team_p", 240, 350, 560, 260),
      platform("team_q", 280, 500, 200, 90),
      platform("team_r", 540, 500, 200, 90),
    ],
    [{ id: "int_qr", mode: "collaboration", x: 454, y: 509 }],
  );
  const outer = await refusalOf(serve("team_p"), drawing);
  assert.equal(outer.code, "grouping");
  assert.deepEqual(outer.details, { op: 0, ids: ["team_p", "team_q", "team_r"] });
  assert.equal(
    outer.message,
    "op 0 (connect): team_p is drawn around team_q and team_r, and widening team_p to reach team_c would take them " +
      "out; a person resizes it in the Team Topology modeler",
  );
  const inner = await refusalOf(serve("team_r"), drawing);
  assert.equal(inner.code, "grouping");
  assert.match(inner.message, /team_p is drawn around team_r, and widening team_r to reach team_c would take it out;/);

  const beside = topology([
    ...streams,
    platform("team_p", 240, 350, 560, 130),
    platform("team_x", 860, 400, 400, 260),
    platform("team_y", 880, 540, 200, 90),
  ]);
  const other = await refusalOf(serve("team_p"), beside);
  assert.equal(other.code, "grouping");
  assert.equal(
    other.message,
    "op 0 (connect): widening team_p to reach team_c would push a team out of the one drawn around it; a person " +
      "resizes it in the Team Topology modeler",
  );
});

test("a move of the outer team alone is refused, naming every team to send with it, wherever it stands in the batch", async () => {
  const ALL = ["grp_platform", "team_maps", "team_runtime"];
  const alone = { op: "move", ids: ["grp_platform"], rightOf: "team_pricing" };
  const first = await refusalOf([alone]);
  assert.equal(first.code, "grouping");
  assert.deepEqual(first.details, { op: 0, ids: ALL });
  assert.equal(
    first.message,
    "op 0 (move): grp_platform is drawn around team_maps and team_runtime, and the move would leave them behind; " +
      "name them in the move too, or a person moves them in the Team Topology modeler",
  );
  // sent again with all of them it goes as one
  const whole = await apply([...UNSERVED, { ...alone, ids: ALL }]);
  assert.deepEqual(inside(parsed(whole.text)), KEPT);
  assert.deepEqual(pairOf(parsed(whole.text), "int_runtime_maps"), ["team_runtime", "team_maps"]);
  // a move of all three before it lifts nothing, and an op after it is not blamed
  const later = await refusalOf([...LOOSE, { ...alone, ids: ALL }, { ...alone, rightOf: "team_payments" }]);
  assert.deepEqual([later.code, later.details.op], ["grouping", 2]);
  const blamed = await refusalOf([...LOOSE, alone, { op: "add", kind: "stream-aligned", name: "Loyalty" }]);
  assert.deepEqual([blamed.code, blamed.details.op], ["grouping", 1]);
  // some of the teams inside: the missing one is named
  const some = await refusalOf([{ ...alone, ids: ["grp_platform", "team_maps"] }]);
  assert.match(some.message, /grp_platform is drawn around team_runtime, and the move would leave it behind; name it/);
});

test("many teams inside: a move names the first twelve, a widening the first three, and each counts the rest", async () => {
  const drawing = (n: number): string => {
    const inner = Array.from({ length: n }, (_, i) => ({
      id: `team_i${String(i).padStart(2, "0")}`,
      type: "stream-aligned" as const,
      x: 20 + (i % 5) * 260,
      y: 20 + Math.floor(i / 5) * 110,
    }));
    return topology([
      { id: "team_o", type: "platform", x: 0, y: 0, width: 1400, height: 500 },
      { id: "team_z", type: "stream-aligned", x: 1600, y: -200 },
      ...inner,
    ]);
  };
  const move = await refusalOf([{ op: "move", ids: ["team_o"], rightOf: "team_z" }], drawing(13));
  assert.match(move.message, /^op 0 \(move\): team_o is drawn around team_i00, .*, team_i11 and 1 more, /);
  assert.equal((move.details.ids as string[]).length, 13, "team_o and the twelve");
  const widen = await refusalOf(
    [{ op: "connect", mode: "x-as-a-service", provider: "team_o", consumer: "team_z" }],
    drawing(4),
  );
  assert.match(widen.message, /team_o is drawn around team_i00, team_i01, team_i02 and 1 more, and widening /);
  assert.deepEqual(widen.details.ids, ["team_o", "team_i00", "team_i01", "team_i02"]);
});

test("a move of an outer team with an interaction inside it is refused for the pair first, which it would part", async () => {
  const e = await refusalOf([{ op: "move", ids: ["grp_platform", "int_runtime_maps"], rightOf: "team_pricing" }]);
  assert.equal(e.code, "pair-broken");
  assert.match(e.message, /^op 0 \(move\): the move would part int_runtime_maps from team_runtime and team_maps;/);
});

test("a widening that would push a team drawn around others past the engine's bounds is refused for the grouping", async () => {
  const drawing = (...inner: Parameters<typeof topology>[0]): string =>
    topology([
      { id: "team_c", type: "stream-aligned", x: 600, y: BOUND - 700 },
      { id: "team_p", type: "platform", x: 0, y: BOUND - 500 },
      { id: "team_o", type: "platform", x: 700, y: BOUND - 480, width: 400, height: 440 },
      ...inner,
    ]);
  const widen: Ops = [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_c" }];
  assert.equal((await refusalOf(widen, drawing())).code, "no-room", "one that holds no other");
  const around = drawing({ id: "team_i", type: "platform", x: 720, y: BOUND - 460, width: 200, height: 90 });
  assert.equal((await refusalOf(widen, around)).code, "grouping");
});

test("a move that names a team inside takes it out", async () => {
  const named = await apply([...LOOSE, { op: "move", ids: ["team_maps"], rightOf: "grp_platform" }]);
  assert.deepEqual(inside(parsed(named.text)), ["grp_platform>team_runtime"]);
});

test("no refusal offers to take a team out of the one around it, or to move that one alone", async () => {
  const send = async (ops: Ops, text?: string): Promise<unknown> => (await refusalOf(ops, text)).details.send;
  const connect = (a: string, b: string) => ({ op: "connect", mode: "collaboration", between: [a, b] });
  // the first side a connect tries moves the second team it names
  assert.deepEqual(await send([...LOOSE, connect("team_pricing", "team_maps")]), {
    op: "move",
    ids: ["team_pricing"],
    rightOf: "team_maps",
  });
  assert.deepEqual(await send([...LOOSE, connect("team_pricing", "grp_platform")]), {
    op: "move",
    ids: ["team_pricing"],
    rightOf: "grp_platform",
  });
  // Maps below Onboarding would take Maps out, Onboarding above Maps meets the platform
  const up = [{ op: "connect", mode: "x-as-a-service", provider: "team_maps", consumer: "team_onboarding" }];
  assert.equal(await send(up), undefined);
  // the platform is not widened first and then offered as a move
  const far = topology([
    { id: "team_s", type: "stream-aligned", x: 0, y: 0 },
    { id: "team_p", type: "platform", x: 600, y: 400, width: 300, height: 260 },
    { id: "team_q", type: "platform", x: 640, y: 550, width: 200, height: 90 },
  ]);
  const wider = await refusalOf(
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_s" }],
    far,
  );
  assert.deepEqual([wider.code, wider.details.send], ["grouping", undefined]);
  // Maps and Runtime moved together would both leave the platform, so removing the interaction is the one way named
  const parted = await refusalOf([{ op: "move", ids: ["team_maps"], rightOf: "team_onboarding" }]);
  assert.equal(
    parted.message,
    "op 0 (move): the move would part int_runtime_maps from team_runtime and team_maps; remove int_runtime_maps first",
  );
  const outer = await refusalOf([{ op: "move", ids: ["team_payments"], above: "team_onboarding" }]);
  assert.match(outer.message, /; move team_payments and grp_platform together, or remove int_platform_payments first$/);
  // the platform with its teams is one group, so another side is offered for all three
  assert.deepEqual(
    await send([...LOOSE, { op: "move", ids: ["grp_platform", "team_maps", "team_runtime"], above: "team_pricing" }]),
    { op: "move", ids: ["grp_platform", "team_maps", "team_runtime"], rightOf: "team_pricing" },
  );
  // a move inside the platform finds the platform there: the way out is no side past its edge
  const room = topology([
    { id: "team_p", type: "platform", x: 0, y: 300, width: 900, height: 500 },
    { id: "team_q", type: "platform", x: 40, y: 400, width: 200, height: 90 },
    { id: "team_r", type: "platform", x: 400, y: 400, width: 200, height: 90 },
  ]);
  const beside = await refusalOf([{ op: "move", ids: ["team_r"], rightOf: "team_q" }], room);
  assert.deepEqual([beside.code, beside.details.send], ["no-room", undefined]);
});

test("a platform and its teams keep their edges when they move at two decimals, and the interaction inside its pair", async () => {
  const text = topology(
    [
      { id: "team_a", type: "complicated-subsystem", x: 900, y: 300 },
      { id: "team_p", type: "platform", x: 20, y: 270.72, width: 540, height: 242.54 },
      { id: "team_q", type: "platform", x: 60, y: 423.26, width: 200, height: 90 },
      { id: "team_r", type: "platform", x: 320, y: 423.26, width: 200, height: 90 },
    ],
    [{ id: "int_qr", mode: "collaboration", x: 234, y: 432.26 }],
  );
  assert.deepEqual(pairOf(parsed(text), "int_qr"), ["team_q", "team_r"]);
  const out = await apply([{ op: "move", ids: ["team_p", "team_q", "team_r"], rightOf: "team_a" }], text);
  assert.deepEqual(pairOf(parsed(out.text), "int_qr"), ["team_q", "team_r"]);
  assert.deepEqual(inside(parsed(out.text)), ["team_p>team_q", "team_p>team_r"]);
});

test("removing the platform around them, or one of the two inside, leaves no interaction on a wrong pair", async () => {
  const without = parsed((await apply([{ op: "remove", ids: ["grp_platform"] }])).text);
  assert.deepEqual(pairOf(without, "int_runtime_maps"), ["team_runtime", "team_maps"]);
  assert.equal(pairOf(without, "int_platform_payments"), undefined);
  const one = await apply([{ op: "remove", ids: ["team_maps"] }]);
  assert.deepEqual(
    parsed(one.text).interactions.map((i) => i.id),
    ["int_platform_payments"],
    "the interaction goes with the team",
  );
});
