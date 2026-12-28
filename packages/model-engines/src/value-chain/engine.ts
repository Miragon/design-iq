/**
 * The Value Chain engine (docs/local-designiq-phase-2.md, 4.3): a batch of
 * operations or a layout mode on a `.vc.json` text, with the schema model the
 * canvas reads and writes it with and the renderer's own layouter ported
 * (layout.ts). Pure and synchronous inside (the contract's promise only wraps
 * it): the ops are checked against their closed schemas before the text is read
 * (ops.ts), then applied in order, each placed where it runs, and every route
 * the batch touched drawn as the canvas draws it (apply.ts); the text it answers
 * is the serializer's canonical form, read back before it is answered (read.ts),
 * and a file that was not in it is normalized with a note. An element or a
 * connection whose numbers the write rounds is named in a line (rounding.ts).
 * Layout: `tidy` (tidy.ts), `redraw` (redraw.ts) and `repair` (repair.ts), each of
 * which names every element that moved and every connection it routed in a format
 * line, in ids cut as the outline cuts them, never a number of the file.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "@miragon/modeler-operations";
import { canonicalNote, EngineRefusal, isCanonical, parseOps } from "@miragon/modeler-operations";

import { ChainBatch } from "./apply.ts";
import { Chain } from "./chain.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { ChainText } from "./read.ts";
import { Redraw } from "./redraw.ts";
import { Repair } from "./repair.ts";
import { Rounding } from "./rounding.ts";
import { Tidy } from "./tidy.ts";

const LABEL = "Value Chain";

const LAYOUT_MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

/** a call of the engine on a text */
class EngineCall {
  readonly #text: string;
  readonly #ctx: EngineContext;

  constructor(text: string, ctx: EngineContext) {
    this.#text = text;
    this.#ctx = ctx;
  }

  /**
   * One batch on the text. `hints`: whether a refusal may offer an op to send
   * instead (has-sub-steps), which this checks by running the batch again with
   * that op in place of the refused one (without hints, so the check runs once).
   */
  apply(raw: readonly unknown[], hints = true): EngineOutput {
    const { words } = this.#ctx;
    const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, words.operations);
    const doc = ChainText.read(this.#text, words);
    const before = new ChainText(doc);
    const passes = (send: Record<string, unknown>, op: number): boolean =>
      this.#passes([...raw.slice(0, op), send, ...raw.slice(op + 1)]);
    const batch = new ChainBatch(new Chain(doc), words, hints ? passes : undefined);
    batch.apply(ops);
    const { created, aliases, changed, removed, ids, ...r } = batch.report.result;
    const format = [...r.format, ...new Rounding(doc).lines(batch.report.named)];
    const text = batch.isChanged
      ? new ChainText(batch.toDoc()).checked((id) => batch.report.makerOf(id))
      : before.readBack();
    return {
      text,
      unchanged: text === this.#text,
      report: {
        created: [...created],
        ...(Object.keys(aliases).length > 0 ? { aliases: { ...aliases } } : {}),
        changed: [...changed],
        removed: [...removed],
        warnings: [],
        notes: [...this.#canonicalNotes(before), ...r.notes],
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [...ids.created], changed: [...ids.changed], removed: [...ids.removed] },
    };
  }

  /**
   * A layout pass on the text. One that names nothing changed nothing but the
   * rounding: its text is the canonical text of what was read.
   */
  layout(mode: ModelLayoutMode): EngineOutput {
    if (!LAYOUT_MODES.includes(mode)) {
      throw new EngineRefusal(
        "usage",
        `the ${LABEL} has no layout mode ${mode}; its modes: ${LAYOUT_MODES.join(", ")}`,
        "usage",
      );
    }
    const doc = ChainText.read(this.#text, this.#ctx.words);
    const before = new ChainText(doc);
    const chain = new Chain(doc);
    const lines = this.#layOut(chain, mode);
    const format = [...lines.values(), ...new Rounding(doc).lines(lines)];
    const text = lines.size === 0 ? before.readBack() : new ChainText(chain.toDoc()).laidOut();
    return {
      text,
      unchanged: text === this.#text,
      report: {
        created: [],
        changed: [],
        removed: [],
        notes: this.#canonicalNotes(before),
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [], changed: [], removed: [] },
    };
  }

  /** what a layout mode does to the chain: a line for each element and connection it changed, by its id */
  #layOut(chain: Chain, mode: ModelLayoutMode): ReadonlyMap<string, string> {
    switch (mode) {
      case "tidy":
        return new Tidy(chain, this.#ctx.words).run();
      case "redraw":
        return new Redraw(chain, this.#ctx.words).run();
      case "repair":
        return new Repair(chain, this.#ctx.words).run();
    }
  }

  /** the note on a file that was not in the canonical form: `before` is the value chain it holds, unchanged */
  #canonicalNotes(before: ChainText): string[] {
    return isCanonical(this.#text, before.canonical()) ? [] : [canonicalNote(LABEL)];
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

export const valueChainEngine: ModelEngine = {
  notation: "value-chain",
  catalog: CATALOG,
  layoutModes: LAYOUT_MODES,
  apply: async (text, ops, ctx) => new EngineCall(text, ctx).apply(ops),
  layout: async (text, mode, ctx) => new EngineCall(text, ctx).layout(mode),
};
