/**
 * Deterministic validation of a content repository (the slim contract).
 *
 * A content repo is a root `designiq.yml` naming the folder its BPMN processes
 * live in (@designiq/notations/content); a process IS a `.bpmn` file there. This
 * checks the mechanical invariants that make each model trustworthy and
 * editable: well-formed XML, sound BPMN flow structure, and a COMPLETE BPMNDI
 * section (every flow node has a shape — Hard Rule 2, or the visual editor
 * breaks). It also cross-checks callActivity → calledElement against the other
 * processes in the repo. Nothing else about the layout is assumed. Every other
 * notation gets its own check through checkModel: the schema model of a
 * Miragon JSON notation, the strict reader of a board (its reading's
 * findings), the parse baseline of the rest.
 *
 * This module is the library's entry and holds its public API alone; the
 * checks are a module each:
 *  - notations/<notation>.ts: a notation's own check of one model text
 *    (NotationCheck of finding.ts), BPMN and DMN on the XML checks they share
 *    (xml.ts), Wardley Map and Event Storming on their readers' frame (dsl.ts);
 *  - check.ts: the dispatch (checkModel), the parse baseline and the layer of
 *    the schema models;
 *  - folder.ts: the checks of the repository as a whole (discovery, the
 *    models folder, duplicate ids, references between models);
 *  - cli/: the CLI on top of them.
 *
 * Library use:  import { checkBpmnXml } from "@miragon/design-iq-validator" — a PURE function
 * over a single BPMN XML string (no filesystem, no process.exit). The CLI starts
 * from src/cli.ts (a dedicated entry, so importing this module never runs it).
 */
export { checkModel, checkModelBaseline, checkSchemaModel, dslDiagnostics } from "./check.ts";
export {
  CLI_USAGE,
  type CliReport,
  runCli,
  type SanitizedFinding,
  sanitizedFinding,
  sanitizedLine,
} from "./cli/run.ts";
export type { DslDiagnostic, DslDiagnosticKind } from "./dsl.ts";
export type { Finding, Severity } from "./finding.ts";
export type { CheckContext } from "./folder.ts";
export { checkBpmnXml } from "./notations/bpmn.ts";
export { checkDmnXml } from "./notations/dmn.ts";
