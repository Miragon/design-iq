/**
 * checkSchemaModel — the Miragon JSON notations (.tt/.ttm.json, .cm.json,
 * .vc.json) checked with the schema model their canvas parses them with
 * (#266). Pinned here: every refusal of the schema model is an ERROR at its
 * JSON path, a Context Map's strategic-DDD rules are WARNs (the canvas
 * opens such a map and marks the finding), text that is no JSON keeps the
 * baseline finding, and the shipped templates and examples stay clean.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { templateFor } from "@designiq/notations/templates";

import { checkModel, checkModelBaseline, checkSchemaModel, type Finding } from "../src/validate.ts";
import { tempDir } from "./temp-dir.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const VALIDATE = resolve(HERE, "..", "src", "cli.ts");
const fixture = (path: string): string => readFileSync(resolve(HERE, path), "utf8");

/** [severity, ruleId, message] — the wire-visible part of a finding */
const brief = (findings: Finding[] | undefined): Array<[string, string, string]> =>
  (findings ?? []).map((f) => [f.severity, f.ruleId, f.message]);

const box = { position: { x: 0, y: 0 }, size: { width: 100, height: 50 } };

const teamTopology = (parts: {
  nodes?: unknown[];
  interactions?: unknown[];
  flows?: unknown[];
  annotations?: unknown[];
}): string =>
  JSON.stringify({ version: 3, title: "Teams", nodes: [], interactions: [], flows: [], annotations: [], ...parts });
const team = (id: string): object => ({ id, type: "stream-aligned", label: id, ...box });

const contextMap = (parts: { contexts?: unknown[]; relationships?: unknown[]; version?: number }): string =>
  JSON.stringify({ version: 1, title: "Map", contexts: [], relationships: [], ...parts });
const context = (id: string, extra: object = {}): object => ({ id, label: id, ...box, ...extra });

const valueChain = (parts: { elements?: unknown[]; connections?: unknown[] }): string =>
  JSON.stringify({ schemaVersion: 1, meta: { name: "Chain" }, elements: [], connections: [], ...parts });
const step = (id: string, bounds: object = { x: 0, y: 0, width: 160, height: 60 }): object => ({
  id,
  elementType: "step",
  name: id,
  bounds,
});
const sequence = (id: string, waypoints: unknown[]): object => ({
  id,
  connectionType: "sequence",
  source: "a",
  target: "b",
  waypoints,
});

test("team topology: duplicate and reserved ids are refused at their path", () => {
  const findings = checkSchemaModel(
    teamTopology({
      nodes: [team("a"), team("a"), team("tt-root"), team("__implicitroot_1"), team("assoc_note")],
      annotations: [{ id: "note", text: "n", ...box }],
    }),
    { file: "models/teams.tt", notation: "team-topology" },
  );
  assert.deepEqual(brief(findings), [
    [
      "ERROR",
      "team-topology/schema",
      'nodes[1].id: duplicate id "a"; ids must be unique across nodes, interactions, flows and annotations',
    ],
    ["ERROR", "team-topology/schema", 'nodes[2].id: "tt-root" is reserved for the diagram itself'],
    ["ERROR", "team-topology/schema", 'nodes[3].id: ids starting with "__implicitroot" are reserved'],
    ["ERROR", "team-topology/schema", 'nodes[4].id: "assoc_note" is reserved for the connector of annotation "note"'],
  ]);
  assert.ok(findings.every((f) => f.file === "models/teams.tt"));
});

test("team topology: a shape the schema rejects is an ERROR, the lenient migration still applies", () => {
  assert.deepEqual(
    brief(checkSchemaModel(teamTopology({ nodes: [{ id: "a", type: "squad" }] }), { notation: "team-topology" })),
    [
      [
        "ERROR",
        "team-topology/schema",
        'nodes[0].type: Invalid option: expected one of "stream-aligned"|"enabling"|"complicated-subsystem"|"platform"',
      ],
      ["ERROR", "team-topology/schema", "nodes[0].label: Invalid input: expected string, received undefined"],
      ["ERROR", "team-topology/schema", "nodes[0].position: Invalid input: expected object, received undefined"],
      ["ERROR", "team-topology/schema", "nodes[0].size: Invalid input: expected object, received undefined"],
    ],
  );
  assert.deepEqual(brief(checkSchemaModel("null", { notation: "team-topology" })), [
    ["ERROR", "team-topology/schema", "Invalid input: expected object, received null"],
  ]);
  // parseDocument migrates any object to a document, so "{}" is an empty topology
  assert.deepEqual(checkSchemaModel("{}", { notation: "team-topology" }), []);
});

