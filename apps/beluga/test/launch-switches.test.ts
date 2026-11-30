/**
 * A packaged Beluga refuses the Chromium switches its fuses leave open (L44):
 * remote debugging and the launchers of its helper processes, through which
 * another program could use its microphone and system audio permissions.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { FOREIGN_SWITCHES, type LaunchApp, refuseForeignSwitches } from "../src/main/launch-switches.ts";

function fakeApp(isPackaged: boolean, switches: string[]) {
  const exits: number[] = [];
  const app: LaunchApp = {
    isPackaged,
    commandLine: { hasSwitch: (name) => switches.includes(name) },
    exit: (code) => void exits.push(code),
  };
  return { app, exits };
}

test("a packaged Beluga started with remote debugging or a helper launcher exits at once, and says why", () => {
  for (const name of ["remote-debugging-port", "remote-debugging-pipe", "gpu-launcher", "renderer-cmd-prefix"]) {
    const { app, exits } = fakeApp(true, [name]);
    const said: string[] = [];
    assert.equal(
      refuseForeignSwitches(app, (m) => void said.push(m)),
      true,
      name,
    );
    assert.deepEqual(exits, [1], name);
    assert.ok(said[0]?.includes(`--${name}`), `${name}: the message names the switch`);
  }
  assert.ok(FOREIGN_SWITCHES.length >= 8);
});

test("a packaged Beluga without them starts, and so does one run from source with them", () => {
  const plain = fakeApp(true, ["lang"]);
  assert.equal(
    refuseForeignSwitches(plain.app, () => assert.fail("nothing to say")),
    false,
  );
  assert.deepEqual(plain.exits, []);
  // development and the e2e tests drive an unpackaged Beluga over remote debugging
  const source = fakeApp(false, ["remote-debugging-port"]);
  assert.equal(
    refuseForeignSwitches(source.app, () => assert.fail("nothing to say")),
    false,
  );
  assert.deepEqual(source.exits, []);
});

test("the main process checks before anything else, and a refused Beluga claims no instance", () => {
  const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  const check = main.indexOf("const foreign = refuseForeignSwitches(app);");
  assert.ok(check > 0, "main.ts checks the switches");
  assert.ok(check < main.indexOf("const PAGE ="), "right after the imports");
  assert.ok(main.includes("const first = !foreign && claimSingleInstance(app, showWindow);"));
});
