/**
 * The caps and the narrowing of designIQ local's model lists
 * (docs/local-designiq-design.md#tools, #app-only-tools): list_models names at most
 * LIST_MODELS_CAP models and says where the rest lies, so a repository of several
 * hundred models never floods the model's context; its `folder` argument, a
 * repo-relative folder inside the models folder, is gated lexically like a model
 * path (listFolder), and its `after` argument continues a list by path (listAfter),
 * so every model is reached. The modeler's "Open…" list (widget_list_models) has its
 * own caps and a query (queryWords, matchesQuery: the picker's own filter rule), and
 * its tree lists one folder at a time within the same caps (folderContents).
 *
 * Pure: strings in, strings and numbers out. A refusal echoes the caller's folder
 * and the models folder, never a file's text.
 */
import { Refusal } from "./refusal.ts";

// eslint-disable-next-line no-control-regex -- control characters are what the gates refuse
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/**
 * list_models names at most this many models. A typical row (a process in a subfolder:
 * its path, the notation, a name, a one-line summary, two counts) is about 150
 * characters in the text and 200 in structuredContent, so 200 rows are near 30,000
 * and 40,000 characters: below the 50,000 characters past which Claude Code saves a
 * tool's result to a file instead of handing it to the model, and below its default
 * limit of 25,000 tokens. Every row costs a read and a validation of its file, which
 * the models left out are spared.
 */
export const LIST_MODELS_CAP = 200;

/**
 * ... and stops earlier when its rows would pass this many characters as JSON (a
 * row's structuredContent; its text line is always shorter), together with the
 * answer's own strings (listFrameChars) and the last row's path once more (`next`): a
 * name and a summary are cut to ITEM_TEXT_CAP characters each, but a path is as long
 * as the disk allows, so only this keeps an answer of long rows below Claude Code's
 * 50,000 characters. Beside it come the folders of the rest (LIST_MORE_CHARS) and the
 * answer's words, keys and counts (below 2,000).
 */
export const LIST_MODELS_MAX_CHARS = 40_000;

/** the "+N more" line of list_models names at most this many folders, then the others as a count */
export const LIST_MORE_FOLDERS = 10;

/** ... and at most this many characters of folder names, as JSON, then the others as a count */
export const LIST_MORE_CHARS = 2_000;

/**
 * The characters of a list_models answer's own strings that LIST_MODELS_MAX_CHARS
 * counts beside its rows, as JSON (escapes included) and as often as its text or its
 * structuredContent repeats them: the root three times (the head line, and the folder
 * line and the outside note that may follow), the repository's id, the models folder,
 * the list's folder, `after` and the reason the models folder is not read once each.
 */
export function listFrameChars(o: {
  repo: string;
  root: string;
  modelsFolder: string;
  folder?: string;
  after?: string;
  refused?: string;
}): number {
  const json = (value: string | undefined): number => (value === undefined ? 0 : JSON.stringify(value).length);
  return 3 * json(o.root) + json(o.repo) + json(o.modelsFolder) + json(o.folder) + json(o.after) + json(o.refused);
}

/** where models list_models leaves out lie: one folder below the list's folder, or that folder itself */
export interface MoreIn {
  /** repo-relative, "/"-separated; the list's own folder for the models directly in it */
  readonly folder: string;
  readonly models: number;
  /** the models lie directly in the list's folder, in no folder below it */
  readonly direct?: true;
}

/** the models list_models leaves out in folders the "+N more" line does not name */
export interface MoreElsewhere {
  readonly models: number;
  readonly folders: number;
}

/**
 * The folder argument of list_models as the listing compares it: repo-relative,
 * "/"-separated, a trailing "/" dropped, inside the models folder (or that folder
 * itself). Refused like a model path (the path gate's codes): empty, a control
 * character, absolute (a Windows path too), a backslash, "..", a hidden, .git or
 * node_modules segment, an empty segment, outside the models folder.
 */
