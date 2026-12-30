/**
 * The engine kit (engine-kit.ts) on a toy engine, before any real engine uses it:
 * every check runs and passes on the toy, and a toy with a bug fails the check
 * that is there to catch it (nondeterministic ids fail K4, an id a rename changes
 * fails K5, a context moved without a word fails K8, a parse refusal that
 * forwards the parser's message fails K10, a removed context's line that names a
 * value no outline shows fails K9 once a canaried text's own batch removes it, a
 * tidy that says it moved a context it left where it was, or changed a map it
 * left as it was, fails K17).
 *
 * The toy is the kit's (its ./conformance). It is not registered:
 * kit-collected.test.ts holds only the registered engines to a kit file, and
 * K16, which runs the registered engines in the worker, skips the toy. Here
 * every check runs through designIQ's host (DESIGNIQ_HOST: the gate, the change
 * loop, the AppError); the engine checks run on the toy directly in the kit's
 * own kit-conformance.test.ts. The toy's map is designIQ's (kit-inputs.ts), which
 * the last test holds to its folder.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import { toy, TOY_INAPPLICABLE, toySubject } from "@miragon/modeler-operations/conformance";

import type { ModelEngine } from "../src/index.ts";
import { KIT, type KitSubject } from "./engine-kit.ts";
import { input, INPUTS } from "./kit-inputs.ts";

/** the toy's fixture, a copy of the notations package's: it lacks its final newline, so it is not in the toy's canonical form */
const CONFERENCE = input("conference.cm.json");

/** designIQ's subject: the toy's, with the operations a co-edit makes inapplicable (K12) */
const subject = (engine: ModelEngine): KitSubject => ({
  ...toySubject(engine, CONFERENCE),
  inapplicable: TOY_INAPPLICABLE,
});

const SUBJECT = subject(toy());

/** K16 holds a registered engine in the worker to its inline run: the worker loads the shipped engines, not a toy */
const WORKER_ONLY = new Set(["K16"]);

for (const [name, check] of Object.entries(KIT)) {
  test(
    `${name} holds for the toy engine`,
    { skip: WORKER_ONLY.has(name) ? "the worker runs the shipped engines (./engines ENGINES), not the toy" : false },
    () => check(SUBJECT),
  );
}

test("K9 runs a canaried text's own batches: a leak only they provoke fails it", async () => {
  const leaky = subject(toy({ removeLeak: true }));
  await KIT.K9!(leaky);
  const own: KitSubject = {
    ...leaky,
    canaried: leaky.canaried.map((t) => ({ ...t, batches: [[{ op: "remove", ids: ["ctx_orders"] }]] })),
  };
  await assert.rejects(
    KIT.K9!(own),
    /K9 canaried task \d+: a canary in what the host shows/,
    "the remove names a fill",
  );
});

test("a toy with a bug fails the check there to catch it: K4, K5, K8, K10 and K17", async () => {
  await assert.rejects(KIT.K4!(subject(toy({ randomIds: true }))), /K4 example 0/, "random ids fail K4");
  await assert.rejects(
    KIT.K5!(subject(toy({ renameIds: true }))),
    /K5 .*: a rename changes no id/,
    "a renamed id fails K5",
  );
  await assert.rejects(
    KIT.K8!(subject(toy({ silentMove: true }))),
    /K8 example \d+: .* moved/,
    "a silent move fails K8",
  );
  await assert.rejects(
    KIT.K10!(subject(toy({ parseLeak: true }))),
    /K10 broken: a part of a canary in what the host shows/,
    "a parse refusal that forwards the parser's message fails K10",
  );
  await assert.rejects(
    KIT.K17!(subject(toy({ idleMove: true }))),
    /K17 tidy on .*: (an answer that changes nothing has no line of change|"moved ctx_\w+ right, off an overlap" names ctx_\w+, whose box did not change)/,
    "a line for a context that stayed fails K17",
  );
  await assert.rejects(
    KIT.K17!(subject(toy({ idleChange: true }))),
    /K17 tidy on .*: an answer that changes nothing has no line of change/,
    "a changed line in an answer that changes nothing fails K17",
  );
});

test("the declared list of the toy's inputs names the files of fixtures/kit-toy/, no more and no fewer", () => {
  assert.deepEqual(readdirSync(new URL("fixtures/kit-toy/", import.meta.url)).sort(), [...INPUTS].sort());
});
