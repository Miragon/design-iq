/**
 * What the layout modes answer where the held answers (engine-team-topology-held.test.ts)
 * do not reach: more elements in a row than a sweep has slots, a size that is no
 * whole number, ids that sort apart by code unit and by letter, two interactions
 * on one pair, an interaction that would only touch a team, and the rows of
 * platforms that end past the bounds, beside a column or under two; and a new id
 * from one that is an annotation's by its prefix. Run directly, as the other
 * engine-level tests, and like them it imports nothing of designIQ.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SWEEP_TRIES } from "@miragon/modeler-operations";
import { Topology } from "@miragon/team-topologies-schema-model";

import { BOUND } from "../src/team-topology/bounds.ts";
import { boxes, parsed, TOPOLOGY, topology } from "./engine-team-topology-fixtures.ts";

const MANY = SWEEP_TRIES + 10;
const many = Array.from({ length: MANY }, (_, i) => i);

const placeOf = (text: string, id: string): [number, number] => {
  const { x, y } = boxes(text).find((b) => b.id === id)!;
  return [x, y];
};

test("tidy takes a team past a row of more teams than a sweep has slots", async () => {
  // lanes; down runs into team_under, up covers int_up and left int_left, so right is the one way off team_0
  const { text, report } = await TOPOLOGY.layout(
    topology(
      [
        ...many.map((i) => ({ id: `team_${i}`, type: "stream-aligned" as const, x: i * 290, y: i })),
        { id: "team_new", type: "stream-aligned", x: -20, y: MANY + 1 },
        ...[0, 1, 2].map((i) => ({
          id: `team_lane${i}`,
          type: "stream-aligned" as const,
          x: -5000,
          y: 3000 + 200 * i,
        })),
        { id: "team_under", type: "enabling", x: -20, y: 100 + MANY },
      ],
      [
        { id: "int_up", mode: "collaboration", x: -20, y: -110 },
        { id: "int_left", mode: "collaboration", x: -200, y: MANY },
      ],
    ),
    "tidy",
  );
  assert.deepEqual(report.format, ["moved team_new right, off its overlap with team_0"]);
  assert.deepEqual(placeOf(text, "team_new"), [(MANY - 1) * 290 + 240 + 60, MANY + 1]);
});

test("redraw puts more elements in a row than a sweep has slots: each starts beside the one before", async () => {
  const beside = (type: "platform" | "enabling" | "complicated-subsystem") =>
    many.map((i) => ({ id: `${type}_${i}`, type, x: 5000 + 500 * i, y: 5000 }));
  const teams = topology([
    { id: "team_a", type: "stream-aligned", x: 0, y: 0 },
    ...beside("platform"),
    ...beside("enabling"),
    ...beside("complicated-subsystem"),
  ]);
  const size = { width: 520, height: 64 };
  const flows = many.map((i) => ({ id: `flow_${i}`, label: "Flow", position: { x: 0, y: -100 * i }, size }));
  const { text } = await TOPOLOGY.layout(Topology.of({ ...parsed(teams), flows }).text(), "redraw");
  const last = MANY - 1;
  assert.deepEqual(placeOf(text, `platform_${last}`), [last * (380 + 80), 96 + 54]);
  assert.deepEqual(placeOf(text, `enabling_${last}`), [-MANY * (120 + 60), -52]);
  assert.deepEqual(placeOf(text, `complicated-subsystem_${last}`), [240 + 60 + last * (170 + 60), -27]);
  assert.deepEqual(placeOf(text, `flow_${last}`), [-MANY * (120 + 60), -52 - MANY * (64 + 54)]);
});

test("redraw leaves a note where no slot below it is free within a sweep", async () => {
  const doc = parsed(topology([{ id: "team_a", type: "stream-aligned", x: 0, y: 0 }]));
  const size = { width: 200, height: 64 };
  const annotations = many.map((i) => ({ id: `ann_${100 + i}`, text: "Note", position: { x: 0, y: 40 }, size }));
  const { text, report } = await TOPOLOGY.layout(Topology.of({ ...doc, annotations }).text(), "redraw");
  assert.equal(report.format?.length, SWEEP_TRIES - 1);
  assert.deepEqual(placeOf(text, "ann_100"), [0, 96 + 40]);
  assert.deepEqual(placeOf(text, `ann_${100 + SWEEP_TRIES - 1}`), [0, 40]);
});

test("tidy rounds the finished place of a team whose width is no whole number", async () => {
  const { text, report } = await TOPOLOGY.layout(
    topology([
      { id: "team_a", type: "stream-aligned", x: 0, y: 0, height: 400 },
      { id: "team_b", type: "enabling", x: 5, y: 150, width: 100.5, height: 300 },
    ]),
    "tidy",
  );
  assert.deepEqual(report.format, ["moved team_b left, off its overlap with team_a"]);
  assert.deepEqual(placeOf(text, "team_b"), [-160, 150]);
});

test("tidy moves no team where its interaction would only touch one of its two", async () => {
  // up is the shortest way, and leaves a gap of 77: a glyph 78 high, in whole units, then ends where team_t does
  const { report } = await TOPOLOGY.layout(
    topology(
      [
        { id: "team_s", type: "enabling", x: -100, y: 99, width: 200 },
        { id: "team_t", type: "stream-aligned", x: 0, y: 0, width: 400, height: 100 },
        { id: "team_p", type: "platform", x: 200, y: 122, width: 200 },
      ],
      [{ id: "int_tp", mode: "x-as-a-service", x: 256, y: 72 }],
    ),
    "tidy",
  );
  assert.deepEqual(report.format, ["moved team_t right, off its overlap with team_s"]);
});

test("the lines go by code unit, an upper-case letter before a lower-case one", async () => {
  const { report } = await TOPOLOGY.layout(
    topology(
      [
        { id: "team_a", type: "stream-aligned", x: 0, y: 0 },
        { id: "team_b", type: "stream-aligned", x: 320, y: 0 },
        { id: "team_p", type: "platform", x: 0, y: 150, width: 560 },
      ],
      [
        { id: "int_a", mode: "x-as-a-service", x: 70, y: 84 },
        { id: "int_B", mode: "x-as-a-service", x: 390, y: 84 },
      ],
    ),
    "repair",
  );
  assert.deepEqual(report.format, ["re-seated int_B on team_b and team_p", "re-seated int_a on team_a and team_p"]);
});

/** two platforms below team_c, which a redraw puts side by side, the second out of its reach */
const twoPlatforms = (lanes: boolean): string =>
  topology(
    [
      ...(lanes ? [{ id: "team_lane", type: "stream-aligned" as const, x: 400, y: -200 }] : []),
      { id: "team_c", type: "stream-aligned", x: 400, y: 0 },
      { id: "team_a", type: "platform", x: 100, y: 150 },
      { id: "team_b", type: "platform", x: 500, y: 150 },
    ],
    [
      { id: "int_a", mode: "x-as-a-service", x: 396, y: 84 },
      { id: "int_z", mode: "x-as-a-service", x: 526, y: 84 },
      { id: "int_b", mode: "x-as-a-service", x: 536, y: 84 },
    ],
  );

