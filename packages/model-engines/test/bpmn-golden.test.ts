/**
 * A pin of the BPMN wire: fixed batches on the edit fixture give these exact
 * BpmnEditResult objects (key order included), and fixed refusals these exact
 * AppError codes, statuses and messages. Both hosts' BPMN tools show these bytes
 * (the Live Host's opt-in tools as they are, designIQ local after its tool words),
 * so a refactor of the change loop under them must leave every byte where it is.
 * Green before and after the loop moved to core/change.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { baseVersionOf, type PutOutcome, type SaveCheck } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { checkModel } from "@miragon/design-iq-validator";

import { type BpmnEditIo, type BpmnEditResult, MAX_ATTEMPTS } from "../src/index.ts";
import { editProcess, layoutProcess } from "../src/node.ts";

const PATH = "processes/order-to-cash.bpmn";
const EXAMPLE = readFileSync(join(import.meta.dirname, "fixtures", "bpmn-edit", "order-to-cash.bpmn"), "utf8");

/**
 * An in-memory document as bpmn-edit.test.ts has it, with a save gate, a
 * co-editor and a dry run's verdict to choose; the gate's save under lint "warn"
 * reports the model's errors.
 */
function memoryIo(
  text: string,
  {
    conflicts = 0,
    coEdit = (t: string) => t,
    gate = false,
    check = async (): Promise<SaveCheck> => ({ ok: true, warnings: ["the save's warning"] }),
  }: {
    conflicts?: number;
    coEdit?: (t: string) => string;
    gate?: boolean;
    check?: () => Promise<SaveCheck>;
  } = {},
): BpmnEditIo {
  let doc = text;
  let left = conflicts;
  return {
    read: async (path) => ({ path, content: doc, baseVersion: baseVersionOf(doc) }),
    write: async (path, body): Promise<PutOutcome> => {
      const errors = (gate ? (checkModel(body.content, { path, notation: "bpmn" }) ?? []) : []).filter(
        (f) => f.severity === "ERROR",
      );
      if (errors.length > 0 && body.lint !== "warn") {
        throw new AppError(
          "content/invalid-model",
          `validation failed:\n- ${errors.map((f) => f.message).join("\n- ")}`,
          { status: 422, expose: true },
        );
      }
      if (left > 0) {
        left--;
        doc = coEdit(doc);
      }
      if (body.baseVersion !== baseVersionOf(doc)) {
        const conflict = { path, currentContent: doc, currentXml: doc, baseVersion: baseVersionOf(doc) };
        return { ok: false, conflict: { error: "changed", code: "content/conflict", ...conflict } };
      }
      const previous = doc;
      doc = body.content;
      return {
        ok: true,
        result: {
          path,
          baseVersion: baseVersionOf(doc),
          warnings: ["the save's warning"],
          // lint "warn": the save takes the model and reports its errors
          ...(errors.length > 0 ? { errors: errors.map((f) => f.message) } : {}),
        },
        previous,
        next: doc,
      };
    },
    check,
    modelIds: async () => undefined,
  };
}

/** the fixture with `n` more start events: errors the document has before any change */
const withStarts = (n: number) =>
  EXAMPLE.replace(
    "</bpmn:process>",
    `${Array.from({ length: n }, (_, i) => `<bpmn:startEvent id="StartEvent_extra_${i}" />`).join("")}</bpmn:process>`,
  );

/** the bytes a host serializes: JSON.stringify keeps the key order deepEqual ignores */
const same = (actual: unknown, expected: unknown): void =>
  assert.equal(JSON.stringify(actual, null, 2), JSON.stringify(expected, null, 2));

/** the code, status and message of the AppError `run` is refused with */
async function refusal(run: Promise<unknown>): Promise<{ code: string; status: number; message: string }> {
  const e = await run.then(
    () => assert.fail("not refused"),
    (error: unknown) => error,
  );
  assert.ok(e instanceof AppError, String(e));
  assert.equal(e.expose, true);
  return { code: e.code, status: e.status, message: e.message };
}

