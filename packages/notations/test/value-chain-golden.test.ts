/**
 * Value Chain's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped porter chain,
 * a new one, and files that are wrong in every field, type, id and end. extract-characterization and
 * derive-view pin parts of these; the goldens hold the whole output, so a release of the reading's
 * package (@miragon/value-chain-operations) cannot change a byte unnoticed. The package's own tests
 * hold the reading's answers to the same inputs, its outline and its findings with them, and its
 * goldens are these: it speaks designIQ's notation id, "value-chain", so nothing in them differs. A
 * text without a graph throws through the dispatch as it does in the reading. The last test holds what
 * the package brings along: designIQ's web client (in lazy chunks) and the published MCP server load
 * both modules.
 *
 * One golden per case and output in test/fixtures/dispatch-out/value-chain/, `<case>.graph.json` and
 * `<case>.view.json`, written as JSON.stringify(x, null, 2) and a line break:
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

/** a chain's text, by its elements and its connections */
const chain = (name: unknown, elements: readonly unknown[], connections: readonly unknown[] = []): string =>
  JSON.stringify({ schemaVersion: 1, meta: { name }, elements, connections });

const BOUNDS = { x: 0, y: 0, width: 160, height: 60 };
const WAYPOINTS = [
  { x: 160, y: 30 },
  { x: 220, y: 30 },
];

/** an element and a connection the schema takes, but for what `fields` says */
const step = (id: unknown, name: unknown, fields: object = {}): object => ({
  id,
  elementType: "step",
  name,
  bounds: BOUNDS,
  ...fields,
});
const link = (id: unknown, connectionType: unknown, source: unknown, target: unknown): object => ({
  id,
  connectionType,
  source,
  target,
  waypoints: WAYPOINTS,
});

/** 170 characters: past the cut of an outline's line */
const LONG = "a very long text ".repeat(10);

