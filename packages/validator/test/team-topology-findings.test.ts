/**
 * Team Topology's findings, byte for byte and in their order (ADR 0011, S1): every rule of
 * src/notations/team-topology.ts in all its wordings, through checkModel, the dispatch the CLI and
 * the save gate ask. The refusals are the schema model's own words behind `team-topology/schema`,
 * the interaction rules those of the suite's package (@miragon/team-topologies-operations/findings),
 * so what they say is written out here, whole: a release of the package cannot change a word
 * unnoticed. Its graph and view for the same kinds of text are the goldens of
 * packages/notations/test/team-topology-golden.test.ts; check-schema-model.test.ts says why a
 * finding is an ERROR or a WARN.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { checkModel } from "../src/validate.ts";

const FILE = "teams/x.tt";

const shipped = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** [severity, ruleId, message] */
type Expected = readonly ["ERROR" | "WARN", string, string];

const schema = (message: string): Expected => ["ERROR", "team-topology/schema", message];
const ends = (message: string): Expected => ["WARN", "team-topology/interaction-ends", message];
const duplicate = (message: string): Expected => ["WARN", "team-topology/interaction-duplicate", message];
const direction = (message: string): Expected => ["WARN", "team-topology/interaction-direction", message];

/** the text's findings are these and no other, with these fields in this order: the Live Host's validate_model
 *  answers with them as they are */
function holds(name: string, raw: string, expected: readonly Expected[]): void {
  const findings = expected.map(([severity, ruleId, message]) => ({ severity, ruleId, file: FILE, message }));
  assert.equal(JSON.stringify(checkModel(raw, { path: FILE }), null, 2), JSON.stringify(findings, null, 2), name);
}

/** a topology's text, by its parts */
const topology = (parts: object): string =>
  JSON.stringify({ version: 3, title: "Teams", nodes: [], interactions: [], flows: [], annotations: [], ...parts });

const box = (x: number, y: number, width: number, height: number): object => ({
  position: { x, y },
  size: { width, height },
});
const team = (id: unknown, place: object, fields: object = {}): object => ({
  id,
  type: "stream-aligned",
  label: `Team ${id}`,
  ...place,
  ...fields,
});
const interaction = (id: unknown, place: object, fields: object = {}): object => ({
  id,
  mode: "collaboration",
  ...place,
  ...fields,
});
const annotation = (id: string, fields: object = {}): object => ({ id, text: "", ...box(0, 800, 160, 40), ...fields });

const PLATFORM = { type: "platform" };
const SERVICE = { mode: "x-as-a-service" };

/** a platform drawn around two of its teams side by side, below a lane */
const GROUPING = [
  team("lane", box(0, 0, 600, 100)),
  team("grp", box(0, 150, 600, 260), PLATFORM),
  team("runtime", box(40, 300, 240, 90), PLATFORM),
  team("maps", box(320, 300, 240, 90), PLATFORM),
];

/** `count` teams under one interaction: all but the last two drawn around those two and around each other */
const crowd = (count: number): string =>
  topology({
    nodes: [
      ...Array.from({ length: count - 2 }, (_, n) =>
        team(`around_${n}`, box(n, n, 400 - 2 * n, 400 - 2 * n), PLATFORM),
      ),
      team("left", box(100, 100, 80, 80)),
      team("right", box(200, 100, 80, 80)),
    ],
    interactions: [interaction("talk", box(170, 120, 40, 40))],
  });

