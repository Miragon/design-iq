/**
 * The browser round trip's boards: what the Board engine writes, held in
 * test/fixtures/engine-out/board/, which
 * apps/web/test/browser/engine-output.browser.test.ts imports into the board as
 * designIQ mounts it. They are the engine's output for every catalog example
 * (example-N.board) and of each layout mode on boards it changes (tidy-*,
 * repair-*). This file holds them current (DESIGNIQ_ENGINE_OUT=write rewrites
 * them).
 *
 * The engine is the suite's package (@miragon/board-operations, ADR 0011, S1).
 * Its own tests hold these texts too, but none there opens them in the renderer,
 * so the round trip stays here with its inputs. They are of the engine as
 * designIQ registers it (src/engines.ts, made with designIQ's rule for a model's
 * file), run directly with the kit's engine-level helper: a release of the
 * package that writes another byte fails here first, and the browser test then
 * says what the canvas makes of it.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ModelLayoutMode } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS } from "@miragon/modeler-operations/conformance";

import { ENGINES } from "../src/engines.ts";
import { board, FIXTURES, note, OVERLAPPING, OVERVIEW, PATH, REFS, TEMPLATE } from "./engine-kit-board-fixtures.ts";

/** the Board engine as designIQ registers it, run directly with designIQ local's tool words and the models REFS lists */
const engine = ENGINES["board"]!;
const run = new DirectEngineRun(engine, { path: PATH, refs: REFS, words: KIT_WORDS });

const ENGINE_OUT = new URL("fixtures/engine-out/board/", import.meta.url);
/** the files of engine-out the two tests below write: the examples' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.board$/;
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.board$/;

/** `expected` is in engine-out, current, and no other file `files` matches (DESIGNIQ_ENGINE_OUT=write writes them) */
function heldCurrent(files: RegExp, expected: ReadonlyMap<string, string>, what: string): void {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (files.test(name)) rmSync(join(dir, name));
    for (const [name, text] of expected) writeFileSync(join(dir, name), text);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => files.test(name))
      .sort(),
    [...expected.keys()].sort(),
    `one file per ${what}, no other`,
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), text, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
}

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  const expected = new Map<string, string>();
  for (const [i, ex] of engine.catalog.examples.entries()) {
    const target = ex.on === "template" ? TEMPLATE : FIXTURES.find((f) => f.name === ex.on)!.text;
    const out = await run.apply(target, ex.ops);
    expected.set(`example-${i}.board`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/** five notes on one spot: tidy moves four of them off it, one after another */
const PILE = board(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`n_${i}`, note(0, 0, `Note ${i}`)])));

/**
 * the layouts whose output apps/web's browser test imports into the board: each mode on boards it changes. A board
 * has no redraw: its arrangement is its author's
 */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "pile", mode: "tidy", text: PILE },
  { name: "overlapping", mode: "repair", text: OVERLAPPING },
  { name: "overview", mode: "repair", text: OVERVIEW },
];

test("the engine's output of every layout mode is in engine-out, current", async () => {
  assert.deepEqual(
    [...new Set(LAYOUTS.map((l) => l.mode))].sort(),
    [...engine.layoutModes].sort(),
    "every layout mode of the engine",
  );
  const expected = new Map<string, string>();
  for (const l of LAYOUTS) {
    const out = await run.layout(l.text, l.mode);
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the board`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, grows or turns something`);
    expected.set(`${l.mode}-${l.name}.board`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the two tests above do not write and hold current");
});
