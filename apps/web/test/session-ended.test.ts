/**
 * One way a 401 ends the session in the page (src/lib/queries.ts
 * sessionEnded, review M70): any query or mutation the Live Host answers
 * with a 401 has the session read again, whose 401 hands the page to the
 * root layout's sign-in; the session's own 401 does not ask again (it IS the
 * signed-out state), and an answer that is no 401 leaves the session alone.
 */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

const { MutationObserver, QueryObserver } = await import("@tanstack/react-query");
const { queryClient, sessionEnded } = await import("../src/lib/queries.ts");
const { ApiError, fetchMe, fetchProcesses, moveModels } = await import("../src/lib/api.ts");

/** what the host answers, by path; every ask is counted */
let answers: Record<string, { status: number; body: unknown }> = {};
const asked: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input), "http://localhost/").pathname;
  asked.push(path);
  const answer = answers[path] ?? { status: 404, body: { error: `no ${path}` } };
  return new Response(JSON.stringify(answer.body), { status: answer.status });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
const meAsked = (): number => asked.filter((p) => p === "/api/me").length;

beforeEach(() => {
  queryClient.clear();
  asked.length = 0;
  answers = { "/api/me": { status: 200, body: { user: { login: "ada" }, wsToken: "s" } } };
});

/** the root layout's session query, on the page as on every page */
async function mountSession(): Promise<() => void> {
  const me = new QueryObserver(queryClient, { queryKey: ["me"], queryFn: fetchMe });
  const off = me.subscribe(() => undefined);
  await settle();
  return off;
}

test("a query the host answers with a 401 has the session read again", async () => {
  const off = await mountSession();
  const before = meAsked();
  answers["/api/repos/acme/models/processes"] = { status: 401, body: { error: "not logged in" } };
  answers["/api/me"] = { status: 401, body: { error: "not logged in" } };
  await assert.rejects(
    queryClient.fetchQuery({ queryKey: ["processes", "acme/models"], queryFn: () => fetchProcesses("acme/models") }),
  );
  await settle();
  assert.equal(meAsked(), before + 1, "the session was read again, once");
  // the session's own 401 does not ask again: it is the signed-out state
  await settle();
  await settle();
  assert.equal(meAsked(), before + 1, "no loop on the session's own 401");
  off();
});

test("a mutation the host answers with a 401 has the session read again", async () => {
  const off = await mountSession();
  const before = meAsked();
  answers["/api/repos/acme/models/move"] = { status: 401, body: { error: "not logged in" } };
  const move = new MutationObserver(queryClient, {
    mutationFn: () => moveModels("acme/models", { paths: ["processes/a.bpmn"], folder: "sub" }),
  });
  await assert.rejects(move.mutate());
  await settle();
  assert.equal(meAsked(), before + 1);
  off();
});

test("an answer that is no 401 leaves the session alone", async () => {
  const off = await mountSession();
  const before = meAsked();
  answers["/api/repos/acme/models/processes"] = { status: 403, body: { error: "no write access" } };
  await assert.rejects(
    queryClient.fetchQuery({
      queryKey: ["processes", "acme/models"],
      queryFn: () => fetchProcesses("acme/models"),
      retry: false,
    }),
  );
  await settle();
  assert.equal(meAsked(), before);
  off();
});

test("sessionEnded: true for a 401 only, which a caller outside the caches hands over", () => {
  assert.equal(sessionEnded(new ApiError("not logged in", 401)), true);
  assert.equal(sessionEnded(new ApiError("no write access", 403)), false);
  assert.equal(sessionEnded(new TypeError("Failed to fetch")), false);
});
