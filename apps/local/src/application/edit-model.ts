/**
 * The op lane of designIQ local (ADR 0010 decision 6, docs/local-designiq-design.md#op-lane,
 * docs/local-designiq-phase-2.md): edit_model, layout_model and
 * describe_operations through @designiq/model-engines' dispatch. BPMN goes to
 * bpmn-cli (ADR 0009) on the process's one shared engine, a notation with a
 * registered engine to that engine through the ChangeRunner and the gate, both on
 * the core's change loop over the file store (ModelEditIo): read, apply, refuse
 * added ERRORs (unless lint "warn"), compare-and-set, apply again up to
 * MAX_ATTEMPTS times unless `baseVersion` is pinned. A notation without an engine
 * is refused here, before anything is read, with what to use instead.
 *
 * Everything an engine says reaches the model, so it passes its notation's
 * words (engineWordsOf: BPMN's engineText, with local tool words, no quoted
 * source and platform findings with their fixed messages; a registered engine's
 * own words with the findings' fixed messages only) and the report is fitted to
 * ANSWER_LIMIT. The ids a finding may keep are the ones
 * the file's outline shows before the change and after it (host-internal: the
 * text after it is the one the loop hands the save gate), read where
 * outline-ids.ts reads them: off the server's thread for a large text, while the
 * attempt and the save run. An engine refusal (an exposed AppError) becomes a
 * Refusal with the same treatment. The save gate's findings name what validate
 * checks besides (validate.ts VALIDATE_ADDS: a decision's analysis and test
 * cases), which their count leaves out: a warning of the decision analysis that
 * the change added is in the report's warnings, never in the gate's count.
 */
import { AppError } from "@designiq/http-kit";
import {
  type BpmnEngineRunner,
  catalogNamesOf,
  catalogText,
  type ChangeRunner,
  editModel as dispatchEdit,
  editNotationsOf,
  engineFor,
  type EngineRegistry,
  kindsList,
  layoutModel as dispatchLayout,
  layoutModesOf,
  type Lint,
  MAX_ATTEMPTS,
  type ModelEditIoWithEngine,
  type ModelEditResult,
  type ModelLayoutMode,
  type ModelLayoutRequest,
  opsTable,
  type ToolWords,
  triggersList,
} from "@designiq/model-engines";
import { byExtension, byId } from "@designiq/notations";

import { fitLists } from "../domain/answer.ts";
import { insteadOf } from "../domain/edit-lanes.ts";
import { engineText, type EngineWords, engineWordsOf, localWords } from "../domain/engine-words.ts";
import { Refusal } from "../domain/refusal.ts";
import type { RepoContext } from "./context.ts";
import { modelEditIo } from "./model-io.ts";
import { eachOnce, readerOf } from "./outline-ids.ts";
import { VALIDATE_ADDS } from "./validate.ts";

export { MAX_ATTEMPTS };

/** designIQ local's tool names, the words a registered engine's texts are put in */
export const LOCAL_TOOL_WORDS: ToolWords = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
  validate: "validate",
};

/** the engines the op lane runs: BPMN's worker, the runner of the registered engines, and the registry */
export interface EditEngines {
  readonly bpmn: BpmnEngineRunner;
  readonly runner: ChangeRunner;
  readonly registry: EngineRegistry;
}

/** a rule id an engine refusal names: kebab words, with the rule's family before a slash or without one */
const RULE = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * What an engine refusal's details state as data, for its structuredContent
 * (docs/local-designiq-phase-2.md, 3.4 and 3.6): the op's index and, where the
 * code is `rule`, the rule, both also in its message. Nothing else of them: ids
 * and a `send` skeleton are in the message's words only.
 */
function refusalFacts(e: AppError): Record<string, unknown> | undefined {
  const op = e.details?.op;
  const rule = e.code.endsWith("/rule") ? e.details?.rule : undefined;
  const facts = {
    ...(Number.isSafeInteger(op) && (op as number) >= 0 ? { op } : {}),
    ...(typeof rule === "string" && rule.length <= 80 && RULE.test(rule) ? { rule } : {}),
  };
  return Object.keys(facts).length > 0 ? facts : undefined;
}

/**
 * `fn`, with an exposed engine error (AppError) turned into a Refusal in local
 * words without quoted source, with its op and rule as facts; `ids`: the ids its
 * findings may keep, read when there is such an error; `words`: the engine's
 * (BPMN's engineText unless named)
 */
