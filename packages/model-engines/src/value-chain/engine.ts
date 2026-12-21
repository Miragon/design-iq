/**
 * The Value Chain engine (docs/local-designiq-phase-2.md, 4.3): a batch of
 * operations or a layout mode on a `.vc.json` text, with the schema model the
 * canvas reads and writes it with and the renderer's own layouter ported
 * (layout.ts). Pure and synchronous inside (the contract's promise only wraps
 * it): the ops are checked against their closed schemas before the text is read
 * (ops.ts), then applied in order, each placed where it runs, and every route
 * the batch touched drawn as the canvas draws it (apply.ts); the text it answers
 * is the serializer's canonical form, read back before it is answered (read.ts),
 * and a file that was not in it is normalized with a note. Layout: `tidy` and
 * `repair` (place.ts), `redraw` (redraw.ts).
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote, isCanonical } from "../kit/canonical.ts";
import { parseOps } from "../kit/ops.ts";
import { ChainBatch } from "./apply.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { type Pass, repair, rounded, tidy } from "./place.ts";
import { type Chain, chainOf, readChain, writeChain, writeChanged, writeChecked, writeLaidOut } from "./read.ts";
import { redraw } from "./redraw.ts";

const LABEL = "Value Chain";

const LAYOUT_MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

/**
 * A text's value chain after a layout pass: the canonical text, read back, with
 * the pass's lines and the rounding's. A pass that named nothing changed nothing
 * but the rounding: its text is the canonical text of what was read.
 */
function written(text: string, ctx: EngineContext, run: (chain: Chain) => Pass): EngineOutput {
  const doc = readChain(text, ctx.words);
  const chain = chainOf(doc);
  const pass = run(chain);
  const format = [...pass.format, ...rounded(doc, pass.named)];
  const out = pass.named.size === 0 ? writeChanged(doc) : writeLaidOut(chain);
  const canonical = isCanonical(text, pass.named.size === 0 ? out : writeChain(doc));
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

/**
 * One batch on a text. `hints`: whether a refusal may offer an op to send
 * instead (has-sub-steps), which this checks by running the batch again with
 * that op in place of the refused one (without hints, so the check runs once).
 */
function run(text: string, raw: readonly unknown[], ctx: EngineContext, hints: boolean): EngineOutput {
  const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, ctx.words.operations);
  const doc = readChain(text, ctx.words);
  const canonical = isCanonical(text, writeChain(doc));
  const passes = (send: Record<string, unknown>, op: number): boolean => {
    try {
      run(text, [...raw.slice(0, op), send, ...raw.slice(op + 1)], ctx, false);
      return true;
    } catch {
      return false;
    }
  };
  const batch = new ChainBatch(chainOf(doc), ctx.words, hints ? passes : undefined);
  batch.apply(ops);
  batch.finish();
  const r = batch.out;
  const format = [...batch.format(), ...rounded(doc, batch.named)];
  const out = batch.changed ? writeChecked(batch.toDoc(), batch.culprit) : writeChanged(doc);
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: r.created,
      ...(Object.keys(r.aliases).length > 0 ? { aliases: r.aliases } : {}),
      changed: r.changed,
      removed: r.removed,
      warnings: [],
      notes: [...(canonical ? [] : [canonicalNote(LABEL)]), ...r.notes],
      ...(format.length > 0 ? { format } : {}),
    },
    ids: r.ids,
  };
}

function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): EngineOutput {
  if (mode === "tidy") return written(text, ctx, (chain) => tidy(chain, ctx.words));
  if (mode === "redraw") return written(text, ctx, (chain) => redraw(chain, ctx.words));
  if (mode === "repair") return written(text, ctx, (chain) => repair(chain, ctx.words));
  throw new EngineRefusal(
    "usage",
    `the ${LABEL} has no layout mode ${mode}; its modes: ${LAYOUT_MODES.join(", ")}`,
    "usage",
  );
}

export const valueChainEngine: ModelEngine = {
  notation: "value-chain",
  catalog: CATALOG,
  layoutModes: LAYOUT_MODES,
  apply: async (text, ops, ctx) => run(text, ops, ctx, true),
  layout: async (text, mode, ctx) => layout(text, mode, ctx),
};
