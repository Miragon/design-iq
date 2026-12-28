/**
 * The engine kit (docs/local-designiq-phase-2.md, section 7): the checks K1 to K18
 * every model engine passes, as functions over a KitSubject (the engine, its
 * fixtures and the few hooks only its notation can answer). Not a test file
 * itself: each engine's `test/engine-kit-<notation>.test.ts`, directly in test/
 * (kit-collected.test.ts), runs every check of KIT on its subject.
 *
 * This is designIQ's host half of the kit. The engine checks (K1 to K11, K13 to
 * K15, K17 and K18) are those of the kit's ./conformance
 * (@miragon/modeler-operations/conformance), which imports nothing of designIQ,
 * and KIT runs them through DESIGNIQ_HOST. A check runs the engine as a host
 * does: through the gate (gatedApply, with an InlineRunner over a registry of
 * this engine alone) or the whole change loop (editModel over an in-memory io:
 * K12, and K1 and K10 after their engine checks), and throws an AssertionError
 * that names the check, the fixture and the op index or id, never a fixture's
 * text or a canary.
 * K16 runs the same attempts through the worker runner designIQ local runs the
 * engines on (WorkerRunner of ./node, which loads the shipped registry, ENGINES, in
 * its thread) and holds its answers to the inline ones, byte for byte, the store's
 * save gate on what a save then gets and the graph's ids a host reads included.
 *
 * What a host adds on top stays the host's to test: designIQ local's fitLists
 * and its ANSWER_LIMIT, its store's line endings and its sanitizer have their own
 * tests (apps/local); K9 holds a report to what fitLists can cut (string
 * lines of at most LINE_CAP characters, no other values), and K12 the loop's
 * line-ending rule to LF.
 *
 * What an engine answers run directly, without the gate, is each engine's
 * engine-level tests' (test/engine-<notation>*.test.ts, ADR 0011, S0; Context
 * Map's, the Board's and Value Chain's are with their packages in
 * Miragon/modeler-suite), which import nothing of designIQ; what they share (the kit's ./conformance: the tool
 * words, the size cap, the timing of K13) is re-exported here, as is what the
 * engine checks share. Two helpers hold the gate to what the engine answers
 * there: kitRefusalMapped, the AppError
 * `<notation>-edit/<code>` (ADR 0010, E13) an EngineRefusal becomes whatever lint
 * says, and kitGateAddsNothing, the gate's answer to a batch whose whole report an
 * engine-level test reads.
 */
import assert from "node:assert/strict";

import { baseVersionOf, contentGate, type PutOutcome, type SaveCheck } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { byId } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";
import {
  assertNoLeak,
  CONFORMANCE,
  type ConformanceCheck,
  KIT_WORDS,
  type KitHost,
  type KitReading,
  KitRun,
  type KitSubject as ConformanceSubject,
  type Ops,
  thrown,
} from "@miragon/modeler-operations/conformance";

import { graphChanges } from "../src/core/gate.ts";
import { ENGINES } from "../src/engines.ts";
import {
  type Applied,
  type BehaviourDiff,
  type BpmnEngineRunner,
  catalogNamesOf,
  type ChangeRunner,
  type ChangeTask,
  editModel,
  engineFor,
  type EngineOutput,
  type EngineRegistry,
  gatedApply,
  type GateTask,
  graphIdsOf,
  InlineRunner,
  isEngineRefusal,
  lf,
  type Lint,
  MAX_ATTEMPTS,
  type ModelEditIo,
} from "../src/index.ts";
import { WorkerRunner } from "../src/node.ts";

// what the engine-level tests share, which designIQ's tests take from here too
export {
  KIT_BOUND_MS,
  KIT_FILE_SYNTAX,
  KIT_MAX_DOC_BYTES,
  KIT_SLOW_RUNNER_FACTOR,
  KIT_WORDS,
  kitBoundOn,
  type KitClock,
  kitTimed,
  type KitTimedOptions,
  type KitTiming,
  kitTook,
  type Ops,
} from "@miragon/modeler-operations/conformance";

