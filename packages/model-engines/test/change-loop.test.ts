/**
 * The change loop every notation shares (src/core/change.ts) and the gate it runs
 * around a registered engine (src/core/gate.ts), on a toy ModelEngine that edits
 * a Context Map: it sets the title, adds a context, relates two contexts, and on
 * request refuses, changes a label it does not declare, or does nothing. Its
 * serializer keeps only x and y of a position, as the real ones drop keys nested
 * in it (docs/local-designiq-phase-2.md, 3.3 step 2.6).
 *
 * The loop is BPMN's (bpmn-edit.test.ts): re-apply on a co-edit, a pinned
 * baseVersion, a dry run that asks the save gate; the gate is new: checkModel
 * before and after, the safety net over the model graph, the dropped-fields note,
 * an EngineRefusal as the house AppError, `unchanged` after LF normalization.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { baseVersionOf, type PutOutcome, type RefContext, type SaveCheck } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { newCmJson } from "@designiq/notations/templates";
import { BpmnError } from "@miragon/bpmn-cli";
import { checkModel } from "@miragon/design-iq-validator";

import {
  type BpmnEngineRunner,
  editModel,
  type EngineContext,
  engineFor,
  type EngineOutput,
  EngineRefusal,
  type EngineRegistry,
  layoutModel,
  layoutModesOf,
  MAX_ATTEMPTS,
  type ModelEditIo,
  type ModelEngine,
  type RefusalCategory,
  type ToolWords,
} from "../src/index.ts";

const PATH = "maps/conference.cm.json";
const WORDS: ToolWords = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
};

interface Context {
  id: string;
  label: string;
  position?: Record<string, unknown>;
  [key: string]: unknown;
}
interface CmDoc {
  title: string;
  contexts: Context[];
  relationships: Record<string, unknown>[];
}

/** the toy's canonical text: two-space JSON with a final newline; a position keeps x and y only */
const serialize = (doc: CmDoc): string =>
  `${JSON.stringify(
    {
      ...doc,
      contexts: doc.contexts.map((c) => (c.position ? { ...c, position: { x: c.position.x, y: c.position.y } } : c)),
    },
    null,
    2,
  )}\n`;

const context = (id: string, label: string): Context => ({
  id,
  label,
  position: { x: 0, y: 0 },
  size: { width: 200, height: 110 },
});

/** a map with the given contexts, in the toy's canonical text */
function map(contexts: Context[] = [context("ctx_payments", "Payments")], title = "Conference"): string {
  const doc = JSON.parse(newCmJson("conference", title)) as CmDoc;
  doc.contexts.push(...contexts);
  return serialize(doc);
}

/** what the toy saw on its last call */
let seen: EngineContext | undefined;

function toy(ownRules?: string[]): ModelEngine {
  const run = (text: string, ops: readonly unknown[], ctx: EngineContext): EngineOutput => {
    seen = ctx;
    const doc = JSON.parse(text) as CmDoc;
    const report = { created: [] as string[], changed: [] as string[], removed: [] as string[], notes: [] as string[] };
    const ids = { created: [] as string[], changed: [] as string[], removed: [] as string[] };
    ops.forEach((raw, i) => {
      const op = raw as Record<string, string>;
      switch (op.op) {
        case "title":
          doc.title = op.name!;
          report.changed.push(`title "${op.name}"`);
          break;
        case "add":
          doc.contexts.push(context(op.id!, op.label!));
          report.created.push(`context ${op.id} "${op.label}"`);
          ids.created.push(op.id!);
          break;
        case "relate":
          doc.relationships.push({ id: op.id, from: op.from, to: op.to, pattern: "partnership" });
          report.created.push(`relationship ${op.id} - ${op.from} -> ${op.to}`);
          ids.created.push(op.id!);
          break;
        case "touch":
          // declared, and nothing done: the serializer still drops what it does not keep
          report.changed.push(`context ${op.id}`);
          ids.changed.push(op.id!);
          break;
        case "sneak":
          // a label changed that no operation declares: an engine bug the safety net catches
          doc.contexts.find((c) => c.id === op.id)!.label = op.label!;
          break;
        case "refuse":
          throw new EngineRefusal(op.code!, `op ${i} (refuse): the toy refuses`, op.category as RefusalCategory, {
            op: i,
            ids: ["ctx_payments"],
          });
        default:
          throw new EngineRefusal("usage", `op ${i}: unknown op`, "usage", { op: i });
      }
    });
    const out = serialize(doc);
    return { text: out, unchanged: out === text, report, ids };
  };
  return {
    notation: "context-map",
    catalog: {
      ops: [],
      kinds: {},
      placement: [],
      ids: [],
      examples: [],
      refusals: [],
      ...(ownRules ? { ownRules } : {}),
    },
    layoutModes: ["tidy"],
    apply: async (text, ops, ctx) => run(text, ops, ctx),
    layout: async (text, _mode, ctx) => run(text, [], ctx),
  };
}

