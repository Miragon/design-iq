/**
 * The DMN outline's work stays linear in the file (issue #576, the sweep after
 * it): each test counts the elements the array methods and loops of one view
 * visit, on a file whose cost on the code before grew with the square of its
 * decisions, rows or requirements, and never times it. The overview looked
 * through every decision for the ones that require each decision and through
 * every row for each decision's rows (20,000 tables in a chain took 21.8 s,
 * 20,000 decisions one decision requires 35.6 s), view around through every
 * requirement for each element it reached and every element for each line
 * (7.0 s), view rules through the rows shown for each decision.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { extractModelGraph } from "@designiq/notations/extract";

import { dmnCounts, type DmnModel, dmnModel, dmnView } from "../src/domain/outline/dmn.ts";
import type { ViewContext } from "../src/domain/outline/graph.ts";
import { OUTLINE_BUDGET, type OutlineResult, type OutlineView, SECTION_PAGE } from "../src/domain/outline/types.ts";

const NS = `xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/"`;

const definitions = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<definitions ${NS} id="Defs" name="Linear" namespace="http://linear">\n${body}</definitions>\n`;

/** `n` FIRST tables t0 to t<n-1>, each of one rule; each table but the first requires the one before it */
function tables(n: number): string {
  let body = "";
  for (let i = 0; i < n; i++) {
    const requires =
      i > 0 ? `<informationRequirement id="ir${i}"><requiredDecision href="#t${i - 1}"/></informationRequirement>` : "";
    body +=
      `<decision id="t${i}" name="t${i}">${requires}<decisionTable id="DT${i}" hitPolicy="FIRST">` +
      `<input id="I${i}"><inputExpression typeRef="number"><text>x</text></inputExpression></input>` +
      `<output id="O${i}" name="t${i}" typeRef="string"/>` +
      `<rule id="R${i}"><inputEntry><text>1</text></inputEntry><outputEntry><text>"ok"</text></outputEntry></rule>` +
      `</decisionTable></decision>\n`;
  }
  return definitions(body);
}

/** literal decisions l0 to l<n-1> and a decision top that requires each of them, every element and requirement drawn */
function hub(n: number): string {
  let body = "";
  let shapes = "";
  const leaves = Array.from({ length: n }, (_, i) => `l${i}`);
  for (const [i, leaf] of leaves.entries()) {
    body += `<decision id="${leaf}" name="${leaf}"><variable id="v_${leaf}" name="${leaf}"/><literalExpression id="le_${leaf}"><text>1</text></literalExpression></decision>\n`;
    shapes += `<dmndi:DMNShape id="S_${leaf}" dmnElementRef="${leaf}"><dc:Bounds height="80" width="180" x="${i * 200}" y="300"/></dmndi:DMNShape>`;
    shapes += `<dmndi:DMNEdge id="E_${leaf}" dmnElementRef="ir_${leaf}"><di:waypoint xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" x="0" y="0"/><di:waypoint xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" x="0" y="100"/></dmndi:DMNEdge>`;
  }
  const requires = leaves
    .map(
      (leaf) => `<informationRequirement id="ir_${leaf}"><requiredDecision href="#${leaf}"/></informationRequirement>`,
    )
    .join("");
  body += `<decision id="top" name="top"><variable id="v_top" name="top"/>${requires}<literalExpression id="le_top"><text>l0</text></literalExpression></decision>\n`;
  shapes += `<dmndi:DMNShape id="S_top" dmnElementRef="top"><dc:Bounds height="80" width="180" x="0" y="0"/></dmndi:DMNShape>`;
  return definitions(`${body}<dmndi:DMNDI><dmndi:DMNDiagram id="Diagram">${shapes}</dmndi:DMNDiagram></dmndi:DMNDI>\n`);
}

/** the outline's model of a DMN text */
const modelOf = (text: string): DmnModel => dmnModel(extractModelGraph("dmn", text)!);

