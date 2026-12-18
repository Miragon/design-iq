/**
 * The engine kit (docs/local-designiq-phase-2.md, section 7): the checks K1 to K15
 * every model engine passes, as functions over a KitSubject (the engine, its
 * fixtures and the few hooks only its notation can answer). Not a test file
 * itself: each engine's `test/engine-kit-<notation>.test.ts`, directly in test/
 * (kit-collected.test.ts), runs every check of KIT on its subject.
 *
 * A check runs the engine as a host does: through the gate (gatedApply, with an
 * InlineRunner over a registry of this engine alone) or the whole change loop
 * (editModel over an in-memory io), and throws an AssertionError that names the
 * check, the fixture and the op index or id, never a fixture's text or a canary.
 * K16 runs the same attempts through the worker runner designIQ local runs the
 * engines on (WorkerRunner of ./node, which loads the shipped registry, ENGINES, in
 * its thread) and holds its answers to the inline ones, byte for byte, the store's
 * save gate on what a save then gets and the graph's ids a host reads included.
 * K17 holds the lines to what changed: a drawing line that says an element moved
 * names one whose box moved, and an answer that changes nothing has no line of
 * change, a move sent again where it put what it moves included. K18 holds an
 * add and a move to one gap: a line that places an element next to a neighbour
 * puts it where a move of it next to that neighbour leaves it.
 *
 * What a host adds on top stays the host's to test: designIQ local's fitLists
 * and its ANSWER_LIMIT, its store's line endings and its sanitizer have their own
 * tests (apps/local); K9 here holds a report to what fitLists can cut (string
 * lines of at most LINE_CAP characters, no other values), and K12 the loop's
 * line-ending rule to LF.
 */
import assert from "node:assert/strict";

import { baseVersionOf, contentGate, type PutOutcome, type RefContext, type SaveCheck } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { byId } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";

import { droppedFields } from "../src/core/fields.ts";
import { ENGINES } from "../src/engines.ts";
import {
  type Applied,
  type BehaviourDiff,
  type BpmnEngineRunner,
  catalogNamesOf,
  catalogText,
  type ChangeRunner,
  type ChangeTask,
  editModel,
  type EngineContext,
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
  type ModelEngine,
  type ToolWords,
} from "../src/index.ts";
import { cut } from "../src/kit/report.ts";
import { WorkerRunner } from "../src/node.ts";

/** a batch of operations, as a caller sends it */
export type Ops = readonly Record<string, unknown>[];

/** what a host reads of a change's effect on the stored behaviour (DMN: a decision's test cases), ModelEditIo.behaviour */
export type KitBehaviour = (path: string, before: string, after: string) => Promise<BehaviourDiff | undefined>;

/** a text the kit runs under a name; the name is what a failure says, never the text */
export interface KitText {
  readonly name: string;
  readonly text: string;
}

export interface KitFixture extends KitText {
  /** an empty batch leaves it as it is (after LF normalization): it is in the engine's canonical form */
  readonly canonical: boolean;
  /** K11: it carries foreign fields (keys the format does not know) */
  readonly foreign?: boolean;
}

/** an element's box: K6 to K8 compare them, by layer */
export interface Box {
  readonly id: string;
  /** the boxes of one layer must not overlap (Team Topology interactions sit on their teams: another layer) */
  readonly layer: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface KitSubject {
  readonly engine: ModelEngine;
  /** a path of the notation every text runs under ("kit/map.cm.json") */
  readonly path: string;
  /** every fixture of the notation; the kit adds templateFor's text and a CRLF copy of the first canonical one */
  readonly fixtures: readonly KitFixture[];
  /**
   * whether templateFor's text is in the engine's canonical form (the default): a notation whose
   * template a modeler's own writer would reformat (DMN: dmn-moddle drops the default hit policy and
   * an unused namespace) says false, and K1 holds the template to the non-canonical text's rule
   */
  readonly templateCanonical?: boolean;
  /** K2: a `set` of an element's name to the name it has; undefined where the text has no element */
  readonly noop: (text: string) => Ops | undefined;
  /** K5: a `set` of an element's name to a new one; undefined where the text has no element */
  readonly rename: (text: string) => Ops | undefined;
  /** K6 to K8: the boxes of a text */
  readonly boxes: (text: string) => readonly Box[];
  /**
   * K9: texts with canaries where no result may show them (positions, sizes,
   * colours, foreign fields, ...); no part of a canary KIT_CANARY_PART characters
   * long may show either, so a canary repeats no such part of the engine's own words.
   * `batches`: operations of the text's own, on the elements that carry the
   * canaries, run besides the batches every canaried text gets
   */
  readonly canaried: readonly (KitText & { readonly canaries: readonly string[]; readonly batches?: readonly Ops[] })[];
  /** K9: a batch of `n` operations that applies to `text` */
  readonly batch: (text: string, n: number) => Ops;
  /** K10: texts the engine cannot read, each with a canary (where the parser fails, as K9's) */
  readonly unreadable: readonly (KitText & { readonly canary: string })[];
  /** K12: operations on `on`, and a co-editor's change that makes them inapplicable (removes what they name) */
  readonly inapplicable: { readonly on: string; readonly ops: Ops; readonly coEdit: (text: string) => string };
  /** K13: a synthetic text near KIT_MAX_DOC_BYTES, and one operation for it */
  readonly large: { readonly text: () => string; readonly ops: Ops; readonly boundMs?: number };
  /**
   * K15: per refusal code of the catalog, a text and a batch that provoke it; a code the loop's
   * behaviour step gives (DMN: tests-would-fail) carries the host's `behaviour`, and its batch runs
   * through the whole loop (kitEdit) instead of the gate alone
   */
  readonly provoke: Readonly<
    Record<string, { readonly on: string; readonly ops: Ops; readonly behaviour?: KitBehaviour }>
  >;
  /** the listed models and the models folder every run is handed (EngineContext.refs): the board checks its model nodes against them */
  readonly refs?: RefContext;
  /**
   * K17: moves of the notation's own, on texts of its own, besides a move of each
   * box next to each other one: where a move changes an element's order, not its
   * box (DMN: rules and columns), or where a move into the place an element has
   * is reachable on a text made for it only (Value Chain: a step that stands
   * after another, out of its chain)
   */
  readonly moves?: readonly (KitText & { readonly batches: readonly Ops[] })[];
}

export type Check = (subject: KitSubject) => Promise<void>;

/** the host's tool names (designIQ local's) */
export const KIT_WORDS: ToolWords = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
  validate: "validate",
};

