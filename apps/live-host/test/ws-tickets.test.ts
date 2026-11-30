/**
 * WsTicketStore (src/application/ws-tickets.ts): the security properties the
 * MCP-App live connection stands on — single-use, room-bound, short TTL.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_OPEN_PER_MINTER, type TicketUser, WsTicketStore } from "../src/application/ws-tickets.ts";

const USER: TicketUser = { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" };
const ROOM = "acme/models/processes/order.bpmn";

test("issue → redeem round-trip yields the minting user, exactly once", () => {
  const store = new WsTicketStore();
  const ticket = store.issue(USER, ROOM);
  assert.deepEqual(store.redeem(ticket, ROOM), { ...USER, checked: true });
  // single-use: the second redeem is dead
  assert.equal(store.redeem(ticket, ROOM), undefined);
});

test("room-bound: a ticket presented for another room dies AND is consumed", () => {
  const store = new WsTicketStore();
  const ticket = store.issue(USER, ROOM);
  assert.equal(store.redeem(ticket, "acme/models/processes/other.bpmn"), undefined);
  // consumed on the mismatch — no second try against the right room
  assert.equal(store.redeem(ticket, ROOM), undefined);
});

test("TTL: an expired ticket is refused; expired entries are swept on issue", () => {
  let now = 1_000_000;
  const store = new WsTicketStore(() => now);
  const ticket = store.issue(USER, ROOM);
  now += 60_001;
  assert.equal(store.redeem(ticket, ROOM), undefined);
  for (let i = 0; i < 10; i++) store.issue(USER, ROOM);
  now += 30_000;
  const young = store.issue(USER, ROOM);
  assert.equal(store.size, 11, "none expired yet");
  now += 30_001;
  store.issue(USER, ROOM);
  assert.equal(store.size, 2, "the ten expired ones are swept, the young one stays");
  assert.deepEqual(store.redeem(young, ROOM), { ...USER, checked: true });
});

test("unknown tickets are refused", () => {
  const store = new WsTicketStore();
  assert.equal(store.redeem("no-such-ticket", ROOM), undefined);
});

test("a ticket keeps the session that minted it: the connection it admits ends with that session", () => {
  const store = new WsTicketStore();
  const by = { id: "sess-1", user: { ...USER }, createdAt: Date.now() };
  const ticket = store.issue(USER, ROOM, by);
  assert.deepEqual(store.redeem(ticket, ROOM), { ...USER, by, checked: true });
});

test("a page's ticket says its write right was not checked: the join asks it (finding 1)", () => {
  const store = new WsTicketStore();
  const by = { id: "sess-1", user: { ...USER }, createdAt: Date.now() };
  const ticket = store.issue(USER, ROOM, by, { checked: false });
  assert.deepEqual(store.redeem(ticket, ROOM), { ...USER, by, checked: false });
  assert.equal(store.redeem(ticket, ROOM), undefined, "single-use like every ticket");
});

const minter = (id: string) => ({ id, user: { ...USER }, createdAt: 0 });

test("one session's open tickets stay bounded: its oldest gives way, nobody else's (review of finding 1)", () => {
  const store = new WsTicketStore();
  const flood = minter("sess-flood");
  const other = minter("sess-other");
  const kept = store.issue(USER, ROOM, other, { checked: false });
  const first = store.issue(USER, ROOM, flood, { checked: false });
  let last = first;
  for (let i = 0; i < 5_000; i++) last = store.issue(USER, ROOM, flood, { checked: false });
  assert.equal(store.size, MAX_OPEN_PER_MINTER + 1, "the flood holds its cap, the other session its one");
  assert.equal(store.redeem(first, ROOM), undefined, "the flood's oldest gave way");
  assert.deepEqual(store.redeem(last, ROOM), { ...USER, by: flood, checked: false });
  assert.deepEqual(store.redeem(kept, ROOM), { ...USER, by: other, checked: false }, "another session's stays");
  // without a session (a ticket of no minting session) the person is the minter
  const loose = new WsTicketStore();
  for (let i = 0; i < 1_000; i++) loose.issue(USER, ROOM);
  assert.equal(loose.size, MAX_OPEN_PER_MINTER);
});

test("a mint does not walk the open tickets: its cost stays flat however many are open (review of finding 1)", () => {
  let reads = 0;
  let now = 1_000_000;
  const store = new WsTicketStore(() => {
    reads++;
    return now;
  });
  // 40,000 open tickets of 160 sessions, none expired
  for (let s = 0; s < 160; s++) {
    const by = minter(`sess-${s}`);
    for (let i = 0; i < 250; i++) store.issue(USER, ROOM, by, { checked: false });
  }
  assert.equal(store.size, 40_000);
  reads = 0;
  store.issue(USER, ROOM, minter("sess-new"), { checked: false });
  assert.ok(reads <= 2, `one mint read the clock ${reads} times`);

  // and in time: 2,000 mints with 40,000 open cost about what they cost with none open
  const mints = (into: WsTicketStore): number => {
    const by = minter("sess-timed");
    const start = performance.now();
    for (let i = 0; i < 2_000; i++) into.issue(USER, ROOM, by, { checked: false });
    return performance.now() - start;
  };
  const empty = new WsTicketStore(() => now);
  mints(empty); // warm up
  const alone = mints(new WsTicketStore(() => now));
  const crowded = mints(store);
  assert.ok(
    crowded < alone * 10 + 50,
    `2,000 mints took ${crowded.toFixed(1)} ms with 40,000 open, ${alone.toFixed(1)} ms alone`,
  );
  now += 60_001;
  store.issue(USER, ROOM);
  assert.equal(store.size, 1, "all expired: the sweep empties the store");
});
