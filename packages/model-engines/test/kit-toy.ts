/**
 * The toy engine the engine checks run on before any real engine does: every
 * check of kit-conformance.ts runs and passes on it (kit-conformance.test.ts runs
 * it directly, engine-kit-toy.test.ts through designIQ's host), and a toy with a
 * bug (Bugs) fails the check that is there to catch it.
 *
 * The toy edits a Context Map (docs/local-designiq-phase-2.md, 4.1, much reduced):
 * `title`, `add` a context (right of a neighbour or of the map), `set` its name,
 * `remove` contexts with their relationships. Its serializer keeps only x and y of
 * a position, as the real ones drop keys nested in it (3.3 step 2.6), and it
 * normalizes a text that is not in its canonical form with a note. Its tidy pushes
 * overlapping contexts apart; its repair leaves the map as it is (relationships
 * store no geometry).
 *
 * The module does no I/O: toySubject takes the text of the toy's fixture
 * (test/fixtures/kit-toy/conference.cm.json) from its caller, and TOY_READING is
 * the toy's own reading of its maps (its template, its graph's ids, its names),
 * so that it fits a published conformance as well as the kit's tests.
 */
import {
  type EngineOutput,
  EngineRefusal,
  type ModelEngine,
  type ModelLayoutMode,
  type OpSchema,
} from "../src/core/contract.ts";
import { slugOf } from "../src/kit/ids.ts";
import { KIT_MAX_DOC_BYTES, type Ops } from "./engine-level.ts";
import type { Box, KitReading, KitSubject } from "./kit-conformance.ts";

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

export interface Bugs {
  /** K4: a new id gets a random suffix */
  randomIds?: boolean;
  /** K5: a rename changes the context's id */
  renameIds?: boolean;
  /** K8: an add moves a context the report does not name */
  silentMove?: boolean;
  /** K8: an add declares no id it creates, so the graph changes by an id the answer does not declare */
  undeclared?: boolean;
  /** K10: a parse refusal forwards the parser's message, which quotes a few characters around the error */
  parseLeak?: boolean;
  /** K9: a removed context's line names its fill, a value no outline shows */
  removeLeak?: boolean;
  /** K17: tidy says it moved every context, also one it left where it was */
  idleMove?: boolean;
  /** K17: tidy says it changed the map, also when it left every context where it was */
  idleChange?: boolean;
  /** K17, with idleMove or idleChange: tidy's own verdict says the map changed wherever its report has a line */
  lineVerdict?: boolean;
}

const randomId = (): string => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return `${Array.from({ length: 19 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("")}A1`;
};

/** an operation of the catalog */
type OpSpec = ModelEngine["catalog"]["ops"][number];

/** one run of the toy's operations: the map, the report and ids it answers, and the bugs it has */
interface Run {
  readonly doc: CmDoc;
  readonly report: {
    created: string[];
    changed: string[];
    removed: string[];
    notes: string[];
    format: string[];
    aliases: Record<string, string>;
  };
  readonly ids: { created: string[]; changed: string[]; removed: string[] };
  readonly bugs: Bugs;
}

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

/** the context `ref` names, by its id or a batch alias */
function resolve({ doc, report }: Run, ref: unknown, i: number, verb: string): Context {
  const key = typeof ref === "string" && ref.startsWith("$") ? report.aliases[ref] : ref;
  const found = doc.contexts.find((c) => c.id === key);
  if (found === undefined)
    throw new EngineRefusal("not-found", `op ${i} (${verb}): no context ${String(ref)}`, "usage", { op: i });
  return found;
}

/** an op's keys: no coordinate, and none its operation does not take */
function checkKeys(op: Record<string, unknown>, i: number, verb: string, spec: OpSpec): void {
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
}

function opTitle({ doc, report }: Run, op: Record<string, unknown>): void {
  doc.title = String(op.name);
  report.changed.push(`title "${doc.title}"`);
}

function opAdd(run: Run, op: Record<string, unknown>, i: number): void {
  const { doc, report, ids, bugs } = run;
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
    const slug = slugOf(name);
    const base = bugs.randomIds ? `ctx_${randomId()}` : `ctx_${slug || "1"}`;
    id = base;
    for (let n = 2; doc.contexts.some((c) => c.id === id); n++) id = `${base}_${n}`;
  }
  const neighbour = op.rightOf === undefined ? undefined : resolve(run, op.rightOf, i, "add");
  const rightmost = [...doc.contexts].sort((a, b) => b.position.x + b.size.width - (a.position.x + a.size.width))[0];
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
  if (!bugs.undeclared) ids.created.push(id);
  if (typeof op.as === "string") report.aliases[op.as] = id;
}

function opSet(run: Run, op: Record<string, unknown>, i: number): void {
  const { report, ids, bugs } = run;
  const context = resolve(run, op.id, i, "set");
  const set = (op.set ?? {}) as Record<string, unknown>;
  if (typeof set.name === "string" && set.name !== context.label) {
    const was = context.id;
    context.label = set.name;
    if (bugs.renameIds) context.id = `ctx_${slugOf(set.name)}`;
    report.changed.push(`context ${context.id} "${set.name}"`);
    ids.changed.push(...new Set([was, context.id]));
  }
}

