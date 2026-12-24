/**
 * What Context Map's reading-level tests read (ADR 0011, S1), declared so that Miragon/modeler-suite
 * copies it with them: the input files, the inputs by case, the maps whose outline is a golden and
 * the goldens, every file inside this package and named relative to this module's folder. designIQ's
 * own context-map-golden.test.ts reads the same inputs and holds designIQ's dispatch
 * (extractModelGraph, deriveView) to the same goldens but for the notation id.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** the files the inputs are read from */
export const INPUTS = ["./fixtures/conference.cm.json"] as const;

/** an input file's text */
const read = (path: (typeof INPUTS)[number]): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** the inputs, by case name */
export const CASES: Readonly<Record<string, string>> = {
  conference: read("./fixtures/conference.cm.json"),
  lenient: JSON.stringify({
    title: 7,
    contexts: [
      { id: "a", label: "A" },
      { label: "no id" },
      null,
      { id: "b", label: "B", subdomainType: "weird", team: "", position: { x: "1" } },
    ],
    relationships: [
      { from: "a", to: "b", pattern: "partnership", upstreamRoles: ["OHS", 3] },
      { id: "r2", from: "a", to: "ghost", pattern: "separate-ways", implementationTechnology: "gRPC" },
      "junk",
    ],
  }),
  array: "[]",
  string: '"text"',
  null: "null",
  number: "42",
};

/**
 * the maps whose outline (ContextMapOutline) is a golden: the conference map and the two of designIQ
 *  local's outline tests whose details are long (apps/local/test/outline-context-map.test.ts)
 */
export const OUTLINE_CASES: Readonly<Record<string, string>> = {
  conference: CASES.conference!,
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
};

// a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
export const GOLDEN_DIR = fileURLToPath(new URL("./fixtures/reading-out/context-map/", import.meta.url));

/** the goldens in GOLDEN_DIR: each case's graph and view, each outline case's NotationOutline */
export const GOLDENS: readonly string[] = [
  ...Object.keys(CASES).flatMap((name) => [`${name}.graph.json`, `${name}.view.json`]),
  ...Object.keys(OUTLINE_CASES).map((name) => `${name}.outline.json`),
];