/** designIQ local's size cap (apps/local/src/adapters/fs/store.ts MAX_DOC_BYTES) */
export const KIT_MAX_DOC_BYTES = 8_000_000;
/** K13: one attempt near the cap (docs/local-designiq-phase-2.md, G9: proposed, fixed by the first engine) */
export const KIT_BOUND_MS = 2_000;
/**
 * windows-latest runs these tests two to four times slower than ubuntu-latest and twice as slow
 * from one run to the next: the Context Map engine's title attempt on the large map took 1,040 ms
 * on PR 3's first run and 2,147 ms on PR 9a's. A timing bound there gets this factor; on Linux
 * and macOS it holds as set (G9's 2 s for K13).
 */
export const KIT_SLOW_RUNNER_FACTOR = 2.5;

/** the bound a timing test holds on `platform` (this runner's by default) */
export function kitBoundOn(ms: number, platform: NodeJS.Platform = process.platform): number {
  return platform === "win32" ? ms * KIT_SLOW_RUNNER_FACTOR : ms;
}

/**
 * The clock a timing test holds to its bound. A CI runner shares its cores with the other test files, which once
 * doubled a K13 time on the clock (2,019 ms, then 4,667, of one DMN table at one commit), so a bound holds the time
 * the work's own thread ran ("thread", process.threadCpuUsage): other processes add nothing to it, though a core or a
 * cache it shares with them still slows it somewhat.
 * Work that runs in a worker thread barely shows in the time of the thread that waits for it: it is held to the CPU
 * time of every thread of the process ("process", process.cpuUsage, the garbage collector's included), or to the
 * clock where what is bounded is a time that passes, a time limit ("wall").
 */
export type KitClock = "thread" | "process" | "wall";

/** what kitTimed measured */
export interface KitTiming<T> {
  /** what the first run answered */
  readonly out: T;
  /** the shortest time of a run on the bound's clock, in ms */
  readonly ms: number;
  /** the shortest time of a run on the clock, in ms */
  readonly wall: number;
  /** how many runs it took: more than one only where a run took the bound or longer */
  readonly runs: number;
  /** the clock `ms` is of: the wall clock where the Node or the system cannot tell a thread's time */
  readonly clock: KitClock;
}

/** the time the calling thread ran, in ms; none where the Node (threadCpuUsage came with 22.19) or the system cannot say */
const threadMs = ((): (() => number) | undefined => {
  if (typeof process.threadCpuUsage !== "function") return undefined;
  const read = (): number => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  try {
    read();
    return read;
  } catch {
    return undefined;
  }
})();

/** the time every thread of the process ran, in ms */
const processMs = (): number => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

/** what kitTimed runs on and how: the clock (the calling thread's by default) and the input of each run */
export interface KitTimedOptions<I> {
  readonly clock?: KitClock;
  /** what the first run works on */
  readonly input?: I;
  /**
   * a fresh copy of `input` for each run after the first, made before the clock starts: where a run could leave
   * something on its input that spares the next one work (an index, words worked out, a parsed tree)
   */
  readonly fresh?: (input: NoInfer<I>) => NoInfer<I>;
}

/**
 * The time `work` takes on the options' clock, held to `bound` as K13 holds it (docs/local-designiq-phase-2.md G9).
 * A run that takes the bound or longer is timed again, up to three runs, and the fastest counts: a busy runner slows
 * one run, a slow engine every run. A run again does the same work: on a text, which no run changes, or on a fresh
 * copy of its input (`fresh`).
 */
