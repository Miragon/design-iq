/**
 * Who may speak for an awareness client id (awareness-claims.ts): the person
 * whose connection announced it first while the room is loaded. The room
 * cases with real sessions and a 2^53 replay are in awareness-ties.test.ts;
 * these run the rules on their own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { awarenessClaims, type AwarenessRoom } from "../src/application/awareness-claims.ts";

const connection = (login: string, provider = "oidc") => ({ context: { user: { login, provider } } });
const room = (held: Map<number, unknown> = new Map(), clientID = 1): AwarenessRoom => ({
  name: "acme/models/processes/order.bpmn",
  awareness: { clientID, getStates: () => held },
});
/** what of an update stays: the states' client ids, then the removals' */
const admitted = (states: Map<number, unknown>, removed: Set<number>) => [[...states.keys()], [...removed]];

test("the first person to announce a client id holds it: her other connections may send its state and remove it, nobody else may", () => {
  const lines: string[] = [];
  const claims = awarenessClaims((line) => lines.push(line));
  const r = room();
  const ana = connection("ana");
  const anaAgain = connection("ana");
  const mallory = connection("mallory");

  let states = new Map<number, unknown>([[10, { user: { name: "Ana" } }]]);
  assert.deepEqual(claims.admit(r, ana, states, new Set()), []);
  assert.deepEqual(admitted(states, new Set()), [[10], []]);

  // a half-open reconnect or another tab: the same person
  states = new Map([[10, { user: { name: "Ana" } }]]);
  let removed = new Set<number>();
  assert.deepEqual(claims.admit(r, anaAgain, states, removed), []);
  assert.deepEqual(admitted(states, removed), [[10], []]);

  // Mallory's replay of it, a state of his own beside it, and a removal of it
  states = new Map([
    [10, { user: { name: "Ana" }, canvas: { selection: ["Task_Mallory"] } }],
    [20, { user: { name: "Mallory" } }],
  ]);
  assert.deepEqual(claims.admit(r, mallory, states, new Set()), [10]);
  assert.deepEqual(admitted(states, new Set()), [[20], []]);
  removed = new Set([10]);
  assert.deepEqual(claims.admit(r, mallory, new Map(), removed), [], "a dropped removal is routine");
  assert.deepEqual([...removed], []);

  // Ana's own removal (a page hide) stands, and her client id stays hers afterwards
  removed = new Set([10]);
  claims.admit(r, ana, new Map(), removed);
  assert.deepEqual([...removed], [10]);
  states = new Map([[10, { user: { name: "Ana" }, canvas: { selection: ["Task_Mallory"] } }]]);
  assert.deepEqual(claims.admit(r, mallory, states, new Set()), [10]);
  assert.equal(states.size, 0);

  // logged once per connection, with the room and the sender's login
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(
    lines[0]!,
    /^WARN: acme\/models\/processes\/order\.bpmn: @mallory sent a presence for a client id another/,
  );
});

test("a peer's removal of a client id nobody announced, the host's own states and another provider's login are refused", () => {
  const lines: string[] = [];
  const claims = awarenessClaims((line) => lines.push(line));
  // 1 is the room's own client id; 30 an AI client's lease the host put into the room
  const r = room(new Map([[30, { user: { name: "Claude", kind: "agent" } }]]), 1);
  const ana = connection("ana");

  // y-protocols forwards a peer it timed out; a removal nobody owns would only raise the room's clock
  const removed = new Set([40]);
  claims.admit(r, ana, new Map(), removed);
  assert.deepEqual([...removed], []);
  // and does not claim it: its owner may still announce it
  const states = new Map<number, unknown>([[40, { user: { name: "Ben" } }]]);
  assert.deepEqual(claims.admit(r, connection("ben"), states, new Set()), []);
  assert.deepEqual([...states.keys()], [40]);

  const hosts = new Map<number, unknown>([
    [30, { user: { name: "Claude", kind: "agent" }, canvas: { selection: ["Task_1"] } }],
    [1, { user: { name: "Host" } }],
  ]);
  assert.deepEqual(claims.admit(r, ana, hosts, new Set([30, 1])), [30, 1]);
  assert.equal(hosts.size, 0);

  // the same login at another identity provider is another person
  const bens = new Map<number, unknown>([[40, { user: { name: "Ben" } }]]);
  assert.deepEqual(claims.admit(r, connection("ben", "github"), bens, new Set()), [40]);

  // each room on its own
  const other = room();
  const fresh = new Map<number, unknown>([[40, { user: { name: "Ben" } }]]);
  assert.deepEqual(claims.admit(other, connection("ben", "github"), fresh, new Set()), []);
  assert.equal(lines.length, 2, lines.join("\n"));
});
