/**
 * Team Topology's outline, byte for byte (ADR 0011, S1): the whole OutlineResult of outline() in every
 * view that applies to a topology (overview and element, also cut to a small budget, element on a team,
 * an interaction, a flow and an annotation; around, scope and find), on the shipped sample.tt, on one
 * with every kind of element (the four team types, the three modes, interactions seated on two teams,
 * lying in a gap between two, on one, on three and on none, texts past the cut), on one with a team
 * drawn around others, on one whose fields hold what the notation does not have, on one whose ids and
 * names are written twice, on a version 1 file and on two that hold nothing; the refusals of a view that
 * is another notation's and of a file that does not read (parseable JSON that is no object, a JSON
 * error, a list with null in it); and the NotationOutline each topology becomes (TeamTopologyOutline),
 * which every view draws from. outline-views matches lines and parts of lines; these goldens hold the
 * whole answer, so a move of the reading cannot change a byte unnoticed. Which two teams an interaction
 * connects is shown here for the usual places only: teams that overlap, equal gaps and a crowd are cases
 * of the reading's goldens (packages/notations/test/team-topology-golden.test.ts).
 *
 * One golden per case in test/fixtures/outline-out/team-topology/, written as
 * JSON.stringify(x, null, 2) and a line break, a Map as its entries: DESIGNIQ_OUTLINE_OUT=write
 * rewrites them. Their names carry no notation extension, and prettier leaves them alone
 * (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { extractModelGraph, type ModelGraph } from "@designiq/notations/extract";
import { TeamTopologyOutline } from "@designiq/notations/reading/team-topology/outline";

import { outline } from "../src/domain/outline/index.ts";
import type { OutlineView } from "../src/domain/outline/types.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const GOLDEN = join(import.meta.dirname, "fixtures", "outline-out", "team-topology");
const WRITE = process.env.DESIGNIQ_OUTLINE_OUT === "write";

type Rect = readonly [x: number, y: number, width: number, height: number];

const box = ([x, y, width, height]: Rect): object => ({ position: { x, y }, size: { width, height } });
const team = (id: unknown, type: unknown, label: unknown, at: Rect, fields: object = {}): object => ({
  id,
  type,
  label,
  ...box(at),
  ...fields,
});
const interaction = (id: unknown, mode: unknown, at: Rect, fields: object = {}): object => ({
  id,
  mode,
  ...box(at),
  ...fields,
});
const annotation = (id: unknown, text: unknown, attachedTo?: unknown): object => ({
  id,
  text,
  ...box([0, 700, 200, 60]),
  attachedTo,
});

/** past the cut of an outline's line */
const LONG_ID = `c_${"risk_".repeat(30)}scoring`;
/** past the cut of view element as well */
const LONG_TEXT = "Owns the scoring of every order. ".repeat(40);

