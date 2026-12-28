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
 * an older version is written as version 3 with a note.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "@miragon/modeler-operations";
import { canonicalNote, cut, EngineRefusal, isCanonical, parseOps, WORD_CAP } from "@miragon/modeler-operations";

import { TopologyBatch } from "./apply.ts";
import { OutOfBounds } from "./bounds.ts";
import type { TtDocument } from "./draft.ts";
import type { LayoutResult } from "./layout.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { readTopology, versionNote, writeChanged, writeTopology } from "./read.ts";
import { Redraw } from "./redraw.ts";
import { Repair } from "./repair.ts";
import { Rounding } from "./rounding.ts";
import { Tidy } from "./tidy.ts";

const LABEL = "Team Topology";

const MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

/** a topology read, with the note its first write owes the file (a version, or the canonical form) */
function read(text: string, ctx: EngineContext): { doc: TtDocument; notes: string[] } {
  const { doc, version } = readTopology(text, ctx.words);
  const note = versionNote(version) ?? (isCanonical(text, writeTopology(doc)) ? undefined : canonicalNote(LABEL));
  return { doc, notes: note === undefined ? [] : [note] };
}

/** a changed topology's text, after a net: nothing the engine changed lies outside its bounds */
function written(text: string, doc: TtDocument, what: string): string {
  const far = OutOfBounds.first(doc);
  if (far !== undefined) throw far.after(what);
  return writeChanged(doc, text);
}

/** one batch on a text */
function run(text: string, raw: readonly unknown[], ctx: EngineContext): EngineOutput {
  const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, ctx.words.operations);
  const { doc, notes } = read(text, ctx);
  const batch = new TopologyBatch(doc);
  batch.apply(ops);
  batch.place();
  const r = batch.out;
  r.format.push(...new Rounding(doc).lines());
  const out = written(text, doc, "the change");
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: r.created,
      ...(Object.keys(r.aliases).length > 0 ? { aliases: r.aliases } : {}),
      changed: r.changed,
      removed: r.removed,
      notes: [...notes, ...r.notes],
      ...(r.format.length > 0 ? { format: r.format } : {}),
    },
    ids: r.ids,
  };
}

function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): EngineOutput {
  if (!MODES.includes(mode)) {
    throw new EngineRefusal(
      "usage",
      `the Team Topology has no layout mode ${cut(String(mode), WORD_CAP)}; its modes: ${MODES.join(", ")}`,
      "usage",
    );
  }
  const { doc, notes } = read(text, ctx);
  const done: LayoutResult =
    mode === "tidy"
      ? new Tidy(doc, ctx.words).run()
      : mode === "redraw"
        ? new Redraw(doc, ctx.words).run()
        : new Repair(doc).run();
  // a net: each mode stops short of the bounds (a note that follows what it is on included)
  const out = written(text, doc, mode);
  const format = [...done.format, ...new Rounding(doc).lines()];
  return {
    text: out,
    unchanged: out === text,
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

export const teamTopologyEngine: ModelEngine = {
  notation: "team-topology",
  catalog: CATALOG,
  layoutModes: MODES,
  apply: async (text, ops, ctx) => run(text, ops, ctx),
  layout: async (text, mode, ctx) => layout(text, mode, ctx),
};
