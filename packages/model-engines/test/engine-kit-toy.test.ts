/**
 * The engine kit (engine-kit.ts) on a toy engine, before any real engine uses it:
 * every check runs and passes on the toy, and a toy with a bug fails the check
 * that is there to catch it (nondeterministic ids fail K4, an id a rename changes
 * fails K5, a context moved without a word fails K8, a parse refusal that
 * forwards the parser's message fails K10, a removed context's line that names a
 * value no outline shows fails K9 once a canaried text's own batch removes it, a
 * tidy that says it moved a context it left where it was, or changed a map it
 * left as it was, fails K17).
 *
 * The toy edits a Context Map (docs/local-designiq-phase-2.md, 4.1, much reduced):
 * `title`, `add` a context (right of a neighbour or of the map), `set` its name,
 * `remove` contexts with their relationships. Its serializer keeps only x and y of
 * a position, as the real ones drop keys nested in it (3.3 step 2.6), and it
 * normalizes a text that is not in its canonical form with a note. Its tidy pushes
 * overlapping contexts apart; its repair leaves the map as it is (relationships
 * store no geometry). Not registered: kit-collected.test.ts holds only the
 * registered engines to a kit file, and K16, which runs the registered engines in
 * the worker, skips the toy.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { processIdFromName } from "@designiq/notations";

import {
  type EngineOutput,
  EngineRefusal,
  type ModelEngine,
  type ModelLayoutMode,
  type OpSchema,
} from "../src/index.ts";
import {
  type Box,
  KIT,
  KIT_BOUND_MS,
  KIT_MAX_DOC_BYTES,
  KIT_SLOW_RUNNER_FACTOR,
  kitBoundOn,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";

const PATH = "kit/conference.cm.json";

interface Context {
  id: string;
  label: string;
  position: { x: number; y: number; [key: string]: unknown };
  size: { width: number; height: number };
  subdomainType?: string;
  [key: string]: unknown;
}
interface Relationship {
  id: string;
  from: string;
  to: string;
  [key: string]: unknown;
}
interface CmDoc {
  version: number;
  title: string;
  contexts: Context[];
  relationships: Relationship[];
  [key: string]: unknown;
}

const WIDTH = 200;
const HEIGHT = 110;
const GAP = 50;
const KINDS = ["core", "supporting", "generic"] as const;
const COORDINATES = ["x", "y", "position", "size", "width", "height", "bounds", "waypoints", "z"];

/** a schema value a key's optionality can be read from, as zod's `isOptional()` */
const required = { isOptional: () => false };
const optional = { isOptional: () => true };
const schema = (shape: Record<string, unknown>): OpSchema => ({ shape: { op: required, ...shape } });

/** the toy's canonical text: two-space JSON with a final newline; a position keeps x and y only */
function serialize(doc: CmDoc): string {
  const contexts = doc.contexts.map((c) => ({ ...c, position: { x: c.position.x, y: c.position.y } }));
  return `${JSON.stringify({ ...doc, contexts }, null, 2)}\n`;
}

/** the toy's reader; `leak`: a bug that forwards the parser's message, which quotes the file */
function parse(text: string, leak = false): CmDoc {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    const parser = leak ? `: ${(e as Error).message}` : "";
    throw new EngineRefusal(
      "parse",
      `the map does not read as a Context Map (validate names the line)${parser}`,
      "model",
    );
  }
  const d = doc as Partial<CmDoc> | null;
  if (d === null || typeof d !== "object" || !Array.isArray(d.contexts) || !Array.isArray(d.relationships)) {
    throw new EngineRefusal("parse", "the map does not read as a Context Map (validate names the line)", "model");
  }
  return d as CmDoc;
}

interface Bugs {
  /** K4: a new id gets a random suffix */
  randomIds?: boolean;
  /** K5: a rename changes the context's id */
  renameIds?: boolean;
  /** K8: an add moves a context the report does not name */
  silentMove?: boolean;
  /** K10: a parse refusal forwards the parser's message, which quotes a few characters around the error */
  parseLeak?: boolean;
  /** K9: a removed context's line names its fill, a value no outline shows */
  removeLeak?: boolean;
  /** K17: tidy says it moved every context, also one it left where it was */
  idleMove?: boolean;
  /** K17: tidy says it changed the map, also when it left every context where it was */
  idleChange?: boolean;
}

const randomId = (): string => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return `${Array.from({ length: 19 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("")}A1`;
};