const BATCH = [
  { op: "add", kind: "userTask", name: "Pack goods", after: "Task_fulfill_order", as: "$pack" },
  { op: "set", id: "Task_validate_order", set: { name: "Check order" } },
  { op: "color", ids: ["$pack"], color: "red" },
];

const RENAME_VALIDATE = [{ op: "set", id: "Task_validate_order", set: { name: "Check order" } }];

/** the batch's change, as both the edit and its dry run report it */
const batchChange = (layout: { score: number; before: number }, notes: string[]) => ({
  created: [
    'userTask userTask_packGoods "Pack goods" - after Task_fulfill_order',
    "sequenceFlow flow_packGoodsToInvoiceHandling - userTask_packGoods -> CallActivity_invoice_handling",
  ],
  aliases: { $pack: "userTask_packGoods" },
  changed: [
    "sequenceFlow Flow_to_invoice - Task_fulfill_order -> userTask_packGoods (was -> CallActivity_invoice_handling)",
    'userTask Task_validate_order "Check order" - name=Check order',
  ],
  removed: [],
  warnings: [
    "W_LANE_INHERITED userTask_packGoods: userTask_packGoods is in Lane_order_management (the lane of " +
      "Task_fulfill_order); the flow it went into runs from Task_fulfill_order in Lane_order_management to " +
      "CallActivity_invoice_handling in Lane_billing (If Lane_billing does it: `bpmn move <file> userTask_packGoods " +
      "--lane Lane_billing` (or --lane Lane_billing when adding).)",
  ],
  notes,
  format: ["color #2: colored userTask_packGoods"],
  layout,
});

const PREEXISTING =
  "- [bpmn/flow] expected exactly one start event in process order-to-cash, found 3\n" +
  "- [bpmn/flow] StartEvent_extra_0 is a dead end (no outgoing flow, process order-to-cash)\n" +
  "- [bpmn/flow] StartEvent_extra_1 is a dead end (no outgoing flow, process order-to-cash)\n" +
  "- [bpmn/lanes] StartEvent_extra_0 is not assigned to any lane\n" +
  "- [bpmn/lanes] StartEvent_extra_1 is not assigned to any lane";

test("golden: a batch applied again after a co-edit, and its dry run", async () => {
  const edited: BpmnEditResult = await editProcess(
    memoryIo(EXAMPLE, {
      conflicts: 1,
      coEdit: (t) => t.replace('name="Order received"', 'name="Order came in"'),
    }),
    PATH,
    BATCH,
  );
  same(edited, {
    ok: true,
    attempts: 2,
    path: PATH,
    change: batchChange({ score: 0, before: 0 }, [
      "inserted between Task_fulfill_order and CallActivity_invoice_handling",
      "applied to a newer version of the document (attempt 2): someone changed it while this call ran",
    ]),
    written: true,
    baseVersion: "SI49iX17oMagqeRs1LyN9G2pblufGIqtqk2uKXwy738",
    save: { warnings: ["the save's warning"] },
  });

  same(await editProcess(memoryIo(EXAMPLE), PATH, BATCH, { dryRun: true }), {
    ok: true,
    attempts: 1,
    path: PATH,
    change: batchChange({ score: 1, before: 1 }, [
      "inserted between Task_fulfill_order and CallActivity_invoice_handling",
    ]),
    written: false,
    baseVersion: baseVersionOf(EXAMPLE),
    dryRun: true,
    wouldSave: true,
    save: { warnings: ["the save's warning"] },
  });
});

