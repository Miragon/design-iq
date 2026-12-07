/**
 * The rules of import_model that need no disk (docs/local-designiq-design.md#import):
 * how a pasted source path is read, whether it lies in a private place, what a
 * source's file name says it is, the names a default target tries, and whether a
 * source's bytes are UTF-8 text.
 *
 * A source is a file named by an absolute path ("~", "$HOME", "${HOME}" and
 * %USERPROFILE% stand for the home folder, quotes around a pasted path go). Its own
 * extension must be a registered notation's, matched without regard to letter case
 * (a Windows tool may write "Order.BPMN"), or .xml, which needs a target path that
 * names the notation (.bpmn or .dmn): nothing else is ever read, so import_model
 * cannot copy a key, a document or designIQ's own state into a repository. Nor
 * is anything read from a private place (privatePlace): a hidden folder or file,
 * ~/Library or AppData, where programs keep their settings and keys.
 *
 * A structured notation's file (a board) is written as its codec writes every
 * one (store.create writes the save gate's canonical text), so its copy is
 * compared, and its bytes told, in that form.
 *
 * Pure: node:path is all it uses (the path flavour is injected, so Linux CI tests
 * Windows' reading), TextDecoder, which reads bytes without I/O, and the
 * notations' codecs.
 */
import defaultPath from "node:path";

import { byId, NOTATIONS } from "@designiq/notations";
import { docCodecFor } from "@designiq/notations/codecs";
import type { PlatformPath } from "@designiq/notations/paths";

import { pastedPath } from "./folder.ts";

/** the one extension outside the registry a source may have: an exported XML file of a BPMN or DMN tool */
export const XML_EXTENSION = ".xml";
/** the notations a .xml source may become */
export const XML_NOTATIONS: readonly string[] = ["bpmn", "dmn"];
/** a decision's test file beside its .dmn */
export const TESTS_SUFFIX = ".tests.yaml";
/** the suffixes a default target tries after its own name: <stem>-2 to <stem>-99 */
export const SUFFIX_FIRST = 2;
export const SUFFIX_LAST = 99;

/** what a file name says a source is */
export type SourceType =
  /** a registered notation's extension: `ext` as the registry spells it, `stem` the name before it */
  | { readonly kind: "model"; readonly notation: string; readonly ext: string; readonly stem: string }
  /** .xml: a BPMN or DMN tool's export, which needs a target path */
  | { readonly kind: "xml"; readonly stem: string }
  | { readonly kind: "other" };

/** the type of the file name `name` (a base name), its extension matched without case, the longest first */
export function sourceType(name: string): SourceType {
  const lower = name.toLowerCase();
  let best: { notation: string; ext: string } | undefined;
  for (const n of NOTATIONS) {
    for (const ext of n.extensions) {
      if (lower.endsWith(ext) && lower.length > ext.length && ext.length > (best?.ext.length ?? 0)) {
        best = { notation: n.id, ext };
      }
    }
  }
  if (best !== undefined) return { kind: "model", ...best, stem: name.slice(0, name.length - best.ext.length) };
  if (lower.endsWith(XML_EXTENSION) && lower.length > XML_EXTENSION.length) {
    return { kind: "xml", stem: name.slice(0, name.length - XML_EXTENSION.length) };
  }
  return { kind: "other" };
}

/** every extension a source may have, for a refusal: the registry's, then .xml */
export function sourceExtensions(): string[] {
  return [...NOTATIONS.flatMap((n) => n.extensions), XML_EXTENSION];
}

/**
 * A source path as the caller pasted it: unquoted, the home folder expanded, and,
 * when it is absolute, normalized by the path flavour `p`. `absolute` is false for a
 * relative path, which names no file the user could mean.
 */
export function cleanSource(
  raw: string,
  home: string,
  p: PlatformPath = defaultPath,
): { readonly path: string; readonly absolute: boolean } {
  const path = pastedPath(raw, home, p);
  return p.isAbsolute(path) ? { path: p.resolve(path), absolute: true } : { path, absolute: false };
}

/** the names a default target tries in turn: `<stem><ext>`, then `<stem>-2<ext>` to `<stem>-99<ext>` */
export function candidateNames(stem: string, ext: string): string[] {
  const names = [`${stem}${ext}`];
  for (let n = SUFFIX_FIRST; n <= SUFFIX_LAST; n++) names.push(`${stem}-${n}${ext}`);
  return names;
}

/** a repo-relative path in the models folder ("." is the repository's root) */
export function inModels(models: string, name: string): string {
  return models === "." || models === "" ? name : `${models.replace(/\/+$/, "")}/${name}`;
}

