/**
 * simulateDecision — the server-side evaluation. Covers the two shapes that
 * matter in practice: a bare decision table whose variables are free (no
 * InputData modelled) and a chained DRD where one decision feeds the next.
 * Two cases pin how the engine's DRD evaluator reads a column (0.5.1, see engine.ts):
 * a column reads an untyped InputData as its own typeRef, and an unset column
 * is reported as null.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { messageText, plainValue } from "../engine.ts";
import { decisionVariables, freeVariablesOf, typeRefOfValue, valueOfText, variableOf } from "../model.ts";
import { simulateDecision } from "../simulate.ts";
import { ANY_INPUTS, FREIGABE, GESAMT, KENNUNGEN, PROVISION, PRUEFUNG, RABATT, VERSAND, view } from "./fixtures.ts";

test("free variables: a table without InputData still declares what it needs", () => {
  const variables = decisionVariables(view(RABATT));
  assert.deepEqual(
    variables.map((v) => [v.name, v.source, v.typeRef, v.usedBy]),
    [
      ["kundentyp", "free", "string", ["rabatt"]],
      ["bestellwert", "free", "number", ["rabatt"]],
    ],
  );
});

test("free variables: modelled InputData wins, a decision's own result is never an input", () => {
  const variables = decisionVariables(view(VERSAND));
  assert.deepEqual(
    variables.map((v) => [v.name, v.source, v.usedBy]),
    [
      ["land", "inputData", ["zone"]],
      ["gewicht", "inputData", ["porto"]],
    ],
    "`zone` is produced by a decision, so it is not an input",
  );
});

test("freeVariablesOf reads compound expressions from the FEEL engine's parse", () => {
  assert.deepEqual(freeVariablesOf("kundentyp"), ["kundentyp"]);
  assert.deepEqual(freeVariablesOf("bestellwert > 500"), ["bestellwert"]);
  assert.deepEqual(freeVariablesOf('"literal"'), []);
  assert.deepEqual(freeVariablesOf("sum([1,2])"), []);
  assert.deepEqual(freeVariablesOf("1 +"), [], "a syntax error yields no variables (analyze reports it)");
});

test("variableOf: only a PLAIN read is a variable a scenario can key on", () => {
  // the browser side (dmn-js simulator ↔ test case) crosses exactly here: the
  // simulator holds a column's computed value, a scenario holds a variable's
  assert.equal(variableOf("kundentyp"), "kundentyp");
  assert.equal(variableOf("  bestellwert  "), "bestellwert");
  assert.equal(variableOf("upper case(kundentyp)"), undefined, "a computed column is not a variable");
  assert.equal(variableOf("bestellwert > 500"), undefined);
  assert.equal(variableOf(""), undefined);
  // …and it agrees with what decisionVariables actually binds
  const names = decisionVariables(view(RABATT)).map((v) => v.name);
  assert.deepEqual(names, ["kundentyp", "bestellwert"]);
  assert.ok(names.every((n) => variableOf(n) === n));
});

test("simulate: FIRST picks the first match; rules are reported by id", () => {
  const decision = view(RABATT);

  const big = simulateDecision(decision, { kundentyp: "stamm", bestellwert: 500 });
  assert.deepEqual(big.order, ["rabatt"]);
  assert.deepEqual(big.decisions[0]?.matchedRules, ["Rule_stamm_gross", "Rule_stamm"], "both rules match …");
  assert.deepEqual(big.decisions[0]?.reportedRules, ["Rule_stamm_gross"], "… FIRST reports only the first");
  assert.equal(big.decisions[0]?.value, 10);
  assert.deepEqual(big.decisions[0]?.outputs, [{ rabatt: 10 }]);
  assert.deepEqual(big.decisions[0]?.inputs, { Kundentyp: "stamm", Bestellwert: 500 });

  const small = simulateDecision(decision, { kundentyp: "stamm", bestellwert: 20 });
  assert.deepEqual(small.decisions[0]?.matchedRules, ["Rule_stamm"]);
  assert.equal(small.decisions[0]?.value, 5);

  // no rule matches → an empty result, not an error
  const none = simulateDecision(decision, { kundentyp: "partner", bestellwert: 20 });
  assert.deepEqual(none.decisions[0]?.matchedRules, []);
  assert.equal(none.decisions[0]?.value, null);
});

test("simulate: a typo in the scenario is reported, never silently unmatched", () => {
  const result = simulateDecision(view(RABATT), { Kundentyp: "stamm", bestellwert: 500 });
  assert.deepEqual(result.unknownInputs, ["Kundentyp"], "casing matters — say so");
  assert.deepEqual(result.missingInputs, ["kundentyp"]);
  assert.deepEqual(result.decisions[0]?.matchedRules, [], "and the run itself matched nothing");
});

test("simulate: a DRD evaluates in dependency order and threads results downstream", () => {
  const decision = view(VERSAND);

  const inland = simulateDecision(decision, { land: "DE", gewicht: 1.2 });
  assert.deepEqual(inland.order, ["zone", "porto"]);
  assert.equal(inland.decisions[0]?.value, "inland");
  assert.deepEqual(inland.decisions[1]?.reportedRules, ["Rule_inland_leicht"]);
  assert.equal(inland.decisions[1]?.value, 4.9);

  const eu = simulateDecision(decision, { land: "AT", gewicht: 10 });
  assert.equal(eu.decisions[0]?.value, "eu", 'the "AT","CH" entry is a FEEL list of literals');
  assert.equal(eu.decisions[1]?.value, 14.9);

  // an unknown country: the upstream decision has no result, so the downstream
  // one matches nothing either — visible per decision, not one opaque null
  const unknown = simulateDecision(decision, { land: "US", gewicht: 1 });
  assert.equal(unknown.decisions[0]?.value, null);
  assert.deepEqual(unknown.decisions[1]?.matchedRules, []);
});

test("simulate: a UNIQUE violation is reported with the offending rules", () => {
  const overlapping = VERSAND.replace('<text>"AT","CH"</text>', "<text>-</text>");
  const result = simulateDecision(view(overlapping), { land: "DE", gewicht: 1 });
  const zone = result.decisions[0];
  assert.deepEqual(zone?.matchedRules, ["Rule_inland", "Rule_eu"]);
  assert.match(zone?.violation ?? "", /UNIQUE/);
  assert.match(zone?.violation ?? "", /2 rules matched/, "the engine's {placeholders} are filled in");
});

test("simulate: a column reads its value as its own typeRef, whatever the InputData declares", () => {
  const decision = view(FREIGABE);

  const express = simulateDecision(decision, { betrag: 20, express: true });
  assert.deepEqual(express.decisions[0]?.reportedRules, ["Rule_express"], "true is a boolean in a boolean column");
  assert.equal(express.decisions[0]?.value, "sofort");

  const big = simulateDecision(decision, { betrag: 750, express: false });
  assert.deepEqual(big.decisions[0]?.matchedRules, ["Rule_gross"], "750 is a number in a number column");
  assert.equal(big.decisions[0]?.value, "pruefen");

  // compared as strings, "viel" would pass `>= 500` and decide something
  const notANumber = simulateDecision(decision, { betrag: "viel", express: false });
  assert.deepEqual(notANumber.decisions[0]?.matchedRules, []);
  assert.equal(notANumber.decisions[0]?.value, null);
});

test("simulate: a column the scenario leaves unset is reported as null, not dropped", () => {
  const result = simulateDecision(view(RABATT), { kundentyp: "neu" });
  assert.deepEqual(result.decisions[0]?.inputs, { Kundentyp: "neu", Bestellwert: null });
  assert.match(JSON.stringify(result), /"Bestellwert":null/, "an agent sees the column in the JSON it gets");
  assert.deepEqual(result.decisions[0]?.reportedRules, ["Rule_neu"]);
});

// ── review M10: a variable whose type the model does not say ─────────────────

test("a free variable no column reads directly is untyped (Any), not a string", () => {
  assert.deepEqual(
    decisionVariables(view(PROVISION)).map((v) => [v.name, v.source, v.typeRef]),
    [["orderValue", "free", "Any"]],
    "the decision's own typeRef is its result's, not its input's",
  );
  assert.deepEqual(
    decisionVariables(view(GESAMT)).map((v) => [v.name, v.typeRef]),
    [
      ["amount", "Any"],
      ["quantity", "Any"],
    ],
    "the column's number is what amount * quantity yields",
  );
});

test("a literal expression computes with an untyped variable as the value it is given", () => {
  const decision = view(PROVISION);
  assert.equal(simulateDecision(decision, { orderValue: 100 }).decisions[0]?.value, 10);
  assert.equal(simulateDecision(decision, { orderValue: valueOfText("100") }).decisions[0]?.value, 10, "a form's 100");
  assert.equal(simulateDecision(decision, { orderValue: "100" }).decisions[0]?.value, null, "a string has no product");
  assert.equal(simulateDecision(decision, { orderValue: "viel" }).decisions[0]?.value, null, "no number, no product");
});

test("a column computing from free variables (amount * quantity) matches on the product", () => {
  const big = simulateDecision(view(GESAMT), { amount: 100, quantity: 20 });
  assert.deepEqual(big.decisions[0]?.reportedRules, ["Rule_gross"]);
  assert.equal(big.decisions[0]?.value, "gross");
  assert.deepEqual(big.decisions[0]?.inputs, { Total: 2000 });
  const small = simulateDecision(view(GESAMT), { amount: valueOfText("4.5"), quantity: valueOfText("2") });
  assert.equal(small.decisions[0]?.value, "klein");
});

test("modelled InputData of type Any, or of none, is read as the value it is given", () => {
  const decision = view(ANY_INPUTS);
  assert.equal(simulateDecision(decision, { preis: 2.5, menge: 4, express: false }).decisions[0]?.value, 10);
  const form = { preis: valueOfText("2.5"), menge: valueOfText("4"), express: valueOfText("true") };
  assert.equal(simulateDecision(decision, form).decisions[0]?.value, 15);
});

test("typeRefOfValue: a number and a boolean are one; a string is a string, one that spells a number too", () => {
  assert.equal(typeRefOfValue(3), "number");
  assert.equal(typeRefOfValue(false), "boolean");
  for (const text of ["100", "01067", " -4.5 ", "1e3", "true", "stamm", ""])
    assert.equal(typeRefOfValue(text), "string", text);
  assert.equal(typeRefOfValue(null), "string");
});

// ── a string that spells a number is a string (the review of M10) ─────────────

const IDENTIFIERS = { plz: "01067", postleitzahl: "01067", kundennummer: "004711", postalCode: "80331" };

test("a postal code or a customer number stays the string a scenario gives", () => {
  const decision = view(KENNUNGEN);
  assert.deepEqual(
    decisionVariables(decision).map((v) => [v.name, v.source, v.typeRef]),
    [
      ["plz", "inputData", "string"],
      ["postleitzahl", "free", "Any"],
      ["kundennummer", "free", "Any"],
      ["postalCode", "free", "Any"],
    ],
    "an InputData of type Any takes the type of the string column that reads it",
  );
  const result = simulateDecision(decision, IDENTIFIERS);
  assert.deepEqual(
    result.decisions.map((d) => [d.id, d.value]),
    [
      ["ort", "Dresden"],
      ["leitregion", "Ost"],
      ["kennung", "Kundennummer 004711"],
      ["zone", "south"],
    ],
  );
  assert.deepEqual(result.decisions[0]?.inputs, { PLZ: "01067" }, "the column saw the leading zero");
  // a number stays a number where nothing types it: starts with() reads no number
  assert.equal(simulateDecision(decision, { postalCode: 80331 }).decisions.at(-1)?.value, "north");
});

test("valueOfText: a form's text as a number, a boolean or the string it spells", () => {
  for (const [text, value] of [
    ["100", 100],
    [" -4.5 ", -4.5],
    ["0.25", 0.25],
    ["0", 0],
    ["true", true],
    ["false", false],
    ['"80331"', "80331"],
    ['""', ""],
    ["01067", "01067"],
    ["004711", "004711"],
    ["1e3", "1e3"],
    [".5", ".5"],
    ["+2", "+2"],
    ["12345678901234567890", "12345678901234567890"],
    ["stamm", "stamm"],
    ["", ""],
  ] as const)
    assert.equal(valueOfText(text), value, text);
  // the form's text for KENNUNGEN: a quoted postal code is the string
  const zone = simulateDecision(view(KENNUNGEN), { postalCode: valueOfText('"80331"') });
  assert.equal(zone.decisions.at(-1)?.value, "south");
});

// ── plain data keeps the digits a number has beyond binary noise ───────────────

test("plainValue strips binary noise, never a digit a number has", () => {
  assert.equal(plainValue(0.1 + 0.2), 0.3);
  assert.equal(plainValue(4.35 * 100), 435);
  for (const value of [1234567.123456789, 12345678901234.56, 0.1234567890123456, 123456789012.3456, 2.675])
    assert.equal(plainValue(value), value, String(value));
  const echo = simulateDecision(view(RABATT), { kundentyp: "stamm", bestellwert: 1234567.123456789 });
  assert.deepEqual(echo.decisions[0]?.inputs, { Kundentyp: "stamm", Bestellwert: 1234567.123456789 });
  const literal = PROVISION.replace("orderValue * 0.1", "12345678901234.56");
  assert.equal(simulateDecision(view(literal), {}).decisions[0]?.value, 12345678901234.56);
});

test("a string variable compared in an expression stays a string", () => {
  const xml = PROVISION.replace("orderValue * 0.1", 'if kundentyp = "stamm" then 10 else 0');
  assert.equal(simulateDecision(view(xml), { kundentyp: "stamm" }).decisions[0]?.value, 10);
  assert.equal(simulateDecision(view(xml), { kundentyp: "neu" }).decisions[0]?.value, 0);
});

// ── review L23: PRIORITY over allowed values that hold a comma ───────────────

test("PRIORITY ranks by the allowed values as FEEL lists them, a comma in a string included", () => {
  const result = simulateDecision(view(PRUEFUNG), { score: 80 });
  assert.deepEqual(result.decisions[0]?.matchedRules, ["Rule_approve", "Rule_reject"]);
  assert.deepEqual(result.decisions[0]?.reportedRules, ["Rule_reject"], "'reject, block' ranks first");
  assert.equal(result.decisions[0]?.value, "reject, block");
});

test("messageText: unclosed braces stay as they are, in linear time", () => {
  const unclosed = "{".repeat(100_000);
  assert.equal(messageText({ template: unclosed, replacements: {} }), unclosed);
  assert.equal(messageText({ template: "{count} rules", replacements: { count: "2" } }), "2 rules");
});
