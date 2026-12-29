/**
 * Team Topology's reading on its own (ADR 0011, S1): TeamTopologySource, TeamTopologyView,
 * TeamTopologyOutline and TeamTopologyFindings called directly, as @miragon/team-topologies-operations
 * will call them. Their output, under the suite's notation id, is held to goldens, for files the schema
 * refuses as well: a reading shows what is there. The findings are held to exact objects besides. The
 * test imports the reading set and node:* only (rule reading-level-tests-import-nothing-of-designiq)
 * and reads the files reading-team-topology-inputs.ts declares, so the suite copies the two with the
 * reading. DESIGNIQ_READING_OUT=write rewrites the goldens.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { TeamTopologyView } from "../reading/team-topology/derive.ts";
import { TeamTopologySource } from "../reading/team-topology/extract.ts";
import {
  TEAM_TOPOLOGY_FINDING_CODES,
  type TeamTopologyFinding,
  type TeamTopologyFindingCode,
  TeamTopologyFindings,
} from "../reading/team-topology/findings.ts";
import { TeamTopologyOutline } from "../reading/team-topology/outline.ts";
import { CASES, GOLDEN_DIR, GOLDENS, WITHOUT_GRAPH } from "./reading-team-topology-inputs.ts";

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

/** a Map (an outline's `neighbours`) as its entries: JSON would drop them */
const json = (value: unknown): string =>
  `${JSON.stringify(value, (_key, v: unknown) => (v instanceof Map ? [...v] : v), 2)}\n`;

test("Team Topology's reading, called directly, is its goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const outputs = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = new TeamTopologySource(raw).graph();
    outputs.set(`${name}.graph.json`, json(graph));
    outputs.set(`${name}.view.json`, json(new TeamTopologyView(graph).derived()));
    outputs.set(`${name}.outline.json`, json(new TeamTopologyOutline(graph).model()));
    outputs.set(`${name}.findings.json`, json(new TeamTopologyFindings(raw).all()));
  }
  for (const [name, [raw]] of Object.entries(WITHOUT_GRAPH)) {
    outputs.set(`${name}.findings.json`, json(new TeamTopologyFindings(raw).all()));
  }
  assert.deepEqual([...outputs.keys()].sort(), [...GOLDENS].sort(), "an output per declared golden");
  if (WRITE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const name of readdirSync(GOLDEN_DIR)) rmSync(join(GOLDEN_DIR, name));
    for (const [name, text] of outputs) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), [...GOLDENS].sort(), "the declared goldens, no other");
  for (const [name, text] of outputs) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});

test("a text that is no JSON, null or a list of teams with null in it has no graph: reading it throws", () => {
  for (const [name, [raw, expected]] of Object.entries(WITHOUT_GRAPH)) {
    assert.throws(() => new TeamTopologySource(raw).graph(), expected, name);
  }
});

test("a graph without a title, or with one that is no text, has the name null", () => {
  const graph = { notation: "team-topologies", nodes: [], edges: [] };
  assert.equal(new TeamTopologyView(graph).derived().name, null, "no meta");
  assert.equal(new TeamTopologyView({ ...graph, meta: { title: 7 } }).derived().name, null, "a number");
});

const findings = (raw: string): TeamTopologyFinding[] => new TeamTopologyFindings(raw).all();

/** a refusal of the schema model as a finding */
const refused = (message: string): TeamTopologyFinding => ({ severity: "ERROR", code: "document-unreadable", message });

/** a finding on an interaction */
const warned = (code: TeamTopologyFindingCode, message: string): TeamTopologyFinding => ({
  severity: "WARN",
  code,
  message,
});

const box = (x: number, y: number, width: number, height: number): object => ({
  position: { x, y },
  size: { width, height },
});
const team = (id: string, place: object, type = "stream-aligned"): object => ({ id, type, label: id, ...place });
const interaction = (id: string, place: object, mode = "collaboration"): object => ({ id, mode, ...place });
const topology = (nodes: readonly object[], interactions: readonly object[] = []): string =>
  JSON.stringify({ version: 3, title: "Topology", nodes, interactions, flows: [], annotations: [] });

test("a refusal of the schema model is an ERROR document-unreadable per error, in its own words, which name the place", () => {
  const place = box(0, 0, 100, 50);
  // the shape: every error, in the order the schema finds them
  const misshapen = [team("a", place, "squad"), { ...team("b", place), size: { width: "1", height: 1 } }];
  assert.deepEqual(findings(topology(misshapen)), [
    refused(
      'nodes[0].type: Invalid option: expected one of "stream-aligned"|"enabling"|"complicated-subsystem"|"platform"',
    ),
    refused("nodes[1].size.width: Invalid input: expected number, received string"),
  ]);
  // what the notation does not allow, once the shape is right
  assert.deepEqual(findings(topology([team("a", place), team("a", place)])), [
    refused('nodes[1].id: duplicate id "a"; ids must be unique across nodes, interactions, flows and annotations'),
  ]);
  // the document itself
  assert.deepEqual(findings("null"), [refused("Invalid input: expected object, received null")]);
});

test("a text that is no JSON is refused too, in the words of the notation's own findings", () => {
  assert.deepEqual(findings('{"title":"t_secret"'), [refused("Not valid JSON: expected a closing brace.")]);
  assert.deepEqual(findings('{"nodes":[}'), [
    refused("Not valid JSON: expected a value."),
    refused("Not valid JSON: expected a closing bracket."),
    refused("Not valid JSON: expected a closing brace."),
  ]);
});

