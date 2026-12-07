/**
 * xmlLosses is @designiq/notations' own (text only, no DOM, so an editing
 * engine without a canvas checks a write as the canvases check an export);
 * live-client re-exports it for its XML adapters and the widget's engines,
 * so `@designiq/live-client/xml-losses` keeps answering as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { xmlLosses as home } from "@designiq/notations/xml-losses";

import { xmlLosses } from "../src/xml-losses.ts";

test("live-client's xmlLosses is the one of @designiq/notations", () => {
  assert.equal(xmlLosses, home);
});
