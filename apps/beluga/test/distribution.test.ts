/**
 * What `pnpm package` builds (electron-builder.yml), held to what a copy given to
 * someone else needs (L44): Electron's fuses flipped, so the app cannot be run as
 * Node, handed Node's flags or made to load its code from outside its archive; no
 * sourcemap in the app. What the fuses leave open, the README says (Chromium's
 * switches, which the app refuses itself: launch-switches.ts, and a library
 * loaded into an app without the hardened runtime).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

const config = parse(readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8")) as {
  asar?: boolean;
  files: string[];
  electronFuses?: Record<string, boolean>;
};

test("the packaged binary cannot be run as Node, given Node's flags, or made to load code from outside its archive", () => {
  assert.deepEqual(config.electronFuses, {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  });
  assert.notEqual(config.asar, false, "the fuses that guard the archive need one");
});

test("the app carries no sourcemap", () => {
  assert.ok(config.files.includes("!out/**/*.map"));
});

test("the README claims of the fuses no more than they do, and says what stays open", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.ok(!readme.includes("no other program can borrow"), "the fuses alone keep no program out");
  assert.ok(readme.includes("The fuses do not cover Chromium's own switches"));
  assert.ok(readme.includes("`--remote-debugging-port`"));
  assert.ok(readme.includes("load a library into Beluga"));
});