// what the engine checks share, which designIQ's tests take from here too
export {
  type Box,
  docKeys,
  KIT_CANARY_PART,
  KIT_CATALOG_CAP,
  KIT_LINE_CAP,
  type KitFixture,
  type KitText,
} from "@miragon/modeler-operations/conformance";

/** what a host reads of a change's effect on the stored behaviour (DMN: a decision's test cases), ModelEditIo.behaviour */
export type KitBehaviour = (path: string, before: string, after: string) => Promise<BehaviourDiff | undefined>;

/**
 * designIQ's subject: the engine checks' (the kit's ./conformance), and what
 * designIQ's own checks read besides
 */
export interface KitSubject extends ConformanceSubject {
  /** K12: operations on `on`, and a co-editor's change that makes them inapplicable (removes what they name) */
  readonly inapplicable: { readonly on: string; readonly ops: Ops; readonly coEdit: (text: string) => string };
  /**
   * K15: per refusal code of the catalog, a text and a batch that provoke it; a code the loop's
   * behaviour step gives (DMN: tests-would-fail) carries the host's `behaviour`, and its batch runs
   * through the whole loop (kitEdit) instead of the gate alone
   */
  readonly provoke: Readonly<
    Record<string, { readonly on: string; readonly ops: Ops; readonly behaviour?: KitBehaviour }>
  >;
}

export type Check = (subject: KitSubject) => Promise<void>;

// ── running an engine as a host does ────────────────────────────────────────

const registryOf = (s: KitSubject): EngineRegistry => ({ [new KitRun(s).notation()]: s.engine });

/** the notation's template */
export function templateOf(s: ConformanceSubject): string {
  const text = templateFor(new KitRun(s).notation(), "kit", "Kit");
  assert.ok(text !== undefined, `${new KitRun(s).notation()}: the notation has a template`);
  return text;
}

/** one attempt through the gate, inline unless another runner is named */
export function gate(
  s: KitSubject,
  text: string,
  task: GateTask,
  lint: Lint = "block",
  runner: ChangeRunner = new InlineRunner(registryOf(s)),
): Promise<Applied> {
  return gatedApply(text, {
    notation: new KitRun(s).notation(),
    engine: s.engine,
    runner,
    task,
    path: s.path,
    lint,
    ...(s.refs ? { refs: s.refs } : {}),
    words: KIT_WORDS,
  });
}

/** the engine's own output on a task, as the gate hands it the text */
const engineOutput = (s: KitSubject, text: string, task: GateTask): Promise<EngineOutput> =>
  task.kind === "apply"
    ? new KitRun(s).apply(text, task.ops as Ops)
    : s.engine.layout(lf(text), task.mode, new KitRun(s).context());

/**
 * That the gate answers `task` on `text` with what the engine answers, its text,
 * ids and report, and adds no line to it: no finding of the host's checks and no
 * note of a field the write drops. Where an engine-level test reads a whole
 * report (engine-<notation>.test.ts), the gate's answer to the same batch is held
 * to it here, under `lint` ("block": the gate takes it).
 */
export async function kitGateAddsNothing(
  s: KitSubject,
  text: string,
  task: GateTask,
  lint: Lint = "block",
): Promise<void> {
  const where = task.kind === "apply" ? JSON.stringify(task.ops[0] ?? null) : task.mode;
  const gated = await gate(s, text, task, lint);
  const out = await engineOutput(s, text, task);
  assert.equal(gated.text, out.text, `${where}: the engine's text`);
  assert.equal(gated.unchanged, out.unchanged, `${where}: the engine's verdict`);
  assert.deepEqual(gated.ids, out.ids, `${where}: the engine's ids`);
  const r = out.report;
  assert.deepEqual(
    gated.report,
    {
      created: r.created,
      ...(r.aliases && Object.keys(r.aliases).length > 0 ? { aliases: r.aliases } : {}),
      changed: r.changed,
      ...(r.renamed && Object.keys(r.renamed).length > 0 ? { renamed: r.renamed } : {}),
      removed: r.removed,
      warnings: r.warnings ?? [],
      notes: r.notes,
      ...(r.format?.length ? { format: r.format } : {}),
    },
    `${where}: the engine's report, no line added`,
  );
}

