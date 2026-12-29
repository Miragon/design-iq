/**
 * The validator checks a Team Topology, a Context Map, a Value Chain or a
 * board with the schema model its canvas parses it with. The renderer apps/web draws
 * with pins its schema model exactly, so a renderer bump without the
 * validator's pin would let the save gate pass files the new canvas refuses
 * (#266): both move in one PR.
 * A Context Map, a board and a Value Chain it checks with the findings of their
 * operations packages (@miragon/context-maps-operations, @miragon/board-operations,
 * @miragon/value-chain-operations: ADR 0011, S1), each of which pins its schema model
 * itself, so the validator pins the package and what is held to the renderer is what
 * the package resolves, for every package that takes its engine, its findings or its
 * reading. The board's schema model the validator pins besides: the board's codec,
 * which it inlines, reads and writes a board with it.
 * A Team Topology it checks with the findings of its reading in @designiq/notations
 * (reading/team-topology/findings.ts, ADR 0011, S1), which it inlines and which find what is wrong
 * with a topology with that schema model and zod: notations pins them too.
 * The CML serializer apps/web exports a Context Map with (#284) moves with
 * them: on a schema model of its own it would write a map by other patterns
 * and roles than the canvas draws. Read from the lockfile, whatever apps/web
 * declares itself.
 * The model engines designIQ local edits a Context Map, a Team Topology or a Value Chain with
 * (@designiq/model-engines/engines) read and write them with the same schema models,
 * on the zod that schema model resolves: an engine on another one would write a
 * file the canvas reads differently (docs/local-designiq-phase-2.md, "Exact pins").
 * Context Map's engine, the Board's and Value Chain's are the operations packages', so their
 * schema models are those packages' too, and the tests that build their models with a schema model itself
 * pin the same one.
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
type Manifest = { dependencies: Record<string, string>; devDependencies: Record<string, string> };
const lock = parse(read("../../../pnpm-lock.yaml")) as Lockfile;
const validator = JSON.parse(read("../package.json")) as { dependencies: Record<string, string> };
const engines = JSON.parse(read("../../model-engines/package.json")) as Manifest;
const decisions = JSON.parse(read("../../decisions/package.json")) as { dependencies: Record<string, string> };
const notations = JSON.parse(read("../../notations/package.json")) as Manifest;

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
 * the schema models an engine of @designiq/model-engines reads and writes its notation with, and their renderers.
 * Context Map's engine, the Board's and Value Chain's are packages, which bring their own: the tests after these
 * hold them
 */
const ENGINE_SCHEMA_MODELS = [["@miragon/team-topologies-renderer", "@miragon/team-topologies-schema-model"]] as const;

/** the zod a schema model's snapshot resolves, as the lockfile has it */
function zodOf(schemaModel: string, version: string): string {
  const key = Object.keys(lock.snapshots).find((k) => k.startsWith(`${schemaModel}@${version}(`));
  assert.ok(key, `the lockfile has a snapshot of ${schemaModel}@${version}`);
  const zod = bare(lock.snapshots[key]?.dependencies?.zod);
  assert.ok(zod, `${schemaModel} resolves zod`);
  return zod;
}

for (const [renderer, schemaModel] of ENGINE_SCHEMA_MODELS) {
  test(`the model engines pin the ${schemaModel} that apps/web's ${renderer} draws with, and its zod`, () => {
    const version = schemaModelOf(renderer, schemaModel);
    assert.equal(engines.dependencies[schemaModel], version, `@designiq/model-engines pins ${schemaModel} exactly`);
    assert.equal(engines.dependencies.zod, zodOf(schemaModel, version), "@designiq/model-engines pins its zod");
  });
}

/** the zod the workspace is on, by the schema model of Context Map: the Board's takes none, its package's ops do */
const workspaceZod = (): string => {
  const schemaModel = "@miragon/context-maps-schema-model";
  return zodOf(schemaModel, schemaModelOf("@miragon/context-maps-renderer", schemaModel));
};

for (const [operations, renderer, schemaModel] of [
  ["@miragon/context-maps-operations", "@miragon/context-maps-renderer", "@miragon/context-maps-schema-model"],
  ["@miragon/board-operations", "@miragon/board-renderer", "@miragon/board-schema-model"],
  ["@miragon/value-chain-operations", "@miragon/value-chain-renderer", "@miragon/value-chain-schema-model"],
] as const) {
  test(`${operations}, an engine with its findings and reading, resolves the ${schemaModel} that apps/web's renderer draws with, and the workspace's zod`, () => {
    const version = schemaModelOf(renderer, schemaModel);
    const zod = workspaceZod();
    const pinned = Object.entries(lock.importers).flatMap(([dir, { dependencies }]) => {
      const dep = dependencies?.[operations];
      return dep ? [{ dir, ...dep }] : [];
    });
    for (const user of ["packages/model-engines", "packages/notations", "packages/validator"])
      assert.ok(
        pinned.some(({ dir }) => dir === user),
        `${user} depends on ${operations}`,
      );
    for (const { dir, version: resolved } of pinned) {
      const snapshot = lock.snapshots[`${operations}@${resolved}`]?.dependencies;
      assert.equal(bare(snapshot?.[schemaModel]), version, `${dir}: ${schemaModel}`);
      assert.equal(bare(snapshot?.zod), zod, `${dir}: zod`);
    }
    for (const [name, { dependencies }] of Object.entries({ validator, engines, notations }))
      assert.equal(dependencies.zod, zod, `${name} provides that zod`);
    // Context Map's and Value Chain's are devDependencies of both; the Board's a dependency of notations, whose codec needs it
    for (const [name, manifest] of Object.entries({ engines, notations }))
      assert.equal(
        manifest.dependencies[schemaModel] ?? manifest.devDependencies[schemaModel],
        version,
        `${name} uses that schema model itself, in its tests or its code`,
      );
  });
}

test("Team Topology's reading in @designiq/notations pins the @miragon/team-topologies-schema-model that apps/web's renderer draws with, and its zod", () => {
  const schemaModel = "@miragon/team-topologies-schema-model";
  const version = schemaModelOf("@miragon/team-topologies-renderer", schemaModel);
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
