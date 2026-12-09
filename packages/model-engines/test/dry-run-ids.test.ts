/**
 * An id a dry run answered (docs/local-designiq-phase-2.md, 3.4): a dry run saves
 * nothing, so an id it created names nothing in the file. A reference to one is
 * refused `not-found` like any other, and the refusal says in a short clause that
 * ids a dry run answered were never saved, in every registered engine (kit/address.ts)
 * and in BPMN's words (bpmn/edit.ts), for a reference of the shape the engine gives
 * a new element. An ordinary typo, one character off an id the file has, gets the
 * candidates without that clause.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { RefContext } from "@designiq/content-core";
import { byId } from "@designiq/notations";
import { templateFor } from "@designiq/notations/templates";
import { BpmnError } from "@miragon/bpmn-cli";

import { engineError } from "../src/bpmn/edit.ts";
import { EngineRefusal } from "../src/core/contract.ts";
import { ENGINES } from "../src/engines.ts";

const CLAUSE = "ids a dry run answered were never saved";

const WORDS = { outline: "get_outline", edit: "edit_model", operations: "describe_operations", layout: "layout_model" };

/** the models a board's model node may name */
const REFS: RefContext = {
  models: [
    { path: "processes/order-to-cash.bpmn", notation: "bpmn", id: "order-to-cash" },
    { path: "processes/credit-limit-check.dmn", notation: "dmn", id: "credit-limit-check" },
  ],
  modelsFolder: "processes",
};

/** the refusal an engine throws for `ops` on `text` */
async function refusal(notation: string, text: string, ops: readonly unknown[]): Promise<EngineRefusal> {
  const engine = ENGINES[notation]!;
  const path = `processes/kit${byId(notation)!.extensions[0]}`;
  try {
    await engine.apply(text, ops, { path, refs: REFS, words: WORDS });
  } catch (e) {
    assert.ok(e instanceof EngineRefusal, `${notation}: an engine refusal, not ${String(e)}`);
    return e;
  }
  return assert.fail(`${notation}: refused`);
}

for (const [notation, engine] of Object.entries(ENGINES)) {
  test(`${notation}: a reference to an id a dry run answered says it was never saved; a typo does not`, async () => {
    const template = templateFor(notation, "kit", "Kit");
    assert.ok(template !== undefined, `${notation}: a template`);
    const path = `processes/kit${byId(notation)!.extensions[0]}`;
    let ran = 0;
    for (const example of engine.catalog.examples.filter((e) => e.on === "template")) {
      // the dry run's answer: what the example would create on the template, which stays as it is
      const out = await engine.apply(template, example.ops, { path, refs: REFS, words: WORDS });
      for (const id of out.ids.created) {
        const gone = await refusal(notation, template, [{ op: "remove", ids: [id] }]);
        assert.equal(gone.code, "not-found", `${notation} ${id}: not found`);
        assert.ok(gone.message.includes(CLAUSE), `${notation} ${id}: says a dry run saves nothing`);
        // one character off an id the text has: a typo, with its candidates and without the clause
        const typo = await refusal(notation, out.text, [{ op: "remove", ids: [`${id}x`] }]);
        assert.equal(typo.code, "not-found", `${notation} ${id}x: not found`);
        assert.ok(typo.message.includes(`candidates: ${id}`), `${notation} ${id}x: the id it is one off`);
        assert.ok(!typo.message.includes(CLAUSE), `${notation} ${id}x: a typo, no word of a dry run`);
        ran++;
      }
    }
    assert.ok(ran > 0, `${notation}: an example on the template creates an id`);
  });
}

test("BPMN: an element of a new id's shape, not found and no candidate one character off, says ids a dry run answered were never saved", () => {
  const notFound = (element: string, candidates: string[]): string =>
    engineError(
      new BpmnError("E_NOT_FOUND", `No element with id "${element}"`, "model", { element, candidates, op: 1 }),
    ).message;
  assert.equal(
    notFound("userTask_packGoods", ["Task_A"]),
    `E_NOT_FOUND in ops[1] (userTask_packGoods): No element with id "userTask_packGoods"; ${CLAUSE}\n` +
      "candidates: Task_A",
  );
  assert.ok(notFound("userTask_packGoods", []).includes(CLAUSE), "without candidates");
  // a typo of Task_A: the candidate is the answer; one of userTask_packGoods too
  assert.ok(!notFound("Task_Aa", ["Task_A"]).includes(CLAUSE), "a typo");
  assert.ok(!notFound("userTask_packGood", ["userTask_packGoods"]).includes(CLAUSE), "a typo of a new id's shape");
  // an id of another shape than bpmn-cli gives a new element (a modeler's own, a co-editor's rename)
  assert.ok(!notFound("Task_fulfill_order", ["Task_fulfil"]).includes(CLAUSE), "not a new id's shape");
});
