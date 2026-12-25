/**
 * import_model (docs/local-designiq-design.md#import): a model file from anywhere on
 * this computer, named by its absolute path, copied into the models folder of the
 * content repository, never over a file. Model-visible: paths, the notation, counts
 * and sanitized findings; the file's text goes from the source port to the store
 * and nowhere else, so no refusal, finding or log line can quote it.
 *
 * The source, in order (domain/import-rules.ts for the pure rules):
 *   1. an absolute path, once unquoted and "~" or %USERPROFILE% expanded, in no
 *      private place (a hidden folder or file, ~/Library or AppData but the cloud
 *      drives a Mac keeps there), which no yes in the chat lifts: the user copies
 *      the file elsewhere. Asked of the path as given (by the home folder as
 *      given and by its real path) before the disk is asked about it, of the real
 *      path the look finds (a link) before anything is read, and of a missing
 *      file's place (its nearest folder's real path) before "not found", so the
 *      answer never says whether a file is there; a decision's test file lies in
 *      the source's folder, and the real path of its own is asked too
 *   2. something there: a folder is refused with a pointer to use_folder
 *   3. a registered notation's extension or .xml, on the path as given and on the
 *      file it leads to; a .xml needs a target `path` naming .bpmn or .dmn, and a
 *      target's notation must be the source's
 *   4. a regular file (a named pipe, a device or a socket is refused unopened), at
 *      most the size cap, outside this repository's own models folder (compared by
 *      the real path, without letter case where the file system ignores it) and no
 *      model of it under another name (a hard link: the file's identity)
 *   5. read without blocking, and only the file that was checked (a file renamed
 *      over the path or a link re-pointed since is refused), then UTF-8 text only
 *      (a UTF-16 one: save it as UTF-8)
 * A .dmn brings its sibling <stem>.tests.yaml along (withTests, default true), held
 * to the same reading and renamed with the model.
 *
 * The target: an explicit `path` is gated as create_model's (the models folder, the
 * path gate, names a checkout on Windows cannot hold) and refused when anything is
 * there. Without one it is <models>/<the source's name>: the same text there is
 * "already imported" (nothing is written); else the stem gets -2 to -99, also
 * passing over a name that another model of the notation has anywhere in the
 * models folder (list_models would keep one of the two) and a test file a decision
 * would bring along, and a name taken between the look and the create (a link that
 * leads nowhere, or the same file imported at once by a client's retry, which is
 * then already imported). The file is created with lint "warn": a legacy file with
 * validator ERRORs lands and they are reported; a board its strict reader refuses
 * does not. A board is written as its reader writes every board (writtenText), so
 * "the same text" is the same board in that form.
 */
import { basename, dirname, join, relative, sep } from "node:path";

import { baseVersionOf } from "@designiq/content-core";
import { byExtension, byId, modelStem } from "@designiq/notations";

import { withArticle } from "../domain/article.ts";
import { findContentRoot, type FolderProbe } from "../domain/folder.ts";
import {
  candidateNames,
  cleanSource,
  decodeText,
  inModels,
  insideOf,
  type NotText,
  type PrivatePlace,
  privatePlace,
  sourceExtensions,
  sourceType,
  SUFFIX_FIRST,
  SUFFIX_LAST,
  TESTS_SUFFIX,
  testsPathOf,
  writtenText,
  XML_NOTATIONS,
} from "../domain/import-rules.ts";
import { isRefusal, Refusal } from "../domain/refusal.ts";
import { diagnosticLine, sanitizeFindings } from "../domain/sanitize.ts";
import type { CreateOutcome } from "../ports/content-store.ts";
import type { ImportSource, SourceKind } from "../ports/import-source.ts";
import type { RepoContext } from "./context.ts";
import { gateRefusal } from "./models.ts";
import { readerOf } from "./outline-ids.ts";
import { validateModels } from "./validate.ts";

export interface ImportRequest {
  /** the source file's absolute path, as the caller pasted it */
  readonly source: string;
  /** the repo-relative target path; default: <models>/<the source's name> */
  readonly path?: string;
  /** a .dmn brings its <stem>.tests.yaml along (default true) */
  readonly withTests?: boolean;
}

