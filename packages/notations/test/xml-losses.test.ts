/**
 * xmlLosses lives here, text only, so a host without a DOM (an editing
 * engine, a stdio server) checks a write as the canvases check an export.
 * live-client re-exports it for the XML adapters; its lossy-import test is
 * the full suite, this one holds the home and a DMN write.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { xmlLosses } from "../xml-losses.ts";

const DMN = (body: string, di: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="D" name="D" namespace="x">
${body}
  <dmndi:DMNDI><dmndi:DMNDiagram id="Diagram">${di}</dmndi:DMNDiagram></dmndi:DMNDI>
</definitions>`;

const SOURCE = '<knowledgeSource id="Source_policy" name="Policy" />';
const DECISION =
  '<decision id="limit" name="Limit"><literalExpression id="L"><text>1</text></literalExpression></decision>';
const shape = (id: string, ref: string): string =>
  `<dmndi:DMNShape id="${id}" dmnElementRef="${ref}"><dc:Bounds height="80" width="180" x="0" y="0" /></dmndi:DMNShape>`;

test("a DMN write that keeps every element and shape loses nothing: order and a dropped comment are no loss", () => {
  const text = DMN(`<!-- a note -->${SOURCE}${DECISION}`, shape("S1", "limit") + shape("S2", "Source_policy"));
  const written = DMN(`${DECISION}\n${SOURCE}`, shape("S2", "Source_policy") + shape("S1", "limit"));
  assert.deepEqual(xmlLosses(text, written), []);
});

test("a DMN write that drops an element or a shape names each loss", () => {
  const text = DMN(SOURCE + DECISION, shape("S1", "limit") + shape("S2", "Source_policy"));
  assert.deepEqual(xmlLosses(text, DMN(DECISION, shape("S1", "limit"))), [
    "'Source_policy'",
    "the shape of 'Source_policy'",
  ]);
  assert.deepEqual(xmlLosses(text, DMN(SOURCE + DECISION, shape("S1", "limit"))), ["the shape of 'Source_policy'"]);
});