const REGISTRY: EngineRegistry = { "context-map": toy() };

/** an engine that must not be asked: the dispatch sends a Context Map to the registry */
const NO_BPMN: BpmnEngineRunner = {
  run: () => assert.fail("the BPMN engine was asked for a Context Map"),
};

interface MemoryIo extends ModelEditIo {
  engine: BpmnEngineRunner;
  doc: () => string;
  writes: number;
  checks: string[];
  refsAsked: number;
}

/** an in-memory map; the save gate is checkModel's, `coEdit` runs before each of the first `conflicts` writes */
function memoryIo(
  text: string,
  { conflicts = 0, coEdit = (t: string) => t }: { conflicts?: number; coEdit?: (t: string) => string } = {},
): MemoryIo {
  let doc = text;
  let left = conflicts;
  const refs: RefContext = {
    models: [{ path: PATH, notation: "context-map", id: "conference" }],
    modelsFolder: "maps",
  };
  const gate = (path: string, content: string, lint: string | undefined): SaveCheck => {
    const findings = checkModel(content, { path }) ?? [];
    const errors = findings.filter((f) => f.severity === "ERROR").map((f) => f.message);
    if (errors.length > 0 && lint !== "warn") {
      return {
        ok: false,
        code: "content/invalid-model",
        status: 422,
        message: `validation failed:\n- ${errors.join("\n- ")}`,
      };
    }
    const warnings = findings.filter((f) => f.severity === "WARN").map((f) => f.message);
    return { ok: true, warnings, ...(errors.length > 0 ? { errors } : {}) };
  };
  const io: MemoryIo = {
    engine: NO_BPMN,
    writes: 0,
    checks: [],
    refsAsked: 0,
    doc: () => doc,
    read: async (path) => ({ path, content: doc, baseVersion: baseVersionOf(doc) }),
    write: async (path, body): Promise<PutOutcome> => {
      io.writes++;
      const verdict = gate(path, body.content, body.lint);
      if (!verdict.ok) throw new AppError(verdict.code, verdict.message, { status: verdict.status, expose: true });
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
      const { warnings, errors } = verdict;
      const result = { path, baseVersion: baseVersionOf(doc), warnings, ...(errors ? { errors } : {}) };
      return { ok: true, result, previous, next: doc };
    },
    check: async (path, body) => {
      io.checks.push(body.content);
      return gate(path, body.content, body.lint);
    },
    modelIds: async () => new Map([["context-map", new Set(["conference"])]]),
    refs: async () => {
      io.refsAsked++;
      return refs;
    },
  };
  return io;
}

const edit = (
  io: MemoryIo,
  ops: unknown,
  options: { dryRun?: boolean; baseVersion?: string; lint?: "block" | "warn" } = {},
) => editModel(io, PATH, ops, { ...options, registry: REGISTRY, words: WORDS });

/** a co-editor adds a context the toy's ops do not touch */
const addAudit = (t: string) => {
  const doc = JSON.parse(t) as CmDoc;
  doc.contexts.push(context("ctx_audit", "Audit"));
  return serialize(doc);
};