function toy(bugs: Bugs = {}): ModelEngine {
  const overlapsAny = (doc: CmDoc, x: number, y: number, except?: string): boolean =>
    doc.contexts.some(
      (c) =>
        c.id !== except &&
        !(
          x + WIDTH <= c.position.x ||
          c.position.x + c.size.width <= x ||
          y + HEIGHT <= c.position.y ||
          c.position.y + c.size.height <= y
        ),
    );

  const run = (text: string, ops: readonly unknown[]): EngineOutput => {
    const doc = parse(text, bugs.parseLeak);
    const canonical = serialize(doc) === text;
    const report = {
      created: [] as string[],
      changed: [] as string[],
      removed: [] as string[],
      notes: [] as string[],
      format: [] as string[],
      aliases: {} as Record<string, string>,
    };
    const ids = { created: [] as string[], changed: [] as string[], removed: [] as string[] };
    const resolve = (ref: unknown, i: number, verb: string): Context => {
      const key = typeof ref === "string" && ref.startsWith("$") ? report.aliases[ref] : ref;
      const found = doc.contexts.find((c) => c.id === key);
      if (found === undefined)
        throw new EngineRefusal("not-found", `op ${i} (${verb}): no context ${String(ref)}`, "usage", { op: i });
      return found;
    };
    ops.forEach((raw, i) => {
      const op = raw as Record<string, unknown>;
      const verb = typeof op.op === "string" ? op.op : "?";
      const spec = CATALOG.ops.find((o) => o.op === verb);
      if (spec === undefined) throw new EngineRefusal("usage", `op ${i}: no operation ${verb}`, "usage", { op: i });
      for (const key of Object.keys(op)) {
        if (COORDINATES.includes(key)) {
          throw new EngineRefusal(
            "usage",
            `op ${i} (${verb}): positions are computed; name a neighbour (rightOf)`,
            "usage",
            { op: i },
          );
        }
        if (!Object.hasOwn(spec.schema.shape, key)) {
          throw new EngineRefusal("usage", `op ${i} (${verb}): no key ${key}`, "usage", { op: i });
        }
      }
      switch (verb) {
        case "title":
          doc.title = String(op.name);
          report.changed.push(`title "${doc.title}"`);
          break;
        case "add": {
          const kind = String(op.kind);
          if (!(KINDS as readonly string[]).includes(kind)) {
            throw new EngineRefusal("usage", `op ${i} (add): kind is one of ${KINDS.join(", ")}`, "usage", { op: i });
          }
          const name = String(op.name);
          let id = typeof op.id === "string" ? op.id : undefined;
          if (id !== undefined && doc.contexts.some((c) => c.id === id)) {
            throw new EngineRefusal("exists", `op ${i} (add): ${id} is taken`, "usage", { op: i, ids: [id] });
          }
          if (id === undefined) {
            const slug = processIdFromName(name).replaceAll("-", "_");
            const base = bugs.randomIds ? `ctx_${randomId()}` : `ctx_${slug || "1"}`;
            id = base;
            for (let n = 2; doc.contexts.some((c) => c.id === id); n++) id = `${base}_${n}`;
          }
          const neighbour = op.rightOf === undefined ? undefined : resolve(op.rightOf, i, "add");
          const rightmost = [...doc.contexts].sort(
            (a, b) => b.position.x + b.size.width - (a.position.x + a.size.width),
          )[0];
          const x = neighbour
            ? neighbour.position.x + neighbour.size.width + GAP
            : rightmost
              ? rightmost.position.x + rightmost.size.width + GAP
              : 40;
          let y = neighbour ? neighbour.position.y : rightmost ? rightmost.position.y : 40;
          while (overlapsAny(doc, x, y)) y += 30;
          // the bug: a context the report never names moves
          const bystander = doc.contexts.findLast((c) => c !== neighbour && c !== rightmost);
          if (bugs.silentMove && bystander) bystander.position.x += 10;
          doc.contexts.push({
            id,
            label: name,
            position: { x, y },
            size: { width: WIDTH, height: HEIGHT },
            subdomainType: kind,
          });
          report.created.push(`${kind} context ${id} "${name}"`);
          report.format.push(`placed ${id} right of ${neighbour?.id ?? rightmost?.id ?? "the map's origin"}`);
          ids.created.push(id);
          if (typeof op.as === "string") report.aliases[op.as] = id;
          break;
        }
        case "set": {
          const context = resolve(op.id, i, "set");
          const set = (op.set ?? {}) as Record<string, unknown>;
          if (typeof set.name === "string" && set.name !== context.label) {
            const was = context.id;
            context.label = set.name;
            if (bugs.renameIds) context.id = `ctx_${processIdFromName(set.name).replaceAll("-", "_")}`;
            report.changed.push(`context ${context.id} "${set.name}"`);
            ids.changed.push(...new Set([was, context.id]));
          }
          break;
        }
        case "remove": {
          for (const ref of (op.ids ?? []) as unknown[]) {
            const key = typeof ref === "string" && ref.startsWith("$") ? report.aliases[ref] : ref;
            const index = doc.contexts.findIndex((c) => c.id === key);
            if (index < 0) {
              if (op.ifExists === true) continue;
              throw new EngineRefusal("not-found", `op ${i} (remove): no context ${String(ref)}`, "usage", { op: i });
            }
            const [gone] = doc.contexts.splice(index, 1);
            report.removed.push(`context ${gone!.id}${bugs.removeLeak ? ` ${String(gone!.fill)}` : ""}`);
            ids.removed.push(gone!.id);
            for (const r of doc.relationships.filter((x) => x.from === gone!.id || x.to === gone!.id)) {
              report.removed.push(`relationship ${r.id}`);
              ids.removed.push(r.id);
            }
            doc.relationships = doc.relationships.filter((x) => x.from !== gone!.id && x.to !== gone!.id);
          }
          break;
        }
      }
    });
    const out = serialize(doc);
    if (!canonical) report.notes.push("the map was not in the Context Map's canonical form; this write normalizes it");
    const { aliases, format, ...rest } = report;
    return {
      text: out,
      unchanged: out === text,
      report: {
        ...rest,
        ...(Object.keys(aliases).length > 0 ? { aliases } : {}),
        ...(format.length > 0 ? { format } : {}),
      },
      ids,
    };
  };

  const layout = (text: string, mode: ModelLayoutMode): EngineOutput => {
    const doc = parse(text);
    const format: string[] = [];
    if (mode === "tidy") {
      const placed: Context[] = [];
      for (const c of [...doc.contexts].sort((a, b) => a.id.localeCompare(b.id))) {
        const before = c.position.x;
        while (
          placed.some(
            (p) =>
              !(
                c.position.x + c.size.width <= p.position.x ||
                p.position.x + p.size.width <= c.position.x ||
                c.position.y + c.size.height <= p.position.y ||
                p.position.y + p.size.height <= c.position.y
              ),
          )
        ) {
          c.position.x += GAP;
        }
        if (c.position.x !== before || bugs.idleMove) format.push(`moved ${c.id} right, off an overlap`);
        placed.push(c);
      }
    }
    const out = serialize(doc);
    return {
      text: out,
      unchanged: out === text,
      report: {
        created: [],
        changed: bugs.idleChange ? [`title "${doc.title}": tidied`] : [],
        removed: [],
        notes: [],
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [], changed: [], removed: [] },
    };
  };

  return {
    notation: "context-map",
    catalog: CATALOG,
    layoutModes: ["tidy", "repair"],
    apply: async (text, ops) => run(text, ops),
    layout: async (text, mode) => layout(text, mode),
  };
}