export function listFolder(folder: string, modelsFolder: string): string {
  const refuse = (code: string, message: string, facts: Record<string, unknown> = { folder }): never => {
    throw new Refusal(code, message, undefined, facts);
  };
  if (folder === "") refuse("path/required", "Refused: folder is empty. Omit it to list the whole models folder.");
  if (CONTROL.test(folder)) {
    // not echoed: a line break in it would start a line of its own in the answer
    refuse("path/invalid", "Refused: the folder contains a control character.", {});
  }
  // a Windows path too (C:\Users, \\server\share), as what it is rather than for its backslashes
  if (folder.startsWith("/") || folder.startsWith("\\") || /^[A-Za-z]:/.test(folder)) {
    refuse(
      "path/absolute",
      `Refused: folder "${folder}" is an absolute path. Pass a folder relative to the repository, as list_models' paths give it.`,
    );
  }
  if (folder.includes("\\")) {
    refuse(
      "path/invalid",
      `Refused: folder "${folder}" contains a backslash; folders are "/"-separated, as list_models' paths are.`,
    );
  }
  const trimmed = folder.replace(/\/+$/, "");
  const segments = trimmed.split("/");
  if (segments.includes("..")) {
    refuse(
      "path/traversal",
      `Refused: folder "${folder}" contains "..". Pass a folder inside the models folder, as list_models' paths give it.`,
    );
  }
  if (segments.some((s) => s === "" || s.startsWith(".") || s === "node_modules")) {
    refuse(
      "path/hidden",
      `Refused: folder "${folder}" lies in a hidden, .git or node_modules folder, or has an empty segment.`,
    );
  }
  const models = modelsFolder.replace(/\/+$/, "");
  if (models !== "." && models !== "" && trimmed !== models && !trimmed.startsWith(`${models}/`)) {
    refuse(
      "path/outside-models",
      `Refused: folder "${folder}" is outside the models folder "${models}". Pass a folder inside it, as ` +
        `list_models' paths give it (e.g. "${models}/${trimmed}").`,
      { folder, modelsFolder: models },
    );
  }
  return trimmed;
}

/**
 * The after argument of list_models as the listing compares it: a place in the order by
 * path (code point order, as the listing sorts), the last path a list showed (its
 * `next`) to continue it. Any text is a place, a path no model has too. Refused: empty,
 * a control character (not echoed: a line break in it would start a line of its own in
 * the answer).
 */
export function listAfter(after: string): string {
  if (after === "") {
    throw new Refusal("path/required", "Refused: after is empty. Omit it to list from the first model.", undefined, {
      after,
    });
  }
  if (CONTROL.test(after)) {
    throw new Refusal("path/invalid", "Refused: after contains a control character.", undefined, {});
  }
  return after;
}

