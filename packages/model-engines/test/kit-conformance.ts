/**
 * The engine checks of the engine kit (docs/local-designiq-phase-2.md, section 7):
 * K1 to K11, K13 to K15, K17 and K18, as functions over a KitSubject (the engine,
 * its fixtures and the few hooks only its notation can answer) and a KitHost,
 * the host's part: how it runs the engine and what it makes of a refusal (run,
 * refusal, provoke, notesDroppedFields), and what its reading of the notation
 * says (KitReading: template, graphIds, graphChanges, errors, catalogNames,
 * jsonDocument). Not a test file itself: kit-conformance.test.ts runs every
 * check on the toy engine (kit-toy.ts) through directHost, which runs an engine
 * directly, without a gate, and designIQ's engine kit (engine-kit.ts) runs them
 * on every registered engine through its gate (DESIGNIQ_HOST) and on the four
 * Miragon engines through directHost with designIQ's reading
 * (engine-kit-direct.test.ts).
 *
 * A check throws an AssertionError that names the check, the fixture and the op
 * index or id, never a fixture's text or a canary. K5 and K6 run the engine
 * itself, whatever the host.
 * K17 holds the lines to what changed: a drawing line that says an element moved
 * names one whose box moved, and an answer that changes nothing has no line of
 * change, a move sent again where it put what it moves included. K18 holds an
 * add and a move to one gap: a line that places an element next to a neighbour
 * puts it where a move of it next to that neighbour leaves it.
 *
 * Like the engine-level tests (engine-level.ts), this file imports nothing of
 * designIQ, so that Miragon/modeler-suite takes it as the kit's ./conformance
 * in S1 of ADR 0011 (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What only a host has stays the host's to test: designIQ's change loop (K12,
 * the loop's half of K1 and K10), its worker (K16) and the AppError a refusal
 * becomes are engine-kit.ts's.
 */
import assert from "node:assert/strict";

import { type CatalogNames, catalogText } from "../src/core/catalog.ts";
import {
  type EngineContext,
  type EngineOutput,
  isEngineRefusal,
  type ModelEngine,
  type ModelRefs,
  type RefusalCategory,
} from "../src/core/contract.ts";
import { droppedFields } from "../src/core/fields.ts";
import { lf } from "../src/kit/canonical.ts";
import { cut } from "../src/kit/report.ts";
import {
  engineRun,
  type EngineTask,
  KIT_BOUND_MS,
  KIT_FILE_SYNTAX,
  KIT_MAX_DOC_BYTES,
  KIT_WORDS,
  kitBoundOn,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-level.ts";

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
  /** K13: a synthetic text near KIT_MAX_DOC_BYTES, and one operation for it */
  readonly large: { readonly text: () => string; readonly ops: Ops; readonly boundMs?: number };
  /** K15: per refusal code of the catalog, a text and a batch that provoke it */
  readonly provoke: Readonly<Record<string, { readonly on: string; readonly ops: Ops }>>;
  /** the listed models and the models folder every run is handed (EngineContext.refs): the board checks its model nodes against them */
  readonly refs?: ModelRefs;
  /**
   * K17: moves of the notation's own, on texts of its own, besides a move of each
   * box next to each other one: where a move changes an element's order, not its
   * box (DMN: rules and columns), or where a move into the place an element has
   * is reachable on a text made for it only (Value Chain: a step that stands
   * after another, out of its chain)
   */
  readonly moves?: readonly (KitText & { readonly batches: readonly Ops[] })[];
}

/** the gate's mode, as a host names it: "block" refuses errors, "warn" reports them */
export type KitLint = "block" | "warn";

/** what a host makes of a refusal: the engine's refusal code, its category, and what the host shows of it */
export interface KitRefusal {
  readonly code: string;
  readonly category: RefusalCategory;
  readonly shown: string;
}