export async function asRefusal<T>(
  fn: () => Promise<T>,
  ids?: () => Promise<ReadonlySet<string>>,
  words: EngineWords = engineText,
): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError && e.expose) {
      throw new Refusal(e.code, words(e.message, await ids?.()), undefined, refusalFacts(e));
    }
    throw e;
  }
}

/** the notation of a path the op lane may change; anything else is refused with what to use instead */
function opLaneNotation(tool: string, path: string, registry: EngineRegistry): string {
  const notation = byExtension(path)?.id;
  if (notation === undefined) {
    throw new Refusal("path/not-a-model", `Refused: ${path} is not a model file of a registered notation.`);
  }
  const edit = editNotationsOf(registry);
  if (!edit.includes(notation)) {
    const label = byId(notation)?.label ?? notation;
    throw new Refusal(
      "edit-model/no-engine",
      `${tool} does not change ${label} models in this version: ${insteadOf(notation, edit)}`,
    );
  }
  return notation;
}

export interface ChangeRequest {
  dryRun?: boolean;
  baseVersion?: string;
  lint?: Lint;
}

/** what the model sees of a change: the engine's report in local words, fitted to ANSWER_LIMIT */
export type ChangeAnswer =
  | {
      ok: true;
      path: string;
      notation: string;
      /** saved; false on a dry run and when nothing changed */
      written: boolean;
      dryRun?: true;
      /** a dry run: whether the save gate would take the result, and why not */
      wouldSave?: boolean;
      refused?: string;
      /** the change left the file byte for byte as it was */
      unchanged?: true;
      attempts: number;
      /** the file's token after the save (the one the change was computed on when nothing was written) */
      baseVersion: string;
      created: string[];
      changed: string[];
      /** "old -> new" */
      renamed: string[];
      removed: string[];
      /** batch aliases: "$name = id" */
      aliases: string[];
      /** findings the change added */
      warnings: string[];
      notes: string[];
      /** what each drawing op did: placement, routing and layout, in words */
      drawing: string[];
      /** DMN: what the change does to the decision's stored test cases */
      tests?: string[];
      /** BPMN only: the layout score after the change, and before it */
      layout?: { score: number; before?: number };
      /**
       * the save gate's findings on the whole file, sanitized; `validateAdds`: what validate checks besides
       * (VALIDATE_ADDS: a decision's analysis and test cases), which the gate's count leaves out
       */
      save?: { warnings: string[]; errors?: string[]; validateAdds?: string };
      /** a dry run that would change something: how to take its marks back when the change is dropped */
      ifDropped?: string;
    }
  | { ok: false; conflict: true; path: string; attempts: number; message: string };

/** designIQ cannot see the person's answer to a proposed change, so the agent says when it was a no */
const IF_DROPPED =
  "until it is saved, an editor outside this chat that supports it shows you on this model and, in a BPMN process, " +
  "marks the elements it would change. If it is dropped, because the user says no or for another reason, call " +
  "withdraw_dry_run with the same path and root.";

/** `marked`: the agent's record tells open modelers what the change marks */
function answerOf(
  path: string,
  notation: string,
  out: ModelEditResult,
  ids: ReadonlySet<string>,
  marked: boolean,
): ChangeAnswer {
  const wordsOf = engineWordsOf(notation);
  const words = (text: string): string => wordsOf(text, ids);
  if (!out.ok) return { ok: false, conflict: true, path, attempts: out.attempts, message: words(out.message) };
  const c = out.change;
  const validateAdds = VALIDATE_ADDS[notation];
  return fitLists({
    ok: true,
    path: out.path,
    notation,
    written: out.written,
    ...(out.dryRun ? { dryRun: true as const } : {}),
    ...(out.wouldSave !== undefined ? { wouldSave: out.wouldSave } : {}),
    ...(out.refused !== undefined ? { refused: words(out.refused) } : {}),
    ...(out.unchanged ? { unchanged: true as const } : {}),
    attempts: out.attempts,
    baseVersion: out.baseVersion,
    created: c.created.map(words),
    changed: c.changed.map(words),
    renamed: Object.entries(c.renamed ?? {}).map(([from, to]) => `${from} -> ${to}`),
    removed: c.removed.map(words),
    aliases: Object.entries(c.aliases ?? {}).map(([alias, id]) => `${alias} = ${id}`),
    warnings: c.warnings.map(words),
    notes: c.notes.map(words),
    drawing: (c.format ?? []).map(words),
    ...(c.tests ? { tests: c.tests.map(words) } : {}),
    ...(c.layout ? { layout: c.layout } : {}),
    ...(out.save
      ? {
          save: {
            warnings: out.save.warnings.map(words),
            ...(out.save.errors?.length ? { errors: out.save.errors.map(words) } : {}),
            ...(validateAdds !== undefined ? { validateAdds } : {}),
          },
        }
      : {}),
    ...(marked && isProposal(out) ? { ifDropped: IF_DROPPED } : {}),
  });
}

