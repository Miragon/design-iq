/**
 * The test-file use-case (./sidecar) against an in-memory DecisionTestsStore:
 * what a save writes and when, the `decision:` key it keeps, the token it
 * answers with, and that a host's conflict reaches the caller untouched. The
 * Live Host's own store (the live document, the guarded first write, a link
 * at the path) is covered by apps/live-host/test/mcp.test.ts.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  DecisionTestsError,
  type DecisionTestsStore,
  readDecisionTests,
  runTestsFor,
  saveTestsFor,
  storedTestsResult,
} from "../sidecar.ts";
import { parseTestSuite, serializeTestSuite, type TestSuite } from "../tests.ts";
import { RABATT, view } from "./fixtures.ts";

const DMN_PATH = "processes/rabatt.dmn";
const TESTS_PATH = "processes/rabatt.tests.yaml";
const token = (text: string) => createHash("sha256").update(text).digest("base64url");

interface Conflict {
  path: string;
  currentContent: string;
}

/** a strict compare-and-set store on a Map, logging every call; `merge` makes
 *  replace answer with a token of its own, as a merging host does */
function memoryStore(files: Record<string, string> = {}, opts: { merge?: boolean } = {}) {
  const map = new Map(Object.entries(files));
  const calls: string[] = [];
  const created: Array<{ path: string; text: string }> = [];
  const replaced: Array<{ path: string; text: string; baseVersion: string }> = [];
  const conflicts: Conflict[] = [];
  const store: DecisionTestsStore<Conflict> = {
    async read(path) {
      calls.push(`read ${path}`);
      const raw = map.get(path);
      return raw === undefined ? undefined : { raw, baseVersion: token(raw) };
    },
    async create(path, text) {
      calls.push(`create ${path}`);
      if (map.has(path)) throw new Error(`${path} exists`);
      map.set(path, text);
      created.push({ path, text });
      return { baseVersion: token(text) };
    },
    async replace(path, text, baseVersion) {
      calls.push(`replace ${path}`);
      const current = map.get(path) ?? "";
      if (token(current) !== baseVersion) {
        const conflict = { path, currentContent: current };
        conflicts.push(conflict);
        return { ok: false, conflict };
      }
      map.set(path, text);
      replaced.push({ path, text, baseVersion });
      return { ok: true, baseVersion: opts.merge ? "merged.token" : token(text) };
    },
  };
  return { store, map, calls, created, replaced, conflicts };
}

const RABATT_VIEW = view(RABATT);
const STAMM = { name: "Stammkunde", given: { kundentyp: "stamm", bestellwert: 100 }, expect: { value: 5 } };
const NEU = { name: "Neukunde", given: { kundentyp: "neu", bestellwert: 10 } };

test("readDecisionTests: no file is undefined, and the store is asked for the sidecar path", async () => {
  const { store, calls } = memoryStore();
  assert.equal(await readDecisionTests(store, DMN_PATH), undefined);
  assert.deepEqual(calls, [`read ${TESTS_PATH}`]);
});

test("readDecisionTests: a stored file comes back as path, raw and the store's token, in that order", async () => {
  const raw = serializeTestSuite({ cases: [STAMM] });
  const { store } = memoryStore({ [TESTS_PATH]: raw });
  const stored = await readDecisionTests(store, DMN_PATH);
  assert.deepEqual(stored, { path: TESTS_PATH, raw, baseVersion: token(raw) });
  assert.deepEqual(Object.keys(stored!), ["path", "raw", "baseVersion"]);
});

test("storedTestsResult: the get_decision_tests envelope, exists:false or the parsed suite, keys in wire order", async () => {
  const missing = await storedTestsResult(memoryStore().store, DMN_PATH);
  assert.equal(JSON.stringify(missing), JSON.stringify({ exists: false, path: TESTS_PATH, decisionPath: DMN_PATH }));

  const raw = "decision: rabatt\ncases:\n  - name: Stammkunde\n    given: { kundentyp: stamm }\n";
  const stored = await storedTestsResult(memoryStore({ [TESTS_PATH]: raw }).store, DMN_PATH);
  assert.equal(
    JSON.stringify(stored),
    JSON.stringify({
      exists: true,
      decisionPath: DMN_PATH,
      path: TESTS_PATH,
      raw,
      baseVersion: token(raw),
      suite: parseTestSuite(raw, TESTS_PATH),
    }),
  );
});