export async function kitTimed<T, I = undefined>(
  bound: number,
  work: (input: I) => T | Promise<T>,
  options: KitTimedOptions<I> = {},
): Promise<KitTiming<T>> {
  const wanted = options.clock ?? "thread";
  const clock: KitClock = wanted === "thread" && threadMs === undefined ? "wall" : wanted;
  const read = clock === "thread" ? threadMs! : clock === "process" ? processMs : () => performance.now();
  const { fresh } = options;
  const given = options.input as I;
  let first: { out: T } | undefined;
  let ms = Infinity;
  let wall = Infinity;
  let runs = 0;
  while (runs < 3 && ms >= bound) {
    const input = runs > 0 && fresh ? fresh(given) : given;
    runs++;
    const clockStarted = performance.now();
    const started = read();
    const out = await work(input);
    ms = Math.min(ms, Math.round(read() - started));
    wall = Math.min(wall, Math.round(performance.now() - clockStarted));
    first ??= { out };
  }
  return { out: first!.out, ms, wall, runs, clock };
}

/** a timing in words: its time, the clock's beside it where that is another, and how many runs it took */
export function kitTook({ ms, wall, runs, clock }: KitTiming<unknown>): string {
  const of = runs > 1 ? `the fastest of ${runs} runs` : "";
  if (clock === "wall") return of ? `${ms} ms (${of})` : `${ms} ms`;
  const cpu = clock === "thread" ? "of the thread's CPU time" : "of CPU time";
  return `${ms} ms ${cpu} (${wall} ms on the clock${of ? `, ${of}` : ""})`;
}

/** K9: a host cuts a line longer than this (apps/local/src/domain/answer.ts LINE_CAP) */
export const KIT_LINE_CAP = 400;
/** K14: the rendered catalog of a notation stays at most this long */
export const KIT_CATALOG_CAP = 3_000;

/** file syntax no report or refusal may carry (apps/local/test/mcp-session.ts FILE_SYNTAX) */
export const KIT_FILE_SYNTAX: readonly (string | RegExp)[] = [
  "<bpmn:",
  "<dmn:",
  "<?xml",
  "<definitions",
  '"waypoints"',
  '"position"',
  '"bounds"',
  '{"kind":"node"',
  /\[\d+(\.\d+)?, ?\d+(\.\d+)?\]/,
];

/** an id of nanoid's shape: 21 characters of its alphabet with upper case, lower case and a digit */
const NANOID = /(?:^|[_-])(?=[A-Za-z0-9_-]{21}$)(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;

// ── running an engine as a host does ────────────────────────────────────────

const notationOf = (s: KitSubject): string => s.engine.notation;
const registryOf = (s: KitSubject): EngineRegistry => ({ [notationOf(s)]: s.engine });
const contextOf = (s: KitSubject): EngineContext => ({
  path: s.path,
  ...(s.refs ? { refs: s.refs } : {}),
  words: KIT_WORDS,
});

/** the notation's template */
export function templateOf(s: KitSubject): string {
  const text = templateFor(notationOf(s), "kit", "Kit");
  assert.ok(text !== undefined, `${notationOf(s)}: the notation has a template`);
  return text;
}

/** every text the kit runs a check on: the template, the fixtures and a CRLF copy of the first canonical one */
function texts(s: KitSubject): KitFixture[] {
  const first = s.fixtures.find((f) => f.canonical);
  return [
    { name: "template", text: templateOf(s), canonical: s.templateCanonical ?? true },
    ...s.fixtures,
    ...(first ? [{ ...first, name: `${first.name} (CRLF)`, text: first.text.replaceAll("\n", "\r\n") }] : []),
  ];
}

/** an example's target text */
function targetOf(s: KitSubject, on: string): string {
  if (on === "template") return templateOf(s);
  const fixture = s.fixtures.find((f) => f.name === on);
  assert.ok(fixture, `${notationOf(s)}: an example names the fixture ${on}, which the subject has`);
  return fixture.text;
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
    notation: notationOf(s),
    engine: s.engine,
    runner,
    task,
    path: s.path,
    lint,
    ...(s.refs ? { refs: s.refs } : {}),
    words: KIT_WORDS,
  });
}

const apply = (s: KitSubject, text: string, ops: Ops): Promise<EngineOutput> =>
  s.engine.apply(lf(text), ops, contextOf(s));

/** the error a call throws, or undefined when it answers */
async function thrown(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
    return undefined;
  } catch (e) {
    return e;
  }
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
function graphIds(s: KitSubject, text: string): Set<string> {
  const graph = extractModelGraph(notationOf(s), lf(text));
  assert.ok(graph, `${notationOf(s)}: the notation has a model graph`);
  return new Set([...graph.nodes.map((n) => n.id), ...graph.edges.map((e) => e.id)]);
}

const boxKey = (b: Box): string => `${b.layer} ${b.x} ${b.y} ${b.width} ${b.height}`;

/** the pairs of boxes of one layer that overlap (a shared edge is no overlap) */
function overlaps(boxes: readonly Box[]): Set<string> {
  const out = new Set<string>();
  const sorted = [...boxes].sort((a, b) => a.id.localeCompare(b.id));
  for (const [i, a] of sorted.entries()) {
    for (const b of sorted.slice(i + 1)) {
      if (a.layer !== b.layer) continue;
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      if (!apart) out.add(`${a.id} ${b.id}`);
    }
  }
  return out;
}

