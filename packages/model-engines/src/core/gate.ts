/**
 * The gate around a registered engine (docs/local-designiq-phase-2.md, 3.3 step
 * 2): the host runs it, so an engine stays pure text in, text out and needs
 * nothing of designIQ. One attempt:
 *
 * 1. the engine runs on the text with LF line endings, through the ChangeRunner;
 *    its EngineRefusal becomes the house AppError `<notation>-edit/<code>`;
 * 2. a text equal to the input after LF normalization is `unchanged`: nothing
 *    more to check, nothing to write;
 * 3. a structured notation's strict reader takes the output whatever `lint`
 *    says; a refusal there is an engine bug (`unexpected-change`, 500);
 * 4. checkModel before and after: an ERROR the change ADDED refuses
 *    `<notation>-edit/invalid-model` under lint "block" and is reported under
 *    "warn"; added findings become `[design-iq] <rule>: <message>` lines, except
 *    the rules the engine reports in its own words (the registry's ownRules,
 *    core/registry.ts), whose lines the engine's report carries as its
 *    `warnings` (they come first);
 * 5. the safety net: the model graphs before and after differ by exactly the ids
 *    the operations declare; any other difference is `unexpected-change`;
 * 6. a JSON notation's write that drops fields the operations did not ask for is
 *    a note with a count and a place, never a key's name (droppedFieldsNote,
 *    core/fields.ts of the kit, @miragon/modeler-operations). Only
 *    a text JSON notation's (docShape "text": Context Map, Team Topology, Value
 *    Chain), whose schema model serializes the file: a structured notation's
 *    text is its codec's format (the board's: JSON lines), which keeps every key
 *    its strict reader takes (step 3).
 *
 * The findings' messages are the validator's, as BPMN's engine reports them; a
 * host that must not show a model file's text (designIQ local) gives each its
 * sanitizer's fixed message by rule, as it does for BPMN.
 *
 * A runner that offers `gated` (WorkerRunner of ./node) runs all of this where
 * the engine runs, as this same function there with an InlineRunner: the steps
 * keep their order and a refusal comes back as the same AppError (core/runner.ts).
 */
import type { RefContext } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { byId } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { extractModelGraph, type ModelGraph } from "@designiq/notations/extract";
import { checkModel, type Finding } from "@miragon/design-iq-validator";
import type {
  ChangeReport,
  EngineContext,
  EngineOutput,
  EngineRefusal,
  ModelLayoutMode,
  RefusalCategory,
  ToolWords,
} from "@miragon/modeler-operations";
import { droppedFields, droppedFieldsNote, isEngineRefusal } from "@miragon/modeler-operations";

import { addedFindings } from "./findings.ts";
import type { Applied, Lint } from "./host-types.ts";
import type { RegisteredEngine } from "./registry.ts";
import type { ChangeRunner } from "./runner.ts";

/** an engine's work in one attempt: a batch of operations or a layout mode */
export type GateTask = { kind: "apply"; ops: readonly unknown[] } | { kind: "layout"; mode: ModelLayoutMode };

export interface GateRequest {
  /** the notation's descriptor id: the runner's key and the refusals' `<notation>-edit` */
  notation: string;
  /** the engine registered for `notation`, with the rules it reports in its own words */
  engine: RegisteredEngine;
  runner: ChangeRunner;
  task: GateTask;
  path: string;
  lint: Lint;
  modelIds?: ReadonlyMap<string, ReadonlySet<string>>;
  refs?: RefContext;
  words: ToolWords;
  owner?: string;
}

const STATUS: Record<RefusalCategory, number> = { usage: 400, model: 422, internal: 500 };

/** CRLF to LF: a file keeps its line ending on disk, an engine and the comparisons see LF */
export const lf = (text: string): string => text.replaceAll("\r\n", "\n");