/** the topologies, by name */
const TOPOLOGIES: Readonly<Record<string, string>> = {
  sample: readFileSync(join(REPO, "packages/notations/test/fixtures/sample.tt"), "utf8"),
  kinds: JSON.stringify({
    version: 3,
    title: "Every kind",
    nodes: [
      team("s_checkout", "stream-aligned", "Checkout", [200, 100, 300, 100], {
        description: "Owns the checkout.\n  From the cart to the receipt.",
      }),
      team("s_search", "stream-aligned", "Search", [600, 100, 300, 100], { fill: "#0f0f0f", stroke: "#f0f0f0" }),
      team("p_cloud", "platform", "Cloud Platform", [200, 300, 700, 100], { description: "Runtime for all teams." }),
      team("e_quality", "enabling", "Quality", [0, 100, 100, 300]),
      team("c_fraud", "complicated-subsystem", "Fraud", [1000, 100, 150, 250]),
      team("s_pay", "stream-aligned", "Payments", [200, 500, 300, 100]),
      team("s_pay_old", "stream-aligned", "Payments", [600, 500, 300, 100]),
      team(LONG_ID, "complicated-subsystem", `Scoring ${"of every order ".repeat(12)}`, [1000, 500, 150, 100], {
        description: LONG_TEXT,
      }),
    ],
    interactions: [
      interaction("i_seated", "collaboration", [480, 130, 140, 40], { label: "shared cart" }),
      interaction("i_service", "x-as-a-service", [300, 190, 40, 120], { fill: "#abcdef" }),
      interaction("i_coach", "facilitating", [90, 130, 120, 40], { label: "coaching" }),
      // side by side: no provider to name
      interaction("i_beside", "x-as-a-service", [890, 130, 120, 40], { label: "fraud score" }),
      // the platform is the upper team here: it uses
      interaction("i_platform_uses", "x-as-a-service", [300, 390, 40, 120]),
      // in the narrow gap over the platform and in the wide one between the enabling team and Fraud
      interaction("i_gap", "x-as-a-service", [700, 230, 40, 40], { label: "search index" }),
      interaction("i_gap_beside", "collaboration", [530, 530, 40, 40]),
      interaction("i_gap_long", "x-as-a-service", [1050, 410, 40, 40]),
      interaction(`i_${"score_".repeat(25)}`, "collaboration", [890, 530, 120, 40], {
        label: `scoring ${"with the old rules ".repeat(10)}`,
      }),
      interaction("i_one", "collaboration", [250, 340, 40, 40]),
      interaction("i_three", "facilitating", [450, 150, 200, 200], { label: "on three teams" }),
      interaction("i_none", "x-as-a-service", [2000, 2000, 40, 40]),
    ],
    flows: [
      { id: "f_change", label: "Flow of change", ...box([200, 0, 700, 60]) },
      { id: "f_unnamed", ...box([200, 620, 700, 60]) },
    ],
    annotations: [
      annotation("n_team", "Splits\nnext quarter", "s_checkout"),
      annotation("n_team_too", "Two people short", "s_checkout"),
      annotation("n_interaction", "Until the API is stable", "i_service"),
      annotation("n_flow", "From left to right", "f_change"),
      annotation("n_long", LONG_TEXT, LONG_ID),
      annotation("n_loose", "Draft"),
      // the canvas draws neither connector
      annotation("n_note", "On a note", "n_loose"),
      annotation("n_gone", "On a team that is gone", "s_gone"),
    ],
  }),
  grouping: JSON.stringify({
    version: 3,
    title: "A platform grouping",
    nodes: [
      team("lane", "stream-aligned", "Rides", [0, 0, 600, 100]),
      team("grp", "platform", "Platform", [0, 150, 600, 260], { description: "Runtime and maps." }),
      team("runtime", "platform", "Runtime", [40, 300, 240, 90]),
      team("maps", "platform", "Maps", [320, 300, 240, 90]),
    ],
    interactions: [
      interaction("inside", "collaboration", [260, 320, 80, 40]),
      interaction("edge", "x-as-a-service", [400, 90, 80, 80]),
      interaction("into", "x-as-a-service", [100, 90, 80, 220]),
      interaction("one_inside", "facilitating", [20, 330, 40, 40]),
      interaction("between_inside", "collaboration", [290, 330, 20, 20]),
    ],
    flows: [],
    annotations: [annotation("n_grp", "One team on call", "grp")],
  }),
  odd: JSON.stringify({
    title: 42,
    nodes: [
      team("x_squad", "squad", "Squad", [0, 0, 100, 100]),
      team("constructor", "constructor", "Constructor", [200, 0, 100, 100]),
      team("", "platform", "An empty id", [400, 0, 100, 100], { description: 7 }),
      team(7, 7, 7, [600, 0, 100, 100]),
      team({ of: "an object" }, { of: "an object" }, { of: "an object" }, [800, 0, 100, 100], {
        description: { of: "an object" },
      }),
      team("x_long", "another type ".repeat(12), "A type past the cut", [0, 200, 100, 100]),
      { id: "x_interaction", type: "interaction", label: "A team of type interaction", description: "Never shown" },
      { id: "x_flow", type: "flow", label: "A team of type flow", description: "Never shown" },
      { id: "x_annotation", type: "annotation", label: "A team of type annotation", description: "Never shown" },
      { id: "x_name", type: null, name: "Named by name", ...box([600, 200, 100, 100]) },
      { id: "x_blank", type: "", label: "", name: "Never shown" },
      { label: "No id" },
      "a text",
      7,
    ],
    interactions: [
      // no interactions: those after them keep their own ends
      null,
      "a text",
      interaction("i_mode", "partnership", [90, 40, 120, 20], { label: "a mode of its own" }),
      interaction("i_mode_long", `x-as-a-service ${"y".repeat(200)}`, [90, 70, 120, 20]),
      interaction("i_mode_object", { of: "an object" }, [2000, 0, 20, 20], { label: { of: "an object" } }),
      interaction("i_down", "x-as-a-service", [40, 90, 20, 120]),
      interaction("i_empty_id", "collaboration", [290, 40, 120, 20]),
      interaction("i_number_id", "collaboration", [640, 90, 20, 120]),
      interaction(8, "facilitating", [2000, 0, 20, 20], { label: 8, name: "Never shown" }),
      { mode: "facilitating", source: "x_squad", target: "constructor" },
      {},
    ],
    flows: [{ id: 9, label: 9 }, { id: "f_blank", label: "" }, {}, null, "a text"],
    annotations: [
      { id: 10, text: 10, attachedTo: 7 },
      annotation("n_on_number_id", "On the id 7 as a text", "7"),
      annotation("n_blank", "", "constructor"),
      annotation("n_on_empty_id", "On the empty id", ""),
      annotation("n_on_annotation", "On a team of type annotation", "x_annotation"),
      {},
      null,
      "a text",
    ],
  }),
  twice: JSON.stringify({
    version: 3,
    title: "",
    nodes: [
      team("a", "stream-aligned", "Orders", [0, 0, 100, 100]),
      team("a", "platform", "Orders again", [0, 200, 100, 100], { description: "The same id" }),
      team("b", "stream-aligned", "Billing", [200, 0, 100, 100]),
      team("c", "enabling", "Billing", [200, 200, 100, 100]),
      team("d", "stream-aligned", "billing", [400, 0, 100, 100]),
      { type: "platform", label: "No id" },
      { type: "platform", label: "No id either" },
    ],
    interactions: [
      interaction("i_itself", "x-as-a-service", [40, 90, 20, 120]),
      // the id of a team
      interaction("b", "collaboration", [90, 40, 120, 20]),
      interaction("i_two", "facilitating", [90, 240, 120, 20]),
      interaction("i_two", "facilitating", [290, 40, 120, 20]),
      // the pair of the one before once more
      interaction("i_again", "collaboration", [290, 70, 120, 20]),
      interaction(undefined, "collaboration", [240, 90, 20, 120]),
    ],
    flows: [{ id: "a", label: "Billing" }],
    annotations: [
      annotation("a", "On its own id", "a"),
      annotation("n", "One", "b"),
      annotation("n", "Another", "b"),
      annotation("n_two", "On the interaction", "i_two"),
    ],
  }),
  // the edges of version 1 are dropped, an interaction with a place is kept
  "version-1": JSON.stringify({
    version: 1,
    title: "Version 1",
    nodes: [team("a", "stream-aligned", "A", [0, 0, 100, 100]), team("b", "platform", "B", [0, 200, 100, 100])],
    interactions: [
      { id: "i_edge", mode: "x-as-a-service", source: "b", target: "a" },
      // in the gap, touching b
      interaction("i_placed", "x-as-a-service", [40, 180, 20, 20]),
    ],
    annotations: [annotation("n_edge", "On the edge", "i_edge")],
  }),
  empty: JSON.stringify({ version: 3, title: "New team topology", nodes: [], interactions: [], flows: [] }),
  "no-lists": JSON.stringify({ nodes: {}, interactions: "none", flows: 0, annotations: null }),
  "not-an-object": "[]",
  null: "null",
  "json-error": '{\n  "nodes": [\n    { "id": }\n  ]\n}\n',
  "null-team": '{\n  "nodes": [null]\n}\n',
};

