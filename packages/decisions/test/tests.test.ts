/**
 * The sidecar test suite: parsing, running, rule coverage, and the
 * golden-master path (a case without `expect` records what the model does).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  mainDecisionOf,
  parseTestSuite,
  recordExpectations,
  runDecisionTests,
  serializeTestSuite,
  testsPathFor,
  updateTestSuiteText,
} from "../tests.ts";
import { FRISTEN, KENNUNGEN, RABATT, VERSAND, view } from "./fixtures.ts";

const SUITE = `decision: rabatt
cases:
  - name: Stammkunde ab 500 EUR
    given: { kundentyp: stamm, bestellwert: 500 }
    expect:
      value: 10
      rules: [Rule_stamm_gross]
  - name: Stammkunde darunter
    given: { kundentyp: stamm, bestellwert: 100 }
    expect: { value: 5 }
  - name: Unbekannter Kundentyp trifft nichts
    given: { kundentyp: partner, bestellwert: 10 }
    expect: { value: null, rules: [] }
`;

test("the sidecar path is the model path with .tests.yaml", () => {
  assert.equal(testsPathFor("processes/rabatt.dmn"), "processes/rabatt.tests.yaml");
  assert.equal(testsPathFor("a/b/Preis.DMN"), "a/b/Preis.tests.yaml");
});

test("a green suite: every case passes and every rule is covered", () => {
  const outcome = runDecisionTests(view(RABATT), parseTestSuite(SUITE));
  assert.equal(outcome.ok, true);
  assert.equal(outcome.passed, 3);
  assert.equal(outcome.failed, 0);
  assert.deepEqual(
    outcome.coverage.map((c) => [c.rule, c.matchedBy.length, c.decidedBy.length]),
    [
      ["Rule_stamm_gross", 1, 1],
      ["Rule_stamm", 2, 1],
      ["Rule_neu", 0, 0],
    ],
    "Rule_stamm matches twice under FIRST but only decides once",
  );
  assert.deepEqual(outcome.uncoveredRules, ["rabatt/Rule_neu"], "no case exercises the new-customer rule");
});

test("a wrong expectation fails with both sides in the message", () => {
  const outcome = runDecisionTests(view(RABATT), parseTestSuite(SUITE.replace("value: 10", "value: 15")));
  assert.equal(outcome.ok, false);
  assert.equal(outcome.failed, 1);
  const failed = outcome.cases.find((c) => c.status === "fail");
  assert.deepEqual(failed?.failures, ["decision 'rabatt': expected 15, got 10"]);
  assert.equal(failed?.actual.value, 10, "the actual value rides along for the fix");
});

test("a rule expectation catches a right answer for the wrong reason", () => {
  // same result (10), but produced by a different rule → the test must fail
  const suite = parseTestSuite(`
cases:
  - name: Rabatt kommt aus der Stammkundenregel
    given: { kundentyp: stamm, bestellwert: 500 }
    expect: { rules: [Rule_stamm] }
`);
  const outcome = runDecisionTests(view(RABATT), suite);
  assert.equal(outcome.failed, 1);
  assert.match(outcome.cases[0]?.failures[0] ?? "", /expected rule\(s\) Rule_stamm, got Rule_stamm_gross/);
});

test("a typo in `given` fails the case instead of silently matching nothing", () => {
  const outcome = runDecisionTests(
    view(RABATT),
    parseTestSuite(`cases:\n  - name: Tippfehler\n    given: { Kundentyp: stamm }\n    expect: { value: 5 }\n`),
  );
  assert.equal(outcome.failed, 1);
  assert.match(outcome.cases[0]?.failures[0] ?? "", /'Kundentyp' is not an input/);
  assert.deepEqual(outcome.cases[0]?.missingInputs, ["kundentyp", "bestellwert"]);
});

test("golden master: a case without `expect` is pending, and can be frozen", () => {
  const suite = parseTestSuite(`cases:\n  - name: Neukunde\n    given: { kundentyp: neu, bestellwert: 20 }\n`);
  const outcome = runDecisionTests(view(RABATT), suite);
  assert.equal(outcome.pending, 1);
  assert.equal(outcome.ok, true, "a pending case does not fail the suite");
  assert.equal(outcome.cases[0]?.actual.value, 0);

  const recorded = recordExpectations(suite, outcome);
  assert.deepEqual(recorded.cases[0]?.expect, { value: 0, rules: ["Rule_neu"] });
  // …and the frozen suite passes for real
  const second = runDecisionTests(view(RABATT), recorded);
  assert.equal(second.passed, 1);
  assert.equal(second.pending, 0);
  assert.match(serializeTestSuite(recorded), /name: Neukunde/);
});

test("golden master: two cases named the same are frozen to THEIR OWN result", () => {
  // the widget's capture form takes a free-text name — nothing stops a repeat,
  // and matching by name would give both cases the last one's expectation
  const suite = parseTestSuite(
    `cases:\n` +
      `  - name: Fall\n    given: { kundentyp: neu, bestellwert: 20 }\n` +
      `  - name: Fall\n    given: { kundentyp: stamm, bestellwert: 900 }\n`,
  );
  const recorded = recordExpectations(suite, runDecisionTests(view(RABATT), suite));
  assert.deepEqual(recorded.cases[0]?.expect, { value: 0, rules: ["Rule_neu"] });
  assert.deepEqual(recorded.cases[1]?.expect, { value: 10, rules: ["Rule_stamm_gross"] });
  assert.equal(runDecisionTests(view(RABATT), recorded).failed, 0);
  // …and no case borrows another's array, which YAML would emit as an anchor
  assert.doesNotMatch(serializeTestSuite(recorded), /[&*]a\d/);
});

test("DRD: expectations per decision, and the main decision is the leaf", () => {
  const decision = view(VERSAND);
  assert.equal(mainDecisionOf(decision), "porto");

  const outcome = runDecisionTests(
    decision,
    parseTestSuite(`
cases:
  - name: Inlandspaket unter 2 kg
    given: { land: DE, gewicht: 1.2 }
    expect:
      value: 4.90
      decisions:
        zone: { value: inland, rules: [Rule_inland] }
  - name: EU-Paket
    given: { land: AT, gewicht: 5 }
    expect: { value: 14.90 }
`),
  );
  assert.equal(outcome.decision, "porto");
  assert.equal(outcome.ok, true, JSON.stringify(outcome.cases.flatMap((c) => c.failures)));
  // the heavy-parcel rule MATCHES in case 1 (its weight column is "-") but
  // FIRST never reports it — a gap a matched-based metric would have hidden
  assert.deepEqual(outcome.uncoveredRules, ["porto/Rule_inland_schwer"]);
  const schwer = outcome.coverage.find((c) => c.rule === "Rule_inland_schwer");
  assert.deepEqual([schwer?.matchedBy.length, schwer?.decidedBy.length], [1, 0]);
});

test("a malformed sidecar throws instead of reporting an empty green suite", () => {
  assert.throws(() => parseTestSuite("cases: not-a-list", "rabatt.tests.yaml"), /'cases' must be a list/);
  assert.throws(() => parseTestSuite("- a\n- b", "x.yaml"), /expected a mapping with a 'cases' list/);
  assert.throws(() => parseTestSuite("cases:\n  - name: x\n    given: [1,2]\n"), /'given' must be a mapping/);
  assert.throws(() => parseTestSuite("cases:\n  - name: x\n    given: { a: [1] }\n"), /given\.a must be a string/);
  assert.throws(() => parseTestSuite("cases:\n  - name: x\n    expect: 5\n"), /'expect' must be a mapping/);
  assert.throws(() => parseTestSuite("a: [unclosed", "x.yaml"), /not valid YAML/);
  assert.deepEqual(parseTestSuite("").cases, [], "an empty file is an empty suite, not an error");
});

// ── review M14: a result that is a FEEL date, time or duration ───────────────

const FRIST_CASES = ["datum", "zeit", "zeitpunkt", "dauer", "kontext", "betrag"];

test("golden master: a recorded date, time, duration or context passes the next run", () => {
  const decision = view(FRISTEN);
  const suite = { cases: FRIST_CASES.map((art) => ({ name: art, given: { art } })) };
  const recorded = serializeTestSuite(recordExpectations(suite, runDecisionTests(decision, suite)));
  const again = runDecisionTests(decision, parseTestSuite(recorded));
  assert.deepEqual(
    again.cases.map((c) => [c.name, c.status, c.failures]),
    FRIST_CASES.map((art) => [art, "pass", []]),
    recorded,
  );
  assert.deepEqual(
    again.cases.map((c) => c.actual.value),
    [
      "2024-03-01",
      "10:15:00",
      "2024-03-01T10:15:00@Europe/Berlin",
      "P1DT2H",
      { ab: "2024-03-01", fristen: ["P14D", "P1M"] },
      0.3,
    ],
    "a result is plain data: a temporal its ISO text, a number without binary noise",
  );
  assert.match(recorded, /value: 0\.3\n/, "0.1 + 0.2 is recorded as FEEL's 0.3");
});

test("a hand-written expectation of a date is the date as YAML writes it", () => {
  const suite = parseTestSuite(`cases:
  - name: Datum
    given: { art: datum }
    expect: { value: 2024-03-01 }
  - name: Falsches Datum
    given: { art: datum }
    expect: { value: "2024-03-02" }
  - name: Dauer
    given: { art: dauer }
    expect: { value: P1DT2H }
`);
  const outcome = runDecisionTests(view(FRISTEN), suite);
  assert.deepEqual(
    outcome.cases.map((c) => [c.name, c.status, c.failures]),
    [
      ["Datum", "pass", []],
      ["Falsches Datum", "fail", [`decision 'frist': expected "2024-03-02", got "2024-03-01"`]],
      ["Dauer", "pass", []],
    ],
  );
});

// ── a quoted number in a case is the string it spells (the review of M10) ─────

test("a case's quoted postal or customer number is a string: it passes as the model reads it", () => {
  const suite = parseTestSuite(`cases:
  - name: Dresden
    given: { plz: "01067", postleitzahl: "01067", kundennummer: "004711", postalCode: "80331" }
    expect:
      decisions:
        ort: { value: Dresden }
        leitregion: { value: Ost }
        kennung: { value: Kundennummer 004711 }
        zone: { value: south }
`);
  const outcome = runDecisionTests(view(KENNUNGEN), suite);
  assert.deepEqual(
    outcome.cases.map((c) => [c.name, c.status, c.failures]),
    [["Dresden", "pass", []]],
  );
});

// ── finding 13: a save keeps the sidecar's own text ──────────────────────────

const COMMENTED = `# Rabatt-Tests, mit dem Fachbereich abgestimmt
decision: rabatt
cases:
  - name: Stammkunde ab 500 EUR
    given: { kundentyp: stamm, bestellwert: 500 } # die Grenze
    expect:
      value: 10
      rules: [Rule_stamm_gross]

  # kleine Bestellungen
  - name: Stammkunde darunter
    given: { kundentyp: stamm, bestellwert: 100 }
    expect: { value: 5 }

  - name: Unbekannter Kundentyp trifft nichts
    given: { kundentyp: partner, bestellwert: 10 }
    expect: { value: null, rules: [] }
# Ende
`;

test("updateTestSuiteText: the same suite writes the same text, comments, flow style and blank lines included", () => {
  assert.equal(updateTestSuiteText(COMMENTED, parseTestSuite(COMMENTED)), COMMENTED);
});

test("updateTestSuiteText: a changed case changes its own lines only and keeps the comment above it", () => {
  const suite = parseTestSuite(COMMENTED);
  suite.cases[1] = { ...suite.cases[1]!, given: { kundentyp: "stamm", bestellwert: 99 } };
  const out = updateTestSuiteText(COMMENTED, suite);
  assert.equal(out, COMMENTED.replace("bestellwert: 100 }", "bestellwert: 99 }"));
  assert.deepEqual(parseTestSuite(out).cases[1]?.given, { kundentyp: "stamm", bestellwert: 99 });
});

test("updateTestSuiteText: a case left out goes with its comment, a new one comes in the file's style", () => {
  const suite = parseTestSuite(COMMENTED);
  const out = updateTestSuiteText(COMMENTED, {
    ...suite,
    cases: [suite.cases[0]!, suite.cases[2]!, { name: "Neukunde", given: { kundentyp: "neu", bestellwert: 20 } }],
  });
  assert.doesNotMatch(out, /kleine Bestellungen|Stammkunde darunter/);
  assert.ok(out.startsWith(COMMENTED.slice(0, COMMENTED.indexOf("\n\n  # kleine"))), out);
  assert.match(out, /\n\n {2}- name: Neukunde\n {4}given: \{ kundentyp: neu, bestellwert: 20 \}\n# Ende\n$/);
  assert.deepEqual(
    parseTestSuite(out).cases.map((c) => c.name),
    ["Stammkunde ab 500 EUR", "Unbekannter Kundentyp trifft nichts", "Neukunde"],
  );
});

test("updateTestSuiteText: cases move with their comments; a file without a final newline gets one between cases", () => {
  const suite = parseTestSuite(COMMENTED);
  const moved = updateTestSuiteText(COMMENTED, { ...suite, cases: [suite.cases[1]!, suite.cases[0]!] });
  assert.match(moved, /cases:\n {2}# kleine Bestellungen\n {2}- name: Stammkunde darunter\n/);
  assert.match(moved, /expect: \{ value: 5 \}\n\n {2}- name: Stammkunde ab 500 EUR\n/);
  assert.deepEqual(
    parseTestSuite(moved).cases.map((c) => c.name),
    ["Stammkunde darunter", "Stammkunde ab 500 EUR"],
  );
  const bare = "cases:\n  - name: A\n    given: { kundentyp: neu }";
  const added = updateTestSuiteText(bare, {
    cases: [...parseTestSuite(bare).cases, { name: "B", given: { kundentyp: "stamm" } }],
  });
  assert.deepEqual(
    parseTestSuite(added).cases.map((c) => c.name),
    ["A", "B"],
  );
});

test("updateTestSuiteText: a new decision key or a flow list is written from the document, comments kept; a broken file anew", () => {
  const suite = parseTestSuite(COMMENTED);
  const retargeted = updateTestSuiteText(COMMENTED, { ...suite, decision: "rabatt2" });
  assert.match(retargeted, /^# Rabatt-Tests, mit dem Fachbereich abgestimmt$/m);
  assert.match(retargeted, /^ {2}# kleine Bestellungen$/m);
  assert.equal(parseTestSuite(retargeted).decision, "rabatt2");
  const flow = "# kurz\ncases: [{ name: A, given: { kundentyp: neu } }]\n";
  const fromFlow = updateTestSuiteText(flow, { cases: [{ name: "A", given: { kundentyp: "stamm" } }] });
  assert.match(fromFlow, /^# kurz$/m);
  assert.deepEqual(parseTestSuite(fromFlow).cases[0]?.given, { kundentyp: "stamm" });
  const broken = updateTestSuiteText("cases: not-a-list", { cases: [{ name: "A", given: { kundentyp: "neu" } }] });
  assert.equal(broken, serializeTestSuite({ cases: [{ name: "A", given: { kundentyp: "neu" } }] }));
});

// ── the review of finding 13: every text is read back before it is written ────

test("updateTestSuiteText: a save that leaves no case writes `cases: []`, the head kept and the first case's comment gone", () => {
  const raw =
    "# reviewed\ndecision: rabatt\ncases:\n  # the regular customer\n  - name: Stammkunde\n    given: { kundentyp: stamm }\n";
  const out = updateTestSuiteText(raw, { decision: "rabatt", cases: [] });
  assert.equal(out, "# reviewed\ndecision: rabatt\ncases: []\n");
  assert.deepEqual(parseTestSuite(out), { decision: "rabatt", cases: [] });
  assert.deepEqual(parseTestSuite(updateTestSuiteText(COMMENTED, { decision: "rabatt", cases: [] })).cases, []);
});

test("updateTestSuiteText: a file with an anchor and its alias reads as the suite after any save", () => {
  const raw = "cases:\n  - name: a\n    given: &base { kundentyp: stamm }\n  - name: b\n    given: *base\n";
  const suite = parseTestSuite(raw);
  assert.equal(updateTestSuiteText(raw, suite), raw, "an unchanged save leaves the text alone");
  for (const next of [
    // the anchored case goes: the alias must not stay behind unresolved
    { cases: [suite.cases[1]!] },
    // the anchored case changes: the case that aliased it keeps its values
    { cases: [{ ...suite.cases[0]!, given: { kundentyp: "neu" } }, suite.cases[1]!] },
    // the aliasing case changes
    { cases: [suite.cases[0]!, { ...suite.cases[1]!, expect: { value: 10 } }] },
  ]) {
    const out = updateTestSuiteText(raw, next);
    assert.deepEqual(parseTestSuite(out), next, out);
    assert.match(out, /given: \{ kundentyp: (stamm|neu) \}\n/, "the flow style stays");
  }
});

test("updateTestSuiteText: the first case's comments are its own, they go and move with it", () => {
  const raw =
    "# head\ncases:\n  # c1 about one\n  - name: one\n    given: { x: 1 }\n\n" +
    "  # c2 about two\n  - name: two\n    given: { x: 2 }\n\n  # c3 about three\n  - name: three\n    given: { x: 3 }\n";
  const [one, two, three] = parseTestSuite(raw).cases;
  assert.equal(
    updateTestSuiteText(raw, { cases: [two!, three!] }),
    "# head\ncases:\n  # c2 about two\n  - name: two\n    given: { x: 2 }\n\n  # c3 about three\n  - name: three\n    given: { x: 3 }\n",
  );
  assert.equal(
    updateTestSuiteText(raw, { cases: [three!, one!, two!] }),
    "# head\ncases:\n  # c3 about three\n  - name: three\n    given: { x: 3 }\n\n  # c1 about one\n  - name: one\n    given: { x: 1 }\n\n" +
      "  # c2 about two\n  - name: two\n    given: { x: 2 }\n",
  );
  // a comment of the file above its cases, not indented like them, stays the file's
  const ruled =
    "cases:\n# ---- the cases\n  # c1\n  - name: one\n    given: { x: 1 }\n  - name: two\n    given: { x: 2 }\n";
  assert.equal(
    updateTestSuiteText(ruled, { cases: [parseTestSuite(ruled).cases[1]!] }),
    "cases:\n# ---- the cases\n  - name: two\n    given: { x: 2 }\n",
  );
});

test("updateTestSuiteText: a case the file names by its place gets its name written when it moves", () => {
  const raw = "cases:\n  - given: { x: 1 }\n  - given: { x: 2 }\n";
  const suite = parseTestSuite(raw);
  assert.deepEqual(
    suite.cases.map((c) => c.name),
    ["case 1", "case 2"],
  );
  assert.equal(updateTestSuiteText(raw, suite), raw);
  const out = updateTestSuiteText(raw, { cases: [suite.cases[1]!] });
  assert.equal(out, "cases:\n  - name: case 2\n    given: { x: 2 }\n");
  assert.deepEqual(parseTestSuite(out).cases, [suite.cases[1]]);
});

test("updateTestSuiteText: every choice and order of the stored cases reads back as the suite", () => {
  const all = parseTestSuite(COMMENTED).cases;
  const orders = (left: number[]): number[][] =>
    left.length === 0 ? [[]] : [[], ...left.flatMap((i) => orders(left.filter((j) => j !== i)).map((o) => [i, ...o]))];
  const seen = new Set<string>();
  for (const order of orders([0, 1, 2])) {
    const key = order.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const suite = { decision: "rabatt", cases: order.map((i) => all[i]!) };
    const out = updateTestSuiteText(COMMENTED, suite);
    assert.deepEqual(parseTestSuite(out), suite, `${key}:\n${out}`);
    if (order.length > 0) assert.match(out, /^# Rabatt-Tests, mit dem Fachbereich abgestimmt\n/, key);
  }
  assert.equal(seen.size, 16);
});