/** an engine's refusal as the house AppError, exposed: its message names no file text */
export function refusalError(notation: string, e: EngineRefusal): AppError {
  const details = Object.keys(e.details).length > 0 ? { details: { ...e.details } } : {};
  return new AppError(`${notation}-edit/${e.code}`, e.message, {
    status: STATUS[e.category],
    expose: true,
    ...details,
  });
}

/** at most 10 ids, then how many more */
const idList = (ids: readonly string[]): string =>
  ids.length > 10 ? `${ids.slice(0, 10).join(", ")} and ${ids.length - 10} more` : ids.join(", ");

/** the engine did something it did not declare: a bug, exposed, in ids only */
const unexpected = (notation: string, message: string, ids?: string[]): AppError =>
  new AppError(`${notation}-edit/unexpected-change`, message, {
    status: 500,
    expose: true,
    ...(ids ? { details: { ids } } : {}),
  });

/** `- [rule] message`: how a refusal lists a finding */
const listed = (f: Finding): string => `- [${f.ruleId}] ${f.message}`;

function invalidModel(request: GateRequest, added: readonly Finding[], preexisting: readonly Finding[]): AppError {
  const what = request.task.kind === "apply" ? "the change" : "the layout";
  const errors = added.length === 1 ? "1 error" : `${added.length} errors`;
  const lines = [
    `${what} would add ${errors} the save gate refuses (lint 'block'):`,
    ...added.map(listed),
    ...(preexisting.length > 0 ? ["the document had these before your change:", ...preexisting.map(listed)] : []),
    request.task.kind === "apply"
      ? "Complete the change in the same call (add the operations that fix them), or pass lint 'warn' if the user " +
        "wants to save the model with these errors."
      : "Choose another layout mode, or pass lint 'warn' if the user wants to save the model with these errors.",
  ];
  return new AppError(`${request.notation}-edit/invalid-model`, lines.join("\n"), { status: 422, expose: true });
}

/** a node's or an edge's identity in the graph: what the safety net compares */
function signatures(graph: ModelGraph): Map<string, string> {
  const out = new Map<string, string[]>();
  const add = (id: string, signature: unknown[]): void => {
    out.set(id, [...(out.get(id) ?? []), JSON.stringify(signature)]);
  };
  for (const n of graph.nodes) add(n.id, ["node", n.type, n.name ?? null, n.extra?.between ?? null]);
  for (const e of graph.edges) add(e.id, ["edge", e.kind, e.from, e.to, e.name ?? null]);
  return new Map([...out].map(([id, list]) => [id, list.sort().join("\n")]));
}

/**
 * The ids whose node or edge differs between the graphs of `before` and `after`, sorted: one only one of
 * them has, or one whose signature changed; none where the notation has no graph. What the safety net holds
 * to the declared ids, and what designIQ's host for the engine checks answers for K8 (test/engine-kit.ts).
 */
export function graphChanges(notation: string, before: string, after: string): string[] {
  const graphBefore = extractModelGraph(notation, before);
  const graphAfter = extractModelGraph(notation, after);
  if (graphBefore === undefined || graphAfter === undefined) return [];
  const a = signatures(graphBefore);
  const b = signatures(graphAfter);
  return [...new Set([...a.keys(), ...b.keys()])].filter((id) => a.get(id) !== b.get(id)).sort();
}

/** the ids whose node or edge differs between the graphs of `before` and `after` but that `declared` lacks */
function undeclaredChanges(notation: string, before: string, after: string, declared: ReadonlySet<string>): string[] {
  return graphChanges(notation, before, after).filter((id) => !declared.has(id));
}

/** the engine's report in the wire's order, with the findings the change added: the engine's own words first */
function reportOf(out: EngineOutput, warnings: string[], notes: string[]): ChangeReport {
  const r = out.report;
  return {
    created: [...r.created],
    ...(r.aliases && Object.keys(r.aliases).length > 0 ? { aliases: { ...r.aliases } } : {}),
    changed: [...r.changed],
    ...(r.renamed && Object.keys(r.renamed).length > 0 ? { renamed: { ...r.renamed } } : {}),
    removed: [...r.removed],
    warnings: [...(r.warnings ?? []), ...warnings],
    notes: [...r.notes, ...notes],
    ...(r.format?.length ? { format: [...r.format] } : {}),
  };
}