/**
 * What a host's reading of the notation says, which the checks need besides the
 * engine: its new model's text (the first text every check runs on, and K10's
 * batch), the ids of a text's model graph (K5) and those a change makes differ
 * in it (K8), the errors its checks find (K3), its names in the catalog text
 * (K14) and whether it reads the notation as a text JSON document, whose write
 * may drop a field (K11)
 */
export interface KitReading<S extends KitSubject = KitSubject> {
  /** the notation's new model text, titled "Kit" */
  template(s: S): string;
  /** the ids of the model graph of `text` (with LF line endings), nodes and edges */
  graphIds(s: S, text: string): ReadonlySet<string>;
  /**
   * the ids whose node or edge differs between the model graphs of `before` and `after` (with LF line
   * endings): one only one of the two has, or one whose node or edge the reading compares as changed (its
   * kind and name, an edge's ends). What a host's safety net holds a change to (K8)
   */
  graphChanges(s: S, before: string, after: string): ReadonlySet<string>;
  /** how many errors the host's checks find in `text` */
  errors(s: S, text: string): number;
  /** the notation's noun and refusal prefix in the catalog text */
  catalogNames(s: S): CatalogNames;
  /** whether the notation is a JSON document the engine serializes as text */
  jsonDocument(s: S): boolean;
}

/**
 * How a host runs the engine: an attempt on a text (`lint` "block" unless it
 * says "warn"), its answer or the error it throws, and what the host makes of a
 * refusal (undefined: the error is none). `provoke` runs a provocation of K15
 * where the host's own steps give its code (else `run` does); `notesDroppedFields`
 * says that the host notes the fields a write drops (K11).
 */
export interface KitHost<S extends KitSubject = KitSubject> extends KitReading<S> {
  run(s: S, text: string, task: EngineTask, lint?: KitLint): Promise<EngineOutput>;
  refusal(s: S, thrown: unknown): KitRefusal | undefined;
  provoke?(s: S, code: string): Promise<unknown>;
  readonly notesDroppedFields?: boolean;
}

export type ConformanceCheck = (subject: KitSubject, host: KitHost) => Promise<void>;

/** K9: a host cuts a line longer than this (apps/local/src/domain/answer.ts LINE_CAP) */
export const KIT_LINE_CAP = 400;
/** K14: the rendered catalog of a notation stays at most this long */
export const KIT_CATALOG_CAP = 3_000;

/** an id of nanoid's shape: 21 characters of its alphabet with upper case, lower case and a digit */
const NANOID = /(?:^|[_-])(?=[A-Za-z0-9_-]{21}$)(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;

// ── running an engine ───────────────────────────────────────────────────────

export const notationOf = (s: KitSubject): string => s.engine.notation;
export const contextOf = (s: KitSubject): EngineContext => ({
  path: s.path,
  ...(s.refs ? { refs: s.refs } : {}),
  words: KIT_WORDS,
});

/** every text the kit runs a check on: the template, the fixtures and a CRLF copy of the first canonical one */
export function texts(s: KitSubject, reading: KitReading): KitFixture[] {
  const first = s.fixtures.find((f) => f.canonical);
  return [
    { name: "template", text: reading.template(s), canonical: s.templateCanonical ?? true },
    ...s.fixtures,
    ...(first ? [{ ...first, name: `${first.name} (CRLF)`, text: first.text.replaceAll("\n", "\r\n") }] : []),
  ];
}

/** an example's target text */
export function targetOf(s: KitSubject, reading: KitReading, on: string): string {
  if (on === "template") return reading.template(s);
  const fixture = s.fixtures.find((f) => f.name === on);
  assert.ok(fixture, `${notationOf(s)}: an example names the fixture ${on}, which the subject has`);
  return fixture.text;
}

export const apply = (s: KitSubject, text: string, ops: Ops): Promise<EngineOutput> =>
  s.engine.apply(lf(text), ops, contextOf(s));

/** the error a call throws, or undefined when it answers */
export async function thrown(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
    return undefined;
  } catch (e) {
    return e;
  }
}