interface Case {
  readonly name: string;
  readonly topology: string;
  readonly view: OutlineView;
  readonly budget?: number;
}

const CASES: readonly Case[] = [
  { name: "sample.overview", topology: "sample", view: { kind: "overview" } },
  { name: "sample.overview-600", topology: "sample", view: { kind: "overview" }, budget: 600 },
  { name: "sample.element-team", topology: "sample", view: { kind: "element", id: "team_checkout" } },
  { name: "sample.element-team-by-name", topology: "sample", view: { kind: "element", id: "cloud platform" } },
  { name: "sample.element-interaction", topology: "sample", view: { kind: "element", id: "int_checkout_fraud" } },
  { name: "sample.element-flow", topology: "sample", view: { kind: "element", id: "flow_main" } },
  { name: "sample.element-annotation", topology: "sample", view: { kind: "element", id: "ann_fraud_handover" } },
  { name: "sample.around", topology: "sample", view: { kind: "around", id: "team_checkout" } },
  { name: "sample.around-2", topology: "sample", view: { kind: "around", id: "team_platform", depth: 2 } },
  { name: "sample.around-interaction", topology: "sample", view: { kind: "around", id: "fraud rules" } },
  { name: "sample.around-flow", topology: "sample", view: { kind: "around", id: "flow_main" } },
  { name: "sample.scope", topology: "sample", view: { kind: "scope", id: "int_checkout_fraud" } },
  { name: "sample.scope-empty", topology: "sample", view: { kind: "scope", id: "team_checkout" } },
  { name: "sample.find", topology: "sample", view: { kind: "find", text: "platform" } },
  { name: "sample.find-type", topology: "sample", view: { kind: "find", text: "interaction" } },
  { name: "sample.find-mode", topology: "sample", view: { kind: "find", text: "facilitating" } },
  { name: "sample.find-text", topology: "sample", view: { kind: "find", text: "fraud rules are stable" } },
  { name: "sample.unknown", topology: "sample", view: { kind: "element", id: "team_checkot" } },
  { name: "sample.rules", topology: "sample", view: { kind: "rules" } },
  { name: "sample.section", topology: "sample", view: { kind: "section", id: "sample" } },
  { name: "kinds.overview", topology: "kinds", view: { kind: "overview" } },
  { name: "kinds.overview-1000", topology: "kinds", view: { kind: "overview" }, budget: 1000 },
  { name: "kinds.element-stream-aligned", topology: "kinds", view: { kind: "element", id: "s_checkout" } },
  {
    name: "kinds.element-stream-aligned-400",
    topology: "kinds",
    view: { kind: "element", id: "Checkout" },
    budget: 400,
  },
  { name: "kinds.element-platform", topology: "kinds", view: { kind: "element", id: "p_cloud" } },
  { name: "kinds.element-enabling", topology: "kinds", view: { kind: "element", id: "e_quality" } },
  { name: "kinds.element-complicated-subsystem", topology: "kinds", view: { kind: "element", id: "c_fraud" } },
  { name: "kinds.element-long", topology: "kinds", view: { kind: "element", id: LONG_ID } },
  { name: "kinds.element-interaction", topology: "kinds", view: { kind: "element", id: "i_service" } },
  { name: "kinds.element-interaction-in-a-gap", topology: "kinds", view: { kind: "element", id: "search index" } },
  { name: "kinds.element-interaction-on-three", topology: "kinds", view: { kind: "element", id: "i_three" } },
  { name: "kinds.element-flow", topology: "kinds", view: { kind: "element", id: "f_change" } },
  { name: "kinds.element-annotation", topology: "kinds", view: { kind: "element", id: "n_long" } },
  { name: "kinds.element-annotation-loose", topology: "kinds", view: { kind: "element", id: "n_gone" } },
  { name: "kinds.ambiguous", topology: "kinds", view: { kind: "element", id: "Payments" } },
  { name: "kinds.around", topology: "kinds", view: { kind: "around", id: "p_cloud" } },
  { name: "kinds.around-3", topology: "kinds", view: { kind: "around", id: "e_quality", depth: 3 } },
  { name: "kinds.around-unseated", topology: "kinds", view: { kind: "around", id: "i_three" } },
  { name: "kinds.around-annotation", topology: "kinds", view: { kind: "around", id: "n_flow" } },
  { name: "kinds.scope", topology: "kinds", view: { kind: "scope", id: "s_checkout" } },
  { name: "kinds.scope-flow", topology: "kinds", view: { kind: "scope", id: "f_change" } },
  { name: "kinds.scope-annotation", topology: "kinds", view: { kind: "scope", id: "n_loose" } },
  { name: "kinds.find", topology: "kinds", view: { kind: "find", text: "PAY" } },
  { name: "kinds.find-type", topology: "kinds", view: { kind: "find", text: "annotation" } },
  { name: "grouping.overview", topology: "grouping", view: { kind: "overview" } },
  { name: "grouping.element-around-others", topology: "grouping", view: { kind: "element", id: "grp" } },
  { name: "grouping.element-inside", topology: "grouping", view: { kind: "element", id: "runtime" } },
  { name: "grouping.element-interaction-inside", topology: "grouping", view: { kind: "element", id: "inside" } },
  { name: "grouping.element-interaction-on-one", topology: "grouping", view: { kind: "element", id: "one_inside" } },
  { name: "grouping.around", topology: "grouping", view: { kind: "around", id: "maps", depth: 2 } },
  { name: "grouping.scope", topology: "grouping", view: { kind: "scope", id: "grp" } },
  { name: "grouping.find", topology: "grouping", view: { kind: "find", text: "platform" } },
  { name: "odd.overview", topology: "odd", view: { kind: "overview" } },
  { name: "odd.element-type", topology: "odd", view: { kind: "element", id: "x_squad" } },
  { name: "odd.element-constructor", topology: "odd", view: { kind: "element", id: "constructor" } },
  { name: "odd.element-type-interaction", topology: "odd", view: { kind: "element", id: "x_interaction" } },
  { name: "odd.element-number", topology: "odd", view: { kind: "element", id: "7" } },
  { name: "odd.element-without-id", topology: "odd", view: { kind: "element", id: "(no id)" } },
  { name: "odd.around", topology: "odd", view: { kind: "around", id: "constructor", depth: 2 } },
  { name: "odd.scope", topology: "odd", view: { kind: "scope", id: "x_annotation" } },
  { name: "odd.find-type", topology: "odd", view: { kind: "find", text: "another type" } },
  { name: "twice.overview", topology: "twice", view: { kind: "overview" } },
  { name: "twice.element", topology: "twice", view: { kind: "element", id: "a" } },
  { name: "twice.element-of-both", topology: "twice", view: { kind: "element", id: "b" } },
  { name: "twice.element-by-exact-name", topology: "twice", view: { kind: "element", id: "billing" } },
  { name: "twice.ambiguous", topology: "twice", view: { kind: "element", id: "Billing" } },
  { name: "twice.ambiguous-case", topology: "twice", view: { kind: "element", id: "BILLING" } },
  { name: "twice.around", topology: "twice", view: { kind: "around", id: "a" } },
  { name: "twice.scope", topology: "twice", view: { kind: "scope", id: "a" } },
  { name: "twice.scope-of-both", topology: "twice", view: { kind: "scope", id: "b" } },
  { name: "version-1.overview", topology: "version-1", view: { kind: "overview" } },
  { name: "empty.overview", topology: "empty", view: { kind: "overview" } },
  { name: "empty.find", topology: "empty", view: { kind: "find", text: "team" } },
  { name: "empty.unknown", topology: "empty", view: { kind: "element", id: "team" } },
  { name: "empty.around", topology: "empty", view: { kind: "around", id: "team" } },
  { name: "empty.scope", topology: "empty", view: { kind: "scope", id: "team" } },
  { name: "no-lists.overview", topology: "no-lists", view: { kind: "overview" } },
  { name: "not-an-object.overview", topology: "not-an-object", view: { kind: "overview" } },
  { name: "null.overview", topology: "null", view: { kind: "overview" } },
  { name: "json-error.overview", topology: "json-error", view: { kind: "overview" } },
  { name: "json-error.rules", topology: "json-error", view: { kind: "rules" } },
  { name: "null-team.overview", topology: "null-team", view: { kind: "overview" } },
];