test("redraw names the first of two interactions by id on a pair it cannot seat", async () => {
  // the file has int_z first, which the schema model's own text never does
  const doc = parsed(twoPlatforms(false));
  const text = JSON.stringify({ ...doc, interactions: doc.interactions.toReversed() });
  const { code, message } = await TOPOLOGY.refusal(text, { kind: "layout", mode: "redraw" });
  assert.equal(code, "pair-broken");
  assert.match(message, /^redraw cannot seat int_b on team_c and team_b: team_a lies below team_c in the row /);
});

test("redraw widens no platform in lanes: its refusal is that of the drawing at every team's size", async () => {
  const { code, message } = await TOPOLOGY.refusal(twoPlatforms(true), { kind: "layout", mode: "redraw" });
  assert.equal(code, "pair-broken");
  assert.match(message, /^redraw cannot seat int_b on team_c and team_b in the lanes it draws; so would int_z; /);
});

test("redraw is not drawn again where the first drawing ends past the bounds", async () => {
  const x = BOUND - 1000;
  const { code, message } = await TOPOLOGY.refusal(
    topology(
      [
        { id: "team_s", type: "stream-aligned", x, y: 0 },
        { id: "team_a", type: "platform", x: x - 1000, y: 150 },
        { id: "team_b", type: "platform", x: x - 500, y: 150 },
        { id: "team_c", type: "platform", x, y: 150 },
      ],
      [{ id: "int_sc", mode: "x-as-a-service", x: x + 76, y: 84 }],
    ),
    { kind: "layout", mode: "redraw" },
  );
  // a second drawing has team_c, which serves the column, first in the row, and no room for team_b
  assert.equal(code, "no-room");
  assert.match(message, /^redraw finds no room for team_c within /);
});

