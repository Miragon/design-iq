/**
 * Semantic BPMN editing on LIVE documents (ADR 0009): an agent sends operations
 * or a layout request instead of the whole XML, and @miragon/bpmn-cli, the
 * editing engine, computes the new XML, diagram included. The change loop every
 * notation shares (core/change.ts) saves it through the ordinary content save and
 * applies it again to a newer text on a concurrent change.
 *
 * BPMN's attempt runs the platform validator (checkModel, the save gate's own
 * check) inside the engine's transaction, which refuses a change that ADDS an
 * error; the loop's save then gates the whole document like every other save.
 *
 * Adapter implementations are injected (the content read/write/check of the
 * Live Host's application/content.ts), never imported: the use-cases only know
 * the engine and the port they are handed. The engine is handed in too
 * (BpmnEngineRunner): this module starts no thread; ./node binds these
 * use-cases to one shared BpmnEngine.
 */
import type { PutOutcome, SaveCheck } from "@designiq/content-core";
import type { ContentWire } from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";
import {
  BpmnError,
  type Change,
  type EditResult,
  type Finding,
  type FindResult,
  type FormatResult,
  kindsJson,
  type Operation,
  OPS_SCHEMA,
} from "@miragon/bpmn-cli";
import type { Finding as PlatformFinding } from "@miragon/design-iq-validator";
import type { ChangeReport, ToolWords } from "@miragon/modeler-operations";
import { DRY_RUN_IDS, oneOff } from "@miragon/modeler-operations";

import { type Attempt, type AttemptContext, changeModel, type ChangeResult, type ChangeTool } from "../core/change.ts";
import type { Lint } from "../core/host-types.ts";
import { proposedMarks, savedMarks } from "./marks.ts";
import type { BpmnEngineRunner } from "./tasks.ts";

/** the BPMN change on the wire, unchanged: a ChangeReport with its layout score */
export type BpmnChangeWire = ChangeReport & { layout: { score: number; before?: number } };

export interface BpmnEditIo {
  read(path: string): Promise<Pick<ContentWire, "path" | "content" | "baseVersion">>;
  write(
    path: string,
    body: { content: string; baseVersion: string; lint?: Lint; merge?: boolean },
  ): Promise<PutOutcome>;
  /** the save gate's verdict without saving (checkContent) — dry runs and the outline */
  check(path: string, body: { content: string; lint?: Lint }): Promise<SaveCheck>;
  /** the repository's model ids per notation — the link checks of the validator */
  modelIds(): Promise<ReadonlyMap<string, ReadonlySet<string>> | undefined>;
}

export interface ChangeOptions {
  /** compute and report, but do not save */
  dryRun?: boolean;
  /** the save gate's mode (lintArg); "warn" also lets the engine pass the validator's errors */
  lint?: Lint;
  /** apply only to this version of the document: a newer one is a conflict, never re-applied */
  baseVersion?: string;
  /** who asked (a login): the engine's share per caller (engine.ts) */
  owner?: string;
  /**
   * told the elements each attempt marks for whoever has the diagram open (marks.ts); the last call is the
   * answered attempt's. Beside the result, never in it: the Live Host sends the result on whole. BPMN only so far
   */
  onMarks?: (ids: readonly string[]) => void;
}

/** a BPMN change's result: the loop's, with the engine's report and layout score */
export type BpmnEditResult = ChangeResult<BpmnChangeWire>;

/** the Live Host's tool names: BPMN's texts are worded for them, and designIQ local translates them (engine-words.ts) */
const BPMN_WORDS: ToolWords = {
  outline: "get_process_outline",
  edit: "edit_process",
  operations: "edit_process's description",
  layout: "layout_process",
  validate: "validate_bpmn",
};

