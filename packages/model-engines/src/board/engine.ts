/**
 * The Board engine (docs/local-designiq-phase-2.md, 4.2): a batch of operations
 * or a layout mode on a `.board` text, with the schema model its canvas reads and
 * writes it with. Pure and synchronous inside (the contract's promise only wraps
 * it): the ops are checked against their closed schemas before the text is read,
 * then applied and placed in order (apply.ts, place.ts); the arrows whose ends
 * moved are turned to the sides their ends face. The text it answers is the
 * strict reader's canonical form (read.ts), and a file that was not in it is
 * normalized with a note. The repository's models a model node may show come
 * from EngineContext.refs.
 *
 * Layout: `tidy` and `repair`. No `redraw` (E22): a board's arrangement is its
 * author's.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote, isCanonical } from "../kit/canonical.ts";
import { parseOps } from "../kit/ops.ts";
import { BoardBatch } from "./apply.ts";
import { BoardDoc } from "./doc.ts";
import { CATALOG, FORMATS, MOVE_HINTS, SPECS } from "./ops.ts";
import { tidy, turnArrows } from "./place.ts";
import { readBoard, writeBoard } from "./read.ts";

const LABEL = "Board";

function run(text: string, raw: readonly unknown[], ctx: EngineContext): EngineOutput {
  const ops = parseOps(raw, SPECS, MOVE_HINTS, ctx.words.operations, FORMATS);
  const doc = new BoardDoc(readBoard(text));
  const canonical = isCanonical(text, writeBoard(doc.board));
  const batch = new BoardBatch(doc, ctx.refs, ctx.words);
  batch.apply(ops);
  const r = batch.out;
  r.format.push(...turnArrows(doc, doc.moved(), batch.freshArrows));
  const out = writeBoard(doc.board);
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: r.created,
      ...(Object.keys(r.aliases).length > 0 ? { aliases: r.aliases } : {}),
      changed: r.changed,
      removed: r.removed,
      notes: [...(canonical ? [] : [canonicalNote(LABEL)]), ...r.notes],
      ...(r.format.length > 0 ? { format: r.format } : {}),
    },
    ids: r.ids,
  };
}

function layout(text: string, mode: ModelLayoutMode): EngineOutput {
  if (mode === "redraw") {
    throw new EngineRefusal(
      "unsupported",
      "a board's arrangement is its author's: there is no redraw for a board; tidy removes overlaps and repair " +
        "turns arrows to the sides their ends face",
      "usage",
    );
  }
  const doc = new BoardDoc(readBoard(text));
  const canonical = isCanonical(text, writeBoard(doc.board));
  let format: string[];
  if (mode === "tidy") {
    format = tidy(doc);
    format.push(...turnArrows(doc, doc.moved(), new Set()));
  } else {
    format = turnArrows(doc, undefined, new Set());
  }
  const out = writeBoard(doc.board);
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

export const boardEngine: ModelEngine = {
  notation: "board",
  catalog: CATALOG,
  layoutModes: ["tidy", "repair"],
  apply: async (text, ops, ctx) => run(text, ops, ctx),
  layout: async (text, mode) => layout(text, mode),
};
