/**
 * The SPAs' query defaults (@designiq/api-client): what may pass on its own (a host
 * restarting, a proxy between deploys, the network) is retried; an answer is not,
 * and a 401 signs the person out at once (review M76, M77).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiError, isSignedOut, retryTransient } from "@designiq/api-client";

test("retryTransient: network failures and 5xx up to three times, never a 4xx", () => {
  assert.equal(retryTransient(0, new TypeError("Failed to fetch")), true);
  assert.equal(retryTransient(2, new ApiError("bad gateway", 502)), true);
  assert.equal(retryTransient(3, new ApiError("bad gateway", 502)), false, "three retries, then the error shows");
  for (const status of [400, 401, 403, 404, 409, 422]) {
    assert.equal(retryTransient(0, new ApiError("no", status)), false, String(status));
  }
});

test("isSignedOut: only a 401", () => {
  assert.equal(isSignedOut(new ApiError("not logged in", 401)), true);
  assert.equal(isSignedOut(new ApiError("bad gateway", 502)), false);
  assert.equal(isSignedOut(new TypeError("Failed to fetch")), false);
  assert.equal(isSignedOut(null), false);
});