test("team topology: unless the file is version 1, an interaction without position or size is refused; a version 1 edge is dropped", () => {
  const interactions = [
    { id: "edge", mode: "collaboration", source: "a", target: "b" },
    { id: "placed", mode: "facilitating", ...box },
    { id: "unsized", mode: "x-as-a-service", position: { x: 0, y: 0 } },
    { id: "pairing", mode: "pairing", ...box },
  ];
  const MODE = 'interactions[3].mode: Invalid option: expected one of "collaboration"|"x-as-a-service"|"facilitating"';
  const check = (version: unknown) =>
    brief(
      checkSchemaModel(JSON.stringify({ version, title: "Teams", nodes: [], interactions }), {
        notation: "team-topology",
      }),
    );
  // the canvas used to open these files without the interaction, and the next save wrote it out of the
  // file; only the number 1 marks the edge format, so a file without a version is refused too
  for (const version of [2, 3, undefined, 0, "1"]) {
    assert.deepEqual(
      check(version),
      [
        [
          "ERROR",
          "team-topology/schema",
          "interactions[0].position: Invalid input: expected object, received undefined",
        ],
        ["ERROR", "team-topology/schema", "interactions[0].size: Invalid input: expected object, received undefined"],
        ["ERROR", "team-topology/schema", "interactions[2].size: Invalid input: expected object, received undefined"],
        ["ERROR", "team-topology/schema", MODE],
      ],
      `version ${String(version)}`,
    );
  }
  // a version 1 file drops every interaction without geometry, and names
  // what follows at its index in the file
  assert.deepEqual(check(1), [["ERROR", "team-topology/schema", MODE]]);
});

/** a team or interaction at x, y with its own size */
const placedAt = (x: number, y: number, width: number, height: number) => ({
  position: { x, y },
  size: { width, height },
});
const typed = (id: string, type: string, x: number, y: number, width = 100, height = 50): object => ({
  id,
  type,
  label: id,
  ...placedAt(x, y, width, height),
});
const talk = (id: string, mode: string, x: number, y: number, width = 20, height = 20): object => ({
  id,
  mode,
  ...placedAt(x, y, width, height),
});

test("team topology: an interaction not seated on two teams is a WARN that names the gap it sits in", () => {
  const corridor = checkSchemaModel(fixture("../../notations/test/fixtures/team-topology.corridor.tt"), {
    file: "models/teams.tt",
    notation: "team-topology",
  });
  assert.deepEqual(brief(corridor), [
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "int-payments-om" sits in the gap between "team-order-management" and "team-payments-platform" without overlapping either: place it over the edges of both',
    ],
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "int-payments-cx" sits in the gap between "team-customer-experience" and "team-payments-platform" without overlapping either: place it over the edges of both',
    ],
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "int-pe-om" sits in the gap between "team-process-excellence" and "team-order-management" without overlapping either: place it over the edges of both',
    ],
  ]);
  assert.ok(corridor.every((f) => f.file === "models/teams.tt"));

  const loose = teamTopology({
    nodes: [
      typed("a", "stream-aligned", 0, 0),
      typed("b", "stream-aligned", 200, 0),
      typed("c", "platform", 0, 200, 300),
    ],
    interactions: [
      talk("one", "collaboration", 90, 20),
      talk("three", "collaboration", 50, 20, 200, 200),
      talk("away", "facilitating", 900, 900),
    ],
  });
  assert.deepEqual(brief(checkSchemaModel(loose, { notation: "team-topology" })), [
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "one" is not seated on two teams (it overlaps only "a"), so the teams it connects are unknown',
    ],
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "three" is not seated on two teams (it overlaps 3 teams: "a", "b", "c"), so the teams it connects are unknown',
    ],
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "away" is not seated on two teams (it overlaps no team and lies in no single gap between two), so the teams it connects are unknown',
    ],
  ]);
});