/** `id` as a word of `line` */
const names = (line: string, id: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_$-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`).test(line);

/** a catalog id pattern ("ctx_<slug>", "rel_<up>_<down>") as a regular expression */
function idPattern(pattern: string): RegExp {
  const parts = pattern.split(/<[^>]+>/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join("[A-Za-z0-9_.-]+")}$`);
}

/**
 * The keys an op's documented line names: space-separated words at depth 0, each
 * a key with an optional `*` (required) and `(values)`, `{keys}` or `[values]`
 * after it; after two spaces, free text.
 */
export function docKeys(doc: string): { key: string; required: boolean }[] {
  const tokens: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < doc.length; i++) {
    const c = doc[i]!;
    if (depth === 0 && c === " ") {
      if (doc[i + 1] === " ") break;
      if (current !== "") tokens.push(current);
      current = "";
      continue;
    }
    if ("({[".includes(c)) depth++;
    if (")}]".includes(c)) depth--;
    current += c;
  }
  if (current !== "") tokens.push(current);
  return tokens.map((t) => {
    const m = /^([A-Za-z$][A-Za-z0-9]*)(\*?)/.exec(t);
    assert.ok(m, `the documented word ${t} starts with a key`);
    return { key: m[1]!, required: m[2] === "*" };
  });
}

/** whether a schema value (zod) is optional, where it says so */
function optionalOf(value: unknown): boolean | undefined {
  const v = value as { isOptional?: () => boolean } | null;
  return typeof v?.isOptional === "function" ? v.isOptional() : undefined;
}

/** an AppError's text and details: what a host shows of a refusal */
const refusalText = (e: unknown): string =>
  e instanceof AppError ? `${e.code}\n${e.message}\n${JSON.stringify(e.details ?? {})}` : String(e);

/**
 * K9, K10: the shortest part of a canary that counts as a leak. A parser's
 * message quotes a few characters around the error (JSON.parse about ten on
 * either side: `..." "title": DIQkitcana"...`), so a check for the whole canary
 * misses it; every part of this length or longer is looked for.
 */
export const KIT_CANARY_PART = 8;

/** every part of `canary` KIT_CANARY_PART characters long: a longer part holds one of them */
const canaryParts = (canary: string): string[] =>
  canary.length <= KIT_CANARY_PART
    ? [canary]
    : Array.from({ length: canary.length - KIT_CANARY_PART + 1 }, (_, i) => canary.slice(i, i + KIT_CANARY_PART));

function assertNoLeak(where: string, shown: string, canaries: readonly string[]): void {
  for (const c of canaries) {
    assert.ok(!shown.includes(c), `${where}: a canary in what the host shows`);
    assert.ok(
      !canaryParts(c).some((part) => shown.includes(part)),
      `${where}: a part of a canary in what the host shows`,
    );
  }
  for (const syntax of KIT_FILE_SYNTAX) {
    const hit = typeof syntax === "string" ? shown.includes(syntax) : syntax.test(shown);
    assert.ok(!hit, `${where}: file syntax (${String(syntax)}) in what the host shows`);
  }
}

// ── the checks ──────────────────────────────────────────────────────────────

/** K1: an empty batch on a canonical text is unchanged and writes nothing (CRLF too); a non-canonical one is normalized with a note */
const K1: Check = async (s) => {
  for (const f of texts(s)) {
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

/** K2: a set of a name to its current value is unchanged */
const K2: Check = async (s) => {
  let ran = 0;
  for (const f of texts(s).filter((t) => t.canonical)) {
    const ops = s.noop(f.text);
    if (ops === undefined) continue;
    ran++;
    const out = await gate(s, f.text, { kind: "apply", ops });
    assert.equal(out.unchanged, true, `K2 ${f.name}: a no-op set is unchanged`);
  }
  assert.ok(ran > 0, "K2: a fixture has an element to set");
};

/** K3: every catalog example applies to its target: no added ERROR, the gate takes it, something changes */
const K3: Check = async (s) => {
  const { examples } = s.engine.catalog;
  assert.ok(examples.length >= 2, "K3: the catalog has two examples");
  for (const [i, ex] of examples.entries()) {
    const text = targetOf(s, ex.on);
    const out = await gate(s, text, { kind: "apply", ops: ex.ops });
    assert.equal(out.unchanged, false, `K3 example ${i}: it changes ${ex.on}`);
    const before = (checkModel(lf(text), { path: s.path, notation: notationOf(s) }) ?? []).filter(
      (f) => f.severity === "ERROR",
    ).length;
    const after = (checkModel(out.text, { path: s.path, notation: notationOf(s) }) ?? []).filter(
      (f) => f.severity === "ERROR",
    ).length;
    assert.ok(after <= before, `K3 example ${i}: no error added on ${ex.on}`);
  }
};

/** K4: the same batch twice gives the same bytes and report; new ids match the catalog's patterns, none is nanoid's shape */
const K4: Check = async (s) => {
  const patterns = s.engine.catalog.ids.map(idPattern);
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = targetOf(s, ex.on);
    const a = await gate(s, text, { kind: "apply", ops: ex.ops });
    const b = await gate(s, text, { kind: "apply", ops: ex.ops });
    assert.equal(a.text, b.text, `K4 example ${i}: the same bytes twice`);
    assert.deepEqual(a.report, b.report, `K4 example ${i}: the same report twice`);
    for (const id of a.ids.created) {
      assert.ok(!NANOID.test(id), `K4 example ${i}: the new id ${id} is not of nanoid's shape`);
      assert.ok(
        patterns.some((p) => p.test(id)),
        `K4 example ${i}: the new id ${id} matches an id pattern of the catalog`,
      );
    }
  }
};

/** K5: every id an example does not remove survives it; a rename changes no id */
const K5: Check = async (s) => {
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = targetOf(s, ex.on);
    const out = await apply(s, text, ex.ops);
    const removed = new Set(out.ids.removed);
    const after = graphIds(s, out.text);
    for (const id of graphIds(s, text)) {
      if (!removed.has(id)) assert.ok(after.has(id), `K5 example ${i}: ${id} survives`);
    }
  }
  let ran = 0;
  for (const f of texts(s)) {
    const ops = s.rename(f.text);
    if (ops === undefined) continue;
    ran++;
    const out = await apply(s, f.text, ops);
    assert.equal(out.unchanged, false, `K5 ${f.name}: the rename changes the text`);
    assert.deepEqual(
      [...graphIds(s, out.text)].sort(),
      [...graphIds(s, f.text)].sort(),
      `K5 ${f.name}: a rename changes no id`,
    );
  }
  assert.ok(ran > 0, "K5: a fixture has an element to rename");
};

