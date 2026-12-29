/**
 * Team Topology's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped topologies,
 * a new one, files of older versions, interactions on, beside and between teams, teams drawn around
 * others, and files that are wrong in every field, type and id. The reading is designIQ's own still
 * (extract.ts, derive.ts, team-topology.ts): these goldens are its answers from before it moves into
 * classes and to the suite, so neither step can change a byte unnoticed. extract-characterization
 * and derive-view pin parts of them, team-topology.test.ts the rule of the ends on its own, and the
 * validator's team-topology-findings.test.ts the findings. The view names neither `between` nor
 * `provider`, so what the ends are shows in the graphs alone. A text without a graph throws through
 * the dispatch. The last test holds what the reading brings along: designIQ's web client (in lazy
 * chunks) and the published MCP server load both modules.
 *
 * One golden per case and output in test/fixtures/dispatch-out/team-topology/, `<case>.graph.json`
 * and `<case>.view.json`, written as JSON.stringify(x, null, 2) and a line break:
 * DESIGNIQ_READING_OUT=write rewrites them. They carry no notation extension, and prettier leaves
 * them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";
import { loadedBy } from "./loaded-by.ts";

const shipped = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** a topology's text, by its parts */
const topology = (title: unknown, parts: object = {}): string =>
  JSON.stringify({ version: 3, title, nodes: [], interactions: [], flows: [], annotations: [], ...parts });

const box = (x: number, y: number, width: number, height: number): object => ({
  position: { x, y },
  size: { width, height },
});

/** a team, an interaction, a flow and an annotation the schema takes, but for what `fields` says */
const team = (id: unknown, place: object, fields: object = {}): object => ({
  id,
  type: "stream-aligned",
  label: `Team ${JSON.stringify(id)}`,
  ...place,
  ...fields,
});
const interaction = (id: unknown, place: object, fields: object = {}): object => ({
  id,
  mode: "collaboration",
  ...place,
  ...fields,
});
const flow = (id: unknown, fields: object = {}): object => ({
  id,
  label: `Flow ${id}`,
  ...box(0, 900, 600, 60),
  ...fields,
});
const annotation = (id: unknown, fields: object = {}): object => ({
  id,
  text: `Note ${id}`,
  ...box(0, 800, 160, 40),
  ...fields,
});

const SERVICE = { mode: "x-as-a-service" };

/** 170 characters: past the cut of an outline's line */
const LONG = "a very long text ".repeat(10);

/** two teams above two others */
const ROWS = [
  team("a", box(0, 0, 100, 50)),
  team("b", box(200, 0, 100, 50)),
  team("c", box(0, 100, 100, 50), { type: "platform" }),
  team("d", box(200, 100, 100, 50), { type: "platform" }),
];

/** a platform drawn around two of its teams side by side, below a lane */
const GROUPING = [
  team("lane", box(0, 0, 600, 100)),
  team("grp", box(0, 150, 600, 260), { type: "platform" }),
  team("runtime", box(40, 300, 240, 90), { type: "platform" }),
  team("maps", box(320, 300, 240, 90), { type: "platform" }),
];

/** what lies on, in and beside the platform of GROUPING */
const ON_GROUPING = [
  interaction("inside", box(260, 320, 80, 40)),
  interaction("on_its_edge", box(260, 90, 80, 80), SERVICE),
  interaction("over_its_edge", box(100, 90, 80, 220), SERVICE),
  interaction("on_it_and_one_inside", box(20, 330, 40, 40)),
  interaction("in_its_gap", box(290, 330, 20, 20)),
  interaction("on_the_lane_and_two_inside", box(100, 90, 300, 220)),
  interaction("above_it", box(280, 110, 40, 20), SERVICE),
  interaction("below_it", box(280, 450, 40, 20)),
];

interface Placed {
  readonly position: { readonly x: number; readonly y: number };
}

/** each arrangement apart from the others on both axes, so that no team of one is near an interaction of another */
const apart = (arrangements: readonly (readonly object[])[]): object[] =>
  arrangements.flatMap((shapes, n) =>
    shapes.map((shape) => {
      const { x, y } = (shape as Placed).position;
      return { ...shape, position: { x: x + n * 5000, y: y + n * 5000 } };
    }),
  );

/** the arrangements, their teams and their interactions, as one topology */
const arranged = (title: string, arrangements: Readonly<Record<string, readonly [object[], object[]]>>): string => {
  const all = Object.values(arrangements);
  return topology(title, { nodes: apart(all.map(([teams]) => teams)), interactions: apart(all.map(([, on]) => on)) });
};

