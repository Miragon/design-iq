/**
 * A form field holds text: the SPA's Checks panel (lib/decision-view.ts
 * scenarioValue) and the MCP-App widget's captured case (checks-view.ts
 * typedValue) say what value it states. A type the model declares says it;
 * where the model declares none (dmn-js gives every new InputData "Any"),
 * the text does, since the server reads a string as a string, a string
 * that spells a number included (the review of M10): `100` is a number,
 * `01067` and `"80331"` are strings.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { scenarioValue } from "../src/lib/decision-view.ts";
import { typedScenario, typedValue } from "../src/mcp-app/core/checks-view.ts";
import type { ScenarioInput } from "../src/mcp-app/core/engine.ts";

test("the panel: an untyped variable's text is a number, a boolean or the string it spells", () => {
  for (const typeRef of ["Any", "any", ""]) {
    assert.equal(scenarioValue("100", typeRef), 100, typeRef);
    assert.equal(scenarioValue("true", typeRef), true, typeRef);
    assert.equal(scenarioValue("01067", typeRef), "01067", typeRef);
    assert.equal(scenarioValue('"80331"', typeRef), "80331", typeRef);
    assert.equal(scenarioValue("stamm", typeRef), "stamm", typeRef);
  }
  assert.equal(scenarioValue("", "Any"), undefined, "an empty field leaves the variable unset");
});

test("the panel: a typed variable's text is read as its type, as before", () => {
  assert.equal(scenarioValue("100", "number"), 100);
  assert.equal(scenarioValue("viel", "number"), "viel");
  assert.equal(scenarioValue("false", "boolean"), false);
  assert.equal(scenarioValue("01067", "string"), "01067");
  assert.equal(scenarioValue('"80331"', "string"), '"80331"', "a string variable takes the text as typed");
});

test("the widget: a captured case states an untyped column's text as what it spells", () => {
  const inputs: ScenarioInput[] = [
    { id: "a", label: "Order value", expression: "orderValue", variable: "orderValue", typeRef: "", options: [] },
    { id: "b", label: "PLZ", expression: "plz", variable: "plz", typeRef: "Any", options: [] },
    { id: "c", label: "Express", expression: "express", variable: "express", typeRef: "", options: [] },
  ];
  assert.deepEqual(typedScenario(inputs, { orderValue: "100", plz: "01067", express: "true" }), {
    orderValue: 100,
    plz: "01067",
    express: true,
  });
  assert.equal(typedValue('"80331"', "Any"), "80331");
  assert.equal(typedValue("42", "string"), "42", "a string column keeps the text");
});