/** K6: an add then a remove of what it created gives the input back, where the add moved nothing else */
const K6: Check = async (s) => {
  let ran = 0;
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = lf(targetOf(s, ex.on));
    const canonical = (await apply(s, text, [])).text;
    const added = await apply(s, canonical, ex.ops);
    if (added.ids.created.length === 0) continue;
    const created = new Set(added.ids.created);
    const before = new Map(s.boxes(canonical).map((b) => [b.id, boxKey(b)]));
    const moved = s.boxes(added.text).some((b) => !created.has(b.id) && before.get(b.id) !== boxKey(b));
    const changedOther =
      added.ids.changed.length + added.ids.removed.length + added.report.changed.length + added.report.removed.length >
      0;
    if (moved || changedOther) continue;
    ran++;
    const removed = await apply(s, added.text, [{ op: "remove", ids: [...created], ifExists: true }]);
    assert.equal(removed.text, canonical, `K6 example ${i}: removing what it created gives ${ex.on} back`);
  }
  assert.ok(ran > 0, "K6: an example adds without moving anything else");
};

/** an answer K7, K8 and K17 look at; `steps`: the ops of its batch, 1 for a layout mode */
interface Change {
  readonly where: string;
  readonly before: string;
  readonly out: Applied;
  readonly steps: number;
}

/** the outputs K7, K8 and K17 look at: every example on its target, every layout mode on every text */
async function changes(s: KitSubject): Promise<Change[]> {
  const out: Change[] = [];
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = targetOf(s, ex.on);
    out.push({
      where: `example ${i}`,
      before: lf(text),
      out: await gate(s, text, { kind: "apply", ops: ex.ops }),
      steps: ex.ops.length,
    });
  }
  for (const f of texts(s)) {
    for (const mode of s.engine.layoutModes) {
      let laid: Applied;
      try {
        laid = await gate(s, f.text, { kind: "layout", mode });
      } catch (e) {
        // a mode may refuse a text it cannot lay out (Team Topology: a pair it would break); an engine bug is a 500
        if (e instanceof AppError && e.status < 500) continue;
        throw e;
      }
      out.push({ where: `${mode} on ${f.name}`, before: lf(f.text), out: laid, steps: 1 });
    }
  }
  return out;
}

/** K7: no overlap within a layer that a change added; after tidy and redraw none at all */
const K7: Check = async (s) => {
  for (const c of await changes(s)) {
    const before = overlaps(s.boxes(c.before));
    const after = overlaps(s.boxes(c.out.text));
    for (const pair of after) assert.ok(before.has(pair), `K7 ${c.where}: no overlap added (${pair})`);
    if (/^(tidy|redraw) /.test(c.where)) assert.equal(after.size, 0, `K7 ${c.where}: no overlap left`);
  }
};

/** K8: the graph changes by the declared ids (the gate's safety net), and every box that moved is created or named in format */
const K8: Check = async (s) => {
  for (const c of await changes(s)) {
    const before = new Map(s.boxes(c.before).map((b) => [b.id, boxKey(b)]));
    const created = new Set(c.out.ids.created);
    const format = c.out.report.format ?? [];
    for (const b of s.boxes(c.out.text)) {
      if (created.has(b.id) || before.get(b.id) === boxKey(b) || !before.has(b.id)) continue;
      assert.ok(
        format.some((line) => names(line, b.id)),
        `K8 ${c.where}: ${b.id} moved and the report's format names it`,
      );
    }
  }
};