/** 20 teams side by side over one platform; at the 4th column a second team, at the 6th one further up, at the 8th one in the platform */
const COLUMNS = [
  team("platform", box(0, 200, 4000, 100), { type: "platform" }),
  ...Array.from({ length: 20 }, (_, n) => team(`c_${n + 1}`, box(n * 200, 0, 100, 50))),
  team("c_4_beside", box(700, 0, 60, 50)),
  team("c_6_above", box(1000, -200, 100, 50)),
  team("in_platform", box(1400, 200, 100, 50)),
];
const ON_COLUMNS = [
  interaction("in_1", box(40, 100, 20, 20), SERVICE),
  interaction("in_4_and_beside", box(680, 100, 40, 20), SERVICE),
  interaction("in_6", box(1040, 100, 20, 20), SERVICE),
  interaction("in_8_over_two", box(1440, 100, 20, 20), SERVICE),
  interaction("on_10", box(1840, 40, 20, 170), SERVICE),
  interaction("in_20_at_its_edges", box(3840, 50, 20, 150), SERVICE),
  interaction("between_columns", box(140, 100, 20, 20), SERVICE),
];

interface Sized extends Placed {
  readonly size: { readonly width: number; readonly height: number };
}

/** a shape with its axes swapped */
const turned = (shape: object): object => {
  const { position, size } = shape as Sized;
  return { ...shape, ...box(position.y, position.x, size.height, size.width) };
};

/**
 * two teams side by side and an interaction on both, which meets four others: they end where it starts or start
 * where it ends. Three more in the row are far off: with them fewer teams lie near the interaction from left to
 * right than from top to bottom, and with the axes swapped it is the other way round, so both searches run.
 */
const MET = [
  team("above", box(90, -20, 30, 30)),
  team("right", box(110, 0, 100, 50)),
  team("left", box(0, 0, 100, 50)),
  team("below", box(90, 40, 30, 30)),
  team("ends_at_it", box(70, 5, 20, 40)),
  team("starts_at_it", box(120, 5, 20, 40)),
  ...[1000, 1200, 1400].map((x) => team(`far_${x}`, box(x, 15, 20, 20))),
];
const ON_MET = [interaction("service", box(90, 10, 30, 30), SERVICE)];

/** a team that starts above a smaller one and has its centre below that one's; the smaller one reaches out of it */
const LARGE_AND_SMALL = [team("ls_large", box(0, 0, 100, 200)), team("ls_small", box(-20, 10, 100, 50))];
/** a team that ends below a smaller one and has its centre above that one's */
const LARGE_AND_MIDDLE = [team("lm_small", box(-20, 35, 100, 50)), team("lm_large", box(0, 0, 100, 100))];

/** two teams above each other on one edge */
const TOUCHING = [team("to_lower", box(0, 50, 100, 50)), team("to_upper", box(0, 0, 100, 50))];

/** two teams above each other, and two between them, left and right of x 40 to 60 */
const PASSED = [
  team("pa_right", box(60, 70, 50, 20)),
  team("pa_left", box(0, 130, 40, 20)),
  team("pa_lower", box(0, 200, 100, 50)),
  team("pa_upper", box(0, 0, 100, 50)),
];

/** `count` teams under one interaction: all but the last two drawn around those two and around each other */
const crowd = (name: string, count: number): [object[], object[]] => [
  [
    ...Array.from({ length: count - 2 }, (_, n) =>
      team(`${name}_around_${n}`, box(n, n, 400 - 2 * n, 400 - 2 * n), { type: "platform" }),
    ),
    team(`${name}_left`, box(100, 100, 80, 80)),
    team(`${name}_right`, box(200, 100, 80, 80)),
  ],
  [interaction(name, box(170, 120, 40, 40))],
];