/**
 * The file's io for one change, and the ids a sanitized finding may keep: those
 * the outline shows of the text before the change, and of every text the loop
 * hands the save gate (the change's result), so a warning that names an element
 * the change created keeps its id. Each text's are read as it comes (outline-ids.ts:
 * a large one off the server's thread, beside the attempt and the save), each
 * text once, and `ids` gives those of every text handed on so far. Host-internal:
 * the ids never leave here but inside the finding lines engineText keeps them in.
 */
async function changeIo(
  ctx: RepoContext,
  engines: EditEngines,
  path: string,
): Promise<{ io: ModelEditIoWithEngine; ids: () => Promise<Set<string>> }> {
  const read = eachOnce(readerOf(ctx));
  const reading = [read(path, (await ctx.store.read(ctx.repo, path)).content)];
  const seen = (text: string): void => {
    reading.push(read(path, text));
  };
  const ids = async (): Promise<Set<string>> => new Set((await Promise.all(reading)).flatMap((set) => [...set]));
  const base = modelEditIo(ctx, read);
  const io: ModelEditIoWithEngine = {
    ...base,
    engine: engines.bpmn,
    write: (p, body) => (seen(body.content), base.write(p, body)),
    check: (p, body) => (seen(body.content), base.check(p, body)),
  };
  return { io, ids };
}

/** the elements a change marks for whoever has the diagram open: those of the attempt that was answered */
interface Marks {
  ids: readonly string[];
}

/** a dry run the user can say yes to: it would change something, and the save gate would take it */
const isProposal = (out: ModelEditResult): boolean => out.ok && !out.unchanged && out.wouldSave === true;

/** tells the agent's record what the change marks; one that is refused or changes nothing marks nothing new */
function reportMarks(ctx: RepoContext, out: ModelEditResult, { ids }: Marks): void {
  if (!out.ok) return;
  if (out.written) ctx.agent?.saved(out.path, ids);
  else if (isProposal(out)) ctx.agent?.proposed(out.path, ids);
}

function options(req: ChangeRequest, engines: EditEngines, marks: Marks) {
  return {
    ...(req.dryRun !== undefined ? { dryRun: req.dryRun } : {}),
    ...(req.baseVersion !== undefined ? { baseVersion: req.baseVersion } : {}),
    ...(req.lint !== undefined ? { lint: req.lint } : {}),
    registry: engines.registry,
    runner: engines.runner,
    words: LOCAL_TOOL_WORDS,
    onMarks: (ids: readonly string[]) => {
      marks.ids = ids;
    },
  };
}

/** edit_model: operations on a model's ids (BPMN: bpmn-cli's batch; a registered engine: its catalog's) */
export async function editModel(
  ctx: RepoContext,
  engines: EditEngines,
  req: { path: string; ops: unknown[] } & ChangeRequest,
): Promise<ChangeAnswer> {
  const notation = opLaneNotation("edit_model", req.path, engines.registry);
  const { io, ids } = await changeIo(ctx, engines, req.path);
  const marks: Marks = { ids: [] };
  const out = await asRefusal(
    () => dispatchEdit(io, req.path, req.ops, options(req, engines, marks)),
    ids,
    engineWordsOf(notation),
  );
  reportMarks(ctx, out, marks);
  return answerOf(req.path, notation, out, await ids(), ctx.agent !== undefined);
}

/** layout_model: a mode the notation has (BPMN: tidy or redraw, with expand and collapse for redraw) */
export async function layoutModel(
  ctx: RepoContext,
  engines: EditEngines,
  req: { path: string; mode: ModelLayoutMode; expand?: string[]; collapse?: string[] } & ChangeRequest,
): Promise<ChangeAnswer> {
  const notation = opLaneNotation("layout_model", req.path, engines.registry);
  const { io, ids } = await changeIo(ctx, engines, req.path);
  const request: ModelLayoutRequest = {
    mode: req.mode,
    ...(req.expand ? { expand: req.expand } : {}),
    ...(req.collapse ? { collapse: req.collapse } : {}),
  };
  const marks: Marks = { ids: [] };
  const out = await asRefusal(
    () => dispatchLayout(io, req.path, request, options(req, engines, marks)),
    ids,
    engineWordsOf(notation),
  );
  reportMarks(ctx, out, marks);
  return answerOf(req.path, notation, out, await ids(), ctx.agent !== undefined);
}

