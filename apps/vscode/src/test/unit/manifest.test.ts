/**
 * package.json against the literals the code and the Live Host rely on — the
 * manifest is plain JSON nobody type-checks, so a rename that misses one side
 * fails here instead of in a sign-in that never comes back.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EDITOR_EXTENSION_ID } from "@designiq/contracts/live";

import { SCHEME } from "../../scheme.ts";

interface Manifest {
  name: string;
  version: string;
  publisher: string;
  preview?: boolean;
  description: string;
  files?: string[];
  engines: { vscode: string };
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
  activationEvents: string[];
  contributes: {
    commands: { command: string; title: string; category?: string }[];
    configuration: { properties: Record<string, unknown> };
  };
}

const manifest = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as Manifest;

test("the Live Host's callback target is this extension's id (publisher.name)", () => {
  // editor-login.ts builds <scheme>://EDITOR_EXTENSION_ID/auth — VS Code routes
  // it to the extension whose publisher.name matches, or to nobody
  assert.equal(EDITOR_EXTENSION_ID, `${manifest.publisher}.${manifest.name}`);
});

test("the file system scheme activates the extension", () => {
  assert.ok(manifest.activationEvents.includes(`onFileSystem:${SCHEME}`), "onFileSystem activation event");
});

test("commands and settings share the designiq. prefix; titles carry no hard-coded product prefix", () => {
  for (const c of manifest.contributes.commands) {
    assert.match(c.command, /^designiq\./, c.command);
    assert.equal(c.category, "designIQ", `${c.command} category`);
    assert.ok(!c.title.includes(":"), `${c.command} title "${c.title}" — the category renders the prefix`);
  }
  for (const key of Object.keys(manifest.contributes.configuration.properties)) {
    assert.match(key, /^designiq\./, key);
  }
});

test("the presence setting the code reads is the person's own: a boolean, on by default, scope application", () => {
  // extension.ts shareSelection(): a checked-in workspace setting must never switch sharing on
  const setting = manifest.contributes.configuration.properties["designiq.presence.shareSelection"] as
    { type?: string; default?: unknown; scope?: string; description?: string } | undefined;
  assert.ok(setting, "designiq.presence.shareSelection is contributed");
  assert.equal(setting.type, "boolean");
  assert.equal(setting.default, true, "on by default, as in the web app");
  assert.equal(setting.scope, "application");
  assert.ok(setting.description, "it says what it does");
});

// ── the delivery path (M37): a Developer Preview, packaged as a .vsix with each release ──

const root = (path: string): string => readFileSync(new URL(`../../../../../${path}`, import.meta.url), "utf8");

test("the extension's version is the release's: release-please raises it with the others", () => {
  const released = (JSON.parse(root(".release-please-manifest.json")) as Record<string, string>)["."];
  assert.equal(manifest.version, released);
  const config = JSON.parse(root("release-please-config.json")) as {
    packages: Record<string, { "extra-files": { path: string; jsonpath?: string }[] }>;
  };
  assert.ok(
    config.packages["."]?.["extra-files"].some(
      (f) => f.path === "apps/vscode/package.json" && f.jsonpath === "$.version",
    ),
    "release-please-config.json lists apps/vscode/package.json",
  );
});

test("it says it is a Developer Preview, in the manifest and the README", () => {
  assert.equal(manifest.preview, true, "the Marketplace and VS Code show Preview");
  assert.match(manifest.description, /^Developer Preview\./);
  assert.match(readFileSync(new URL("../../../README.md", import.meta.url), "utf8"), /\*\*Developer Preview\.\*\*/);
});

test("the .vsix carries the bundle and the license, no source and no sourcemap", () => {
  assert.deepEqual(manifest.files, ["out/extension.js", "LICENSE"]);
  assert.match(manifest.scripts.package ?? "", /^pnpm bundle && /, "packaged from the production bundle");
  assert.doesNotMatch(manifest.scripts.bundle ?? "", /sourcemap/);
  assert.match(manifest.scripts.bundle ?? "", /--outfile=out\/extension\.js$/);
});

test("the packaging makes the folder of --out: vsce makes none, and CI packages into $RUNNER_TEMP/vsix/", () => {
  const script = readFileSync(new URL("../../../scripts/package.mjs", import.meta.url), "utf8");
  assert.match(script, /mkdirSync\(dirname\(packagePath\), \{ recursive: true \}\)/);
  assert.ok(
    script.indexOf("mkdirSync(dirname(packagePath)") < script.indexOf("await createVSIX("),
    "before vsce writes the file",
  );
});

test("the API types are no newer than the oldest VS Code it promises to run in (vsce refuses that)", () => {
  const promised = /^\^(\d+)\.(\d+)\.\d+$/.exec(manifest.engines.vscode);
  const types = /^(\d+)\.(\d+)\.\d+$/.exec(manifest.devDependencies["@types/vscode"] ?? "");
  assert.ok(promised && types, "both pinned");
  assert.ok(
    Number(types[1]) < Number(promised[1]) ||
      (Number(types[1]) === Number(promised[1]) && Number(types[2]) <= Number(promised[2])),
    `@types/vscode ${types[0]} is newer than engines.vscode ${promised[0]}`,
  );
});