/**
 * A host that runs the engine directly, without a gate: an attempt answers the
 * engine's output with the verdict `unchanged` a host decides, from the text
 * after LF normalization (contract.ts EngineOutput.unchanged), not the engine's
 * own, so a check that reads the verdict holds the text, as it does through
 * designIQ's gate. A refusal is the EngineRefusal it throws, shown as its code,
 * message and details, and `reading` answers for the notation. It notes no
 * dropped field.
 */
export function directHost(reading: KitReading): KitHost {
  return {
    run: async (s, text, task) => {
      const out = await engineRun(s.engine, contextOf(s)).run(text, task);
      return { ...out, unchanged: lf(out.text) === lf(text) };
    },
    refusal: (_s, e) =>
      isEngineRefusal(e)
        ? { code: e.code, category: e.category, shown: `${e.code}\n${e.message}\n${JSON.stringify(e.details)}` }
        : undefined,
    template: (s) => reading.template(s),
    graphIds: (s, text) => reading.graphIds(s, text),
    graphChanges: (s, before, after) => reading.graphChanges(s, before, after),
    errors: (s, text) => reading.errors(s, text),
    catalogNames: (s) => reading.catalogNames(s),
    jsonDocument: (s) => reading.jsonDocument(s),
  };
}

/** the ids of a text's model graph, nodes and edges, as the host's reading names them */
const graphIds = (s: KitSubject, reading: KitReading, text: string): ReadonlySet<string> =>
  reading.graphIds(s, lf(text));

/** the ids whose node or edge differs between the model graphs of two texts, as the host's reading compares them */
const graphChanges = (s: KitSubject, reading: KitReading, before: string, after: string): ReadonlySet<string> =>
  reading.graphChanges(s, lf(before), lf(after));

/** at most ten ids, then how many more */
const idList = (ids: readonly string[]): string =>
  ids.length > 10 ? `${ids.slice(0, 10).join(", ")} and ${ids.length - 10} more` : ids.join(", ");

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

/**
 * a catalog id pattern ("ctx_<slug>", "rel_<up>_<down>") as a regular expression; a placeholder
 * holds no `<`, so the split stays linear on any pattern
 */