export interface ImportDeps {
  readonly source: ImportSource;
  /** the disk as folder detection sees it: whether the source lies in another content repository */
  readonly probe: FolderProbe;
  /** the user's home folder ("~", %USERPROFILE%), the ceiling of the content-repository search, where ~/Library and AppData lie */
  readonly home: string;
}

export interface ImportResult {
  /** the root id */
  repo: string;
  root: string;
  /** the source as read: absolute, unquoted, the home folder expanded */
  source: string;
  /** the model's repo-relative path */
  path: string;
  /** the notation's registry id */
  notation: string;
  /** the model's file name is not the source's (a suffix, the registry's spelling of the extension, a `path`) */
  renamed: boolean;
  /** `path` held the same text already: nothing was written */
  alreadyImported: boolean;
  /** the copy's bytes are not the source's: a board is written as its reader writes every board */
  normalized?: true;
  /** the default target's own name, when it was taken and the model got a suffix */
  taken?: string;
  baseVersion: string;
  errors: number;
  warnings: number;
  /** sanitized findings (rule id, line, ids the outline shows, a fixed message), then "+N more" */
  diagnostics: string[];
  /** the decision's test file brought along */
  tests?: { source: string; path: string };
  /** the decision's test file that was there and was not brought along, and why (a refusal's code) */
  testsNotImported?: { source: string; path: string; code: string };
  /** the content repository the source lies in, when it is another one than this */
  otherRepo?: string;
}

/** how a pasted path may be written, and how the user copies one */
export const SOURCE_HINT =
  'Ask the user for the file\'s full path (one in the home folder may start with "~/"): on a Mac in Finder, ' +
  'right-click the file, hold Option and choose "Copy … as Pathname"; on Windows in Explorer, hold Shift, ' +
  'right-click it and choose "Copy as path".';

/** the rule behind a refusal of a private place: no yes in the chat lifts it, the user copies the file */
const PRIVATE_RULE =
  "import_model reads nothing from a hidden folder or file, ~/Library or AppData, not even when the user agrees " +
  "in the chat.";
/** the way out of a refusal of a private place */
const PRIVATE_WAY_OUT =
  "Ask the user to copy the file to another folder, for example Downloads, then import it from there.";

/** the refusal codes of the read gate that say a candidate name is taken: the next suffix may be free */
const TAKEN = new Set(["path/spelling", "path/not-a-file", "path/symlink"]);

const KIND_WORDS: Readonly<Record<SourceKind, string>> = {
  file: "a file",
  folder: "a folder",
  fifo: "a named pipe",
  device: "a device",
  socket: "a socket",
  other: "no regular file",
};

const label = (notation: string): string => byId(notation)?.label ?? notation;
const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/**
 * The refusal of a file in a private place: `what` names the file, `resolved` says
 * that its real path lies there, not the path as given, and `kind` is what the look
 * found there (undefined before the disk is asked): a hidden name is then a file's
 * or a folder's. A place a path leads into is told the same for a file and a
 * folder in it and for nothing there. Its facts name the place.
 */
function privateRefusal(
  what: string,
  found: PrivatePlace,
  resolved: boolean,
  kind: SourceKind | undefined,
  wayOut: string,
  facts: Record<string, unknown>,
): Refusal {
  const into = resolved ? "leads into" : "lies in";
  let place: PrivatePlace = found;
  let why: string;
  if ("place" in found) {
    why = `${into} ${found.place === "Library" ? "~/Library" : "AppData"}, the folder where programs keep their settings and keys`;
  } else if (found.hidden === "folder") {
    why = `${into} the hidden folder "${found.segment}"`;
  } else if (kind === undefined) {
    why = `is a hidden file or folder ("${found.segment}")`;
  } else {
    const verb = resolved ? "leads to" : "is";
    place = { segment: found.segment, hidden: kind === "folder" ? "folder" : "file" };
    why =
      kind === "folder" ? `${verb} the hidden folder "${found.segment}"` : `${verb} a hidden file ("${found.segment}")`;
  }
  return new Refusal("import/private-place", `Refused: ${what} ${why}. ${PRIVATE_RULE} ${wayOut}`, undefined, {
    ...facts,
    ...place,
    ...(resolved ? { resolved: true } : {}),
  });
}

