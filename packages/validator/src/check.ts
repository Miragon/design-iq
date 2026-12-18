/**
 * THE one check dispatch (checkModel) and the two layers every notation without an XML checker
 * of its own goes through: the parse baseline of its media kind (checkModelBaseline) and the
 * schema model of a Miragon JSON notation (checkSchemaModel). What a notation checks of its text
 * is its module's (src/notations/), what a model references in the repo the folder's (folder.ts).
 */
import { byExtension, byId } from "@designiq/notations";
import { docCodecFor } from "@designiq/notations/codecs";
import { extractModelGraph, XMLValidator } from "@designiq/notations/extract";

import type { DslDiagnostic } from "./dsl.ts";
import { errorText, type Finding, type NotationCheck } from "./finding.ts";
import { type CheckContext, checkRefs } from "./folder.ts";
import { checkBoardNodes } from "./notations/board.ts";
import { checkBpmn } from "./notations/bpmn.ts";
import { checkContextMap } from "./notations/context-map.ts";
import { checkDmn } from "./notations/dmn.ts";
import { checkEventStorming, eventStormingDiagnostics } from "./notations/event-storming.ts";
import { checkMarkdown } from "./notations/markdown.ts";
import { checkTeamTopology } from "./notations/team-topology.ts";
import { checkValueChain } from "./notations/value-chain.ts";
import { checkWardley, wardleyDiagnostics } from "./notations/wardley.ts";

/** a text DSL's reader (dsl.ts): its WARNs, and its diagnostics as rule, line and kind */
interface DslReading {
  findings: NotationCheck;
  diagnostics: (raw: string) => DslDiagnostic[];
}

/**
 * The readers the canvases open a text DSL with, beside the lenient extractors
 * the graph comes from (extract.ts): what they could not read as written, a
 * name they renamed, a reference to an element that is not there. Keyed by a
 * Map like SCHEMA_CHECKS (the notation id may be a caller's free text).
 */
const DSL_READERS: ReadonlyMap<string, DslReading> = new Map([
  ["wardley", { findings: checkWardley, diagnostics: wardleyDiagnostics }],
  ["event-storming", { findings: checkEventStorming, diagnostics: eventStormingDiagnostics }],
]);

/**
 * The findings of a text DSL's own reader (`parseDSLWithDiagnostics` of
 * @miragon/wardley-dsl and @miragon/event-storming-dsl, the readers the
 * canvases open the file with), as rule, line and kind: never the reader's
 * words, which quote the source. [] for a notation without such a reader. A
 * reader that throws gives one diagnostic at line 0. designIQ local's text
 * lane compares them before and after an edit; checkModelBaseline reports
 * them as WARNs.
 */
export function dslDiagnostics(raw: string, opts: { notation: string }): DslDiagnostic[] {
  return DSL_READERS.get(opts.notation)?.diagnostics(raw) ?? [];
}

/**
 * Baseline parse gate for models WITHOUT a dedicated checker (any registered
 * notation that is not .bpmn/.dmn): a discovered model must at minimum parse
 * per its notation's mediaKind — a broken .tt/.vc.json used to pass
 * validation untouched. Pure: no filesystem, no process.exit. Deliberately
 * mechanical: notation-specific structure checks are the per-notation
 * checkers' (epic #118, step 3; checkSchemaModel runs this gate first).
 */
export function checkModelBaseline(raw: string, opts: { file?: string; notation: string }): Finding[] {
  const file = opts.file ?? `<${opts.notation}>`;
  const findings: Finding[] = [];
  // a STRUCTURED notation's at-rest text is its codec's canonical format
  // (the board's JSON lines), NOT a plain mediaKind document: the mediaKind
  // parse gate would false-positive on every valid file. The text is read as
  // strictly as its canvas reads it back (the codec's check): a line the
  // total decode would skip, a second header or a repeated id is content the
  // next save would drop, an ERROR under `<notation>/parse` ("board/parse")
  if (byId(opts.notation)?.docShape === "structured") {
    const reason = docCodecFor(opts.notation)?.check?.(raw);
    if (reason !== undefined) {
      findings.push({ severity: "ERROR", ruleId: `${opts.notation}/parse`, file, message: reason });
    }
    return findings;
  }
  const err = (message: string): void => {
    findings.push({ severity: "ERROR", ruleId: "baseline/parse", file, message });
  };
  switch (byId(opts.notation)?.mediaKind) {
    case "json":
      try {
        JSON.parse(raw);
      } catch (e) {
        err(`not parseable as JSON: ${(e as Error).message}`);
      }
      break;
    case "xml": {
      const wf = XMLValidator.validate(raw);
      if (wf !== true) err(`not well-formed XML: ${wf.err.msg}`);
      break;
    }
    case "dsl":
      // DSL extractors are lenient by design (unknown lines are ignored) —
      // the gate catches a parser that throws outright as an ERROR, and
      // what the canvas's own reader could not read as written (a line it
      // keeps but does not draw, a reference to nothing, a renamed
      // duplicate) as WARNs: the canvas opens such a file, so neither a
      // repo's CI nor a save fails on them
      try {
        extractModelGraph(opts.notation, raw);
      } catch (e) {
        err(`not parseable: ${(e as Error).message}`);
        break;
      }
      for (const f of DSL_READERS.get(opts.notation)?.findings(raw, file) ?? []) findings.push(f);
      break;
    case "markdown":
      // every text parses; a document's diagrams are its ```mermaid fences
      for (const f of checkMarkdown(raw, file)) findings.push(f);
      break;
  }
  return findings;
}

