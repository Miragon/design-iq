/**
 * The checks of a content repository as a whole, beside each model's own (check.ts): what a
 * model's check knows of the repo around it (CheckContext), the references a model makes that
 * must resolve there (calls, decides, shows: `refs/dangling`, `refs/stale-path`), and what the
 * CLI finds before it checks any model: the models folder designiq.yml names and the models in it
 * (discovery), a second contract file, the legacy one, and a second file of a model's notation
 * and id.
 */
import { posix } from "node:path";

import { byId, movedModelPath } from "@designiq/notations";
import { docCodecFor } from "@designiq/notations/codecs";
import { extractModelGraph, XMLValidator } from "@designiq/notations/extract";
import { hasRefs, type ModelRef, refsOf } from "@designiq/notations/refs";

import type { Finding } from "./finding.ts";

/** what checkModel knows about the surrounding repo */
export interface CheckContext {
  /** repo-relative path — selects the notation AND labels the findings */
  path: string;
  /** explicit notation id — for callers whose `path` is a free-form label
   *  rather than a real file path (e.g. the validate_bpmn tool) */
  notation?: string;
  /** repo-wide model ids per notation id (discoverModels) — enables the
   *  cross-model link warnings (callActivity → process, decisionRef →
   *  decision); absent = link checks are skipped (unless `models` is given,
   *  whose ids then stand in) */
  modelIds?: ReadonlyMap<string, ReadonlySet<string>>;
  /** the repo's listed models (discoverModels): lets a reference that names
   *  its target by path (a board's model node) tell a model that moved to
   *  another folder ("moved to …") from one that is gone */
  models?: ReadonlyArray<{ path: string; notation: string; id: string }>;
  /** the models folder designiq.yml names ("." = the root, as
   *  loadContentConfig normalizes it): a path a reference names outside it
   *  is said to be there, since only the files in it are models */
  modelsFolder?: string;
}

/** the model ids per notation of a list of models (CheckContext.models) */
export function idsOf(models: NonNullable<CheckContext["models"]>): Map<string, Set<string>> {
  const ids = new Map<string, Set<string>>();
  for (const m of models) (ids.get(m.notation) ?? ids.set(m.notation, new Set()).get(m.notation)!).add(m.id);
  return ids;
}

/**
 * The generic dangling-reference rule: every REQUIRED reference the model
 * emits (@designiq/notations/refs) must resolve against the repo-wide ids —
 * ONE rule for every notation, replacing the bespoke processIds/decisionIds
 * plumbing. Skipped without ctx.modelIds or ctx.models (single-file use has
 * no repo view). A reference that names its target by path as well (a
 * board's) is also checked against the models folder (ctx.modelsFolder) and
 * where the model is now (ctx.models).
 */
export function checkRefs(notation: string, raw: string, ctx: CheckContext): Finding[] {
  const modelIds = ctx.modelIds ?? (ctx.models ? idsOf(ctx.models) : undefined);
  if (!modelIds || !hasRefs(notation)) return []; // no emitter → skip the extract entirely
  // mirror the xml checkers' early return: no refs verdict on a file whose
  // well-formedness already failed (the lenient parser would still see nodes)
  if (byId(notation)?.mediaKind === "xml" && XMLValidator.validate(raw) !== true) return [];
  // the same for a structured text its strict reader refuses: the total
  // decode would still see the lines it kept
  if (byId(notation)?.docShape === "structured" && docCodecFor(notation)?.check?.(raw) !== undefined) return [];
  let graph;
  try {
    graph = extractModelGraph(notation, raw);
  } catch {
    return []; // unparseable — the notation's own checker already errored
  }
  if (!graph) return [];
  const findings: Finding[] = [];
  for (const ref of refsOf(graph)) {
    if (ref.strength !== "required") continue;
    const resolved = ref.to.notation
      ? (modelIds.get(ref.to.notation)?.has(ref.to.id) ?? false)
      : [...modelIds.values()].some((ids) => ids.has(ref.to.id));
    // a path outside the models folder names no model, even where one of its
    // notation and stem is in the folder: that one is not the file the
    // source names, and nothing moved
    if (!resolved || outsideModelsFolder(ref, ctx)) {
      findings.push({ severity: "WARN", ruleId: "refs/dangling", file: ctx.path, message: danglingMessage(ref, ctx) });
      continue;
    }
    // resolved by id, but named by a path that is no listed model: the model
    // moved (a move keeps the id), and the source still names where it was
    const moved = ref.to.path !== undefined && ctx.models ? movedModelPath(ref.to.path, ctx.models) : undefined;
    if (moved !== undefined) {
      findings.push({
        severity: "WARN",
        ruleId: "refs/stale-path",
        file: ctx.path,
        message: stalePathMessage(ref, moved),
      });
    }
  }
  return findings;
}

