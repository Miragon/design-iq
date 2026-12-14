/**
 * The DMN engine and a FEEL text too long for feelin (#576, section 1): feelin's parse grows faster than the
 * text, so the engine weighs a text first (@designiq/decisions/feel-size). An op that writes a cell, a column's
 * allowed values or expression, or a literal expression over the cap (2,000 tokens) is refused
 * `dmn-edit/feel-too-long`; a text over it the file already holds is never parsed, and a variable rename that
 * would have to read one is refused. The engine's own folder (src/dmn/) is an instance of its own here, which
 * reads feelin with each parse counted (packages/decisions/test/feelin-counted.ts), so the tests count the parses
 * instead of timing them.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { FEEL_BUDGET, feelTokens, textSteps } from "@designiq/decisions/feel-size";
import { AppError } from "@designiq/http-kit";
import { DmnModdle } from "dmn-moddle";

import type * as FeelinCounted from "../../decisions/test/feelin-counted.ts";
import type * as Analysis from "../src/dmn/analysis.ts";
import type * as Cells from "../src/dmn/cells.ts";
import type * as Engine from "../src/dmn/engine.ts";
import type * as Feel from "../src/dmn/feel.ts";
import type { Applied } from "../src/index.ts";
import { gate, type KitSubject, type Ops } from "./engine-kit.ts";

const COUNTED = "?feel-counted";
const FEELIN = new URL("../../decisions/test/feelin-counted.ts", import.meta.url).href;
// the engine's folder read again with feelin counted; what it imports from core/ and kit/ stays the one instance
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith(COUNTED)) return next(specifier, context);
    if (specifier === "feelin") return { url: FEELIN, shortCircuit: true };
    if (specifier.startsWith("./")) {
      return { url: `${new URL(specifier, context.parentURL).href}${COUNTED}`, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const counted = async <T>(path: string): Promise<T> =>
  (await import(`${new URL(path, import.meta.url).href}${COUNTED}`)) as T;
const { dmnEngine } = await counted<typeof Engine>("../src/dmn/engine.ts");
const { feelProblemOf } = await counted<typeof Cells>("../src/dmn/cells.ts");
const { readsVariable, renameVariable } = await counted<typeof Feel>("../src/dmn/feel.ts");
const { addedFindings, analysisOf } = await counted<typeof Analysis>("../src/dmn/analysis.ts");
const feelin = (await import(FEELIN)) as typeof FeelinCounted;

const SUBJECT = { engine: dmnEngine, path: "kit/decision.dmn" } as unknown as KitSubject;

/** the texts feelin parsed or evaluated while `work` ran, and what it gave or threw */
async function feelDuring<T>(work: () => Promise<T>): Promise<{ result?: T; error?: unknown; texts: string[] }> {
  const at = [feelin.parsedUnary.length, feelin.parsed.length, feelin.evaluated.length] as const;
  const texts = (): string[] => [
    ...feelin.parsedUnary.slice(at[0]),
    ...feelin.parsed.slice(at[1]),
    ...feelin.evaluated.slice(at[2]),
  ];
  try {
    return { result: await work(), texts: texts() };
  } catch (error) {
    return { error, texts: texts() };
  }
}

const applied = (text: string, ops: Ops): Promise<Applied> => gate(SUBJECT, text, { kind: "apply", ops }, "warn");

/** what dmn-js's saveXML writes of a text: dmn-moddle's read, then its formatted write */
async function canonicalOf(text: string): Promise<string> {
  const m = DmnModdle() as unknown as {
    fromXML(xml: string, type: string): Promise<{ rootElement: object }>;
    toXML(element: object, options: { format: boolean }): Promise<{ xml: string }>;
  };
  const { rootElement } = await m.fromXML(text, "dmn:Definitions");
  return (await m.toXML(rootElement, { format: true })).xml;
}

const CREDIT = await canonicalOf(
  readFileSync(new URL("../../../process-documentation/processes/credit-limit-check.dmn", import.meta.url), "utf8"),
);

/** `n` numbers as a list: 2n - 1 FEEL tokens */
const numbers = (n: number, from = 0): string => Array.from({ length: n }, (_, i) => String(from + i)).join(", ");
/** 2,001 tokens, one over the cap */
const OVER = numbers(1_001);
/** 1,999 tokens: under the cap */
const AT = numbers(1_000);
/** a text feelin should never have read */
const overCap = (text: string): boolean => feelTokens(text).tokens > 2_000;
/** `text` with `from` replaced once, which it holds */
function replaced(text: string, from: string, to: string): string {
  assert.ok(text.includes(from), `the text holds ${from}`);
  return text.replace(from, () => to);
}