test("a topology whose interactions sit on two teams each has no finding, nor has what the canvas opens in silence", () => {
  const clean: Readonly<Record<string, string>> = {
    sample: shipped("../../notations/test/fixtures/sample.tt"),
    "content-repo": shipped("fixtures/content-repo/landscape/team-topology.tt"),
    empty: topology({}),
    // the schema model migrates any object, a list among them, to a document
    object: "{}",
    array: "[]",
    "no-lists": topology({ version: "x", title: 7, nodes: null, interactions: {}, flows: "x", annotations: 4 }),
    // a version no build knows yet
    "version-newer": topology({ version: 4, nodes: [team("a", box(0, 0, 100, 50))] }),
    // what the notation's own findings warn of, a note's connector the canvas drops, is no finding here
    attached: topology({
      annotations: [annotation("n", { attachedTo: "gone" }), annotation("on_note", { attachedTo: "n" })],
    }),
    fields: topology({
      nodes: [team("a", box(0, 0, 100, 50), { fill: "#ABC", stroke: "#a1b2c3", description: "", owner: "Ann" })],
    }),
    // boxes in boxes: an interaction between two teams of a platform, and one on the platform's own edge
    grouping: topology({
      nodes: GROUPING,
      interactions: [
        interaction("inside", box(260, 320, 80, 40)),
        interaction("on_its_edge", box(260, 90, 80, 80), SERVICE),
        interaction("over_its_edge", box(100, 90, 80, 220), SERVICE),
      ],
    }),
    crowd: crowd(16),
    // an edge of version 1 and an interaction without geometry are dropped, whatever else they are
    "version-1": topology({
      version: 1,
      nodes: [team("a", box(0, 0, 100, 50)), team("b", box(0, 100, 100, 50))],
      interactions: [{ id: "edge", source: "a", target: "b" }, null, interaction("talk", box(40, 40, 20, 70))],
    }),
  };
  for (const [name, raw] of Object.entries(clean)) holds(name, raw, []);
});

test("interaction-ends: an interaction in a gap names the two teams, in reading order", () => {
  holds("corridor", shipped("../../notations/test/fixtures/team-topology.corridor.tt"), [
    ends(
      'interaction "int-payments-om" sits in the gap between "team-order-management" and "team-payments-platform" without overlapping either: place it over the edges of both',
    ),
    ends(
      'interaction "int-payments-cx" sits in the gap between "team-customer-experience" and "team-payments-platform" without overlapping either: place it over the edges of both',
    ),
    ends(
      'interaction "int-pe-om" sits in the gap between "team-process-excellence" and "team-order-management" without overlapping either: place it over the edges of both',
    ),
  ]);
  // the file names the lower and the right team first; the platform around two teams is the lane's neighbour
  holds(
    "gaps",
    topology({
      nodes: [
        ...GROUPING,
        team("lower", box(1000, 1200, 100, 50)),
        team("right", box(1200, 1000, 100, 50)),
        team("corner", box(1000, 1000, 100, 50)),
      ],
      interactions: [
        interaction("down", box(1040, 1100, 20, 20)),
        interaction("across", box(1140, 1020, 20, 20), SERVICE),
        interaction("above_it", box(280, 110, 40, 20), SERVICE),
      ],
    }),
    [
      ends(
        'interaction "down" sits in the gap between "corner" and "lower" without overlapping either: place it over the edges of both',
      ),
      ends(
        'interaction "across" sits in the gap between "corner" and "right" without overlapping either: place it over the edges of both',
      ),
      ends(
        'interaction "above_it" sits in the gap between "lane" and "grp" without overlapping either: place it over the edges of both',
      ),
    ],
  );
});

