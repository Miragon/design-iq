/**
 * The model use-cases of designIQ local (ADR 0010,
 * docs/local-designiq-design.md#tools and #app-only-tools).
 *
 * App-only (the widget, key required; the only results that carry file text):
 *   readModel     get_model_content  → LocalContentWire {repo, path, content, baseVersion, next?}:
 *                 the text, or the part of it that starts at `from` and takes at most
 *                 `maxBytes` on the wire (domain/content-parts.ts)
 *   saveModel     save_model_content → {ok: true, …PutContentResultWire} or the conflict
 *   modelVersion  model_version      → ModelVersionWire
 *   listWidgetModels widget_list_models → WidgetListModelsWire (paths, notations, names,
 *                 one notation or every one, at most WIDGET_LIST_CAP, a query; no
 *                 text, the modeler's "Open…");
 *   listWidgetFolder widget_list_folder → WidgetFolderWire (one folder: its folders with
 *                 their counts, its models' paths, notations and names; no text, the
 *                 "Open…" tree; the models folder's also the models shown there
 *                 recently, its Recent);
 *                 widget_create_model is createModel
 * Model-visible (outlines, counts, ids, names and sanitized diagnostics only):
 *   saveModelText the text lane's save (edit_text): the write path with lint
 *                 "block" by default, findings and refusals sanitized, a conflict
 *                 without the file's text
 *   listModels    list_models: path, notation, name, a one-line summary, finding counts;
 *                 at most LIST_MODELS_CAP models, then where the rest lies and the
 *                 path to continue after
 *   createModel   create_model: a new model from the notation's template
 *
 * The wire shapes are the Live Host's (apps/live-host/src/http/mcp.ts), so the
 * widgets run unchanged; `repo` is the root id (FolderAnswer.id).
 */
import type { SaveRefusal } from "@designiq/content-core";
import type {
  LocalContentWire,
  ModelVersionWire,
  PutContentResultWire,
  WidgetFolderEntryWire,
  WidgetFolderWire,
  WidgetListModelsWire,
  WidgetModelWire,
} from "@designiq/contracts/live-host";
import { byExtension, modelStem, processIdFromName } from "@designiq/notations";
import { deriveView } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { markdownSections } from "@designiq/notations/markdown";
import { templateFor } from "@designiq/notations/templates";
import { checkModel, type Finding } from "@miragon/design-iq-validator";

import { partEnd } from "../domain/content-parts.ts";
import {
  folderContents,
  inListFolder,
  LIST_MODELS_CAP,
  LIST_MODELS_MAX_CHARS,
  listAfter,
  listFolder,
  listFrameChars,
  matchesQuery,
  type MoreElsewhere,
  type MoreIn,
  moreIn,
  type NarrowWith,
  narrowWith,
  queryWords,
  utf8Bytes,
  WIDGET_LIST_CAP,
  WIDGET_LIST_MAX_BYTES,
} from "../domain/model-list.ts";
import { RECENT_MAX } from "../domain/modelers.ts";
import { ITEM_TEXT_CAP } from "../domain/outline/types.ts";
import { Refusal } from "../domain/refusal.ts";
import { diagnosticLine, diagnosticLines, sanitizeFindings } from "../domain/sanitize.ts";
import type { Lint, ListedModel } from "../ports/content-store.ts";
import type { RepoContext } from "./context.ts";
import { type IdsReader, readerOf } from "./outline-ids.ts";

/**
 * A model file larger than the size cap (from git or another tool): none of its
 * saves could land, so no modeler opens it. Undefined within the cap, else the
 * refusal, in the model's words and the widget's: the cap and the path, no word
 * of the file.
 */
export function aboveCap(ctx: RepoContext, path: string, text: string): Refusal | undefined {
  if (Buffer.byteLength(text, "utf8") <= ctx.store.maxBytes) return undefined;
  const cap = `${Math.round(ctx.store.maxBytes / 1_000_000)} MB`;
  return new Refusal(
    "content/too-large",
    `Refused: ${path} is larger than ${cap}, the most designIQ saves, so no modeler opens it. Never read or print ` +
      "the file yourself.",
    `This file is larger than ${cap}, the most designIQ saves, so the modeler does not open it.`,
    { path },
  );
}

