/**
 * How long a connection's access checks take (src/domain/check-latency.ts): the
 * slowest answer of the last two windows that had one, per connection, so a refusal
 * waits as long as a hidden repository's own check would take (application/authz.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CheckLatency, LATENCY_WINDOW_MS } from "../src/domain/check-latency.ts";

test("the slowest answer of the last two windows with one, per connection; a quiet connection keeps what it knew (review of the access cache)", () => {
  const latency = new CheckLatency();
  const W = LATENCY_WINDOW_MS;
  assert.equal(latency.slowest(1), undefined, "never measured");
  latency.record(1, 120, 0);
  latency.record(1, 300, 1_000);
  latency.record(1, 90, 2_000);
  latency.record(2, 20, 2_000);
  assert.equal(latency.slowest(1), 300, "the slowest, not an average");
  assert.equal(latency.slowest(2), 20, "each connection its own");
  // the next window: the slow answer is still the window before's
  latency.record(1, 100, W);
  assert.equal(latency.slowest(1), 300);
  // the window after: forgotten
  latency.record(1, 110, 2 * W);
  assert.equal(latency.slowest(1), 110);
  // no answers for hours: what it knew stands, until newer answers say otherwise
  assert.equal(latency.slowest(1), 110);
  latency.record(1, 50, 10 * W);
  assert.equal(latency.slowest(1), 110, "the last window that had answers is the one before");
  latency.record(1, 60, 11 * W);
  assert.equal(latency.slowest(1), 60);
});
