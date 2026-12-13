/**
 * What the analysis writes out (its JSON) stays linear in the file it read,
 * whatever the length of an id or a name of that file: a finding writes an id
 * or a name whole only where it is at most 40 characters, in its message and in
 * its fields alike. A longer one its message cuts after 40 characters and its
 * fields leave out, and the finding's places (`decisionAt`, `ruleAt`,
 * `earlierAt`, `inputAt`, `outputAt`) name it whatever its length, resolved
 * against the file the analysis read (earlierRuleOf for the earlier rule).
 *
 * Issue #576, 6: a FIRST table whose rule 0 has an id of 1,000,000 letters and
 * the entry `-`, then N rules it shadows, wrote the id once per later rule: the
 * analysis's JSON was 151 MB at N=150 (a 1.02 MB file), 301 MB at N=300, and at
 * N=600 JSON.stringify threw. A rule's own id, a decision's id and a column's
 * name, quoted by every finding about them, did the same.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeDecision, type DecisionFinding, earlierRuleOf } from "../analyze.ts";
import { checkDecision } from "../gate.ts";
import { view } from "./fixtures.ts";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

interface Table {
  id?: string;
  variable?: string;
  hitPolicy?: string;
  inputs?: { label?: string; expression: string; typeRef?: string }[];
  outputs?: { name: string; typeRef?: string }[];
  rules: { id: string; when: string[]; then: string[] }[];
  requires?: { decisions?: string[]; inputData?: string[] };
}

const requirements = (owner: string, r: Table["requires"]): string =>
  [
    ...(r?.decisions ?? []).map(
      (id, n) =>
        `<informationRequirement id="ir_${owner}_d${n}"><requiredDecision href="#${esc(id)}"/></informationRequirement>`,
    ),
    ...(r?.inputData ?? []).map(
      (id, n) =>
        `<informationRequirement id="ir_${owner}_i${n}"><requiredInput href="#${esc(id)}"/></informationRequirement>`,
    ),
  ].join("");

function tableXml(t: Table, at: number): string {
  const id = t.id ?? `d${at}`;
  const inputs = (t.inputs ?? [{ expression: "x", typeRef: "number" }])
    .map(
      (i, n) =>
        `<input id="In_${at}_${n}"${i.label !== undefined ? ` label="${esc(i.label)}"` : ""}>` +
        `<inputExpression id="IE_${at}_${n}" typeRef="${i.typeRef ?? "string"}"><text>${esc(i.expression)}</text></inputExpression></input>`,
    )
    .join("");
  const outputs = (t.outputs ?? [{ name: "r", typeRef: "number" }])
    .map((o, n) => `<output id="Out_${at}_${n}" name="${esc(o.name)}" typeRef="${o.typeRef ?? "string"}"/>`)
    .join("");
  const rules = t.rules
    .map(
      (r) =>
        `<rule id="${esc(r.id)}">` +
        r.when.map((e) => `<inputEntry><text>${esc(e)}</text></inputEntry>`).join("") +
        r.then.map((e) => `<outputEntry><text>${esc(e)}</text></outputEntry>`).join("") +
        `</rule>`,
    )
    .join("\n");
  return (
    `<decision id="${esc(id)}" name="n${at}"><variable id="v_${at}" name="${esc(t.variable ?? `d${at}`)}" typeRef="string"/>` +
    requirements(String(at), t.requires) +
    `<decisionTable id="DT_${at}" hitPolicy="${t.hitPolicy ?? "FIRST"}">${inputs}${outputs}\n${rules}</decisionTable></decision>`
  );
}

function dmn(tables: Table[], inputData: { id: string; variable: string }[] = []): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="Probe" namespace="http://probe">\n` +
    inputData
      .map(
        (i, n) =>
          `<inputData id="${esc(i.id)}" name="i${n}"><variable id="iv_${n}" name="${esc(i.variable)}"/></inputData>`,
      )
      .join("\n") +
    tables.map(tableXml).join("\n") +
    `\n</definitions>\n`
  );
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** the most a finding writes besides the text of the one cell or expression it is about */
const FINDING_MAX = 1_000;
/** the most a message writes of an id or a name, then "..." */
const SHOWN = 40;

const LONG = 100_000;
const N = 300;
const long = (tag: string): string => `${tag}${"x".repeat(LONG)}`;

