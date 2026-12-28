/**
 * The Team Topology engine (docs/local-designiq-phase-2.md, 4.4): a batch of
 * operations or a layout mode on a `.tt` or `.ttm.json` text, read and written
 * with the schema model the canvas uses (read.ts). Pure and synchronous inside
 * (the contract's promise only wraps it): the ops are checked against their
 * closed schemas before the text is read (ops.ts), then applied in order and
 * placed (apply.ts, place.ts), every pair of the topology kept.
 *
 * The text it answers is the serializer's canonical form, read back before it
 * is answered; a file that was not in it is normalized with a note, a file of
 * an older version is written as version 3 with a note. An element whose numbers
 * the write rounds is named in a line (rounding.ts).
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "@miragon/modeler-operations";
import { cut, EngineRefusal, parseOps, WORD_CAP } from "@miragon/modeler-operations";

import { TopologyBatch } from "./apply.ts";
import { OutOfBounds } from "./bounds.ts";
import type { TtDocument } from "./draft.ts";
import type { LayoutResult } from "./layout.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { TopologyText } from "./read.ts";
import { Redraw } from "./redraw.ts";
import { Repair } from "./repair.ts";
import { Rounding } from "./rounding.ts";
import { Tidy } from "./tidy.ts";

const LAYOUT_MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

/** a call of the engine on a text */
class EngineCall {
  readonly #text: string;
  readonly #ctx: EngineContext;

  constructor(text: string, ctx: EngineContext) {
    this.#text = text;
    this.#ctx = ctx;
  }

  /** one batch on the text */
  apply(raw: readonly unknown[]): EngineOutput {
    const { words } = this.#ctx;
    const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, words.operations);
    const read = new TopologyText(this.#text).read(words);
    const batch = new TopologyBatch(read.doc);
    const placed = batch.run(ops);
    const { created, aliases, changed, removed, notes, ids } = batch.report;
    const format = [...placed, ...new Rounding(batch.doc).lines()];
    const text = this.#written(batch.doc, "the change");
    return {
      text,
      unchanged: text === this.#text,
      report: {
        created: [...created],
        ...(Object.keys(aliases).length > 0 ? { aliases: { ...aliases } } : {}),
        changed: [...changed],
        removed: [...removed],
        notes: [...read.notes, ...notes],
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [...ids.created], changed: [...ids.changed], removed: [...ids.removed] },
    };
  }

  /** a layout pass on the text */
  layout(mode: ModelLayoutMode): EngineOutput {
    if (!LAYOUT_MODES.includes(mode)) {
      throw new EngineRefusal(
        "usage",
        `the Team Topology has no layout mode ${cut(String(mode), WORD_CAP)}; its modes: ${LAYOUT_MODES.join(", ")}`,
        "usage",
      );
    }
    const { doc, notes } = new TopologyText(this.#text).read(this.#ctx.words);
    const done = this.#layOut(doc, mode);
    const text = this.#written(doc, mode);
    const format = [...done.format, ...new Rounding(doc).lines()];
    return {
      text,
      unchanged: text === this.#text,
      report: {
        created: [],
        changed: [],
        removed: [],
        notes: [...notes, ...done.notes],
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [], changed: [], removed: [] },
    };
  }

  #layOut(doc: TtDocument, mode: ModelLayoutMode): LayoutResult {
    switch (mode) {
      case "tidy":
        return new Tidy(doc, this.#ctx.words).run();
      case "redraw":
        return new Redraw(doc, this.#ctx.words).run();
      case "repair":
        return new Repair(doc).run();
    }
  }

  /** the text of a topology `what` changed, after a net: nothing the engine changed lies outside its bounds */
  #written(doc: TtDocument, what: string): string {
    const far = OutOfBounds.first(doc);
    if (far !== undefined) throw far.after(what);
    return new TopologyText(this.#text).rewritten(doc);
  }
}

export const teamTopologyEngine: ModelEngine = {
  notation: "team-topologies",
  catalog: CATALOG,
  layoutModes: LAYOUT_MODES,
  apply: async (text, ops, ctx) => new EngineCall(text, ctx).apply(ops),
  layout: async (text, mode, ctx) => new EngineCall(text, ctx).layout(mode),
};