/** one change on the shared loop: bpmn-cli's result as the loop's attempt, its refusals as `bpmn-edit/<code>` */
function changeProcess(
  io: BpmnEditIo,
  path: string,
  tool: ChangeTool,
  compute: (xml: string, validator: AttemptContext) => Promise<EditResult>,
  options: ChangeOptions,
): Promise<BpmnEditResult> {
  return changeModel(
    io,
    path,
    tool,
    async (xml, context): Promise<Attempt<BpmnChangeWire>> => {
      // design-iq's validator is built in the engine's worker from the context (engine-worker.ts)
      const edit = await engine(() => compute(xml, context));
      options.onMarks?.(options.dryRun ? proposedMarks(edit, xml) : savedMarks(edit, edit.xml));
      return {
        text: edit.xml,
        unchanged: edit.unchanged,
        report: changeOf(edit),
        preexisting: edit.preexisting.map((f) => `[${f.code}] ${f.message}`),
      };
    },
    { ...options, prefix: "bpmn-edit", words: BPMN_WORDS },
  );
}

/** `ops`: bpmn-cli's batch (an array of {op, …}); checked by the engine */
export function editProcess(
  io: BpmnEditIo & { engine: BpmnEngineRunner },
  path: string,
  ops: unknown,
  options: ChangeOptions = {},
): Promise<BpmnEditResult> {
  return changeProcess(
    io,
    path,
    "edit",
    (xml, validator) => io.engine.run({ kind: "apply", xml, ops: ops as Operation[], validator }, options.owner),
    options,
  );
}

export type LayoutMode = "tidy" | "redraw";

export interface LayoutRequest {
  /** tidy: keep the drawing, remove overlaps and gaps; redraw: draw the whole diagram anew */
  mode: LayoutMode;
  /** redraw: sub-processes to draw expanded */
  expand?: string[];
  /** redraw: sub-processes to draw collapsed */
  collapse?: string[];
}

export function layoutProcess(
  io: BpmnEditIo & { engine: BpmnEngineRunner },
  path: string,
  request: LayoutRequest,
  options: ChangeOptions = {},
): Promise<BpmnEditResult> {
  if (request.mode === "tidy" && (request.expand?.length || request.collapse?.length)) {
    throw usage("`expand` and `collapse` redraw the diagram: use them with mode 'redraw'");
  }
  return changeProcess(
    io,
    path,
    "layout",
    (xml, validator) => io.engine.run({ kind: "apply", xml, ops: layoutOps(request), validator }, options.owner),
    options,
  );
}

function layoutOps(request: LayoutRequest): Operation[] {
  if (request.mode === "tidy") return [{ op: "tidy" }];
  const drawnAs = (ids: string[] | undefined, expanded: boolean): Operation[] =>
    (ids ?? []).map((id) => ({ op: "set", id, set: { expanded } }));
  return [...drawnAs(request.expand, true), ...drawnAs(request.collapse, false), { op: "layout" }];
}

export interface OutlineRequest {
  /** only the neighbourhood of this element */
  around?: string;
  /** with `around`: flow steps from it (default 2) */
  depth?: number;
  /** one element in its context: where it sits, its lane, before / after, what catches it */
  element?: string;
  /** only this process, pool or sub-process */
  scope?: string;
  /** the elements whose id, name, annotation text or vendor value contains this text */
  find?: string;
}

export interface OutlineWire {
  path: string;
  baseVersion: string;
  /** bpmn-cli's `show` text (or one line per hit of `find`): ids, kinds, names, lanes, links, flows */
  outline: string;
  /**
   * the save gate on the document as it is: its findings (an edit is saved
   * only when there are no errors, lint "block"), or why it refuses any save
   */
  saveGate?: { errors?: string[]; warnings: string[] } | { refused: string };
}

