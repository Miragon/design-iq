/**
 * The browser round trip's inputs: what the Context Map engine writes, held in
 * test/fixtures/engine-out/context-map/, which
 * apps/web/test/browser/engine-output.browser.test.ts imports into the Context Map
 * renderer. They are the engine's output for every catalog example
 * (example-N.cm.json), for batches the placement has the most to do with (place-*)
 * and of each layout mode on maps it changes (tidy-*, redraw-*). This file holds
 * them current (DESIGNIQ_ENGINE_OUT=write rewrites them).
 *
 * The engine is the suite's package (@miragon/context-maps-operations, ADR 0011,
 * S1). Its own tests hold these texts too, but none there opens them in the
 * renderer, so the round trip stays here with its inputs. They are of the engine
 * as designIQ registers it (src/engines.ts), run directly with the kit's
 * engine-level helper: a release of the package that writes another byte fails
 * here first, and the browser test then says what the canvas makes of it.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ModelLayoutMode } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS, type Ops } from "@miragon/modeler-operations/conformance";

import { ENGINES } from "../src/engines.ts";
import { CONFERENCE, FIXTURES, OVERLAPPING, pileOf, TEMPLATE, webMap } from "./engine-kit-context-map-fixtures.ts";

/** the Context Map engine as designIQ registers it, run directly with designIQ local's tool words */
const engine = ENGINES["context-map"]!;
const run = new DirectEngineRun(engine, { path: "kit/map.cm.json", words: KIT_WORDS });

// ── batches the placement pass has the most to do with ──────────────────────

/** a hub and seven downstreams of it, with every width of role chips the rules allow at its end */
const HUB_OPS: Ops = [
  { op: "add", kind: "core", name: "Hub", as: "$hub" },
  ...[["OHS", "PL"], ["OHS"], ["PL"], [], ["OHS", "PL"], ["OHS"], ["PL"]].flatMap((upstreamRoles, i) => [
    { op: "add", kind: "generic", name: `Client ${i + 1}`, as: `$client${i + 1}` },
    {
      op: "connect",
      pattern: "upstream-downstream",
      upstream: "$hub",
      downstream: `$client${i + 1}`,
      set: { upstreamRoles, downstreamRoles: [i % 2 === 0 ? "ACL" : "CF"] },
    },
  ]),
];

/** on conference.cm.json an upstream of a context on the map's far side: it has no neighbour to go right of */
const IDENTITY_OPS: Ops = [
  { op: "add", kind: "generic", name: "Identity", as: "$identity" },
  {
    op: "connect",
    pattern: "upstream-downstream",
    upstream: "$identity",
    downstream: "ctx_schedule",
    set: { upstreamRoles: ["OHS"], downstreamRoles: ["ACL"] },
  },
];

// ── the files ───────────────────────────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/context-map/", import.meta.url);
/** the files of engine-out the tests below write: the examples', the placements' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.cm\.json$/;
const PLACE_FILE = /^place-.+\.cm\.json$/;
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.cm\.json$/;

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
    expected.set(`example-${i}.cm.json`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/**
 * The batches whose placements apps/web's browser test looks at in the renderer,
 * the new contexts' letters, chips and lines: a hub on an empty map, whose
 * downstreams go around it, an upstream of a context on the far side of a map,
 * which goes into the grid, and one hinted `near` a context with its right, left
 * and lower side taken.
 */
const PLACEMENTS: readonly { name: string; text: string; ops: Ops }[] = [
  { name: "hub", text: TEMPLATE, ops: HUB_OPS },
  { name: "grid", text: CONFERENCE, ops: IDENTITY_OPS },
  {
    name: "near",
    text: webMap("order-fulfilment"),
    ops: [
      { op: "add", kind: "supporting", name: "Loyalty", near: "ctx_ordering", as: "$loyalty" },
      {
        op: "connect",
        pattern: "upstream-downstream",
        upstream: "ctx_ordering",
        downstream: "$loyalty",
        set: { upstreamRoles: ["OHS", "PL"], downstreamRoles: ["ACL"] },
      },
    ],
  },
];

test("the engine's output of every placement batch is in engine-out, current", async () => {
  const expected = new Map<string, string>();
  for (const p of PLACEMENTS) expected.set(`place-${p.name}.cm.json`, (await run.apply(p.text, p.ops)).text);
  heldCurrent(PLACE_FILE, expected, "placement");
});

/**
 * The layouts whose output apps/web's browser test imports into the renderer:
 * each mode on maps it changes. Tidy on overlapping contexts, on a pile and on
 * a map made by hand with a coordinate past the format's two decimals; redraw
 * on maps the modeler drew and on overlapping contexts. No map here has a
 * context smaller than the renderer draws one (120 by 72 at least), which its
 * import would enlarge. A Context Map has no repair: its relationships store
 * no geometry.
 */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "pile", mode: "tidy", text: pileOf(5, () => ({ x: 40, y: 40 })) },
  { name: "order-fulfilment-loose", mode: "tidy", text: webMap("order-fulfilment.loose") },
  { name: "order-fulfilment", mode: "redraw", text: webMap("order-fulfilment") },
  { name: "conference-planner", mode: "redraw", text: webMap("conference-planner") },
  { name: "overlapping", mode: "redraw", text: OVERLAPPING },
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
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the map`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, redraws or rounds something`);
    expected.set(`${l.mode}-${l.name}.cm.json`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples', the placements' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !PLACE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the tests above do not write and hold current");
});
