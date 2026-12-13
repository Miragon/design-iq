/**
 * What a designIQ modeler calls the model each engine shows
 * (src/mcp-app/specs/nouns.ts): one table, read by the specs and, in
 * designIQ local's one widget, by the lifecycle's "Loading <noun>…" before the
 * incoming model's spec is evaluated. bpmn keeps "model" (today's strings),
 * dmn says "decision", a Miragon notation its descriptor's singular noun.
 * DOM-free, so this suite imports it without a page.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MODELER_NOTATIONS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

import { WIDGET_NOUN } from "../src/mcp-app/specs/nouns.ts";

test("every notation a designIQ modeler opens has its noun, and no other", () => {
  assert.deepEqual(Object.keys(WIDGET_NOUN).sort(), [...MODELER_NOTATIONS].sort());
});

test("bpmn keeps 'model', dmn says 'decision', a Miragon notation its descriptor's noun", () => {
  assert.equal(WIDGET_NOUN.bpmn, "model");
  assert.equal(WIDGET_NOUN.dmn, "decision");
  for (const id of MODELER_NOTATIONS.filter((n) => n !== "bpmn" && n !== "dmn")) {
    assert.equal(WIDGET_NOUN[id], byId(id)!.noun.singular, id);
  }
  assert.equal(WIDGET_NOUN.wardley, "Wardley Map");
  assert.equal(WIDGET_NOUN["event-storming"], "Event Storming board");
});
