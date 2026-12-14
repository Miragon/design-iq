/**
 * The walk over a BPMN or DMN file's names (xmlFacts: the undeclared prefixes,
 * the ids of the specification's elements, the shapes without bounds) costs
 * time in the file's elements, attributes and declarations, never in their
 * product. These tests count the work rather than time it:
 * - each element that declares a namespace looks up the ones in scope where
 *   they are, never in a copy of them (20,000 declarations on the definitions
 *   took 18.2 s to check);
 * - each element of an id adds its name to the id's list, never a copy of it
 *   (the list of an id 40,000 elements share was copied 40,000 times).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkDmnXml } from "../src/validate.ts";

const DMN = "https://www.omg.org/spec/DMN/20191111/MODEL/";

/** a DMN file of literal decisions, `attrs` on its definitions */
function definitions(body: string, attrs = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${DMN}" id="D" name="d" namespace="http://d"${attrs}>
${body}</definitions>
`;
}

const literal = (id: string, attrs = ""): string =>
  `  <decision id="${id}" name="${id}"${attrs}><variable id="v_${id}" name="${id}"/><literalExpression id="le_${id}"><text>1</text></literalExpression></decision>\n`;

/** the calls of Map.prototype.set while `work` runs: the Map constructor makes a copy through it, an entry a call */
function mapSets(work: () => void): number {
  const set = Map.prototype.set;
  let calls = 0;
  Map.prototype.set = function <K, V>(this: Map<K, V>, key: K, value: V): Map<K, V> {
    calls++;
    return set.call(this, key, value) as Map<K, V>;
  };
  try {
    work();
  } finally {
    Map.prototype.set = set;
  }
  return calls;
}

/** the items every iteration of an array walks while `work` runs: a spread copies an array through its iterator */
function arrayItemsWalked(work: () => void): number {
  const iterator = Array.prototype[Symbol.iterator];
  let items = 0;
  Array.prototype[Symbol.iterator] = function (this: unknown[]) {
    items += this.length;
    return iterator.call(this);
  } as typeof iterator;
  try {
    work();
  } finally {
    Array.prototype[Symbol.iterator] = iterator;
  }
  return items;
}

test("the namespaces in scope are looked up where they are declared, never copied per element that declares one", () => {
  const n = 2_000;
  const roots = Array.from({ length: n }, (_, i) => ` xmlns:p${i}="urn:p${i}"`).join("");
  const body = Array.from({ length: n }, (_, i) => literal(`d${i}`, ' xmlns:z="urn:z"')).join("");
  const text = definitions(body, roots);
  let findings: Array<{ severity: string }> = [];
  const sets = mapSets(() => {
    findings = checkDmnXml(text, { file: "ns.dmn" }).findings;
  });
  assert.deepEqual(
    findings.filter((f) => f.severity === "ERROR"),
    [],
  );
  // the code before copied the scope for each declaration: 2,001 copies of 1 to 2,001 entries on the
  // definitions, then one of 2,002 for each of the 2,000 decisions; the check set 6,045,007 entries, now 42,007
  assert.ok(sets <= 100 * n, `the check set ${sets} Map entries`);
});

test("an id many elements share collects their names without a copy of its list per element", () => {
  const n = 3_000;
  // an undeclared prefix keeps the moddle reader out (checkModdle): the walk over the names is what this counts
  const body = Array.from({ length: n }, () => literal("same")).join("");
  const text = definitions(body, ' u:x="1"');
  let findings: Array<{ ruleId: string }> = [];
  const walked = arrayItemsWalked(() => {
    findings = checkDmnXml(text, { file: "dup.dmn" }).findings;
  });
  assert.ok(findings.some((f) => f.ruleId === "dmn/xml"));
  // the code before copied the lists of the ids same, v_same and le_same for each decision: the check walked
  // 13,786,589 items, now 291,089
  assert.ok(walked <= 100 * n, `the check walked ${walked} array items`);
});
