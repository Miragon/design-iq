/**
 * The browser round trip's inputs: what the Team Topology engine writes, held in
 * test/fixtures/engine-out/team-topology/, which
 * apps/web/test/browser/engine-output.browser.test.ts imports into the Team Topology
 * renderer. They are the engine's output for every catalog example (example-N.tt) and
 * of each layout mode on topologies it changes (tidy-*, redraw-*, repair-*). This file
 * holds them current (DESIGNIQ_ENGINE_OUT=write rewrites them).
 *
 * The engine is the suite's package (@miragon/team-topologies-operations, ADR 0011,
 * S1). Its own tests hold these texts too, but none there opens them in the renderer,
 * so the round trip stays here with its inputs. They are of the engine as designIQ
 * registers it (src/engines.ts), run directly with the kit's engine-level helper: a
 * release of the package that writes another byte fails here first, and the browser
 * test then says what the canvas makes of it.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ModelLayoutMode } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS } from "@miragon/modeler-operations/conformance";

import { ENGINES } from "../src/engines.ts";
import {
  CORRIDOR,
  FIXTURES,
  ONLINE_SHOP_LOOSE,
  parsed,
  PATH,
  SAMPLE,
  TEMPLATE,
} from "./engine-kit-team-topology-fixtures.ts";
import {
  BOOKING_DRAGGED,
  LANES,
  OFF_SEAT,
  OVERLAPPING,
  pairs,
  PRICING_DRAGGED,
  SAMPLE_OFF_SEAT,
} from "./engine-kit-team-topology-place-fixtures.ts";

/** the Team Topology engine as designIQ registers it, run directly with designIQ local's tool words */
const engine = ENGINES["team-topology"]!;
const run = new DirectEngineRun(engine, { path: PATH, words: KIT_WORDS });

const ENGINE_OUT = new URL("fixtures/engine-out/team-topology/", import.meta.url);
/** the files of engine-out the two tests below write: the examples' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.tt$/;
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.tt$/;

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
    expected.set(`example-${i}.tt`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/**
 * The layouts whose output apps/web's browser test imports into the renderer:
 * each mode on topologies it changes. Tidy on teams on top of each other, in
 * columns and in lanes; redraw on sample.tt's columns (Fraud Detection and the
 * flow drawn anew), on the corridor fixture (a platform widened) and on lanes
 * it orders by partner; repair on interactions off their seats. Each mode also
 * on online-shop.loose.tt, whose coordinates go past the format's two decimals.
 */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "ride-hailing-pricing", mode: "tidy", text: PRICING_DRAGGED },
  { name: "ride-hailing-booking", mode: "tidy", text: BOOKING_DRAGGED },
  { name: "online-shop-loose", mode: "tidy", text: ONLINE_SHOP_LOOSE },
  { name: "sample", mode: "redraw", text: SAMPLE },
  { name: "corridor", mode: "redraw", text: CORRIDOR },
  { name: "lanes", mode: "redraw", text: LANES },
  { name: "online-shop-loose", mode: "redraw", text: ONLINE_SHOP_LOOSE },
  { name: "off-seat", mode: "repair", text: OFF_SEAT },
  { name: "sample-off-seat", mode: "repair", text: SAMPLE_OFF_SEAT },
  { name: "online-shop-loose", mode: "repair", text: ONLINE_SHOP_LOOSE },
];

test("the engine's output of every layout mode is in engine-out, current", async () => {
  assert.deepEqual(
    [...new Set(LAYOUTS.map((l) => l.mode))].sort(),
    [...engine.layoutModes].sort(),
    "every layout mode of the engine",
  );
  assert.deepEqual(pairs(parsed(SAMPLE_OFF_SEAT)), pairs(parsed(SAMPLE)), "off their seats, on their pairs");
  const expected = new Map<string, string>();
  for (const l of LAYOUTS) {
    const out = await run.layout(l.text, l.mode);
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the topology`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, re-seats or rounds something`);
    expected.set(`${l.mode}-${l.name}.tt`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the two tests above do not write and hold current");
});