/** the test file of the decision at `path` (repo-relative, ending in .dmn) */
export function testsPathOf(path: string): string {
  return `${path.replace(/\.dmn$/, "")}${TESTS_SUFFIX}`;
}

/**
 * The text a model of `notation` is written as when `text` comes in: a structured
 * notation's canonical encoding (one line per element, its keys in order, LF line
 * ends) when its strict reader takes `text`, the save gate's own; any other text
 * as it is. A text the strict reader refuses is never written, so it stays as it
 * is here and matches no file.
 */
export function writtenText(notation: string, text: string): string {
  const codec = byId(notation)?.docShape === "structured" ? docCodecFor(notation) : undefined;
  if (codec === undefined || codec.check?.(text) !== undefined) return text;
  return codec.encode(codec.decode(text));
}

/** why a source's bytes are no text a model file may hold */
export type NotText = "utf16" | "not-utf8" | "nul";

/**
 * The source's bytes as text: UTF-8 only, a UTF-8 byte order mark kept (as Node
 * reads a file, so the copy holds the same bytes). A UTF-16 or UTF-32 byte order
 * mark, bytes that are no UTF-8 and a NUL character (UTF-16 without a mark reads
 * as ASCII with NULs) are refused, by their reason only.
 */
export function decodeText(bytes: Uint8Array):
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly reason: NotText;
    } {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return { ok: false, reason: "utf16" };
  }
  if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff) {
    return { ok: false, reason: "utf16" };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "not-utf8" };
  }
  if (text.includes("\u0000")) return { ok: false, reason: "nul" };
  return { ok: true, text };
}

/** a private place a source may not lie in, and why (privatePlace) */
export type PrivatePlace =
  /**
   * a name that starts with ".": hidden, where programs keep their settings and keys.
   * `folder` a folder on the path; `name` the source's own name, which the path alone
   * does not tell a file or a folder; `file` the source's own name once a look at
   * the disk found a file there (import.ts tells it, never privatePlace)
   */
  | { readonly segment: string; readonly hidden: "folder" | "name" | "file" }
  /** the folder below the home folder where programs keep their settings and keys: macOS's Library, Windows' AppData */
  | { readonly place: "Library" | "AppData" };

/** the folders below the home folder where programs keep their settings and keys, by their name in lower case */
const SETTINGS_FOLDERS: ReadonlyMap<string, "Library" | "AppData"> = new Map([
  ["library", "Library"],
  ["appdata", "AppData"],
]);
/** any one folder name, in a cloud drive's path (CLOUD_DRIVES) */
const ANY_FOLDER = "*";
/**
 * The cloud drives a Mac keeps below ~/Library, in lower case: iCloud Drive, an
 * app's folder in it (Obsidian, Pages, ...: the Documents folder of the app's
 * container, which Finder shows in iCloud Drive), and the File Provider's
 * (OneDrive, Dropbox, ...).
 */
const CLOUD_DRIVES: readonly (readonly string[])[] = [
  ["library", "mobile documents", "com~apple~clouddocs"],
  ["library", "mobile documents", ANY_FOLDER, "documents"],
  ["library", "cloudstorage"],
];

/** the place `below` names, the names below a home folder in lower case: Library or AppData with something in it, no cloud drive */
function settingsPlace(below: readonly string[]): "Library" | "AppData" | undefined {
  const place = SETTINGS_FOLDERS.get(below[0] ?? "");
  if (place === undefined || below.length < 2) return undefined;
  const cloud = CLOUD_DRIVES.some((drive) =>
    drive.every((name, i) => i < below.length && (name === ANY_FOLDER || below[i] === name)),
  );
  return cloud ? undefined : place;
}

/**
 * A Windows path (absolute, normalized) as Windows reads it, for the comparison
 * with a home folder: the device paths \\?\C:\ and \\.\C:\ are C:\,
 * \\?\UNC\host\share is \\host\share, a drive's admin share \\host\C$ is C:\
 * (on any host, as the path then names the drive C), and a name's trailing dots and
 * spaces go, as Windows drops them ("AppData." is AppData).
 */
function windowsReading(path: string): string {
  const read = path
    .replace(/^\\\\[?.]\\UNC\\/i, "\\\\")
    .replace(/^\\\\[?.]\\(?=[a-z]:)/i, "")
    .replace(/^\\\\[^\\]+\\([a-z])\$(?:\\|$)/i, "$1:\\");
  return read
    .split("\\")
    .map((name) => {
      const trimmed = name === "." || name === ".." ? name : name.replace(/[. ]+$/, "");
      return trimmed === "" ? name : trimmed;
    })
    .join("\\");
}