test("interaction-ends: an interaction on no two teams names what it is on, in the file's order, at most five teams", () => {
  // t7 to t1, side by side from left to right: the file's order is not the reading order
  const row = Array.from({ length: 7 }, (_, n) => team(`t${7 - n}`, box(n * 100, 0, 80, 50)));
  const over = (id: string, count: number): object => interaction(id, box(10, 20, count * 100 - 30, 10));
  holds(
    "none, one, three and more",
    topology({
      nodes: [...row].reverse(),
      interactions: [
        interaction("away", box(5000, 5000, 20, 20)),
        over("on_one", 1),
        over("on_two", 2),
        over("on_three", 3),
        over("on_five", 5),
        over("on_six", 6),
        over("on_seven", 7),
      ],
    }),
    [
      ends(
        'interaction "away" is not seated on two teams (it overlaps no team and lies in no single gap between two), so the teams it connects are unknown',
      ),
      ends(
        'interaction "on_one" is not seated on two teams (it overlaps only "t7"), so the teams it connects are unknown',
      ),
      ends(
        'interaction "on_three" is not seated on two teams (it overlaps 3 teams: "t5", "t6", "t7"), so the teams it connects are unknown',
      ),
      ends(
        'interaction "on_five" is not seated on two teams (it overlaps 5 teams: "t3", "t4", "t5", "t6", "t7"), so the teams it connects are unknown',
      ),
      ends(
        'interaction "on_six" is not seated on two teams (it overlaps 6 teams: "t2", "t3", "t4", "t5", "t6" and 1 more), so the teams it connects are unknown',
      ),
      ends(
        'interaction "on_seven" is not seated on two teams (it overlaps 7 teams: "t1", "t2", "t3", "t4", "t5" and 2 more), so the teams it connects are unknown',
      ),
    ],
  );
  // two gaps of one width: neither holds it
  holds(
    "in two gaps",
    topology({
      nodes: [
        team("upper", box(0, -100, 300, 100)),
        team("lower", box(0, 100, 300, 100)),
        team("left", box(0, 0, 100, 100)),
        team("right", box(200, 0, 100, 100)),
      ],
      interactions: [interaction("even", box(140, 40, 20, 20))],
    }),
    [
      ends(
        'interaction "even" is not seated on two teams (it overlaps no team and lies in no single gap between two), so the teams it connects are unknown',
      ),
    ],
  );
});

test("interaction-ends: a team drawn around another one does not count and is named as such, over 16 teams every one counts", () => {
  holds(
    "grouping",
    topology({
      nodes: GROUPING,
      interactions: [
        interaction("on_it_and_one_inside", box(20, 330, 40, 40)),
        interaction("in_its_gap", box(290, 330, 20, 20)),
        interaction("on_the_lane_and_two_inside", box(100, 90, 300, 220)),
      ],
    }),
    [
      ends(
        'interaction "on_it_and_one_inside" is not seated on two teams (it overlaps only "runtime", not counting "grp" drawn around it), so the teams it connects are unknown',
      ),
      ends(
        'interaction "in_its_gap" is not seated on two teams (it overlaps only "grp"), so the teams it connects are unknown',
      ),
      ends(
        'interaction "on_the_lane_and_two_inside" is not seated on two teams (it overlaps 3 teams: "lane", "runtime", "maps", not counting "grp" drawn around others), so the teams it connects are unknown',
      ),
    ],
  );
  holds("crowd", crowd(17), [
    ends(
      'interaction "talk" is not seated on two teams (it overlaps 17 teams: "around_0", "around_1", "around_2", "around_3", "around_4" and 12 more), so the teams it connects are unknown',
    ),
  ]);
});

test("interaction-duplicate: every interaction on a pair after its first, naming the first, seated or in the gap", () => {
  holds(
    "one pair",
    topology({
      nodes: [team("lower", box(0, 100, 100, 50), PLATFORM), team("upper", box(0, 0, 100, 50))],
      interactions: [
        interaction("first", box(10, 40, 20, 70), SERVICE),
        interaction("second", box(40, 40, 20, 70)),
        interaction("third", box(70, 65, 20, 20), { mode: "facilitating" }),
      ],
    }),
    [
      duplicate('interaction "second" connects "upper" and "lower", which interaction "first" connects already'),
      ends(
        'interaction "third" sits in the gap between "upper" and "lower" without overlapping either: place it over the edges of both',
      ),
      duplicate('interaction "third" connects "upper" and "lower", which interaction "first" connects already'),
    ],
  );
  // the corners of two teams, read from left to right by the one and from top to bottom by the other
  holds(
    "one pair, read both ways",
    topology({
      nodes: [team("a_upper_right", box(200, 0, 100, 50)), team("b_lower_left", box(0, 60, 100, 50))],
      interactions: [
        interaction("on_corners", box(90, 40, 120, 30)),
        interaction("between_corners", box(90, 52, 120, 6)),
      ],
    }),
    [
      ends(
        'interaction "between_corners" sits in the gap between "a_upper_right" and "b_lower_left" without overlapping either: place it over the edges of both',
      ),
      duplicate(
        'interaction "between_corners" connects "a_upper_right" and "b_lower_left", which interaction "on_corners" connects already',
      ),
    ],
  );
  // ids that written one after the other are the same: two pairs
  holds(
    "two pairs",
    topology({
      nodes: [
        team("a", box(0, 0, 100, 50)),
        team("b,c", box(0, 100, 100, 50)),
        team("a,b", box(300, 0, 100, 50)),
        team("c", box(300, 100, 100, 50)),
      ],
      interactions: [0, 300].map((x) => interaction(`at_${x}`, box(x + 40, 40, 20, 70))),
    }),
    [],
  );
});

