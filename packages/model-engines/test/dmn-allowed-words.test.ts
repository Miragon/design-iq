/**
 * The engine's words for an output-value-not-allowed finding (src/dmn/analysis.ts): which output column of the rule
 * it is about is worked out as the analysis checks it, against the column's allowed values, each trimmed once per
 * decision (AllowedOutputValues of @designiq/decisions/analyze) and not again for each finding.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { addedFindings, analysisOf } from "../src/dmn/analysis.ts";
import { kitTimed, kitTook } from "./engine-kit.ts";

/** a FIRST table of one number column whose output columns allow `allowed`; its rules test 0, 1, 2, … */
function table(allowed: string[], results: string[][]): string {
  const outputs = results[0]!
    .map(
      (_, n) =>
        `<output id="Output_${n}" name="r${n}" typeRef="string"><outputValues><text>${allowed.join(",")}</text></outputValues></output>`,
    )
    .join("");
  const rules = results
    .map(
      (then, i) =>
        `<rule id="Rule_${i}"><inputEntry><text>${i}</text></inputEntry>` +
        then.map((e) => `<outputEntry><text>${e}</text></outputEntry>`).join("") +
        `</rule>`,
    )
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="Allowed" namespace="http://allowed">` +
    `<decision id="d" name="d"><decisionTable id="DT_d" hitPolicy="FIRST">` +
    `<input id="Input_0"><inputExpression id="IE_0" typeRef="number"><text>x</text></inputExpression></input>` +
    `${outputs}${rules}</decisionTable></decision></definitions>`
  );
}

const values = (n: number): string[] => Array.from({ length: n }, (_, i) => `"value ${i}"`);

test("an output-value-not-allowed finding names the output column whose cell is not allowed, trimmed as the analysis trims", () => {
  const analysis = analysisOf(
    table(
      [' "a"', '"b" '],
      [
        ['"a"', ' "c" '],
        [' "b"', '"a"'],
      ],
    ),
  );
  // every finding of the analysis is one an edit adds to a file without any
  const added = addedFindings({ view: analysis.view, findings: [] }, analysis);
  assert.deepEqual(
    added.map((a) => [a.finding.code, a.line]),
    [
      [
        "output-value-not-allowed",
        `the cell of Rule_0 in Output_1 returns "c", which is not one of the column's allowed values (output-value-not-allowed)`,
      ],
    ],
  );
});

test("the words of many output-value-not-allowed findings trim each allowed value once, not again for each finding", async () => {
  // each of 4,000 findings trimmed and compared the 60,000 allowed values again, before an edit and after it: 480
  // million comparisons, 8.2 seconds of CPU time (the fastest of 3 runs), now about 0.25
  const text = table(
    values(60_000),
    Array.from({ length: 4_000 }, () => ['"other"']),
  );
  const before = analysisOf(text);
  const after = analysisOf(text);
  assert.equal(after.findings.filter((f) => f.code === "output-value-not-allowed").length, 4_000);
  // a copy of each analysis's view for each run, so no run reads what an earlier one worked out, made before the
  // clock starts (K13's analysisTime clones outside it too)
  const copy = (a: typeof before) => ({ view: structuredClone(a.view), findings: a.findings });
  const copies = () => [copy(before), copy(after)] as const;
  const bound = 1_000;
  // the process's CPU time, the garbage collector's threads included, which a runner that shares its cores with the
  // other test files does not stretch; a run over the bound is timed again, the fastest of up to three counting
  const timing = await kitTimed(
    bound,
    ([b, a]) => {
      assert.deepEqual(addedFindings(b, a), []);
    },
    { clock: "process", input: copies(), fresh: copies },
  );
  assert.ok(timing.ms < bound, `CPU time: ${kitTook(timing)}; the bound is ${bound} ms`);
});