/**
 * get_model_content: the file's text, for the widget only, without the Live Host's
 * `xml` alias, which no widget reads. With `maxBytes`, the part of the text that
 * starts at `from` (UTF-16 code units) and takes at most that many bytes as an
 * app-only answer carries it, and where the next part starts when one follows. A
 * file above the size cap is refused (aboveCap), not read in parts.
 */
export async function readModel(
  ctx: RepoContext,
  path: string,
  part: { from?: number; maxBytes?: number } = {},
): Promise<LocalContentWire> {
  const stored = await ctx.store.read(ctx.repo, path);
  const text = stored.content;
  const refused = aboveCap(ctx, stored.path, text);
  if (refused) throw refused;
  const from = Math.min(part.from ?? 0, text.length);
  const end = part.maxBytes === undefined ? text.length : partEnd(text, from, part.maxBytes);
  return {
    repo: ctx.id,
    path: stored.path,
    content: from === 0 && end === text.length ? text : text.slice(from, end),
    baseVersion: stored.baseVersion,
    ...(end < text.length ? { next: end } : {}),
  };
}

/** save_model_content's answer, the Live Host's shape */
export type SaveModelResult =
  | ({ ok: true } & PutContentResultWire)
  | { ok: false; conflict: true; path: string; currentContent: string; baseVersion: string; message: string };

/**
 * save_model_content: the widget's save, lint "warn" unless it says otherwise. A
 * stale baseVersion is the conflict result (the widgets' "Load their version"
 * card); a save gate refusal is a thrown Refusal whose `widgetMessage` is the
 * validator's own text (the widget shows it to its user) and whose `message` is
 * sanitized.
 */
export async function saveModel(
  ctx: RepoContext,
  req: { path: string; content: string; baseVersion: string; lint?: Lint },
): Promise<SaveModelResult> {
  const out = await ctx.store.save(ctx.repo, req.path, {
    content: req.content,
    baseVersion: req.baseVersion,
    lint: req.lint ?? "warn",
  });
  if (out.ok) return { ok: true, ...out.result };
  if ("conflict" in out) {
    return {
      ok: false,
      conflict: true,
      path: out.conflict.path,
      currentContent: out.conflict.currentContent,
      baseVersion: out.conflict.baseVersion,
      message: out.conflict.error,
    };
  }
  throw await gateRefusal(readerOf(ctx), req.path, req.content, out.refused, out.findings);
}

/** model_version: the file's current token, null when it is gone */
export async function modelVersion(ctx: RepoContext, path: string): Promise<ModelVersionWire> {
  return { repo: ctx.id, path, baseVersion: await ctx.store.version(ctx.repo, path) };
}

/** the text lane's save answer: what the model may see of it */
export type SaveTextResult =
  | { ok: true; path: string; baseVersion: string; warnings: string[]; errors?: string[] }
  | { ok: false; conflict: true; path: string; baseVersion: string; message: string };

/**
 * The save of a text an AI edit computed (the text lane): lint "block" unless the
 * caller passes "warn", the validator's findings as sanitized lines, a conflict
 * without the file's text, a gate refusal as a Refusal with a sanitized message.
 * `wardley` as SaveRequest.wardley.
 */
export async function saveModelText(
  ctx: RepoContext,
  req: { path: string; content: string; baseVersion: string; lint?: Lint; wardley?: "patch" | "as-is" },
): Promise<SaveTextResult> {
  const out = await ctx.store.save(ctx.repo, req.path, {
    content: req.content,
    baseVersion: req.baseVersion,
    lint: req.lint ?? "block",
    ...(req.wardley ? { wardley: req.wardley } : {}),
  });
  if (out.ok) {
    // the outline ids only where a finding may name them
    const ids = out.findings.length > 0 ? await readerOf(ctx)(req.path, out.next) : undefined;
    const warnings = diagnosticLines(
      out.findings.filter((f) => f.severity === "WARN"),
      { ids, text: out.next },
    );
    const errors = diagnosticLines(
      out.findings.filter((f) => f.severity === "ERROR"),
      { ids, text: out.next },
    );
    return {
      ok: true,
      path: out.result.path,
      baseVersion: out.result.baseVersion,
      warnings,
      ...(errors.length > 0 ? { errors } : {}),
    };
  }
  if ("conflict" in out) {
    return {
      ok: false,
      conflict: true,
      path: out.conflict.path,
      baseVersion: out.conflict.baseVersion,
      message: `${out.conflict.path} changed on disk since your baseVersion; read its outline again and repeat the edit.`,
    };
  }
  throw await gateRefusal(readerOf(ctx), req.path, req.content, out.refused, out.findings);
}