/**
 * Inputs where one long id or name is quoted by every finding of N: each a file, the code of those findings and how
 * many there are.
 */
const SHAPES: Array<{ what: string; xml: string; code: string; count: number }> = [
  // the hit policies under which an earlier rule makes a later one it subsumes unreachable
  ...(["FIRST", "UNIQUE", "ANY"] as const).map((hitPolicy) => ({
    what: `the earlier rule's id, rule-shadowed under ${hitPolicy}`,
    xml: dmn([
      {
        hitPolicy,
        rules: [
          { id: long("R"), when: ["-"], then: ["0"] },
          ...range(N).map((i) => ({ id: `Rule_${i}`, when: [String(i)], then: ["1"] })),
        ],
      },
    ]),
    code: "rule-shadowed",
    count: N,
  })),
  {
    what: "the earlier rule's id, duplicate-rule",
    xml: dmn([
      {
        hitPolicy: "UNIQUE",
        rules: [
          { id: long("R"), when: ["1"], then: ["0"] },
          ...range(N).map((i) => ({ id: `Rule_${i}`, when: ["1"], then: ["0"] })),
        ],
      },
    ]),
    code: "duplicate-rule",
    count: N,
  },
  {
    what: "both rules' ids, rules-overlap (bounded by the overlap check's bytes)",
    xml: dmn([
      {
        hitPolicy: "UNIQUE",
        rules: [
          { id: long("R"), when: [">= 0"], then: ["0"] },
          ...range(N).map((i) => ({ id: `${long("S")}${i}`, when: [String(i + 1)], then: ["1"] })),
        ],
      },
    ]),
    code: "rules-overlap",
    count: -1,
  },
  {
    what: "a rule's own id, output-empty in each of its N output columns",
    xml: dmn([
      {
        outputs: range(N).map((i) => ({ name: `o${i}`, typeRef: "number" })),
        rules: [{ id: long("R"), when: ["1"], then: range(N).map(() => "") }],
      },
    ]),
    code: "output-empty",
    count: N,
  },
  {
    what: "a rule's own id, feel-syntax in each of its N input cells",
    xml: dmn([
      {
        inputs: range(N).map((i) => ({ expression: `x${i}`, typeRef: "number" })),
        rules: [{ id: long("R"), when: range(N).map(() => "> >"), then: ["1"] }],
      },
    ]),
    code: "feel-syntax",
    count: N,
  },
  {
    what: "a decision's id, output-empty in each of N rules",
    xml: dmn([{ id: long("D"), rules: range(N).map((i) => ({ id: `Rule_${i}`, when: [String(i)], then: [""] })) }]),
    code: "output-empty",
    count: N,
  },
  {
    what: "an output column's name, output-empty in each of N rules",
    xml: dmn([
      {
        outputs: [{ name: long("o"), typeRef: "number" }],
        rules: range(N).map((i) => ({ id: `Rule_${i}`, when: [String(i)], then: [""] })),
      },
    ]),
    code: "output-empty",
    count: N,
  },
  {
    what: "an input column's label, feel-syntax in each of N rules",
    xml: dmn([
      {
        inputs: [{ label: long("L"), expression: "x", typeRef: "number" }],
        rules: range(N).map((i) => ({ id: `Rule_${i}`, when: ["> >"], then: ["1"] })),
      },
    ]),
    code: "feel-syntax",
    count: N,
  },
  {
    what: "a required decision's variable, requirement-unused in each of N decisions",
    xml: dmn([
      { id: "up", variable: long("v"), rules: [{ id: "Rule_up", when: ["1"], then: ["1"] }] },
      ...range(N).map((i) => ({
        id: `down${i}`,
        requires: { decisions: ["up"] },
        rules: [{ id: `Rule_down${i}`, when: ["1"], then: ["1"] }],
      })),
    ]),
    code: "requirement-unused",
    count: N,
  },
  {
    what: "a required input's variable, requirement-unused in each of N decisions",
    xml: dmn(
      range(N).map((i) => ({
        id: `down${i}`,
        requires: { inputData: ["in"] },
        rules: [{ id: `Rule_down${i}`, when: ["1"], then: ["1"] }],
      })),
      [{ id: "in", variable: long("v") }],
    ),
    code: "requirement-unused",
    count: N,
  },
];