/** the status the gate answers a refusal's category with (core/gate.ts) */
const REFUSAL_STATUS: Readonly<Record<string, number>> = { usage: 400, model: 422, internal: 500 };

/**
 * The AppError the gate answers the EngineRefusal of `task` on `text` with,
 * under lint "block" and "warn" alike: `<notation>-edit/<code>` (ADR 0010, E13),
 * the status of its category, exposed, with the refusal's message and details.
 * Its code and status, which a test pins as the literals a host's caller reads.
 */
export async function kitRefusalMapped(
  s: KitSubject,
  text: string,
  task: GateTask,
): Promise<{ code: string; status: number }> {
  const where = task.kind === "apply" ? JSON.stringify(task.ops[0] ?? null) : task.mode;
  const refused = await thrown(() => engineOutput(s, text, task));
  assert.ok(isEngineRefusal(refused), `${where}: the engine refuses it`);
  const answers: { code: string; status: number }[] = [];
  for (const lint of ["block", "warn"] as const) {
    const e = await thrown(() => gate(s, text, task, lint));
    assert.ok(e instanceof AppError, `${where}, lint ${lint}: the gate refuses it with the house AppError`);
    assert.equal(e.code, `${new KitRun(s).notation()}-edit/${refused.code}`, `${where}, lint ${lint}: the code`);
    assert.equal(e.status, REFUSAL_STATUS[refused.category], `${where}, lint ${lint}: the category's status`);
    assert.equal(e.expose, true, `${where}, lint ${lint}: exposed`);
    assert.equal(e.message, refused.message, `${where}, lint ${lint}: the engine's message`);
    assert.deepEqual(
      e.details,
      Object.keys(refused.details).length > 0 ? refused.details : undefined,
      `${where}, lint ${lint}: the engine's details`,
    );
    answers.push({ code: e.code, status: e.status });
  }
  assert.deepEqual(answers[1], answers[0], `${where}: whatever lint says`);
  return answers[0]!;
}

/** a co-editor's in-memory document: the loop's io (bpmn-edit.test.ts's memoryIo) */
export function memoryIo(
  text: string,
  { conflicts = 0, coEdit = (t: string) => t }: { conflicts?: number; coEdit?: (t: string) => string } = {},
): ModelEditIo & { engine: BpmnEngineRunner; doc: () => string; writes: number; checks: number } {
  let doc = text;
  let left = conflicts;
  const io = {
    writes: 0,
    checks: 0,
    doc: () => doc,
    engine: { run: () => Promise.reject(new Error("the engine kit runs no BPMN")) } as BpmnEngineRunner,
    read: async (p: string) => ({ path: p, content: doc, baseVersion: baseVersionOf(doc) }),
    write: async (p: string, body: { content: string; baseVersion: string }): Promise<PutOutcome> => {
      io.writes++;
      if (left > 0) {
        left--;
        doc = coEdit(doc);
      }
      if (body.baseVersion !== baseVersionOf(doc)) {
        return {
          ok: false,
          conflict: {
            error: "changed",
            code: "content/conflict",
            path: p,
            baseVersion: baseVersionOf(doc),
            currentContent: doc,
            currentXml: doc,
          },
        };
      }
      const previous = doc;
      doc = body.content;
      return {
        ok: true,
        result: { path: p, baseVersion: baseVersionOf(doc), warnings: [] },
        previous,
        next: doc,
      };
    },
    check: async (): Promise<SaveCheck> => {
      io.checks++;
      return { ok: true, warnings: [] };
    },
    modelIds: async () => undefined,
  };
  return io;
}

/** an edit through the whole loop, on `io`, which reads the subject's refs (its methods count on `io` itself) */
const edit = (
  s: KitSubject,
  io: ReturnType<typeof memoryIo>,
  ops: Ops,
  options: { dryRun?: boolean; baseVersion?: string } = {},
) =>
  editModel({ ...io, refs: async () => s.refs }, s.path, ops, {
    ...options,
    registry: registryOf(s),
    words: KIT_WORDS,
  });

