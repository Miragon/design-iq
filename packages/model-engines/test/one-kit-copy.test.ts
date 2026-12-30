/**
 * The kit (@miragon/modeler-operations, ADR 0011, S1) is one copy in the workspace. An engine refuses with
 * the kit's EngineRefusal and a reading cuts with its caps: two copies in node_modules would give designIQ
 * local, the Live Host, the validator and the MCP server engines and readings that disagree, and a refusal of
 * one copy that another copy's catalog text does not know. pnpm makes a second copy for a second version and
 * for a second set of peers (a zod of its own), so the lockfile holds one snapshot of the kit, every importer
 * that depends on it pins that version exactly, and each resolves the very same file. The importers are the
 * lockfile's, not a list here: a package that adds the kit is held with the rest. The Live Host and apps/web
 * pin it not and reach it through workspace packages that do. A filtered install (designIQ local's Windows
 * job installs designIQ local and what it depends on) links the kit for its importers alone: the last test
 * resolves it from those and names the others, which a full install (Checks) resolves too.
 *
 * An operations package on the kit (OPERATIONS: Context Map's, the Board's, Value Chain's and Team Topology's) is held
 * the same way,
 * for the same reasons, and it pins the kit exactly itself: a kit bump without the operations packages', or theirs
 * without the kit's, would bring the second copy, so its kit is the workspace's, in the lockfile and on disk.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const KIT = "@miragon/modeler-operations";
/** the operations packages of Miragon/modeler-suite that designIQ takes, each an engine and a reading on the kit */
const OPERATIONS = [
  "@miragon/board-operations",
  "@miragon/context-maps-operations",
  "@miragon/team-topologies-operations",
  "@miragon/value-chain-operations",
] as const;

type Deps = Record<string, { specifier: string; version: string }>;
const lock = parse(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8")) as {
  importers: Record<string, { dependencies?: Deps; devDependencies?: Deps }>;
  snapshots: Record<string, { dependencies?: Record<string, string> } | null>;
};

/** each importer that depends on a package, with its specifier and the snapshot it resolves */
const importersOf = (pkg: string): { dir: string; specifier: string; version: string }[] =>
  Object.entries(lock.importers).flatMap(([dir, deps]) => {
    const dep = deps.dependencies?.[pkg] ?? deps.devDependencies?.[pkg];
    return dep ? [{ dir, ...dep }] : [];
  });

const snapshotsOf = (pkg: string): string[] => Object.keys(lock.snapshots).filter((key) => key.startsWith(`${pkg}@`));

/** the file a package resolves another to, by the package's own package.json */
const resolvedFrom = (manifest: string, pkg: string): string => realpathSync(createRequire(manifest).resolve(pkg));
const manifestOf = (dir: string): string => join(ROOT, dir, "package.json");

for (const [name, pkg] of [["the kit", KIT], ...OPERATIONS.map((pkg) => [pkg, pkg] as const)] as const) {
  const importers = importersOf(pkg);

  test(`the lockfile holds one snapshot of ${name}: one version with one set of peers`, () => {
    const snapshots = snapshotsOf(pkg);
    assert.equal(snapshots.length, 1, `one snapshot, found ${snapshots.join(", ") || "none"}`);
    assert.ok(importers.length > 0, `an importer depends on ${name}`);
    for (const { dir, version } of importers) assert.equal(`${pkg}@${version}`, snapshots[0], dir);
  });

  test(`every importer that depends on ${name} pins the same exact version`, () => {
    assert.ok(
      importers.some(({ dir }) => dir === "packages/model-engines"),
      "@designiq/model-engines is among them",
    );
    for (const { dir, specifier } of importers) assert.match(specifier, /^\d+\.\d+\.\d+$/, `${dir} pins exactly`);
    assert.equal(new Set(importers.map(({ specifier }) => specifier)).size, 1, "one version");
  });

  test(`every importer that depends on ${name} and is installed here loads the same file`, (t) => {
    const own = resolvedFrom(manifestOf("packages/model-engines"), pkg);
    const installed = importers.filter(({ dir }) => existsSync(join(ROOT, dir, "node_modules", pkg)));
    const others = importers.filter((importer) => !installed.includes(importer)).map(({ dir }) => dir);
    if (others.length > 0) t.diagnostic(`not installed here: ${others.join(", ")}`);
    for (const { dir } of installed) assert.equal(resolvedFrom(manifestOf(dir), pkg), own, dir);
  });
}

for (const pkg of OPERATIONS) {
  test(`${pkg} builds on the workspace's kit, in the lockfile and on disk`, () => {
    const kit = snapshotsOf(KIT)[0];
    assert.ok(kit, "the lockfile has the kit");
    for (const key of snapshotsOf(pkg))
      assert.equal(`${KIT}@${lock.snapshots[key]?.dependencies?.[KIT]}`, kit, `${key} resolves the kit`);
    const own = manifestOf("packages/model-engines");
    assert.equal(resolvedFrom(resolvedFrom(own, pkg), KIT), resolvedFrom(own, KIT), "the same file");
  });
}