test("team topology: an interaction between two teams inside a platform is seated on those two, the platform around them no third", () => {
  const nodes = [
    typed("lane", "stream-aligned", 0, 0, 600, 100),
    typed("grp", "platform", 0, 150, 600, 260),
    typed("runtime", "platform", 40, 300, 240, 90),
    typed("maps", "platform", 320, 300, 240, 90),
  ];
  const inside = teamTopology({
    nodes,
    interactions: [
      talk("together", "collaboration", 260, 320, 80, 40),
      talk("service", "x-as-a-service", 260, 90, 80, 80),
    ],
  });
  assert.deepEqual(brief(checkSchemaModel(inside, { notation: "team-topology" })), []);
  const once = teamTopology({
    nodes,
    interactions: [talk("edge", "collaboration", 20, 330, 40, 40), talk("all", "collaboration", 100, 90, 300, 220)],
  });
  assert.deepEqual(brief(checkSchemaModel(once, { notation: "team-topology" })), [
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "edge" is not seated on two teams (it overlaps only "runtime", not counting "grp" drawn around it), so the teams it connects are unknown',
    ],
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "all" is not seated on two teams (it overlaps 3 teams: "lane", "runtime", "maps", not counting "grp" drawn around others), so the teams it connects are unknown',
    ],
  ]);
});

test("team topology: an interaction in the gap below a stream-aligned team names that gap, not the wider one across it", () => {
  // sample.tt with int_platform_checkout dragged off its teams into the 54 wide gap between
  // team_checkout and team_platform; team_test_automation and team_fraud face across it 690 apart
  const sample = JSON.parse(fixture("../../notations/test/fixtures/sample.tt"));
  const moved = sample.interactions.find((i: { id: string }) => i.id === "int_platform_checkout");
  moved.position = { x: 636, y: 300 };
  moved.size = { width: 88, height: 50 };
  assert.deepEqual(brief(checkSchemaModel(JSON.stringify(sample), { notation: "team-topology" })), [
    [
      "WARN",
      "team-topology/interaction-ends",
      'interaction "int_platform_checkout" sits in the gap between "team_checkout" and "team_platform" without overlapping either: place it over the edges of both',
    ],
  ]);
});

test("team topology: a second interaction on a pair and an x-as-a-service under its consumer are WARNs", () => {
  const doc = teamTopology({
    nodes: [
      typed("app", "stream-aligned", 0, 0, 300),
      typed("platform", "platform", 0, 200, 300),
      typed("ops", "platform", 400, 0, 100),
      typed("shop", "stream-aligned", 400, 200, 100),
    ],
    interactions: [
      talk("svc", "x-as-a-service", 100, 40, 40, 180),
      talk("pairing", "collaboration", 200, 40, 40, 180),
      // the platform is the upper team: drawn apex up, the glyph says shop provides to ops
      talk("upside", "x-as-a-service", 430, 40, 40, 180),
      // side by side: no upper team, no direction
      talk("beside", "x-as-a-service", 290, 10, 120, 20),
    ],
  });
  assert.deepEqual(brief(checkSchemaModel(doc, { notation: "team-topology" })), [
    [
      "WARN",
      "team-topology/interaction-duplicate",
      'interaction "pairing" connects "app" and "platform", which interaction "svc" connects already',
    ],
    [
      "WARN",
      "team-topology/interaction-direction",
      'x-as-a-service interaction "upside" has the platform team "ops" above "shop": the provider sits below the team it serves, so it reads as "shop" providing to "ops"',
    ],
  ]);
});

test("team topology: the interaction rules run on a document its schema model takes, never beside its refusal", () => {
  const refused = teamTopology({
    nodes: [typed("a", "stream-aligned", 0, 0), typed("a", "stream-aligned", 200, 0)],
    interactions: [talk("loose", "collaboration", 900, 900)],
  });
  assert.deepEqual(
    brief(checkSchemaModel(refused, { notation: "team-topology" })).map(([severity, ruleId]) => [severity, ruleId]),
    [["ERROR", "team-topology/schema"]],
  );
});