test("interaction-direction: an x-as-a-service below a platform, whatever the lower team is, on it or in its gap", () => {
  const pair = (name: string, x: number, upper: object, lower: object): object[] => [
    team(`${name}_upper`, box(x, 0, 100, 50), upper),
    team(`${name}_lower`, box(x, 100, 100, 50), lower),
  ];
  holds(
    "platforms above",
    topology({
      nodes: [
        ...pair("ops", 0, PLATFORM, {}),
        ...pair("two", 1000, PLATFORM, PLATFORM),
        ...pair("gap", 2000, PLATFORM, { type: "enabling" }),
        ...pair("talk", 3000, PLATFORM, {}),
        ...pair("right", 4000, {}, PLATFORM),
        ...pair("subsystem", 5000, { type: "complicated-subsystem" }, {}),
        team("beside", box(3200, 0, 100, 50)),
      ],
      interactions: [
        interaction("ops", box(40, 40, 20, 70), SERVICE),
        interaction("two", box(1040, 40, 20, 70), SERVICE),
        interaction("gap", box(2040, 65, 20, 20), SERVICE),
        // no service, one the right way up, one of no platform, one side by side
        interaction("talk", box(3040, 40, 20, 70)),
        interaction("right", box(4040, 40, 20, 70), SERVICE),
        interaction("subsystem", box(5040, 40, 20, 70), SERVICE),
        interaction("beside_it", box(3090, 10, 120, 20), SERVICE),
      ],
    }),
    [
      direction(
        'x-as-a-service interaction "ops" has the platform team "ops_upper" above "ops_lower": the provider sits below the team it serves, so it reads as "ops_lower" providing to "ops_upper"',
      ),
      direction(
        'x-as-a-service interaction "two" has the platform team "two_upper" above "two_lower": the provider sits below the team it serves, so it reads as "two_lower" providing to "two_upper"',
      ),
      ends(
        'interaction "gap" sits in the gap between "gap_upper" and "gap_lower" without overlapping either: place it over the edges of both',
      ),
      direction(
        'x-as-a-service interaction "gap" has the platform team "gap_upper" above "gap_lower": the provider sits below the team it serves, so it reads as "gap_lower" providing to "gap_upper"',
      ),
    ],
  );
});

test("the findings follow the interactions, those of one interaction its ends, then the pair, then the direction", () => {
  const long = `long ${"id ".repeat(40)}`;
  holds(
    "all at once",
    topology({
      nodes: [team("lower", box(0, 100, 100, 50)), team('the "upper"\nteam', box(0, 0, 100, 50), PLATFORM)],
      interactions: [
        interaction("z_away", box(5000, 5000, 20, 20)),
        interaction("m_seated", box(10, 40, 20, 70), SERVICE),
        interaction(long, box(40, 65, 20, 20), SERVICE),
        interaction("a_on_one", box(70, 10, 20, 20), SERVICE),
      ],
    }),
    [
      ends(
        'interaction "z_away" is not seated on two teams (it overlaps no team and lies in no single gap between two), so the teams it connects are unknown',
      ),
      direction(
        'x-as-a-service interaction "m_seated" has the platform team "the "upper"\nteam" above "lower": the provider sits below the team it serves, so it reads as "lower" providing to "the "upper"\nteam"',
      ),
      ends(
        `interaction "${long}" sits in the gap between "the "upper"\nteam" and "lower" without overlapping either: place it over the edges of both`,
      ),
      duplicate(
        `interaction "${long}" connects "the "upper"\nteam" and "lower", which interaction "m_seated" connects already`,
      ),
      direction(
        `x-as-a-service interaction "${long}" has the platform team "the "upper"\nteam" above "lower": the provider sits below the team it serves, so it reads as "lower" providing to "the "upper"\nteam"`,
      ),
      ends(
        'interaction "a_on_one" is not seated on two teams (it overlaps only "the "upper"\nteam"), so the teams it connects are unknown',
      ),
    ],
  );
});

