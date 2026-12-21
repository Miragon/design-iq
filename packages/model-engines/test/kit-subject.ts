/**
 * What the engine checks (kit-conformance.ts) run on: the subject, the host and
 * its reading of the notation, the texts every check runs on, and what a check
 * holds a result to (no canary, no file syntax, the documented keys). Like
 * kit-conformance.ts, this file imports nothing of designIQ.
 */
import assert from "node:assert/strict";

import type { CatalogNames } from "../src/core/catalog.ts";
import type { EngineContext, EngineOutput, ModelEngine, ModelRefs, RefusalCategory } from "../src/core/contract.ts";
import { lf } from "../src/kit/canonical.ts";
import { type EngineTask, KIT_FILE_SYNTAX, KIT_WORDS, type Ops } from "./engine-level.ts";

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

// ── running an engine ───────────────────────────────────────────────────────

/**
 * A subject as the kit runs it: the notation and the context every run of its
 * engine is handed, the texts a check runs on and a batch applied directly.
 */
export class KitRun {
  readonly #subject: KitSubject;

  constructor(subject: KitSubject) {
    this.#subject = subject;
  }

  /** the notation of the subject's engine */
  notation(): string {
    return this.#subject.engine.notation;
  }

  /** the context every run of the engine is handed */
  context(): EngineContext {
    const s = this.#subject;
    return {
      path: s.path,
      ...(s.refs ? { refs: s.refs } : {}),
      words: KIT_WORDS,
    };
  }

  /** every text the kit runs a check on: the template, the fixtures and a CRLF copy of the first canonical one */
  texts(reading: KitReading): KitFixture[] {
    const s = this.#subject;
    const first = s.fixtures.find((f) => f.canonical);
    return [
      { name: "template", text: reading.template(s), canonical: s.templateCanonical ?? true },
      ...s.fixtures,
      ...(first ? [{ ...first, name: `${first.name} (CRLF)`, text: first.text.replaceAll("\n", "\r\n") }] : []),
    ];
  }

  /** an example's target text */
  target(reading: KitReading, on: string): string {
    const s = this.#subject;
    if (on === "template") return reading.template(s);
    const fixture = s.fixtures.find((f) => f.name === on);
    assert.ok(fixture, `${this.notation()}: an example names the fixture ${on}, which the subject has`);
    return fixture.text;
  }

  /** `ops` applied by the engine directly, on `text` with LF line endings */
  apply(text: string, ops: Ops): Promise<EngineOutput> {
    return this.#subject.engine.apply(lf(text), ops, this.context());
  }
}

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

/**
 * K9, K10: the shortest part of a canary that counts as a leak. A parser's
 * message quotes a few characters around the error (JSON.parse about ten on
 * either side: `..." "title": DIQkitcana"...`), so a check for the whole canary
 * misses it; every part of this length or longer is looked for.
 */
export const KIT_CANARY_PART = 8;

/**
 * A canary of K9 and K10: a text no report or refusal may show, nor any part of
 * it KIT_CANARY_PART characters long.
 */
class Canary {
  readonly #canary: string;

  constructor(canary: string) {
    this.#canary = canary;
  }

  /** every part of `canary` KIT_CANARY_PART characters long: a longer part holds one of them */
  parts(): string[] {
    const canary = this.#canary;
    return canary.length <= KIT_CANARY_PART
      ? [canary]
      : Array.from({ length: canary.length - KIT_CANARY_PART + 1 }, (_, i) => canary.slice(i, i + KIT_CANARY_PART));
  }
}

export function assertNoLeak(where: string, shown: string, canaries: readonly string[]): void {
  for (const c of canaries) {
    assert.ok(!shown.includes(c), `${where}: a canary in what the host shows`);
    assert.ok(
      !new Canary(c).parts().some((part) => shown.includes(part)),
      `${where}: a part of a canary in what the host shows`,
    );
  }
  for (const syntax of KIT_FILE_SYNTAX) {
    const hit = typeof syntax === "string" ? shown.includes(syntax) : syntax.test(shown);
    assert.ok(!hit, `${where}: file syntax (${String(syntax)}) in what the host shows`);
  }
}
