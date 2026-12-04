/**
 * The op lane of designIQ local in phase 1 (ADR 0010 decision 6,
 * docs/local-designiq-design.md#op-lane): edit_model, layout_model and
 * describe_operations. BPMN goes through @designiq/model-engines (bpmn-cli, ADR
 * 0009) on the process's one shared engine, injected, with the core's BpmnEditIo
 * over the file store: read, apply, refuse added ERRORs (unless lint "warn"),
 * compare-and-set, apply again up to MAX_ATTEMPTS times unless `baseVersion` is
 * pinned. The other notations get their engines in phase 2; asked for one, the
 * tools say what to use instead.
 *
 * Everything the engine says reaches the model, so it passes engineText (local
 * tool words, no quoted source, platform findings with their fixed messages) and
 * the report is fitted to ANSWER_LIMIT. An engine refusal (an exposed AppError)
 * becomes a Refusal with the same treatment.
 */
import { AppError } from "@designiq/http-kit";
import {
  type BpmnEditResult,
  type BpmnEngineRunner,
  editProcess,
  kindsList,
  layoutProcess,
  type LayoutRequest,
  type Lint,
  MAX_ATTEMPTS,
  opsTable,
  triggersList,
} from "@designiq/model-engines";
import { byExtension, byId } from "@designiq/notations";

import { fitLists } from "../domain/answer.ts";
import { insteadOf, OP_LANE } from "../domain/edit-lanes.ts";
import { engineText, localWords } from "../domain/engine-words.ts";
import { Refusal } from "../domain/refusal.ts";
import { bpmnEditIo } from "./bpmn-io.ts";
import type { RepoContext } from "./context.ts";
import { idsOf } from "./models.ts";

export { MAX_ATTEMPTS };

/** `fn`, with an exposed engine error (AppError) turned into a Refusal in local words without quoted source */
export async function asRefusal<T>(fn: () => Promise<T>, ids?: ReadonlySet<string>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError && e.expose) throw new Refusal(e.code, engineText(e.message, ids));
    throw e;
  }
}

/** the notation of a path the op lane may change; anything else is refused with what to use instead */
function opLaneNotation(tool: string, path: string): string {
  const notation = byExtension(path)?.id;
  if (notation === undefined) {
    throw new Refusal("path/not-a-model", `Refused: ${path} is not a model file of a registered notation.`);
  }
  if (!OP_LANE.includes(notation)) {
    const label = byId(notation)?.label ?? notation;
    throw new Refusal(
      "edit-model/no-engine",
      `${tool} does not change ${label} models in this version: ${insteadOf(notation)}`,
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
      /** what each drawing op did */
      drawing: string[];
      layout: { score: number; before?: number };
      /** the save gate's findings on the whole file, sanitized */
      save?: { warnings: string[]; errors?: string[] };
    }
  | { ok: false; conflict: true; path: string; attempts: number; message: string };

function answerOf(path: string, notation: string, out: BpmnEditResult, ids: ReadonlySet<string>): ChangeAnswer {
  const words = (text: string): string => engineText(text, ids);
  if (!out.ok) return { ok: false, conflict: true, path, attempts: out.attempts, message: words(out.message) };
  const c = out.change;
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
    layout: c.layout,
    ...(out.save
      ? {
          save: {
            warnings: out.save.warnings.map(words),
            ...(out.save.errors?.length ? { errors: out.save.errors.map(words) } : {}),
          },
        }
      : {}),
  });
}

/** the ids the outline of the file shows: what a sanitized finding may keep */
async function outlineIdsOf(ctx: RepoContext, path: string): Promise<Set<string>> {
  return idsOf(path, (await ctx.store.read(ctx.repo, path)).content);
}

/** edit_model: operations on a model's ids (BPMN: bpmn-cli's batch) */
export async function editModel(
  ctx: RepoContext,
  engine: BpmnEngineRunner,
  req: { path: string; ops: unknown[] } & ChangeRequest,
): Promise<ChangeAnswer> {
  const notation = opLaneNotation("edit_model", req.path);
  const ids = await outlineIdsOf(ctx, req.path);
  const out = await asRefusal(() => editProcess({ ...bpmnEditIo(ctx), engine }, req.path, req.ops, options(req)), ids);
  return answerOf(req.path, notation, out, ids);
}

/** layout_model: BPMN's tidy or redraw */
export async function layoutModel(
  ctx: RepoContext,
  engine: BpmnEngineRunner,
  req: { path: string } & LayoutRequest & ChangeRequest,
): Promise<ChangeAnswer> {
  const notation = opLaneNotation("layout_model", req.path);
  const ids = await outlineIdsOf(ctx, req.path);
  const request: LayoutRequest = {
    mode: req.mode,
    ...(req.expand ? { expand: req.expand } : {}),
    ...(req.collapse ? { collapse: req.collapse } : {}),
  };
  const out = await asRefusal(
    () => layoutProcess({ ...bpmnEditIo(ctx), engine }, req.path, request, options(req)),
    ids,
  );
  return answerOf(req.path, notation, out, ids);
}

function options(req: ChangeRequest): { dryRun?: boolean; baseVersion?: string; lint?: Lint } {
  return {
    ...(req.dryRun !== undefined ? { dryRun: req.dryRun } : {}),
    ...(req.baseVersion !== undefined ? { baseVersion: req.baseVersion } : {}),
    ...(req.lint !== undefined ? { lint: req.lint } : {}),
  };
}

/** describe_operations' answer */
export interface OperationsAnswer {
  notation: string;
  /** whether edit_model changes this notation in this version */
  engine: boolean;
  text: string;
}

/** the operations edit_model takes for `notation` (BPMN: derived from the pinned bpmn-cli), or what to use instead */
export function describeOperations(notation: string): OperationsAnswer {
  const label = byId(notation)?.label ?? notation;
  if (!OP_LANE.includes(notation)) {
    return {
      notation,
      engine: false,
      text: `edit_model has no operations for ${label} models in this version. ${insteadOf(notation)}`,
    };
  }
  return { notation, engine: true, text: BPMN_OPERATIONS() };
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
    ].join("\n\n"),
  );