function idPattern(pattern: string): RegExp {
  const parts = pattern.split(/<[^<>]+>/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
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

export function assertNoLeak(where: string, shown: string, canaries: readonly string[]): void {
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

/** K1: an empty batch leaves a canonical text unchanged (CRLF too) and normalizes a non-canonical one, with a note */
const K1: ConformanceCheck = async (s, host) => {
  for (const f of texts(s, host)) {
    const out = await host.run(s, f.text, { kind: "apply", ops: [] });
    if (f.canonical) {
      assert.equal(out.unchanged, true, `K1 ${f.name}: an empty batch on a canonical text is unchanged`);
      continue;
    }
    assert.equal(out.unchanged, false, `K1 ${f.name}: a non-canonical text changes to its canonical form`);
    assert.ok(out.report.notes.length > 0, `K1 ${f.name}: a note says the text was not in canonical form`);
    const again = await host.run(s, out.text, { kind: "apply", ops: [] });
    assert.equal(again.unchanged, true, `K1 ${f.name}: the changed text is canonical`);
  }
};

/** K2: a set of a name to its current value is unchanged */
const K2: ConformanceCheck = async (s, host) => {
  let ran = 0;
  for (const f of texts(s, host).filter((t) => t.canonical)) {
    const ops = s.noop(f.text);
    if (ops === undefined) continue;
    ran++;
    const out = await host.run(s, f.text, { kind: "apply", ops });
    assert.equal(out.unchanged, true, `K2 ${f.name}: a no-op set is unchanged`);
  }
  assert.ok(ran > 0, "K2: a fixture has an element to set");
};

/** K3: every catalog example applies to its target: no added ERROR, the gate takes it, something changes */
const K3: ConformanceCheck = async (s, host) => {
  const { examples } = s.engine.catalog;
  assert.ok(examples.length >= 2, "K3: the catalog has two examples");
  for (const [i, ex] of examples.entries()) {
    const text = targetOf(s, host, ex.on);
    const out = await host.run(s, text, { kind: "apply", ops: ex.ops });
    assert.equal(out.unchanged, false, `K3 example ${i}: it changes ${ex.on}`);
    const before = host.errors(s, lf(text));
    const after = host.errors(s, out.text);
    assert.ok(after <= before, `K3 example ${i}: no error added on ${ex.on}`);
  }
};

/** K4: the same batch twice gives the same bytes and report; new ids match the catalog's patterns, none is nanoid's shape */
const K4: ConformanceCheck = async (s, host) => {
  const patterns = s.engine.catalog.ids.map(idPattern);
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = targetOf(s, host, ex.on);
    const a = await host.run(s, text, { kind: "apply", ops: ex.ops });
    const b = await host.run(s, text, { kind: "apply", ops: ex.ops });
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
const K5: ConformanceCheck = async (s, host) => {
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = targetOf(s, host, ex.on);
    const out = await apply(s, text, ex.ops);
    const removed = new Set(out.ids.removed);
    const after = graphIds(s, host, out.text);
    for (const id of graphIds(s, host, text)) {
      if (!removed.has(id)) assert.ok(after.has(id), `K5 example ${i}: ${id} survives`);
    }
  }
  let ran = 0;
  for (const f of texts(s, host)) {
    const ops = s.rename(f.text);
    if (ops === undefined) continue;
    ran++;
    const out = await apply(s, f.text, ops);
    assert.equal(out.unchanged, false, `K5 ${f.name}: the rename changes the text`);
    assert.deepEqual(
      [...graphIds(s, host, out.text)].sort(),
      [...graphIds(s, host, f.text)].sort(),
      `K5 ${f.name}: a rename changes no id`,
    );
  }
  assert.ok(ran > 0, "K5: a fixture has an element to rename");
};

/** K6: an add then a remove of what it created gives the input back, where the add moved nothing else */
const K6: ConformanceCheck = async (s, host) => {
  let ran = 0;
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = lf(targetOf(s, host, ex.on));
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
  readonly out: EngineOutput;
  readonly steps: number;
}

/** the outputs K7, K8 and K17 look at: every example on its target, every layout mode on every text */
async function changes(s: KitSubject, host: KitHost): Promise<Change[]> {
  const out: Change[] = [];
  for (const [i, ex] of s.engine.catalog.examples.entries()) {
    const text = targetOf(s, host, ex.on);
    out.push({
      where: `example ${i}`,
      before: lf(text),
      out: await host.run(s, text, { kind: "apply", ops: ex.ops }),
      steps: ex.ops.length,
    });
  }
  for (const f of texts(s, host)) {
    for (const mode of s.engine.layoutModes) {
      let laid: EngineOutput;
      try {
        laid = await host.run(s, f.text, { kind: "layout", mode });
      } catch (e) {
        // a mode may refuse a text it cannot lay out (Team Topology: a pair it would break); an engine bug is a 500
        const refusal = host.refusal(s, e);
        if (refusal !== undefined && refusal.category !== "internal") continue;
        throw e;
      }
      out.push({ where: `${mode} on ${f.name}`, before: lf(f.text), out: laid, steps: 1 });
    }
  }
  return out;
}

/** K7: no overlap within a layer that a change added; after tidy and redraw none at all */
const K7: ConformanceCheck = async (s, host) => {
  for (const c of await changes(s, host)) {
    const before = overlaps(s.boxes(c.before));
    const after = overlaps(s.boxes(c.out.text));
    for (const pair of after) assert.ok(before.has(pair), `K7 ${c.where}: no overlap added (${pair})`);
    if (/^(tidy|redraw) /.test(c.where)) assert.equal(after.size, 0, `K7 ${c.where}: no overlap left`);
  }
};

/**
 * K8: the graph changes by the declared ids, and every box that moved is created or named in format. Every id
 * whose node or edge differs between a text and the answer on it, as the host's reading compares them
 * (graphChanges), is one the answer declares created, changed or removed (EngineOutput.ids), which is what a
 * host's safety net holds a change to. The check asserts it itself, so it holds on a host without a safety net
 * (directHost) as on designIQ's gate, which refuses such a change before the check sees its answer.
 */
const K8: ConformanceCheck = async (s, host) => {
  for (const c of await changes(s, host)) {
    const declared = new Set([...c.out.ids.created, ...c.out.ids.changed, ...c.out.ids.removed]);
    const undeclared = [...graphChanges(s, host, c.before, c.out.text)].filter((id) => !declared.has(id)).sort();
    assert.ok(
      undeclared.length === 0,
      `K8 ${c.where}: the answer's ids declare what changed in the graph (${idList(undeclared)})`,
    );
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
const K9: ConformanceCheck = async (s, host) => {
  for (const t of s.canaried) {
    const batches: Ops[] = [
      [],
      ...[s.noop(t.text), s.rename(t.text)].filter((o): o is Ops => o !== undefined),
      s.batch(t.text, 50),
      ...s.engine.catalog.examples.map((e) => e.ops),
      ...Object.values(s.provoke).map((p) => p.ops),
      ...(t.batches ?? []),
    ];
    const tasks: EngineTask[] = [
      ...batches.map((ops): EngineTask => ({ kind: "apply", ops })),
      ...s.engine.layoutModes.map((mode): EngineTask => ({ kind: "layout", mode })),
    ];
    for (const [i, task] of tasks.entries()) {
      let shown: string;
      try {
        const out = await host.run(s, t.text, task, "warn");
        shown = JSON.stringify(out.report);
      } catch (e) {
        shown = host.refusal(s, e)?.shown ?? String(e);
      }
      assertNoLeak(`K9 ${t.name} task ${i}`, shown, t.canaries);
    }
    const big = await host.run(s, t.text, { kind: "apply", ops: s.batch(t.text, 50) }, "warn");
    for (const [key, value] of Object.entries(big.report)) {
      if (value === undefined) continue;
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

/** K10: an unreadable text is refused `parse` without its canary */
const K10: ConformanceCheck = async (s, host) => {
  assert.ok(s.unreadable.length > 0, "K10: the subject has an unreadable text");
  for (const t of s.unreadable) {
    const e = await thrown(() => host.run(s, t.text, { kind: "apply", ops: s.batch(host.template(s), 1) }));
    const refusal = host.refusal(s, e);
    assert.ok(refusal !== undefined, `K10 ${t.name}: refused`);
    assert.equal(refusal.code, "parse", `K10 ${t.name}: the parse refusal`);
    assertNoLeak(`K10 ${t.name}`, refusal.shown, [t.canary]);
  }
};

/** K11: the foreign fields the format keeps survive a change; a drop inside a position or size is a note with a count */
const K11: ConformanceCheck = async (s, host) => {
  const foreign = s.fixtures.filter((f) => f.foreign);
  assert.ok(foreign.length > 0, "K11: the subject has a fixture with foreign fields");
  for (const f of foreign) {
    const out = await host.run(s, f.text, { kind: "apply", ops: [{ op: "title", name: "Kit title" }] });
    assert.equal(out.unchanged, false, `K11 ${f.name}: the title changed`);
    if (!host.jsonDocument(s)) continue;
    const dropped = droppedFields(JSON.parse(lf(f.text)), JSON.parse(out.text), new Set());
    for (const [place, n] of dropped) {
      assert.ok(/^inside an? (position|size)$/.test(place), `K11 ${f.name}: ${n} dropped ${place}`);
    }
    if (dropped.size > 0 && host.notesDroppedFields === true) {
      assert.ok(
        out.report.notes.some((n) => /^the write drops \d+ fields? /.test(n)),
        `K11 ${f.name}: the drop is a note with a count`,
      );
    }
  }
};

/** K13: one attempt near the size cap stays under the bound */
const K13: ConformanceCheck = async (s, host) => {
  const text = s.large.text();
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, "K13: the text lies near the cap");
  const bound = kitBoundOn(s.large.boundMs ?? KIT_BOUND_MS);
  // the gate runs the engine inline, on this thread
  const timing = await kitTimed(bound, () => host.run(s, text, { kind: "apply", ops: s.large.ops }, "warn"));
  assert.equal(timing.out.unchanged, false, "K13: the operation changed the large text");
  assert.ok(timing.ms < bound, `K13: one attempt near the cap took ${kitTook(timing)}, the bound is ${bound} ms`);
};

/** K14: the catalog documents exactly the keys its schemas take, and renders within KIT_CATALOG_CAP */
const K14: ConformanceCheck = async (s, host) => {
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
  const text = catalogText(s.engine, KIT_WORDS, host.catalogNames(s));
  assert.ok(text.length <= KIT_CATALOG_CAP, `K14: the catalog renders in ${text.length} characters`);
  for (const o of ops) assert.ok(text.includes(o.op), `K14: the rendered catalog names ${o.op}`);
  for (const mode of s.engine.layoutModes) assert.ok(text.includes(mode), `K14: it names the layout mode ${mode}`);
};

/** K15: every refusal code of the catalog has a batch that provokes it */
const K15: ConformanceCheck = async (s, host) => {
  const { refusals } = s.engine.catalog;
  assert.deepEqual(Object.keys(s.provoke).sort(), [...refusals].sort(), "K15: a provocation per refusal code");
  for (const code of refusals) {
    const p = s.provoke[code]!;
    const e = await thrown(() =>
      host.provoke ? host.provoke(s, code) : host.run(s, p.on, { kind: "apply", ops: p.ops }),
    );
    const refusal = host.refusal(s, e);
    assert.ok(refusal !== undefined, `K15 ${code}: refused`);
    assert.equal(refusal.code, code, `K15 ${code}: the code`);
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
async function moved(s: KitSubject, host: KitHost, text: string, ops: Ops): Promise<EngineOutput | undefined> {
  try {
    return await host.run(s, text, { kind: "apply", ops }, "warn");
  } catch (e) {
    const refusal = host.refusal(s, e);
    if (refusal !== undefined && refusal.category !== "internal") return undefined;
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
const K17: ConformanceCheck = async (s, host) => {
  const answers = await changes(s, host);
  const moves = [
    ...[...texts(s, host), ...s.canaried].map((f) => ({ ...f, batches: movesOn(s, f.text) })),
    ...(s.moves ?? []).map((m) => ({ ...m, name: `${m.name} (own moves)` })),
  ];
  for (const f of moves) {
    for (const ops of f.batches) {
      const where = `${JSON.stringify(ops[0])} on ${f.name}`;
      const out = await moved(s, host, f.text, ops);
      if (out === undefined) continue;
      answers.push({ where, before: lf(f.text), out, steps: ops.length });
      if (out.unchanged) continue;
      // the same move again, where it put what it moves
      const again = await moved(s, host, out.text, ops);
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
const K18: ConformanceCheck = async (s, host) => {
  const move = s.engine.catalog.ops.find((o) => o.op === "move");
  if (move === undefined) return;
  const keys = new Set(
    Object.keys(move.schema.shape).filter(
      (k) => k !== "ids" && s.engine.catalog.placement.includes(k) && takesId(move.schema.shape[k]),
    ),
  );
  for (const c of await changes(s, host)) {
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
      let out: EngineOutput;
      try {
        out = await host.run(s, c.out.text, { kind: "apply", ops }, "warn");
      } catch (e) {
        assert.fail(`K18 ${c.where}: "${line}", then ${JSON.stringify(ops[0])} is answered (${(e as Error).message})`);
      }
      assert.ok(out.unchanged, `K18 ${c.where}: "${line}", then ${JSON.stringify(ops[0])} changes nothing`);
    }
  }
};

/** every engine check of the kit, by its number */
export const CONFORMANCE = {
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
  K13,
  K14,
  K15,
  K17,
  K18,
} satisfies Readonly<Record<string, ConformanceCheck>>;