/**
 * An edit through the whole loop on an in-memory document of `text` (a co-editor's
 * when `conflicts` and `coEdit` say so), with the host's `behaviour` when given:
 * the answer and the document's io, which counts its writes and checks
 */
export async function kitEdit(
  s: KitSubject,
  text: string,
  ops: Ops,
  options: {
    dryRun?: boolean;
    baseVersion?: string;
    behaviour?: KitBehaviour;
    conflicts?: number;
    coEdit?: (t: string) => string;
  } = {},
): Promise<{ out: Awaited<ReturnType<typeof editModel>>; io: ReturnType<typeof memoryIo> }> {
  const io = memoryIo(text, {
    ...(options.conflicts !== undefined ? { conflicts: options.conflicts } : {}),
    ...(options.coEdit ? { coEdit: options.coEdit } : {}),
  });
  const out = await editModel(
    { ...io, refs: async () => s.refs, ...(options.behaviour ? { behaviour: options.behaviour } : {}) },
    s.path,
    ops,
    {
      ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
      ...(options.baseVersion !== undefined ? { baseVersion: options.baseVersion } : {}),
      registry: registryOf(s),
      words: KIT_WORDS,
    },
  );
  return { out, io };
}

/** the ids of a text's model graph, nodes and edges */
function graphIds(s: ConformanceSubject, text: string): Set<string> {
  const graph = extractModelGraph(new KitRun(s).notation(), lf(text));
  assert.ok(graph, `${new KitRun(s).notation()}: the notation has a model graph`);
  return new Set([...graph.nodes.map((n) => n.id), ...graph.edges.map((e) => e.id)]);
}

/** an AppError's text and details: what a host shows of a refusal */
const refusalText = (e: unknown): string =>
  e instanceof AppError ? `${e.code}\n${e.message}\n${JSON.stringify(e.details ?? {})}` : String(e);

/**
 * designIQ's reading of a notation, what the engine checks (the kit's
 * ./conformance) ask of a host besides the engine: its template (templateFor),
 * the ids of a text's model graph (extractModelGraph) and those a change makes
 * differ in it, as the gate's safety net compares them (core/gate.ts
 * graphChanges), the errors checkModel finds, its names in the catalog text
 * (catalogNamesOf) and the descriptor's media kind and doc shape. DESIGNIQ_HOST
 * answers with it, and engine-kit-direct.test.ts runs the engine checks
 * directly on it.
 */
export const DESIGNIQ_READING: KitReading = {
  template: templateOf,
  graphIds,
  graphChanges: (s, before, after) => new Set(graphChanges(new KitRun(s).notation(), before, after)),
  errors: (s, text) =>
    (checkModel(text, { path: s.path, notation: new KitRun(s).notation() }) ?? []).filter((f) => f.severity === "ERROR")
      .length,
  catalogNames: (s) => catalogNamesOf(new KitRun(s).notation()),
  jsonDocument: (s) => {
    const descriptor = byId(new KitRun(s).notation());
    return descriptor?.mediaKind === "json" && descriptor.docShape === "text";
  },
};

/**
 * designIQ's host for the engine checks (the kit's ./conformance): an attempt
 * runs through the gate (gate, inline), a refusal is the house AppError
 * `<notation>-edit/<code>` (its category by the status REFUSAL_STATUS names, what
 * it shows refusalText), a provocation the loop's behaviour step gives runs
 * through the whole loop (kitEdit), the gate notes a field a write drops, and the
 * notation's reading is designIQ's (DESIGNIQ_READING).
 */
