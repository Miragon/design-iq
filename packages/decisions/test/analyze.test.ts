/**
 * analyzeDecision — the checks that need no test cases. The point of each one
 * is that the engine itself would stay SILENT: broken FEEL, a rule that can
 * never be reported, a requirement nothing reads.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeDecision } from "../analyze.ts";
import { PROVISION, PRUEFUNG, RABATT, UEBERTRAG, VERSAND, view } from "./fixtures.ts";

const codes = (xml: string) => analyzeDecision(view(xml)).findings.map((f) => `${f.severity}:${f.code}`);

test("a sound decision produces no findings", () => {
  assert.deepEqual(analyzeDecision(view(RABATT)).findings, []);
  assert.deepEqual(analyzeDecision(view(VERSAND)).findings, []);
  assert.equal(analyzeDecision(view(RABATT)).ok, true);
});

test("broken FEEL in a rule entry is an ERROR (the engine would just not match)", () => {
  const broken = RABATT.replace("<text>&gt;= 500</text>", "<text>&gt;= </text>");
  const analysis = analyzeDecision(view(broken));
  const finding = analysis.findings.find((f) => f.code === "feel-syntax");
  assert.ok(finding, `expected a feel-syntax finding, got ${JSON.stringify(analysis.findings)}`);
  assert.equal(finding.severity, "ERROR");
  assert.equal(finding.rule, "Rule_stamm_gross");
  assert.equal(finding.column, "Bestellwert");
  assert.match(finding.message, /silently matches nothing/);
  assert.equal(analysis.ok, false);
});

test("a broken output expression and an empty one are told apart", () => {
  assert.ok(codes(RABATT.replace("<text>10</text>", "<text>10 +</text>")).includes("ERROR:feel-syntax"));
  assert.ok(codes(RABATT.replace("<text>10</text>", "<text></text>")).includes("WARN:output-empty"));
});

test("an unreachable rule under FIRST, and the same overlap as a UNIQUE violation", () => {
  // move the catch-all "stamm" row ABOVE the specific one → the specific one dies
  const shadowed = RABATT.replace(
    /<rule id="Rule_stamm_gross">[\s\S]*?<\/rule>\s*<rule id="Rule_stamm">[\s\S]*?<\/rule>/,
    `<rule id="Rule_stamm"><inputEntry id="e4"><text>"stamm"</text></inputEntry><inputEntry id="e5"><text>-</text></inputEntry><outputEntry id="e6"><text>5</text></outputEntry></rule>
     <rule id="Rule_stamm_gross"><inputEntry id="e1"><text>"stamm"</text></inputEntry><inputEntry id="e2"><text>&gt;= 500</text></inputEntry><outputEntry id="e3"><text>10</text></outputEntry></rule>`,
  );
  const first = analyzeDecision(view(shadowed)).findings.find((f) => f.code === "rule-shadowed");
  assert.ok(first);
  assert.equal(first.rule, "Rule_stamm_gross");
  assert.match(first.message, /unreachable/);

  // the SAME table under UNIQUE is a guaranteed hit-policy violation instead
  const unique = analyzeDecision(view(shadowed.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"')));
  assert.match(unique.findings.find((f) => f.code === "rule-shadowed")?.message ?? "", /violates UNIQUE/);

  // two literally identical rows are a duplicate, whatever the policy
  const duplicate = RABATT.replace(
    '<rule id="Rule_neu">',
    `<rule id="Rule_neu_kopie"><inputEntry id="d1"><text>"neu"</text></inputEntry><inputEntry id="d2"><text>-</text></inputEntry><outputEntry id="d3"><text>0</text></outputEntry></rule>
     <rule id="Rule_neu">`,
  );
  assert.ok(codes(duplicate).includes("WARN:duplicate-rule"));
});

test("ANY allows an overlap — it is only a violation when the results disagree", () => {
  // ANY exists for exactly this: a catch-all and a specific row that AGREE.
  // "stamm" above "stamm/>= 500", both returning 10 → well-formed, no finding.
  const agreeing = RABATT.replace('hitPolicy="FIRST"', 'hitPolicy="ANY"').replace(
    /<rule id="Rule_stamm_gross">[\s\S]*?<\/rule>\s*<rule id="Rule_stamm">[\s\S]*?<\/rule>/,
    `<rule id="Rule_stamm"><inputEntry id="e4"><text>"stamm"</text></inputEntry><inputEntry id="e5"><text>-</text></inputEntry><outputEntry id="e6"><text>10</text></outputEntry></rule>
     <rule id="Rule_stamm_gross"><inputEntry id="e1"><text>"stamm"</text></inputEntry><inputEntry id="e2"><text>&gt;= 500</text></inputEntry><outputEntry id="e3"><text>10</text></outputEntry></rule>`,
  );
  assert.deepEqual(
    analyzeDecision(view(agreeing)).findings.filter((f) => f.code === "rule-shadowed"),
    [],
  );

  // …and the same table with a differing result IS a violation
  const disagreeing = agreeing.replace('<outputEntry id="e3"><text>10</text>', '<outputEntry id="e3"><text>20</text>');
  const finding = analyzeDecision(view(disagreeing)).findings.find((f) => f.code === "rule-shadowed");
  assert.equal(finding?.rule, "Rule_stamm_gross");
  assert.match(finding?.message ?? "", /violates ANY/);
});

test("a requirement whose variable nobody reads is reported (the classic silent chain break)", () => {
  // the porto table reads `zone`; renaming the upstream variable to `Zone`
  // leaves the chain wired but dead — exactly the bug FEEL never complains about
  const broken = VERSAND.replace(
    '<variable id="v3" name="zone" typeRef="string" />',
    '<variable id="v3" name="Zone" typeRef="string" />',
  );
  const analysis = analyzeDecision(view(broken));
  const finding = analysis.findings.find((f) => f.code === "requirement-unused");
  assert.ok(finding, JSON.stringify(analysis.findings));
  assert.equal(finding.decision, "porto");
  assert.match(finding.message, /never reads its result variable 'Zone'/);
});

test("a cycle between decisions is an ERROR", () => {
  const cyclic = VERSAND.replace(
    '<decision id="zone" name="Versandzone">',
    '<decision id="zone" name="Versandzone"><informationRequirement id="ir9"><requiredDecision href="#porto" /></informationRequirement>',
  );
  const cycle = analyzeDecision(view(cyclic)).findings.find((f) => f.code === "requirement-cycle");
  assert.ok(cycle);
  assert.equal(cycle.severity, "ERROR");
  assert.match(cycle.message, /zone → porto → zone|porto → zone → porto/);
});

test("hit-policy hygiene: unknown policy, aggregation without COLLECT, no rules", () => {
  assert.ok(codes(RABATT.replace('hitPolicy="FIRST"', 'hitPolicy="WHATEVER"')).includes("WARN:hit-policy-unknown"));
  assert.ok(
    codes(RABATT.replace('hitPolicy="FIRST"', 'hitPolicy="FIRST" aggregation="SUM"')).includes(
      "WARN:aggregation-without-collect",
    ),
  );
  const empty = RABATT.replace(/<rule id="Rule_[\s\S]*?<\/rule>/g, "");
  assert.ok(codes(empty).includes("WARN:no-rules"));
});

test("the variable profile is the raw material for test cases", () => {
  const analysis = analyzeDecision(view(RABATT));
  assert.deepEqual(analysis.variables, [
    { name: "kundentyp", typeRef: "string", source: "free", literals: ["stamm", "neu"], boundaries: [] },
    { name: "bestellwert", typeRef: "number", source: "free", literals: [], boundaries: [500] },
  ]);
  assert.deepEqual(analysis.rules, [{ decision: "rabatt", ruleIds: ["Rule_stamm_gross", "Rule_stamm", "Rule_neu"] }]);
});

// ── review L23: the FEEL is read as written ───────────────────────────────────

test("an entry that only XML would read as a number is checked as the FEEL it is", () => {
  const hex = RABATT.replace("<text>&gt;= 500</text>", "<text>0x10</text>");
  const finding = analyzeDecision(view(hex)).findings.find((f) => f.code === "feel-syntax");
  assert.ok(finding, "0x10 is no FEEL: read as 16 it passed");
  assert.equal(finding.rule, "Rule_stamm_gross");
});

test("an allowed value with a comma in it is allowed", () => {
  assert.deepEqual(analyzeDecision(view(PRUEFUNG)).findings, []);
});

test("a requirement read under a name beyond ASCII is read", () => {
  assert.deepEqual(analyzeDecision(view(UEBERTRAG)).findings, []);
  // …and a longer name that starts or ends with it reads something else
  const longer = UEBERTRAG.replace("<text>Übertrag * 2</text>", "<text>Übertrage * 2</text>");
  assert.deepEqual(codes(longer), ["WARN:requirement-unused"]);
  const suffix = UEBERTRAG.replace("<text>Übertrag * 2</text>", "<text>alterÜbertrag * 2</text>");
  assert.deepEqual(codes(suffix), ["WARN:requirement-unused"]);
});

// ── a number with an exponent, which FEEL does not have ───────────────────────

test("a number with an exponent is an ERROR wherever FEEL is written: the engine reads 1e2 as 1", () => {
  const output = analyzeDecision(view(RABATT.replace("<text>10</text>", "<text>1e2</text>"))).findings;
  assert.deepEqual(
    output.map((f) => [f.severity, f.code, f.rule, f.column]),
    [["ERROR", "feel-exponent", "Rule_stamm_gross", "rabatt"]],
  );
  assert.match(output[0]!.message, /'1e2' writes a number with an exponent, .*reads it as 1, write 100$/);

  const entry = analyzeDecision(view(RABATT.replace("<text>&gt;= 500</text>", "<text>&gt;= 1e6</text>"))).findings;
  assert.deepEqual(
    entry.map((f) => [f.code, f.rule, f.column]),
    [["feel-exponent", "Rule_stamm_gross", "Bestellwert"]],
  );
  assert.match(entry[0]!.message, /'1e6' .*reads it as 1, write 1000000$/);

  const column = RABATT.replace("<text>bestellwert</text>", "<text>bestellwert * 1E3</text>");
  assert.deepEqual(codes(column), ["ERROR:feel-exponent"]);
  const literal = PROVISION.replace("orderValue * 0.1", "orderValue * 1.5e-1");
  assert.deepEqual(codes(literal), ["ERROR:feel-exponent"], "with a point the engine reads it right, another one not");
  assert.match(analyzeDecision(view(literal)).findings[0]!.message, /'1.5e-1' .*reads it as 0\.15, write 0\.15$/);
});

test("a string or a name that spells an exponent is no number", () => {
  assert.deepEqual(codes(PROVISION.replace("orderValue * 0.1", '"1e2"')), []);
  assert.deepEqual(codes(PROVISION.replace("orderValue * 0.1", "orderValue1e2 * 0.1")), []);
  assert.deepEqual(codes(RABATT.replace('<text>"neu"</text>', '<text>"1e2"</text>')), []);
});
