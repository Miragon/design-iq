/**
 * What the decision gate (gate.ts) writes stays linear in the files it reads: a long decision or rule id is cut
 * (shortId) and named by its place where the uncovered-rule message names each rule, a case's value where a pending
 * case names it, and a failing case names six of its failure lines, at least three about its expectations, each cut,
 * and how many more. Written whole, a decision id of 20,000
 * characters over 300 rules made a message of six million characters, and a value of 50,000 characters was written
 * once for each case. Ids, values and lists under the caps are written as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { shortId } from "../analyze.ts";
import { checkDecision } from "../gate.ts";
import { RABATT } from "./fixtures.ts";

const dmn = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" ` +
  `id="defs" name="t" namespace="http://t">\n${body}</definitions>\n`;

/** a COLLECT table `id` reading the number `x`, a rule for each id of `ruleIds` testing its own number */
const collect = (id: string, ruleIds: string[]): string =>
  `<decision id="${id}" name="t"><decisionTable id="DT" hitPolicy="COLLECT">` +
  `<input id="In"><inputExpression id="IE" typeRef="number"><text>x</text></inputExpression></input>` +
  `<output id="Out" name="out" typeRef="string"/>` +
  ruleIds
    .map(
      (rule, k) =>
        `<rule id="${rule}"><inputEntry><text>${k}</text></inputEntry><outputEntry><text>"r"</text></outputEntry></rule>`,
    )
    .join("\n") +
  `</decisionTable></decision>\n`;

/** the gate's findings as JSON, the bytes a report of them holds at least */
const written = (result: ReturnType<typeof checkDecision>): number => JSON.stringify(result.findings).length;

test("the uncovered-rule message names each rule by a cut id: a long decision id is not written once per rule", () => {
  const id = `d${"x".repeat(19_999)}`;
  const rules = Array.from({ length: 300 }, (_, k) => `R${k}`);
  const model = dmn(collect(id, rules));
  const result = checkDecision("processes/t.dmn", model, "cases: []\n");
  const uncovered = result.findings.find((f) => f.ruleId === "decision/uncovered-rule");
  assert.ok(uncovered);
  assert.equal(uncovered.message, `no case decides ${rules.map((r) => `${shortId(id)} (decision 1)/${r}`).join(", ")}`);
  assert.ok(written(result) <= 2 * model.length, `${written(result)} characters of findings for ${model.length}`);
});

test("a long rule id is cut in the uncovered-rule message and named by its place, as the analysis names it", () => {
  const long = (k: number): string => `Rule_${String(k).padStart(2, "0")}_${"y".repeat(60)}`;
  const result = checkDecision("processes/t.dmn", dmn(collect("t", ["R0", long(1), long(2)])), "cases: []\n");
  assert.equal(
    result.findings.find((f) => f.ruleId === "decision/uncovered-rule")?.message,
    `no case decides t/R0, t/${shortId(long(1))} (rule 2), t/${shortId(long(2))} (rule 3)`,
  );
});

test("two decisions whose ids share their first 40 characters are named apart in the uncovered-rule message", () => {
  const retail = "Decision_check_customer_creditworthiness_retail";
  const business = "Decision_check_customer_creditworthiness_business";
  const table = (id: string): string =>
    `<decision id="${id}" name="${id}"><decisionTable id="DT_${id}" hitPolicy="FIRST">` +
    `<input id="In_${id}"><inputExpression id="IE_${id}" typeRef="number"><text>x</text></inputExpression></input>` +
    `<output id="Out_${id}" name="out" typeRef="string"/>` +
    `<rule id="${id}_r1"><inputEntry><text>-</text></inputEntry><outputEntry><text>"r"</text></outputEntry></rule>` +
    `</decisionTable></decision>\n`;
  const result = checkDecision("processes/t.dmn", dmn(table(retail) + table(business)), "cases: []\n");
  assert.equal(
    result.findings.find((f) => f.ruleId === "decision/uncovered-rule")?.message,
    `no case decides ${shortId(retail)} (decision 1)/${shortId(`${retail}_r1`)} (rule 1), ` +
      `${shortId(business)} (decision 2)/${shortId(`${business}_r1`)} (rule 1)`,
  );
});