/** the topologies, by case name */
const CASES: Readonly<Record<string, string>> = {
  sample: shipped("fixtures/sample.tt"),
  // three interactions in the gaps between the teams, on none
  corridor: shipped("fixtures/team-topology.corridor.tt"),
  // the validator's fixture, the corridor's three interactions seated
  "content-repo": shipped("../../validator/test/fixtures/content-repo/landscape/team-topology.tt"),
  empty: topology("New team topology"),
  // JSON, and no document: every field is missing
  object: "{}",
  array: "[]",
  string: '"text"',
  number: "42",
  false: "false",
  // every field is null, or of another type than a list
  nulls: JSON.stringify({
    version: null,
    title: null,
    nodes: null,
    interactions: null,
    flows: null,
    annotations: null,
  }),
  "no-lists": topology({ text: "Lists" }, { nodes: { id: "a" }, interactions: "x", flows: 4, annotations: true }),
  // a title of white space is one, an empty one is none
  "title-blank": topology(" \n\t", { nodes: [team("a", box(0, 0, 100, 50))] }),
  "title-empty": topology("", { flows: [flow("one")], annotations: [annotation("n_one")] }),
  // version 1 drew an interaction as an edge: one that lacks its position or its size is dropped, and what
  // follows it keeps its ends
  "version-1": JSON.stringify({
    version: 1,
    showFlowOfChange: true,
    nodes: ROWS,
    interactions: [
      { id: "edge", mode: "collaboration", source: "a", target: "b" },
      null,
      interaction("on_a_and_c", box(40, 40, 20, 70), SERVICE),
      { id: "no_size", mode: "collaboration", position: { x: 40, y: 40 } },
      { id: "no_position", mode: "collaboration", size: { width: 20, height: 70 } },
      { id: "null_geometry", mode: "collaboration", position: null, size: null },
      interaction("on_c_and_d", box(90, 110, 120, 20)),
    ],
    annotations: [
      annotation("on_dropped", { attachedTo: "edge" }),
      annotation("on_kept", { attachedTo: "on_a_and_c" }),
      annotation("on_null_geometry", { attachedTo: "null_geometry" }),
    ],
  }),
  // only the number 1 marks the edge format: these keep the interactions it would drop
  ...Object.fromEntries(
    Object.entries({ "version-2": 2, "version-text": "1", "version-missing": undefined, "version-newer": 4 }).map(
      ([name, version]) => [
        name,
        JSON.stringify({
          version,
          title: "Placed",
          nodes: ROWS,
          interactions: [
            { id: "edge", mode: "collaboration", source: "a", target: "b", label: "an edge" },
            interaction("on_a_and_b", box(90, 10, 120, 20), SERVICE),
            interaction("on_b_and_d", box(240, 40, 20, 70), SERVICE),
          ],
          flows: [flow("one"), flow("two")],
        }),
      ],
    ),
  ),
  grouping: topology("Drawn around two", { nodes: GROUPING, interactions: ON_GROUPING }),
  // boxes in boxes, the inner ones first in the file: one around all, one around the two teams, and a team on
  // the platform's edge
  "grouping-nested": topology("Drawn around in turn", {
    nodes: [
      team("on_the_edge", box(560, 200, 100, 60)),
      ...[...GROUPING].reverse(),
      team("sub", box(20, 280, 560, 120), { type: "platform" }),
      team("org", box(-50, -50, 800, 500), { type: "platform" }),
    ],
    interactions: [...ON_GROUPING, interaction("on_the_team_on_the_edge", box(600, 220, 20, 20))],
  }),
  // a team that meets the edges of the platform around it: each of them once, beside a team outside
  "grouping-flush": arranged("Drawn around closely", {
    "as wide": [
      [
        team("wi_platform", box(0, 0, 100, 200), { type: "platform" }),
        team("wi_inside", box(0, 0, 100, 80)),
        team("wi_outside", box(110, 0, 100, 80)),
      ],
      [interaction("wi_talk", box(90, 20, 30, 20))],
    ],
    "as high": [
      [
        team("hi_platform", box(0, 0, 200, 100), { type: "platform" }),
        team("hi_inside", box(100, 0, 100, 100)),
        team("hi_outside", box(210, 0, 100, 100)),
      ],
      [interaction("hi_talk", box(190, 20, 30, 20))],
    ],
    // in the gap above a platform, over its team at the same edge: two teams are the nearest
    "at its edge": [
      [
        team("at_lane", box(0, 0, 200, 50)),
        team("at_platform", box(0, 100, 200, 100), { type: "platform" }),
        team("at_inside", box(20, 100, 60, 60)),
      ],
      [interaction("at_gap_over_it", box(40, 60, 20, 20)), interaction("at_gap_beside_it", box(120, 60, 20, 20))],
    ],
  }),
  // the ends of a seated interaction and which of the two comes first, the file's order against it wherever the
  // place decides
  seated: arranged("Seated", {
    stacked: [
      [team("st_lower", box(0, 100, 100, 50)), team("st_upper", box(20, 0, 100, 50))],
      [interaction("st_service", box(40, 40, 20, 70), SERVICE), interaction("st_talk", box(70, 40, 20, 70))],
    ],
    "side by side": [
      [team("si_right", box(200, 20, 100, 50)), team("si_left", box(0, 0, 100, 50))],
      [interaction("si_service", box(90, 25, 120, 20), SERVICE)],
    ],
    // edges that touch are a gap of no width
    touching: [
      [team("to_right", box(100, 0, 100, 50)), team("to_left", box(0, 0, 100, 50))],
      [interaction("to_talk", box(90, 10, 20, 20), SERVICE)],
    ],
    // on corners: further apart one above the other, further apart side by side, and as far on both axes
    corners: [
      [team("co_lower", box(0, 100, 100, 50)), team("co_upper", box(110, 0, 100, 50))],
      [interaction("co_service", box(90, 40, 30, 70), SERVICE)],
    ],
    "corners apart": [
      [team("ca_right", box(200, 0, 100, 50)), team("ca_left", box(0, 60, 100, 50))],
      [interaction("ca_service", box(90, 40, 120, 30), SERVICE)],
    ],
    "corners even": [
      [team("ce_lower", box(0, 80, 100, 50)), team("ce_upper", box(130, 0, 100, 50))],
      [interaction("ce_service", box(90, 40, 50, 50), SERVICE)],
    ],
    // extents that only touch across the gap
    "corner on an edge": [
      [team("ed_lower", box(0, 80, 100, 50)), team("ed_upper", box(100, 0, 100, 50))],
      [interaction("ed_service", box(90, 40, 20, 50), SERVICE)],
    ],
    // teams that overlap each other: by the axis they overlap less on
    "over each other": [
      [team("ov_lower", box(10, 40, 100, 50)), team("ov_upper", box(0, 0, 100, 50))],
      [interaction("ov_service", box(40, 30, 20, 30), SERVICE)],
    ],
    "beside each other": [
      [team("be_right", box(90, 10, 100, 50)), team("be_left", box(0, 0, 100, 50))],
      [interaction("be_service", box(80, 20, 30, 20), SERVICE)],
    ],
    // centres on one line: the other axis decides, and where both are the same the file's order
    "stacked, one height": [
      [team("oh_right", box(20, 0, 100, 10)), team("oh_left", box(0, 0, 100, 10))],
      [interaction("oh_service", box(50, 2, 20, 6), SERVICE)],
    ],
    "side by side, one width": [
      [team("ow_lower", box(0, 20, 10, 100)), team("ow_upper", box(0, 0, 10, 100))],
      [interaction("ow_service", box(2, 50, 6, 20), SERVICE)],
    ],
    twins: [
      [team("tw_first", box(0, 0, 100, 50)), team("tw_second", box(0, 0, 100, 50))],
      [interaction("tw_service", box(40, 20, 20, 20), SERVICE)],
    ],
    // teams of two sizes that overlap each other: their centres say which comes first, not their upper edges
    "centres against upper edges": [LARGE_AND_SMALL, [interaction("ls_service", box(30, 30, 20, 20), SERVICE)]],
    "centres against left edges": [
      LARGE_AND_SMALL.map(turned),
      [turned(interaction("ls_service_turned", box(30, 30, 20, 20), SERVICE))],
    ],
    // and not their lower ones
    "centres against lower edges": [LARGE_AND_MIDDLE, [interaction("lm_service", box(30, 50, 20, 20), SERVICE)]],
    "centres against right edges": [
      LARGE_AND_MIDDLE.map(turned),
      [turned(interaction("lm_service_turned", box(30, 50, 20, 20), SERVICE))],
    ],
    // parts of a unit count: half a one further apart side by side, and a quarter of one on the upper team
    "half a unit": [
      [team("hu_lower", box(0, 80, 100, 50)), team("hu_upper", box(130.5, 0, 100, 50))],
      [interaction("hu_service", box(90, 40, 50, 50), SERVICE)],
    ],
    "a quarter of one": [
      [team("qu_upper", box(0, 0, 100, 50)), team("qu_lower", box(0, 100, 100, 50))],
      [interaction("qu_on_the_upper", box(40, 49.75, 20, 20), SERVICE)],
    ],
    // no area, and still on both teams
    point: [
      [team("po_right", box(50, 0, 100, 50)), team("po_left", box(0, 10, 100, 50))],
      [interaction("po_talk", box(75, 25, 0, 0))],
    ],
    // a team of no area under an interaction is one of its two, one on the interaction's edge is not
    "no area": [
      [team("na_dot", box(30, 30, 0, 0)), team("na_edge", box(20, 30, 0, 0)), team("na_big", box(35, 0, 100, 100))],
      [interaction("na_talk", box(20, 20, 20, 20), SERVICE)],
    ],
  }),
  // an interaction on no team: the nearest team on each side of it, within its own extent
  gaps: arranged("Gaps", {
    stacked: [
      [
        team("st_lower", box(0, 200, 100, 50)),
        team("st_far", box(0, -200, 100, 50)),
        team("st_upper", box(0, 0, 100, 50)),
      ],
      [interaction("st_gap", box(40, 100, 20, 20), SERVICE)],
    ],
    "side by side": [
      [
        team("si_right", box(200, 0, 100, 50)),
        team("si_far", box(400, 0, 100, 50)),
        team("si_left", box(0, 0, 100, 50)),
      ],
      [interaction("si_gap", box(140, 20, 20, 20), SERVICE)],
    ],
    // the interaction's edges on the teams' own: on neither team
    fitting: [
      [team("fi_upper", box(0, 0, 100, 50)), team("fi_lower", box(0, 80, 100, 50))],
      [interaction("fi_gap", box(40, 50, 20, 30), SERVICE)],
    ],
    // teams that touch, and an interaction of no height on their common edge: a gap of no width
    "of no width": [TOUCHING, [interaction("to_gap", box(40, 50, 20, 0), SERVICE)]],
    "of no width, turned": [TOUCHING.map(turned), [turned(interaction("to_gap_turned", box(40, 50, 20, 0), SERVICE))]],
    // two teams that share no extent, both within the interaction's
    "across corners": [
      [team("ac_upper", box(100, 0, 100, 50)), team("ac_lower", box(0, 100, 100, 50))],
      [interaction("ac_gap", box(80, 60, 40, 20), SERVICE)],
    ],
    // nearer teams that only meet the interaction's extent
    "past others": [PASSED, [interaction("pa_gap", box(40, 100, 20, 20), SERVICE)]],
    "past others, turned": [PASSED.map(turned), [turned(interaction("pa_gap_turned", box(40, 100, 20, 20), SERVICE))]],
    // in a gap on both axes: the narrower one, once the upper and lower teams' and once the left and right ones'
    "narrower stacked": [
      [
        team("ns_left", box(-300, 40, 100, 50)),
        team("ns_right", box(300, 40, 100, 50)),
        team("ns_lower", box(0, 100, 100, 50)),
        team("ns_upper", box(0, 0, 100, 50)),
      ],
      [interaction("ns_gap", box(40, 60, 20, 20), SERVICE)],
    ],
    "narrower side by side": [
      [
        team("nw_upper", box(100, -300, 100, 50)),
        team("nw_lower", box(100, 300, 100, 50)),
        team("nw_right", box(180, 0, 100, 50)),
        team("nw_left", box(0, 0, 100, 50)),
      ],
      [interaction("nw_gap", box(130, 20, 20, 20), SERVICE)],
    ],
    // no pair: two gaps of one width, two teams at one edge, a team on one side alone
    "as wide": [
      [
        team("aw_upper", box(0, -100, 300, 100)),
        team("aw_lower", box(0, 100, 300, 100)),
        team("aw_left", box(0, 0, 100, 100)),
        team("aw_right", box(200, 0, 100, 100)),
      ],
      [interaction("aw_gap", box(140, 40, 20, 20))],
    ],
    "two at the edge": [
      [team("tt_one", box(0, 0, 50, 50)), team("tt_two", box(50, 10, 50, 40)), team("tt_lower", box(0, 100, 100, 50))],
      [interaction("tt_gap", box(40, 60, 20, 20))],
    ],
    "one side": [[team("on_upper", box(0, 0, 100, 50))], [interaction("on_gap", box(40, 60, 20, 20))]],
  }),
  // so many teams at one edge that the nearest is not found by walking out from the interaction: columns over one
  // platform, and the same turned into lanes beside one
  columns: topology("Columns", { nodes: COLUMNS, interactions: ON_COLUMNS }),
  lanes: topology("Lanes", { nodes: COLUMNS.map(turned), interactions: ON_COLUMNS.map(turned) }),
  met: topology("Met by others", { nodes: MET, interactions: ON_MET }),
  "met-turned": topology("Met by others, turned", { nodes: MET.map(turned), interactions: ON_MET.map(turned) }),
  // two teams alone, and an interaction that fills the gap between them
  fitting: topology("Fitting", {
    nodes: [team("upper", box(0, 0, 100, 50)), team("lower", box(0, 80, 100, 50))],
    interactions: [interaction("fills", box(40, 50, 20, 30), SERVICE)],
  }),
  // up to 16 teams under an interaction a team drawn around another is left out, over that none is
  crowd: arranged("Crowd", {
    sixteen: crowd("sixteen", 16),
    seventeen: crowd("seventeen", 17),
    // teams side by side: one, three
    one: [[team("one", box(0, 0, 100, 50))], [interaction("on_one", box(40, 20, 20, 20))]],
    three: [
      [team("t1", box(0, 0, 50, 50)), team("t2", box(60, 0, 50, 50)), team("t3", box(120, 0, 50, 50))],
      [interaction("on_three", box(40, 20, 90, 20), SERVICE)],
    ],
  }),
  // every field is wrong in some way: missing, null, empty, or of another type
  lenient: JSON.stringify({
    version: "3",
    title: 7,
    nodes: [
      { type: "platform", label: "No id", ...box(0, 0, 100, 50) },
      team(null, box(0, 0, 100, 50)),
      team("t_label_null", box(0, 0, 9, 9), { label: null }),
      team("t_label_null_and_name", box(0, 0, 9, 9), { label: null, name: "The name" }),
      team("t_label_empty_and_name", box(0, 0, 9, 9), { label: "", name: "Not the label" }),
      team("t_label_and_name", box(0, 0, 9, 9), { label: "The label", name: "Not the label" }),
      team("t_label_number", box(0, 0, 9, 9), { label: 12 }),
      team("t_label_false", box(0, 0, 9, 9), { label: false }),
      team("t_label_object", box(0, 0, 9, 9), { label: { text: "an object" } }),
      team("t_label_list", box(0, 0, 9, 9), { label: ["a list"] }),
      team("t_description_empty", box(0, 0, 9, 9), { description: "" }),
      team("t_description_null", box(0, 0, 9, 9), { description: null }),
      team("t_description_zero", box(0, 0, 9, 9), { description: 0 }),
      team("t_description_blank", box(0, 0, 9, 9), { description: " " }),
      team("t_description_number", box(0, 0, 9, 9), { description: 5 }),
      team("t_description_object", box(0, 0, 9, 9), { description: { text: "an object" } }),
      { id: "t_name", name: "Only a name" },
      { id: "t_bare" },
      {},
      "a team that is a text",
      4,
      true,
      ["a list"],
      team("a", box(1000, 0, 100, 50)),
      team("b", box(1000, 100, 100, 50), { type: "platform" }),
      // no boxes: an interaction is on none of these
      team("t_x_text", { position: { x: "1000", y: 100 }, size: { width: 100, height: 50 } }),
      team("t_width_missing", { position: { x: 1000, y: 100 }, size: { height: 50 } }),
      team("t_height_negative", box(1000, 100, 100, -50)),
      team("t_width_negative", box(1100, 100, -100, 50)),
      team("t_position_list", { position: [1000, 100], size: { width: 100, height: 50 } }),
      team("t_size_text", { position: { x: 1000, y: 100 }, size: "100x50" }),
      team("t_size_null", { position: { x: 1000, y: 100 }, size: null }),
      { ...team("t_flat", {}), x: 1000, y: 100, width: 100, height: 50 },
    ],
    interactions: [
      null,
      "an interaction that is a text",
      interaction("i_ok", box(1040, 40, 20, 70), SERVICE),
      4,
      true,
      ["a list"],
      {},
      interaction("i_label", box(1040, 40, 20, 70), {
        label: "Its label",
        name: "Not the label",
        description: "Not read",
      }),
      interaction("i_label_null", box(1040, 40, 20, 70), { label: null, name: "Not the label" }),
      interaction("i_label_empty", box(1040, 40, 20, 70), { label: "" }),
      interaction("i_label_number", box(1040, 40, 20, 70), { label: 12 }),
      interaction("i_label_object", box(1040, 40, 20, 70), { label: { text: "an object" } }),
      { id: "i_mode_missing", ...box(1040, 40, 20, 70) },
      interaction("i_mode_null", box(1040, 40, 20, 70), { mode: null }),
      interaction("i_mode_empty", box(1040, 40, 20, 70), { mode: "" }),
      interaction("i_mode_number", box(1040, 40, 20, 70), { mode: 3 }),
      interaction("i_mode_list", box(1040, 40, 20, 70), { mode: ["x-as-a-service"] }),
      { mode: "x-as-a-service", label: "No id", ...box(1040, 40, 20, 70) },
      interaction(null, box(1040, 40, 20, 70)),
      interaction(12, box(1040, 40, 20, 70), SERVICE),
      interaction("i_x_text", { position: { x: "1040", y: 40 }, size: { width: 20, height: 70 } }),
      interaction("i_height_negative", box(1040, 110, 20, -70)),
      interaction("i_no_place", {}),
    ],
    flows: [
      flow("f_ok"),
      null,
      "a flow that is a text",
      4,
      ["a list"],
      {},
      flow("f_label_null", { label: null }),
      flow("f_label_empty", { label: "" }),
      flow("f_label_blank", { label: " " }),
      flow("f_label_number", { label: 12 }),
      flow("f_label_list", { label: ["a list"] }),
      { id: "f_name", name: "Not the label" },
      flow(12),
      flow(null, { label: "The id null" }),
    ],
    annotations: [
      annotation("n_ok"),
      null,
      "an annotation that is a text",
      4,
      ["a list"],
      {},
      annotation("n_text_null", { text: null }),
      annotation("n_text_empty", { text: "" }),
      annotation("n_text_blank", { text: " " }),
      annotation("n_text_number", { text: 12 }),
      annotation("n_text_object", { text: { text: "an object" } }),
      { id: "n_label", label: "Not the text" },
      annotation(12),
    ],
  }),
  // what an annotation is attached to: kept when it names a team, an interaction or a flow, and by a text alone
  attached: topology("Attached", {
    nodes: [team("a", box(0, 0, 100, 50)), team(7, box(0, 100, 100, 50)), team("", box(200, 0, 100, 50)), {}],
    interactions: [interaction("talk", box(40, 40, 20, 70))],
    flows: [flow("f_main")],
    annotations: [
      annotation("free"),
      annotation("on_team", { attachedTo: "a" }),
      annotation("on_interaction", { attachedTo: "talk" }),
      annotation("on_flow", { attachedTo: "f_main" }),
      annotation("on_annotation", { attachedTo: "free" }),
      annotation("on_itself", { attachedTo: "on_itself" }),
      annotation("on_nothing", { attachedTo: "gone" }),
      annotation("on_other_case", { attachedTo: "A" }),
      annotation("on_empty_id", { attachedTo: "" }),
      annotation("on_number", { attachedTo: 7 }),
      annotation("on_number_as_text", { attachedTo: "7" }),
      annotation("on_null", { attachedTo: null }),
      annotation("on_list", { attachedTo: ["a"] }),
      annotation("on_object_member", { attachedTo: "constructor" }),
      annotation("on_undefined", { attachedTo: "undefined" }),
    ],
  }),
  // types the notation does not have: other words, its own written differently, no text at all, the names of an
  // object's prototype, and the words the graph gives the shapes that are no teams
  types: topology("Types", {
    nodes: [
      ...["stream-aligned", "enabling", "complicated-subsystem", "platform", "PLATFORM", "platform ", "team", ""].map(
        (type, n) => team(`t_${n}`, box(n * 200, 0, 100, 50), { type }),
      ),
      ...["squad", "constructor", "__proto__", "toString", null, 5, false, { of: "an object" }, ["platform"]].map(
        (type, n) => team(`o_${n}`, box(n * 200, 100, 100, 50), { type }),
      ),
      team("is_interaction", box(0, 300, 100, 50), { type: "interaction", mode: "facilitating" }),
      team("is_flow", box(0, 400, 100, 50), { type: "flow" }),
      team("is_annotation", box(0, 500, 100, 50), { type: "annotation", text: "Not the label", attachedTo: "t_0" }),
    ],
    interactions: [
      ...["x-as-a-service", "collaboration", "facilitating", "X-as-a-Service", "x-as-a-service ", "xaas"].map(
        (mode, n) => interaction(`i_${n}`, box(40, 40, 20, 70), { mode }),
      ),
      interaction("i_type", box(40, 40, 20, 70), { mode: "constructor", type: "platform" }),
    ],
    flows: [flow("f_type", { type: "platform" })],
    annotations: [annotation("n_type", { type: "platform", attachedTo: "is_flow" })],
  }),
  // ids that are no text, reserved ones and those an object has: a team whose id is no text is no end
  ids: arranged("Ids", {
    number: [
      [team(7, box(0, 0, 100, 50)), team("id_below_7", box(0, 100, 100, 50))],
      [interaction("on_7", box(40, 40, 20, 70), SERVICE)],
    ],
    object: [
      [team({ of: "an object" }, box(0, 0, 100, 50)), team("id_below_object", box(0, 100, 100, 50))],
      [interaction(["on_object"], box(40, 40, 20, 70), SERVICE)],
    ],
    false: [
      [team(false, box(0, 0, 100, 50)), team("id_below_false", box(0, 100, 100, 50))],
      [interaction(false, box(40, 40, 20, 70))],
    ],
    // an empty id is a text: an end, and no provider's name
    empty: [
      [team("id_above", box(0, 0, 100, 50)), team("", box(0, 100, 100, 50)), team("id_beside", box(200, 100, 100, 50))],
      [interaction("", box(40, 40, 20, 70), SERVICE), interaction("on_empty", box(90, 120, 120, 20))],
    ],
    reserved: [
      [team("tt-root", box(0, 0, 100, 50)), team("__implicitroot_1", box(0, 100, 100, 50))],
      [interaction("assoc_note", box(40, 40, 20, 70), SERVICE)],
    ],
    "an object's": [
      [team("constructor", box(0, 0, 100, 50)), team("__proto__", box(0, 100, 100, 50))],
      [interaction("toString", box(40, 40, 20, 70), SERVICE)],
    ],
    "long and in parts": [
      [team(`id ${LONG}`, box(0, 0, 100, 50)), team('id "quoted"\nand below', box(0, 100, 100, 50))],
      [interaction(`talk ${LONG}`, box(40, 40, 20, 70), SERVICE)],
    ],
  }),
  // ids written twice, within a list and across two
  duplicates: topology("Twice", {
    nodes: [
      team("a", box(0, 0, 100, 50), { label: "A" }),
      team("a", box(0, 100, 100, 50), { label: "A again", type: "platform" }),
      team("b", box(200, 0, 100, 50), { label: "A" }),
    ],
    interactions: [
      interaction("talk", box(40, 40, 20, 70), SERVICE),
      interaction("talk", box(90, 10, 120, 20)),
      interaction("a", box(90, 10, 120, 20), { label: "A team's id" }),
    ],
    flows: [flow("f_one"), flow("f_one", { label: "Again" }), flow("b")],
    annotations: [
      annotation("n_one", { attachedTo: "a" }),
      annotation("n_one", { attachedTo: "talk" }),
      annotation("talk", { attachedTo: "f_one" }),
    ],
  }),
  // texts past the cuts of an outline, with line breaks and characters of two code units
  long: topology(`The topology of ${LONG}`, {
    nodes: [
      team("t_long", box(0, 0, 100, 50), { label: `Orders\n${LONG}`, description: LONG.repeat(3) }),
      team("t_emoji", box(0, 100, 100, 50), { label: "\u{1f4e6}".repeat(130), description: " Lines\r\nof text\t" }),
      team("t_type", box(200, 0, 100, 50), { label: "x".repeat(121), type: LONG }),
    ],
    interactions: [
      interaction("i_long", box(40, 40, 20, 70), { label: LONG }),
      interaction("i_mode", box(90, 10, 120, 20), { label: "\u{1f4e6}", mode: `x-as-a-service ${LONG}` }),
    ],
    flows: [flow("f_long", { label: `Flow\n${LONG}` })],
    annotations: [annotation("n_long", { text: `Note\n\n${LONG}`, attachedTo: "t_long" })],
  }),
  // colours, fields the schema does not know, a key it refuses, a key written twice and numbers out of range
  fields: `{"version":3,"title":"Not this","title":"Fields","owner":"Ann","nodes":[${JSON.stringify(
    team("a", box(0, 0, 100, 50), {
      fill: "#e8ecff",
      stroke: "red",
      description: "Owns orders",
      owner: "Ann",
      extra: { description: "Not this" },
      between: ["x", "y"],
    }),
  )},{"id":"b","type":"platform","label":"B","__proto__":{"description":"Not this","name":"Not this"},"position":{"x":0.5,"y":100.25},"size":{"width":1e2,"height":50}},{"id":"far","type":"enabling","label":"Far","position":{"x":1e999,"y":0},"size":{"width":100,"height":50}}],"interactions":[${JSON.stringify(
    interaction("talk", box(40.5, 40, 20, 70.75), {
      ...SERVICE,
      fill: "#fff",
      source: "a",
      target: "far",
      between: ["far", "far"],
      provider: "far",
      seating: "corridor",
    }),
  )},{"id":"endless","mode":"collaboration","position":{"x":40,"y":40},"size":{"width":1e999,"height":70}}],"flows":[${JSON.stringify(flow("f_one", { attachedTo: "a", text: "Not the label" }))}],"annotations":[${JSON.stringify(
    annotation("n_one", { label: "Not the text", attachedTo: "f_one", fill: "#000000" }),
  )}]}`,
};

