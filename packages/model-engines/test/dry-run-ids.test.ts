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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { RefContext } from "@designiq/content-core";
import { byId } from "@designiq/notations";
import { templateFor } from "@designiq/notations/templates";
import { BpmnError } from "@miragon/bpmn-cli";

import { engineError } from "../src/bpmn/edit.ts";
import { type EngineRefusal, isEngineRefusal } from "../src/core/contract.ts";
import { ENGINES } from "../src/engines.ts";
import { oneOff } from "../src/kit/address.ts";
import { kitTimed, kitTook } from "./engine-kit.ts";

const CLAUSE = "ids a dry run answered were never saved";

const REPO = join(import.meta.dirname, "..", "..", "..");

const WORDS = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
  validate: "validate",
};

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
    assert.ok(isEngineRefusal(e), `${notation}: an engine refusal, not ${String(e)}`);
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
  const notFound = (element: string, candidates: string[], what = "element"): string =>
    engineError(
      new BpmnError("E_NOT_FOUND", `No ${what} with id "${element}"`, "model", { element, candidates, op: 1 }),
    ).message;
  assert.equal(
    notFound("userTask_packGoods", ["Task_A"]),
    `E_NOT_FOUND in ops[1] (userTask_packGoods): No element with id "userTask_packGoods"; ${CLAUSE}\n` +
      "candidates: Task_A",
  );
  assert.ok(notFound("userTask_packGoods", []).includes(CLAUSE), "without candidates");
  assert.ok(notFound("lane_sales", [], "process, participant or lane").includes(CLAUSE), "another kind of element");
  // a typo of Task_A: the candidate is the answer; one of userTask_packGoods too
  assert.ok(!notFound("Task_Aa", ["Task_A"]).includes(CLAUSE), "a typo");
  assert.ok(!notFound("userTask_packGood", ["userTask_packGoods"]).includes(CLAUSE), "a typo of a new id's shape");
  // an id of another shape than bpmn-cli gives a new element (a modeler's own, a co-editor's rename)
  assert.ok(!notFound("Task_fulfill_order", ["Task_fulfil"]).includes(CLAUSE), "not a new id's shape");
});

test("BPMN: the engine's own word on why an id is gone (an op before this one removed or renamed it, vendor data) gets no clause", () => {
  const error = (message: string, details: Record<string, unknown>): string =>
    engineError(new BpmnError("E_NOT_FOUND", message, "model", { op: 2, ...details })).message;
  const removed = error(
    'ops[2] (rename): "$pack": $pack named userTask_packGoods, which an op before this one removed',
    { element: "userTask_packGoods" },
  );
  assert.ok(removed.includes("which an op before this one removed") && !removed.includes(CLAUSE), "removed");
  const renamed = error(
    'No element with id "userTask_packGoods": an op before this one renamed it to serviceTask_packGoods (a retype or a trigger change gave it the prefix of its new kind)',
    { element: "userTask_packGoods", candidates: ["serviceTask_packGoods"] },
  );
  assert.ok(renamed.includes("renamed it to serviceTask_packGoods") && !renamed.includes(CLAUSE), "renamed");
  const vendor = error(
    '"zeebe_ioMapping" is not a BPMN element: it is the id of zeebe:ioMapping vendor extension data inside Task_1',
    { element: "zeebe_ioMapping", candidates: ["Task_1"] },
  );
  assert.ok(vendor.includes("vendor extension data") && !vendor.includes(CLAUSE), "vendor data");
});