/** the AppError `run` is refused with */
async function refused(run: Promise<unknown>): Promise<AppError> {
  const e = await run.then(
    () => assert.fail("not refused"),
    (error: unknown) => error,
  );
  assert.ok(e instanceof AppError, String(e));
  return e;
}

// ── the loop ─────────────────────────────────────────────────────────────────

test("a registered engine's change is saved and reported; refs and the host's words reach it, read once", async () => {
  const io = memoryIo(map());
  const out = await edit(io, [{ op: "title", name: "Conference planner" }]);
  assert.ok(out.ok && out.written && out.attempts === 1);
  assert.deepEqual(out.change, {
    created: [],
    changed: ['title "Conference planner"'],
    removed: [],
    warnings: [],
    notes: [],
  });
  assert.equal((JSON.parse(io.doc()) as CmDoc).title, "Conference planner");
  assert.equal(out.baseVersion, baseVersionOf(io.doc()));
  assert.equal(io.refsAsked, 1);
  assert.deepEqual(seen, {
    path: PATH,
    refs: { models: [{ path: PATH, notation: "context-map", id: "conference" }], modelsFolder: "maps" },
    words: WORDS,
  });
});

test("a co-edit is answered by applying the ops again to the current text, and says so", async () => {
  const io = memoryIo(map(), { conflicts: 1, coEdit: addAudit });
  const out = await edit(io, [{ op: "title", name: "Conference planner" }]);
  assert.ok(out.ok && out.written);
  assert.equal(out.attempts, 2);
  const doc = JSON.parse(io.doc()) as CmDoc;
  assert.equal(doc.title, "Conference planner");
  assert.ok(
    doc.contexts.some((c) => c.id === "ctx_audit"),
    "the co-editor's context survives",
  );
  assert.deepEqual(out.change.notes, [
    "applied to a newer version of the document (attempt 2): someone changed it while this call ran",
  ]);
  assert.equal(io.refsAsked, 1, "refs are read once per call, not per attempt");

  let audits = 0;
  const busy = memoryIo(map(), {
    conflicts: MAX_ATTEMPTS,
    coEdit: (t) => {
      const doc = JSON.parse(t) as CmDoc;
      doc.contexts.push(context(`ctx_audit_${++audits}`, `Audit ${audits}`));
      return serialize(doc);
    },
  });
  assert.deepEqual(await edit(busy, [{ op: "title", name: "x" }]), {
    ok: false,
    conflict: true,
    attempts: MAX_ATTEMPTS,
    message: `the document kept changing during ${MAX_ATTEMPTS} attempts; send the same request again`,
  });
});

test("a pinned stale baseVersion is a conflict before anything runs; a pinned call is never applied again", async () => {
  const stale = memoryIo(map());
  assert.deepEqual(await edit(stale, [{ op: "refuse", code: "x", category: "model" }], { baseVersion: "old" }), {
    ok: false,
    conflict: true,
    attempts: 1,
    message: "the document changed since your baseVersion; read it again and send operations for it",
  });
  assert.equal(stale.writes, 0);

  const racing = memoryIo(map(), { conflicts: 1, coEdit: addAudit });
  const out = await edit(racing, [{ op: "title", name: "x" }], { baseVersion: baseVersionOf(map()) });
  assert.ok(!out.ok && out.attempts === 1 && /since your baseVersion/.test(out.message));
  assert.equal(racing.writes, 1);
  assert.notEqual((JSON.parse(racing.doc()) as CmDoc).title, "x");
});