test("a pending case names its value cut after 200 characters: a long value is not written whole for every case", () => {
  const literal = "a".repeat(50_000);
  const model = dmn(
    `<decision id="t" name="t"><variable id="v" name="t"/><literalExpression id="le"><text>"${literal}"</text></literalExpression></decision>\n`,
  );
  const tests = `cases:\n${Array.from({ length: 40 }, (_, i) => `  - name: c${i}\n    given: {}\n`).join("")}`;
  const result = checkDecision("processes/t.dmn", model, tests);
  const pending = result.findings.filter((f) => f.ruleId === "decision/test-pending");
  assert.equal(pending.length, 40);
  assert.equal(pending[0]?.message, `c0 has no expectation: it produced "${"a".repeat(199)}...`);
  const size = model.length + tests.length;
  assert.ok(written(result) <= 2 * size, `${written(result)} characters of findings for ${size}`);
  // a value under the cap is written whole
  const short = checkDecision("processes/rabatt.dmn", RABATT, "cases:\n  - name: c\n    given: { kundentyp: neu }\n");
  assert.equal(short.findings[0]?.message, "c has no expectation: it produced 0");
});

test("a failing case names its first six failure lines, each cut after 300 characters, and how many more", () => {
  // 30 unknown inputs are a line each, then the line of the value: of six lines, the line of the value keeps its
  // place, as it says what the decision did
  const unknown = Array.from({ length: 30 }, (_, i) => `k${i}: 1`).join(", ");
  const tests = `cases:\n  - name: many\n    given: { kundentyp: neu, ${unknown} }\n    expect: { value: "${"b".repeat(1_000)}" }\n`;
  const result = checkDecision("processes/rabatt.dmn", RABATT, tests);
  const failed = result.findings.find((f) => f.ruleId === "decision/test-failed");
  const line = (key: string): string => `'${key}' is not an input of this decision (check the spelling and the case)`;
  const whole = `decision 'rabatt': expected "${"b".repeat(1_000)}", got 0`;
  assert.equal(
    failed?.message,
    `many: ${["k0", "k1", "k2", "k3", "k4"].map(line).join("; ")}; ${Array.from(whole).slice(0, 300).join("")}...; ` +
      "and 25 more",
  );
  // six unknown inputs and both lines of an expectation: the two lines of the expectation are written
  const six = Array.from({ length: 6 }, (_, i) => `k${i}: 1`).join(", ");
  const both = checkDecision(
    "processes/rabatt.dmn",
    RABATT,
    `cases:\n  - name: six\n    given: { kundentyp: neu, ${six} }\n    expect: { value: 7, rules: [Rule_x] }\n`,
  );
  assert.equal(
    both.findings.find((f) => f.ruleId === "decision/test-failed")?.message,
    `six: ${["k0", "k1", "k2", "k3"].map(line).join("; ")}; decision 'rabatt': expected 7, got 0; ` +
      "decision 'rabatt': expected rule(s) Rule_x, got Rule_neu; and 2 more",
  );
  // more lines of expectations than six: the unknown inputs keep half of them
  const decisions = Array.from({ length: 8 }, (_, i) => `d${i}: { value: 1 }`).join(", ");
  const many = checkDecision(
    "processes/rabatt.dmn",
    RABATT,
    `cases:\n  - name: lines\n    given: { kundentyp: neu, ${six} }\n    expect: { decisions: { ${decisions} } }\n`,
  );
  const missing = (d: string): string => `decision '${d}' did not evaluate (is '${d}' a decision in this file?)`;
  assert.equal(
    many.findings.find((f) => f.ruleId === "decision/test-failed")?.message,
    `lines: ${["k0", "k1", "k2"].map(line).join("; ")}; ${["d0", "d1", "d2"].map(missing).join("; ")}; and 8 more`,
  );
  // the line of the value, cut, where it is among the first six
  const one = checkDecision(
    "processes/rabatt.dmn",
    RABATT,
    `cases:\n  - name: one\n    given: { kundentyp: neu }\n    expect: { value: "${"b".repeat(1_000)}" }\n`,
  );
  assert.equal(
    one.findings.find((f) => f.ruleId === "decision/test-failed")?.message,
    `one: ${Array.from(whole).slice(0, 300).join("")}...`,
  );
});