/** the chains, by case name */
const CASES: Readonly<Record<string, string>> = {
  porter: readFileSync(new URL("fixtures/porter.vc.json", import.meta.url), "utf8"),
  empty: chain("New value chain", []),
  // JSON, and no document: every field is missing
  object: "{}",
  array: "[]",
  string: '"text"',
  number: "42",
  // the lists are null, the document has no name
  nulls: JSON.stringify({ schemaVersion: null, meta: null, elements: null, connections: null }),
  "name-blank": chain(" \n\t", [step("a", "Order")]),
  // every field is wrong in some way: missing, null, empty, or of another type
  lenient: JSON.stringify({
    schemaVersion: "1",
    meta: { name: 7 },
    elements: [
      step("s_ok", "Order"),
      { elementType: "step", name: "No id" },
      step(null, "The id null"),
      step("", ""),
      step(7, 12),
      step(true, false),
      step({ of: "an object" }, { text: "an object" }),
      step(["s_ok"], ["a list"]),
      step("s_type_null", null, { elementType: null }),
      step("s_type_empty", "Its type is empty", { elementType: "" }),
      step("s_type_number", "Its type is a number", { elementType: 5 }),
      step("s_type_object", "Its type is an object", { elementType: { step: true } }),
      step("s_type_list", "Its type is a list", { elementType: ["step"] }),
      { id: "s_label", label: "not the name" },
      { id: "s_bare" },
      {},
      "an element that is a text",
      4,
      true,
      ["step"],
    ],
    connections: [
      { source: "s_ok", target: "s_ok" },
      link(null, null, null, null),
      link("", "", "", ""),
      link(3, 4, 5, 6),
      link(false, true, false, true),
      link({ of: "an object" }, { of: "an object" }, { of: "an object" }, { of: "an object" }),
      link(["c"], ["hierarchy"], ["s_ok"], ["s_bare"]),
      {},
      "a connection that is a text",
      4,
      ["sequence"],
    ],
  }),
  // types the notation does not have: another word, its own words written differently, and the names of an
  // object's prototype, which a table by name must not find
  types: chain(
    "Types",
    [
      step("t_step", "A step"),
      step("t_org", "An org unit", { elementType: "orgUnit" }),
      step("t_supplier", "A supplier", { elementType: "supplier" }),
      step("t_upper", "A step in capitals", { elementType: "STEP" }),
      step("t_spaced", "A step with a space", { elementType: "step " }),
      step("t_constructor", "Constructor", { elementType: "constructor" }),
      step("t_to_string", "To string", { elementType: "toString" }),
      step("t_proto", "Proto", { elementType: "__proto__" }),
      step("constructor", "An id an object has"),
      step("__proto__", "An id of an object's own"),
    ],
    [
      link("k_sequence", "sequence", "t_step", "t_spaced"),
      link("k_assignment", "assignment", "t_org", "t_step"),
      link("k_supply", "supply", "t_supplier", "t_step"),
      link("k_constructor", "constructor", "constructor", "__proto__"),
      link("k_upper", "Hierarchy", "t_step", "t_upper"),
      // white space is cut away, so an outline reads these two as a hierarchy
      link("k_spaced", " hierarchy\n", "t_step", "t_spaced"),
      link("k_proto", "hierarchy ", "__proto__", "constructor"),
      link("__proto__", "__proto__", "t_step", "t_proto"),
    ],
  ),
  // texts past the cuts of an outline, with line breaks and characters of two code units
  long: chain(
    `The chain of ${LONG}`,
    [
      step(`s_${LONG}`, `Order\n${LONG}`),
      step("s_emoji", "\u{1f4e6}".repeat(130)),
      step("s_type", "Its type is long", { elementType: LONG }),
      step("s_at_the_cut", "x".repeat(120)),
      step("s_past_the_cut", "x".repeat(121)),
    ],
    [
      link(`c_${LONG}`, LONG, `s_${LONG}`, "s_emoji"),
      link("c_starts_as_one", `hierarchy ${LONG}`, "s_emoji", "s_type"),
      link("c_holds", "hierarchy", `s_${LONG}`, "s_type"),
    ],
  ),
  // ids written twice, connections without one and an id that is written as a made-up one is
  duplicates: chain(
    "Twice",
    [
      step("s_order", "Order"),
      step("s_order", "Order again"),
      step("s_pack", "Order"),
      step("c_one", "An element with a connection's id"),
    ],
    [
      link("c_one", "sequence", "s_order", "s_pack"),
      link("c_one", "hierarchy", "s_order", "s_pack"),
      { connectionType: "sequence", source: "s_order", target: "s_pack" },
      link("conn-2", "sequence", "s_pack", "s_order"),
      link(null, "hierarchy", "s_order", "s_pack"),
      link("s_pack", "sequence", "s_order", "s_pack"),
    ],
  ),
  // ends that name nothing, the same element twice, or a connection
  ends: chain(
    "Ends",
    [step("s_order", "Order"), step("s_pack", "Pack")],
    [
      link("c_target_gone", "sequence", "s_order", "s_gone"),
      link("c_source_gone", "hierarchy", "s_gone", "s_order"),
      link("c_both_gone", "assignment", "s_gone", "s_lost"),
      link("c_self", "hierarchy", "s_order", "s_order"),
      link("c_of_connection", "sequence", "c_self", "s_pack"),
      { id: "c_no_ends", connectionType: "hierarchy", waypoints: WAYPOINTS },
      { id: "c_no_target", connectionType: "sequence", source: "s_order", waypoints: WAYPOINTS },
    ],
  ),
  // steps under steps: several levels, one under two, one put under twice, a circle, an org unit among them
  hierarchy: chain(
    "Levels",
    [
      step("s_sell", "Sell"),
      step("s_offer", "Offer"),
      step("s_price", "Price"),
      step("s_discount", "Discount"),
      step("s_deliver", "Deliver"),
      step("o_sales", "Sales", { elementType: "orgUnit" }),
    ],
    [
      link("h_offer", "hierarchy", "s_sell", "s_offer"),
      link("h_price", "hierarchy", "s_offer", "s_price"),
      link("h_discount", "hierarchy", "s_price", "s_discount"),
      link("h_price_again", "hierarchy", "s_offer", "s_price"),
      link("h_price_two", "hierarchy", "s_deliver", "s_price"),
      link("h_circle", "hierarchy", "s_discount", "s_sell"),
      link("h_org", "hierarchy", "s_sell", "o_sales"),
      link("q_deliver", "sequence", "s_sell", "s_deliver"),
      link("a_sales", "assignment", "o_sales", "s_sell"),
    ],
  ),
  // what the schema model finds once the shape is right: reserved ids, and a connection the notation does not have
  invariants: chain(
    "Rules",
    [
      step("vc-root", "The diagram's own id"),
      step("__implicitroot_1", "The editor's own id"),
      step("toString", "An id every object has"),
      step("s_order", "Order"),
      step("o_sales", "Sales", { elementType: "orgUnit" }),
    ],
    [
      link("c_sequence", "sequence", "s_order", "o_sales"),
      link("c_assignment", "assignment", "s_order", "vc-root"),
      link("c_self", "sequence", "s_order", "s_order"),
    ],
  ),
  // a version no build knows yet: the schema model refuses the file, the graph is read all the same
  newer: JSON.stringify({ schemaVersion: 2, meta: { name: "Tomorrow's" }, elements: [step("s_order", "Order")] }),
  // fields the schema does not know, a key it refuses, and numbers out of its range
  fields: `{"schemaVersion":1,"meta":{"name":"Fields","__proto__":{"name":"Not this"}},"elements":[${JSON.stringify(
    step("s_order", "Order", { bounds: { ...BOUNDS, x: 1e12, depth: 3 }, color: "", owner: "Ann" }),
  )}],"connections":[]}`,
};