test("context map: a list, a newer version, a coordinate or size out of range and reserved ids are refused", () => {
  const check = (raw: string) => brief(checkSchemaModel(raw, { file: "models/m.cm.json", notation: "context-map" }));
  assert.deepEqual(check("[]"), [["ERROR", "context-map/schema", "(root): expected an object, got a list"]]);
  assert.deepEqual(check(contextMap({ version: 2 })), [
    [
      "ERROR",
      "context-map/schema",
      "version: 2 is newer than this modeler reads (1); update the modeler to open this file",
    ],
  ]);
  assert.deepEqual(
    check(
      contextMap({ contexts: [context("a", { position: { x: 1_000_001, y: 0 }, size: { width: 2e6, height: 50 } })] }),
    ),
    [
      ["ERROR", "context-map/schema", "contexts.0.position.x: Too big: expected number to be <=1000000"],
      ["ERROR", "context-map/schema", "contexts.0.size.width: Too big: expected number to be <=1000000"],
    ],
  );
  assert.deepEqual(check(contextMap({ contexts: [context("cm-root"), context("__implicitroot_2")] })), [
    ["ERROR", "context-map/schema", 'contexts.0.id: the id "cm-root" is reserved for the diagram itself'],
    ["ERROR", "context-map/schema", 'contexts.1.id: the id "__implicitroot_2" is reserved for the diagram itself'],
  ]);
});

test("context map: a repeated id is refused like the canvas refuses it, at the repeat's path; the advisory rules only warn", () => {
  const repeat = (path: string, id: string): [string, string, string] => [
    "ERROR",
    "context-map/schema",
    `${path}: duplicate id "${id}"; ids must be unique across contexts and relationships`,
  ];
  const duplicate = contextMap({
    contexts: [context("a"), context("a")],
    relationships: [{ id: "a", from: "a", to: "a", pattern: "partnership" }],
  });
  assert.deepEqual(brief(checkSchemaModel(duplicate, { notation: "context-map" })), [
    repeat("contexts.1.id", "a"),
    repeat("relationships.0.id", "a"),
  ]);
  const repeats = contextMap({
    contexts: [context("a"), context("b"), context("a")],
    relationships: [
      { id: "r", from: "a", to: "b", pattern: "partnership" },
      { id: "r", from: "b", to: "a", pattern: "partnership" },
    ],
  });
  assert.deepEqual(brief(checkSchemaModel(repeats, { notation: "context-map" })), [
    repeat("contexts.2.id", "a"),
    repeat("relationships.1.id", "r"),
  ]);
  // in the same round as a sibling field's error: fixing that one brings up no new error
  assert.deepEqual(
    brief(
      checkSchemaModel(contextMap({ contexts: [context("a", { label: 3 }), context("a")] }), {
        notation: "context-map",
      }),
    ),
    [
      ["ERROR", "context-map/schema", "contexts.0.label: Invalid input: expected string, received number"],
      repeat("contexts.1.id", "a"),
    ],
  );
  // the self-relationship is one of ContextMap.validate's errors, but the
  // canvas opens such a map and marks it: no refusal
  assert.deepEqual(
    brief(
      checkSchemaModel(
        contextMap({
          contexts: [context("a")],
          relationships: [{ id: "r", from: "a", to: "a", pattern: "partnership" }],
        }),
        { notation: "context-map" },
      ),
    ),
    [["WARN", "context-map/semantics", 'relationship "r": Connects a context to itself. (no-self-relationship)']],
  );

  const advisory = contextMap({
    contexts: [context("billing"), context("orders", { subdomainType: "core" })],
    relationships: [
      { id: "r1", from: "billing", to: "orders", pattern: "upstream-downstream", downstreamRoles: ["ACL", "CF"] },
      { id: "r2", from: "billing", to: "shipping", pattern: "partnership" },
    ],
  });
  assert.deepEqual(brief(checkSchemaModel(advisory, { notation: "context-map" })), [
    ["WARN", "context-map/semantics", 'relationship "r1": ACL and CF are combined; choose one. (protect-or-conform)'],
    ["WARN", "context-map/semantics", 'relationship "r2": References unknown context "shipping". (endpoints-on-map)'],
    [
      "WARN",
      "context-map/semantics",
      'relationship "r1": Core domain "orders" conforms (CF) to "billing"; protect the core with an ACL instead. (protect-the-core)',
    ],
  ]);
});