function opRemove({ doc, report, ids, bugs }: Run, op: Record<string, unknown>, i: number): void {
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
}

/** the toy's apply: `ops` on `text`, with `bugs` */
function applyOps(text: string, ops: readonly unknown[], bugs: Bugs): EngineOutput {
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
  const run: Run = { doc, report, ids, bugs };
  ops.forEach((raw, i) => {
    const op = raw as Record<string, unknown>;
    const verb = typeof op.op === "string" ? op.op : "?";
    const spec = CATALOG.ops.find((o) => o.op === verb);
    if (spec === undefined) throw new EngineRefusal("usage", `op ${i}: no operation ${verb}`, "usage", { op: i });
    checkKeys(op, i, verb, spec);
    switch (verb) {
      case "title":
        opTitle(run, op);
        break;
      case "add":
        opAdd(run, op, i);
        break;
      case "set":
        opSet(run, op, i);
        break;
      case "remove":
        opRemove(run, op, i);
        break;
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
}

/** the toy's layout: tidy pushes overlapping contexts apart, repair leaves the map as it is */
function layoutOf(text: string, mode: ModelLayoutMode, bugs: Bugs): EngineOutput {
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
  const changed = bugs.idleChange ? [`title "${doc.title}": tidied`] : [];
  return {
    text: out,
    unchanged: out === text && !(bugs.lineVerdict && changed.length + format.length > 0),
    report: {
      created: [],
      changed,
      removed: [],
      notes: [],
      ...(format.length > 0 ? { format } : {}),
    },
    ids: { created: [], changed: [], removed: [] },
  };
}

export function toy(bugs: Bugs = {}): ModelEngine {
  return {
    notation: "context-map",
    catalog: CATALOG,
    layoutModes: ["tidy", "repair"],
    apply: async (text, ops) => applyOps(text, ops, bugs),
    layout: async (text, mode) => layoutOf(text, mode, bugs),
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

/**
 * The toy's subject on `engine` (the toy, or a toy with a bug); `conference` is the text
 * of test/fixtures/kit-toy/conference.cm.json, which lacks its final newline, so it is
 * not in the toy's canonical form
 */
export function toySubject(engine: ModelEngine, conference: string): KitSubject {
  return {
    engine,
    path: PATH,
    fixtures: [
      { name: "conference", text: conference, canonical: false },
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
    large: { text: large, ops: [{ op: "title", name: "Large" }] },
    provoke: {
      exists: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Orders", id: "ctx_orders" }] },
      "not-found": { on: SMALL, ops: [{ op: "set", id: "ctx_nowhere", set: { name: "x" } }] },
      parse: { on: `{"version": 1, "title": ${CANARY}`, ops: [{ op: "title", name: "x" }] },
      usage: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Placed", x: 10 }] },
    },
  };
}

/** designIQ's K12: an operation on SMALL, and a co-editor's change that removes the context it names */
export const TOY_INAPPLICABLE: { readonly on: string; readonly ops: Ops; readonly coEdit: (text: string) => string } = {
  on: SMALL,
  ops: [{ op: "set", id: "ctx_billing", set: { name: "Invoicing" } }],
  coEdit: (text) => {
    const doc = parse(text);
    doc.contexts = doc.contexts.filter((c) => c.id !== "ctx_billing");
    return serialize(doc);
  },
};

/**
 * A context's and a relationship's identity in the toy's graph, by id: what a
 * host's reading compares of it, a context's kind and name, a relationship's
 * pattern, ends and label
 */
function signatures(text: string): Map<string, string> {
  const doc = parse(text);
  return new Map([
    ...doc.contexts.map((c): [string, string] => [c.id, JSON.stringify(["context", c.subdomainType ?? null, c.label])]),
    ...doc.relationships.map((r): [string, string] => [
      r.id,
      JSON.stringify(["relationship", r.pattern ?? null, r.from, r.to, r.label ?? null]),
    ]),
  ]);
}

/**
 * The toy's reading of its maps, as a host reads a Context Map: its template (an
 * empty map titled "Kit"), the ids of its contexts and relationships and those
 * whose identity (signatures) a change makes differ, no checks of its own, and a
 * Context Map's names in the catalog text
 */
export const TOY_READING: KitReading = {
  template: () => map([]),
  graphIds: (_s, text) => {
    const doc = parse(text);
    return new Set([...doc.contexts.map((c) => c.id), ...doc.relationships.map((r) => r.id)]);
  },
  graphChanges: (_s, before, after) => {
    const a = signatures(before);
    const b = signatures(after);
    return new Set([...new Set([...a.keys(), ...b.keys()])].filter((id) => a.get(id) !== b.get(id)));
  },
  errors: () => 0,
  catalogNames: () => ({ noun: "Context Map", refusalPrefix: "context-map-edit" }),
  jsonDocument: () => true,
};