test("a blank text is a new, empty topology, as on the canvas: nothing is wrong with it", () => {
  for (const raw of ["", " \n"]) assert.deepEqual(findings(raw), []);
});

test("an interaction over the edges of two teams is a finding neither for its place nor for its direction", () => {
  const teams = [team("shop", box(0, 0, 100, 50)), team("cloud", box(0, 100, 100, 50), "platform")];
  assert.deepEqual(findings(topology(teams, [interaction("uses", box(40, 40, 20, 70), "x-as-a-service")])), []);
});

test("interaction-misplaced: it lies in the gap between two teams, not over their edges, and is read all the same", () => {
  const teams = [team("shop", box(0, 0, 100, 50)), team("cloud", box(0, 100, 100, 50), "platform")];
  assert.deepEqual(findings(topology(teams, [interaction("uses", box(40, 60, 20, 20))])), [
    warned(
      "interaction-misplaced",
      'interaction "uses" sits in the gap between "shop" and "cloud" without overlapping either: place it over the edges of both',
    ),
  ]);
});

test("interaction-teams-unreadable: its place names no two teams, and the finding says what it overlaps", () => {
  const side = (n: number): object => team(`t${n}`, box(n * 100, 0, 90, 50));
  const words = (overlaps: string): string =>
    `interaction "talk" is not seated on two teams (${overlaps}), so the teams it connects are unknown`;
  const platform = team("cloud", box(-10, -10, 900, 200), "platform");
  const cases: ReadonlyArray<readonly [nodes: object[], place: object, overlaps: string]> = [
    [[side(0)], box(0, 500, 10, 10), "it overlaps no team and lies in no single gap between two"],
    [[side(0)], box(40, 40, 20, 20), 'it overlaps only "t0"'],
    [[side(0), side(1), side(2)], box(50, 20, 200, 10), 'it overlaps 3 teams: "t0", "t1", "t2"'],
    [
      [0, 1, 2, 3, 4, 5, 6].map(side),
      box(50, 20, 600, 10),
      'it overlaps 7 teams: "t0", "t1", "t2", "t3", "t4" and 2 more',
    ],
    // a team drawn around those is no party to it
    [[platform, side(0)], box(40, 40, 20, 20), 'it overlaps only "t0", not counting "cloud" drawn around it'],
    [
      [platform, side(0), side(1), side(2)],
      box(50, 20, 200, 10),
      'it overlaps 3 teams: "t0", "t1", "t2", not counting "cloud" drawn around others',
    ],
  ];
  for (const [nodes, place, overlaps] of cases) {
    assert.deepEqual(findings(topology(nodes, [interaction("talk", place)])), [
      warned("interaction-teams-unreadable", words(overlaps)),
    ]);
  }
});

test("interaction-duplicate: a second interaction on a pair, whichever of the two teams comes first in it", () => {
  const teams = [team("shop", box(0, 0, 100, 50)), team("cloud", box(0, 100, 100, 50), "platform")];
  const talks = ["one", "two", "three"].map((id, n) => interaction(id, box(10 + n * 25, 40, 20, 70)));
  const again = (id: string): TeamTopologyFinding =>
    warned(
      "interaction-duplicate",
      `interaction "${id}" connects "shop" and "cloud", which interaction "one" connects already`,
    );
  assert.deepEqual(findings(topology(teams, talks)), [again("two"), again("three")]);
  // over the corners of two teams, read from left to right, and in the gap between them, read from top to bottom
  const corners = [team("shop", box(0, 60, 100, 50)), team("cloud", box(200, 0, 100, 50))];
  const over = interaction("one", box(90, 40, 120, 30));
  assert.deepEqual(findings(topology(corners, [over, interaction("two", box(90, 52, 120, 6))])), [
    warned(
      "interaction-misplaced",
      'interaction "two" sits in the gap between "cloud" and "shop" without overlapping either: place it over the edges of both',
    ),
    warned(
      "interaction-duplicate",
      'interaction "two" connects "cloud" and "shop", which interaction "one" connects already',
    ),
  ]);
});

test("provider-misplaced: a platform above the team it serves reads as that team's consumer", () => {
  const teams = [team("cloud", box(0, 0, 100, 50), "platform"), team("shop", box(0, 100, 100, 50))];
  const uses = interaction("uses", box(40, 60, 20, 20), "x-as-a-service");
  // on one interaction the place comes before the direction
  assert.deepEqual(findings(topology(teams, [uses])), [
    warned(
      "interaction-misplaced",
      'interaction "uses" sits in the gap between "cloud" and "shop" without overlapping either: place it over the edges of both',
    ),
    warned(
      "provider-misplaced",
      'x-as-a-service interaction "uses" has the platform team "cloud" above "shop": the provider sits below the team it serves, so it reads as "shop" providing to "cloud"',
    ),
  ]);
});

test("the finding codes follow the suite's grammar <subject>-<problem>", () => {
  assert.deepEqual(TEAM_TOPOLOGY_FINDING_CODES, [
    "document-unreadable",
    "interaction-misplaced",
    "interaction-teams-unreadable",
    "interaction-duplicate",
    "provider-misplaced",
  ]);
  for (const code of TEAM_TOPOLOGY_FINDING_CODES) assert.match(code, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