test("team topology and context map: an id that names a built-in object property is refused at its path", () => {
  // the canvases keep their elements in a plain object, so such an id fails the import;
  // each schema model words it the way its canvas does
  const builtIn = (path: string, id: string): string =>
    `${path}: the id "${id}" is reserved: it names a built-in property of JavaScript objects`;
  const ttBuiltIn = (path: string, id: string): string =>
    `${path}: "${id}" is reserved: it names a built-in property of JavaScript objects`;
  assert.deepEqual(
    brief(
      checkSchemaModel(
        teamTopology({
          nodes: [team("constructor"), team("constructorTeam")],
          interactions: [{ id: "toString", mode: "collaboration", ...box }],
          flows: [{ id: "valueOf", ...box }],
          annotations: [{ id: "__proto__", text: "n", ...box }],
        }),
        { notation: "team-topology" },
      ),
    ),
    [
      ["ERROR", "team-topology/schema", ttBuiltIn("nodes[0].id", "constructor")],
      ["ERROR", "team-topology/schema", ttBuiltIn("interactions[0].id", "toString")],
      ["ERROR", "team-topology/schema", ttBuiltIn("flows[0].id", "valueOf")],
      ["ERROR", "team-topology/schema", ttBuiltIn("annotations[0].id", "__proto__")],
    ],
  );
  assert.deepEqual(
    brief(
      checkSchemaModel(
        contextMap({
          contexts: [context("billing"), context("hasOwnProperty")],
          relationships: [{ id: "isPrototypeOf", from: "billing", to: "hasOwnProperty", pattern: "partnership" }],
        }),
        { notation: "context-map" },
      ),
    ),
    [
      ["ERROR", "context-map/schema", builtIn("contexts.1.id", "hasOwnProperty")],
      ["ERROR", "context-map/schema", builtIn("relationships.0.id", "isPrototypeOf")],
    ],
  );
  // a context map names them in the same round as its own reserved ids and a sibling field's error
  assert.deepEqual(
    brief(
      checkSchemaModel(contextMap({ contexts: [context("toString", { label: 3 }), context("cm-root")] }), {
        notation: "context-map",
      }),
    ),
    [
      ["ERROR", "context-map/schema", builtIn("contexts.0.id", "toString")],
      ["ERROR", "context-map/schema", "contexts.0.label: Invalid input: expected string, received number"],
      ["ERROR", "context-map/schema", 'contexts.1.id: the id "cm-root" is reserved for the diagram itself'],
    ],
  );
  // …but not in a file refused as a whole
  assert.deepEqual(
    brief(checkSchemaModel(contextMap({ version: 2, contexts: [context("toString")] }), { notation: "context-map" })),
    [
      [
        "ERROR",
        "context-map/schema",
        "version: 2 is newer than this modeler reads (1); update the modeler to open this file",
      ],
    ],
  );
});

test("value chain: reserved ids, extra keys in bounds and waypoints, far coordinates and __proto__ are refused", () => {
  const check = (raw: string) => brief(checkSchemaModel(raw, { file: "models/c.vc.json", notation: "value-chain" }));
  assert.deepEqual(check(valueChain({ elements: [step("vc-root"), step("__implicitroot_1"), step("constructor")] })), [
    ["ERROR", "value-chain/schema", 'elements.0.id: Id "vc-root" is reserved for the diagram itself.'],
    ["ERROR", "value-chain/schema", 'elements.1.id: Id "__implicitroot_1" is reserved for the diagram itself.'],
    [
      "ERROR",
      "value-chain/schema",
      'elements.2.id: Id "constructor" is reserved: it names a built-in property of JavaScript objects.',
    ],
  ]);
  assert.deepEqual(
    check(
      valueChain({
        elements: [
          step("a", { x: 0, y: 0, width: 160, height: 60, depth: 1 }),
          step("b", { x: 2e9, y: 0, width: 160, height: 60 }),
        ],
        connections: [
          sequence("c", [
            { x: 0, y: 0, z: 1 },
            { x: 1, y: 1 },
          ]),
        ],
      }),
    ),
    [
      ["ERROR", "value-chain/schema", 'elements.0.bounds: Unrecognized key: "depth"'],
      ["ERROR", "value-chain/schema", "elements.1.bounds.x: Too big: expected number to be <=1000000000"],
      ["ERROR", "value-chain/schema", 'connections.0.waypoints.0: Unrecognized key: "z"'],
    ],
  );
  assert.deepEqual(
    check('{"schemaVersion": 1, "meta": {"name": "x", "__proto__": {}}, "elements": [], "connections": []}'),
    [["ERROR", "value-chain/schema", 'meta.__proto__: The key "__proto__" is not allowed.']],
  );
  assert.deepEqual(check(valueChain({ elements: [step("a"), step("a")] })), [
    ["ERROR", "value-chain/schema", 'elements.1.id: Duplicate id "a" in document.'],
  ]);
});