/** the model as text (bpmn-cli's `show`, or `find`): no XML, no geometry */
export async function outlineProcess(
  io: BpmnEditIo & { engine: BpmnEngineRunner },
  path: string,
  request: OutlineRequest,
  owner?: string,
): Promise<OutlineWire> {
  const views = (["around", "element", "scope", "find"] as const).filter((k) => request[k] !== undefined);
  if (views.length > 1) throw usage(`\`${views.join("` and `")}\` exclude each other: pick one view`);
  if (request.depth !== undefined && request.around === undefined) throw usage("`depth` goes only with `around`");
  const current = await io.read(path);
  const outline =
    request.find !== undefined
      ? findLines(
          await engine(() => io.engine.run({ kind: "find", xml: current.content, text: request.find! }, owner)),
          request.find,
        )
      : await engine(async () => {
          const shown = await io.engine.run(
            {
              kind: "show",
              xml: current.content,
              options: {
                ...(request.element !== undefined ? { id: request.element } : {}),
                ...(request.around !== undefined ? { around: request.around } : {}),
                ...(request.depth !== undefined ? { depth: request.depth } : {}),
                ...(request.scope !== undefined ? { in: request.scope } : {}),
              },
            },
            owner,
          );
          return toolWords(shown.text);
        });
  const gate = await io.check(current.path, { content: current.content, lint: "warn" });
  const saveGate = !gate.ok
    ? { refused: gate.message }
    : gate.errors?.length || gate.warnings.length
      ? { ...(gate.errors?.length ? { errors: gate.errors } : {}), warnings: gate.warnings }
      : undefined;
  return { path: current.path, baseVersion: current.baseVersion, outline, ...(saveGate ? { saveGate } : {}) };
}

/** `userTask Task_check "Check order" (in order-to-cash)` per hit */
function findLines({ hits }: FindResult, text: string): string {
  if (hits.length === 0) return `no element's id, name, text or vendor value contains "${text}"`;
  return hits
    .map(
      (h) =>
        `${h.kind} ${h.id}${h.name ? ` "${h.name}"` : ""}${h.in ? ` (in ${h.in})` : ""}` +
        (h.match ? ` [${h.match}]` : ""),
    )
    .join("\n");
}

/** the engine's own checks (Camunda, lint, layout) as platform findings; none for XML it cannot read */
export async function engineFindings(
  bpmnEngine: BpmnEngineRunner,
  xml: string,
  file: string,
  owner?: string,
): Promise<PlatformFinding[]> {
  let report;
  try {
    report = await bpmnEngine.run({ kind: "validate", xml }, owner);
  } catch (e) {
    if (e instanceof BpmnError) return [];
    throw e;
  }
  return report.findings.map((f) => ({
    severity: f.severity === "error" ? "ERROR" : "WARN",
    ruleId: `bpmn-cli/${f.code}`,
    file,
    message: toolWords(`${f.element ? `${f.element}: ` : ""}${f.message}`),
  }));
}

// ── results and errors ────────────────────────────────────────────────────────

/** `userTask Task_x "Name" - detail` */
const changeLine = (c: Change): string =>
  `${c.kind} ${c.id}${c.name ? ` "${c.name}"` : ""}${c.detail ? ` - ${toolWords(c.detail)}` : ""}`;

const warningLine = (w: Finding): string =>
  `${w.validator ? `[${w.validator}] ` : ""}${w.code}${w.element ? ` ${w.element}` : ""}: ${toolWords(w.message)}` +
  (w.hint ? ` (${toolWords(w.hint)})` : "");

function changeOf(edit: EditResult): BpmnChangeWire {
  const created = new Set(edit.created.map((c) => c.id));
  const renamed = Object.fromEntries(edit.renamed.map(({ from, to }) => [from, to]));
  const before = edit.score.before?.score;
  return {
    created: edit.created.map(changeLine),
    ...(Object.keys(edit.aliases).length ? { aliases: edit.aliases } : {}),
    // an element the batch created is listed once, as created
    changed: edit.changed.filter((c) => !created.has(c.id)).map(changeLine),
    ...(edit.renamed.length ? { renamed } : {}),
    removed: edit.removed.map(changeLine),
    warnings: edit.findings.map(warningLine),
    notes: edit.notes.map(toolWords),
    ...(edit.format.length ? { format: edit.format.map(formatLine) } : {}),
    layout: { score: edit.score.after.score, ...(before !== undefined ? { before } : {}) },
  };
}

/** `tidy #2: moved Task_a, Task_b; rerouted Flow_x` — or what the op noted when it did nothing */
function formatLine(f: FormatResult): string {
  const parts = (
    [
      ["moved", f.moved],
      ["rerouted", f.rerouted],
      ["reshaped", f.reshaped],
      ["colored", f.colored],
      ["labels placed", f.labels],
    ] as const
  ).flatMap(([what, ids]) => (ids?.length ? [`${what} ${ids.join(", ")}`] : []));
  const notes = (f.notes ?? []).map(toolWords);
  return `${f.op} #${f.index}: ${[...parts, ...notes].join("; ") || "nothing to do"}`;
}