/** a column over the platform at the left, with columns right of it that team_r serves */
const besideColumns = (
  columns: { id: string; x: number; width?: number; height?: number }[],
  served: { id: string; x: number; y: number }[],
  platforms: { id: string; x: number; y: number; width: number }[],
): string =>
  topology(
    [
      { id: "team_c1", type: "stream-aligned", x: 0, y: 0 },
      ...columns.map((c) => ({ ...c, type: "stream-aligned" as const, y: 0 })),
      ...platforms.map((p) => ({ ...p, type: "platform" as const })),
    ],
    served.map((i) => ({ ...i, mode: "x-as-a-service" as const })),
  );

test("redraw names no platform as below a column it only touches", async () => {
  // team_l, drawn from 0 to 320, ends where team_c2 begins, and team_r begins where that ends
  const text = besideColumns(
    [{ id: "team_c2", x: 320, width: 80 }],
    [
      { id: "int_l", x: 76, y: 84 },
      { id: "int_r", x: 316, y: 84 },
    ],
    [
      { id: "team_l", x: -20, y: 150, width: 320 },
      { id: "team_r", x: 320, y: 150, width: 300 },
    ],
  );
  const { code, message } = await TOPOLOGY.refusal(text, { kind: "layout", mode: "redraw" });
  assert.equal(code, "pair-broken");
  assert.match(message, /: the platforms before team_r in its row leave it no room below team_c2; /);
});

test("redraw widens a platform only where that seats it below every column it widens for", async () => {
  // wide enough for both, team_r seats int_3 below the tall column and not int_2, whose gap is wider than it
  const text = besideColumns(
    [
      { id: "team_c2", x: 320 },
      { id: "team_c3", x: 640, height: 150 },
    ],
    [
      { id: "int_2", x: 436, y: 111 },
      { id: "int_3", x: 626, y: 138 },
    ],
    [{ id: "team_r", x: 400, y: 204, width: 300 }],
  );
  const { code, message } = await TOPOLOGY.refusal(text, { kind: "layout", mode: "redraw" });
  assert.equal(code, "pair-broken");
  assert.match(message, /^redraw cannot seat int_2 on team_c2 and team_r in the columns it draws; so would int_3; /);
});

test("a new annotation's id leaves out the prefix of the id it notes, an annotation's too", async () => {
  const text = topology([{ id: "ann_a", type: "stream-aligned", x: 0, y: 0 }]);
  const out = await TOPOLOGY.apply(text, [{ op: "add", kind: "annotation", text: "Note", on: "ann_a" }]);
  assert.deepEqual(
    parsed(out.text).annotations.map((a) => a.id),
    ["ann_a_2"],
  );
});
