/**
 * Value Chain's outline, byte for byte (ADR 0011, S1): the whole OutlineResult of outline() in every
 * view that applies to a chain (overview, also cut to a small budget; element on a step, an org unit
 * and a connection; around, scope and find), on the shipped porter chain, on one with steps under
 * steps, connections that lead nowhere, types the notation does not have and texts past the cut, and
 * on one whose ids and names are written twice; the refusals of a view that is another notation's
 * and of a file that does not read (parseable JSON that is no object, a JSON error, a list with null
 * in it); and the NotationOutline each chain becomes (ValueChainOutline), which every view draws
 * from. outline-views matches lines and parts of lines; these goldens hold the whole answer, so a
 * move of the reading cannot change a byte unnoticed.
 *
 * One golden per case in test/fixtures/outline-out/value-chain/, written as
 * JSON.stringify(x, null, 2) and a line break, a Map as its entries: DESIGNIQ_OUTLINE_OUT=write
 * rewrites them. Their names carry no notation extension, and prettier leaves them alone
 * (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { extractModelGraph, type ModelGraph } from "@designiq/notations/extract";
import { ValueChainOutline } from "@designiq/notations/reading/value-chain/outline";

import { outline } from "../src/domain/outline/index.ts";
import type { OutlineView } from "../src/domain/outline/types.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const GOLDEN = join(import.meta.dirname, "fixtures", "outline-out", "value-chain");
const WRITE = process.env.DESIGNIQ_OUTLINE_OUT === "write";

const element = (id: string, elementType: string, name: string): object => ({
  id,
  elementType,
  name,
  bounds: { x: 0, y: 0, width: 160, height: 60 },
});
const connection = (id: string, connectionType: string, source: string, target: string): object => ({
  id,
  connectionType,
  source,
  target,
  waypoints: [
    { x: 0, y: 0 },
    { x: 9, y: 0 },
  ],
});

/** the chains, by name */
const CHAINS: Readonly<Record<string, string>> = {
  porter: readFileSync(join(REPO, "packages/notations/test/fixtures/porter.vc.json"), "utf8"),
  levels: JSON.stringify({
    schemaVersion: 1,
    meta: { name: "Levels" },
    elements: [
      element("s_sell", "step", "Sell"),
      element("s_offer", "step", "Offer"),
      element("s_price", "step", "Price"),
      element("s_deliver", "step", "Deliver"),
      element("s_long", "step", `Deliver ${"to every customer ".repeat(10)}`),
      element("o_sales", "orgUnit", "Sales"),
      element("x_supplier", "supplier", "Supplier"),
      element("x_constructor", "constructor", "Constructor"),
      element("x_long", "another type ".repeat(12), "A type past the cut"),
    ],
    connections: [
      connection("h_offer", "hierarchy", "s_sell", "s_offer"),
      connection("h_price", "hierarchy", "s_offer", "s_price"),
      connection("h_gone", "hierarchy", "s_offer", "s_gone"),
      connection("q_deliver", "sequence", "s_sell", "s_deliver"),
      connection("a_sales", "assignment", "o_sales", "s_sell"),
      connection("k_long", `sequence ${"y".repeat(200)}`, "s_deliver", "s_long"),
      { connectionType: "sequence", source: "s_long", target: "x_supplier" },
    ],
  }),
  twice: JSON.stringify({
    elements: [
      element("s_order", "step", "Order"),
      element("s_order", "step", "Order again"),
      element("s_pack", "step", "Pack"),
      element("s_wrap", "step", "Pack"),
      { elementType: "step", name: "No id" },
      { id: 7, elementType: { of: "an object" }, name: { of: "an object" } },
    ],
    connections: [
      connection("s_pack", "hierarchy", "s_order", "s_wrap"),
      connection("c_one", "sequence", "s_order", "s_pack"),
      connection("c_one", "sequence", "s_pack", "s_order"),
      {},
    ],
  }),
  empty: JSON.stringify({ schemaVersion: 1, meta: { name: "New value chain" }, elements: [], connections: [] }),
  "not-an-object": "[]",
  "json-error": '{\n  "elements": [\n    { "id": }\n  ]\n}\n',
  "null-element": '{\n  "elements": [null]\n}\n',
};

interface Case {
  readonly name: string;
  readonly chain: string;
  readonly view: OutlineView;
  readonly budget?: number;
}