/** runs the engine; its BpmnError becomes an AppError with an agent-readable message */
async function engine<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof BpmnError) throw engineError(e);
    throw e;
  }
}

const STATUS: Record<BpmnError["category"], number> = { usage: 400, model: 422, layout: 422, io: 422, internal: 500 };

/** the remedy of a refusal the CLI answers with --force, which the tools do not have */
const REMEDY: Record<string, string> = {
  E_IMPORT_LOSSY:
    "the engine would lose the listed content of this document; its XML needs that fixed first (save_bpmn_xml)",
  E_PARSE: "the engine cannot read this document as BPMN; its XML needs a fix first (save_bpmn_xml)",
  E_WOULD_DROP_CONTENT:
    "the engine does not delete content as a side effect: remove or move the listed elements first (in the same call)",
};

/**
 * the shape of the ids bpmn-cli gives new elements unless the file's lint declares its own conventions: the
 * element's type with a lower-case first letter, then its name in camelCase (`userTask_checkInvoice`)
 */
const NEW_ID = /^[a-z][A-Za-z]*_[A-Za-z][A-Za-z0-9]*$/;

/**
 * bpmn-cli's plain not-found (`No element with id "x"`, perhaps with "did you mean"), not one where it says
 * why the id is gone itself (an op before this one removed or renamed it) or that it names vendor data
 */
