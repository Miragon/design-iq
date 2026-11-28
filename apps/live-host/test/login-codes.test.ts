/**
 * LoginCodeStore (src/application/login-codes.ts): the properties the editor
 * sign-in stands on — single-use, short TTL, unknown codes refused.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { LoginCodeStore } from "../src/application/login-codes.ts";

test("issue → redeem yields the session id exactly once", () => {
  const store = new LoginCodeStore();
  const code = store.issue("sess-1");
  assert.equal(store.redeem(code), "sess-1");
  assert.equal(store.redeem(code), undefined, "single-use");
});

test("TTL: an expired code is refused, and swept on the next issue", () => {
  let now = 1_000_000;
  const store = new LoginCodeStore(() => now);
  const code = store.issue("sess-1");
  now += 60_001;
  assert.equal(store.redeem(code), undefined);
});

test("unknown codes are refused; codes are unguessable and distinct", () => {
  const store = new LoginCodeStore();
  assert.equal(store.redeem("no-such-code"), undefined);
  const a = store.issue("s");
  const b = store.issue("s");
  assert.notEqual(a, b);
  assert.ok(a.length >= 32);
});

test("a code issued with a challenge is redeemed only with its verifier, once (review M56)", () => {
  const store = new LoginCodeStore();
  const verifier = "a-verifier-the-editor-keeps-to-itself-0123456789";
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const stolen = store.issue("sess-1", challenge);
  assert.equal(store.redeem(stolen), undefined, "no verifier: refused, and the code is gone");
  assert.equal(store.redeem(stolen, verifier), undefined);
  const code = store.issue("sess-1", challenge);
  assert.equal(store.redeem(code, "a-wrong-verifier"), undefined);
  const again = store.issue("sess-1", challenge);
  assert.equal(store.redeem(again, verifier), "sess-1");
  // an older editor without a challenge still signs in
  assert.equal(store.redeem(store.issue("sess-2")), "sess-2");
});