/** the texts that have no graph: reading one throws, by case name */
const WITHOUT_GRAPH: Readonly<Record<string, readonly [string, new () => Error]>> = {
  blank: ["", SyntaxError],
  "no-json": ['{ "nodes": [ { "id": "t_secret", "label": } ] }', SyntaxError],
  "byte-order-mark": ["\ufeff{}", SyntaxError],
  null: ["null", TypeError],
  // a list of teams with null in it; the other lists leave a null out
  "team-null": [topology("Null", { nodes: [...ROWS, null] }), TypeError],
};

/** what designIQ's dispatch answers; a path, not the URL's pathname: on Windows that is "/D:/..." */
const GOLDEN_DIR = fileURLToPath(new URL("fixtures/dispatch-out/team-topology/", import.meta.url));

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Team Topology's graph and view are their goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("teams/x.tt", raw);
    assert.ok(graph, `${name}: a graph`);
    expected.set(`${name}.graph.json`, json(graph));
    expected.set(`${name}.view.json`, json(deriveView(graph)));
  }
  if (WRITE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const name of readdirSync(GOLDEN_DIR)) rmSync(join(GOLDEN_DIR, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), [...expected.keys()].sort(), "one golden per case and output");
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});

test("the notation's id and its second extension read as the first does", () => {
  const golden = readFileSync(join(GOLDEN_DIR, "sample.graph.json"), "utf8");
  for (const notationOrPath of ["team-topology", "teams/x.ttm.json"])
    assert.equal(json(extractModelGraph(notationOrPath, CASES["sample"]!)), golden, notationOrPath);
});