export const DESIGNIQ_HOST: KitHost<KitSubject> = {
  ...DESIGNIQ_READING,
  run: (s, text, task, lint) => gate(s, text, task, lint),
  refusal: (s, e) => {
    if (!(e instanceof AppError)) return undefined;
    const prefix = `${new KitRun(s).notation()}-edit/`;
    return {
      code: e.code.startsWith(prefix) ? e.code.slice(prefix.length) : e.code,
      category: e.status >= 500 ? "internal" : e.status === 400 ? "usage" : "model",
      shown: refusalText(e),
    };
  },
  provoke: (s, code) => {
    const p = s.provoke[code]!;
    const behaviour = p.behaviour;
    return behaviour ? kitEdit(s, p.on, p.ops, { behaviour }) : gate(s, p.on, { kind: "apply", ops: p.ops });
  },
  notesDroppedFields: true,
};

// ── the checks ──────────────────────────────────────────────────────────────

/** K1: an empty batch on a canonical text is unchanged and writes nothing (CRLF too); a non-canonical one is normalized with a note */
const loopK1: Check = async (s) => {
  for (const f of new KitRun(s).texts(DESIGNIQ_HOST)) {
    const io = memoryIo(f.text);
    const out = await edit(s, io, []);
    assert.ok(out.ok, `K1 ${f.name}: answered`);
    if (f.canonical) {
      assert.equal(out.unchanged, true, `K1 ${f.name}: an empty batch on a canonical text is unchanged`);
      assert.equal(io.writes, 0, `K1 ${f.name}: nothing written`);
      continue;
    }
    assert.equal(out.written, true, `K1 ${f.name}: a non-canonical text is written in canonical form`);
    assert.ok(out.change.notes.length > 0, `K1 ${f.name}: a note says the text was not in canonical form`);
    const again = await gate(s, io.doc(), { kind: "apply", ops: [] });
    assert.equal(again.unchanged, true, `K1 ${f.name}: the written text is canonical`);
  }
};

/** K10: an unreadable text is refused `<notation>-edit/parse` without its canary, and stays as it was */
const loopK10: Check = async (s) => {
  assert.ok(s.unreadable.length > 0, "K10: the subject has an unreadable text");
  for (const t of s.unreadable) {
    const io = memoryIo(t.text);
    const e = await thrown(() => edit(s, io, s.batch(templateOf(s), 1)));
    assert.ok(e instanceof AppError, `K10 ${t.name}: refused`);
    assert.equal(e.code, `${new KitRun(s).notation()}-edit/parse`, `K10 ${t.name}: the parse refusal`);
    assertNoLeak(`K10 ${t.name}`, refusalText(e), [t.canary]);
    assert.equal(io.doc(), t.text, `K10 ${t.name}: unchanged`);
    assert.equal(io.writes, 0, `K10 ${t.name}: nothing written`);
  }
};