test("an id or a name many findings quote is written whole only where it is at most 40 characters: the analysis's JSON stays linear in the file", () => {
  for (const { what, xml, code, count } of SHAPES) {
    const analysis = analyzeDecision(view(xml));
    const named = analysis.findings.filter((f) => f.code === code);
    if (count >= 0) assert.equal(named.length, count, what);
    else assert.ok(named.length > 0, what);
    for (const f of named) {
      const written = Buffer.byteLength(JSON.stringify(f));
      assert.ok(written <= FINDING_MAX, `${what}: a finding writes ${written} bytes: ${f.message.slice(0, 300)}`);
    }
    // the file once more at most: the list of every rule's id, and each finding's cut ids
    const written = Buffer.byteLength(JSON.stringify(analysis));
    assert.ok(written <= 2 * xml.length, `${what}: ${written} bytes written for a file of ${xml.length}`);
  }
});

test("the gate's findings, what the validator writes, stay linear in the file too", () => {
  for (const { what, xml } of SHAPES) {
    const { findings } = checkDecision("processes/probe.dmn", xml, undefined);
    const written = findings.reduce((n, f) => n + f.message.length, 0);
    assert.ok(written <= xml.length + findings.length * FINDING_MAX, `${what}: ${written} characters`);
  }
});

/** the decision, the rule and the earlier rule a finding names, by its places in the file */
function placesOf(f: DecisionFinding, file: ReturnType<typeof view>) {
  const decision = f.decisionAt !== undefined ? file.decisions[f.decisionAt] : undefined;
  return {
    decision: decision?.id,
    rule: f.ruleAt !== undefined ? decision?.rules[f.ruleAt]?.id : undefined,
    earlier: earlierRuleOf(f, file),
    input: f.inputAt !== undefined ? decision?.inputs[f.inputAt]?.label : undefined,
    output: f.outputAt !== undefined ? decision?.outputs[f.outputAt]?.name : undefined,
  };
}

test("a finding's places name its decision, its rule, its column and the earlier rule whole, whatever their length; its fields only where they are short", () => {
  for (const { what, xml, code } of SHAPES) {
    const file = view(xml);
    for (const f of analyzeDecision(file).findings.filter((x) => x.code === code)) {
      const places = placesOf(f, file);
      assert.ok(places.decision !== undefined, `${what}: a finding without its decision`);
      // a field holds an id or a name only where it is at most 40 characters, and then as the place names it
      if (f.decision !== undefined) assert.equal(f.decision, places.decision, what);
      else assert.ok(places.decision.length > SHOWN, what);
      if (f.rule !== undefined) assert.equal(f.rule, places.rule, what);
      else if (places.rule !== undefined) assert.ok(places.rule.length > SHOWN, what);
      if (f.earlier !== undefined) assert.equal(f.earlier, places.earlier, what);
      else if (places.earlier !== undefined) assert.ok(places.earlier.length > SHOWN, what);
      if (f.column !== undefined) assert.ok(f.column === places.input || f.column === places.output, what);
    }
  }
  // the earlier rule of every rule finding, by its place: the long id whole, as the file holds it
  for (const { what, xml, code } of SHAPES.filter((s) => s.code === "rule-shadowed" || s.code === "duplicate-rule")) {
    const file = view(xml);
    for (const f of analyzeDecision(file).findings.filter((x) => x.code === code)) {
      assert.equal(earlierRuleOf(f, file), long("R"), what);
      assert.equal(f.earlier, undefined, what);
      assert.ok(f.message.includes(`'R${"x".repeat(SHOWN - 1)}...'`), `${what}: ${f.message.slice(0, 300)}`);
    }
  }
});

test("an id or a name of at most 40 characters keeps its message as before, and fills its field; one of 41 is cut in the message and left out of the field", () => {
  const forty = `R${"x".repeat(39)}`;
  const fortyOne = `R${"x".repeat(40)}`;
  for (const [earlierId, whole] of [
    [forty, true],
    [fortyOne, false],
  ] as const) {
    const xml = dmn([
      {
        rules: [
          { id: earlierId, when: ["-"], then: ["0"] },
          { id: "Rule_1", when: ["1"], then: ["1"] },
        ],
      },
    ]);
    const file = view(xml);
    const [f] = analyzeDecision(file).findings.filter((x) => x.code === "rule-shadowed");
    assert.ok(f);
    assert.equal(
      f.message,
      `rule 'Rule_1' is unreachable: the earlier '${whole ? earlierId : `${earlierId.slice(0, SHOWN)}...' (rule 1)`}${whole ? "'" : ""} matches whenever it does`,
    );
    assert.equal(f.earlier, whole ? earlierId : undefined);
    assert.equal(f.earlierAt, 0);
    assert.equal(f.ruleAt, 1);
    assert.equal(f.decisionAt, 0);
    assert.equal(earlierRuleOf(f, file), earlierId);
  }
});

