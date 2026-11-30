/**
 * A live connection's token in the page (src/lib/api.ts liveTicket, finding 1): a
 * single-use ticket of the room, asked for with the session cookie at each sign-in.
 * The page never holds the session id, and no ticket ("") is a join the Live Host
 * refuses like an ended session, which brings the sign-in.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

const { liveTicket } = await import("../src/lib/api.ts");

const asked: Array<{ path: string; method: string; body: string; credentials: string | undefined }> = [];
let answer: { status: number; body: unknown } | "offline" = { status: 200, body: { ticket: "t-1" } };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  asked.push({
    path: new URL(String(input), "http://localhost/").pathname,
    method: init?.method ?? "GET",
    body: String(init?.body ?? ""),
    credentials: init?.credentials,
  });
  if (answer === "offline") throw new TypeError("Failed to fetch");
  return new Response(JSON.stringify(answer.body), { status: answer.status });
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

test("no ticket (the session ended, the host is away) signs in with nothing, never throws", async () => {
  answer = { status: 401, body: { error: "not logged in" } };
  assert.equal(await liveTicket("acme/models/processes/order.bpmn"), "");
  answer = { status: 503, body: { error: "the Live Host is restarting", code: "host/restarting" } };
  assert.equal(await liveTicket("acme/models/processes/order.bpmn"), "");
  answer = "offline";
  assert.equal(await liveTicket("acme/models/processes/order.bpmn"), "");
});