test("storedTestsResult: a stored file that is no valid suite throws the parse error", async () => {
  const { store } = memoryStore({ [TESTS_PATH]: "cases: [ :::\n" });
  await assert.rejects(storedTestsResult(store, DMN_PATH), /processes\/rabatt\.tests\.yaml: not valid YAML/);
});

test("runTestsFor: cases passed inline run as they are, and the store is never read", async () => {
  const { store, calls } = memoryStore({ [TESTS_PATH]: "cases: []\n" });
  const out = await runTestsFor(store, DMN_PATH, RABATT_VIEW, { cases: [STAMM] });
  assert.equal(out.passed, 1);
  assert.equal(out.testsPath, null);
  assert.equal("baseVersion" in out, false);
  assert.deepEqual(calls, []);
});

test("runTestsFor: no stored suite is an empty, passing suite with every rule uncovered", async () => {
  const out = await runTestsFor(memoryStore().store, DMN_PATH, RABATT_VIEW);
  assert.equal(out.ok, true);
  assert.deepEqual(out.cases, []);
  assert.equal(out.testsPath, null);
  assert.deepEqual(out.uncoveredRules, ["rabatt/Rule_stamm_gross", "rabatt/Rule_stamm", "rabatt/Rule_neu"]);
});

test("runTestsFor: the stored suite runs with its path and the store's token", async () => {
  const raw = serializeTestSuite({ cases: [STAMM] });
  const out = await runTestsFor(memoryStore({ [TESTS_PATH]: raw }).store, DMN_PATH, RABATT_VIEW);
  assert.equal(out.passed, 1);
  assert.equal(out.testsPath, TESTS_PATH);
  assert.equal(out.baseVersion, token(raw));
});

test("saveTestsFor: the first save creates the file once, a fresh dump, with the store's token", async () => {
  const s = memoryStore();
  const suite: TestSuite = { cases: [STAMM] };
  const out = await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, suite, { baseVersion: "ignored" });
  assert.ok(!("conflict" in out));
  assert.deepEqual(s.created, [{ path: TESTS_PATH, text: serializeTestSuite(suite) }]);
  assert.deepEqual(s.calls, [`read ${TESTS_PATH}`, `create ${TESTS_PATH}`]);
  assert.deepEqual(Object.keys(out), ["path", "baseVersion", "created", "outcome"]);
  assert.equal(out.path, TESTS_PATH);
  assert.equal(out.created, true);
  assert.equal(out.baseVersion, token(serializeTestSuite(suite)));
  assert.equal(out.outcome.passed, 1);
});

test("saveTestsFor: record:true freezes what each case without an expectation produces today", async () => {
  const s = memoryStore();
  const out = await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [STAMM, NEU] }, { record: true });
  assert.ok(!("conflict" in out));
  assert.equal(out.outcome.passed, 2, "the pending case was recorded, so both pass");
  assert.equal(out.outcome.pending, 0);
  const written = parseTestSuite(s.map.get(TESTS_PATH)!);
  assert.deepEqual(written.cases[1]!.expect, { value: 0, rules: ["Rule_neu"] });
  assert.deepEqual(written.cases[0]!.expect, { value: 5 }, "a stated expectation stays as it is");
});

test("saveTestsFor: without record a case without an expectation is written and reported as pending", async () => {
  const s = memoryStore();
  const out = await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [NEU] });
  assert.ok(!("conflict" in out));
  assert.equal(out.outcome.pending, 1);
  assert.equal(parseTestSuite(s.map.get(TESTS_PATH)!).cases[0]!.expect, undefined);
});

test("saveTestsFor: an existing file without a baseVersion is refused, and nothing is written", async () => {
  const raw = serializeTestSuite({ cases: [STAMM] });
  const s = memoryStore({ [TESTS_PATH]: raw });
  await assert.rejects(saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [] }), (e: unknown) => {
    assert.ok(e instanceof DecisionTestsError);
    assert.equal(e.code, "decision-tests/base-version-required");
    assert.equal(
      e.message,
      "processes/rabatt.tests.yaml already exists — read it first (get_decision_tests) and pass its baseVersion",
    );
    return true;
  });
  assert.deepEqual(s.calls, [`read ${TESTS_PATH}`]);
  assert.equal(s.map.get(TESTS_PATH), raw);
});