test("a dry run asks the save gate with the new text and reports what the edit would", async () => {
  const ops = [{ op: "add", id: "ctx_billing", label: "Billing" }];
  const io = memoryIo(map());
  const dry = await edit(io, ops, { dryRun: true });
  assert.equal(io.writes, 0);
  assert.equal(io.checks.length, 1);
  assert.ok((JSON.parse(io.checks[0]!) as CmDoc).contexts.some((c) => c.id === "ctx_billing"));
  assert.ok(dry.ok && !dry.written && dry.dryRun && dry.wouldSave === true);
  assert.deepEqual(dry.save, { warnings: [] });
  assert.equal(dry.baseVersion, baseVersionOf(map()));

  const real = await edit(memoryIo(map()), ops);
  assert.ok(real.ok && real.written);
  assert.deepEqual(dry.change, real.change);
  assert.deepEqual(real.change.created, ['context ctx_billing "Billing"']);
});

test("an ERROR the change adds refuses <notation>-edit/invalid-model under lint 'block' and is reported under 'warn'", async () => {
  // a second context with the id of the first: the schema model's error
  const twice = [{ op: "add", id: "ctx_payments", label: "Payments again" }];
  const io = memoryIo(map());
  const e = await refused(edit(io, twice));
  assert.equal(e.code, "context-map-edit/invalid-model");
  assert.equal(e.status, 422);
  assert.equal(e.expose, true);
  assert.match(e.message, /^- \[context-map\/schema\] contexts\.1\.id: duplicate id/m);
  assert.match(e.message, /lint 'warn'/);
  assert.equal(io.writes, 0);
  assert.equal(io.doc(), map());

  // an error the document already had is listed as such, and is not the change's
  const broken = map([context("ctx_payments", "Payments"), context("ctx_payments", "Payments too")]);
  const billingTwice = [
    { op: "add", id: "ctx_billing", label: "Billing" },
    { op: "add", id: "ctx_billing", label: "Billing again" },
  ];
  const listed = await refused(edit(memoryIo(broken), billingTwice));
  assert.match(listed.message, /contexts\.3\.id: duplicate id "ctx_billing"/);
  assert.match(
    listed.message,
    /the document had these before your change:\n- \[context-map\/schema\] contexts\.1\.id: duplicate id "ctx_payments"/,
  );

  const warned = memoryIo(map());
  const out = await edit(warned, twice, { lint: "warn" });
  assert.ok(out.ok && out.written);
  assert.equal(out.change.warnings.length, 1);
  assert.match(out.change.warnings[0]!, /^\[design-iq\] context-map\/schema: contexts\.1\.id: duplicate id/);
  assert.deepEqual(out.save?.errors?.length, 1, "the save reports the whole document's errors");
});

test("an added WARN is a [design-iq] line, unless the engine reports its rule family in its own words", async () => {
  const self = [{ op: "relate", id: "rel_self", from: "ctx_payments", to: "ctx_payments" }];
  const out = await edit(memoryIo(map()), self);
  assert.ok(out.ok && out.written);
  assert.deepEqual(out.change.warnings, [
    '[design-iq] context-map/semantics: relationship "rel_self": Connects a context to itself. (no-self-relationship)',
  ]);
  const own = await editModel(memoryIo(map()), PATH, self, {
    registry: { "context-map": toy(["context-map/semantics"]) },
    words: WORDS,
  });
  assert.ok(own.ok && own.written);
  assert.deepEqual(own.change.warnings, []);
});

test("a gate refusal on attempt 2 is a conflict: the co-editor's change made the ops fail, not the caller", async () => {
  // the co-editor adds the context the toy then adds a second time
  const io = memoryIo(map(), {
    conflicts: 1,
    coEdit: (t) => {
      const doc = JSON.parse(t) as CmDoc;
      doc.contexts.push(context("ctx_billing", "Billing"));
      return serialize(doc);
    },
  });
  const out = await edit(io, [{ op: "add", id: "ctx_billing", label: "Billing" }]);
  assert.ok(!out.ok && out.conflict);
  assert.equal(out.attempts, 2);
  assert.match(
    out.message,
    /^the document changed while this call ran and your operations no longer apply to it; read it again \(get_outline\) and send operations for the current version\. The engine said: /,
  );
  assert.equal(io.writes, 1);
});