/** K12: the loop on a co-edited document: re-apply, MAX_ATTEMPTS, a pinned conflict, ops made inapplicable, a dry run equals the edit */
const K12: Check = async (s) => {
  const text = lf(s.inapplicable.on);
  const ops = s.batch(text, 1);
  // the co-editor retitles the document, a different title each time
  const titles: string[] = [text];
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    titles.push((await new KitRun(s).apply(titles[i - 1]!, [{ op: "title", name: `Co-edited ${i}` }])).text);
  }
  const chain = (t: string): string => titles[titles.indexOf(t) + 1] ?? t;

  const reapplied = memoryIo(titles[0]!, { conflicts: 1, coEdit: chain });
  const out = await edit(s, reapplied, ops);
  assert.ok(out.ok && out.written, "K12: re-applied on the co-edited text and written");
  assert.equal(out.attempts, 2, "K12: on the second attempt");
  assert.ok(
    out.change.notes.some((n) => /applied to a newer version of the document \(attempt 2\)/.test(n)),
    "K12: the re-application is a note",
  );
  assert.ok(reapplied.doc().includes("Co-edited 1"), "K12: the co-editor's change survives");

  const busy = memoryIo(titles[0]!, { conflicts: MAX_ATTEMPTS, coEdit: chain });
  const gaveUp = await edit(s, busy, ops);
  assert.ok(!gaveUp.ok && gaveUp.conflict, "K12: a document that keeps changing is a conflict");
  assert.equal(gaveUp.attempts, MAX_ATTEMPTS, `K12: after ${MAX_ATTEMPTS} attempts`);

  const pinned = memoryIo(titles[0]!, { conflicts: 1, coEdit: chain });
  const stale = await edit(s, pinned, ops, { baseVersion: baseVersionOf(titles[0]!) });
  assert.ok(!stale.ok && stale.conflict, "K12: a pinned baseVersion turns a co-edit into a conflict");
  assert.equal(pinned.doc(), titles[1], "K12: the pinned edit wrote nothing over the co-edit");

  const gone = memoryIo(text, { conflicts: 1, coEdit: s.inapplicable.coEdit });
  const inapplicable = await edit(s, gone, s.inapplicable.ops);
  assert.ok(!inapplicable.ok && inapplicable.conflict, "K12: ops a co-edit made inapplicable are a conflict");
  assert.match(inapplicable.message, /no longer apply/, "K12: the conflict says why");

  const dry = memoryIo(text);
  const wet = memoryIo(text);
  const dried = await edit(s, dry, ops, { dryRun: true });
  const wetted = await edit(s, wet, ops);
  assert.ok(dried.ok && wetted.ok, "K12: the dry run and the edit answer");
  assert.deepEqual(dried.change, wetted.change, "K12: a dry run reports what the edit does");
  assert.equal(dry.writes, 0, "K12: a dry run writes nothing");
  assert.equal(dry.checks, 1, "K12: a dry run asks the save gate");

  const crlf = text.replaceAll("\n", "\r\n");
  const ended = memoryIo(crlf);
  const unchanged = await edit(s, ended, []);
  assert.ok(unchanged.ok && unchanged.unchanged, "K12: a CRLF text the batch leaves alone is unchanged");
};

/** what a call answers, or what it throws, as data K16 compares: an error by its class and its fields */
async function outcome(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    return { answer: await fn() };
  } catch (e) {
    if (e instanceof AppError) {
      return { appError: { code: e.code, message: e.message, status: e.status, expose: e.expose, details: e.details } };
    }
    if (isEngineRefusal(e)) {
      return { refusal: { code: e.code, message: e.message, category: e.category, details: e.details } };
    }
    const err = e as Error;
    return { error: { class: err?.constructor?.name, name: err?.name, message: err?.message } };
  }
}

/**
 * K16: the worker runner (WorkerRunner of ./node, the engines and their gate in a
 * worker thread) answers as the inline run, byte for byte: the gated attempt
 * (its new text, report and preexisting errors, or its refusal as the same
 * AppError) and the engine's task alone (its output, or its EngineRefusal), on
 * an empty batch, a rename and every layout mode of every text, every catalog
 * example, every provocation, every unreadable text and the text near the cap.
 * The store's save gate (content-core's contentGate) on what a save then gets,
 * each attempt's new text and each unreadable text, answers as inline too, and
 * so do the graph's ids (graphIdsOf) of every text and every new text, which a
 * host reads off its thread to sanitize a change's findings. The worker runs the shipped engines (./engines ENGINES), so the subject's
 * engine is the one registered for its notation.
 */