test("an id the file holds as another kind, or one an earlier op of the batch removed, gets no word of a dry run", async () => {
  const dmn = readFileSync(join(REPO, "process-documentation/processes/credit-limit-check.dmn"), "utf8");
  const refused = (ops: readonly unknown[]): Promise<EngineRefusal> => refusal("dmn", dmn, ops);
  // an input data where a decision belongs, an output column where an input column belongs
  const kind = await refused([{ op: "add", kind: "rule", decision: "InputData_order_value" }]);
  assert.equal(kind.code, "not-found");
  assert.ok(kind.message.includes("InputData_order_value") && !kind.message.includes(CLAUSE), kind.message);
  const column = await refused([
    { op: "set", id: "Rule_blocked_customer", set: { when: { Output_credit_decision: "1" } } },
  ]);
  assert.equal(column.code, "not-found");
  assert.ok(column.message.includes("Output_credit_decision") && !column.message.includes(CLAUSE), column.message);
  // removed by an op before: it was in the file, never a dry run's answer
  const gone = await refused([
    { op: "remove", ids: ["Rule_blocked_customer"] },
    { op: "set", id: "Rule_blocked_customer", set: { annotation: "x" } },
  ]);
  assert.equal(gone.code, "not-found");
  assert.ok(gone.message.includes("Rule_blocked_customer") && !gone.message.includes(CLAUSE), gone.message);
  // the same in a notation whose ids resolve in one space: a context removed by an op before
  const template = templateFor("context-map", "kit", "Kit")!;
  const added = await ENGINES["context-map"]!.apply(template, [{ op: "add", kind: "context", name: "Payments" }], {
    path: "processes/kit.cm.json",
    refs: REFS,
    words: WORDS,
  });
  const removed = await refusal("context-map", added.text, [
    { op: "remove", ids: ["ctx_payments"] },
    { op: "remove", ids: ["ctx_payments"] },
  ]);
  assert.equal(removed.code, "not-found");
  assert.ok(!removed.message.includes(CLAUSE), removed.message);
});

test("a numbered new id one number off a saved sibling is no typo: it gets the word of a dry run", async () => {
  const dmn = readFileSync(join(REPO, "process-documentation/processes/credit-limit-check.dmn"), "utf8");
  const options = { path: "processes/credit-limit-check.dmn", refs: REFS, words: WORDS };
  const add = [{ op: "add", kind: "rule", decision: "credit-limit-check", when: { Input_overdue: "> 9" } }];
  // a rule without an annotation is numbered: the saved one, then the one a dry run answers
  const saved = await ENGINES["dmn"]!.apply(dmn, add, options);
  const dry = await ENGINES["dmn"]!.apply(saved.text, add, options);
  const [first] = saved.ids.created;
  const [second] = dry.ids.created;
  assert.ok(first?.endsWith("_1") && second?.endsWith("_2"), `numbered: ${first}, ${second}`);
  const gone = await refusal("dmn", saved.text, [{ op: "remove", ids: [second] }]);
  assert.equal(gone.code, "not-found");
  assert.ok(gone.message.includes(CLAUSE), gone.message);
  assert.ok(gone.message.includes(`candidates: ${first}`), "its sibling stays a candidate");
  // BPMN numbers a name it gave before: userTask_checkInvoice2
  const bpmn = engineError(
    new BpmnError("E_NOT_FOUND", 'No element with id "userTask_checkInvoice2"', "model", {
      element: "userTask_checkInvoice2",
      candidates: ["userTask_checkInvoice"],
      op: 0,
    }),
  ).message;
  assert.ok(bpmn.includes(CLAUSE), bpmn);
});

test("telling a numbered sibling takes time in step with an id's length, also for a long run of digits", async () => {
  // an id is the file's: a run of digits that does not end the id must not cost a pass per digit
  const long = "1".repeat(100_000) + "x";
  const timing = await kitTimed(1000, () => {
    assert.equal(oneOff("a1", [long]), false);
    assert.equal(oneOff(long + "1", [long + "2"]), false, "numbered siblings, however long, are no typo");
  });
  assert.ok(timing.ms < 1000, `two looks at a 100,000-digit id took ${kitTook(timing)}`);
  // what it tells stays the same
  assert.equal(oneOff("Rule_x_2", ["Rule_x_1"]), false, "a numbered sibling is no typo");
  assert.equal(oneOff("Rule_y_1", ["Rule_x_1"]), true, "one character off is a typo");
  assert.equal(oneOff("Rule_x", ["Rule_y"]), true, "an id without a number one character off is a typo");
});