/** one row of list_models */
export interface ModelSummary {
  path: string;
  /** the notation's registry id */
  notation: string;
  /** the model's own title (one line, at most ITEM_TEXT_CAP characters); null when it has none */
  name: string | null;
  /** one line of counts: "Process with 7 steps, 2 gateways" */
  summary: string;
  /** the validator's findings of the file */
  errors: number;
  warnings: number;
}

export interface ListModelsResult {
  /** the root id */
  repo: string;
  root: string;
  /** the models folder, as designiq.yml names it */
  modelsFolder: string;
  /** the notation the list is narrowed to */
  notation?: string;
  /** the folder the list is narrowed to (listFolder's spelling) */
  folder?: string;
  /** the list holds the models after this place by path (listAfter's) */
  after?: string;
  /** the first LIST_MODELS_CAP models that match (after `after`), by path */
  models: ModelSummary[];
  /** the models that match, `after` aside */
  total: number;
  /** the models in `models` */
  shown: number;
  /** the models that match after the last of `models` */
  more: number;
  /** when there are any: the last path shown, the `after` that lists them */
  next?: string;
  /** ... the arguments that would shorten them (domain/model-list.ts narrowWith) */
  narrowWith?: NarrowWith[];
  /** ... and where they lie (domain/model-list.ts moreIn) */
  moreIn?: MoreIn[];
  moreElsewhere?: MoreElsewhere;
  /** files left out because a model listed first has their notation and stem */
  duplicates: number;
  /** why the models folder is not read */
  refused?: string;
}

/**
 * list_models: the models (of `notation`, in `folder`, after `after`), by path, each with
 * its name, a summary and finding counts; at most LIST_MODELS_CAP of them and
 * LIST_MODELS_MAX_CHARS of rows with the answer's own strings and `next`, but at least
 * one, so `after` always moves on; only those read and validated (and the one that did
 * not fit), then the count of the rest, the path to continue after, what would narrow
 * it and where it lies. A folder or an `after` the gate refuses throws its Refusal
 * before anything is read.
 */
