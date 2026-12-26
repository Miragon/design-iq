/**
 * Context Map's outline, byte for byte (ADR 0011, S1): the whole OutlineResult of outline() in
 * every view that applies to a map (overview, also cut to a small budget; element on a context and
 * on a relationship; around, scope and find), on the shipped conference map and the two maps of
 * outline-views.test.ts whose details are long (orders, roles), and the two refusals of a file that
 * does not read (parseable JSON that is no object, a JSON error); and the NotationOutline each map
 * becomes (ContextMapOutline), which every view draws from. outline-views matches lines and parts of
 * lines; these goldens hold the whole answer, so a move of the reading cannot change a byte
 * unnoticed.
 *
 * One golden per case in test/fixtures/outline-out/context-map/, written as
 * JSON.stringify(x, null, 2) and a line break: DESIGNIQ_OUTLINE_OUT=write rewrites them. Their
 * names carry no notation extension, and prettier leaves them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { extractModelGraph, type ModelGraph } from "@designiq/notations/extract";
import { ContextMapOutline } from "@designiq/notations/reading/context-map/outline";

import { outline } from "../src/domain/outline/index.ts";
import type { OutlineView } from "../src/domain/outline/types.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const GOLDEN = join(import.meta.dirname, "fixtures", "outline-out", "context-map");
const WRITE = process.env.DESIGNIQ_OUTLINE_OUT === "write";

/** the maps, by name: the shipped example and the two of outline-views.test.ts whose details are long */
const MAPS: Readonly<Record<string, string>> = {
  conference: readFileSync(join(REPO, "packages/notations/test/fixtures/conference.cm.json"), "utf8"),
  orders: JSON.stringify({
    version: 1,
    title: "Orders",
    contexts: [
      { id: "billing", label: "Billing", position: { x: 0, y: 0 }, size: { width: 9, height: 9 } },
      { id: "orders", label: "Orders", position: { x: 20, y: 0 }, size: { width: 9, height: 9 } },
    ],
    relationships: [
      {
        id: "rel_orders_billing",
        from: "orders",
        to: "billing",
        pattern: "customer-supplier",
        upstreamRoles: ["OHS", "PL"],
        downstreamRoles: ["ACL", "CF"],
        implementationTechnology: "REST over HTTPS with OAuth2 client credentials and JSON",
      },
    ],
  }),
  roles: JSON.stringify({
    version: 1,
    contexts: [
      { id: "a", label: "A", position: { x: 0, y: 0 }, size: { width: 9, height: 9 } },
      { id: "b", label: "B", position: { x: 20, y: 0 }, size: { width: 9, height: 9 } },
    ],
    relationships: [
      {
        id: "rel_ab",
        from: "a",
        to: "b",
        pattern: `customer-supplier ${"y".repeat(200)}`,
        upstreamRoles: Array.from({ length: 12 }, (_, i) => `R${i + 1}`),
        implementationTechnology: "gRPC",
      },
    ],
  }),
  "not-an-object": "[]",
  "json-error": '{\n  "contexts": [\n    { "id": }\n  ]\n}\n',
};

interface Case {
  readonly name: string;
  readonly map: string;
  readonly view: OutlineView;
  readonly budget?: number;
}

const CASES: readonly Case[] = [
  { name: "conference.overview", map: "conference", view: { kind: "overview" } },
  { name: "conference.overview-600", map: "conference", view: { kind: "overview" }, budget: 600 },
  { name: "conference.element-context", map: "conference", view: { kind: "element", id: "ctx_schedule" } },
  { name: "conference.element-relationship", map: "conference", view: { kind: "element", id: "rel_auth_cfp" } },
  { name: "conference.around", map: "conference", view: { kind: "around", id: "ctx_schedule" } },
  { name: "conference.around-2", map: "conference", view: { kind: "around", id: "ctx_auth", depth: 2 } },
  { name: "conference.scope", map: "conference", view: { kind: "scope", id: "ctx_submission" } },
  { name: "conference.find", map: "conference", view: { kind: "find", text: "submission" } },
  { name: "orders.overview", map: "orders", view: { kind: "overview" } },
  { name: "orders.element", map: "orders", view: { kind: "element", id: "rel_orders_billing" } },
  { name: "roles.overview", map: "roles", view: { kind: "overview" } },
  { name: "roles.element", map: "roles", view: { kind: "element", id: "rel_ab" } },
  { name: "not-an-object.overview", map: "not-an-object", view: { kind: "overview" } },
  { name: "json-error.overview", map: "json-error", view: { kind: "overview" } },
];

/** the maps that read, whose NotationOutline is a golden of its own */
const MODELS = ["conference", "orders", "roles"] as const;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Context Map's outline in every view and its NotationOutline are their goldens (DESIGNIQ_OUTLINE_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const c of CASES) {
    const result = outline({
      notation: "context-map",
      path: `maps/${c.map}.cm.json`,
      text: MAPS[c.map]!,
      view: c.view,
      ...(c.budget === undefined ? {} : { budget: c.budget }),
    });
    expected.set(`${c.name}.json`, json(result));
  }
  for (const map of MODELS) {
    const graph = extractModelGraph("context-map", MAPS[map]!) as ModelGraph;
    expected.set(`${map}.model.json`, json(new ContextMapOutline(graph).model()));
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