/** the credit decision with Rule_key_account's order value cell over the cap */
const HELD = replaced(CREDIT, "&lt;= 50000", OVER);
/** and with its output cell over the cap, reading orderValue: 2,003 tokens */
const READING = replaced(CREDIT, '<text>"approve"</text>', `<text>[orderValue, ${numbers(1_000)}]</text>`);

test("the long texts these tests write: 2,001 tokens over the cap, 1,999 under it", () => {
  assert.equal(feelTokens(OVER).tokens, 2_001);
  assert.equal(feelTokens(AT).tokens, 1_999);
  assert.equal(feelTokens(`[orderValue, ${numbers(1_000)}]`).tokens, 2_003);
});

test("an op that writes FEEL over the cap is refused dmn-edit/feel-too-long, naming where, never quoting it, unread", async () => {
  const strings = Array.from({ length: 1_001 }, (_, i) => `"v${i}"`).join(", ");
  const sum = ["orderValue", ...Array.from({ length: 1_000 }, (_, i) => String(i))].join(" + ");
  const cases: [Ops, string | RegExp][] = [
    [
      [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: OVER } } }],
      `op 0 (set): the cell of Rule_key_account in Input_order_value holds 2,001 FEEL tokens, over the bound of 2,000; split it into rules`,
    ],
    [
      [{ op: "set", id: "Rule_key_account", set: { then: { Output_credit_decision: `[${AT}]` } } }],
      `op 0 (set): the cell of Rule_key_account in Output_credit_decision holds 2,001 FEEL tokens, over the bound of 2,000; compute part of it in a decision of its own`,
    ],
    [
      [{ op: "set", id: "Input_segment", set: { allowedValues: strings } }],
      `op 0 (set): the allowed values of Input_segment hold 2,001 FEEL tokens, over the bound of 2,000; list fewer values`,
    ],
    [
      [{ op: "set", id: "Input_order_value", set: { expression: sum } }],
      `op 0 (set): the expression of Input_order_value holds 2,001 FEEL tokens, over the bound of 2,000; compute part of it in a decision of its own`,
    ],
    [
      [{ op: "add", kind: "decision", name: "Fee", logic: "literal", expression: sum }],
      /^op 0 \(add\): the literal expression of decision \S+ holds 2,001 FEEL tokens, over the bound of 2,000; compute part of it in a decision of its own$/,
    ],
  ];
  for (const [ops, message] of cases) {
    const { error, texts } = await feelDuring(() => applied(CREDIT, ops));
    assert.ok(error instanceof AppError, `refused: ${JSON.stringify(ops).slice(0, 80)}`);
    assert.equal(error.code, "dmn-edit/feel-too-long");
    if (typeof message === "string") assert.equal(error.message, message);
    else assert.match(error.message, message);
    assert.equal(texts.filter(overCap).length, 0, "feelin reads no text over the cap");
  }

  // one under the cap is written
  const ok = await applied(CREDIT, [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: AT } } }]);
  assert.ok(ok.text.includes(AT));
});

test("a file that holds a text over the cap: edits next to it are applied, and feelin never reads it", async () => {
  const batches: Ops[] = [
    // a cell of the same rule: the cell checks look at the whole rule
    [{ op: "set", id: "Rule_key_account", set: { when: { Input_overdue: "< 2" } } }],
    [{ op: "set", id: "Rule_blocked_customer", set: { then: { Output_credit_decision: '"manual-review"' } } }],
    // the long text does not hold the name: the rename does not need it
    [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }],
  ];
  for (const ops of batches) {
    const { result, error, texts } = await feelDuring(() => applied(HELD, ops));
    assert.equal(error, undefined, `applied: ${JSON.stringify(ops)}`);
    assert.ok(result!.text.includes(OVER), "the long text stays as it is");
    assert.equal(texts.filter(overCap).length, 0, "feelin reads no text over the cap");
  }
  const renamed = await applied(HELD, batches[2]!);
  assert.deepEqual(renamed.report.changed, [
    "inputData InputData_order_value: variable orderValue -> amount, rewritten in 1 cell of credit-limit-check",
  ]);
});

test("a rename that would have to read a text over the cap is refused, naming it", async () => {
  const { error, texts } = await feelDuring(() =>
    applied(READING, [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }]),
  );
  assert.ok(error instanceof AppError);
  assert.equal(error.code, "dmn-edit/feel-too-long");
  assert.equal(
    error.message,
    "op 0 (set): the cell of Rule_key_account in Output_credit_decision may read orderValue and holds 2,003 FEEL " +
      "tokens, over the bound of 2,000, so the variable is not renamed; shorten the cell first",
  );
  assert.equal(texts.filter(overCap).length, 0, "feelin reads no text over the cap");

  // the rename's and the requirement checks' reads: by the text's words, without feelin
  const long = `[orderValue, ${numbers(1_000)}]`;
  const { result, texts: read } = await feelDuring(async () => ({
    reads: readsVariable(long, "expression", "orderValue"),
    other: readsVariable(long, "expression", "customerSegment"),
    renamed: renameVariable(long, "expression", "orderValue", "amount"),
    problem: feelProblemOf("unary", OVER),
  }));
  assert.deepEqual(result, {
    reads: true,
    other: false,
    renamed: { kind: "too-long", size: "2,003 FEEL tokens, over the bound of 2,000" },
    problem: "feel-too-long",
  });
  assert.equal(read.length, 0, "feelin reads none of them");
});