const PLAIN_NOT_FOUND = /^No [^"]+ with id "/;

/**
 * `E_NOT_FOUND in ops[1] (Task_Aa): No element with id "Task_Aa" (did you mean: Task_A?)`
 * plus the engine's details: the candidates, a room-making op, the errors a
 * change would add, the hint, in tool words (toolWords). A plain not-found of
 * an element of a new id's shape that is no typo of a candidate adds that ids
 * a dry run answered were never saved (DRY_RUN_IDS).
 */
export function engineError(e: BpmnError): AppError {
  const d = e.details;
  const where = [d.op !== undefined ? `in ops[${d.op}]` : "", d.element ? `(${d.element})` : ""].filter(Boolean);
  // an element of a new id's shape that no candidate is one character off: perhaps one a dry run answered
  const unsaved =
    e.code === "E_NOT_FOUND" &&
    PLAIN_NOT_FOUND.test(e.message) &&
    !e.message.includes("an op before this one") &&
    typeof d.element === "string" &&
    NEW_ID.test(d.element) &&
    !oneOff(d.element, d.candidates ?? [])
      ? `; ${DRY_RUN_IDS}`
      : "";
  const lines = [`${e.code}${where.length > 0 ? ` ${where.join(" ")}` : ""}: ${toolWords(e.message)}${unsaved}`];
  const errors = e.code === "E_VALIDATION" && Array.isArray(d.errors) ? (d.errors as Finding[]) : [];
  for (const f of errors) lines.push(`- ${warningLine({ ...f, hint: undefined })}`);
  // what a lossy import would drop
  if (e.code === "E_IMPORT_LOSSY" && Array.isArray(d.warnings))
    for (const w of d.warnings) lines.push(`- ${String(w)}`);
  // a message that asks "did you mean" names them already
  if (d.candidates?.length && !/did you mean/i.test(e.message)) lines.push(`candidates: ${d.candidates.join(", ")}`);
  if (d.ops !== undefined) lines.push(`send this op first, in the same call: ${JSON.stringify(d.ops)}`);
  const undrawn = errors.some((f) => f.validator === "design-iq" && f.code === "bpmn/di");
  const remedy =
    e.code === "E_VALIDATION"
      ? (undrawn ? 'end the batch with {"op":"layout"}, which draws what the operations left undrawn, or ' : "") +
        "complete the change in the same call (a boundary event together with the path after it, a gateway with its " +
        "branches)" +
        (errors.some((f) => f.validator === "design-iq")
          ? ", or pass lint 'warn' if the user wants to save the model with these errors"
          : "")
      : (REMEDY[e.code] ?? (d.hint ? toolWords(d.hint) : undefined));
  if (remedy) lines.push(`hint: ${remedy}`);
  return new AppError(`bpmn-edit/${kebab(e.code)}`, lines.join("\n"), { status: STATUS[e.category], expose: true });
}

/** E_NOT_FOUND → not-found (the house AppError codes are `<area>/<kebab>`) */
const kebab = (code: string): string =>
  code
    .replace(/^[EW]_/, "")
    .toLowerCase()
    .replaceAll("_", "-");

const usage = (message: string): AppError =>
  new AppError("bpmn-edit/usage", `E_USAGE: ${message}`, { status: 400, expose: true });

/**
 * The engine's texts are written for its CLI; its reading and checking commands
 * have tools of their own here. An op command (`bpmn move <file> X --lane L`)
 * stays: edit_process's description maps a flag onto its op key.
 */
const CLI_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/`bpmn show\b[^`]*` or `bpmn find\b[^`]*`/g, "get_process_outline (or its `find`)"],
  [/`bpmn find\b[^`]*`/g, "get_process_outline with `find`"],
  [/`bpmn show\b[^`]*`/g, "get_process_outline"],
  [/`bpmn guide kinds\b[^`]*`/g, "the kinds in edit_process's description"],
  [/`bpmn guide ops\b[^`]*`/g, "the ops in edit_process's description"],
  [/`bpmn guide\b[^`]*`/g, "edit_process's description"],
  [/`bpmn validate\b[^`]*`/g, "validate_bpmn"],
  [/\bbpmn validate\b/g, "validate_bpmn"],
  [/`bpmn apply\b[^`]*`/g, "one edit_process call"],
  [/`bpmn tidy\b[^`]*`/g, "layout_process with mode 'tidy'"],
  [/`bpmn layout\b[^`]*`/g, "layout_process with mode 'redraw'"],
  [/`bpmn new\b[^`]*`/g, "create_process"],
  [/`bpmn (?:diagram|render)\b[^`]*`/g, "the layout part of an edit_process result"],
  [/,? or (?:pass |use )?--force\b[^.;)]*/g, ""],
];

export function toolWords(text: string): string {
  return CLI_WORDS.reduce((t, [re, words]) => t.replace(re, words), text);
}

// ── tool copy derived from the engine (it follows the engine's version) ──────

interface OpDef {
  properties?: Record<string, unknown>;
  required?: string[];
}

const DEFS = OPS_SCHEMA.$defs as Record<string, OpDef>;

const opNamesOf = (def: string): string[] =>
  (DEFS[def] as unknown as { oneOf: { $ref: string }[] }).oneOf.map((r) => r.$ref.split("/").at(-1)!);

/** the ops of bpmn-cli's batch, in the schema's order */
export const OP_NAMES = opNamesOf("op") as [string, ...string[]];

const DRAWING_OP_NAMES = new Set(opNamesOf("drawingOp"));

/** `add      kind* name id as …` — one line per semantic op, `*` = required; the format ops on one line */
export function opsTable(): string {
  const format = DRAWING_OP_NAMES;
  const width = Math.max(...OP_NAMES.map((n) => n.length));
  const keys = (name: string) => {
    const def = DEFS[name] ?? {};
    return Object.keys(def.properties ?? {})
      .filter((k) => k !== "op")
      .map((k) => (def.required?.includes(k) ? `${k}*` : k))
      .join(" ");
  };
  const semantic = OP_NAMES.filter((n) => !format.has(n)).map((n) => `${n.padEnd(width)}  ${keys(n)}`);
  const drawing = OP_NAMES.filter((n) => format.has(n)).map((n) => (keys(n) ? `${n} (${keys(n)})` : n));
  return [...semantic, `diagram only: ${drawing.join("; ")}`].join("\n");
}

/** `task, userTask, …` — the element kinds an op names */
export function kindsList(): string {
  return kindsJson()
    .kinds.map((k) => k.kind)
    .join(", ");
}

/** `message (message), timer (timer), …, terminate` — the event triggers with their op keys */
export function triggersList(): string {
  return kindsJson()
    .triggers.filter(({ trigger }) => trigger !== "none")
    .map(({ trigger, keys }) => (keys.length ? `${trigger} (${keys.join(", ")})` : trigger))
    .join(", ");
}