const CATALOG: ModelEngine["catalog"] = {
  ops: [
    {
      op: "add",
      schema: schema({ kind: required, name: required, id: optional, as: optional, rightOf: optional }),
      doc: "kind*(core|supporting|generic) name* id as rightOf  a new context",
    },
    { op: "set", schema: schema({ id: required, set: required }), doc: "id* set*{name}  a context's name" },
    {
      op: "remove",
      schema: schema({ ids: required, ifExists: optional }),
      doc: "ids* ifExists  contexts, with their relationships",
    },
    { op: "title", schema: schema({ name: required }), doc: "name*  the map's title" },
  ],
  kinds: { add: [...KINDS] },
  placement: ["rightOf"],
  ids: ["ctx_<slug>"],
  examples: [
    {
      on: "template",
      ops: [
        { op: "add", kind: "core", name: "Payments", as: "$pay" },
        { op: "add", kind: "generic", name: "Billing", rightOf: "$pay" },
      ],
    },
    {
      on: "conference",
      ops: [
        { op: "add", kind: "supporting", name: "Venue Booking", rightOf: "ctx_auth" },
        { op: "title", name: "Conference" },
      ],
    },
  ],
  refusals: ["exists", "not-found", "parse", "usage"],
};

// ── the subject ─────────────────────────────────────────────────────────────

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
/** the notations package's fixture: it lacks its final newline, so it is not in the toy's canonical form */
const CONFERENCE = read("../../notations/test/fixtures/conference.cm.json");