/** a valid value chain carrying a list nested `depth` levels deep */
const deepValueChain = (depth: number): string =>
  valueChain({}).replace(/}$/, `, "extra": ${"[".repeat(depth)}${"]".repeat(depth)}}`);

test("a document nested too deep for its schema model is one ERROR at the first level too deep, not a crash", () => {
  const [finding, ...more] = brief(checkSchemaModel(deepValueChain(50_000), { notation: "value-chain" }));
  assert.deepEqual(more, []);
  assert.deepEqual(finding?.slice(0, 2), ["ERROR", "value-chain/schema"]);
  assert.match(finding?.[2] ?? "", /^extra(\.0)+: Objects and arrays may nest at most 100 levels deep\.$/);
  assert.deepEqual(checkSchemaModel(deepValueChain(10), { notation: "value-chain" }), []);
});

/** a foreign field nested `depth` levels deep on the first team or context */
const deepForeignField = (json: string, depth: number): string =>
  json.replace(/"label":/, `"extra": ${'{"a":'.repeat(depth)}1${"}".repeat(depth)}, "label":`);

test("a Team Topology or Context Map nested deeper than 100 levels is one ERROR at the first level too deep", () => {
  for (const [notation, json, ruleId] of [
    ["team-topology", teamTopology({ nodes: [team("a")] }), "team-topology/schema"],
    ["context-map", contextMap({ contexts: [context("a")] }), "context-map/schema"],
  ] as const) {
    // the document, its list and the team or context are the first three levels
    assert.deepEqual(checkSchemaModel(deepForeignField(json, 97), { notation }), [], notation);
    for (const depth of [98, 50_000]) {
      const [finding, ...more] = brief(checkSchemaModel(deepForeignField(json, depth), { notation }));
      assert.deepEqual(more, [], `${notation}, ${depth}`);
      assert.deepEqual(finding?.slice(0, 2), ["ERROR", ruleId], `${notation}, ${depth}`);
      const [path, message] = (finding?.[2] ?? "").split(": ");
      if (notation === "team-topology") {
        // the notation's findings name a path by its first four keys
        assert.equal(path, "nodes[0].extra.a…", `${notation}, ${depth}`);
      } else {
        assert.match(path ?? "", /^contexts\.0\.extra(\.a)+$/, `${notation}, ${depth}`);
        assert.equal(path?.split(".").length, 100, `${notation}, ${depth}: the path of level 101`);
      }
      assert.equal(message, "objects and arrays may nest at most 100 levels deep", `${notation}, ${depth}`);
    }
  }
});

test("text that is no JSON keeps the baseline finding, whatever the notation", () => {
  for (const [notation, file] of [
    ["team-topology", "t.tt"],
    ["context-map", "m.cm.json"],
    ["value-chain", "c.vc.json"],
  ] as const) {
    assert.deepEqual(
      checkSchemaModel("{ broken", { file, notation }),
      checkModelBaseline("{ broken", { file, notation }),
    );
    assert.equal(checkSchemaModel("", { file, notation })[0]?.ruleId, "baseline/parse", notation);
  }
  // a notation without a schema model is the baseline alone
  assert.deepEqual(checkSchemaModel("component Tea [0.5, 0.5]", { notation: "wardley" }), []);
  // validate_model passes an agent's `notation` through: an id that names an
  // object built-in is an unknown notation, not a schema check, and checkModel
  // leaves it unchecked rather than passing it, even for a path the gate checks
  for (const notation of ["constructor", "toString", "__proto__", "hasOwnProperty", "team-topologies", "tt"]) {
    assert.deepEqual(checkSchemaModel("{}", { notation }), [], notation);
    assert.equal(checkModel("{}", { path: "<model>", notation }), undefined, notation);
    assert.equal(checkModel("{{{", { path: "models/teams.tt", notation }), undefined, notation);
  }
  assert.deepEqual(checkSchemaModel("<a", { notation: "bpmn" }), checkModelBaseline("<a", { notation: "bpmn" }));
});