/** the home folder as given and by its real path, which a source's path is compared with */
function homesOf(deps: ImportDeps): string[] {
  const real = deps.source.canonical(deps.home);
  return real !== undefined && real !== deps.home ? [deps.home, real] : [deps.home];
}

/**
 * Where a source the look did not find would lie: the real path of the nearest
 * folder on its path that is there, then the rest of the path as given. So a
 * missing file behind a link into a private place, or one spelled otherwise
 * (Windows' short names: APPDAT~1), is refused for its place as a file there is,
 * and the answer never says whether a file is there. Undefined when no folder on
 * the path resolves.
 */
function whereMissing(deps: ImportDeps, source: string): string | undefined {
  const rest: string[] = [];
  for (let at = source; ;) {
    const up = dirname(at);
    if (up === at) return undefined;
    rest.unshift(basename(at));
    at = up;
    const real = deps.source.canonical(at);
    if (real !== undefined) return join(real, ...rest);
  }
}

/** the refusal of a source's bytes that are no UTF-8 text */
function notTextRefusal(what: string, reason: NotText, facts: Record<string, unknown>): Refusal {
  const words: Record<NotText, string> = {
    utf16: `is UTF-16 text; save it as UTF-8 (in the editor that wrote it, or "Save As" with the encoding UTF-8), then import it again.`,
    "not-utf8": "is not UTF-8 text; save it as UTF-8, then import it again.",
    nul: "holds NUL characters, which no model file has; if it is UTF-16 text, save it as UTF-8, then import it again.",
  };
  return new Refusal(
    reason === "utf16" ? "import/utf16" : "import/not-utf8",
    `Refused: ${what} ${words[reason]}`,
    undefined,
    {
      ...facts,
      encoding: reason,
    },
  );
}

/** a source file's text: the file `id` names (inspect's), a regular file, within the cap, UTF-8; `what` names it in the refusals */
function readText(deps: ImportDeps, path: string, id: string, what: string, facts: Record<string, unknown>): string {
  const read = deps.source.read(path, id);
  if (!read.ok) {
    if (read.reason === "changed") {
      throw new Refusal(
        "import/changed",
        `Refused: ${what} led to another file when it was read than when it was checked (a file was renamed over ` +
          "it, or a link re-pointed, meanwhile); nothing was imported. Import it again.",
        undefined,
        facts,
      );
    }
    if (read.reason === "not-a-file") {
      throw new Refusal(
        "import/not-a-file",
        `Refused: ${what} is ${KIND_WORDS[read.kind]}, not a regular file; import_model reads regular files only.`,
        undefined,
        { ...facts, kind: read.kind },
      );
    }
    if (read.reason === "too-large") throw tooLarge(what, read.size, deps.source.maxBytes, facts);
    throw new Refusal("import/unreadable", `Refused: ${what} cannot be read (${read.errno}).`, undefined, {
      ...facts,
      errno: read.errno,
    });
  }
  const decoded = decodeText(read.bytes);
  if (!decoded.ok) throw notTextRefusal(what, decoded.reason, facts);
  return decoded.text;
}

function tooLarge(what: string, size: number, max: number, facts: Record<string, unknown>): Refusal {
  return new Refusal(
    "import/too-large",
    `Refused: ${what} has ${size} bytes, more than the ${max} a model file may have.`,
    undefined,
    { ...facts, size, maxBytes: max },
  );
}

/**
 * The test file beside a decision source, if there is one: its path and its text,
 * held to the source's rules. A test file that is there and cannot be brought along
 * refuses the import, with a pointer to withTests: false.
 */