test("a text without a graph throws through designIQ's dispatch too", () => {
  for (const [name, [raw, expected]] of Object.entries(WITHOUT_GRAPH)) {
    assert.throws(() => extractModelGraph("teams/x.tt", raw), expected, name);
  }
});

test("a graph without a title, or with one that is no text, has the name null; a node without extras has no text for them", () => {
  const graph = { notation: "team-topology", nodes: [], edges: [] };
  assert.equal(deriveView(graph)?.name, null, "no meta");
  assert.equal(deriveView({ ...graph, meta: { title: 7 } })?.name, null, "a number");
  const nodes = ["annotation", "flow", "interaction", "platform"].map((type) => ({ id: type, type }));
  assert.deepEqual(deriveView({ ...graph, nodes })?.detail, {
    teams: [{ id: "platform", label: null, type: "platform", description: null }],
    interactions: [{ id: "interaction", label: null, mode: null }],
    flows: [{ id: "flow", label: null }],
    annotations: [{ id: "annotation", text: null, attachedTo: null }],
  });
});

test("extract.ts and derive.ts read a Team Topology without its schema model", () => {
  // extract.ts loads zod with other notations' schema models, derive.ts none (context-map-golden.test.ts). The
  // package's two entries of today, not the package: the rule of the ends moves into it (ADR 0011, decision 6)
  const heavy = /\/@miragon\/team-topologies-schema-model\/dist\/(notation\/)?index\.js$/;
  for (const entry of ["", "/notation"])
    assert.match(import.meta.resolve(`@miragon/team-topologies-schema-model${entry}`), heavy, "what is looked for");
  for (const module of ["../derive.ts", "../extract.ts"]) {
    assert.deepEqual(
      loadedBy(new URL(module, import.meta.url)).filter((url) => heavy.test(url)),
      [],
      module,
    );
  }
});
