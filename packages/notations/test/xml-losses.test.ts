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

/** an element without an id: its tag and the type it names instead (`xsi:type`), if any */
interface Unnamed {
  readonly tag: string;
  readonly type?: string;
}

/** the element an XSD type stands for, as xml-losses.ts reads it: `bpmn:tFormalExpression` is `formalExpression` */
const typeElement = (type: string): string => {
  const local = type.slice(type.indexOf(":") + 1).replace(/^t(?=[A-Z])/, "");
  return local.charAt(0).toLowerCase() + local.slice(1);
};

/** the names an element matches by: its local name, and the element its type stands for */
const kindsOf = (e: Unnamed): string[] => {
  const local = e.tag.slice(e.tag.indexOf(":") + 1);
  const typed = e.type === undefined ? undefined : typeElement(e.type);
  return typed === undefined || typed === local ? [local] : [local, typed];
};

/** the pairing xmlLosses had before it ran in linear time, kept as the reference: each element searched every candidate */
function referenceLost(before: readonly Unnamed[], after: readonly Unnamed[]): string[] {
  const byKind = new Map<string, Unnamed[]>();
  for (const e of after) for (const kind of kindsOf(e)) byKind.set(kind, [...(byKind.get(kind) ?? []), e]);
  for (const candidates of byKind.values()) candidates.sort((a, b) => kindsOf(a).length - kindsOf(b).length);
  const used = new Set<Unnamed>();
  const lost: Unnamed[] = [];
  for (const e of [...before].sort((a, b) => kindsOf(a).length - kindsOf(b).length)) {
    const match = kindsOf(e)
      .flatMap((kind) => byKind.get(kind) ?? [])
      .find((candidate) => !used.has(candidate));
    if (match) used.add(match);
    else lost.push(e);
  }
  return [...new Set(lost.map((e) => e.tag))].map((tag) => `a ${tag}`);
}

const xmlOf = (elements: readonly Unnamed[]): string =>
  `<definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${elements
    .map((e) => `<${e.tag}${e.type === undefined ? "" : ` xsi:type="${e.type}"`}>x</${e.tag}>`)
    .join("")}</definitions>`;

test("elements without an id pair as they did before the pairing ran in linear time: random texts", () => {
  const pool: Unnamed[] = [
    { tag: "text" },
    { tag: "description" },
    { tag: "formalExpression" },
    { tag: "expression", type: "tFormalExpression" },
    { tag: "conditionExpression", type: "bpmn:tFormalExpression" },
    { tag: "laneSet" },
    { tag: "childLaneSet", type: "tLaneSet" },
    { tag: "childLaneSet" },
    { tag: "bpmn:laneSet" },
    { tag: "documentation", type: "tDocumentation" },
  ];
  let seed = 23;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  // a copy per draw: the pairing tells two elements apart by identity
  const draw = (): Unnamed[] => Array.from({ length: next(12) }, () => ({ ...pool[next(pool.length)]! }));
  for (let i = 0; i < 5_000; i++) {
    const before = draw();
    const after = draw();
    assert.deepEqual(xmlLosses(xmlOf(before), xmlOf(after)), referenceLost(before, after), `case ${i}`);
  }
});