const context = (id: string, label: string, x: number, extra: Record<string, unknown> = {}): Context => ({
  id,
  label,
  position: { x, y: 40 },
  size: { width: WIDTH, height: HEIGHT },
  subdomainType: "core",
  ...extra,
});
const map = (contexts: Context[], extra: Record<string, unknown> = {}): string =>
  serialize({ version: 1, title: "Kit", contexts, relationships: [], ...extra });

const SMALL = map([context("ctx_orders", "Orders", 40), context("ctx_billing", "Billing", 290)]);
/** foreign fields at the top level of the document and of an element, and one nested in a position */
const FOREIGN = `${JSON.stringify(
  {
    version: 1,
    title: "Kit",
    contexts: [{ ...context("ctx_orders", "Orders", 40, { "x-el": 1 }), position: { x: 40, y: 40, note: "n" } }],
    relationships: [],
    "x-doc": true,
  },
  null,
  2,
)}\n`;
/** an overlap the toy's tidy pushes apart */
const OVERLAPPING = map([context("ctx_a", "A", 40), context("ctx_b", "B", 100)]);

const CANARY = "DIQkitcanary4f7c2b9e1d";
const CANARIED = `${JSON.stringify(
  {
    version: 1,
    title: "Kit",
    contexts: [
      {
        ...context("ctx_orders", "Orders", 40, { [`x-${CANARY}`]: CANARY, fill: CANARY }),
        position: { x: 40, y: 40, [CANARY]: 1 },
      },
    ],
    relationships: [],
    [CANARY]: CANARY,
  },
  null,
  2,
)}\n`;

function boxes(text: string): Box[] {
  return parse(text).contexts.map((c) => ({
    id: c.id,
    layer: "context",
    x: c.position.x,
    y: c.position.y,
    width: c.size.width,
    height: c.size.height,
  }));
}

const firstContext = (text: string): Context | undefined => parse(text).contexts[0];

/** a map of contexts in a grid, about 95 % of the size cap */
function large(): string {
  const at = (i: number): Context => {
    const id = String(i).padStart(8, "0");
    return {
      ...context(`ctx_${id}`, `Context ${id}`, 0),
      position: { x: (i % 100) * 250, y: Math.floor(i / 100) * 150 },
    };
  };
  const bytes = (contexts: Context[]): number => Buffer.byteLength(map(contexts), "utf8");
  const unit = bytes([at(0), at(1)]) - bytes([at(0)]);
  const n = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes([])) / unit);
  return map(Array.from({ length: n }, (_, i) => at(i)));
}

function subject(engine: ModelEngine): KitSubject {
  return {
    engine,
    path: PATH,
    fixtures: [
      { name: "conference", text: CONFERENCE, canonical: false },
      { name: "small", text: SMALL, canonical: true },
      { name: "overlapping", text: OVERLAPPING, canonical: true },
      { name: "foreign", text: FOREIGN, canonical: false, foreign: true },
    ],
    noop: (text) => {
      const c = firstContext(text);
      return c ? [{ op: "set", id: c.id, set: { name: c.label } }] : undefined;
    },
    rename: (text) => {
      const c = firstContext(text);
      return c ? [{ op: "set", id: c.id, set: { name: `${c.label} renamed` } }] : undefined;
    },
    boxes,
    canaried: [{ name: "canaried", text: CANARIED, canaries: [CANARY] }],
    batch: (text, n): Ops => {
      const c = firstContext(text);
      return Array.from({ length: n }, (_, i) =>
        i === 0 && c
          ? { op: "set", id: c.id, set: { name: `Kit ${i}` } }
          : { op: "add", kind: "generic", name: `Kit ${i}` },
      );
    },
    unreadable: [{ name: "broken", text: `{"version": 1, "title": ${CANARY}`, canary: CANARY }],
    inapplicable: {
      on: SMALL,
      ops: [{ op: "set", id: "ctx_billing", set: { name: "Invoicing" } }],
      coEdit: (text) => {
        const doc = parse(text);
        doc.contexts = doc.contexts.filter((c) => c.id !== "ctx_billing");
        return serialize(doc);
      },
    },
    large: { text: large, ops: [{ op: "title", name: "Large" }] },
    provoke: {
      exists: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Orders", id: "ctx_orders" }] },
      "not-found": { on: SMALL, ops: [{ op: "set", id: "ctx_nowhere", set: { name: "x" } }] },
      parse: { on: `{"version": 1, "title": ${CANARY}`, ops: [{ op: "title", name: "x" }] },
      usage: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Placed", x: 10 }] },
    },
  };
}

const SUBJECT = subject(toy());

/** K16 holds a registered engine in the worker to its inline run: the worker loads the shipped engines, not a toy */
const WORKER_ONLY = new Set(["K16"]);