/** the names of a Windows network path \\host\share\..., from its share on, in lower case; undefined for any other path */
function shareNames(path: string): string[] | undefined {
  if (!path.startsWith("\\\\")) return undefined;
  const names = path
    .slice(2)
    .split("\\")
    .filter((s) => s !== "")
    .map((s) => s.toLowerCase());
  return names.length >= 2 ? names.slice(1) : undefined;
}

/**
 * Whether the source `path` (absolute, normalized) lies in a private place, which
 * import_model never reads, and the user's yes in the chat changes nothing
 * (docs/local-designiq-design.md#import): a folder or file anywhere on the path
 * whose name starts with "." (~/.ssh, ~/.claude, ~/notes/.drafts, ~/.notes.md), or
 * anything below the first folder below a home folder named Library or AppData, in
 * any letter case and on every platform. The cloud drives a Mac keeps there are no
 * such place (Finder's "Copy as Pathname" gives these paths): iCloud Drive
 * (Library/Mobile Documents/com~apple~CloudDocs), an app's folder in it
 * (Library/Mobile Documents/<the app's container>/Documents) and the File
 * Provider's folders (Library/CloudStorage); a hidden folder or file within them
 * still is, and so is the rest of an app's container.
 *
 * A Windows path is read as Windows reads it (windowsReading: \\?\C:\, an admin
 * share \\host\C$, "AppData."). A network path to another share (\\localhost\Users,
 * a share of the home folder itself) names a folder whose path on its computer is
 * not known: its names are matched with the home folder's names below its drive, as
 * far as the share's path shows them, so \\localhost\Users\me\AppData\x is AppData
 * for the home folder C:\Users\me. A short name (APPDAT~1) only the disk knows: the
 * real path the look finds is asked as well (import.ts).
 *
 * `homes` are the home folder as given and by its real path (a link, macOS's /var
 * that is /private/var); a relative or empty one is left out. `caseInsensitive`
 * (macOS, Windows) compares a home folder without letter case. Pure: `p` is the
 * path flavour.
 */
export function privatePlace(
  path: string,
  homes: readonly string[],
  caseInsensitive: boolean,
  p: PlatformPath = defaultPath,
): PrivatePlace | undefined {
  const fold = (s: string): string => (caseInsensitive ? s.toLowerCase() : s);
  const windows = p.sep === "\\";
  const read = windows ? windowsReading(path) : path;
  const shared = windows ? shareNames(read) : undefined;
  for (const given of homes) {
    if (given === "" || !p.isAbsolute(given)) continue;
    const home = windows ? windowsReading(p.resolve(given)) : p.resolve(given);
    const rel = p.relative(fold(home), fold(read));
    if (rel !== "" && rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel)) {
      const place = settingsPlace(rel.split(p.sep).map((s) => s.toLowerCase()));
      if (place !== undefined) return { place };
      continue;
    }
    if (shared === undefined) continue;
    // a network path: the home folder's own names, as many as there are before the settings folder
    const own = home
      .slice(p.parse(home).root.length)
      .split(p.sep)
      .filter((s) => s !== "")
      .map((s) => s.toLowerCase());
    for (let at = 1; at < shared.length; at++) {
      const k = Math.min(at, own.length);
      if (k === 0 || !SETTINGS_FOLDERS.has(shared[at]!)) continue;
      if (!shared.slice(at - k, at).every((name, i) => name === own[own.length - k + i])) continue;
      const place = settingsPlace(shared.slice(at));
      if (place !== undefined) return { place };
    }
  }
  const segments = path.split(windows ? /[\\/]/ : "/").filter((s) => s !== "");
  const at = segments.findIndex((s) => s.startsWith(".") && s !== "." && s !== "..");
  if (at === -1) return undefined;
  return { segment: segments[at]!, hidden: at === segments.length - 1 ? "name" : "folder" };
}

/**
 * Whether `child` (absolute) is the folder `parent` or lies below it, by the path
 * flavour `p`, and without regard to letter case where the file system ignores it
 * (`caseInsensitive`: macOS, Windows), so a source spelled in another case is the
 * same file.
 */
export function insideOf(
  parent: string,
  child: string,
  caseInsensitive: boolean,
  p: PlatformPath = defaultPath,
): boolean {
  const fold = (s: string): string => (caseInsensitive ? s.toLowerCase() : s);
  const rel = p.relative(fold(parent), fold(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}
