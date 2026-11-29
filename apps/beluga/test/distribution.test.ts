/**
 * What `pnpm package` builds (electron-builder.yml), held to what a copy given to
 * someone else needs (L44): Electron's fuses flipped, so no other program runs
 * Beluga as Node or loads code into it from outside its archive to use its
 * microphone and system audio permissions; no sourcemap in the app.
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
