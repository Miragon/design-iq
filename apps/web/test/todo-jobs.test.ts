/**
 * Following a background todo job (src/lib/todo-jobs.ts, review L27): the
 * follower asks through the query cache, so it shares the Todos panel's
 * request; it stops when the Live Host refuses to answer (a 401, a 403, a
 * 404) and on a sign-out (stopTodoJobs), and asks a host that does not answer
 * again after a pause that doubles up to a cap, giving up after a few
 * failures in a row instead of asking every two seconds for good. A 403 or
 * 404 after its progress was shown says so in the toast. The Todos panel's
 * own query asks by the same rules.
 */
import assert from "node:assert/strict";
import { afterEach, test, type TestContext } from "node:test";

import { closeDom } from "./component-dom.ts";

const { notifyManager, QueryClient, QueryObserver } = await import("@tanstack/react-query");
const { toast } = await import("sonner");
// the cache notifies on the next macrotask by default, which the mocked timers would hold
notifyManager.setScheduler(queueMicrotask);
// sonner dismisses a toast on the next frame, which jsdom has not
globalThis.requestAnimationFrame ??= (callback: FrameRequestCallback): number => {
  queueMicrotask(() => callback(0));
  return 0;
};
const { FIRST_DELAY_MS, MAX_DELAY_MS, MAX_FAILURES, followTodoJob, followedTodoJobs, retryDelay, stopTodoJobs } =
  await import("../src/lib/todo-jobs.ts");
const { todoJobsQuery } = await import("../src/lib/queries.ts");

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

test("a 403 or 404 after the progress was shown says so in the toast instead of taking it away", async (t) => {
  for (const [status, body, said] of [
    [403, { error: "@ada: no write access to acme/models", code: "repo/no-write-access" }, /no longer have write/],
    [404, { error: "not a connected repository: acme/models", code: "repo/not-connected" }, /not a connected/],
  ] as const) {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const errors = t.mock.method(toast, "error", () => "");
    const dismissed = t.mock.method(toast, "dismiss", () => "");
    host(t, [json(200, [job]), json(status, body)]);
    followTodoJob("acme/models", job, new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }));
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(followedTodoJobs(), 0, `${status}: no longer followed`);
    assert.equal(dismissed.mock.callCount(), 0, `${status}: the progress toast is not just taken away`);
    assert.equal(errors.mock.callCount(), 1, `${status}: it says why`);
    const [title, options] = errors.mock.calls[0]!.arguments as [string, { id: string; description: string }];
    assert.equal(title, "Lost track of the todos of 'order'");
    assert.equal(options.id, "todo-job:acme/models|j1", `${status}: in place of the progress`);
    assert.match(options.description, said, `${status}: ${options.description}`);
    t.mock.restoreAll();
    t.mock.timers.reset();
  }
});

test("a 401 takes the progress toast away: the sign-in takes the page", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const errors = t.mock.method(toast, "error", () => "");
  const dismissed = t.mock.method(toast, "dismiss", () => "");
  host(t, [json(200, [job]), json(401, { error: "sign in" })]);
  followTodoJob("acme/models", job, new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }));
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(dismissed.mock.callCount(), 1);
  assert.equal(errors.mock.callCount(), 0);
});

test("the Todos panel's query: every second while a job runs, later each time the host fails", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const failing = json(500, { error: "the tracker is slow" });
  const answers = host(t, [json(200, [job]), failing, failing, failing, failing, failing, failing, json(200, [job])]);
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const observer = new QueryObserver(qc, todoJobsQuery("acme/models"));
  const unsubscribe = observer.subscribe(() => {});
  t.after(unsubscribe);
  /** the asks while `ms` pass */
  const during = async (ms: number): Promise<number> => {
    const before = answers.asked();
    for (let left = ms; left > 0; left -= 500) {
      t.mock.timers.tick(Math.min(500, left));
      await settle();
    }
    return answers.asked() - before;
  };
  await settle();
  assert.equal(answers.asked(), 1);
  assert.equal(await during(1000), 1, "a running job: asked every second");
  // failed at 1 s, one second after the last answer: the pause is the first one
  assert.equal(await during(FIRST_DELAY_MS - 500), 0, "not asked again at once");
  assert.equal(await during(500), 1, "asked again after the first pause");
  // failing for 3 s: the next pause is as long
  assert.equal(await during(3000 - 500), 0);
  assert.equal(await during(500), 1, "the pause doubles");
  for (const pause of [6000, 12_000, 24_000, MAX_DELAY_MS]) {
    assert.equal(await during(pause - 500), 0, `not within ${pause} ms`);
    if (pause === MAX_DELAY_MS) break;
    assert.equal(await during(500), 1, `asked again after ${pause} ms`);
  }
  assert.equal(answers.asked(), 7, "six failures in a row");
  assert.equal(await during(500), 1, "the host answers again");
  assert.equal(await during(1000), 1, "a running job: asked every second again");
});

for (const status of [401, 403, 404]) {
  test(`the Todos panel's query stops after a ${status}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const answers = host(t, [json(200, [job]), json(status, { error: "no" })]);
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    const unsubscribe = new QueryObserver(qc, todoJobsQuery("acme/models")).subscribe(() => {});
    t.after(unsubscribe);
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(answers.asked(), 2);
    for (let i = 0; i < 10; i++) {
      t.mock.timers.tick(MAX_DELAY_MS);
      await settle();
    }
    assert.equal(answers.asked(), 2, `nothing asked after the ${status}`);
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
