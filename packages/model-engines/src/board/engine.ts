/**
 * The Board engine (docs/local-designiq-phase-2.md, 4.2): a batch of operations
 * or a layout mode on a `.board` text, with the schema model its canvas reads and
 * writes it with. Pure and synchronous inside (the contract's promise only wraps
 * it): the ops are checked against their closed schemas before the text is read,
 * then applied and placed in order (apply.ts, place.ts); the arrows whose ends
 * moved are turned to the sides their ends face. The text it answers is the
 * strict reader's canonical form (read.ts), and a file that was not in it is
 * normalized with a note. The repository's models a model node may show come
 * from EngineContext.refs, which notation a file is of from the host's rule
 * (files.ts BoardFiles), which the host makes its engine with (boardEngine:
 * designIQ's registry, src/engines.ts). Before the text is written, every node
 * the canvas drew, and every one the change made, is checked to be one it still
 * draws and to lie inside the board's bounds (checkWritten).
 *
 * Layout: `tidy` and `repair`. No `redraw` (E22): a board's arrangement is its
 * author's.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote, isCanonical } from "../kit/canonical.ts";
import { parseOps } from "../kit/ops.ts";
import { cut } from "../kit/report.ts";
import { BoardBatch } from "./apply.ts";
import { BoardDoc } from "./doc.ts";
import type { BoardFiles } from "./files.ts";
import { CATALOG, FORMATS, MOVE_HINTS, SPECS } from "./ops.ts";
import { inBounds, outOfBounds, tidy, turnArrows } from "./place.ts";
import { readBoard, writeBoard } from "./read.ts";

const LABEL = "Board";

/** the nodes the canvas draws, by id */
const drawnIds = (doc: BoardDoc): Set<string> => new Set([...doc.elements.keys()].filter((id) => doc.isDrawn(id)));

/**
 * The last net before a change is written, as the Context Map's read-back: a node
 * the canvas drew before, or one the change made, that it would not draw now (a
 * number past what JSON keeps, written as null) is an engine bug, refused
 * `unexpected-change`; a node the change moved past the board's bounds by a path
 * no placement checks (a member carried along with its group) is no room.
 */
function checkWritten(doc: BoardDoc, before: ReadonlySet<string>, created: readonly string[]): void {
  for (const id of [...before, ...created]) {
    if (!doc.elements.has(id) || doc.isDrawn(id) || doc.attrs(id).kind !== "node") continue;
    throw new EngineRefusal(
      "unexpected-change",
      "the engine wrote a board node the canvas would not draw; nothing was written",
      "internal",
    );
  }
  const out = [...doc.moved()].filter((id) => !inBounds(doc, undefined, doc.abs(id))).sort();
  if (out.length > 0) throw outOfBounds(undefined, `for ${cut(out[0]!)}`, out[0]!);
}

function run(text: string, raw: readonly unknown[], ctx: EngineContext, files: BoardFiles): EngineOutput {
  const ops = parseOps(raw, { specs: SPECS, placement: MOVE_HINTS, formats: FORMATS }, ctx.words.operations);
  const doc = new BoardDoc(readBoard(text, ctx.words));
  const canonical = isCanonical(text, writeBoard(doc.board));
  const drawn = drawnIds(doc);
  const batch = new BoardBatch(doc, files, ctx.refs, ctx.words);
  batch.apply(ops);
  const r = batch.out;
  r.format.push(...turnArrows(doc, doc.moved(), batch.freshArrows));
  checkWritten(doc, drawn, r.ids.created);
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

function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): EngineOutput {
  if (mode === "redraw") {
    throw new EngineRefusal(
      "unsupported",
      "a board's arrangement is its author's: there is no redraw for a board; tidy removes overlaps and repair " +
        "turns arrows to the sides their ends face",
      "usage",
    );
  }
  const doc = new BoardDoc(readBoard(text, ctx.words));
  const canonical = isCanonical(text, writeBoard(doc.board));
  const drawn = drawnIds(doc);
  let format: string[];
  if (mode === "tidy") {
    format = tidy(doc);
    format.push(...turnArrows(doc, doc.moved(), new Set()));
  } else {
    format = turnArrows(doc, undefined, new Set());
  }
  checkWritten(doc, drawn, []);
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

/**
 * The Board engine of a host whose model files `files` tells apart: which
 * notation a file a model node names is of, and its stem, the new node's id.
 * The host makes it once, with its registry (designIQ: src/engines.ts).
 */
export function boardEngine(files: BoardFiles): ModelEngine {
  return {
    notation: "board",
    catalog: CATALOG,
    layoutModes: ["tidy", "repair"],
    apply: async (text, ops, ctx) => run(text, ops, ctx, files),
    layout: async (text, mode, ctx) => layout(text, mode, ctx),
  };
}