interface SchemaCheck {
  /** the rule a refusal of the schema model is reported under */
  ruleId: string;
  check: NotationCheck;
}

/** each JSON notation's schema model, read the way its canvas reads the file
 *  (a Map, not an object: the notation id may be a caller's free text such
 *  as "constructor") */
const SCHEMA_CHECKS: ReadonlyMap<string, SchemaCheck> = new Map([
  ["team-topology", { ruleId: "team-topology/schema", check: checkTeamTopology }],
  ["context-map", { ruleId: "context-map/schema", check: checkContextMap }],
  ["value-chain", { ruleId: "value-chain/schema", check: checkValueChain }],
]);

/**
 * The schema check of a Miragon JSON notation (Team Topology, Context Map,
 * Value Chain): the file is parsed with the notation's schema model, the
 * same parse its canvas opens it with, so everything the model refuses (a
 * duplicate or reserved id, a coordinate out of range, a newer version) is
 * an ERROR — a save would otherwise land a file the canvas cannot open.
 * Text that is no JSON keeps the baseline's finding, and a notation without
 * a schema model gets the baseline alone. Pure: no filesystem, no
 * process.exit.
 */
export function checkSchemaModel(raw: string, opts: { file?: string; notation: string }): Finding[] {
  const baseline = checkModelBaseline(raw, opts);
  const schema = SCHEMA_CHECKS.get(opts.notation);
  // a structured notation's text is its codec's format, not the schema
  // model's document (the baseline skips it for the same reason)
  if (!schema || baseline.length > 0 || byId(opts.notation)?.docShape === "structured") return baseline;
  const file = opts.file ?? `<${opts.notation}>`;
  try {
    return schema.check(raw, file);
  } catch (error) {
    // a schema model that throws must not end the CLI run or turn a save
    // into a 500; its canvas cannot open that file either
    const reason = error instanceof Error ? error.message : String(error);
    return [{ severity: "ERROR", ruleId: schema.ruleId, file, message: `(root): could not be checked: ${reason}` }];
  }
}

/**
 * THE one check dispatch: the platform check for whatever notation `ctx.path`
 * is — full checkers for BPMN/DMN, the schema model for the Miragon JSON
 * notations, the codec's strict reader for a board (and what it shows that
 * its canvas cannot), the mediaKind baseline for everything else, plus the
 * generic dangling-reference rule for ANY notation with a refs emitter; `undefined`
 * when the path matches no registered notation (the file is not a model;
 * nothing to check) or `ctx.notation` names none (a mistyped id must not
 * pass a file unchecked). Consumed by the CLI (runCli) AND the Live Host's
 * save gate (application/content.ts) so both always agree.
 */
export function checkModel(raw: string, ctx: CheckContext): Finding[] | undefined {
  const notation = ctx.notation ?? byExtension(ctx.path)?.id;
  if (!notation || !byId(notation)) return undefined;
  try {
    const base =
      notation === "bpmn"
        ? checkBpmn(raw, ctx.path)
        : notation === "dmn"
          ? checkDmn(raw, ctx.path)
          : checkSchemaModel(raw, { file: ctx.path, notation });
    // what a board shows that its canvas cannot, on a board its reader takes
    const board =
      notation === "board" && !base.some((f) => f.severity === "ERROR") ? checkBoardNodes(raw, ctx.path) : [];
    return [...base, ...board, ...checkRefs(notation, raw, ctx)];
  } catch (e) {
    // the last line of defence: a reader that throws on a text it cannot read
    // makes that file's ERROR, never a CLI run that ends before the other
    // files are reported or a save that answers 500 (review L13)
    const ruleId = byId(notation)?.mediaKind === "xml" ? `${notation}/xml` : `${notation}/parse`;
    return [{ severity: "ERROR", ruleId, file: ctx.path, message: `could not be read: ${errorText(e)}` }];
  }
}