const CASES: readonly Case[] = [
  { name: "porter.overview", chain: "porter", view: { kind: "overview" } },
  { name: "porter.overview-400", chain: "porter", view: { kind: "overview" }, budget: 400 },
  { name: "porter.element-step", chain: "porter", view: { kind: "element", id: "step-operations" } },
  { name: "porter.element-step-by-name", chain: "porter", view: { kind: "element", id: "marketing & sales" } },
  { name: "porter.element-org-unit", chain: "porter", view: { kind: "element", id: "org-development" } },
  { name: "porter.element-connection", chain: "porter", view: { kind: "element", id: "hier-1" } },
  { name: "porter.around", chain: "porter", view: { kind: "around", id: "step-operations" } },
  { name: "porter.around-2", chain: "porter", view: { kind: "around", id: "step-inbound", depth: 2 } },
  { name: "porter.scope", chain: "porter", view: { kind: "scope", id: "step-operations" } },
  { name: "porter.scope-empty", chain: "porter", view: { kind: "scope", id: "step-inbound" } },
  { name: "porter.find", chain: "porter", view: { kind: "find", text: "logistics" } },
  { name: "porter.find-type", chain: "porter", view: { kind: "find", text: "hierarchy" } },
  { name: "porter.unknown", chain: "porter", view: { kind: "element", id: "step-operation" } },
  { name: "porter.rules", chain: "porter", view: { kind: "rules" } },
  { name: "porter.section", chain: "porter", view: { kind: "section", id: "porter" } },
  { name: "levels.overview", chain: "levels", view: { kind: "overview" } },
  { name: "levels.overview-600", chain: "levels", view: { kind: "overview" }, budget: 600 },
  { name: "levels.element-long", chain: "levels", view: { kind: "element", id: "s_long" } },
  { name: "levels.element-other", chain: "levels", view: { kind: "element", id: "x_constructor" } },
  { name: "levels.element-connection-long", chain: "levels", view: { kind: "element", id: "k_long" } },
  { name: "levels.element-connection-without-id", chain: "levels", view: { kind: "element", id: "conn-6" } },
  { name: "levels.around-3", chain: "levels", view: { kind: "around", id: "o_sales", depth: 3 } },
  { name: "levels.scope", chain: "levels", view: { kind: "scope", id: "s_sell" } },
  { name: "levels.scope-gone", chain: "levels", view: { kind: "scope", id: "s_offer" } },
  { name: "twice.overview", chain: "twice", view: { kind: "overview" } },
  { name: "twice.element", chain: "twice", view: { kind: "element", id: "s_order" } },
  { name: "twice.element-of-both", chain: "twice", view: { kind: "element", id: "s_pack" } },
  { name: "twice.ambiguous", chain: "twice", view: { kind: "element", id: "Pack" } },
  { name: "twice.around", chain: "twice", view: { kind: "around", id: "s_order" } },
  { name: "twice.scope", chain: "twice", view: { kind: "scope", id: "s_order" } },
  { name: "empty.overview", chain: "empty", view: { kind: "overview" } },
  { name: "not-an-object.overview", chain: "not-an-object", view: { kind: "overview" } },
  { name: "json-error.overview", chain: "json-error", view: { kind: "overview" } },
  { name: "null-element.overview", chain: "null-element", view: { kind: "overview" } },
];

/** the chains that read, whose NotationOutline is a golden of its own */
const MODELS = ["porter", "levels", "twice", "empty"] as const;

/** a Map (what each step holds) as its entries: JSON would drop them */
const json = (value: unknown): string =>
  `${JSON.stringify(value, (_key, v: unknown) => (v instanceof Map ? [...v] : v), 2)}\n`;

test("Value Chain's outline in every view and its NotationOutline are their goldens (DESIGNIQ_OUTLINE_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const c of CASES) {
    const result = outline({
      notation: "value-chain",
      path: `chains/${c.chain}.vc.json`,
      text: CHAINS[c.chain]!,
      view: c.view,
      ...(c.budget === undefined ? {} : { budget: c.budget }),
    });
    expected.set(`${c.name}.json`, json(result));
  }
  for (const chain of MODELS) {
    const graph = extractModelGraph("value-chain", CHAINS[chain]!) as ModelGraph;
    expected.set(`${chain}.model.json`, json(new ValueChainOutline(graph).model()));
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