test("an EngineRefusal is the house AppError <notation>-edit/<code>, its status by category, its details kept", async () => {
  for (const [category, status] of [
    ["usage", 400],
    ["model", 422],
    ["internal", 500],
  ] as const) {
    const io = memoryIo(map());
    const e = await refused(
      edit(io, [
        { op: "title", name: "x" },
        { op: "refuse", code: "not-facing", category },
      ]),
    );
    assert.equal(e.code, "context-map-edit/not-facing");
    assert.equal(e.status, status);
    assert.equal(e.expose, true);
    assert.equal(e.message, "op 1 (refuse): the toy refuses");
    assert.deepEqual(e.details, { op: 1, ids: ["ctx_payments"] });
    assert.equal(io.writes, 0);
  }
  // the engine refuses on the co-editor's version: a conflict, but an internal refusal stays an error
  const onRetry = (category: RefusalCategory): ModelEngine => {
    let calls = 0;
    return {
      ...toy(),
      apply: async (text, ops, ctx) => {
        if (++calls === 2) throw new EngineRefusal("not-found", "op 0 (set): no context ctx_x", category, { op: 0 });
        return toy().apply(text, ops, ctx);
      },
    };
  };
  const retry = (category: RefusalCategory) =>
    editModel(memoryIo(map(), { conflicts: 1, coEdit: addAudit }), PATH, [{ op: "title", name: "x" }], {
      registry: { "context-map": onRetry(category) },
      words: WORDS,
    });
  const out = await retry("model");
  assert.ok(!out.ok && out.attempts === 2 && /The engine said: op 0 \(set\): no context ctx_x$/.test(out.message));
  assert.equal((await refused(retry("internal"))).status, 500);
});

test("the safety net refuses a change to the model graph that no operation declared, naming ids only", async () => {
  const io = memoryIo(map());
  const e = await refused(
    edit(io, [
      { op: "title", name: "x" },
      { op: "sneak", id: "ctx_payments", label: "Secret label" },
    ]),
  );
  assert.equal(e.code, "context-map-edit/unexpected-change");
  assert.equal(e.status, 500);
  assert.equal(e.expose, true);
  assert.match(e.message, /ctx_payments/);
  assert.doesNotMatch(e.message, /Secret label|Payments/);
  assert.deepEqual(e.details, { ids: ["ctx_payments"] });
  assert.equal(io.writes, 0);
});

test("a nested field the serializer drops is a note with a count and no key name", async () => {
  // written by another tool: the toy's own serializer would not keep the key
  const doc = JSON.parse(map()) as CmDoc;
  doc.contexts[0]!.position = { x: 0, y: 0, CANARY_zx81: "note" };
  const io = memoryIo(`${JSON.stringify(doc, null, 2)}\n`);
  const out = await edit(io, [{ op: "touch", id: "ctx_payments" }]);
  assert.ok(out.ok && out.written);
  assert.deepEqual(out.change.notes, [
    "the write drops 1 field inside a position that the Context Map format does not keep",
  ]);
  assert.doesNotMatch(JSON.stringify(out), /CANARY_zx81/);
  assert.doesNotMatch(io.doc(), /CANARY_zx81/);
});

test("a change that leaves the text as it was writes nothing, also when the file has CRLF line endings", async () => {
  for (const text of [map(), map().replaceAll("\n", "\r\n")]) {
    for (const ops of [[], [{ op: "title", name: "Conference" }]]) {
      const io = memoryIo(text);
      const out = await edit(io, ops);
      assert.ok(out.ok && out.unchanged && !out.written, JSON.stringify(ops));
      assert.equal(out.baseVersion, baseVersionOf(text));
      assert.equal(io.writes, 0);
      assert.equal(io.doc(), text);
      const dry = await edit(io, ops, { dryRun: true });
      assert.ok(dry.ok && dry.unchanged && dry.dryRun && io.checks.length === 0);
    }
  }
  // a real change to a CRLF file is computed on its LF text
  const crlf = memoryIo(map().replaceAll("\n", "\r\n"));
  const out = await edit(crlf, [{ op: "title", name: "Planner" }]);
  assert.ok(out.ok && out.written);
  assert.deepEqual(out.change.notes, []);
  assert.equal(crlf.doc(), map(undefined, "Planner"));
});