function siblingTests(
  deps: ImportDeps,
  homes: readonly string[],
  source: string,
  stem: string,
): { path: string; text: string } | undefined {
  const path = join(dirname(source), `${stem}${TESTS_SUFFIX}`);
  const entry = deps.source.inspect(path);
  if (!entry.found) return undefined;
  const what = `the decision's test file ${path}`;
  const facts = { source, tests: path };
  const skip = " Pass withTests: false to import the decision without it.";
  // it lies in the source's folder, which is no private place; a link there may lead into one
  const hidden = privatePlace(entry.real, homes, deps.source.caseInsensitive);
  if (hidden !== undefined) throw privateRefusal(what, hidden, entry.real !== path, entry.kind, skip.trim(), facts);
  if (entry.kind !== "file" || !nameOf(entry.real).toLowerCase().endsWith(TESTS_SUFFIX)) {
    throw new Refusal(
      "import/tests-refused",
      `Refused: ${what} is ${entry.kind === "file" ? "a link to another file" : KIND_WORDS[entry.kind]}, not a test file.${skip}`,
      undefined,
      { ...facts, kind: entry.kind },
    );
  }
  if (entry.size > deps.source.maxBytes) {
    const refusal = tooLarge(what, entry.size, deps.source.maxBytes, facts);
    throw new Refusal(refusal.code, `${refusal.message}${skip}`, undefined, refusal.facts);
  }
  try {
    return { path, text: readText(deps, path, entry.id, what, facts) };
  } catch (e) {
    if (!isRefusal(e)) throw e;
    throw new Refusal(e.code, `${e.message}${skip}`, undefined, e.facts);
  }
}