/** K9: no canary and no file syntax in any report or refusal; a 50-op batch is lines a host can cut */
const K9: Check = async (s) => {
  for (const t of s.canaried) {
    const batches: Ops[] = [
      [],
      ...[s.noop(t.text), s.rename(t.text)].filter((o): o is Ops => o !== undefined),
      s.batch(t.text, 50),
      ...s.engine.catalog.examples.map((e) => e.ops),
      ...Object.values(s.provoke).map((p) => p.ops),
      ...(t.batches ?? []),
    ];
    const tasks: GateTask[] = [
      ...batches.map((ops): GateTask => ({ kind: "apply", ops })),
      ...s.engine.layoutModes.map((mode): GateTask => ({ kind: "layout", mode })),
    ];
    for (const [i, task] of tasks.entries()) {
      let shown: string;
      try {
        const out = await gate(s, t.text, task, "warn");
        shown = JSON.stringify(out.report);
      } catch (e) {
        shown = refusalText(e);
      }
      assertNoLeak(`K9 ${t.name} task ${i}`, shown, t.canaries);
    }
    const big = await gate(s, t.text, { kind: "apply", ops: s.batch(t.text, 50) }, "warn");
    for (const [key, value] of Object.entries(big.report)) {
      const lines = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
      for (const line of lines) {
        assert.equal(typeof line, "string", `K9 ${t.name}: the 50-op report's ${key} holds lines only`);
        assert.ok(
          (line as string).length <= KIT_LINE_CAP,
          `K9 ${t.name}: a line of the 50-op report's ${key} fits ${KIT_LINE_CAP}`,
        );
      }
    }
  }
};

/** K10: an unreadable text is refused `<notation>-edit/parse` without its canary, and stays as it was */
const K10: Check = async (s) => {
  assert.ok(s.unreadable.length > 0, "K10: the subject has an unreadable text");
  for (const t of s.unreadable) {
    const io = memoryIo(t.text);
    const e = await thrown(() => edit(s, io, s.batch(templateOf(s), 1)));
    assert.ok(e instanceof AppError, `K10 ${t.name}: refused`);
    assert.equal(e.code, `${notationOf(s)}-edit/parse`, `K10 ${t.name}: the parse refusal`);
    assertNoLeak(`K10 ${t.name}`, refusalText(e), [t.canary]);
    assert.equal(io.doc(), t.text, `K10 ${t.name}: unchanged`);
    assert.equal(io.writes, 0, `K10 ${t.name}: nothing written`);
  }
};

/** K11: the foreign fields the format keeps survive a change; a drop inside a position or size is a note with a count */
const K11: Check = async (s) => {
  const descriptor = byId(notationOf(s));
  const foreign = s.fixtures.filter((f) => f.foreign);
  assert.ok(foreign.length > 0, "K11: the subject has a fixture with foreign fields");
  for (const f of foreign) {
    const out = await gate(s, f.text, { kind: "apply", ops: [{ op: "title", name: "Kit title" }] });
    assert.equal(out.unchanged, false, `K11 ${f.name}: the title changed`);
    if (descriptor?.mediaKind !== "json" || descriptor.docShape !== "text") continue;
    const dropped = droppedFields(JSON.parse(lf(f.text)), JSON.parse(out.text), new Set());
    for (const [place, n] of dropped) {
      assert.ok(/^inside an? (position|size)$/.test(place), `K11 ${f.name}: ${n} dropped ${place}`);
    }
    if (dropped.size > 0) {
      assert.ok(
        out.report.notes.some((n) => /^the write drops \d+ fields? /.test(n)),
        `K11 ${f.name}: the drop is a note with a count`,
      );
    }
  }
};

/** K12: the loop on a co-edited document: re-apply, MAX_ATTEMPTS, a pinned conflict, ops made inapplicable, a dry run equals the edit */
const K12: Check = async (s) => {
  const text = lf(s.inapplicable.on);
  const ops = s.batch(text, 1);
  // the co-editor retitles the document, a different title each time
  const titles: string[] = [text];
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    titles.push((await apply(s, titles[i - 1]!, [{ op: "title", name: `Co-edited ${i}` }])).text);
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

/** K13: one attempt near the size cap stays under the bound */
const K13: Check = async (s) => {
  const text = s.large.text();
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, "K13: the text lies near the cap");
  const bound = kitBoundOn(s.large.boundMs ?? KIT_BOUND_MS);
  // the gate runs the engine inline, on this thread
  const timing = await kitTimed(bound, () => gate(s, text, { kind: "apply", ops: s.large.ops }, "warn"));
  assert.equal(timing.out.unchanged, false, "K13: the operation changed the large text");
  assert.ok(timing.ms < bound, `K13: one attempt near the cap took ${kitTook(timing)}, the bound is ${bound} ms`);
};

/** K14: the catalog documents exactly the keys its schemas take, and renders within KIT_CATALOG_CAP */
const K14: Check = async (s) => {
  const { ops } = s.engine.catalog;
  assert.ok(ops.length > 0, "K14: the catalog has operations");
  assert.equal(new Set(ops.map((o) => o.op)).size, ops.length, "K14: every operation once");
  for (const o of ops) {
    const documented = docKeys(o.doc);
    const keys = Object.keys(o.schema.shape).filter((k) => k !== "op");
    assert.deepEqual(
      documented.map((d) => d.key).sort(),
      [...keys].sort(),
      `K14 ${o.op}: the documented keys are the schema's`,
    );
    for (const d of documented) {
      const optional = optionalOf(o.schema.shape[d.key]);
      if (optional !== undefined) assert.equal(d.required, !optional, `K14 ${o.op}: ${d.key} required as documented`);
    }
  }
  const text = catalogText(s.engine, KIT_WORDS, catalogNamesOf(notationOf(s)));
  assert.ok(text.length <= KIT_CATALOG_CAP, `K14: the catalog renders in ${text.length} characters`);
  for (const o of ops) assert.ok(text.includes(o.op), `K14: the rendered catalog names ${o.op}`);
  for (const mode of s.engine.layoutModes) assert.ok(text.includes(mode), `K14: it names the layout mode ${mode}`);
};

