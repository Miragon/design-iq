/**
 * The Board engine (docs/local-designiq-phase-2.md, 4.2): a batch of operations
 * or a layout mode on a `.board` text, with the schema model its canvas reads and
 * writes it with. Pure and synchronous inside (the contract's promise only wraps
 * it): the ops are checked against their closed schemas before the text is read,
 * then applied and placed in order (apply.ts, place.ts); the arrows whose ends
 * moved are turned to the sides their ends face (arrows.ts). The text it answers
 * is the strict reader's canonical form (read.ts), and a file that was not in it
 * is normalized with a note. The repository's models a model node may show come
 * from EngineContext.refs, which model a file is from the host's rule
 * (ModelFiles), which the host makes its engine with (boardEngine). Before the
 * text is written, every node the canvas drew, and every one the change made, is
 * checked to be one it still draws and to lie inside the board's bounds
 * (DrawnNodes).
 *
 * Layout: `tidy` (tidy.ts) and `repair` (arrows.ts). No `redraw` (E22): a board's
 * arrangement is its author's.
 */
import type { ModelFiles } from "@designiq/notations/reading/board";
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "@miragon/modeler-operations";
import { canonicalNote, cut, EngineRefusal, isCanonical, parseOps } from "@miragon/modeler-operations";

import { BoardBatch } from "./apply.ts";
import { ArrowSides } from "./arrows.ts";
import { Bounds } from "./bounds.ts";
import type { BoardDoc } from "./doc.ts";
import { ShowableModels } from "./files.ts";
import { CATALOG, FORMATS, MOVE_HINTS, SPECS } from "./ops.ts";
import { BoardText } from "./read.ts";
import { Tidy } from "./tidy.ts";

const LABEL = "Board";

/** the nodes the canvas draws of a board as it stands when this is made: the last net before a change is written */
class DrawnNodes {
  readonly #doc: BoardDoc;
  readonly #ids: ReadonlySet<string>;

  constructor(doc: BoardDoc) {
    this.#doc = doc;
    this.#ids = new Set([...doc.elements.keys()].filter((id) => doc.isDrawn(id)));
  }

  /**
   * A node the canvas drew before, or one the change `created`, that it would not
   * draw now (a number past what JSON keeps, written as null) is an engine bug,
   * refused `unexpected-change`; a node the change moved past the board's bounds by
   * a path no placement checks (a member carried along with its group) is no room.
   */
  check(created: readonly string[] = []): void {
    const doc = this.#doc;
    for (const id of [...this.#ids, ...created]) {
      if (!doc.elements.has(id) || doc.isDrawn(id) || doc.attrs(id).kind !== "node") continue;
      throw new EngineRefusal(
        "unexpected-change",
        "the engine wrote a board node the canvas would not draw; nothing was written",
        "internal",
      );
    }
    const board = new Bounds(doc, undefined);
    const [out] = [...doc.moved()].filter((id) => !board.hold(doc.abs(id))).sort();
    if (out !== undefined) throw Bounds.noRoom(undefined, `for ${cut(out)}`, out);
  }
}

/** a call of the engine on a text */
class EngineCall {
  readonly #text: string;
  readonly #ctx: EngineContext;

  constructor(text: string, ctx: EngineContext) {
    this.#text = text;
    this.#ctx = ctx;
  }

  /** one batch on the text; `files`: the host's rule for the file a model node names */
  apply(raw: readonly unknown[], files: ModelFiles): EngineOutput {
    const { refs, words } = this.#ctx;
    const ops = parseOps(raw, { specs: SPECS, placement: MOVE_HINTS, formats: FORMATS }, words.operations);
    const doc = BoardText.read(this.#text, words);
    const notes = this.#canonicalNotes(doc);
    const drawn = new DrawnNodes(doc);
    const batch = new BoardBatch(doc, new ShowableModels(files, refs), words);
    batch.apply(ops);
    const { created, aliases, changed, removed, ids, ...r } = batch.result;
    const format = [...r.format, ...new ArrowSides(doc).turnAt(doc.moved(), batch.freshArrows)];
    drawn.check(ids.created);
    const text = new BoardText(doc).canonical();
    return {
      text,
      unchanged: text === this.#text,
      report: {
        created: [...created],
        ...(Object.keys(aliases).length > 0 ? { aliases: { ...aliases } } : {}),
        changed: [...changed],
        removed: [...removed],
        notes: [...notes, ...r.notes],
        ...(format.length > 0 ? { format } : {}),
      },
      ids: { created: [...ids.created], changed: [...ids.changed], removed: [...ids.removed] },
    };
  }

  layout(mode: ModelLayoutMode): EngineOutput {
    if (mode === "redraw") {
      throw new EngineRefusal(
        "unsupported",
        "a board's arrangement is its author's: there is no redraw for a board; tidy removes overlaps and repair " +
          "turns arrows to the sides their ends face",
        "usage",
      );
    }
    const doc = BoardText.read(this.#text, this.#ctx.words);
    const notes = this.#canonicalNotes(doc);
    const drawn = new DrawnNodes(doc);
    const arrows = new ArrowSides(doc);
    const format = mode === "tidy" ? [...new Tidy(doc).run(), ...arrows.turnAt(doc.moved())] : arrows.turnAll();
    drawn.check();
    const text = new BoardText(doc).canonical();
    return {
      text,
      unchanged: text === this.#text,
      report: { created: [], changed: [], removed: [], notes, ...(format.length > 0 ? { format } : {}) },
      ids: { created: [], changed: [], removed: [] },
    };
  }

  /** the note on a file that was not in the canonical form: `doc` is the board the text holds, still unchanged */
  #canonicalNotes(doc: BoardDoc): string[] {
    return isCanonical(this.#text, new BoardText(doc).canonical()) ? [] : [canonicalNote(LABEL)];
  }
}

/**
 * The Board engine of a host whose model files `files` tells apart: which model
 * a file a model node names is, its notation and its id, the new node's id, and
 * whether a board can show it. The host makes the engine once, with its rule.
 */
export function boardEngine(files: ModelFiles): ModelEngine {
  return {
    notation: "board",
    catalog: CATALOG,
    layoutModes: ["tidy", "repair"],
    apply: async (text, ops, ctx) => new EngineCall(text, ctx).apply(ops, files),
    layout: async (text, mode, ctx) => new EngineCall(text, ctx).layout(mode),
  };
}