/** the topologies that read, whose NotationOutline is a golden of its own */
const MODELS = ["sample", "kinds", "grouping", "odd", "twice", "version-1", "empty", "no-lists"] as const;

/** a Map (each team's neighbours) as its entries: JSON would drop them */
const json = (value: unknown): string =>
  `${JSON.stringify(value, (_key, v: unknown) => (v instanceof Map ? [...v] : v), 2)}\n`;

test("Team Topology's outline in every view and its NotationOutline are their goldens (DESIGNIQ_OUTLINE_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const c of CASES) {
    const result = outline({
      notation: "team-topology",
      path: `teams/${c.topology}.tt`,
      text: TOPOLOGIES[c.topology]!,
      view: c.view,
      ...(c.budget === undefined ? {} : { budget: c.budget }),
    });
    expected.set(`${c.name}.json`, json(result));
  }
  for (const topology of MODELS) {
    const graph = extractModelGraph("team-topology", TOPOLOGIES[topology]!) as ModelGraph;
    expected.set(`${topology}.model.json`, json(new TeamTopologyOutline(graph).model()));
  }
  if (WRITE) {
    mkdirSync(GOLDEN, { recursive: true });
    for (const name of readdirSync(GOLDEN)) rmSync(join(GOLDEN, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN).sort(), [...expected.keys()].sort(), "one golden per case");
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN, name), "utf8"), text, `${name} is current (DESIGNIQ_OUTLINE_OUT=write)`);
  }
});
