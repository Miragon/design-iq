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
 * An `accept` op changes nothing: the output declares the cases it names
 * (`accepted`), and the change loop's behaviour step holds them to the cases the
 * change turns red (core/behaviour.ts). No layout mode yet: the requirements
 * diagram's ops and modes come with PR 11. Registered in tests only until DMN's
 * registry line in ./engines.
 */
import type { EngineContext, EngineOutput, ModelEngine } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote } from "../kit/canonical.ts";
import { parseOps } from "../kit/ops.ts";
import { cut, opAt } from "../kit/report.ts";
import { addedFindings, analysisOf } from "./analysis.ts";
import { DmnBatch } from "./apply.ts";
import { CATALOG, FORMATS, HINTS, SPECS } from "./ops.ts";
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
  const ops = parseOps(raw, SPECS, HINTS, ctx.words.operations, FORMATS);
  const doc = await readDmn(text);
  step("read");
  const batch = new DmnBatch(doc.root, doc.ids, moddle());
  batch.apply(ops);
  step("ops");
  batch.checkCells();
  step("cell checks");
  const touched = batch.out.created.length + batch.out.changed.length + batch.out.removed.length > 0;
  const out = touched ? await writeDmn(doc.root) : doc.canonical;
  step("write");
  if (out !== text) await readBack(out);
  step("read back");
  const warnings: string[] = [];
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
      notes: [...(doc.canonical === text ? [] : [canonicalNote(LABEL), ...doc.notes]), ...r.notes],
    },
    ids: r.ids,
    ...(accepted.length > 0 ? { accepted } : {}),
  };
}

export const dmnEngine: ModelEngine = {
  notation: "dmn",
  catalog: CATALOG,
  layoutModes: [],
  apply: (text, ops, ctx) => runBatch(text, ops, ctx),
  layout: async (_text, mode) => {
    throw new EngineRefusal(
      "usage",
      `DMN has no layout mode ${mode} yet: the requirements diagram's modes come with its operations`,
      "usage",
    );
  },
};
