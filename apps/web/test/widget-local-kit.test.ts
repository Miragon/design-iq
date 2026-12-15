/**
 * designIQ local's one widget hands out the spec of each notation a designIQ
 * modeler opens (src/mcp-app/local-kit.ts), each behind import(): a spec's
 * module, and with it its engine, is evaluated the first time a model of
 * its notation loads. The table names exactly the notations the server's
 * open tools and records name (MODELER_NOTATIONS); the memo hands out one
 * spec per notation and forgets a failed one, so Try again loads it again.
 * DOM-free at import, so this suite loads it without a page; no loader runs
 * here but the fakes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MODELER_NOTATIONS } from "@designiq/mcp-kit/widgets";

import type { WidgetSpec } from "../src/mcp-app/core/widget.ts";
import { LOCAL_SPECS, localSpecs } from "../src/mcp-app/local-kit.ts";

test("the kit has a spec for every notation a designIQ modeler opens, in their order, and no other", () => {
  assert.deepEqual(Object.keys(LOCAL_SPECS), [...MODELER_NOTATIONS]);
  for (const load of Object.values(LOCAL_SPECS)) assert.equal(typeof load, "function");
});

const fakeSpec = (notation: string): WidgetSpec => ({ notation }) as unknown as WidgetSpec;

test("a notation's spec loads once: every later ask gets the same spec", async () => {
  const calls: string[] = [];
  const specs = localSpecs({
    bpmn: async () => {
      calls.push("bpmn");
      return fakeSpec("bpmn");
    },
  });
  const [a, b] = await Promise.all([specs("bpmn"), specs("bpmn")]);
  const c = await specs("bpmn");
  assert.equal(a, b);
  assert.equal(a, c);
  assert.deepEqual(calls, ["bpmn"]);
});

test("a spec that failed to load is asked again, so Try again loads its module once more", async () => {
  let attempt = 0;
  const specs = localSpecs({
    wardley: async () => {
      attempt++;
      if (attempt === 1) throw new Error("the renderer did not load");
      return fakeSpec("wardley");
    },
  });
  await assert.rejects(specs("wardley"), /the renderer did not load/);
  assert.equal((await specs("wardley")).notation, "wardley");
  assert.equal(attempt, 2);
});

test("a notation the kit has no spec for is a rejection naming it, never a spec of another notation", async () => {
  const specs = localSpecs({ bpmn: async () => fakeSpec("bpmn") });
  await assert.rejects(specs("markdown"), /No designIQ modeler opens markdown/);
});