test("the analysis's findings on long texts, in the engine's words by their place", async () => {
  const cell = addedFindings(analysisOf(CREDIT), analysisOf(HELD)).map((f) => f.line);
  assert.deepEqual(cell, [
    "the cell of Rule_key_account in Input_order_value holds 2,001 FEEL tokens, over the bound of 2,000, so it is not checked (feel-too-long)",
  ]);

  // a label the engine binds as a name: an edit that writes one is told so
  const label = "L".repeat(2_001);
  const out = await applied(CREDIT, [{ op: "set", id: "Input_overdue", set: { label } }]);
  assert.deepEqual(out.report.warnings, [
    "input Input_overdue of decision credit-limit-check has a label of 2,001 characters, over the bound of 2,000 for a " +
      "name the engine binds, so the engine does not evaluate the decision (feel-too-long)",
  ]);

  // the file's texts past the bound of FEEL steps they share: 19 cells of 1,999 tokens
  const table = (cellOf: (i: number) => string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="d" namespace="http://x">
  <decision id="d" name="d">
    <decisionTable id="t" hitPolicy="FIRST">
      <input id="c0" label="x"><inputExpression id="e0" typeRef="number"><text>x</text></inputExpression></input>
      <output id="o" name="o" typeRef="string" />
${Array.from({ length: 19 }, (_, i) => `      <rule id="r${i}"><inputEntry id="i${i}"><text>${cellOf(i)}</text></inputEntry><outputEntry id="u${i}"><text>"a"</text></outputEntry></rule>`).join("\n")}
    </decisionTable>
  </decision>
</definitions>`;
  const spent = addedFindings(
    analysisOf(table((i) => String(i))),
    analysisOf(table((i) => numbers(1_000, i * 1_000))),
  ).map((f) => f.line);
  assert.deepEqual(spent, [
    `the FEEL syntax check stopped at the cell of r18 in c0, at the bound of 1,500,000 steps of FEEL the texts of a file share, so it and the texts after it are not checked (feel-unchecked)`,
  ]);
});

/** a decision `d` that requires the InputData `orderValue`, its rule `r<i>`'s output cell `cellOf(i)`, 40 rules */
const readers = (cellOf: (i: number) => string, rules = 40): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="d" namespace="http://x">
  <inputData id="InputData_order_value" name="Order value"><variable id="v" name="orderValue" /></inputData>
  <decision id="d" name="d">
    <informationRequirement id="req"><requiredInput href="#InputData_order_value" /></informationRequirement>
    <decisionTable id="t" hitPolicy="FIRST">
      <input id="c0" label="x"><inputExpression id="e0" typeRef="number"><text>orderValue</text></inputExpression></input>
      <output id="o" name="o" typeRef="string" />
${Array.from({ length: rules }, (_, i) => `      <rule id="r${i}"><inputEntry id="i${i}"><text>-</text></inputEntry><outputEntry id="u${i}"><text>${cellOf(i)}</text></outputEntry></rule>`).join("\n")}
    </decisionTable>
  </decision>
</definitions>`;

/** the steps of FEEL the texts feelin parsed take, each once (textSteps), and how many it parsed more than once */
function stepsOf(texts: readonly string[]): { steps: number; again: number } {
  const seen = new Set<string>();
  let steps = 0;
  let again = 0;
  for (const text of texts) {
    if (seen.has(text)) again++;
    else steps += textSteps(feelTokens(text));
    seen.add(text);
  }
  return { steps, again };
}

test("one batch parses each text once and no more FEEL than the bound: an op on a column of 40 long cells", async () => {
  // 40 output cells of 1,999 tokens, 82,000 steps each: 3.3 million together. A column's op put each in the checks
  // before the batch and after it, two parses each: 1,900 such cells took 159 seconds
  const file = readers((i) => `[${numbers(999, i * 1_000)}]`);
  const { result, error, texts } = await feelDuring(() =>
    applied(file, [{ op: "set", id: "o", set: { typeRef: "number" } }]),
  );
  assert.equal(error, undefined, "applied");
  const long = texts.filter((text) => feelTokens(text).tokens > 1_000);
  const { steps, again } = stepsOf(long);
  assert.equal(again, 0, "no long text parsed twice");
  assert.ok(steps <= FEEL_BUDGET, `${steps} steps of FEEL for the batch's checks`);
  assert.ok(
    result!.report.notes.some((note) => note.includes("1,500,000 steps of FEEL")),
    `a note says the checks stopped: ${JSON.stringify(result!.report.notes)}`,
  );
});

test("a rename whose readers take more FEEL than one batch reads is refused, and feelin reads no more than the bound", async () => {
  const file = readers((i) => `[orderValue, ${numbers(998, i * 1_000)}]`);
  const { error, texts } = await feelDuring(() =>
    applied(file, [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }]),
  );
  assert.ok(error instanceof AppError, "refused");
  assert.equal(error.code, "dmn-edit/feel-too-long");
  assert.equal(
    error.message,
    "op 0 (set): the texts that may read orderValue take more than 1,500,000 steps of FEEL to read, the bound of " +
      "one batch, so the variable is not renamed; rename it in a file of fewer such texts",
  );
  const { steps } = stepsOf(texts.filter((text) => feelTokens(text).tokens > 1_000));
  assert.ok(steps <= FEEL_BUDGET, `${steps} steps of FEEL for the rename`);
  // 10 such cells are renamed
  const fits = readers((i) => `[orderValue, ${numbers(998, i * 1_000)}]`, 10);
  const renamed = await applied(fits, [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }]);
  assert.equal(renamed.text.match(/\[amount, /g)?.length, 10);
});

test("allowed values over the cap that list strings alone still hold a cell to them, read without feelin (#576 review 2)", async () => {
  // 1,500 strings: 2,999 tokens, over the cap. main checked a cell against them; the cap must not drop the check
  const many = ['"blocked"', '"key-account"', '"standard"', ...Array.from({ length: 1_497 }, (_, i) => `"s${i}"`)];
  const listed = replaced(CREDIT, '"blocked","key-account","standard"', many.join(", "));
  assert.ok(overCap(many.join(", ")));
  const { error, texts } = await feelDuring(() =>
    applied(listed, [{ op: "set", id: "Rule_key_account", set: { when: { Input_segment: '"gold"' } } }]),
  );
  assert.ok(error instanceof AppError, "a cell outside the allowed values is refused");
  assert.equal(error.code, "dmn-edit/value-not-allowed");
  assert.equal(texts.filter(overCap).length, 0, "feelin reads no text over the cap");
  // a value they list is written; a list that holds anything but strings and null is not read, as before
  const kept = await applied(listed, [{ op: "set", id: "Rule_key_account", set: { when: { Input_segment: '"s7"' } } }]);
  assert.ok(kept.text.includes("&#34;s7&#34;") || kept.text.includes('"s7"'));
  const mixed = replaced(CREDIT, '"blocked","key-account","standard"', [...many, "1"].join(", "));
  const other = await applied(mixed, [
    { op: "set", id: "Rule_key_account", set: { when: { Input_segment: '"gold"' } } },
  ]);
  assert.ok(other.text.includes("gold"));
});

test("an edit that moves where the syntax check stops adds no feel-unchecked: the file had it before (#576 review 2)", () => {
  // 20 rules, the first `small` of them a cell of one token, the rest 1,999 tokens: the check stops at one of them
  const table = (small: number): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="d" namespace="http://x">
  <decision id="d" name="d">
    <decisionTable id="t" hitPolicy="FIRST">
      <input id="c0" label="x"><inputExpression id="e0" typeRef="number"><text>x</text></inputExpression></input>
      <output id="o" name="o" typeRef="string" />
${Array.from({ length: 20 }, (_, i) => `      <rule id="r${i}"><inputEntry id="i${i}"><text>${i < small ? String(i) : numbers(1_000, i * 1_000)}</text></inputEntry><outputEntry id="u${i}"><text>"a"</text></outputEntry></rule>`).join("\n")}
    </decisionTable>
  </decision>
</definitions>`;
  const before = analysisOf(table(1));
  const after = analysisOf(table(0));
  const stops = (a: ReturnType<typeof analysisOf>): (string | undefined)[] =>
    a.findings.filter((f) => f.code === "feel-unchecked").map((f) => f.rule);
  assert.equal(stops(before).length, 1);
  assert.equal(stops(after).length, 1);
  assert.notDeepEqual(stops(before), stops(after), "the check stops at another rule");
  assert.deepEqual(
    addedFindings(before, after).filter((f) => f.finding.code === "feel-unchecked"),
    [],
    "where it stops moved: no warning the edit added",
  );
  // a file the check read whole before: the warning is the edit's
  assert.deepEqual(
    addedFindings(analysisOf(table(20)), after).map((f) => f.finding.code),
    ["feel-unchecked"],
  );
});