/** whether the repo-relative model `path` lies in `folder` (listFolder's) or below it */
export function inListFolder(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`);
}

/** an argument of list_models that would shorten the models a list left out */
export type NarrowWith = "notation" | "folder";

/** whether the repo-relative model `path` lies in a folder below `scope` (the list's folder, "." the repository) */
function belowScope(path: string, scope: string): boolean {
  return (scope === "." ? path : path.slice(scope.length + 1)).includes("/");
}

/**
 * The arguments that would shorten what a list left out, which its "+N more" line
 * offers beside after: `notation` when the list holds every notation and the models
 * from its first row on are of more than one, `folder` when a model left out lies in a
 * folder below the list's folder. Neither for the models of one notation directly in
 * that folder: after alone reaches them.
 */
export function narrowWith(o: {
  /** the list is narrowed to a notation */
  notation: boolean;
  /** the notations of the models from the list's first row on */
  notations: ReadonlySet<string>;
  /** the paths of the models left out */
  left: readonly string[];
  /** the list's folder (the models folder when it names none) */
  scope: string;
}): NarrowWith[] {
  return [
    ...(!o.notation && o.notations.size > 1 ? (["notation"] as const) : []),
    ...(o.left.some((path) => belowScope(path, o.scope)) ? (["folder"] as const) : []),
  ];
}

/**
 * Where the models `paths` (repo-relative, sorted) lie below `scope`, the list's
 * folder (the models folder when the list names none; "." is the repository):
 * the models directly in it first, then one entry per folder one level below it,
 * by path; at most LIST_MORE_FOLDERS entries and LIST_MORE_CHARS of their folders
 * as JSON, the rest as a count (all of them when the first folder alone is longer).
 */
export function moreIn(paths: readonly string[], scope: string): { moreIn: MoreIn[]; moreElsewhere?: MoreElsewhere } {
  let direct = 0;
  const below = new Map<string, number>();
  for (const path of paths) {
    const rel = scope === "." ? path : path.slice(scope.length + 1);
    const cut = rel.indexOf("/");
    if (cut < 0) {
      direct++;
      continue;
    }
    const folder = scope === "." ? rel.slice(0, cut) : `${scope}/${rel.slice(0, cut)}`;
    below.set(folder, (below.get(folder) ?? 0) + 1);
  }
  const all: MoreIn[] = [
    ...(direct > 0 ? [{ folder: scope, models: direct, direct: true as const }] : []),
    ...[...below.keys()]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((folder) => ({ folder, models: below.get(folder)! })),
  ];
  let chars = 0;
  let fit = 0;
  while (fit < Math.min(all.length, LIST_MORE_FOLDERS)) {
    chars += JSON.stringify(all[fit]!.folder).length;
    if (chars > LIST_MORE_CHARS) break;
    fit++;
  }
  const named = all.slice(0, fit);
  const others = all.slice(fit);
  return {
    moreIn: named,
    ...(others.length > 0
      ? { moreElsewhere: { models: others.reduce((n, f) => n + f.models, 0), folders: others.length } }
      : {}),
  };
}

/**
 * widget_list_models answers at most this many rows: about 50,000 bytes of JSON for
 * typical paths and names, so a picker lists a folder of a few hundred models whole
 * and filters it as the user types, without asking again. widget_list_folder too,
 * its folders and models together.
 */
export const WIDGET_LIST_CAP = 500;

/**
 * ... and stops earlier when the answer's JSON would pass this many bytes (UTF-8):
 * where code execution is on, Claude Desktop hands a widget a pointer to a file
 * instead of a tool result above about 150,000 characters (Anthropic's MCP Apps
 * troubleshooting page), and a path is as long as the disk allows, so only this keeps
 * an answer of long rows far below that, with room for the escaping of the JSON in
 * the result's text block.
 */
export const WIDGET_LIST_MAX_BYTES = 100_000;

/**
 * What one folder of the models folder holds, for the modeler's "Open…" tree
 * (widget_list_folder): the folders directly in `scope` that hold a model of
 * `models` (repo-relative, sorted by path; "." is the repository), each with the
 * models in it and below it, sorted by path, and the models directly in `scope`,
 * in their order. A path outside `scope` counts for nothing, and neither does a
 * model in a folder the tree could not open, one listFolder refuses in the models
 * folder `modelsFolder` (a backslash or a control character in it, a drive letter
 * at its start): it is no entry and counts in no folder, so the counts are what
 * the tree reaches. widget_list_models still finds it.
 */
export function folderContents<M extends { readonly path: string }>(
  models: readonly M[],
  scope: string,
  modelsFolder: string,
): { folders: Array<{ path: string; models: number }>; models: M[] } {
  const direct: M[] = [];
  const below = new Map<string, number>();
  // each folder a model lies in, once: whether the gate takes it (then it takes every folder above it too)
  const opens = new Map<string, boolean>();
  const browsable = (path: string): boolean => {
    const dir = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
    // the models folder "." itself: its own models lie in no folder
    if (dir === "") return true;
    let ok = opens.get(dir);
    if (ok === undefined) {
      try {
        listFolder(dir, modelsFolder);
        ok = true;
      } catch {
        ok = false;
      }
      opens.set(dir, ok);
    }
    return ok;
  };
  for (const m of models) {
    if (scope !== "." && !m.path.startsWith(`${scope}/`)) continue;
    if (!browsable(m.path)) continue;
    const rel = scope === "." ? m.path : m.path.slice(scope.length + 1);
    const cut = rel.indexOf("/");
    if (cut < 0) {
      direct.push(m);
      continue;
    }
    const folder = scope === "." ? rel.slice(0, cut) : `${scope}/${rel.slice(0, cut)}`;
    below.set(folder, (below.get(folder) ?? 0) + 1);
  }
  const folders = [...below.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((path) => ({ path, models: below.get(path)! }));
  return { folders, models: direct };
}

/** a text as the query rule compares it: lower case, then composed (NFC), so a name macOS stores decomposed
 *  matches a word typed composed */
const fold = (text: string): string => text.toLowerCase().normalize("NFC");

/** a query's words, lower case and composed; none for an absent or blank query */
export function queryWords(query: string | undefined): string[] {
  return fold(query ?? "")
    .split(/\s+/)
    .filter(Boolean);
}

/** whether every word lies in the path or the name, in any letter case and either Unicode composition (the
 *  tree's own rule) */
export function matchesQuery(words: readonly string[], path: string, name: string | null): boolean {
  const hay = fold(`${path}\n${name ?? ""}`);
  return words.every((w) => hay.includes(w));
}

/** UTF-8 bytes of a text */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}
