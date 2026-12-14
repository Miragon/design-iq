/**
 * decisionImpact — the release PR's decision commentary. The claim under test
 * is the one that matters for a reviewer: a DMN edit that changes what the
 * decision ANSWERS shows up as a before/after table, and one that does not
 * says so.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { decisionImpact } from "../src/application/decision-impact.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { outsideCode } from "./outside-code.ts";
import { tempDir } from "./temp-dir.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};

const DMN_PATH = "processes/rabatt.dmn";
const dmn = (threshold: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_rabatt" name="Rabatt" namespace="http://bpmiq.dev/dmn/rabatt">
  <decision id="rabatt" name="Rabatt">
    <decisionTable id="DT_rabatt" hitPolicy="FIRST">
      <input id="Input_1" label="Bestellwert">
        <inputExpression id="IE_1" typeRef="number"><text>bestellwert</text></inputExpression>
      </input>
      <output id="Output_1" name="rabatt" typeRef="number" />
      <rule id="Rule_gross">
        <inputEntry id="e1"><text>&gt;= ${threshold}</text></inputEntry>
        <outputEntry id="e2"><text>10</text></outputEntry>
      </rule>
      <rule id="Rule_klein">
        <inputEntry id="e3"><text>-</text></inputEntry>
        <outputEntry id="e4"><text>0</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;

const SUITE = `decision: rabatt
cases:
  - name: Grosser Auftrag
    given: { bestellwert: 500 }
    expect: { value: 10 }
  - name: Kleiner Auftrag
    given: { bestellwert: 50 }
    expect: { value: 0 }
`;

/** a workspace holding the NEW version, plus a fake git for the old one */
// `null` = no suite at all; an explicit `undefined` would re-trigger the default
function setup(current: string, previous?: string, suite: string | null = SUITE) {
  const ws = tempDir("designiq-impact-");
  mkdirSync(join(ws, "processes"), { recursive: true });
  writeFileSync(join(ws, DMN_PATH), current);
  if (suite !== null) writeFileSync(join(ws, "processes", "rabatt.tests.yaml"), suite);
  const deps = {
    workspaces: {
      fileAtCommit: async (_repo: ConnectedRepo, path: string, sha: string) => {
        assert.equal(sha, "origin/main", "the comparison base is the default branch");
        return path === DMN_PATH ? (previous ?? null) : null;
      },
    },
  };
  return { ws, deps };
}

test("a threshold change comes back as a before/after table", async () => {
  const { ws, deps } = setup(dmn("100"), dmn("1000"));
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH]);

  assert.match(body, /## Decision impact/);
  assert.match(body, /2 test case\(s\): 2 pass/);
  assert.match(body, /1 case\(s\) decide differently than on `main`/);
  assert.match(body, /\| `Grosser Auftrag` \| `0` \| `10` \|/, "the case that moved, with both answers");
  assert.doesNotMatch(body, /Kleiner Auftrag/, "cases that did not move stay out of the table");
});

test("a cosmetic change reports that nothing decides differently", async () => {
  const renamed = dmn("100").replace('name="Rabatt"', 'name="Rabattermittlung"');
  const { ws, deps } = setup(renamed, dmn("100"));
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH]);
  assert.match(body, /every existing case decides exactly as before/);
});

test("a failing suite is called out — the release ships a decision its own tests reject", async () => {
  const { ws, deps } = setup(dmn("1000"), dmn("1000"));
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH]);
  assert.match(body, /\*\*1 FAILING\*\*/);
});

test("no tests, a new decision, and broken FEEL each get their own line", async () => {
  const noTests = setup(dmn("100"), dmn("100"), null);
  assert.match(await decisionImpact(noTests.deps, REPO, noTests.ws, [DMN_PATH]), /no test cases .*nothing pins/);

  const brandNew = setup(dmn("100"), undefined);
  assert.match(await decisionImpact(brandNew.deps, REPO, brandNew.ws, [DMN_PATH]), /new decision — no previous/);

  const broken = setup(dmn("100").replace("<text>&gt;= 100</text>", "<text>&gt;= </text>"), dmn("100"));
  assert.match(await decisionImpact(broken.deps, REPO, broken.ws, [DMN_PATH]), /❌ .*not a valid FEEL unary test/);
});