export async function listModels(
  ctx: RepoContext,
  opts: { notation?: string; folder?: string; after?: string } = {},
): Promise<ListModelsResult> {
  const folder = opts.folder !== undefined ? listFolder(opts.folder, ctx.repo.models) : undefined;
  const after = opts.after !== undefined ? listAfter(opts.after) : undefined;
  const listing = await ctx.store.list(ctx.repo);
  const context = { models: listing.models, modelsFolder: ctx.repo.models };
  const matching = listing.models.filter(
    (m) =>
      (opts.notation === undefined || m.notation === opts.notation) &&
      (folder === undefined || inListFolder(m.path, folder)),
  );
  // the listing's order is the code point order of the paths, which `>` compares
  const following = after === undefined ? matching : matching.filter((m) => m.path > after);
  const models: ModelSummary[] = [];
  // the rows share the budget with the answer's own strings
  let used = listFrameChars({
    repo: ctx.id,
    root: ctx.repo.root,
    modelsFolder: ctx.repo.models,
    ...(folder !== undefined ? { folder } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(listing.refused !== undefined ? { refused: listing.refused } : {}),
  });
  for (const m of following.slice(0, LIST_MODELS_CAP)) {
    const row = await summarize(ctx, m, context);
    // a comma between rows
    const size = JSON.stringify(row).length + 1;
    // the last row's path comes once more, as next
    if (models.length > 0 && used + size + JSON.stringify(row.path).length > LIST_MODELS_MAX_CHARS) break;
    models.push(row);
    used += size;
  }
  const left = following.slice(models.length);
  const scope = folder ?? ctx.repo.models;
  const leftPaths = left.map((m) => m.path);
  return {
    repo: ctx.id,
    root: ctx.repo.root,
    modelsFolder: ctx.repo.models,
    ...(opts.notation !== undefined ? { notation: opts.notation } : {}),
    ...(folder !== undefined ? { folder } : {}),
    ...(after !== undefined ? { after } : {}),
    models,
    total: matching.length,
    shown: models.length,
    more: left.length,
    ...(left.length > 0
      ? {
          next: models.at(-1)!.path,
          narrowWith: narrowWith({
            notation: opts.notation !== undefined,
            notations: new Set(following.map((m) => m.notation)),
            left: leftPaths,
            scope,
          }),
          ...moreIn(leftPaths, scope),
        }
      : {}),
    duplicates: listing.duplicates.length,
    ...(listing.refused !== undefined ? { refused: listing.refused } : {}),
  };
}

/** one row of list_models: the file read and validated; a file that does not read is a row that says so */
async function summarize(
  ctx: RepoContext,
  m: ListedModel,
  context: { models: readonly ListedModel[]; modelsFolder: string },
): Promise<ModelSummary> {
  let text: string;
  try {
    text = (await ctx.store.read(ctx.repo, m.path)).content;
  } catch (e) {
    // the gate's refusal, or a read the disk denies (another user's file, one a program holds on Windows)
    return {
      path: m.path,
      notation: m.notation,
      name: null,
      summary: `not readable: ${readFailure(e)}`,
      errors: 0,
      warnings: 0,
    };
  }
  const findings = checkModel(text, { path: m.path, ...context }) ?? [];
  return {
    path: m.path,
    notation: m.notation,
    ...describe(m.path, m.notation, text),
    errors: findings.filter((f) => f.severity === "ERROR").length,
    warnings: findings.filter((f) => f.severity === "WARN").length,
  };
}

/** a listed model's own name for the modeler's lists; null when it has none or its file does not read */
async function widgetName(ctx: RepoContext, m: ListedModel): Promise<string | null> {
  try {
    return describe(m.path, m.notation, (await ctx.store.read(ctx.repo, m.path)).content).name;
  } catch {
    // a file the gate refuses or the disk does not let us read is listed without a name, as list_models lists it
    return null;
  }
}

/**
 * widget_list_models: the models of one notation in the models folder, or of
 * every notation when `notation` is undefined (the filter of the modeler's
 * "Open…" tree). The scan list_models reads (sorted by path, one per
 * notation and stem: a duplicate is left out as there), each with its own name;
 * never its text and never its findings, which the picker needs neither of. With
 * a query, only the models whose path or name holds every word of it. At most
 * WIDGET_LIST_CAP rows and WIDGET_LIST_MAX_BYTES of JSON, the first by path;
 * `more` counts the matches left out. A row is read for its name; a model left
 * out is read only when its path alone does not decide the query.
 */
export async function listWidgetModels(
  ctx: RepoContext,
  notation: string | undefined,
  opts: { query?: string } = {},
): Promise<WidgetListModelsWire> {
  const listing = await ctx.store.list(ctx.repo);
  const words = queryWords(opts.query);
  const nameOf = (m: ListedModel): Promise<string | null> => widgetName(ctx, m);
  const models: WidgetModelWire[] = [];
  let more = 0;
  let full = false;
  // the answer without rows, with room for the digits of `more`
  let used = utf8Bytes(
    JSON.stringify({ repo: ctx.id, root: ctx.repo.root, models: [], more: Number.MAX_SAFE_INTEGER }),
  );
  for (const m of listing.models) {
    if (notation !== undefined && m.notation !== notation) continue;
    if (models.length >= WIDGET_LIST_CAP) full = true;
    if (full) {
      if (words.length === 0 || matchesQuery(words, m.path, null) || matchesQuery(words, m.path, await nameOf(m)))
        more++;
      continue;
    }
    const row: WidgetModelWire = { path: m.path, notation: m.notation, name: await nameOf(m) };
    if (!matchesQuery(words, row.path, row.name)) continue;
    // a comma between rows
    const size = utf8Bytes(JSON.stringify(row)) + 1;
    if (used + size > WIDGET_LIST_MAX_BYTES) {
      full = true;
      more++;
      continue;
    }
    models.push(row);
    used += size;
  }
  return { repo: ctx.id, root: ctx.repo.root, models, more };
}

/**
 * widget_list_folder: one folder of the models folder for the modeler's "Open…"
 * tree, the models folder itself when `folder` is undefined, else `folder` gated
 * as list_models' folder argument (listFolder: inside the models folder, never a
 * hidden or node_modules one). From the scan list_models reads, so the same
 * duplicates rule and no hidden folder: the folders directly in it that hold
 * models, each with the models below it, then its own models, each with its own
 * name; never a text and never findings. A folder the gate would refuse (a
 * backslash or a control character in it) is no entry and counts in
 * `moreFolders`, so the tree's filter asks widget_list_models, which finds its
 * models. At most WIDGET_LIST_CAP rows, folders first, and WIDGET_LIST_MAX_BYTES
 * of JSON; `moreFolders` and `more` count what is left out. Only a listed model
 * is read, for its name.
 *
 * Recent, the models folder's only (no `folder`): of `opts.recent` (paths,
 * newest first: the visits of this folder's modelers, domain/modelers.ts
 * recentPaths), the ones the listing holds, in its spelling (the exact one
 * first, then without case where the disk compares so, `opts.caseInsensitive`),
 * each once and with its name, at most RECENT_MAX. Their rows count into the bytes first, so the
 * folder's own rows give way to them; none, and the answer has no `recent`.
 */
export async function listWidgetFolder(
  ctx: RepoContext,
  folder: string | undefined,
  opts: { recent?: readonly string[]; caseInsensitive?: boolean } = {},
): Promise<WidgetFolderWire> {
  const scope = folder !== undefined ? listFolder(folder, ctx.repo.models) : ctx.repo.models;
  const listing = await ctx.store.list(ctx.repo);
  const contents = folderContents(listing.models, scope, ctx.repo.models);
  const folders: WidgetFolderEntryWire[] = [];
  const models: WidgetModelWire[] = [];
  const recent: WidgetModelWire[] = [];
  // a folder the tree could not open is left out too
  let moreFolders = contents.refused;
  let more = 0;
  let full = false;
  const withRecent = folder === undefined && (opts.recent?.length ?? 0) > 0;
  // the answer without rows, with room for the digits of both counts
  let used = utf8Bytes(
    JSON.stringify({
      repo: ctx.id,
      root: ctx.repo.root,
      folder: scope,
      folders: [],
      models: [],
      moreFolders: Number.MAX_SAFE_INTEGER,
      more: Number.MAX_SAFE_INTEGER,
      ...(withRecent ? { recent: [] } : {}),
    }),
  );
  if (withRecent) {
    // the exact spelling first: a case-sensitive volume on macOS or Windows can hold two files that differ only in
    // case, and the flag comes from the platform, not the volume; without case only when no file is spelled so
    const exact = new Map(listing.models.map((m) => [m.path, m]));
    const folded = new Map<string, ListedModel>(
      opts.caseInsensitive ? listing.models.map((m) => [m.path.toLowerCase(), m]) : [],
    );
    const taken = new Set<string>();
    for (const path of opts.recent ?? []) {
      if (recent.length >= RECENT_MAX) break;
      const m = exact.get(path) ?? folded.get(path.toLowerCase());
      if (m === undefined || taken.has(m.path)) continue;
      taken.add(m.path);
      const row: WidgetModelWire = { path: m.path, notation: m.notation, name: await widgetName(ctx, m) };
      // a comma between rows
      const size = utf8Bytes(JSON.stringify(row)) + 1;
      if (used + size > WIDGET_LIST_MAX_BYTES) break;
      recent.push(row);
      used += size;
    }
  }
  /** whether a row of this JSON still fits; a comma between rows */
  const fits = (row: unknown): boolean => {
    const size = utf8Bytes(JSON.stringify(row)) + 1;
    if (full || folders.length + models.length >= WIDGET_LIST_CAP || used + size > WIDGET_LIST_MAX_BYTES) {
      full = true;
      return false;
    }
    used += size;
    return true;
  };
  for (const entry of contents.folders) {
    if (fits(entry)) folders.push(entry);
    else moreFolders++;
  }
  for (const m of contents.models) {
    // past the row cap a model is counted unread
    if (folders.length + models.length >= WIDGET_LIST_CAP) full = true;
    if (full) {
      more++;
      continue;
    }
    const row: WidgetModelWire = { path: m.path, notation: m.notation, name: await widgetName(ctx, m) };
    if (fits(row)) models.push(row);
    else more++;
  }
  return {
    repo: ctx.id,
    root: ctx.repo.root,
    folder: scope,
    folders,
    models,
    moreFolders,
    more,
    ...(recent.length > 0 ? { recent } : {}),
  };
}

export interface CreateModelResult {
  /** the root id */
  repo: string;
  path: string;
  notation: string;
  baseVersion: string;
  errors: number;
  warnings: number;
  /** the new model's findings, sanitized (a template validates clean, so normally none) */
  diagnostics: string[];
}

/**
 * create_model: a new model at `path` from its notation's template (all nine
 * notations), titled `title` (the file stem when blank). Never over an existing
 * file; through the save gate with lint "block".
 */
export async function createModel(ctx: RepoContext, req: { path: string; title?: string }): Promise<CreateModelResult> {
  const notation = byExtension(req.path)?.id;
  const stem = modelStem(req.path);
  if (notation === undefined) {
    throw new Refusal("path/not-a-model", `Refused: ${req.path} is not a model file of a registered notation.`);
  }
  const title = oneLine(req.title ?? "") || stem;
  // the XML notations need an NCName id; links resolve by the file stem, never by this id
  const content = templateFor(notation, processIdFromName(stem) || "model", title);
  if (content === undefined)
    throw new Refusal("create/no-template", `Refused: ${notation} models cannot be created here.`);
  const out = await ctx.store.create(ctx.repo, req.path, content);
  if (!out.ok) throw await gateRefusal(readerOf(ctx), req.path, content, out.refused, out.findings);
  ctx.agent?.saved(out.file.path, []);
  const ids = out.findings.length > 0 ? await readerOf(ctx)(req.path, out.file.content) : undefined;
  const { diagnostics, more } = sanitizeFindings(out.findings, { ids });
  return {
    repo: ctx.id,
    path: out.file.path,
    notation,
    baseVersion: out.file.baseVersion,
    errors: out.findings.filter((f) => f.severity === "ERROR").length,
    warnings: out.findings.filter((f) => f.severity === "WARN").length,
    diagnostics: [...diagnostics.map(diagnosticLine), ...(more > 0 ? [`+${more} more`] : [])],
  };
}

// ── shared ──

/** a save gate refusal as a Refusal: the sanitized message for the model, the raw one for a widget; its facts the
 *  path and the sanitized findings the message lists, whose ids `ids` reads of the attempted text */
export async function gateRefusal(
  ids: IdsReader,
  path: string,
  attempted: string,
  refused: SaveRefusal,
  findings: readonly Finding[] = [],
): Promise<Refusal> {
  if (refused.code !== "content/invalid-model") {
    return new Refusal(refused.code, `Refused: ${path}: ${refused.message}`, refused.message, { path });
  }
  const ctx = { ids: await ids(path, attempted), text: attempted };
  const errors = findings.filter((f) => f.severity === "ERROR");
  // the codec's strict read refuses without findings: its reason is one finding of its own
  const raw =
    errors.length > 0
      ? errors
      : [
          {
            severity: "ERROR" as const,
            ruleId: `${byExtension(path)?.id ?? "model"}/parse`,
            file: path,
            message: refused.message,
          },
        ];
  const diagnostics = diagnosticLines(raw, ctx);
  const listed = diagnostics.map((l) => `- ${l}`).join("\n");
  return new Refusal(
    "content/invalid-model",
    `Refused: ${path} would not pass the save gate:\n${listed}`,
    refused.message,
    { path, diagnostics },
  );
}

/** why a model file was not read: the gate's code or the disk's errno, never the error's message */
function readFailure(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[\w/.-]{1,64}$/.test(code) ? code : "error";
}

/** a free text as one line of at most ITEM_TEXT_CAP characters */
function oneLine(value: string): string {
  const line = value
    // eslint-disable-next-line no-control-regex -- control characters are what this removes
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > ITEM_TEXT_CAP ? `${line.slice(0, ITEM_TEXT_CAP - 1)}…` : line;
}

/** the name and the one-line summary of a model, from what its outline shows */
function describe(path: string, notation: string, text: string): { name: string | null; summary: string } {
  const label = byExtension(path)?.label ?? notation;
  if (notation === "markdown") {
    const sections = markdownSections(text);
    const title = sections.find((s) => s.level === 1)?.heading;
    const headed = sections.filter((s) => s.level > 0).length;
    return {
      name: title ? oneLine(title) || null : null,
      summary: `Document with ${headed} ${headed === 1 ? "section" : "sections"}`,
    };
  }
  try {
    const graph = extractModelGraph(path, text);
    const view = graph ? deriveView(graph) : undefined;
    if (view) return { name: view.name ? oneLine(view.name) || null : null, summary: oneLine(view.summary) };
    if (graph)
      return { name: null, summary: `${label} with ${graph.nodes.length} elements, ${graph.edges.length} edges` };
  } catch {
    /* a file that does not read: validate says why */
  }
  return { name: null, summary: `${label} that does not read; validate says why` };
}