/** whether a repo-relative path lies in the models folder, after its `.`
 *  and `..` segments (a path that climbs out of the repo lies nowhere in it) */
function inModelsFolder(path: string, folder: string): boolean {
  const normal = posix.normalize(path);
  if (normal === ".." || normal.startsWith("../") || normal.startsWith("/")) return false;
  return folder === "." || normal.startsWith(`${folder}/`);
}

/** whether a reference names its target by a path outside the models folder */
const outsideModelsFolder = (ref: ModelRef, ctx: CheckContext): boolean =>
  ref.to.path !== undefined && ctx.modelsFolder !== undefined && !inModelsFolder(ref.to.path, ctx.modelsFolder);

/** the source element as the messages name it */
const sourceOf = (ref: ModelRef): string =>
  ref.rel === "shows" && ref.fromElement ? `board node ${ref.fromElement}` : (ref.fromElement ?? "the model");

function stalePathMessage(ref: ModelRef, moved: string): string {
  const verb = ref.rel === "shows" ? "shows" : "names";
  return `${sourceOf(ref)} ${verb} '${ref.to.path}', which moved to '${moved}'`;
}

/** rel-specific wording, pinned to the historical link warnings — the texts
 *  are wire-visible (save results, CLI output) and must not drift */
function danglingMessage(ref: ModelRef, ctx: CheckContext): string {
  // only the files in the models folder are models: one outside it is not
  // missing, it is somewhere the platform does not look
  if (outsideModelsFolder(ref, ctx)) {
    const verb = ref.rel === "shows" ? "shows" : "names";
    return `${sourceOf(ref)} ${verb} '${ref.to.path}', which is outside the models folder '${ctx.modelsFolder}' (only the files there are models of this repo)`;
  }
  if (ref.rel === "shows" && ref.fromElement) {
    return `board node ${ref.fromElement} shows ${ref.to.notation ?? "model"} '${ref.to.id}', which is not a model in this repo (deleted or renamed?)`;
  }
  if (ref.rel === "calls") {
    const message = `callActivity calls '${ref.to.id}', which is not a process in this repo (external or dangling?)`;
    // a Camunda 8 processId is a process's id, which a file's stem need not be
    return ref.via
      ? `${message}: designIQ resolves a call by the called model's file stem, so the ${ref.via} must be the stem of a .bpmn file in the models folder`
      : message;
  }
  if (ref.rel === "decides" && ref.fromElement) {
    return `businessRuleTask ${ref.fromElement} decides '${ref.to.id}', which is not a decision in this repo (external or dangling?)`;
  }
  const target = ref.to.notation ? `${ref.to.notation} '${ref.to.id}'` : `'${ref.to.id}'`;
  return `${ref.fromElement ?? "the model"} references ${target}, which does not resolve in this repo (${ref.rel})`;
}

/** a file a listed model of the same notation and id shadows (scanModels' DuplicateModel) */
export interface ShadowedModel {
  path: string;
  notation: string;
  id: string;
  /** the file listed under that id */
  kept: string;
}

