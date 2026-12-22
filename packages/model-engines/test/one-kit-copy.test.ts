/**
 * The kit (@miragon/modeler-operations, ADR 0011, S1) is one copy in the workspace. An engine refuses with
 * the kit's EngineRefusal and a reading cuts with its caps: two versions in the lockfile would give designIQ
 * local, the Live Host, the validator and the MCP server engines and readings that disagree, and a refusal of
 * one copy that another copy's catalog text does not know. So the lockfile resolves one version, and every
 * package that pins it, and the Live Host through this package, load the very same file.
 */
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const KIT = "@miragon/modeler-operations";

/** the packages that pin the kit, each as a dependency */
const PINNED_BY = ["packages/model-engines", "packages/notations", "apps/local", "packages/validator", "packages/mcp"];

const resolvedFrom = (dir: string): string => realpathSync(createRequire(join(ROOT, dir, "package.json")).resolve(KIT));

test("the lockfile resolves one version of the kit", () => {
  const lock = readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8");
  const versions = new Set([...lock.matchAll(/^ {2}'?@miragon\/modeler-operations@([^'(:\s]+)/gm)].map((m) => m[1]));
  assert.equal(versions.size, 1, `one version, found ${[...versions].join(", ") || "none"}`);
});

test("every package that pins the kit pins the same exact version", () => {
  const pins = PINNED_BY.map((dir) => {
    const manifest = JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    return manifest.dependencies?.[KIT];
  });
  assert.ok(
    pins.every((pin) => pin !== undefined && /^\d+\.\d+\.\d+$/.test(pin)),
    `exact pins: ${pins.join(", ")}`,
  );
  assert.equal(new Set(pins).size, 1, `one version: ${pins.join(", ")}`);
});

test("designIQ local, the Live Host and the published packages load the same file", () => {
  const own = resolvedFrom("packages/model-engines");
  for (const dir of PINNED_BY) assert.equal(resolvedFrom(dir), own, dir);
  // the Live Host reaches the kit through this package (bpmn/edit.ts, core/behaviour.ts) and pins it not
  const engines = realpathSync(join(ROOT, "apps/live-host/node_modules/@designiq/model-engines"));
  assert.equal(resolvedFrom(engines.slice(realpathSync(ROOT).length + 1)), own, "apps/live-host");
});