/** K15: every refusal code of the catalog has a batch that provokes it */
const K15: Check = async (s) => {
  const { refusals } = s.engine.catalog;
  assert.deepEqual(Object.keys(s.provoke).sort(), [...refusals].sort(), "K15: a provocation per refusal code");
  for (const code of refusals) {
    const p = s.provoke[code]!;
    const behaviour = p.behaviour;
    const e = await thrown(() =>
      behaviour ? kitEdit(s, p.on, p.ops, { behaviour }) : gate(s, p.on, { kind: "apply", ops: p.ops }),
    );
    assert.ok(e instanceof AppError, `K15 ${code}: refused`);
    assert.equal(e.code, `${notationOf(s)}-edit/${code}`, `K15 ${code}: the code`);
  }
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
  const notation = notationOf(s);
  assert.equal(engineFor(ENGINES, notation), s.engine, `K16: the worker runs ${notation}'s registered engine`);
  const cases: { name: string; text: string; task: GateTask; lint: Lint }[] = [];
  for (const f of texts(s)) {
    cases.push({ name: `${f.name}: an empty batch`, text: f.text, task: { kind: "apply", ops: [] }, lint: "block" });
    const rename = s.rename(f.text);
    if (rename)
      cases.push({ name: `${f.name}: a rename`, text: f.text, task: { kind: "apply", ops: rename }, lint: "block" });
    for (const mode of s.engine.layoutModes) {
      cases.push({ name: `${f.name}: ${mode}`, text: f.text, task: { kind: "layout", mode }, lint: "warn" });
    }
  }
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    cases.push({ name: `example ${i}`, text: targetOf(s, ex.on), task: { kind: "apply", ops: ex.ops }, lint: "block" });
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
      const ctx = contextOf(s);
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

/** K17: at most this many elements of a text move, each next to each other one: a large fixture stays quick */
const KIT_MOVERS = 14;

/**
 * The words a drawing line opens with when it says that an element's place, size
 * or route changed, and the element it names, cut as the line cuts it: "moved
 * team_a right of team_b", "re-seated int_a_b on ...", "rounded ctx_a's position
 * ...", "grew n_group to hold n_a". A line that says an element stayed ("put n_a
 * into n_group, where it was") opens with another word.
 */
const MOVED_LINE =
  /^(?:moved|pushed|placed|re-seated|seated|widened|redrew|drew|re-routed|rounded|grew) (\S+?)(?:'s)?(?=[ ,;]|$)/;

/** whether a schema value takes an id (a string) */
const takesId = (value: unknown): boolean =>
  (value as { safeParse?: (v: unknown) => { success: boolean } }).safeParse?.("kit_id").success === true;

/**
 * K17's moves on `text`: each of its first KIT_MOVERS elements by id next to each
 * other one, by every neighbour key of the catalog's `move` that takes an id;
 * none for an engine without a move
 */
function movesOn(s: KitSubject, text: string): Ops[] {
  const move = s.engine.catalog.ops.find((o) => o.op === "move");
  if (move === undefined) return [];
  const keys = Object.keys(move.schema.shape).filter(
    (k) => k !== "ids" && s.engine.catalog.placement.includes(k) && takesId(move.schema.shape[k]),
  );
  const ids = [...new Set(s.boxes(text).map((b) => b.id))].sort().slice(0, KIT_MOVERS);
  return ids.flatMap((id) =>
    ids
      .filter((anchor) => anchor !== id)
      .flatMap((anchor) => keys.map((k) => [{ op: "move", ids: [id], [k]: anchor }])),
  );
}

/** a move on a text through the gate, or undefined where the engine refuses it; one it fails on (a 500) throws */
async function moved(s: KitSubject, text: string, ops: Ops): Promise<Applied | undefined> {
  try {
    return await gate(s, text, { kind: "apply", ops }, "warn");
  } catch (e) {
    if (e instanceof AppError && e.status < 500) return undefined;
    throw e;
  }
}

/**
 * K17: a line says only what changed. An answer that leaves the text as it was
 * has no line of change (created, changed, removed or format), and every format
 * line of a one-step answer (one op, or a layout mode) that says an element moved
 * (MOVED_LINE) names a new element or one whose box changed: over every example,
 * every layout mode, a move of each element next to each other one by every
 * neighbour key of the catalog's move (movesOn) on every text and every canaried
 * one (their ids past the cut included), the subject's own moves, and each of
 * these moves sent again on what it gave, where the element stands already. A
 * line names an id as the outline cuts it. In a batch of more ops a later op may
 * put an element back where an earlier one took it from, each line saying its
 * own op, so there only the first holds. A move the engine refuses is no answer;
 * one it fails on (a 500) fails the check.
 */
const K17: Check = async (s) => {
  const answers = await changes(s);
  const moves = [
    ...[...texts(s), ...s.canaried].map((f) => ({ ...f, batches: movesOn(s, f.text) })),
    ...(s.moves ?? []).map((m) => ({ ...m, name: `${m.name} (own moves)` })),
  ];
  for (const f of moves) {
    for (const ops of f.batches) {
      const where = `${JSON.stringify(ops[0])} on ${f.name}`;
      const out = await moved(s, f.text, ops);
      if (out === undefined) continue;
      answers.push({ where, before: lf(f.text), out, steps: ops.length });
      if (out.unchanged) continue;
      // the same move again, where it put what it moves
      const again = await moved(s, out.text, ops);
      if (again !== undefined)
        answers.push({ where: `${where}, again`, before: out.text, out: again, steps: ops.length });
    }
  }
  assert.ok(answers.length > 0, "K17: the engine answers something to check");
  for (const c of answers) {
    const format = c.out.report.format ?? [];
    if (c.out.unchanged) {
      const { created, changed, removed } = c.out.report;
      assert.deepEqual(
        { created, changed, removed, format },
        { created: [], changed: [], removed: [], format: [] },
        `K17 ${c.where}: an answer that changes nothing has no line of change`,
      );
    }
    if (c.steps !== 1) continue;
    const before = new Map(s.boxes(c.before).map((b) => [b.id, boxKey(b)]));
    const after = new Map(s.boxes(c.out.text).map((b) => [b.id, boxKey(b)]));
    // a line names an id as the outline cuts it
    const byLine = new Map([...before.keys()].map((id) => [cut(id), id]));
    for (const line of format) {
      const named = MOVED_LINE.exec(line)?.[1];
      const id = named === undefined ? undefined : (byLine.get(named) ?? named);
      if (id === undefined || !before.has(id) || c.out.ids.created.includes(id)) continue;
      assert.notEqual(after.get(id), before.get(id), `K17 ${c.where}: "${line}" names ${id}, whose box did not change`);
    }
  }
};

/**
 * A drawing line that places an element on a side of a neighbour: the element,
 * the side and the neighbour, cut as the line cuts them ("placed ctx_b right of
 * ctx_a", "placed team_p as the next column, right of team_f, the first slot
 * ..."). A neighbour that is no element ("right of the board's content") names
 * no id of the text.
 */
const PLACED_LINE = /^placed (\S+) (?:[^,;]*, )?(right of|left of|below|above) (\S+?)(?=[ ,;]|$)/;

/** the neighbour key of a side's words */
const SIDE_KEY: Readonly<Record<string, string>> = {
  "right of": "rightOf",
  "left of": "leftOf",
  below: "below",
  above: "above",
};

/**
 * K18: an add and a move keep one gap. A line that places an element on a side
 * of a neighbour (PLACED_LINE) puts it where a move of it to that side of that
 * neighbour leaves it, so the move changes nothing: over every example and
 * every layout mode on every fixture (`changes`), by the neighbour key of the
 * catalog's move. A line that says the element swept on
 * ("further along where it was free") names a neighbour it does not stand next
 * to and is left out, and so is one of an element a later line of the answer
 * moves again. A move the engine refuses there fails the check, as one it fails
 * on does.
 */
const K18: Check = async (s) => {
  const move = s.engine.catalog.ops.find((o) => o.op === "move");
  if (move === undefined) return;
  const keys = new Set(
    Object.keys(move.schema.shape).filter(
      (k) => k !== "ids" && s.engine.catalog.placement.includes(k) && takesId(move.schema.shape[k]),
    ),
  );
  for (const c of await changes(s)) {
    const format = c.out.report.format ?? [];
    const ids = new Set(s.boxes(c.out.text).map((b) => b.id));
    const byLine = new Map([...ids].map((id) => [cut(id), id]));
    for (const line of format) {
      const placed = PLACED_LINE.exec(line);
      if (placed === null || /\bfurther\b/.test(line)) continue;
      const [, shown, words, near] = placed as unknown as [string, string, string, string];
      const key = SIDE_KEY[words]!;
      const id = byLine.get(shown) ?? shown;
      const anchor = byLine.get(near) ?? near;
      if (!keys.has(key) || !ids.has(id) || !ids.has(anchor)) continue;
      if (format.filter((l) => MOVED_LINE.exec(l)?.[1] === shown).length > 1) continue;
      const ops = [{ op: "move", ids: [id], [key]: anchor }];
      let out: Applied;
      try {
        out = await gate(s, c.out.text, { kind: "apply", ops }, "warn");
      } catch (e) {
        assert.fail(`K18 ${c.where}: "${line}", then ${JSON.stringify(ops[0])} is answered (${(e as Error).message})`);
      }
      assert.ok(out.unchanged, `K18 ${c.where}: "${line}", then ${JSON.stringify(ops[0])} changes nothing`);
    }
  }
};

/** every check of the kit, by its number */
export const KIT: Readonly<Record<string, Check>> = {
  K1,
  K2,
  K3,
  K4,
  K5,
  K6,
  K7,
  K8,
  K9,
  K10,
  K11,
  K12,
  K13,
  K14,
  K15,
  K16,
  K17,
  K18,
};
