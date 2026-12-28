/**
 * The browser layouter check's inputs: what the Value Chain engine writes, held in
 * test/fixtures/engine-out/value-chain/, which
 * apps/web/test/browser/engine-output.browser.test.ts opens in the Value Chain
 * renderer, routes with the renderer's own layouter and exports with the same bytes.
 * They are the engine's output for every catalog example (example-N.vc.json) and of
 * each layout mode on chains it changes (tidy-*, redraw-*, repair-*). This file holds
 * them current (DESIGNIQ_ENGINE_OUT=write rewrites them).
 *
 * The engine is the suite's package (@miragon/value-chain-operations, ADR 0011, S1),
 * which ports the renderer's append rules and its layouter. Its own tests hold these
 * texts too, but none there opens them in the renderer, so the check stays here with
 * its inputs. They are of the engine as designIQ registers it (src/engines.ts), run
 * directly with the kit's engine-level helper: a release of the package that writes
 * another byte fails here first, and the browser test then says whether the renderer
 * draws it so.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ModelLayoutMode } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS } from "@miragon/modeler-operations/conformance";

import { ENGINES } from "../src/engines.ts";
import { FIXTURES, ORDER_TO_CASH, PATH, PORTER, TEMPLATE } from "./engine-kit-value-chain-fixtures.ts";
import { DECIMALS, detached, OVERLAPPING, SHAPES, SIBLINGS } from "./engine-kit-value-chain-layout-fixtures.ts";

/** the Value Chain engine as designIQ registers it, run directly with designIQ local's tool words */
const engine = ENGINES["value-chain"]!;
const run = new DirectEngineRun(engine, { path: PATH, words: KIT_WORDS });

const ENGINE_OUT = new URL("fixtures/engine-out/value-chain/", import.meta.url);
/** the files of engine-out the two tests below write: the examples' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.vc\.json$/;
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.vc\.json$/;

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
    expected.set(`example-${i}.vc.json`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/** the layouts whose output apps/web's browser test holds to the renderer's layoutConnection */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "porter-detached", mode: "repair", text: detached(PORTER) },
  { name: "order-to-cash-detached", mode: "repair", text: detached(ORDER_TO_CASH) },
  { name: "shapes", mode: "repair", text: SHAPES },
  { name: "decimals", mode: "repair", text: DECIMALS },
  { name: "porter-overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "siblings", mode: "tidy", text: SIBLINGS },
  { name: "porter", mode: "redraw", text: PORTER },
  { name: "order-to-cash", mode: "redraw", text: ORDER_TO_CASH },
  { name: "shapes", mode: "redraw", text: SHAPES },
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
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it routes something`);
    expected.set(`${l.mode}-${l.name}.vc.json`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the two tests above do not write and hold current");
});
