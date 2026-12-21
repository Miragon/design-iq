/**
 * The engine checks (kit-conformance.ts) on the toy engine (kit-toy.ts), run
 * directly, as Miragon/modeler-suite will run them once S1 of ADR 0011 moves them
 * there: every check runs and passes on the toy through directHost, which runs
 * the engine without a gate, and a toy with a bug fails the check that is there
 * to catch it (nondeterministic ids fail K4, an id a rename changes fails K5, a
 * context moved without a word fails K8, and so does an add that declares no id
 * it creates, since K8 holds the graph to the declared ids on any host, a parse
 * refusal that forwards the parser's message fails K10, since directHost shows
 * a refusal's message, a removed context's line that names a value no outline
 * shows fails K9 once a canaried text's own batch removes it, a tidy that says
 * it moved a context it left where it was, or changed a map it left as it was,
 * fails K17, even where the engine's own verdict says the map changed, since
 * directHost decides `unchanged` from the text). And the timing a bound holds
 * (engine-level.ts: kitBoundOn, kitTimed) is tested here.
 *
 * Like the engine-level tests, this file imports nothing of designIQ (pnpm arch:
 * engine-level-tests-import-nothing-of-designiq); engine-kit-toy.test.ts runs
 * the same checks on the toy through designIQ's host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ModelEngine } from "../src/core/contract.ts";
import { KIT_BOUND_MS, KIT_SLOW_RUNNER_FACTOR, kitBoundOn, kitTimed, kitTook } from "./engine-level.ts";
import { CONFORMANCE, directHost, type KitSubject } from "./kit-conformance.ts";
import { input } from "./kit-inputs.ts";
import { toy, TOY_READING, toySubject } from "./kit-toy.ts";

/** the toy's fixture, a copy of the notations package's: it lacks its final newline, so it is not in the toy's canonical form */
const CONFERENCE = input("conference.cm.json");

/** the toy's subject on `engine`: the toy, or a toy with a bug */
const subject = (engine: ModelEngine): KitSubject => toySubject(engine, CONFERENCE);

const SUBJECT = subject(toy());
/** the toy run directly, on its own reading of its maps */
const HOST = directHost(TOY_READING);

for (const [name, check] of Object.entries(CONFORMANCE)) {
  test(`${name} holds for the toy engine, run directly`, () => check(SUBJECT, HOST));
}

test("K9 runs a canaried text's own batches: a leak only they provoke fails it, run directly", async () => {
  const leaky = subject(toy({ removeLeak: true }));
  await CONFORMANCE.K9(leaky, HOST);
  const own: KitSubject = {
    ...leaky,
    canaried: leaky.canaried.map((t) => ({ ...t, batches: [[{ op: "remove", ids: ["ctx_orders"] }]] })),
  };
  await assert.rejects(
    CONFORMANCE.K9(own, HOST),
    /K9 canaried task \d+: a canary in what the host shows/,
    "the remove names a fill",
  );
});

test("a toy with a bug fails the check there to catch it, run directly: K4, K5, K8, K10 and K17", async () => {
  await assert.rejects(CONFORMANCE.K4(subject(toy({ randomIds: true })), HOST), /K4 example 0/, "random ids fail K4");
  await assert.rejects(
    CONFORMANCE.K5(subject(toy({ renameIds: true })), HOST),
    /K5 .*: a rename changes no id/,
    "a renamed id fails K5",
  );
  await assert.rejects(
    CONFORMANCE.K8(subject(toy({ silentMove: true })), HOST),
    /K8 example \d+: .* moved/,
    "a silent move fails K8",
  );
  await assert.rejects(
    // directHost has no safety net: K8 holds the graph to the declared ids itself
    CONFORMANCE.K8(subject(toy({ undeclared: true })), HOST),
    /K8 example 0: the answer's ids declare what changed in the graph \(ctx_billing, ctx_payments\)/,
    "an add that declares no id fails K8",
  );
  await assert.rejects(
    // what directHost shows of a refusal carries its message
    CONFORMANCE.K10(subject(toy({ parseLeak: true })), HOST),
    /K10 broken: a part of a canary in what the host shows/,
    "a parse refusal that forwards the parser's message fails K10",
  );
  await assert.rejects(
    CONFORMANCE.K17(subject(toy({ idleMove: true })), HOST),
    /K17 tidy on .*: (an answer that changes nothing has no line of change|"moved ctx_\w+ right, off an overlap" names ctx_\w+, whose box did not change)/,
    "a line for a context that stayed fails K17",
  );
  await assert.rejects(
    CONFORMANCE.K17(subject(toy({ idleChange: true })), HOST),
    /K17 tidy on .*: an answer that changes nothing has no line of change/,
    "a changed line in an answer that changes nothing fails K17",
  );
  await assert.rejects(
    // directHost decides `unchanged` from the text, as a host does: the engine's own verdict hides no line
    CONFORMANCE.K17(subject(toy({ idleChange: true, lineVerdict: true })), HOST),
    /K17 tidy on .*: an answer that changes nothing has no line of change/,
    "a changed line in an answer that changes nothing fails K17, whatever the engine's own verdict says",
  );
});

test("a timing bound gives windows-latest the slow runner's factor, and holds G9's bound elsewhere", () => {
  assert.equal(KIT_SLOW_RUNNER_FACTOR, 2.5);
  assert.equal(kitBoundOn(KIT_BOUND_MS, "win32"), 5_000);
  assert.equal(kitBoundOn(KIT_BOUND_MS, "linux"), KIT_BOUND_MS);
  assert.equal(kitBoundOn(KIT_BOUND_MS, "darwin"), KIT_BOUND_MS);
  assert.equal(kitBoundOn(4_000, "win32"), 10_000);
  // this runner's own platform by default
  assert.equal(kitBoundOn(KIT_BOUND_MS), kitBoundOn(KIT_BOUND_MS, process.platform));
});

test("a timed run over its bound runs again on a fresh input, three runs at most, the fastest counting", async () => {
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const given = { run: 0 };
  const seen: object[] = [];
  // on the clock every run waits past the bound: a slow run is slow in every run, and fails
  const over = await kitTimed(
    5,
    async (input) => {
      seen.push(input);
      await wait(20);
      return seen.length;
    },
    { clock: "wall", input: given, fresh: structuredClone },
  );
  assert.equal(over.runs, 3, "three runs, no more");
  assert.equal(over.out, 1, "what the first run answered");
  assert.ok(over.ms >= 5 && over.wall >= 5, kitTook(over));
  assert.equal(seen[0], given, "the first run on the input given");
  assert.equal(new Set(seen).size, 3, "each run after it on a fresh copy");
  assert.deepEqual(seen, [given, given, given], "copies of the input given");
  assert.match(kitTook(over), /^\d+ ms \(the fastest of 3 runs\)$/);

  const under = await kitTimed(1_000, () => "done");
  assert.deepEqual([under.out, under.runs], ["done", 1], "a run under the bound runs once");

  // the calling thread's time (where the Node can tell it) counts none of a wait, so work a worker thread does for
  // it needs the process's clock
  const waited = await kitTimed(1_000, () => wait(50));
  assert.ok(waited.clock === "wall" || (waited.clock === "thread" && waited.ms < 25), kitTook(waited));
  assert.ok(waited.wall >= 40, kitTook(waited));
  if (waited.clock === "thread")
    assert.match(kitTook(waited), /^\d+ ms of the thread's CPU time \(\d+ ms on the clock\)$/);
});
