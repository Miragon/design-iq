/**
 * The validator checks a Team Topology, a Context Map, a Value Chain or a
 * board with the schema model its canvas parses it with. The renderer apps/web draws
 * with pins its schema model exactly, so a renderer bump without the
 * validator's pin would let the save gate pass files the new canvas refuses
 * (#266): both move in one PR.
 * A Context Map it checks with the findings of Context Map's operations package
 * (@miragon/context-maps-operations, ADR 0011, S1), which pins its schema model
 * itself, so the validator pins the package and what is held to the renderer is
 * what the package resolves. Its other half, the graph, the derived view and the
 * outline, comes with it, whoever reads a map.
 * The CML serializer apps/web exports a Context Map with (#284) moves with
 * them: on a schema model of its own it would write a map by other patterns
 * and roles than the canvas draws. Read from the lockfile, whatever apps/web
 * declares itself.
 * The model engines designIQ local edits a Context Map, a Team Topology or a Value Chain with
 * (@designiq/model-engines/engines) read and write them with the same schema models,
 * on the zod that schema model resolves: an engine on another one would write a
 * file the canvas reads differently (docs/local-designiq-phase-2.md, "Exact pins").
 * Context Map's reading in @designiq/notations (reading/context-map/findings.ts, ADR 0011, S1)
 * finds what is wrong with a map with that schema model and zod too, the findings this validator
 * reports and its operations package will.
 * The model engines (@designiq/model-engines) read and write a decision with
 * dmn-moddle, so they pin the one dmn-js reads it with (through dmn-js-shared),
 * and check its FEEL cells with the feelin the decision analysis reads them with.
 * The Value Chain engine routes a connection as the renderer's layouter does,
 * which crops it at a shape with diagram-js's path-intersection: the kit the
 * engine routes with (@miragon/modeler-operations, its kit/manhattan.ts) resolves
 * the path-intersection that diagram-js resolves, or a route it writes would
 * differ from the canvas's by a pixel where the two intersect a curve differently.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

interface Lockfile {
  importers: Record<string, { dependencies?: Record<string, { version: string }> }>;
  snapshots: Record<string, { dependencies?: Record<string, string> }>;
}
const lock = parse(read("../../../pnpm-lock.yaml")) as Lockfile;
const validator = JSON.parse(read("../package.json")) as { dependencies: Record<string, string> };
const engines = JSON.parse(read("../../model-engines/package.json")) as { dependencies: Record<string, string> };
const decisions = JSON.parse(read("../../decisions/package.json")) as { dependencies: Record<string, string> };
const notations = JSON.parse(read("../../notations/package.json")) as { dependencies: Record<string, string> };

/** "0.11.2(zod@4.6.7)" → "0.11.2": a lockfile version without its peer suffix */
const bare = (version: string | undefined): string | undefined => version?.replace(/\(.*$/, "");

/** the schema model an apps/web dependency resolves, as the lockfile has it */
function schemaModelOf(pkg: string, schemaModel: string): string {
  const resolved = lock.importers["apps/web"]?.dependencies?.[pkg]?.version;
  assert.ok(resolved, `apps/web resolves ${pkg}`);
  const version = bare(lock.snapshots[`${pkg}@${resolved}`]?.dependencies?.[schemaModel]);
  assert.ok(version, `${pkg} depends on ${schemaModel}`);
  return version;
}

for (const [renderer, schemaModel] of [
  ["@miragon/team-topologies-renderer", "@miragon/team-topologies-schema-model"],
  ["@miragon/value-chain-renderer", "@miragon/value-chain-schema-model"],
  // the board's codec (@designiq/notations/codecs, inlined here) checks a board with it
  ["@miragon/board-renderer", "@miragon/board-schema-model"],
] as const) {
  test(`the validator pins the ${schemaModel} that apps/web's ${renderer} draws with`, () => {
    assert.equal(validator.dependencies[schemaModel], schemaModelOf(renderer, schemaModel));
  });
}

test("apps/web's @miragon/context-maps-cml writes CML from the schema model its Context Maps renderer draws with", () => {
  const schemaModel = "@miragon/context-maps-schema-model";
  assert.equal(
    schemaModelOf("@miragon/context-maps-cml", schemaModel),
    schemaModelOf("@miragon/context-maps-renderer", schemaModel),
  );
});

/**
 * the schema models an engine of @designiq/model-engines reads and writes its notation with, their renderers,
 * and whether the schema model resolves a zod the engines must share (the board's takes none)
 */
const ENGINE_SCHEMA_MODELS = [
  ["@miragon/context-maps-renderer", "@miragon/context-maps-schema-model", true],
  ["@miragon/value-chain-renderer", "@miragon/value-chain-schema-model", true],
  ["@miragon/team-topologies-renderer", "@miragon/team-topologies-schema-model", true],
  ["@miragon/board-renderer", "@miragon/board-schema-model", false],
] as const;

/** the zod a schema model's snapshot resolves, as the lockfile has it */
function zodOf(schemaModel: string, version: string): string {
  const key = Object.keys(lock.snapshots).find((k) => k.startsWith(`${schemaModel}@${version}(`));
  assert.ok(key, `the lockfile has a snapshot of ${schemaModel}@${version}`);
  const zod = bare(lock.snapshots[key]?.dependencies?.zod);
  assert.ok(zod, `${schemaModel} resolves zod`);
  return zod;
}

for (const [renderer, schemaModel, withZod] of ENGINE_SCHEMA_MODELS) {
  test(`the model engines pin the ${schemaModel} that apps/web's ${renderer} draws with${withZod ? ", and its zod" : ""}`, () => {
    const version = schemaModelOf(renderer, schemaModel);
    assert.equal(engines.dependencies[schemaModel], version, `@designiq/model-engines pins ${schemaModel} exactly`);
    if (withZod)
      assert.equal(engines.dependencies.zod, zodOf(schemaModel, version), "@designiq/model-engines pins its zod");
  });
}

test("@miragon/context-maps-operations, which the validator checks a Context Map with, resolves the schema model that apps/web's renderer draws with, and its zod", () => {
  const operations = "@miragon/context-maps-operations";
  const schemaModel = "@miragon/context-maps-schema-model";
  const version = schemaModelOf("@miragon/context-maps-renderer", schemaModel);
  const pinned = Object.entries(lock.importers).flatMap(([dir, { dependencies }]) => {
    const dep = dependencies?.[operations];
    return dep ? [{ dir, ...dep }] : [];
  });
  assert.ok(
    pinned.some(({ dir }) => dir === "packages/validator"),
    `the validator depends on ${operations}`,
  );
  for (const { dir, version: resolved } of pinned) {
    const snapshot = lock.snapshots[`${operations}@${resolved}`]?.dependencies;
    assert.equal(bare(snapshot?.[schemaModel]), version, `${dir}: ${schemaModel}`);
    assert.equal(bare(snapshot?.zod), zodOf(schemaModel, version), `${dir}: zod`);
  }
  assert.equal(validator.dependencies.zod, zodOf(schemaModel, version), "the validator provides that zod");
});

test("Context Map's reading in @designiq/notations pins the @miragon/context-maps-schema-model that apps/web's renderer draws with, and its zod", () => {
  const schemaModel = "@miragon/context-maps-schema-model";
  const version = schemaModelOf("@miragon/context-maps-renderer", schemaModel);
  assert.equal(notations.dependencies[schemaModel], version, `@designiq/notations pins ${schemaModel} exactly`);
  assert.equal(notations.dependencies.zod, zodOf(schemaModel, version), "@designiq/notations pins its zod");
});

test("@designiq/model-engines pins the dmn-moddle that apps/web's dmn-js reads a decision with (through dmn-js-shared)", () => {
  const dmnJs = lock.importers["apps/web"]?.dependencies?.["dmn-js"]?.version;
  assert.ok(dmnJs, "apps/web resolves dmn-js");
  const shared = bare(lock.snapshots[`dmn-js@${dmnJs}`]?.dependencies?.["dmn-js-shared"]);
  assert.ok(shared, "dmn-js depends on dmn-js-shared");
  const moddle = bare(lock.snapshots[`dmn-js-shared@${shared}`]?.dependencies?.["dmn-moddle"]);
  assert.ok(moddle, "dmn-js-shared depends on dmn-moddle");
  assert.equal(engines.dependencies["dmn-moddle"], moddle);
});

test("@designiq/model-engines checks FEEL cells with the feelin @designiq/decisions analyses them with", () => {
  assert.match(decisions.dependencies["feelin"] ?? "", /^\d+\.\d+\.\d+$/, "an exact pin");
  assert.equal(engines.dependencies["feelin"], decisions.dependencies["feelin"]);
});

test("the kit resolves the path-intersection that the diagram-js of apps/web's value-chain-renderer crops with", () => {
  const renderer = "@miragon/value-chain-renderer";
  const resolved = lock.importers["apps/web"]?.dependencies?.[renderer]?.version;
  assert.ok(resolved, `apps/web resolves ${renderer}`);
  const diagramJs = bare(lock.snapshots[`${renderer}@${resolved}`]?.dependencies?.["diagram-js"]);
  assert.ok(diagramJs, `${renderer} resolves diagram-js`);
  const version = bare(lock.snapshots[`diagram-js@${diagramJs}`]?.dependencies?.["path-intersection"]);
  assert.ok(version, `diagram-js ${diagramJs} depends on path-intersection`);
  const kit = "@miragon/modeler-operations";
  const kitVersion = engines.dependencies[kit];
  assert.ok(kitVersion, `@designiq/model-engines pins ${kit}`);
  const kitSnapshot = Object.entries(lock.snapshots).find(([key]) => bare(key) === `${kit}@${kitVersion}`)?.[1];
  assert.ok(kitSnapshot, `the lockfile resolves ${kit}@${kitVersion}`);
  assert.equal(bare(kitSnapshot.dependencies?.["path-intersection"]), version, `${kit} resolves path-intersection`);
});