/** a JSON text parsed, or undefined: a text JSON notation's text that is no JSON drops no field, its findings say what it is */
function json(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** one attempt of a registered engine on `text`, gated (see the header) */
export async function gatedApply(text: string, request: GateRequest): Promise<Applied> {
  const { engine: _engine, runner, owner, ...gate } = request;
  if (runner.gated) {
    // the whole attempt where the runner runs the engine; what crosses is plain data
    return runner.gated({ ...gate, text }, owner);
  }
  const { notation, path } = request;
  const input = lf(text);
  const ctx: EngineContext = { path, ...(request.refs ? { refs: request.refs } : {}), words: request.words };
  let out: EngineOutput;
  try {
    out = await request.runner.run(
      request.task.kind === "apply"
        ? { kind: "apply", notation, text: input, ops: request.task.ops, ctx }
        : { kind: "layout", notation, text: input, mode: request.task.mode, ctx },
      request.owner,
    );
  } catch (e) {
    if (isEngineRefusal(e)) throw refusalError(notation, e);
    throw e;
  }
  if (lf(out.text) === input) {
    return { ...out, unchanged: true, report: reportOf(out, [], []), preexisting: [] };
  }

  const descriptor = byId(notation);
  if (docCodecForPath(path)?.check?.(out.text) !== undefined) {
    throw unexpected(
      notation,
      `the engine wrote a ${descriptor?.noun.singular ?? "model"} text its reader refuses; nothing was written`,
    );
  }

  // the findings of both texts (after the engine: a refused batch costs no validation)
  const check = (t: string): Finding[] =>
    checkModel(t, {
      path,
      notation,
      ...(request.modelIds ? { modelIds: request.modelIds } : {}),
      ...request.refs,
    }) ?? [];
  const before = check(input);
  const after = check(out.text);
  const added = addedFindings(before, after);
  const addedErrors = added.filter((f) => f.severity === "ERROR");
  const preexisting = after.filter((f) => f.severity === "ERROR" && !addedErrors.includes(f));
  if (addedErrors.length > 0 && request.lint !== "warn") throw invalidModel(request, addedErrors, preexisting);
  const own = new Set(request.engine.ownRules ?? []);
  const warnings = added.filter((f) => !own.has(f.ruleId)).map((f) => `[design-iq] ${f.ruleId}: ${f.message}`);

  // the safety net: what changed in the model is what the operations declare
  const declared = new Set([...out.ids.created, ...out.ids.changed, ...out.ids.removed]);
  let undeclared: string[] | undefined;
  try {
    undeclared = undeclaredChanges(notation, input, out.text, declared);
  } catch {
    undeclared = undefined;
  }
  if (undeclared === undefined) {
    throw unexpected(
      notation,
      "the gate cannot read the model before and after the change, so it cannot check what the change did; " +
        "nothing was written",
    );
  }
  if (undeclared.length > 0) {
    throw unexpected(
      notation,
      `the engine changed ${idList(undeclared)}, which no operation names; nothing was written`,
      undeclared,
    );
  }

  // a JSON notation's serializer may drop what it does not know. Not a
  // structured notation's: the board's codec writes back every key its strict
  // reader took, and the Board engine changes only a node's place, group and z,
  // an arrow's sides and what an op names (engine kit K11 holds every other
  // key), so a board's write needs no note
  const notes: string[] = [];
  if (descriptor?.mediaKind === "json" && descriptor.docShape === "text") {
    const removed = new Set(out.ids.removed);
    const note = droppedFieldsNote(droppedFields(json(input), json(out.text), declared, removed), descriptor.label);
    if (note !== undefined) notes.push(note);
  }

  return {
    ...out,
    unchanged: false,
    report: reportOf(out, warnings, notes),
    preexisting: preexisting.map((f) => `[${f.ruleId}] ${f.message}`),
  };
}