test("a message that names two rules tells them apart where their ids are cut: each by its number too", () => {
  // two ids that share their first 40 characters read the same cut; the finding's line names its own rule by its
  // place, but the earlier one only its message names
  const [a, b] = [`${"P".repeat(40)}1`, `${"P".repeat(40)}2`];
  const cut = `'${"P".repeat(40)}...'`;
  for (const [hitPolicy, rules, code, message] of [
    [
      "FIRST",
      [
        { id: a, when: ["-"], then: ["0"] },
        { id: b, when: ["1"], then: ["1"] },
      ],
      "rule-shadowed",
      `rule ${cut} (rule 2) is unreachable: the earlier ${cut} (rule 1) matches whenever it does`,
    ],
    [
      "UNIQUE",
      [
        { id: a, when: ["-"], then: ["0"] },
        { id: b, when: ["1"], then: ["1"] },
      ],
      "rule-shadowed",
      `rule ${cut} (rule 2) can only fire together with the more general ${cut} (rule 1) \u2014 every match violates UNIQUE`,
    ],
    [
      "FIRST",
      [
        { id: a, when: ["1"], then: ["0"] },
        { id: b, when: ["1"], then: ["1"] },
      ],
      "duplicate-rule",
      `rule ${cut} (rule 2) tests exactly the same inputs as ${cut} (rule 1)`,
    ],
    [
      "UNIQUE",
      [
        { id: a, when: ["<= 5"], then: ["0"] },
        { id: b, when: [">= 1"], then: ["1"] },
      ],
      "rules-overlap",
      `rules ${cut} (rule 1) and ${cut} (rule 2) both match one input (x 1): it violates UNIQUE`,
    ],
  ] as const) {
    const xml = dmn([{ hitPolicy, rules: rules.map((r) => ({ ...r, when: [...r.when], then: [...r.then] })) }]);
    const f = analyzeDecision(view(xml)).findings.find((x) => x.code === code);
    assert.ok(f, `${hitPolicy} ${code}`);
    assert.equal(f.message, message);
    // the gate's line: its own rule by its place, the earlier one by its number in the message
    const [line] = checkDecision("processes/probe.dmn", xml, undefined).findings.filter(
      (x) => x.ruleId === `decision/${code}`,
    );
    assert.equal(line?.message, `(d0/rule 2) ${message}`);
  }
  // short ids keep their messages
  const xml = dmn([
    {
      rules: [
        { id: "A", when: ["-"], then: ["0"] },
        { id: "B", when: ["1"], then: ["1"] },
      ],
    },
  ]);
  const [f] = analyzeDecision(view(xml)).findings.filter((x) => x.code === "rule-shadowed");
  assert.equal(f?.message, "rule 'B' is unreachable: the earlier 'A' matches whenever it does");
});

test("earlierRuleOf names no earlier rule for a finding of another code, or a place its file does not have", () => {
  const file = view(dmn([{ rules: [{ id: "Rule_0", when: ["1"], then: ["1"] }] }]));
  const finding = (over: Partial<DecisionFinding>): DecisionFinding => ({
    severity: "WARN",
    code: "rule-shadowed",
    message: "rule 'Rule_1' is unreachable: the earlier 'Rule_0' matches whenever it does",
    decisionAt: 0,
    ruleAt: 1,
    ...over,
  });
  assert.equal(earlierRuleOf(finding({ earlierAt: 0 }), file), "Rule_0");
  // the message is no source: an id may quote it
  assert.equal(earlierRuleOf(finding({}), file), undefined);
  assert.equal(earlierRuleOf(finding({ earlierAt: 5 }), file), undefined);
  assert.equal(earlierRuleOf(finding({ earlierAt: 0, decisionAt: 1 }), file), undefined);
  assert.equal(earlierRuleOf(finding({ code: "output-empty", earlierAt: 0 }), file), undefined);
});