export async function importModel(ctx: RepoContext, deps: ImportDeps, req: ImportRequest): Promise<ImportResult> {
  const { root, models } = ctx.repo;
  const cleaned = cleanSource(req.source, deps.home);
  const source = cleaned.path;
  const facts: Record<string, unknown> = { source };
  if (!cleaned.absolute) {
    throw new Refusal(
      "import/not-absolute",
      `Refused: ${source === "" ? "an empty source" : source} is not an absolute path. ${SOURCE_HINT}`,
      undefined,
      facts,
    );
  }
  // 1b. no private place, by the path as given and the home folder as given and by its real path, before the
  // disk is asked anything about the source
  const homes = homesOf(deps);
  const givenPlace = privatePlace(source, homes, deps.source.caseInsensitive);
  if (givenPlace !== undefined) throw privateRefusal(source, givenPlace, false, undefined, PRIVATE_WAY_OUT, facts);

  // 2. what is there, by stat alone
  const entry = deps.source.inspect(source);
  if (!entry.found) {
    // a missing file where the path leads into a private place is refused as a file there is
    const missing = whereMissing(deps, source);
    const missingPlace = missing === undefined ? undefined : privatePlace(missing, homes, deps.source.caseInsensitive);
    if (missingPlace !== undefined) {
      throw privateRefusal(source, missingPlace, missing !== source, undefined, PRIVATE_WAY_OUT, facts);
    }
    throw new Refusal(
      "import/not-found",
      entry.errno === "ENOENT" || entry.errno === "ENOTDIR"
        ? `Not found: ${source}. ${SOURCE_HINT}`
        : `Refused: ${source} cannot be read (${entry.errno}).`,
      undefined,
      { ...facts, errno: entry.errno },
    );
  }
  // and by the path it leads to (a link, the home folder by its real path), before anything is read
  const realPlace = privatePlace(entry.real, homes, deps.source.caseInsensitive);
  if (realPlace !== undefined) {
    throw privateRefusal(source, realPlace, entry.real !== source, entry.kind, PRIVATE_WAY_OUT, facts);
  }
  if (entry.kind === "folder") {
    throw new Refusal(
      "import/folder",
      `Refused: ${source} is a folder. import_model copies one model file; to work with the models of a folder, ` +
        "call use_folder with its path.",
      undefined,
      facts,
    );
  }

  // 3. what the name says, on the path as given and on the file it leads to
  const given = sourceType(nameOf(source));
  const real = sourceType(nameOf(entry.real));
  if (given.kind === "other" || real.kind === "other") {
    throw new Refusal(
      "import/not-a-model",
      `Refused: ${source} is not a model file. import_model reads a file whose extension is a notation's or .xml ` +
        `(${sourceExtensions().join(" ")})${given.kind !== "other" ? ", and this one leads to a file that has none" : ""}.`,
      undefined,
      { ...facts, extensions: sourceExtensions(), ...(given.kind !== "other" ? { leadsToNoModel: true } : {}) },
    );
  }
  const target = req.path !== undefined && req.path !== "" ? req.path : undefined;
  let notation: string;
  if (target !== undefined) {
    const named = byExtension(target)?.id;
    if (named === undefined) {
      throw new Refusal(
        "path/not-a-model",
        `Refused: ${target} is not a model file path (extensions: ${sourceExtensions().slice(0, -1).join(" ")}).`,
        undefined,
        { ...facts, path: target, extensions: sourceExtensions().slice(0, -1) },
      );
    }
    if (given.kind === "xml" && !XML_NOTATIONS.includes(named)) {
      throw new Refusal(
        "import/xml-target",
        `Refused: ${source} is a .xml file, which becomes a BPMN process or a DMN decision: pass a path that ends in ` +
          `.bpmn or .dmn (${target} is ${withArticle(label(named))} path).`,
        undefined,
        { ...facts, path: target, pathNotation: named, notations: XML_NOTATIONS },
      );
    }
    if (given.kind === "model" && given.notation !== named) {
      throw new Refusal(
        "import/notation-mismatch",
        `Refused: ${source} is ${withArticle(label(given.notation))} file (${given.ext}), and ${target} names ` +
          `${withArticle(label(named))} file. Pass a path that ends in ${given.ext}, or leave path out.`,
        undefined,
        { ...facts, path: target, notation: given.notation, ext: given.ext, pathNotation: named },
      );
    }
    notation = named;
  } else if (given.kind === "xml") {
    throw new Refusal(
      "import/xml-needs-path",
      `Refused: ${source} is a .xml file: pass \`path\`, the model's path in the models folder, ending in .bpmn ` +
        'for a BPMN process or .dmn for a DMN decision (e.g. "processes/order.bpmn").',
      undefined,
      { ...facts, notations: XML_NOTATIONS },
    );
  } else {
    notation = given.notation;
  }

  // 4. a regular file within the cap, outside this repository's models folder
  if (entry.kind !== "file") {
    throw new Refusal(
      "import/not-a-file",
      `Refused: ${source} is ${KIND_WORDS[entry.kind]}, not a regular file; import_model reads regular files only.`,
      undefined,
      { ...facts, kind: entry.kind },
    );
  }
  if (entry.size > deps.source.maxBytes) throw tooLarge(source, entry.size, deps.source.maxBytes, facts);
  const modelsDir = deps.source.canonical(join(root, models)) ?? join(root, models);
  if (insideOf(modelsDir, entry.real, deps.source.caseInsensitive)) {
    const rel = relative(modelsDir, entry.real);
    const inFolder = rel !== "" && !rel.startsWith("..") ? inModels(models, rel.split(sep).join("/")) : undefined;
    throw new Refusal(
      "path/already-here",
      `Refused: ${source} lies in the models folder of ${root} already${inFolder ? `, as ${inFolder}` : ""}: it is a ` +
        "model of this repository, so there is nothing to import. Work on it as it is (get_outline, validate, " +
        "the open_* tools).",
      undefined,
      { ...facts, ...(inFolder ? { path: inFolder } : {}) },
    );
  }

  // a file with more than one name may be a model of this repository under another: the same identity
  const listing = await ctx.store.list(ctx.repo);
  const listed = [...listing.models, ...listing.duplicates];
  if (entry.links > 1) {
    const model = listed.find((m) => {
      const there = deps.source.inspect(join(root, m.path));
      return there.found && there.id === entry.id;
    });
    if (model !== undefined) {
      throw new Refusal(
        "path/already-here",
        `Refused: ${source} is the same file as ${model.path} in the models folder of ${root} (a second name of ` +
          "it, a hard link): it is a model of this repository, so there is nothing to import. Work on it as it is " +
          "(get_outline, validate, the open_* tools).",
        undefined,
        { ...facts, path: model.path },
      );
    }
  }

  // 5. the text, and a decision's test file
  const text = readText(deps, source, entry.id, source, facts);
  const stem = given.stem;
  const tests = notation === "dmn" && req.withTests !== false ? siblingTests(deps, homes, source, stem) : undefined;

  const otherRoot = findContentRoot(dirname(entry.real), deps.probe, deps.home);
  const otherRepo = otherRoot !== undefined && otherRoot !== root ? otherRoot : undefined;

  // the target
  /** another model of the notation with this stem, anywhere in the models folder */
  const sameStem = (path: string): string | undefined =>
    listed.find((m) => m.notation === notation && m.id === modelStem(path) && m.path !== path)?.path;
  const testsTaken = async (path: string): Promise<boolean> => {
    if (tests === undefined) return false;
    try {
      return (await ctx.store.readTests(ctx.repo, testsPathOf(path))) !== undefined;
    } catch (e) {
      if (isRefusal(e) && TAKEN.has(e.code)) return true;
      throw e;
    }
  };
  // the text the copy holds: a board's canonical form, any other model's bytes as they are
  const written = writtenText(notation, text);
  const version = baseVersionOf(written);

  /** the version of the file at a default target's `candidate`, null when none is there, "taken" when the read gate refuses the name */
  const versionAt = async (candidate: string): Promise<string | null | "taken"> => {
    try {
      return await ctx.store.version(ctx.repo, candidate, { create: true });
    } catch (e) {
      if (isRefusal(e) && TAKEN.has(e.code)) return "taken";
      throw withFacts(fromSourceName(e), { ...facts, path: candidate });
    }
  };
  /** the model created at `at`, or "exists": something is there (the create never replaces it) */
  const createAt = async (at: string): Promise<CreateOutcome | "exists"> => {
    try {
      return await ctx.store.create(ctx.repo, at, text, { lint: "warn" });
    } catch (e) {
      if (isRefusal(e) && e.code === "path/exists") return "exists";
      throw withFacts(target === undefined ? fromSourceName(e) : e, { ...facts, path: at });
    }
  };

  let path: string | undefined;
  let created: CreateOutcome | undefined;
  let already = false;
  let taken: string | undefined;
  if (target !== undefined) {
    let there: string | null;
    try {
      there = await ctx.store.version(ctx.repo, target, { create: true });
    } catch (e) {
      throw withFacts(e, { ...facts, path: target });
    }
    if (there !== null) {
      const same = there === version;
      throw new Refusal(
        "path/exists",
        `Refused: ${target} exists already${same ? " and holds the same text: it was imported before" : ""}; ` +
          "import_model never replaces a file. Pass another path, or leave path out for a free name.",
        undefined,
        { ...facts, path: target, sameText: same },
      );
    }
    const other = sameStem(target);
    if (other !== undefined) {
      throw new Refusal(
        "import/same-name",
        `Refused: ${target} would have the notation and the file name of ${other}, and list_models keeps only one ` +
          "of the two. Pass another path, or leave path out for a free name.",
        undefined,
        { ...facts, path: target, other },
      );
    }
    if (await testsTaken(target)) {
      throw new Refusal(
        "path/exists",
        `Refused: ${testsPathOf(target)} exists already, and the decision's test file would go there; import_model ` +
          "never replaces a file. Pass another path, or withTests: false.",
        undefined,
        { ...facts, path: target, tests: testsPathOf(target) },
      );
    }
    const out = await createAt(target);
    if (out === "exists") {
      // something came there since the look: a link that leads nowhere, or a file just made
      throw new Refusal(
        "path/exists",
        `Refused: ${target} exists already; import_model never replaces a file. Pass another path, or leave path ` +
          "out for a free name.",
        undefined,
        { ...facts, path: target },
      );
    }
    path = target;
    created = out;
  } else {
    const ext = given.kind === "model" ? given.ext : "";
    for (const name of candidateNames(stem, ext)) {
      const candidate = inModels(models, name);
      const there = await versionAt(candidate);
      if (there === "taken") continue;
      if (there !== null) {
        if (there === version) {
          path = candidate;
          already = true;
          break;
        }
        continue;
      }
      if (sameStem(candidate) !== undefined || (await testsTaken(candidate))) continue;
      const out = await createAt(candidate);
      if (out === "exists") {
        // taken since the look (another import of this file, a client's retry: then it is already imported) or
        // by a link that leads nowhere: the next name
        if ((await versionAt(candidate)) === version) {
          path = candidate;
          already = true;
          break;
        }
        continue;
      }
      path = candidate;
      created = out;
      break;
    }
    const own = inModels(models, `${stem}${ext}`);
    if (path !== undefined && path !== own && !already) taken = own;
    if (path === undefined) {
      throw new Refusal(
        "import/no-free-name",
        `Refused: ${own} and the names with -${SUFFIX_FIRST} to -${SUFFIX_LAST} are taken in the models folder. ` +
          "Pass `path` with another name.",
        undefined,
        { ...facts, path: own, suffixes: { from: SUFFIX_FIRST, to: SUFFIX_LAST } },
      );
    }
  }

  const common = {
    repo: ctx.id,
    root,
    source,
    path,
    notation,
    renamed: nameOf(path) !== nameOf(source),
    ...(written !== text ? { normalized: true as const } : {}),
    ...(taken !== undefined ? { taken } : {}),
    ...(otherRepo !== undefined ? { otherRepo } : {}),
  };

  if (created === undefined) {
    // already imported: nothing was written
    const checked = await validateModels(ctx, { path, decisions: false });
    return {
      ...common,
      alreadyImported: true,
      baseVersion: version,
      errors: checked.errors,
      warnings: checked.warnings,
      diagnostics: [...checked.diagnostics.map(diagnosticLine), ...(checked.more > 0 ? [`+${checked.more} more`] : [])],
    };
  }

  if (!created.ok) {
    throw withFacts(await gateRefusal(readerOf(ctx), path, text, created.refused, created.findings), facts);
  }
  ctx.agent?.saved(path, []);
  // the outline ids only where a finding may name them (outline-ids.ts: a large text's off the server's thread)
  const ids = created.findings.length > 0 ? await readerOf(ctx)(path, text) : undefined;
  const { diagnostics, more } = sanitizeFindings(created.findings, { ids, text });

  let broughtTests: ImportResult["tests"];
  let testsNotImported: ImportResult["testsNotImported"];
  if (tests !== undefined) {
    const testsPath = testsPathOf(path);
    try {
      await ctx.store.createTests(ctx.repo, testsPath, tests.text);
      broughtTests = { source: tests.path, path: testsPath };
    } catch (e) {
      if (!isRefusal(e)) throw e;
      testsNotImported = { source: tests.path, path: testsPath, code: e.code };
    }
  }

  return {
    ...common,
    alreadyImported: false,
    baseVersion: created.file.baseVersion,
    errors: created.findings.filter((f) => f.severity === "ERROR").length,
    warnings: created.findings.filter((f) => f.severity === "WARN").length,
    diagnostics: [...diagnostics.map(diagnosticLine), ...(more > 0 ? [`+${more} more`] : [])],
    ...(broughtTests !== undefined ? { tests: broughtTests } : {}),
    ...(testsNotImported !== undefined ? { testsNotImported } : {}),
  };
}

/** a refusal with the import's facts (the source, the target) beside its own */
function withFacts(e: unknown, facts: Record<string, unknown>): unknown {
  if (!isRefusal(e)) return e;
  return new Refusal(e.code, e.message, e.widgetMessage, { ...facts, ...e.facts });
}

/** the path gate's refusals of a name, which a default target takes from the source file */
const NAME_REFUSALS = new Set(["path/not-portable", "path/hidden", "path/reserved", "path/invalid"]);

/** a default target's name the path gate refuses: the refusal says how to name it instead */
function fromSourceName(e: unknown): unknown {
  if (!isRefusal(e) || !NAME_REFUSALS.has(e.code)) return e;
  return new Refusal(
    e.code,
    `${e.message} The name comes from the source file: pass \`path\` with a name Windows can hold.`,
    e.widgetMessage,
    e.facts,
  );
}
