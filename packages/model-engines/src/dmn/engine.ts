/**
 * The DMN engine's decision tables (docs/local-designiq-phase-2.md, 4.5 and PR
 * 9b): a batch of operations on a `.dmn` text, with the moddle dmn-js reads and
 * writes it with. One attempt:
 *
 * 1. the ops are checked against their closed schemas before the text is read;
 * 2. dmn-moddle reads the text (read.ts): a text a write would not keep whole
 *    is refused, a hand-formatted one is normalized with a note;
 * 3. the ops are applied in order (apply.ts), then the cell checks run on what
 *    they touched (cells.ts), each table against itself before the batch;
 * 4. dmn-moddle writes the model, and reads it back: a text it would not read
 *    whole is the engine's bug;
 * 5. the decision analysis of the text before and of the text written
 *    (analysis.ts): an ERROR the change added is refused (`rule`), a WARN it
 *    added is reported in the engine's words.
 *
 * The requirements diagram (PR 11): after the ops, one drawing pass draws what
 * they added and erases what they removed (place.ts), before the cell checks.
 * An `accept` op changes nothing: the output declares the cases it names
 * (`accepted`), and the change loop's behaviour step holds them to the cases the
 * change turns red (core/behaviour.ts). The layout modes tidy, redraw and
 * repair lay out the requirements diagram (layout.ts). Registered in ./engines
 * (PR 10).
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote } from "../kit/canonical.ts";
import { parseOps } from "../kit/ops.ts";
import { cut, opAt } from "../kit/report.ts";
import { addedFindings, analysisOf } from "./analysis.ts";
import { DmnBatch } from "./apply.ts";
import { redraw, repair, tidy } from "./layout.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
import { drawChanges } from "./place.ts";
import { moddle, readBack, readDmn, writeDmn } from "./read.ts";

const LABEL = "DMN";

/**
 * One batch on a text (see the header). `timings`, when given, gets each step's
 * milliseconds: the engine kit's K13 prints them.
 */
export async function runBatch(
  text: string,
  raw: readonly unknown[],
  ctx: EngineContext,
  timings?: Map<string, number>,
): Promise<EngineOutput> {
  let mark = performance.now();
  const step = (name: string): void => {
    const now = performance.now();
    timings?.set(name, (timings.get(name) ?? 0) + now - mark);
    mark = now;
  };
  const ops = parseOps(raw, { specs: SPECS, placement: HINTS, formats: FORMATS }, ctx.words.operations);
  const doc = await readDmn(text);
  step("read");
  const batch = new DmnBatch(doc.root, doc.ids, moddle());
  batch.apply(ops);
  step("ops");
  const drawn = drawChanges(doc.root, moddle(), doc.ids, batch.drd, ctx.words);
  step("drawing");
  batch.checkCells();
  step("cell checks");
  const touched = batch.out.created.length + batch.out.changed.length + batch.out.removed.length > 0;
  const out = touched ? await writeDmn(doc.root) : doc.canonical;
  step("write");
  if (out !== text) await readBack(out);
  step("read back");
  const warnings: string[] = [...batch.out.warnings];
  if (batch.analysed && out !== text) {
    const before = analysisOf(text);
    step("analysis before");
    const after = analysisOf(out);
    step("analysis after");
    for (const { finding: f, line, place } of addedFindings(before, after)) {
      if (f.severity === "ERROR") {
        const at = batch.touchOf(f.code, place.decision, place.rule, place.column);
        const ids = [place.decision, place.rule, place.column].filter((id): id is string => id !== undefined);
        throw new EngineRefusal("rule", at ? `${opAt(at.op, at.verb)}: ${line}` : line, "model", {
          ...(at ? { op: at.op } : {}),
          rule: f.code,
          ...(ids.length > 0 ? { ids: ids.map((id) => cut(id)) } : {}),
        });
      }
      if (f.severity === "WARN") warnings.push(line);
    }
  }
  const r = batch.out;
  const accepted = ops.flatMap((op) =>
    op.verb === "accept"
      ? (op.value.failing as (string | number)[]).map((c) => ({
          op: op.index,
          case: typeof c === "string" ? c.trim() : c,
        }))
      : [],
  );
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: r.created,
      ...(Object.keys(r.aliases).length > 0 ? { aliases: r.aliases } : {}),
      changed: r.changed,
      removed: r.removed,
      warnings,
      notes: [...(doc.canonical === text ? [] : [canonicalNote(LABEL), ...doc.notes]), ...r.notes, ...drawn.notes],
      ...(drawn.format.length > 0 ? { format: drawn.format } : {}),
    },
    ids: { ...r.ids, changed: [...r.ids.changed, ...batch.fallbackIds()] },
    ...(accepted.length > 0 ? { accepted } : {}),
  };
}

/** one layout mode on a text (layout.ts) */
async function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): Promise<EngineOutput> {
  const doc = await readDmn(text);
  const laid =
    mode === "tidy"
      ? tidy(doc.root, moddle(), doc.ids, ctx.words)
      : mode === "redraw"
        ? redraw(doc.root, moddle(), doc.ids)
        : repair(doc.root, moddle(), doc.ids, ctx.words);
  const out = laid.format.length > 0 ? await writeDmn(doc.root) : doc.canonical;
  if (out !== text) await readBack(out);
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: [],
      changed: [],
      removed: [],
      notes: [...(doc.canonical === text ? [] : [canonicalNote(LABEL), ...doc.notes]), ...laid.notes],
      ...(laid.format.length > 0 ? { format: laid.format } : {}),
    },
    ids: { created: laid.ids?.created ?? [], changed: laid.ids?.changed ?? [], removed: [] },
  };
}

export const dmnEngine: ModelEngine = {
  notation: "dmn",
  catalog: CATALOG,
  layoutModes: ["tidy", "redraw", "repair"],
  apply: (text, ops, ctx) => runBatch(text, ops, ctx),
  layout: (text, mode, ctx) => layout(text, mode, ctx),
};
