/**
 * The Team Topology engine (docs/local-designiq-phase-2.md, 4.4), as far as PR
 * 8a goes: the layout modes on a `.tt` or `.ttm.json` text, read and written
 * with the schema model the canvas uses (read.ts). It takes no operation yet
 * (they come with PR 8b, which registers it in engines.ts); an empty batch
 * normalizes the text. Pure and synchronous inside (the contract's promise only
 * wraps it).
 *
 * The text it answers is the serializer's canonical form, read back before it
 * is answered; a file that was not in it is normalized with a note, a file of
 * an older version is written as version 3 with a note.
 */
import { INTERACTION_MODES, TEAM_TYPES, type TtDocument } from "@miragon/team-topologies-schema-model";

import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode, OpCatalog } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote, isCanonical } from "../kit/canonical.ts";
import { cut, WORD_CAP } from "../kit/report.ts";
import { endsOf, outside } from "./arrange.ts";
import { type LayoutResult, redraw, repair, rounded, tidy } from "./layout.ts";
import { outsideRefusal, readTopology, versionNote, writeChanged, writeTopology } from "./read.ts";

const LABEL = "Team Topology";

const MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

/** what the engine offers so far: no operation; the kinds, hints, id schemes and refusals the operations will use */
export const CATALOG: OpCatalog = {
  ops: [],
  kinds: { team: [...TEAM_TYPES], interaction: [...INTERACTION_MODES] },
  placement: ["below", "above", "leftOf", "rightOf"],
  ids: ["team_<slug>", "int_<a>_<b>", "flow_<slug>", "ann_<target suffix>"],
  examples: [],
  refusals: ["parse", "would-drop", "usage", "not-facing", "pair-exists", "direction", "pair-broken", "no-room"],
};

/** a topology read, with the note its first write owes the file (a version, or the canonical form) */
function read(text: string): { doc: TtDocument; notes: string[] } {
  const { doc, version } = readTopology(text);
  const note = versionNote(version) ?? (isCanonical(text, writeTopology(doc)) ? undefined : canonicalNote(LABEL));
  return { doc, notes: note === undefined ? [] : [note] };
}

function answer(text: string, doc: TtDocument, notes: readonly string[], format: readonly string[]): EngineOutput {
  const lines = [...format, ...rounded(doc)];
  const out = writeChanged(doc, text);
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: [],
      changed: [],
      removed: [],
      notes: [...notes],
      ...(lines.length > 0 ? { format: lines } : {}),
    },
    ids: { created: [], changed: [], removed: [] },
  };
}

function apply(text: string, ops: readonly unknown[]): EngineOutput {
  if (ops.length > 0) {
    throw new EngineRefusal(
      "usage",
      `the Team Topology engine takes no operations yet; its layout modes: ${MODES.join(", ")}`,
      "usage",
    );
  }
  const { doc, notes } = read(text);
  return answer(text, doc, notes, []);
}

function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): EngineOutput {
  if (!MODES.includes(mode)) {
    throw new EngineRefusal(
      "usage",
      `the Team Topology has no layout mode ${cut(String(mode), WORD_CAP)}; its modes: ${MODES.join(", ")}`,
      "usage",
    );
  }
  const { doc, notes } = read(text);
  const before = endsOf(doc);
  const done: LayoutResult =
    mode === "tidy" ? tidy(doc, before, ctx.words) : mode === "redraw" ? redraw(doc, before) : repair(doc, before);
  // a net: each mode stops short of the bounds (a note that follows what it is on included)
  const far = outside(doc);
  if (far !== undefined) throw outsideRefusal(far, mode);
  return answer(text, doc, [...notes, ...done.notes], done.format);
}

export const teamTopologyEngine: ModelEngine = {
  notation: "team-topology",
  catalog: CATALOG,
  layoutModes: MODES,
  apply: async (text, ops) => apply(text, ops),
  layout: async (text, mode, ctx) => layout(text, mode, ctx),
};