test("the blank templates and the shipped examples are clean", () => {
  assert.deepEqual(checkModel(templateFor("team-topology", "t", "Teams") ?? "", { path: "t.tt" }), []);
  assert.deepEqual(checkModel(templateFor("context-map", "m", "Map") ?? "", { path: "m.cm.json" }), []);
  assert.deepEqual(checkModel(fixture("../../notations/test/fixtures/sample.tt"), { path: "t.tt" }), []);
  assert.deepEqual(checkModel(fixture("../../notations/test/fixtures/conference.cm.json"), { path: "m.cm.json" }), []);
  assert.deepEqual(checkModel(fixture("../../notations/test/fixtures/porter.vc.json"), { path: "c.vc.json" }), []);
  assert.deepEqual(checkModel(fixture("fixtures/content-repo/landscape/team-topology.tt"), { path: "t.ttm.json" }), []);
  assert.deepEqual(
    checkModel(fixture("fixtures/content-repo/landscape/value-chain.vc.json"), { path: "c.vc.json" }),
    [],
  );
});

test("the CLI fails on what a canvas refuses and passes an advisory context-map finding", () => {
  const dir = tempDir("validator-schema-");
  writeFileSync(join(dir, "designiq.yml"), "models: models\n");
  mkdirSync(join(dir, "models"));
  const write = (name: string, content: string): void => writeFileSync(join(dir, "models", name), content);
  write("teams.tt", teamTopology({ nodes: [team("a"), team("a")] }));
  write("map.cm.json", contextMap({ contexts: [context("cm-root")] }));
  write("chain.vc.json", valueChain({ elements: [step("vc-root")] }));
  write("advisory.cm.json", contextMap({ relationships: [{ id: "r", from: "x", to: "y", pattern: "partnership" }] }));
  write("deep.vc.json", deepValueChain(50_000));

  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [VALIDATE, "--root", dir, ...args], { encoding: "utf8" });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const all = run();
  assert.equal(all.status, 1, all.out);
  assert.match(all.out, /\[ERROR\] models\/teams\.tt: nodes\[1\]\.id: duplicate id "a"/);
  assert.match(all.out, /\[ERROR\] models\/map\.cm\.json: contexts\.0\.id: the id "cm-root" is reserved/);
  assert.match(all.out, /\[ERROR\] models\/chain\.vc\.json: elements\.0\.id: Id "vc-root" is reserved/);
  assert.match(all.out, /\[WARN\] models\/advisory\.cm\.json: relationship "r": References unknown context "x"/);
  assert.match(
    all.out,
    /\[ERROR\] models\/deep\.vc\.json: extra(\.0)+: Objects and arrays may nest at most 100 levels/,
  );
  assert.match(all.out, /4 error\(s\), 2 warning\(s\) — FAIL \(0 process\(es\), 5 other model\(s\) checked\)/);

  const advisory = run("advisory");
  assert.equal(advisory.status, 0, advisory.out);
  assert.match(advisory.out, /0 error\(s\), 2 warning\(s\) — OK/);
});

test("the CLI passes a Team Topology whose interactions only warn", () => {
  const dir = tempDir("validator-interactions-");
  writeFileSync(join(dir, "designiq.yml"), "models: models\n");
  mkdirSync(join(dir, "models"));
  writeFileSync(join(dir, "models", "teams.tt"), fixture("../../notations/test/fixtures/team-topology.corridor.tt"));
  const r = spawnSync(process.execPath, [VALIDATE, "--root", dir], { encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, out);
  assert.match(out, /\[WARN\] models\/teams\.tt: interaction "int-pe-om" sits in the gap between/);
  assert.match(out, /0 error\(s\), 3 warning\(s\) \u2014 OK/);
});