/** the texts that have no graph: reading one throws, by case name */
const WITHOUT_GRAPH: Readonly<Record<string, string>> = {
  blank: "",
  "no-json": '{ "elements": [ { "id": "s_secret", "name": } ] }',
  null: "null",
  "elements-object": '{"elements":{"s_order":{"elementType":"step"}}}',
  "elements-text": '{"elements":"step"}',
  "elements-false": '{"elements":false}',
  "element-null": JSON.stringify({ elements: [step("s_order", "Order"), null] }),
  "connections-number": '{"elements":[],"connections":4}',
  "connections-false": '{"elements":[],"connections":false}',
  "connection-null": JSON.stringify({ elements: [], connections: [null] }),
};

/** what designIQ's dispatch answers; a path, not the URL's pathname: on Windows that is "/D:/..." */
const GOLDEN_DIR = fileURLToPath(new URL("fixtures/dispatch-out/value-chain/", import.meta.url));

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Value Chain's graph and view are their goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("chains/x.vc.json", raw);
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

test("a text without a graph throws through designIQ's dispatch too", () => {
  for (const [name, raw] of Object.entries(WITHOUT_GRAPH)) {
    assert.throws(() => extractModelGraph("chains/x.vc.json", raw), Error, name);
  }
});

test("extract.ts and derive.ts read a Value Chain without its schema model and its engine, and the package's ./reading loads no zod", () => {
  const reading = /\/@miragon\/value-chain-operations\/dist\/reading\.js$/;
  const heavy = /\/@miragon\/(value-chain-operations\/dist\/(index|findings)\.js$|value-chain-schema-model\/)/;
  for (const module of ["../derive.ts", "../extract.ts"]) {
    const loaded = loadedBy(new URL(module, import.meta.url));
    assert.ok(
      loaded.some((url) => reading.test(url)),
      `${module} reads with the package's ./reading`,
    );
    assert.deepEqual(
      loaded.filter((url) => heavy.test(url)),
      [],
      module,
    );
  }
  // extract.ts loads zod with other notations' schema models, derive.ts none (context-map-golden.test.ts)
  assert.deepEqual(
    loadedBy(import.meta.resolve("@miragon/value-chain-operations/reading")).filter((url) =>
      /\/node_modules\/zod\//.test(url),
    ),
    [],
    "./reading",
  );
});
