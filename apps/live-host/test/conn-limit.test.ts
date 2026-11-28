/**
 * WebSocket connection ceiling (src/domain/conn-limit.ts): a global cap, per address
 * until a connection signs in, then per user. Behind one proxy or office NAT address
 * the signed-in users no longer share one bucket.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type Admission, ConnectionLimiter } from "../src/domain/conn-limit.ts";

const idOf = (a: Admission): string => {
  assert.ok("id" in a, `admitted, got ${JSON.stringify(a)}`);
  return a.id;
};

test("admits up to the global cap, then refuses with the cap it hit", () => {
  const l = new ConnectionLimiter({ total: 3, perAddress: 10, perUser: 10 });
  idOf(l.admit("a"));
  idOf(l.admit("b"));
  idOf(l.admit("c"));
  assert.equal(l.active, 3);
  assert.deepEqual(l.admit("d"), { refused: "total" });
});

test("the per-address cap stops one client monopolising slots; other addresses still get in", () => {
  const l = new ConnectionLimiter({ total: 100, perAddress: 2, perUser: 10 });
  idOf(l.admit("x"));
  idOf(l.admit("x"));
  assert.deepEqual(l.admit("x"), { refused: "address" });
  idOf(l.admit("y"));
});

test("a signed-in connection leaves its address's bucket: forty people behind one proxy all get in", () => {
  const l = new ConnectionLimiter({ total: 400, perAddress: 40, perUser: 40 });
  for (let person = 0; person < 40; person++) {
    // a tab with a board: two sockets per person, all from the proxy's address
    for (let socket = 0; socket < 2; socket++) assert.ok(l.signIn(idOf(l.admit("proxy")), `user-${person}`));
  }
  assert.equal(l.active, 80);
  assert.equal(l.fromAddress("proxy"), 0);
  assert.equal(l.ofUser("user-7"), 2);
});

test("a user at the per-user cap is refused, and that connection keeps counting on its address", () => {
  const l = new ConnectionLimiter({ total: 100, perAddress: 10, perUser: 2 });
  assert.ok(l.signIn(idOf(l.admit("a")), "petra"));
  assert.ok(l.signIn(idOf(l.admit("b")), "petra"));
  const third = idOf(l.admit("a"));
  assert.equal(l.signIn(third, "petra"), false);
  assert.equal(l.fromAddress("a"), 1);
  assert.equal(l.ofUser("petra"), 2);
  l.release(third);
  assert.equal(l.fromAddress("a"), 0);
});

test("a second sign-in on one socket (several rooms) and an unknown id pass without counting twice", () => {
  const l = new ConnectionLimiter({ total: 10, perAddress: 10, perUser: 1 });
  const id = idOf(l.admit("a"));
  assert.ok(l.signIn(id, "petra"));
  assert.ok(l.signIn(id, "petra"), "the same socket joins its next room");
  assert.equal(l.ofUser("petra"), 1);
  assert.ok(l.signIn(undefined, "petra"), "no header (a direct connection): nothing to move");
  assert.ok(l.signIn("999", "petra"), "a connection already gone");
});

test("release frees whichever bucket the connection is in, once, and prunes at zero", () => {
  const l = new ConnectionLimiter({ total: 2, perAddress: 1, perUser: 1 });
  const before = idOf(l.admit("x"));
  assert.deepEqual(l.admit("x"), { refused: "address" });
  l.release(before);
  l.release(before);
  assert.equal(l.active, 0);
  const signed = idOf(l.admit("x"));
  assert.ok(l.signIn(signed, "petra"));
  l.release(signed);
  assert.equal(l.ofUser("petra"), 0);
  assert.equal(l.active, 0);
  idOf(l.admit("x"));
});