test("schema: what the document's shape is refused for, every refusal at its place in the file", () => {
  const place = box(0, 0, 100, 50);
  const TYPE = 'Invalid option: expected one of "stream-aligned"|"enabling"|"complicated-subsystem"|"platform"';
  const MODE = 'Invalid option: expected one of "collaboration"|"x-as-a-service"|"facilitating"';
  holds(
    "lenient",
    topology({
      nodes: [
        null,
        "a team that is a text",
        4,
        ["a list"],
        {},
        team(7, place),
        team("", place),
        team("t_type", place, { type: "squad" }),
        team("t_no_width", box(0, 0, 0, 50)),
        team("t_x_text", { position: { x: "0", y: 0 }, size: { width: 1 } }),
        team("t_texts", place, { label: 3, description: 5, fill: "red", stroke: "#12" }),
        team("t_place", { position: [0, 0], size: "100x50" }),
      ],
      interactions: [null, {}, interaction("i_mode", place, { mode: "pairing", label: 4 })],
      flows: [null, { id: "f_label", label: 4, ...place }],
      annotations: [null, { id: "n_text", ...place }, annotation("n_attached", { attachedTo: "" })],
    }),
    [
      schema("nodes[0]: Invalid input: expected object, received null"),
      schema("nodes[1]: Invalid input: expected object, received string"),
      schema("nodes[2]: Invalid input: expected object, received number"),
      schema("nodes[3]: Invalid input: expected object, received array"),
      schema("nodes[4].id: Invalid input: expected string, received undefined"),
      schema(`nodes[4].type: ${TYPE}`),
      schema("nodes[4].label: Invalid input: expected string, received undefined"),
      schema("nodes[4].position: Invalid input: expected object, received undefined"),
      schema("nodes[4].size: Invalid input: expected object, received undefined"),
      schema("nodes[5].id: Invalid input: expected string, received number"),
      schema("nodes[6].id: Too small: expected string to have >=1 characters"),
      schema(`nodes[7].type: ${TYPE}`),
      schema("nodes[8].size.width: Too small: expected number to be >0"),
      schema("nodes[9].position.x: Invalid input: expected number, received string"),
      schema("nodes[9].size.height: Invalid input: expected number, received undefined"),
      schema("nodes[10].label: Invalid input: expected string, received number"),
      schema("nodes[10].description: Invalid input: expected string, received number"),
      schema("nodes[10].fill: expected a hex colour"),
      schema("nodes[10].stroke: expected a hex colour"),
      schema("nodes[11].position: Invalid input: expected object, received array"),
      schema("nodes[11].size: Invalid input: expected object, received string"),
      schema("interactions[0]: Invalid input: expected object, received null"),
      schema("interactions[1].id: Invalid input: expected string, received undefined"),
      schema(`interactions[1].mode: ${MODE}`),
      schema("interactions[1].position: Invalid input: expected object, received undefined"),
      schema("interactions[1].size: Invalid input: expected object, received undefined"),
      schema(`interactions[2].mode: ${MODE}`),
      schema("interactions[2].label: Invalid input: expected string, received number"),
      schema("flows[0]: Invalid input: expected object, received null"),
      schema("flows[1].label: Invalid input: expected string, received number"),
      schema("annotations[0]: Invalid input: expected object, received null"),
      schema("annotations[1].text: Invalid input: expected string, received undefined"),
      schema("annotations[2].attachedTo: Too small: expected string to have >=1 characters"),
    ],
  );
  // a version 1 edge is dropped, what follows it keeps its index in the file
  const interactions = [{ id: "edge" }, interaction("talk", place, { mode: "talk" })];
  holds("version-1", topology({ version: 1, interactions }), [schema(`interactions[1].mode: ${MODE}`)]);
  holds("version-2", topology({ version: 2, interactions }), [
    schema(`interactions[0].mode: ${MODE}`),
    schema("interactions[0].position: Invalid input: expected object, received undefined"),
    schema("interactions[0].size: Invalid input: expected object, received undefined"),
    schema(`interactions[1].mode: ${MODE}`),
  ]);
});