const K16: Check = async (s) => {
  const notation = new KitRun(s).notation();
  assert.equal(engineFor(ENGINES, notation), s.engine, `K16: the worker runs ${notation}'s registered engine`);
  const cases: { name: string; text: string; task: GateTask; lint: Lint }[] = [];
  for (const f of new KitRun(s).texts(DESIGNIQ_HOST)) {
    cases.push({ name: `${f.name}: an empty batch`, text: f.text, task: { kind: "apply", ops: [] }, lint: "block" });
    const rename = s.rename(f.text);
    if (rename)
      cases.push({ name: `${f.name}: a rename`, text: f.text, task: { kind: "apply", ops: rename }, lint: "block" });
    for (const mode of s.engine.layoutModes) {
      cases.push({ name: `${f.name}: ${mode}`, text: f.text, task: { kind: "layout", mode }, lint: "warn" });
    }
  }
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    cases.push({
      name: `example ${i}`,
      text: new KitRun(s).target(DESIGNIQ_HOST, ex.on),
      task: { kind: "apply", ops: ex.ops },
      lint: "block",
    });
  }
  for (const [code, p] of Object.entries(s.provoke)) {
    cases.push({ name: `refusal ${code}`, text: p.on, task: { kind: "apply", ops: p.ops }, lint: "block" });
  }
  for (const t of s.unreadable) {
    const ops = s.batch(templateOf(s), 1);
    cases.push({ name: `unreadable ${t.name}`, text: t.text, task: { kind: "apply", ops }, lint: "block" });
  }
  cases.push({ name: "near the cap", text: s.large.text(), task: { kind: "apply", ops: s.large.ops }, lint: "warn" });

  const inline = new InlineRunner(registryOf(s));
  const worker = new WorkerRunner();
  try {
    for (const c of cases) {
      const here = await outcome(() => gate(s, c.text, c.task, c.lint));
      const there = await outcome(() => gate(s, c.text, c.task, c.lint, worker));
      assert.deepStrictEqual(there, here, `K16 ${c.name}: the gated attempt in the worker is the inline one`);
      // what a store's save gate then gets: the attempt's new text, or the text its reader refuses
      const saved = (here as { answer?: { text: string; unchanged: boolean } }).answer;
      const offered = saved && !saved.unchanged ? saved.text : c.name.startsWith("unreadable") ? c.text : undefined;
      if (offered !== undefined) {
        const refs = async () => s.refs;
        assert.deepStrictEqual(
          await outcome(() => worker.contentGate(offered, { path: s.path, lint: c.lint, refs })),
          await outcome(() =>
            contentGate(offered, { path: s.path, lint: c.lint, codec: docCodecForPath(s.path), refs }),
          ),
          `K16 ${c.name}: the save gate in the worker is the inline one`,
        );
      }
      // what a host reads to sanitize the findings of a change: the graph's ids of the text and of its new text
      for (const text of offered !== undefined && offered !== c.text ? [c.text, offered] : [c.text]) {
        assert.deepStrictEqual(
          await worker.graphIds(s.path, text),
          graphIdsOf(s.path, text),
          `K16 ${c.name}: the graph's ids in the worker are the inline ones`,
        );
      }
      const ctx = new KitRun(s).context();
      const task: ChangeTask =
        c.task.kind === "apply"
          ? { kind: "apply", notation, text: lf(c.text), ops: c.task.ops, ctx }
          : { kind: "layout", notation, text: lf(c.text), mode: c.task.mode, ctx };
      assert.deepStrictEqual(
        await outcome(() => worker.run(task)),
        await outcome(() => inline.run(task)),
        `K16 ${c.name}: the engine's task in the worker is the inline one`,
      );
    }
  } finally {
    await worker.close();
  }
};

/** an engine check (the kit's ./conformance) through designIQ's host */
const hosted =
  (check: ConformanceCheck): Check =>
  (s) =>
    check(s, DESIGNIQ_HOST);

/** every check of the kit, by its number: K1 and K10 run their engine check, then their loop half */
export const KIT: Readonly<Record<string, Check>> = {
  K1: async (s) => {
    await CONFORMANCE.K1(s, DESIGNIQ_HOST);
    await loopK1(s);
  },
  K2: hosted(CONFORMANCE.K2),
  K3: hosted(CONFORMANCE.K3),
  K4: hosted(CONFORMANCE.K4),
  K5: hosted(CONFORMANCE.K5),
  K6: hosted(CONFORMANCE.K6),
  K7: hosted(CONFORMANCE.K7),
  K8: hosted(CONFORMANCE.K8),
  K9: hosted(CONFORMANCE.K9),
  K10: async (s) => {
    await CONFORMANCE.K10(s, DESIGNIQ_HOST);
    await loopK10(s);
  },
  K11: hosted(CONFORMANCE.K11),
  K12,
  K13: hosted(CONFORMANCE.K13),
  K14: hosted(CONFORMANCE.K14),
  K15: hosted(CONFORMANCE.K15),
  K16,
  K17: hosted(CONFORMANCE.K17),
  K18: hosted(CONFORMANCE.K18),
};
