/**
 * lib/carry-over.ts: a renamed model's state waits for the editor at its new
 * path, once and only for a while (#208, H21).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { keepForRoom, takeForRoom } from "../src/lib/carry-over.ts";

const state = (client: number) => ({ update: new Uint8Array([0, 0]), client });

test("carry-over: the editor of the new room takes the state once", () => {
  keepForRoom("acme/models/processes/a.bpmn", state(1), 1_000);
  assert.equal(takeForRoom("acme/models/processes/other.bpmn", 1_001), undefined);
  assert.equal(takeForRoom("acme/models/processes/a.bpmn", 1_002)?.client, 1);
  assert.equal(takeForRoom("acme/models/processes/a.bpmn", 1_003), undefined, "a second editor gets nothing");
});

test("carry-over: a state no editor took within two minutes is gone", () => {
  keepForRoom("acme/models/processes/b.bpmn", state(2), 0);
  assert.equal(takeForRoom("acme/models/processes/b.bpmn", 120_000), undefined);
  keepForRoom("acme/models/processes/c.bpmn", state(3), 0);
  // keeping another clears the stale one
  keepForRoom("acme/models/processes/d.bpmn", state(4), 200_000);
  assert.equal(takeForRoom("acme/models/processes/c.bpmn", 0), undefined);
  assert.equal(takeForRoom("acme/models/processes/d.bpmn", 200_001)?.client, 4);
});