/** a content repository as discovery finds it (@designiq/notations/content) */
export interface Folder {
  /** the models folder its contract file names ("." = the root, as loadContentConfig normalizes it) */
  modelsFolder: string;
  /** every listed model, sorted by path (scanModels) */
  models: Array<{ id: string; path: string; notation: string }>;
  /** the files a model listed first shadows: they are in no listing */
  duplicates: ShadowedModel[];
}

/**
 * Discovery: the contract file at `root` and the models in the folder it names, or undefined when
 * the root names no models folder (no content repo). @designiq/notations/content is loaded here,
 * on demand: the library's checks of one text never read a folder.
 */
export async function discoverFolder(root: string): Promise<Folder | undefined> {
  const { loadContentConfig, scanModels } = await import("@designiq/notations/content");
  const cfg = loadContentConfig(root);
  if (!cfg) return undefined;
  const { models, duplicates } = await scanModels(root, cfg);
  return { modelsFolder: cfg.models, models, duplicates };
}

/**
 * The findings of the folder itself, before any model's: a models folder no tool reads, two
 * contract files that disagree, the legacy contract file name, and each of `duplicates` (the
 * caller's, narrowed to the model a run checks).
 */
export async function checkFolder(
  root: string,
  modelsFolder: string,
  duplicates: readonly ShadowedModel[],
): Promise<Finding[]> {
  const { CONTENT_CONFIG_FILE, contentConfigConflict, legacyContentConfigFile, modelsFolderRefusal } =
    await import("@designiq/notations/content");
  const findings: Finding[] = [];
  // a models folder linked out of the checkout or into .git is read by no tool:
  // say so, instead of passing with no model checked
  const folderRefused = modelsFolderRefusal(root, modelsFolder);
  if (folderRefused) {
    findings.push({
      severity: "ERROR",
      ruleId: "content/models-folder-link",
      file: modelsFolder,
      message: `the models folder ${folderRefused}: designIQ reads no model in it`,
    });
  }
  // two contract files naming different folders: this run (and the platform)
  // reads one, a tool that predates its name reads the other and sees other
  // models — a repo-level warning, whatever the single-model filter says
  const conflict = contentConfigConflict(root);
  if (conflict) {
    const show = (folder: string | undefined): string => (folder === undefined ? "no usable folder" : `'${folder}'`);
    findings.push({
      severity: "WARN",
      ruleId: "content/config-conflict",
      file: conflict.used,
      message:
        `names a different models folder than ${conflict.ignored} ` +
        `(${show(conflict.usedFolder)} vs ${show(conflict.ignoredFolder)}) — ${conflict.used} wins; ` +
        `tools that predate ${conflict.used} read only ${conflict.ignored}`,
    });
  }
  // read from the legacy file name alone: still fully valid, but the platform
  // only ever writes the documented name — nudge once, never fail the gate
  const legacy = legacyContentConfigFile(root);
  if (legacy) {
    findings.push({
      severity: "WARN",
      ruleId: "content/legacy-config-name",
      file: legacy,
      message:
        `legacy contract file name — rename it to ${CONTENT_CONFIG_FILE} ` +
        `(git mv ${legacy} ${CONTENT_CONFIG_FILE}); still read`,
    });
  }
  // a second file of a notation and stem a model has is in no listing of
  // designIQ: it opens nowhere, and no link reaches it. An ERROR naming both
  // paths, and the file is checked all the same (review M11)
  for (const d of duplicates) {
    findings.push({
      severity: "ERROR",
      ruleId: "content/duplicate-id",
      file: d.path,
      message:
        `has the same ${d.notation} id '${d.id}' as ${d.kept} (a model's id is its file name): designIQ lists, ` +
        `opens and links only ${d.kept}. Rename or remove one of them`,
    });
  }
  return findings;
}