/** the view context the outline gives a DMN file at the default budget */
const contextOf = (model: DmnModel): ViewContext => ({
  header: "processes/linear.dmn · DMN",
  path: "processes/linear.dmn",
  budget: OUTLINE_BUDGET,
  page: SECTION_PAGE,
  counts: dmnCounts(model),
  refuse: (code, message) => ({ ok: false, code, message }) as unknown as OutlineResult,
});

const VISITING = [
  "every",
  "filter",
  "find",
  "findIndex",
  "flatMap",
  "forEach",
  "includes",
  "indexOf",
  "map",
  "reduce",
  "some",
] as const;

/**
 * `view` of `model`, with the elements visited counted: the length of the array for each call of a method that may
 * visit all of it, and each step of a loop or a spread over an array
 */
function visited(model: DmnModel, view: OutlineView): { result: OutlineResult; visits: number } {
  const proto = Array.prototype as unknown as Record<string | symbol, (...args: unknown[]) => unknown>;
  const saved = VISITING.map((name) => proto[name]!);
  const iterator = proto[Symbol.iterator]!;
  let visits = 0;
  VISITING.forEach((name, n) => {
    proto[name] = function (this: unknown[], ...args: unknown[]): unknown {
      visits += this.length;
      return saved[n]!.apply(this, args);
    };
  });
  proto[Symbol.iterator] = function (this: unknown[]): Iterator<unknown> {
    const it = iterator.call(this) as Iterator<unknown>;
    return {
      next: () => {
        visits++;
        return it.next();
      },
      [Symbol.iterator]() {
        return this;
      },
    } as Iterator<unknown>;
  };
  let result: OutlineResult;
  try {
    result = dmnView(model, view, contextOf(model));
  } finally {
    VISITING.forEach((name, n) => {
      proto[name] = saved[n]!;
    });
    proto[Symbol.iterator] = iterator;
  }
  return { result, visits };
}

/** the text of an outline that read */
const textOf = (result: OutlineResult): string => {
  assert.equal(result.ok, true);
  return (result as { text: string }).text;
};

test("the overview of many decisions finds each one's readers and rows without a walk of every decision", () => {
  const n = 2_000;
  const model = modelOf(tables(n));
  const { result, visits } = visited(model, { kind: "overview" });
  const text = textOf(result);
  assert.match(text, /^decision t0 "t0" -> t0: string\n {2}required by t1\n/m);
  assert.match(text, /^decision t1 "t1" -> t1: string\n {2}requires t0\n {2}required by t2\n/m);
  // the code before filtered every decision, every row and every requirement for each decision: 32,190,269 visits
  assert.ok(visits <= 400 * n, `the overview visited ${visits} elements`);
});

test("view rules over many decisions groups the rows shown without a walk of them per decision", () => {
  const n = 2_000;
  const model = modelOf(tables(n));
  const { result, visits } = visited(model, { kind: "rules", from: 1, to: n });
  assert.match(
    textOf(result),
    /^rules 1-2000 of 2000\ndecision t0 "t0" -> t0: string · FIRST\n {2}# id \| x => t0 · annotation\n/m,
  );
  // the code before filtered the 2,000 rows shown for each of the 2,000 decisions: 4,092,202 visits
  assert.ok(visits <= 200 * n, `view rules visited ${visits} elements`);
});

test("view around a decision many others require finds its neighbours and their lines without a walk per element", () => {
  const n = 2_000;
  const model = modelOf(hub(n));
  const { result, visits } = visited(model, { kind: "around", id: "l1", depth: 3 });
  const text = textOf(result);
  assert.match(text, /^around l1, depth 3: 2000 neighbours\n/m);
  assert.match(
    text,
    /^1 hop \(1\):\n {2}decision top "top" -> top: string\n2 hops \(1999\):\n {2}decision l0 "l0" -> l0: string\n/m,
  );
  // the code before walked every requirement for each element it reached and every element for each line: 12,090,736
  assert.ok(visits <= 200 * n, `view around visited ${visits} elements`);
});