// ── the dispatch ─────────────────────────────────────────────────────────────

test("the registry: an engine by its notation's own key, BPMN's layout modes, nothing from the prototype", () => {
  assert.equal(engineFor(REGISTRY, "context-map"), REGISTRY["context-map"]);
  for (const notation of ["toString", "constructor", "__proto__", "markdown", "bpmn"]) {
    assert.equal(engineFor(REGISTRY, notation), undefined, notation);
  }
  assert.deepEqual(layoutModesOf(REGISTRY, "context-map"), ["tidy"]);
  assert.deepEqual(layoutModesOf(REGISTRY, "bpmn"), ["tidy", "redraw"]);
  assert.deepEqual(layoutModesOf(REGISTRY, "markdown"), []);
  assert.deepEqual(layoutModesOf(REGISTRY, "toString"), []);
});

test("dispatch: BPMN goes to its own engine, a notation without an engine is edit-model/no-engine", async () => {
  const asked: string[] = [];
  const bpmn: BpmnEngineRunner = {
    run: async (task) => {
      const { kind, ops } = task as { kind: string; ops?: unknown };
      asked.push(kind === "apply" ? JSON.stringify(ops) : kind);
      throw new BpmnError("E_NOT_FOUND", 'No element with id "Task_x"', "model", { element: "Task_x" });
    },
  };
  const io = { ...memoryIo('<?xml version="1.0"?><definitions/>'), engine: bpmn };
  const options = { registry: REGISTRY, words: WORDS };
  const e = await refused(editModel(io, "processes/order.bpmn", [{ op: "set", id: "Task_x" }], options));
  assert.equal(e.code, "bpmn-edit/not-found");
  const tidy = await refused(layoutModel(io, "processes/order.bpmn", { mode: "tidy" }, options));
  assert.equal(tidy.code, "bpmn-edit/not-found");
  assert.deepEqual(asked, ['[{"op":"set","id":"Task_x"}]', '[{"op":"tidy"}]']);

  const none = await refused(editModel(io, "docs/readme.md", [], options));
  assert.equal(none.code, "edit-model/no-engine");
  assert.equal(none.status, 400);
  assert.match(none.message, /Markdown/);
  assert.equal((await refused(editModel(io, "notes/x.txt", [], options))).code, "edit-model/no-engine");
  // an engine that is not registered is no engine, whatever its notation has
  assert.equal(
    (await refused(editModel(memoryIo(map()), PATH, [], { registry: {}, words: WORDS }))).code,
    "edit-model/no-engine",
  );
  assert.equal((await refused(edit(memoryIo(map()), { op: "title" }))).code, "context-map-edit/usage");
});

test("dispatch: a layout mode the engine lacks is layout-model/mode; expand and collapse are BPMN's", async () => {
  const io = memoryIo(map());
  const options = { registry: REGISTRY, words: WORDS };
  const tidied = await layoutModel(io, PATH, { mode: "tidy" }, options);
  assert.ok(tidied.ok && tidied.unchanged);
  for (const mode of ["redraw", "repair"] as const) {
    const e = await refused(layoutModel(io, PATH, { mode }, options));
    assert.equal(e.code, "layout-model/mode");
    assert.equal(e.status, 400);
    assert.match(e.message, /tidy/);
  }
  const bpmnRepair = await refused(layoutModel(io, "processes/order.bpmn", { mode: "repair" }, options));
  assert.equal(bpmnRepair.code, "layout-model/mode");
  assert.match(bpmnRepair.message, /tidy, redraw/);
  const expand = await refused(layoutModel(io, PATH, { mode: "tidy", expand: ["ctx_payments"] }, options));
  assert.equal(expand.code, "layout-model/usage");
  assert.equal(expand.status, 400);
});
