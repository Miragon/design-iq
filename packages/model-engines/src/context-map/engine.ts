/**
 * The Context Map engine (docs/local-designiq-phase-2.md, 4.1): a batch of
 * operations or a layout mode on a `.cm.json` text, with the schema model the
 * canvas reads and writes it with. Pure and synchronous inside (the contract's
 * promise only wraps it): the ops are checked against their closed schemas
 * before the text is read, then applied in order (apply.ts), placed (place.ts)
 * and held to the schema model's rules (rules.ts); the text it answers is the
 * serializer's canonical form, read back before it is answered (read.ts), and a
 * file that was not in it is normalized with a note. Layout: `tidy` and `redraw`; no `repair`, a relationship stores no
 * geometry to repair.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote, isCanonical } from "../kit/canonical.ts";
import { parseOps } from "../kit/ops.ts";
import { MapBatch } from "./apply.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { redraw, rounded, tidy } from "./place.ts";
import { readMap, writeChanged, writeMap } from "./read.ts";
import { rulesOf } from "./rules.ts";

const LABEL = "Context Map";

/** the ops that change no relationship and no role: the rules have nothing new to find after them */
const RULE_FREE = new Set(["title", "move"]);

/**
 * One batch on a text. `hints`: whether a rule refusal may offer an op to send
 * instead, which this checks by running the batch again with that op in place
 * of the refused one (without hints, so the check runs once).
 */
function run(text: string, raw: readonly unknown[], ctx: EngineContext, hints: boolean): EngineOutput {
  const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, ctx.words.operations);
  const doc = readMap(text, ctx.words);
  const canonical = isCanonical(text, writeMap(doc));
  const before = rulesOf(doc);
  const batch = new MapBatch(doc);
  batch.apply(ops);
  batch.place();
  if (ops.some((op) => !RULE_FREE.has(op.verb))) {
    const passes = (send: Record<string, unknown>, op: number): boolean => {
      try {
        run(text, [...raw.slice(0, op), send, ...raw.slice(op + 1)], ctx, false);
        return true;
      } catch {
        return false;
      }
    };
    batch.rules(before, hints ? passes : undefined);
  }
  const r = batch.out;
  r.format.push(...rounded(doc));
  const out = writeChanged(doc);
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: r.created,
      ...(Object.keys(r.aliases).length > 0 ? { aliases: r.aliases } : {}),
      changed: r.changed,
      removed: r.removed,
      warnings: r.warnings,
      notes: [...(canonical ? [] : [canonicalNote(LABEL)]), ...r.notes],
      ...(r.format.length > 0 ? { format: r.format } : {}),
    },
    ids: r.ids,
  };
}

function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): EngineOutput {
  const doc = readMap(text, ctx.words);
  const canonical = isCanonical(text, writeMap(doc));
  let format: string[];
  if (mode === "tidy") format = tidy(doc, ctx.words);
  else if (mode === "redraw") format = redraw(doc);
  else {
    throw new EngineRefusal("usage", `the Context Map has no layout mode ${mode}; its modes: tidy, redraw`, "usage");
  }
  format.push(...rounded(doc));
  const out = writeChanged(doc);
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: [],
      changed: [],
      removed: [],
      notes: canonical ? [] : [canonicalNote(LABEL)],
      ...(format.length > 0 ? { format } : {}),
    },
    ids: { created: [], changed: [], removed: [] },
  };
}

export const contextMapEngine: ModelEngine = {
  notation: "context-map",
  catalog: CATALOG,
  layoutModes: ["tidy", "redraw"],
  apply: async (text, ops, ctx) => run(text, ops, ctx, true),
  layout: async (text, mode, ctx) => layout(text, mode, ctx),
};
