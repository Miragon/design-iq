/**
 * The package's test script runs `node --test test/*.test.ts` (package.json), and
 * the shell expands that glob to the top level of test/ only: a test file in a
 * subfolder would never run, in `pnpm test` and in CI alike, without a sound. So
 * every test file sits directly in test/, and every registered engine has its
 * engine kit file there, `test/engine-kit-<notation>.test.ts`
 * (docs/local-designiq-phase-2.md, 3.1 and 7).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ENGINES } from "../src/engines.ts";

const TEST_DIR = fileURLToPath(new URL(".", import.meta.url));

/** the test files below `dir` that sit in a subfolder of it, relative to it, with forward slashes */
function misplacedTests(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, depth: number): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, e.name);
      if (e.isDirectory()) walk(path, depth + 1);
      else if (depth > 0 && /\.test\.[cm]?[jt]s$/.test(e.name)) out.push(relative(dir, path).split(sep).join("/"));
    }
  };
  walk(dir, 0);
  return out.sort();
}

/** the registered engines without a kit file of their own in `dir` */
function enginesWithoutKit(dir: string, notations: readonly string[]): string[] {
  return notations.filter((n) => !existsSync(join(dir, `engine-kit-${n}.test.ts`)));
}

test("the test script runs the test files at the top level of test/", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    scripts: Record<string, string>;
  };
  assert.match(pkg.scripts.test ?? "", /(^|\s)test\/\*\.test\.ts(\s|$)/, "the script's glob");
});

test("no test file sits in a subfolder of test/, where the script's glob would skip it", () => {
  assert.deepEqual(misplacedTests(TEST_DIR), [], "test files below test/ in a subfolder");
});

test("every registered engine has its engine kit file directly in test/", () => {
  assert.deepEqual(enginesWithoutKit(TEST_DIR, Object.keys(ENGINES)), [], "registered engines without a kit file");
});

test("both checks find what they look for", () => {
  const dir = join(tmpdir(), `designiq-kit-collected-${process.pid}-${Date.now()}`);
  mkdirSync(join(dir, "fixtures", "deep"), { recursive: true });
  writeFileSync(join(dir, "top.test.ts"), "");
  writeFileSync(join(dir, "engine-kit-context-map.test.ts"), "");
  writeFileSync(join(dir, "fixtures", "deep", "lost.test.ts"), "");
  writeFileSync(join(dir, "fixtures", "data.json"), "{}");
  try {
    assert.deepEqual(misplacedTests(dir), ["fixtures/deep/lost.test.ts"], "a test file in a subfolder");
    assert.deepEqual(enginesWithoutKit(dir, ["context-map", "board"]), ["board"], "an engine without its kit file");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
