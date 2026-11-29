/**
 * Following a background todo job (src/lib/todo-jobs.ts, review L27): the
 * follower asks through the query cache, so it shares the Todos panel's
 * request; it stops when the Live Host refuses to answer (a 401, a 403, a
 * 404) and on a sign-out (stopTodoJobs), and asks a host that does not answer
 * again after a pause that doubles up to a cap, giving up after a few
 * failures in a row instead of asking every two seconds for good.
 */
import assert from "node:assert/strict";
import { afterEach, test, type TestContext } from "node:test";

import { closeDom } from "./component-dom.ts";

const { notifyManager, QueryClient } = await import("@tanstack/react-query");
// the cache notifies on the next macrotask by default, which the mocked timers would hold
notifyManager.setScheduler(queueMicrotask);
// sonner dismisses a toast on the next frame, which jsdom has not
globalThis.requestAnimationFrame ??= (callback: FrameRequestCallback): number => {
  queueMicrotask(() => callback(0));
  return 0;
};
const { FIRST_DELAY_MS, MAX_DELAY_MS, MAX_FAILURES, followTodoJob, followedTodoJobs, retryDelay, stopTodoJobs } =
  await import("../src/lib/todo-jobs.ts");

const job = {
  id: "j1",
  kind: "move" as const,
  notation: "bpmn",
  from: "order",
  to: "order-to-cash",
  state: "running" as const,
  total: 3,
  done: 1,
  failed: 0,
};

/** the Live Host's answers to GET …/todo-jobs, one per ask; the last one repeats */
function host(t: TestContext, answers: Array<() => Response>) {
  let asked = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.match(String(input), /\/api\/repos\/acme\/models\/todo-jobs$/);
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    return answer!();
  });
  return { asked: () => asked };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });
const offline = () => {
  throw new TypeError("Failed to fetch");
};

/** let the follower's ask and its answer run (setImmediate is not among the mocked timers) */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

afterEach(() => stopTodoJobs());
test.after(closeDom);

test("retryDelay: doubles from the first pause and stops at the cap", () => {
  assert.equal(retryDelay(1), FIRST_DELAY_MS);
  assert.equal(retryDelay(2), FIRST_DELAY_MS * 2);
  assert.equal(retryDelay(3), FIRST_DELAY_MS * 4);
  assert.equal(retryDelay(20), MAX_DELAY_MS);
});

for (const status of [401, 403, 404]) {
  test(`a ${status} ends the follower: no ask after it`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const answers = host(t, [json(200, [job]), json(status, { error: "no" })]);
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    followTodoJob("acme/models", job, qc);
    await settle();
    assert.equal(answers.asked(), 1);
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(answers.asked(), 2, "asked again while the job runs");
    for (let i = 0; i < 10; i++) {
      t.mock.timers.tick(MAX_DELAY_MS);
      await settle();
    }
    assert.equal(answers.asked(), 2, `nothing asked after the ${status}`);
    assert.equal(followedTodoJobs(), 0);
  });
}

test("a host that does not answer is asked again later each time, and given up on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const answers = host(t, [offline]);
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  followTodoJob("acme/models", job, qc);
  await settle();
  assert.equal(answers.asked(), 1);
  // the second ask waits the first pause, not the old fixed two seconds forever
  t.mock.timers.tick(FIRST_DELAY_MS - 1);
  await settle();
  assert.equal(answers.asked(), 1);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(answers.asked(), 2);
  // the third waits twice as long
  t.mock.timers.tick(FIRST_DELAY_MS * 2 - 1);
  await settle();
  assert.equal(answers.asked(), 2);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(answers.asked(), 3);
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(MAX_DELAY_MS);
    await settle();
  }
  assert.equal(answers.asked(), MAX_FAILURES, "given up after MAX_FAILURES failures in a row");
  assert.equal(followedTodoJobs(), 0);
});

test("a sign-out stops every follower, also one waiting to ask again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const answers = host(t, [json(200, [job])]);
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  followTodoJob("acme/models", job, qc);
  await settle();
  assert.equal(followedTodoJobs(), 1);
  stopTodoJobs();
  assert.equal(followedTodoJobs(), 0);
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.equal(answers.asked(), 1, "no ask after the sign-out");
});

test("the follower and the Todos panel share one request", async (t) => {
  const answers = host(t, [json(200, [job])]);
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  // the panel's query asked a moment ago
  await qc.fetchQuery({
    queryKey: ["todo-jobs", "acme/models"],
    queryFn: async () => (await fetch("/api/repos/acme/models/todo-jobs")).json(),
  });
  assert.equal(answers.asked(), 1);
  followTodoJob("acme/models", job, qc);
  await settle();
  assert.equal(answers.asked(), 1, "the follower read the panel's fresh answer");
});