test("saveTestsFor: a stale baseVersion gives the store's conflict object itself, and nothing is written", async () => {
  const raw = serializeTestSuite({ cases: [STAMM] });
  const s = memoryStore({ [TESTS_PATH]: raw });
  const out = await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [] }, { baseVersion: "bogus.token" });
  assert.deepEqual(Object.keys(out), ["conflict"]);
  assert.ok("conflict" in out);
  assert.equal(out.conflict, s.conflicts[0], "the same object, not a copy");
  assert.deepEqual(out.conflict, { path: TESTS_PATH, currentContent: raw });
  assert.equal(s.map.get(TESTS_PATH), raw);
});

test("saveTestsFor: an existing file is replaced on its token, and the answer carries the store's new token", async () => {
  const raw = serializeTestSuite({ cases: [STAMM] });
  const s = memoryStore({ [TESTS_PATH]: raw }, { merge: true });
  const out = await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [STAMM, NEU] }, { baseVersion: token(raw) });
  assert.ok(!("conflict" in out));
  assert.deepEqual(s.calls, [`read ${TESTS_PATH}`, `replace ${TESTS_PATH}`]);
  assert.equal(s.replaced[0]!.baseVersion, token(raw));
  assert.equal(out.created, false);
  assert.equal(out.baseVersion, "merged.token", "the store's token, not one computed from the text");
  assert.equal(parseTestSuite(s.map.get(TESTS_PATH)!).cases.length, 2);
});

test("saveTestsFor: the stored `decision:` key is carried over when the suite names none", async () => {
  const raw = "decision: rabatt\ncases:\n  - name: Stammkunde\n    given: { kundentyp: stamm }\n";
  const s = memoryStore({ [TESTS_PATH]: raw });
  await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [NEU] }, { baseVersion: token(raw) });
  const written = s.map.get(TESTS_PATH)!;
  assert.match(written, /^decision: rabatt$/m);
  assert.equal(parseTestSuite(written).decision, "rabatt");
});

test("saveTestsFor: the suite's own `decision:` key wins over the stored one", async () => {
  const raw = "decision: rabatt\ncases: []\n";
  const s = memoryStore({ [TESTS_PATH]: raw });
  await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { decision: "other", cases: [] }, { baseVersion: token(raw) });
  assert.equal(parseTestSuite(s.map.get(TESTS_PATH)!).decision, "other");
});

test("saveTestsFor: a stored file that no longer parses carries no key over, and the save replaces it", async () => {
  const raw = "decision: rabatt\ncases: [ :::\n";
  const s = memoryStore({ [TESTS_PATH]: raw });
  const out = await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [STAMM] }, { baseVersion: token(raw) });
  assert.ok(!("conflict" in out));
  const written = parseTestSuite(s.map.get(TESTS_PATH)!);
  assert.equal(written.decision, undefined);
  assert.deepEqual(written.cases, [STAMM]);
});

test("saveTestsFor: a save writes into the stored text, its comments and untouched cases stay (finding 13)", async () => {
  const head =
    "# reviewed with the business\n" +
    "decision: rabatt\n" +
    "cases:\n" +
    "  # the regular customer\n" +
    "  - name: Stammkunde\n" +
    "    given: { kundentyp: stamm, bestellwert: 100 }\n" +
    "    expect: { value: 5 }\n";
  const doomed = "\n  # dropped below\n  - name: Alt\n    given: { kundentyp: alt }\n";
  const raw = head + doomed;
  const s = memoryStore({ [TESTS_PATH]: raw });
  const stored = parseTestSuite(raw);
  await saveTestsFor(s.store, DMN_PATH, RABATT_VIEW, { cases: [stored.cases[0]!, NEU] }, { baseVersion: token(raw) });
  const written = s.replaced[0]!.text;
  assert.ok(written.startsWith(head), `the head, its comments and the first case changed:\n${written}`);
  assert.doesNotMatch(written, /Alt|dropped below/, "a case no longer in the suite goes with its comment");
  assert.match(written, /name: Neukunde/);
});