/** describe_operations' answer */
export interface OperationsAnswer {
  notation: string;
  /** whether edit_model changes this notation in this version */
  engine: boolean;
  /** the modes layout_model takes for it (none without an engine) */
  layoutModes: string[];
  text: string;
}

/**
 * The operations edit_model takes for `notation` and its layout modes (BPMN:
 * derived from the pinned bpmn-cli; a registered engine: its catalog), or what
 * to use instead.
 */
export function describeOperations(notation: string, registry: EngineRegistry): OperationsAnswer {
  const layoutModes = [...layoutModesOf(registry, notation)];
  if (notation === "bpmn") return { notation, engine: true, layoutModes, text: BPMN_OPERATIONS() };
  const engine = engineFor(registry, notation);
  if (engine === undefined) {
    const label = byId(notation)?.label ?? notation;
    return {
      notation,
      engine: false,
      layoutModes,
      text:
        `edit_model has no operations for ${label} models in this version. ` +
        insteadOf(notation, editNotationsOf(registry)),
    };
  }
  return { notation, engine: true, layoutModes, text: catalogText(engine, LOCAL_TOOL_WORDS, catalogNamesOf(notation)) };
}

/** the BPMN operations, in the spirit of the Live Host's edit_process description, in local words */
const BPMN_OPERATIONS = (): string =>
  localWords(
    [
      "edit_model on a BPMN process: operations on its element ids (get_outline lists them), applied in their order " +
        "as one transaction. The diagram is computed: a hand-drawn one is kept, new elements go next to their " +
        "neighbours. New ids are readable and deterministic (userTask_checkInvoice, flow_checkInvoiceToShip); " +
        '`"as": "$name"` names what an op creates for later ops. The diagram-only ops run after every model op of ' +
        "the batch. Refused as a whole when an op fails or the change adds a validation error (unless lint is " +
        "'warn'). A change the file got meanwhile gets the ops applied again (`baseVersion` makes it a conflict). A " +
        "write does not redraw the diagram: end a process built from scratch with layout_model (mode 'redraw'), and " +
        'a batch whose new elements the engine cannot place (lanes, pools) with {"op":"layout"}.',
      'Example: [{"op":"add","kind":"userTask","name":"Check invoice","after":"Activity_ReceiveInvoice","as":"$check"},' +
        '{"op":"add","kind":"boundaryEvent:timer","name":"2 days","on":"$check","set":{"timer":"P2D"},"as":"$late"},' +
        '{"op":"add","kind":"endEvent","name":"Invoice escalated","after":"$late"}]',
      `Ops (* = required):\n${opsTable()}`,
      "A new node goes `after` X (appended after a gateway or a path's end, else spliced into X's outgoing flow), " +
        "`before` Y, into `flow` F, between `after` X and `before` Y, unconnected `in` a process, pool or " +
        "sub-process, or `on` an activity (boundary events); `to` T also connects it. `split`: a gateway, its " +
        "branches and the join. `remove` bridges the gap (`withBranch`: removes the path behind). `set` (on `set` " +
        'and `add`): name, doc, condition, default, lane, calledElement, calledDecision, prefixed vendor keys; "" ' +
        "removes. A format op's `path` is [fromId, toId].",
      `Kinds: ${kindsList()}. Triggers follow the kind (boundaryEvent:timer) with their keys: ${triggersList()}. ` +
        "In designIQ a sub-process is its own .bpmn, linked from a callActivity (`calledElement` = its file stem); a " +
        "businessRuleTask links its .dmn by `calledDecision` (file stem).",
      "An engine error starts with its code (E_NOT_FOUND, ...); a save the gate refuses with its verdict. A hint may " +
        'name an op as a CLI command: `bpmn move <file> X --lane L` is {"op":"move","ids":["X"],"lane":"L"}.',
      "Layout modes (layout_model): tidy (keeps the drawing and only removes overlaps and small gaps); redraw " +
        "(draws the whole diagram anew, colours and ids survive; `expand` and `collapse` name sub-processes to " +
        "draw expanded or collapsed).",
    ].join("\n\n"),
  );
