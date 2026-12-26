/**
 * The Context Map engine (docs/local-designiq-phase-2.md, 4.1): a batch of
 * operations or a layout mode on a `.cm.json` text, with the schema model the
 * canvas reads and writes it with. Pure and synchronous inside (the contract's
 * promise only wraps it): the ops are checked against their closed schemas
 * before the text is read, then applied in order (apply.ts), placed (place.ts)
 * and held to the schema model's rules (rules.ts); the text it answers is the
 * serializer's canonical form, read back before it is answered (read.ts), and a
 * file that was not in it is normalized with a note. Layout: `tidy` (tidy.ts) and `redraw` (redraw.ts); no `repair`, a relationship stores no
 * geometry to repair.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "@miragon/modeler-operations";
import { canonicalNote, EngineRefusal, isCanonical, parseOps } from "@miragon/modeler-operations";

import { MapBatch } from "./apply.ts";
import type { CmDocument } from "./draft.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { MapText } from "./read.ts";
import { Redraw } from "./redraw.ts";
import { MapRules } from "./rules.ts";
import { Tidy } from "./tidy.ts";

const LABEL = "Context Map";

/** the ops that change no relationship and no role: the rules have nothing new to find after them */
const RULE_FREE: ReadonlySet<string> = new Set(["title", "move"]);

/** a call of the engine on a text */
class EngineCall {
  readonly #text: string;
  readonly #ctx: EngineContext;

  constructor(text: string, ctx: EngineContext) {
    this.#text = text;
    this.#ctx = ctx;
  }

  /**
   * One batch on the text. `hints`: whether a rule refusal may offer an op to send
   * instead, which this checks by running the batch again with that op in place
   * of the refused one (without hints, so the check runs once).
   */
  apply(raw: readonly unknown[], hints = true): EngineOutput {
    const { words } = this.#ctx;
    const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, words.operations);
    const doc = MapText.read(this.#text, words);
    const notes = this.#canonicalNotes(doc);
    const before = new MapRules(doc);
    const batch = new MapBatch(doc);
    batch.apply(ops);
    batch.place();
    if (ops.some((op) => !RULE_FREE.has(op.verb))) {
      const passes = (send: Record<string, unknown>, op: number): boolean =>
        this.#passes([...raw.slice(0, op), send, ...raw.slice(op + 1)]);
      batch.rules(before, hints ? passes : undefined);
    }
    const { created, aliases, changed, removed, warnings, ids, ...r } = batch.result;
    const map = new MapText(doc);
    const format = [...r.format, ...map.rounded()];
    const text = map.changed();
    return {
      text,
      unchanged: text === this.#text,
      report: {
        created: [...created],
        ...(Object.keys(aliases).length > 0 ? { aliases: { ...aliases } } : {}),
        changed: [...changed],
        removed: [...removed],
        warnings: [...warnings],
        notes: [...notes, ...r.notes],
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [...ids.created], changed: [...ids.changed], removed: [...ids.removed] },
    };
  }

  layout(mode: ModelLayoutMode): EngineOutput {
    const doc = MapText.read(this.#text, this.#ctx.words);
    const notes = this.#canonicalNotes(doc);
    const lines = this.#layOut(doc, mode);
    const map = new MapText(doc);
    const format = [...lines, ...map.rounded()];
    const text = map.changed();
    return {
      text,
      unchanged: text === this.#text,
      report: { created: [], changed: [], removed: [], notes, ...(format.length > 0 ? { format } : {}) },
      ids: { created: [], changed: [], removed: [] },
    };
  }

  #layOut(doc: CmDocument, mode: ModelLayoutMode): string[] {
    if (mode === "tidy") return new Tidy(doc, this.#ctx.words).run();
    if (mode === "redraw") return new Redraw(doc).run();
    throw new EngineRefusal("usage", `the Context Map has no layout mode ${mode}; its modes: tidy, redraw`, "usage");
  }

  /** the note on a file that was not in the canonical form: `doc` is the map the text holds, still unchanged */
  #canonicalNotes(doc: CmDocument): string[] {
    return isCanonical(this.#text, new MapText(doc).canonical()) ? [] : [canonicalNote(LABEL)];
  }

  #passes(raw: readonly unknown[]): boolean {
    try {
      this.apply(raw, false);
      return true;
    } catch {
      return false;
    }
  }
}

export const contextMapEngine: ModelEngine = {
  notation: "context-maps",
  catalog: CATALOG,
  layoutModes: ["tidy", "redraw"],
  apply: async (text, ops, ctx) => new EngineCall(text, ctx).apply(ops),
  layout: async (text, mode, ctx) => new EngineCall(text, ctx).layout(mode),
};
