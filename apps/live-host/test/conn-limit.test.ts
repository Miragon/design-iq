/**
 * WebSocket connection ceiling (src/domain/conn-limit.ts): a global cap, per address
 * until a connection signs in, then per user. Behind one proxy or office NAT address
 * the signed-in users no longer share one bucket.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type Admission, type Cap, CapWarnings, ConnectionLimiter } from "../src/domain/conn-limit.ts";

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

test("connections waiting to sign in have a host-wide budget: changing addresses cannot fill the host (review M39, M62)", () => {
  const l = new ConnectionLimiter({ total: 100, perAddress: 2, perUser: 10, pending: 3 });
  // an attacker rotating through addresses (a /64 of IPv6), never signing in
  const waiting = ["a", "b", "c"].map((address) => idOf(l.admit(address)));
  assert.deepEqual(l.admit("d"), { refused: "pending" });
  assert.equal(l.pending, 3);
  // a sign-in frees its waiting slot for the next person
  assert.ok(l.signIn(waiting[0], "petra"));
  assert.equal(l.pending, 2);
  assert.equal(l.signedIn(waiting[0]!), true);
  assert.equal(l.signedIn(waiting[1]!), false);
  const next = idOf(l.admit("e"));
  // a release frees it too, signed in or not, once
  l.release(next);
  l.release(next);
  assert.equal(l.pending, 2);
  l.release(waiting[0]!);
  assert.equal(l.pending, 2, "a signed-in connection was no longer waiting");
  assert.equal(l.signedIn("gone"), true, "an id no longer held has nothing to end");
});

test("a full pending budget pushes out the oldest waiting socket of the busiest address, never a fresh one (review of M39)", () => {
  let now = 0;
  const l = new ConnectionLimiter({ total: 100, perAddress: 40, perUser: 10, pending: 4 }, () => now);
  // an attacker parks three sockets from one address, someone else waits with one
  const parked = ["evil", "evil", "evil"].map((a) => idOf(l.admit(a)));
  const other = idOf(l.admit("office"));
  // a moment later nobody waited long enough: refused as before
  assert.deepEqual(l.admit("newcomer"), { refused: "pending" });
  now = 2000;
  const admitted = l.admit("newcomer");
  assert.ok("id" in admitted && admitted.evict === parked[0], "the attacker's oldest goes, not the office's");
  assert.equal(l.pending, 4);
  assert.equal(l.fromAddress("evil"), 2);
  assert.equal(l.signedIn(other), false, "the office's socket still waits");
  // the evicted socket's own close later releases nothing twice
  l.release(parked[0]!);
  assert.equal(l.pending, 4);
});

test("counts for the operator: open, signed in, waiting, the peaks, and each refusal by its setting (finding 38)", () => {
  const told: Array<[Cap, string]> = [];
  const l = new ConnectionLimiter({ total: 4, perAddress: 2, perUser: 1, pending: 3 }, Date.now, (cap, who) =>
    told.push([cap, who]),
  );
  const a = idOf(l.admit("office"));
  idOf(l.admit("office"));
  assert.deepEqual(l.admit("office"), { refused: "address" });
  assert.ok(l.signIn(a, "petra"));
  idOf(l.admit("home"));
  const b = idOf(l.admit("home"));
  assert.equal(l.signIn(b, "petra"), false, "petra holds her one connection");
  assert.deepEqual(l.admit("cafe"), { refused: "total" });
  assert.deepEqual(told, [
    ["address", "office"],
    ["user", "petra"],
    ["total", "cafe"],
  ]);
  assert.deepEqual(l.counts(), {
    open: 4,
    signedIn: 1,
    waitingToSignIn: 3,
    peakOpen: 4,
    peakWaitingFromOneAddress: 2,
    limits: { LIVE_MAX_WS: 4, LIVE_MAX_WS_PER_IP: 2, LIVE_MAX_WS_PENDING: 3, LIVE_MAX_WS_PER_USER: 1 },
    refused: { LIVE_MAX_WS: 1, LIVE_MAX_WS_PER_IP: 1, LIVE_MAX_WS_PENDING: 0, LIVE_MAX_WS_PER_USER: 1 },
  });
  // the peaks stay once the connections go
  for (const id of ["1", "2", "3", "4"]) l.release(id);
  const after = l.counts();
  assert.equal(after.open, 0);
  assert.equal(after.peakOpen, 4);
  assert.equal(after.peakWaitingFromOneAddress, 2);
});

test("a refusal at a cap is ONE warning per cap and address (or user) a minute, naming the setting; the next one counts the rest", () => {
  let now = 0;
  const lines: string[] = [];
  const warn = new CapWarnings({ total: 400, perAddress: 100, perUser: 40, pending: 100 }, (line) => lines.push(line), {
    now: () => now,
  });
  warn.refused("address", "172.18.0.1");
  warn.refused("address", "172.18.0.1");
  warn.refused("address", "172.18.0.1");
  warn.refused("address", "10.0.0.7");
  warn.refused("user", "petra");
  warn.refused("total", "10.0.0.8");
  warn.refused("total", "10.0.0.9");
  assert.equal(lines.length, 4, lines.join("\n"));
  assert.match(lines[0]!, /^connection refused at LIVE_MAX_WS_PER_IP=100: address 172\.18\.0\.1 is at its cap/);
  assert.match(lines[0]!, /behind one NAT or proxy address, set it to the peak number of sockets/);
  assert.match(lines[1]!, /address 10\.0\.0\.7/);
  assert.match(lines[2]!, /^connection refused at LIVE_MAX_WS_PER_USER=40: @petra has 40 live connections/);
  assert.match(lines[3]!, /^connection refused at LIVE_MAX_WS=400: the Live Host holds 400 connections/);
  // a minute later the same address is warned of again, with what was not
  now = 60_000;
  warn.refused("address", "172.18.0.1");
  assert.equal(lines.length, 5);
  assert.match(lines[4]!, /\(2 more refused since the last warning\)$/);
  warn.refused("pending", "10.0.0.9");
  assert.match(lines[5]!, /^connection refused at LIVE_MAX_WS_PENDING=100: 100 connections wait to sign in, host-wide/);
});

test("the warnings forget the keys of windows that are over: many addresses do not grow the map for good", () => {
  let now = 0;
  const lines: string[] = [];
  const warn = new CapWarnings({ total: 10, perAddress: 1, perUser: 1 }, (line) => lines.push(line), {
    now: () => now,
  });
  for (let i = 0; i < 300; i++) warn.refused("address", `10.0.${Math.floor(i / 250)}.${i % 250}`);
  assert.equal(lines.length, 300, "each address is warned of once");
  now = 61_000;
  warn.refused("address", "10.9.9.9");
  assert.ok((warn as unknown as { warned: Map<string, unknown> }).warned.size <= 257);
  // and an address of the window that is over is warned of anew
  warn.refused("address", "10.0.0.1");
  assert.equal(lines.length, 302);
});