test("schema: the ids refused, and no word on the interactions or the connectors of a document it refuses", () => {
  const place = box(0, 0, 100, 50);
  holds(
    "ids",
    topology({
      nodes: [
        team("a", place),
        team("a", place),
        team("tt-root", place),
        team("tt-root", place),
        team("__implicitroot_1", place),
        team("toString", place),
      ],
      // in a document it takes, the interaction on no team is a WARN, and the notation warns of the connectors
      interactions: [interaction("a", place), interaction("away", box(5000, 5000, 20, 20))],
      flows: [{ id: "assoc_n", ...place }],
      annotations: [annotation("n", { attachedTo: "gone" }), annotation("n", { attachedTo: "n" })],
    }),
    [
      schema('nodes[1].id: duplicate id "a"; ids must be unique across nodes, interactions, flows and annotations'),
      schema('nodes[2].id: "tt-root" is reserved for the diagram itself'),
      schema(
        'nodes[3].id: duplicate id "tt-root"; ids must be unique across nodes, interactions, flows and annotations',
      ),
      schema('nodes[3].id: "tt-root" is reserved for the diagram itself'),
      schema('nodes[4].id: ids starting with "__implicitroot" are reserved'),
      schema('nodes[5].id: "toString" is reserved: it names a built-in property of JavaScript objects'),
      schema(
        'interactions[0].id: duplicate id "a"; ids must be unique across nodes, interactions, flows and annotations',
      ),
      schema('flows[0].id: "assoc_n" is reserved for the connector of annotation "n"'),
      schema(
        'annotations[1].id: duplicate id "n"; ids must be unique across nodes, interactions, flows and annotations',
      ),
    ],
  );
});

test("schema: a document that is no object, and one nested too deep", () => {
  holds("null", "null", [schema("Invalid input: expected object, received null")]);
  holds("number", "42", [schema("Invalid input: expected object, received number")]);
  holds("string", '"text"', [schema("Invalid input: expected object, received string")]);
  holds("true", "true", [schema("Invalid input: expected object, received boolean")]);

  /** `levels` lists in one another */
  const nested = (levels: number): string => `${"[".repeat(levels)}${"]".repeat(levels)}`;
  const tooDeep = (place: string): Expected => schema(`${place}…: objects and arrays may nest at most 100 levels deep`);
  holds("99 levels in a field", `{"x":${nested(99)}}`, []);
  // a finding for each list past the limit: two of them have one label, which ends at four keys
  holds("100 levels in a field", `{"x":[[[[${nested(96)},${nested(96)}]]]],"y":${nested(100)}}`, [
    tooDeep("x[0][0][0]"),
    tooDeep("x[0][0][0]"),
    tooDeep("y[0][0][0]"),
  ]);
  // past the depth the schema model's own JSON tree is read to, one finding for each label
  holds("2,000 levels in a field", `{"x":[[[[${nested(2000)},${nested(2000)}]]]]}`, [tooDeep("x[0][0][0]")]);
});

test("a text that is no JSON has the baseline's finding alone, and nothing of the schema model's reader", () => {
  for (const raw of ["", " \n", '{ "nodes": [ { "id": } ] }', '{"nodes":[],}', '{"nodes":[]} // Teams', "\ufeff{}"]) {
    const findings = checkModel(raw, { path: FILE })!;
    assert.deepEqual(
      findings.map(({ severity, ruleId, file }) => [severity, ruleId, file]),
      [["ERROR", "baseline/parse", FILE]],
      JSON.stringify(raw),
    );
    assert.match(findings[0]!.message, /^not parseable as JSON: /);
  }
});
