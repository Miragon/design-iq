/**
 * The outline budget's arithmetic (docs/local-designiq-design.md#outline-budget):
 * UTF-8 lengths, cuts that never split a character, fitBudget (BPMN's engine
 * outline passes through it) and the block fit every other outline ends in.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type Block, cut, cutBytes, fitBlocks, fitBudget, utf8Bytes } from "../src/domain/outline/budget.ts";
import { ITEM_TEXT_CAP, OUTLINE_BUDGET } from "../src/domain/outline/types.ts";

const SAMPLES = [
  "",
  "plain",
  "Grüße",
  "€uro",
  "emoji 😀 and 🧪",
  "lone \ud800 surrogate",
  "\udc00 low first",
  "日本語テキスト",
];

test("utf8Bytes counts what Buffer encodes, lone surrogates as U+FFFD", () => {
  for (const sample of SAMPLES)
    assert.equal(utf8Bytes(sample), Buffer.byteLength(sample, "utf8"), JSON.stringify(sample));
});

test("cutBytes keeps the longest start within the bytes and never splits a character", () => {
  for (const sample of SAMPLES) {
    for (let max = 0; max <= utf8Bytes(sample) + 1; max++) {
      const kept = cutBytes(sample, max);
      assert.ok(utf8Bytes(kept) <= max);
      assert.ok(sample.startsWith(kept));
      const next = sample.slice(kept.length, kept.length + 2);
      if (next !== "") {
        const firstPoint = String.fromCodePoint(next.codePointAt(0)!);
        assert.ok(utf8Bytes(kept + firstPoint) > max, "a character that fits was dropped");
      }
    }
  }
});

test("cut flattens white space and keeps at most ITEM_TEXT_CAP characters, ending in …", () => {
  assert.equal(cut("  a\n\tb  "), "a b");
  const long = "x".repeat(500);
  const kept = cut(long);
  assert.equal(Array.from(kept).length, ITEM_TEXT_CAP);
  assert.ok(kept.endsWith("…"));
  assert.equal(cut("😀".repeat(200)).length, (ITEM_TEXT_CAP - 1) * 2 + 1, "counts characters, not UTF-16 units");
  assert.equal(cut("short", 3), "sh…");
});

test("fitBudget returns the text unchanged when it fits", () => {
  const fitted = fitBudget("header", ["a", "b"], 100);
  assert.deepEqual(fitted, { text: "header\na\nb", truncated: false });
});

test("fitBudget keeps lines in order within the budget and names the rest", () => {
  const lines = Array.from({ length: 500 }, (_, i) => `userTask Task_${i} "Step ${i}" -> Task_${i + 1}`);
  const fitted = fitBudget("processes/big.bpmn · BPMN 2.0 · 500 steps", lines, OUTLINE_BUDGET, "lines (use view find)");
  assert.equal(fitted.truncated, true);
  assert.ok(utf8Bytes(fitted.text) <= OUTLINE_BUDGET);
  const out = fitted.text.split("\n");
  const last = out[out.length - 1]!;
  const kept = out.length - 2;
  assert.equal(last, `+${500 - kept} more lines (use view find)`);
  assert.deepEqual(out.slice(1, -1), lines.slice(0, kept));
});

test("fitBudget holds any budget, a header longer than it included", () => {
  const lines = Array.from({ length: 50 }, (_, i) => `line ${i} ${"é".repeat(30)}`);
  for (const budget of [0, 1, 5, 17, 64, 200, 1000]) {
    const fitted = fitBudget(`header ${"ü".repeat(40)}`, lines, budget);
    assert.ok(utf8Bytes(fitted.text) <= budget, `budget ${budget}`);
    assert.equal(fitted.truncated, true);
  }
});

test("fitBlocks shares the bytes left between the bodies and names every cut in its last line", () => {
  const blocks: Block[] = [
    {
      head: ["components (300):"],
      body: Array.from({ length: 300 }, (_, i) => `  component cmp_${i}`),
      more: (n) => `${n} more components (use view find)`,
    },
    {
      head: ["links (300):"],
      body: Array.from({ length: 300 }, (_, i) => `  cmp_${i} -> cmp_${i + 1}`),
      more: (n) => `${n} more links (use view around)`,
    },
  ];
  const fitted = fitBlocks("map.owm · Wardley Map · 300 components, 300 links", blocks, 2048);
  assert.equal(fitted.truncated, true);
  assert.ok(utf8Bytes(fitted.text) <= 2048);
  const out = fitted.text.split("\n");
  assert.ok(out.includes("components (300):") && out.includes("links (300):"), "both heads stay");
  const components = out.filter((l) => l.startsWith("  component ")).length;
  const links = out.filter((l) => l.includes(" -> ")).length;
  assert.ok(components > 10 && links > 10, "both bodies keep a share");
  assert.equal(
    out[out.length - 1],
    `+${300 - components} more components (use view find); +${300 - links} more links (use view around)`,
  );
});

test("fitBlocks leaves a short outline as it is", () => {
  const fitted = fitBlocks(
    "h",
    [
      { head: ["a"], body: ["b", "c"] },
      { head: [], body: ["d"] },
    ],
    100,
  );
  assert.deepEqual(fitted, { text: "h\na\nb\nc\nd", truncated: false });
});

test("fitBlocks still holds the budget when the heads alone do not fit", () => {
  const head = Array.from({ length: 100 }, (_, i) => `head line ${i} with some words`);
  const fitted = fitBlocks("header", [{ head, body: ["x"] }], 500);
  assert.ok(utf8Bytes(fitted.text) <= 500);
  assert.equal(fitted.truncated, true);
  assert.match(fitted.text.split("\n").at(-1)!, /^\+\d+ more /);
});
