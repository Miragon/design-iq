/**
 * The engine checks of the kit (its ./conformance CONFORMANCE: K1 to K11, K13 to
 * K15, K17 and K18) on the four Miragon engines run directly, through directHost,
 * which runs an engine without a gate: as each @miragon/<modeler>-operations
 * package of Miragon/modeler-suite runs the kit's ./conformance on its engine
 * once S1 of ADR 0011 has moved it there. Context Map's, the Board's and Value
 * Chain's do; they stay here, on designIQ's reading and its registered engines. The
 * subjects are the ones designIQ's engine kit runs through its gate
 * (engine-kit-<notation>-subject.ts): the Context Map, Board, Value Chain and Team
 * Topology engines, and the Team Topology engine under a .ttm.json path but K13, as
 * engine-kit-team-topology.test.ts runs it. The reading is designIQ's
 * (engine-kit.ts DESIGNIQ_READING), what DESIGNIQ_HOST answers besides its gate.
 * Every check passes on every subject: no check is skipped as a known gap. BPMN is
 * no ModelEngine, and the DMN engine stays in designIQ until S4.
 *
 * Beside them, the toy's reading (the kit's ./conformance TOY_READING), with
 * which the kit's own kit-conformance.test.ts runs the toy directly, is held to
 * designIQ's reading of a Context Map: every check runs on the toy through
 * directHost with a reading that asks both and fails where they answer
 * differently.
 *
 * The name: this file imports designIQ (its registry, notations and validator,
 * through the subjects and DESIGNIQ_READING), so it is designIQ's own. A name
 * that starts with engine-<notation>- would put it into an engine's engine-level
 * tests (.dependency-cruiser.mjs ENGINE_LEVEL_TESTS), and their fence forbids
 * those imports. It is a file of designIQ's engine kit (engine-kit.ts,
 * engine-kit-<notation>*.test.ts) that runs the checks directly; "direct" names
 * no notation, so kit-collected.test.ts, which asks every registered engine for
 * its engine-kit-<notation>.test.ts, takes it for none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CONFORMANCE,
  directHost,
  type KitReading,
  type KitSubject,
  toy,
  TOY_READING,
  toySubject,
} from "@miragon/modeler-operations/conformance";

import { DESIGNIQ_READING } from "./engine-kit.ts";
import { SUBJECT as BOARD } from "./engine-kit-board-subject.ts";
import { SUBJECT as CONTEXT_MAP } from "./engine-kit-context-map-subject.ts";
import { SUBJECT as TEAM_TOPOLOGY, TTM_JSON } from "./engine-kit-team-topology-subject.ts";
import { SUBJECT as VALUE_CHAIN } from "./engine-kit-value-chain-subject.ts";
import { input } from "./kit-inputs.ts";

/** designIQ's engines run directly, on designIQ's reading of their notations */
const HOST = directHost(DESIGNIQ_READING);

/** each engine's subject, by the words a test name gives it, and the checks it leaves to another subject */
const SUBJECTS: readonly (readonly [engine: string, subject: KitSubject, without?: readonly string[]])[] = [
  ["the Context Map engine", CONTEXT_MAP],
  ["the Board engine", BOARD],
  ["the Value Chain engine", VALUE_CHAIN],
  ["the Team Topology engine", TEAM_TOPOLOGY],
  // the same engine and large text as the subject above: K13 runs there
  ["the Team Topology engine under a .ttm.json path", TTM_JSON, ["K13"]],
];

for (const [engine, subject, without = []] of SUBJECTS) {
  for (const [name, check] of Object.entries(CONFORMANCE)) {
    if (without.includes(name)) continue;
    test(`${name} holds for ${engine}, run directly`, () => check(subject, HOST));
  }
}

/**
 * A reading that answers as `ours` does, asks `theirs` the same and fails where
 * the two answer differently; `asked` counts the questions by hook
 */
function comparing(ours: KitReading, theirs: KitReading, asked: Map<string, number>): KitReading {
  const same = <T>(hook: string, a: T, b: T): T => {
    asked.set(hook, (asked.get(hook) ?? 0) + 1);
    assert.deepStrictEqual(a, b, `${hook}: the toy's reading answers as designIQ's`);
    return a;
  };
  return {
    template: (s) => same("template", ours.template(s), theirs.template(s)),
    graphIds: (s, text) => same("graphIds", ours.graphIds(s, text), theirs.graphIds(s, text)),
    graphChanges: (s, before, after) =>
      same("graphChanges", ours.graphChanges(s, before, after), theirs.graphChanges(s, before, after)),
    errors: (s, text) => same("errors", ours.errors(s, text), theirs.errors(s, text)),
    catalogNames: (s) => same("catalogNames", ours.catalogNames(s), theirs.catalogNames(s)),
    jsonDocument: (s) => same("jsonDocument", ours.jsonDocument(s), theirs.jsonDocument(s)),
  };
}

test("the toy's reading answers as designIQ's reading of a Context Map, wherever a check asks it", async (t) => {
  const asked = new Map<string, number>();
  const host = directHost(comparing(TOY_READING, DESIGNIQ_READING, asked));
  const subject = toySubject(toy(), input("conference.cm.json"));
  for (const check of Object.values(CONFORMANCE)) await check(subject, host);
  assert.deepEqual(
    [...asked.keys()].sort(),
    ["catalogNames", "errors", "graphChanges", "graphIds", "jsonDocument", "template"],
    "the checks ask every hook of the reading",
  );
  t.diagnostic(`asked: ${[...asked].map(([hook, n]) => `${hook} ${n}`).join(", ")}`);
});