for (const [name, check] of Object.entries(KIT)) {
  test(
    `${name} holds for the toy engine`,
    { skip: WORKER_ONLY.has(name) ? "the worker runs the shipped engines (./engines ENGINES), not the toy" : false },
    () => check(SUBJECT),
  );
}

test("K9 runs a canaried text's own batches: a leak only they provoke fails it", async () => {
  const leaky = subject(toy({ removeLeak: true }));
  await KIT.K9!(leaky);
  const own: KitSubject = {
    ...leaky,
    canaried: leaky.canaried.map((t) => ({ ...t, batches: [[{ op: "remove", ids: ["ctx_orders"] }]] })),
  };
  await assert.rejects(
    KIT.K9!(own),
    /K9 canaried task \d+: a canary in what the host shows/,
    "the remove names a fill",
  );
});

test("a toy with a bug fails the check there to catch it: K4, K5, K8, K10 and K17", async () => {
  await assert.rejects(KIT.K4!(subject(toy({ randomIds: true }))), /K4 example 0/, "random ids fail K4");
  await assert.rejects(
    KIT.K5!(subject(toy({ renameIds: true }))),
    /K5 .*: a rename changes no id/,
    "a renamed id fails K5",
  );
  await assert.rejects(
    KIT.K8!(subject(toy({ silentMove: true }))),
    /K8 example \d+: .* moved/,
    "a silent move fails K8",
  );
  await assert.rejects(
    KIT.K10!(subject(toy({ parseLeak: true }))),
    /K10 broken: a part of a canary in what the host shows/,
    "a parse refusal that forwards the parser's message fails K10",
  );
  await assert.rejects(
    KIT.K17!(subject(toy({ idleMove: true }))),
    /K17 tidy on .*: (an answer that changes nothing has no line of change|"moved ctx_\w+ right, off an overlap" names ctx_\w+, whose box did not change)/,
    "a line for a context that stayed fails K17",
  );
  await assert.rejects(
    KIT.K17!(subject(toy({ idleChange: true }))),
    /K17 tidy on .*: an answer that changes nothing has no line of change/,
    "a changed line in an answer that changes nothing fails K17",
  );
});

test("a timing bound gives windows-latest the slow runner's factor, and holds G9's bound elsewhere", () => {
  assert.equal(KIT_SLOW_RUNNER_FACTOR, 2.5);
  assert.equal(kitBoundOn(KIT_BOUND_MS, "win32"), 5_000);
  assert.equal(kitBoundOn(KIT_BOUND_MS, "linux"), KIT_BOUND_MS);
  assert.equal(kitBoundOn(KIT_BOUND_MS, "darwin"), KIT_BOUND_MS);
  assert.equal(kitBoundOn(4_000, "win32"), 10_000);
  // this runner's own platform by default
  assert.equal(kitBoundOn(KIT_BOUND_MS), kitBoundOn(KIT_BOUND_MS, process.platform));
});

test("a timed run over its bound runs again on a fresh input, three runs at most, the fastest counting", async () => {
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const given = { run: 0 };
  const seen: object[] = [];
  // on the clock every run waits past the bound: a slow run is slow in every run, and fails
  const over = await kitTimed(
    5,
    async (input) => {
      seen.push(input);
      await wait(20);
      return seen.length;
    },
    { clock: "wall", input: given, fresh: structuredClone },
  );
  assert.equal(over.runs, 3, "three runs, no more");
  assert.equal(over.out, 1, "what the first run answered");
  assert.ok(over.ms >= 5 && over.wall >= 5, kitTook(over));
  assert.equal(seen[0], given, "the first run on the input given");
  assert.equal(new Set(seen).size, 3, "each run after it on a fresh copy");
  assert.deepEqual(seen, [given, given, given], "copies of the input given");
  assert.match(kitTook(over), /^\d+ ms \(the fastest of 3 runs\)$/);

  const under = await kitTimed(1_000, () => "done");
  assert.deepEqual([under.out, under.runs], ["done", 1], "a run under the bound runs once");

  // the calling thread's time (where the Node can tell it) counts none of a wait, so work a worker thread does for
  // it needs the process's clock
  const waited = await kitTimed(1_000, () => wait(50));
  assert.ok(waited.clock === "wall" || (waited.clock === "thread" && waited.ms < 25), kitTook(waited));
  assert.ok(waited.wall >= 40, kitTook(waited));
  if (waited.clock === "thread")
    assert.match(kitTook(waited), /^\d+ ms of the thread's CPU time \(\d+ ms on the clock\)$/);
});
