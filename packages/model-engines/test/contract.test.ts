/**
 * The contract's seam with Miragon/modeler-suite (the kit's contract,
 * @miragon/modeler-operations, ADR 0011). An EngineRefusal is told by
 * isEngineRefusal, whose brand (Symbol.for) is the same in every copy of the
 * module: a host may run engines of two copies of the kit (a modeler's
 * operations package of the suite that brings its own), and a refusal of either
 * must stay a refusal, for the engines' own `ifExists` skips, for the gate
 * (`<notation>-edit/<code>`) and across the change worker's thread. A second
 * copy here is the module of the kit's build that defines EngineRefusal, loaded
 * again under another URL, a class of its own as a second package's would be.
 * And ModelRefs, the listed models an engine is handed, is content-core's
 * RefContext by its structure, so a host passes its own.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import type { RefContext } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import type * as Contract from "@miragon/modeler-operations";

import {
  EngineRefusal,
  gatedApply,
  InlineRunner,
  isEngineRefusal,
  type ModelRefs,
  type RegisteredEngine,
  type ToolWords,
} from "../src/index.ts";
import { errorData, errorOf } from "../src/worker/wire.ts";

/** the kit's build, and the one module of it that defines EngineRefusal */
const DIST = new URL("./", import.meta.resolve("@miragon/modeler-operations"));
const DEFINING = readdirSync(DIST).filter(
  (f) =>
    f.endsWith(".js") &&
    /\b(class EngineRefusal\b|EngineRefusal = class\b)/.test(readFileSync(new URL(f, DIST), "utf8")),
);
assert.equal(DEFINING.length, 1, `one module of the kit's build defines EngineRefusal: ${DEFINING.join(", ")}`);
/** that module loaded a second time: another EngineRefusal class, as a second copy of the kit brings one */
const other = (await import(new URL(`${DEFINING[0]}?second-copy`, DIST).href)) as Pick<
  typeof Contract,
  "EngineRefusal" | "isEngineRefusal"
>;

const WORDS: ToolWords = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
  validate: "validate",
};

/** a refusal of each copy, alike in every field */
const refusals = (): { ours: EngineRefusal; theirs: EngineRefusal } => ({
  ours: new EngineRefusal("not-found", "op 0 (remove): no ctx_x; candidates: ctx_y", "usage", {
    op: 0,
    ids: ["ctx_x"],
  }),
  theirs: new other.EngineRefusal("not-found", "op 0 (remove): no ctx_x; candidates: ctx_y", "usage", {
    op: 0,
    ids: ["ctx_x"],
  }),
});

test("a second copy of the contract is another class: instanceof does not cross it", () => {
  const { ours, theirs } = refusals();
  assert.notEqual(other.EngineRefusal, EngineRefusal, "fixture: two classes");
  assert.equal(theirs instanceof EngineRefusal, false);
  assert.equal(ours instanceof other.EngineRefusal, false);
});

test("isEngineRefusal of either copy tells a refusal of either copy", () => {
  const { ours, theirs } = refusals();
  for (const check of [isEngineRefusal, other.isEngineRefusal]) {
    for (const [which, e] of [
      ["ours", ours],
      ["theirs", theirs],
    ] as const) {
      assert.equal(check(e), true, `${check === isEngineRefusal ? "our" : "their"} check, ${which}`);
    }
  }
});

test("nothing else is a refusal: an error with a refusal's fields and name included", () => {
  const lookalike = Object.assign(new Error("op 0 (remove): no ctx_x"), {
    name: "EngineRefusal",
    code: "not-found",
    category: "usage",
    details: {},
  });
  for (const e of [
    undefined,
    null,
    "EngineRefusal",
    { code: "not-found", category: "usage", details: {} },
    new Error("x"),
    new TypeError("x"),
    new AppError("context-map-edit/not-found", "x", { status: 400, expose: true }),
    lookalike,
  ]) {
    assert.equal(isEngineRefusal(e), false, String(e));
  }
});

test("the brand is the class's, not a field: a refusal's own keys and data are what they were", () => {
  const { ours } = refusals();
  assert.deepEqual(Object.getOwnPropertySymbols(ours), [], "no own symbol");
  assert.deepEqual(
    Object.keys(ours).sort(),
    ["category", "code", "details", "name"],
    "the enumerable fields the class sets, as before the brand",
  );
});

test("the gate answers a refusal of the other copy as its own: <notation>-edit/<code>, its status and details", async () => {
  const { theirs } = refusals();
  const engine: RegisteredEngine = {
    notation: "context-map",
    catalog: { ops: [], kinds: {}, placement: [], ids: [], examples: [], refusals: ["not-found"] },
    layoutModes: [],
    apply: () => Promise.reject(theirs),
    layout: () => Promise.reject(theirs),
  };
  await assert.rejects(
    gatedApply("{}", {
      notation: "context-map",
      engine,
      runner: new InlineRunner({ "context-map": engine }),
      task: { kind: "apply", ops: [] },
      path: "maps/kit.cm.json",
      lint: "block",
      words: WORDS,
    }),
    (e: unknown) => {
      assert.ok(e instanceof AppError, `an AppError, not ${String(e)}`);
      assert.deepEqual(
        { code: e.code, message: e.message, status: e.status, expose: e.expose, details: e.details },
        {
          code: "context-map-edit/not-found",
          message: theirs.message,
          status: 400,
          expose: true,
          details: { op: 0, ids: ["ctx_x"] },
        },
      );
      return true;
    },
  );
});

test("across the change worker's wire, a refusal of either copy comes back a refusal, every field kept", () => {
  for (const e of Object.values(refusals())) {
    const data = errorData(e);
    assert.equal(data.kind, "refusal", "sent as a refusal");
    const back = errorOf(data);
    assert.ok(isEngineRefusal(back) && back instanceof EngineRefusal, "an EngineRefusal on the host's side");
    assert.deepEqual(
      { name: back.name, code: back.code, message: back.message, category: back.category, details: back.details },
      { name: "EngineRefusal", code: e.code, message: e.message, category: e.category, details: e.details },
    );
  }
});

/** whether A and B are assignable both ways */
type Alike<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

test("content-core's RefContext is a ModelRefs and a ModelRefs a RefContext: the host passes its own", () => {
  // the type-level half: tsc (pnpm typecheck) refuses either line if the two shapes part
  const alike: Alike<Required<RefContext>, Required<ModelRefs>> = true;
  const listed: RefContext = {
    models: [{ path: "processes/order.bpmn", notation: "bpmn", id: "order" }],
    modelsFolder: "processes",
  };
  const refs: ModelRefs = listed satisfies ModelRefs;
  const back: RefContext = refs;
  assert.equal(alike, true);
  assert.equal(back, listed, "the same object, handed through");
});

// The host's types are not the contract's (src/core/host-types.ts, src/bpmn/edit.ts): tsc (pnpm typecheck) fails
// on a line below once the contract names one of them again. Exported, so that no alias is an unused local.
// @ts-expect-error -- the gate's mode is the host's (core/host-types.ts)
export type GoneLint = Contract.Lint;
// @ts-expect-error -- the gate's answer is the host's (core/host-types.ts)
export type GoneApplied = Contract.Applied;
// @ts-expect-error -- the loop's behaviour diff is the host's (core/host-types.ts)
export type GoneBehaviourDiff = Contract.BehaviourDiff;
// @ts-expect-error -- BPMN's wire is bpmn/edit.ts's
export type GoneBpmnChangeWire = Contract.BpmnChangeWire;
