import assert from "node:assert/strict";
import { test } from "node:test";

import { sharesSelection } from "../../share-setting.ts";

test("sharesSelection: the default while the person set nothing", () => {
  assert.equal(sharesSelection({}, true), true);
  assert.equal(sharesSelection(undefined, true), true);
});

test("sharesSelection: the person's value is on only when it is exactly true", () => {
  assert.equal(sharesSelection({ globalValue: true }, true), true);
  for (const value of [false, "false", "off", "true", 0, 1, {}]) {
    assert.equal(sharesSelection({ globalValue: value }, value), false, JSON.stringify(value));
  }
});

test("sharesSelection: a null in settings.json is off, though inspect() reports it as not set", () => {
  assert.equal(sharesSelection({ globalValue: undefined }, null), false);
});

test("sharesSelection: a workspace value never switches it on over the person's own", () => {
  assert.equal(sharesSelection({ globalValue: false }, true), false);
});
