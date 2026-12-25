/**
 * The engine-level tests read their inputs from this package's own folder,
 * test/fixtures/engine-in/<notation>/, so that Miragon/modeler-suite can take
 * the folder with them as it is (ADR 0011, S1): none of their paths leads out of
 * the package. Each file there is a byte copy of a fixture of the notations
 * package, of the validator's content repository or of the web client's browser
 * round trip, whose own tests read the original. These tests hold every copy
 * equal to its original for as long as both exist, so the engines keep being
 * tested on the very models the renderers draw: whoever changes an original
 * copies it again with DESIGNIQ_ENGINE_IN=write. This file is designIQ's own, not
 * an engine-level test (ENGINE_LEVEL_TESTS in .dependency-cruiser.mjs), so the
 * originals' paths never reach the suite.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { INPUTS as BOARD } from "./engine-board-inputs.ts";
import { INPUTS as CONTEXT_MAP } from "./engine-context-map-inputs.ts";
import { INPUTS as TEAM_TOPOLOGY } from "./engine-team-topology-inputs.ts";
import { INPUTS as VALUE_CHAIN } from "./engine-value-chain-inputs.ts";
import { INPUTS as KIT } from "./kit-inputs.ts";

/** the repository's root */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
/** the copies' folder, test/fixtures/engine-in/ */
const ENGINE_IN = fileURLToPath(new URL("fixtures/engine-in/", import.meta.url));
/** the copies' folder, repo-relative, for the messages */
const ENGINE_IN_PATH = "packages/model-engines/test/fixtures/engine-in";

/**
 * every copy, `<notation>/<file>` under engine-in, and its original, repo-relative. The one name two originals
 * share, porter.vc.json, keeps the notations package's file's name; the web client's is porter.web.vc.json
 */
const ORIGINS: Readonly<Record<string, string>> = {
  "context-map/conference.cm.json": "packages/notations/test/fixtures/conference.cm.json",
  "context-map/conference-planner.cm": "apps/web/test/browser/fixtures/context-map/conference-planner.cm",
  "context-map/conference-planner.loose.cm": "apps/web/test/browser/fixtures/context-map/conference-planner.loose.cm",
  "context-map/order-fulfilment.cm": "apps/web/test/browser/fixtures/context-map/order-fulfilment.cm",
  "context-map/order-fulfilment.foreign.cm": "apps/web/test/browser/fixtures/context-map/order-fulfilment.foreign.cm",
  "context-map/order-fulfilment.loose.cm": "apps/web/test/browser/fixtures/context-map/order-fulfilment.loose.cm",
  "board/overview.board": "packages/notations/test/fixtures/overview.board",
  "value-chain/porter.vc.json": "packages/notations/test/fixtures/porter.vc.json",
  "value-chain/porter.web.vc.json": "apps/web/test/browser/fixtures/value-chain/porter.vc.json",
  "value-chain/value-chain.vc.json": "packages/validator/test/fixtures/content-repo/landscape/value-chain.vc.json",
  "value-chain/order-to-cash.vc.json": "apps/web/test/browser/fixtures/value-chain/order-to-cash.vc.json",
  "value-chain/order-to-cash.loose.vc.json": "apps/web/test/browser/fixtures/value-chain/order-to-cash.loose.vc.json",
  "value-chain/order-to-cash.foreign.vc.json":
    "apps/web/test/browser/fixtures/value-chain/order-to-cash.foreign.vc.json",
  "team-topology/sample.tt": "packages/notations/test/fixtures/sample.tt",
  "team-topology/team-topology.corridor.tt": "packages/notations/test/fixtures/team-topology.corridor.tt",
  "team-topology/team-topology.tt": "packages/validator/test/fixtures/content-repo/landscape/team-topology.tt",
  "team-topology/online-shop.tt": "apps/web/test/browser/fixtures/team-topology/online-shop.tt",
  "team-topology/online-shop.v2.tt": "apps/web/test/browser/fixtures/team-topology/online-shop.v2.tt",
  "team-topology/online-shop.loose.tt": "apps/web/test/browser/fixtures/team-topology/online-shop.loose.tt",
  "team-topology/online-shop.foreign.tt": "apps/web/test/browser/fixtures/team-topology/online-shop.foreign.tt",
  "team-topology/ride-hailing.tt": "apps/web/test/browser/fixtures/team-topology/ride-hailing.tt",
};

/** the files below `dir`, relative to it, with forward slashes (as on Windows too: local-windows) */
function filesBelow(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, e.name);
      if (e.isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

// DESIGNIQ_ENGINE_IN=write copies every original again, before the tests below hold the copies to them
if (process.env.DESIGNIQ_ENGINE_IN === "write") {
  for (const [copy, origin] of Object.entries(ORIGINS)) {
    mkdirSync(dirname(join(ENGINE_IN, copy)), { recursive: true });
    copyFileSync(join(REPO, origin), join(ENGINE_IN, copy));
  }
}

test("every copy in engine-in has its original, and every original its copy", () => {
  assert.deepEqual(filesBelow(ENGINE_IN), Object.keys(ORIGINS).sort(), `the files of ${ENGINE_IN_PATH}`);
});

test("every copy in engine-in is its original, byte for byte", () => {
  for (const [copy, origin] of Object.entries(ORIGINS)) {
    assert.ok(
      readFileSync(join(ENGINE_IN, copy)).equals(readFileSync(join(REPO, origin))),
      `${ENGINE_IN_PATH}/${copy} differs from its original ${origin}: the engine-level tests read the copy, so ` +
        "copy it again with DESIGNIQ_ENGINE_IN=write (frozen for upstream? fix it in modeler-suite first)",
    );
  }
});

test("each declared list of inputs names the files of its folder, no more and no fewer", () => {
  const lists: [folder: string, inputs: readonly string[]][] = [
    ["engine-in/context-map", CONTEXT_MAP],
    ["engine-in/board", BOARD],
    ["engine-in/value-chain", VALUE_CHAIN],
    ["engine-in/team-topology", TEAM_TOPOLOGY],
    // the map designIQ runs the kit's toy engine on: it has no original, so ORIGINS leaves it out
    ["kit-toy", KIT],
  ];
  for (const [folder, inputs] of lists) {
    const dir = fileURLToPath(new URL(`fixtures/${folder}/`, import.meta.url));
    assert.deepEqual(filesBelow(dir), [...inputs].sort(), `the files of test/fixtures/${folder}/ and its list`);
  }
  assert.deepEqual(
    readdirSync(ENGINE_IN).sort(),
    lists
      .map(([folder]) => folder)
      .filter((folder) => folder.startsWith("engine-in/"))
      .map((folder) => folder.slice("engine-in/".length))
      .sort(),
    "every folder of engine-in has its list",
  );
});