test("only decisions produce a section — and a changed suite alone counts as one", async () => {
  const { ws, deps } = setup(dmn("100"), dmn("100"));
  assert.equal(await decisionImpact(deps, REPO, ws, ["processes/order.bpmn"]), "", "a BPMN-only release says nothing");
  assert.match(
    await decisionImpact(deps, REPO, ws, ["processes/rabatt.tests.yaml"]),
    /`processes\/rabatt.dmn`/,
    "a test-only change is reported against its model",
  );
  // without fileAtCommit (an injected fake that cannot read git) the section
  // degrades instead of failing the release
  const blind = await decisionImpact({ workspaces: {} }, REPO, ws, [DMN_PATH]);
  assert.match(blind, /2 test case\(s\): 2 pass/);
  assert.match(blind, /new decision — no previous version/);
});

test("a MOVED decision (#182) is compared against its old path — reported once, as a move", async () => {
  const moved = "processes/finance/rabatt.dmn";
  const ws = tempDir("designiq-impact-");
  mkdirSync(join(ws, "processes", "finance"), { recursive: true });
  writeFileSync(join(ws, moved), dmn("100"));
  writeFileSync(join(ws, "processes", "finance", "rabatt.tests.yaml"), SUITE);
  // the default branch knows the decision only under its OLD path
  const deps = {
    workspaces: {
      fileAtCommit: async (_repo: ConnectedRepo, path: string) => (path === DMN_PATH ? dmn("1000") : null),
    },
  };
  // both halves staged: git detects no rename when the content changed a lot
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH, moved], new Map([[moved, DMN_PATH]]));
  assert.match(body, /\*\*`processes\/finance\/rabatt\.dmn`\*\* — moved from `processes\/rabatt\.dmn`/);
  assert.match(body, /\| `Grosser Auftrag` \| `0` \| `10` \|/, "the before/after table survives the move");
  assert.doesNotMatch(body, /deleted/, "the old half is no deletion");
  assert.doesNotMatch(body, /new decision/);
});

