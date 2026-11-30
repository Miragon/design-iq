/**
 * A live connection's token in the page (src/lib/api.ts liveTicket, finding 1): a
 * single-use ticket of the room, asked for with the session cookie at each sign-in.
 * The page never holds the session id, and no ticket ("") is a join the Live Host
 * refuses like an ended session, which brings the sign-in: a 401 only, never a host
 * that could not give one just then (review of finding 1).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

const { liveTicket } = await import("../src/lib/api.ts");

const asked: Array<{ path: string; method: string; body: string; credentials: string | undefined }> = [];
type Answer = { status: number; body: unknown } | "offline";
let answer: Answer = { status: 200, body: { ticket: "t-1" } };
/** answers given before `answer`, one per request */
const first: Answer[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  asked.push({
    path: new URL(String(input), "http://localhost/").pathname,
    method: init?.method ?? "GET",
    body: String(init?.body ?? ""),
    credentials: init?.credentials,
  });
  const now = first.shift() ?? answer;
  if (now === "offline") throw new TypeError("Failed to fetch");
  return new Response(JSON.stringify(now.body), { status: now.status });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

test("a sign-in asks for a ticket of its room with a POST, and signs in with it", async () => {
  assert.equal(await liveTicket("acme/models/processes/order.bpmn"), "t-1");
  assert.deepEqual(asked.at(-1), {
    path: "/api/ws-ticket",
    method: "POST",
    body: JSON.stringify({ room: "acme/models/processes/order.bpmn" }),
    // same-origin: the cookie rides along as with every API call, nothing else
    credentials: undefined,
  });
});

test("a host that cannot give a ticket just then is asked again: a valid session is never told it ended", async () => {
  answer = { status: 200, body: { ticket: "t-2" } };
  // the host restarting behind its proxy: a 503, a 502, no answer, then the ticket
  first.push(
    { status: 503, body: { error: "the Live Host is restarting", code: "host/restarting" } },
    { status: 502, body: "" },
    "offline",
  );
  const before = asked.length;
  assert.equal(await liveTicket("acme/models/processes/order.bpmn", [1, 1, 1, 1]), "t-2");
  assert.equal(asked.length - before, 4, "three passing failures, then the ticket");
  // with the pauses of the page itself: the first try again comes within a second
  first.push({ status: 503, body: { error: "the Live Host is restarting" } });
  const started = Date.now();
  assert.equal(await liveTicket("acme/models/processes/order.bpmn"), "t-2");
  assert.ok(Date.now() - started < 1000);
});

test("no ticket signs in with nothing, never throws: a 401, an answer, or a host still away after the last try", async () => {
  answer = { status: 401, body: { error: "not logged in" } };
  let before = asked.length;
  assert.equal(await liveTicket("acme/models/processes/order.bpmn", [1, 1]), "");
  assert.equal(asked.length - before, 1, "a session that ended is not asked again");
  answer = { status: 400, body: { error: "room must be <repository>/<path of a model>" } };
  assert.equal(await liveTicket("x", [1, 1]), "");
  answer = { status: 503, body: { error: "the Live Host is restarting", code: "host/restarting" } };
  before = asked.length;
  assert.equal(await liveTicket("acme/models/processes/order.bpmn", [1, 1]), "");
  assert.equal(asked.length - before, 3, "tried again after each pause, then given up");
  answer = "offline";
  assert.equal(await liveTicket("acme/models/processes/order.bpmn", [1]), "");
});