test("golden: a change that leaves the text as it was, and a tidy with nothing to do", async () => {
  same(
    await editProcess(memoryIo(EXAMPLE), PATH, [
      { op: "set", id: "Task_validate_order", set: { name: "Validate order" } },
    ]),
    {
      ok: true,
      attempts: 1,
      path: PATH,
      change: {
        created: [],
        changed: ['userTask Task_validate_order "Validate order" - name=Validate order'],
        removed: [],
        warnings: [],
        notes: [],
        layout: { score: 1, before: 1 },
      },
      written: false,
      unchanged: true,
      baseVersion: baseVersionOf(EXAMPLE),
    },
  );
  const withErrors = withStarts(2);
  const refusing = async (): Promise<SaveCheck> => ({
    ok: false,
    code: "content/invalid-model",
    status: 422,
    message: "validation failed:\n- x",
  });
  same(await layoutProcess(memoryIo(withErrors, { check: refusing }), PATH, { mode: "tidy" }, { dryRun: true }), {
    ok: true,
    attempts: 1,
    path: PATH,
    change: {
      created: [],
      changed: [],
      removed: [],
      warnings: [],
      notes: [],
      format: ["tidy #0: nothing to do"],
      layout: { score: 21, before: 21 },
    },
    written: false,
    unchanged: true,
    baseVersion: baseVersionOf(withErrors),
    dryRun: true,
  });
});

test("golden: the save gate's refusal of errors the document had before, on an edit, a dry run and a layout", async () => {
  const withErrors = withStarts(2);
  same(await refusal(editProcess(memoryIo(withErrors, { gate: true }), PATH, RENAME_VALIDATE)), {
    code: "bpmn-edit/invalid-model",
    status: 422,
    message:
      "the save gate refuses a model with errors (lint 'block'), and the document had these before your change " +
      `(your operations added none):\n${PREEXISTING}\n` +
      "Repair them in the same call (add the operations that fix them), or pass lint 'warn' if the user wants to " +
      "save the model with its errors.",
  });

  const refusing = async (): Promise<SaveCheck> => ({
    ok: false,
    code: "content/invalid-model",
    status: 422,
    message: "validation failed:\n- x",
  });
  same(await editProcess(memoryIo(withErrors, { check: refusing }), PATH, RENAME_VALIDATE, { dryRun: true }), {
    ok: true,
    attempts: 1,
    path: PATH,
    change: {
      created: [],
      changed: ['userTask Task_validate_order "Check order" - name=Check order'],
      removed: [],
      warnings: [],
      notes: [],
      layout: { score: 1, before: 21 },
    },
    written: false,
    baseVersion: baseVersionOf(withErrors),
    dryRun: true,
    wouldSave: false,
    refused:
      "the save gate refuses a model with errors (lint 'block'), and the document had these before your change " +
      `(your operations added none):\n${PREEXISTING}\n` +
      "Repair them in the same call (add the operations that fix them), or pass lint 'warn' if the user wants to " +
      "save the model with its errors.",
  });

  same(await refusal(layoutProcess(memoryIo(withErrors, { gate: true }), PATH, { mode: "redraw" })), {
    code: "bpmn-edit/invalid-model",
    status: 422,
    message:
      "the save gate refuses a model with errors (lint 'block'), and the document had these before your change " +
      `(the layout added none):\n${PREEXISTING}\n` +
      "Repair them first (edit_process), or pass lint 'warn' if the user wants to save the model with its errors.",
  });
});