test("a case's name and a model's text are a person's text: code spans in one row, no mention, no reference, no closing keyword", async () => {
  const name = "Big order, ask @max: fixes #12\n\n/label ~secret\n| x | y |\n[link](http://e.test)";
  const suite = `decision: rabatt\ncases:\n  - name: ${JSON.stringify(name)}\n    given: { bestellwert: 500 }\n    expect: { value: 10 }\n`;
  const labelled = dmn("100").replace('label="Bestellwert"', 'label="Value @team closes #13"');
  // the small-order rule's test is no valid FEEL: the analysis quotes the column's label
  const broken = labelled.replace('<inputEntry id="e3"><text>-</text>', '<inputEntry id="e3"><text>&gt;= </text>');
  const { ws, deps } = setup(broken, dmn("1000"), suite);
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH]);
  const row = body.split("\n").find((line) => line.startsWith("| `Big order"));
  assert.equal(
    row,
    "| `Big order, ask @max: fixes\u00a0#12  /label ~secret \\| x \\| y \\| [link](http://e.test)` | `0` | `10` |",
    "one row of three cells, the name whole in the first",
  );
  assert.match(
    body,
    /- ❌ `[^`\n]*'Value @team closes\u00a0#13'[^`\n]*`\n/,
    "the finding that quotes the label, one span",
  );
  // outside the code spans: no mention, no link, no keyword either host reads
  const outside = outsideCode(body);
  assert.doesNotMatch(outside, /@max|@team|#1[23]|\]\(http/);
  assert.doesNotMatch(body, /(?:fixes|closes) #\d/i);
  assert.doesNotMatch(body, /^\//m, "no line a quick action could start");
});

test("an answer a person wrote (an output entry's string) is a code span of its own in its cell: a backtick in it closes nothing", async () => {
  /** the decision answering `text` (a FEEL string) where it answered 10 */
  const answering = (text: string): string =>
    dmn("100").replace('typeRef="number" />', 'typeRef="string" />').replace("<text>10</text>", `<text>${text}</text>`);
  const answer = "x` @max fixes #12 | `y";
  const { ws, deps } = setup(answering(JSON.stringify(answer)), answering('"before"'));
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH]);
  const row = body.split("\n").find((line) => line.startsWith("| `Grosser Auftrag`"));
  assert.equal(
    row,
    '| `Grosser Auftrag` | `"before"` | ``"x` @max fixes #12 \\| `y"`` |',
    "one row of three cells, the answer whole in the last",
  );
  assert.doesNotMatch(outsideCode(body), /@max|#12/, "no mention, no reference outside a code span");
  assert.doesNotMatch(body, /fixes #\d/i, "no closing keyword GitLab reads, in code or not");
});

test("a finding that quotes a long cell is cut in the PR's text: GitHub takes a body of 65,536 characters", async () => {
  // a finding quotes a cell whole: five cells of 100,000 characters wrote 500 KB into the section, and GitHub
  // refuses a PR body past 65,536 characters (issue #576, 6)
  // a string, then one that never closes: two FEEL tokens (a cell over 2,000 the analysis does not read), no valid
  // FEEL unary test, a feel-syntax ERROR that quotes it whole
  const long = (i: number): string => `"${i}${"x".repeat(100_000)}" "`;
  const rules = Array.from(
    { length: 6 },
    (_, i) =>
      `<rule id="Rule_${i}"><inputEntry id="in${i}"><text>${long(i)}</text></inputEntry>` +
      `<outputEntry id="out${i}"><text>${i}</text></outputEntry></rule>`,
  ).join("\n");
  const xml = dmn("100").replace(/<rule id="Rule_gross">[\s\S]*<\/rule>/, rules);
  const { ws, deps } = setup(xml, undefined, null);
  const body = await decisionImpact(deps, REPO, ws, [DMN_PATH]);
  const lines = body.split("\n").filter((l) => l.startsWith("- ❌") || l.startsWith("- ⚠️"));
  assert.equal(lines.length, 5, body.slice(0, 2_000));
  for (const line of lines) assert.ok(line.length <= 600, `a finding's line of ${line.length} characters`);
  assert.match(lines[0]!, /^- ❌ `rule 'Rule_0', column 'Bestellwert': '"0xxx/, "the line says what it is");
  assert.ok(body.length < 10_000, `the section takes ${body.length} characters`);
});

test("a decision the engine does not evaluate: its cases are said not to run, once, and nothing is compared", async () => {
  // a cell of 2,001 FEEL tokens, over the bound the engine evaluates (@designiq/decisions/feel-size)
  const words = Array.from({ length: 2_001 }, () => "w").join(" ");
  const over = dmn("100").replace("<text>&gt;= 100</text>", `<text>${words}</text>`);
  const refused =
    "`decision 'rabatt' is not evaluated: rule 'Rule_gross', column 'Bestellwert' holds 2,001 FEEL tokens, over " +
    "the bound of 2,000`";
  const now = setup(over, dmn("100"));
  const body = await decisionImpact(now.deps, REPO, now.ws, [DMN_PATH]);
  assert.ok(body.includes(`\n- ❌ 2 test case(s) not run: ${refused}`), body.slice(0, 2_000));
  assert.match(body, /- ⚠️ `rule 'Rule_gross', column 'Bestellwert': the cell holds 2,001 FEEL tokens/);
  assert.doesNotMatch(body, /decide differently|decides exactly as before|pass/, "no comparison of cases not run");

  const before = setup(dmn("100"), over);
  const fixed = await decisionImpact(before.deps, REPO, before.ws, [DMN_PATH]);
  assert.match(fixed, /2 test case\(s\): 2 pass/);
  assert.ok(
    fixed.includes(`\n- the version on \`main\` is not evaluated, so no case is compared: ${refused}`),
    fixed.slice(0, 2_000),
  );
});
