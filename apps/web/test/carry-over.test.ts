/**
 * lib/carry-over.ts: a renamed model's state waits for the editor at its new
 * path, once and only for a while (#208, H21); a move a model list shows, which
 * no notice told (the tab's socket was down), names the new path too.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { keepForRoom, listedMove, takeForRoom } from "../src/lib/carry-over.ts";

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

test("listedMove: the first list that shows the model in another folder names where it went", () => {
  const order = (path: string) => ({ path, notation: "bpmn", id: "order" });
  const OLD = "processes/order.bpmn";
  const NEW = "processes/archive/order.bpmn";
  assert.equal(listedMove(OLD, []), undefined, "no list loaded");
  assert.equal(listedMove(OLD, [[order(OLD)]]), undefined, "still there");
  assert.equal(listedMove(OLD, [[order(NEW)]]), NEW);
  // one list still has the old path (not loaded anew yet), the other shows the move
  assert.equal(listedMove(OLD, [[order(OLD)], undefined, [order(NEW)]]), NEW);
  // another notation or another stem is no move; two candidates name none
  assert.equal(listedMove(OLD, [[{ path: "processes/archive/order.dmn", notation: "dmn", id: "order" }]]), undefined);
  assert.equal(listedMove(OLD, [[order(NEW), order("processes/old/order.bpmn")]]), undefined);
});