test("golden: a save under lint 'warn' that reports the model's errors, written and as a dry run", async () => {
  const withErrors = withStarts(2);
  const errors = PREEXISTING.split("\n").map((line) => line.replace(/^- \[[^\]]+\] /, ""));
  same(await editProcess(memoryIo(withErrors, { gate: true }), PATH, RENAME_VALIDATE, { lint: "warn" }), {
    ok: true,
    attempts: 1,
    path: PATH,
    change: {
      created: [],
      changed: ['userTask Task_validate_order "Check order" - name=Check order'],
      removed: [],
      warnings: [],
      notes: [],
      layout: { score: 1, before: 21 },
    },
    written: true,
    baseVersion: "odSfkrizicHIxA0IauOOJ7ClYs5W43-Y4u-ERK5gVlg",
    save: { warnings: ["the save's warning"], errors },
  });

  const reporting = async (): Promise<SaveCheck> => ({ ok: true, warnings: ["the save's warning"], errors });
  same(
    await editProcess(memoryIo(withErrors, { check: reporting }), PATH, RENAME_VALIDATE, {
      lint: "warn",
      dryRun: true,
    }),
    {
      ok: true,
      attempts: 1,
      path: PATH,
      change: {
        created: [],
        changed: ['userTask Task_validate_order "Check order" - name=Check order'],
        removed: [],
        warnings: [],
        notes: [],
        layout: { score: 1, before: 21 },
      },
      written: false,
      baseVersion: baseVersionOf(withErrors),
      dryRun: true,
      wouldSave: true,
      save: { warnings: ["the save's warning"], errors },
    },
  );
});

test("golden: an engine refusal, and the conflicts of the loop", async () => {
  same(
    await refusal(editProcess(memoryIo(EXAMPLE), PATH, [{ op: "set", id: "Task_validat_order", set: { name: "x" } }])),
    {
      code: "bpmn-edit/not-found",
      status: 422,
      message:
        'E_NOT_FOUND in ops[0] (Task_validat_order): No element with id "Task_validat_order" (did you mean: ' +
        "Task_validate_order?)\nhint: Run get_process_outline (or its `find`) to list ids.",
    },
  );

  const shipFulfil = [{ op: "set", id: "Task_fulfill_order", set: { name: "Ship" } }];
  same(
    await editProcess(
      memoryIo(EXAMPLE, { conflicts: 1, coEdit: (t) => t.replace(/Task_fulfill_order/g, "Task_fulfil") }),
      PATH,
      shipFulfil,
    ),
    {
      ok: false,
      conflict: true,
      attempts: 2,
      message:
        "the document changed while this call ran and your operations no longer apply to it; read it again " +
        "(get_process_outline) and send operations for the current version. The engine said: E_NOT_FOUND in " +
        'ops[0] (Task_fulfill_order): No element with id "Task_fulfill_order" (did you mean: Task_fulfil?)\n' +
        "hint: Run get_process_outline (or its `find`) to list ids.",
    },
  );

  same(
    await editProcess(
      memoryIo(EXAMPLE, {
        gate: true,
        conflicts: 1,
        coEdit: (t) => t.replace("</bpmn:process>", '<bpmn:task id="Activity_wip" /></bpmn:process>'),
      }),
      PATH,
      shipFulfil,
    ),
    {
      ok: false,
      conflict: true,
      attempts: 2,
      message:
        "the document changed while this call ran, and the save gate refuses the newer version with your " +
        "operations applied; read it again (get_process_outline) before you go on. The save gate said: " +
        "validation failed:\n- Activity_wip is unreachable (no incoming flow, process order-to-cash)\n" +
        "- Activity_wip is a dead end (no outgoing flow, process order-to-cash)\n" +
        "- Activity_wip is not assigned to any lane",
    },
  );

  same(await editProcess(memoryIo(EXAMPLE), PATH, shipFulfil, { baseVersion: "stale" }), {
    ok: false,
    conflict: true,
    attempts: 1,
    message: "the document changed since your baseVersion; read it again and send operations for it",
  });

  let edits = 0;
  same(
    await editProcess(
      memoryIo(EXAMPLE, {
        conflicts: MAX_ATTEMPTS,
        coEdit: (t) => t.replace(/name="Order received[^"]*"/, `name="Order received ${++edits}"`),
      }),
      PATH,
      shipFulfil,
    ),
    {
      ok: false,
      conflict: true,
      attempts: MAX_ATTEMPTS,
      message: `the document kept changing during ${MAX_ATTEMPTS} attempts; send the same request again`,
    },
  );
});
