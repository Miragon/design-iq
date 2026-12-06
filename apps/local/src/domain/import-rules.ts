/**
 * The rules of import_model that need no disk (docs/local-designiq-design.md#import):
 * how a pasted source path is read, what a source's file name says it is, the names
 * a default target tries, and whether a source's bytes are UTF-8 text.
 *
 * A source is a file named by an absolute path ("~", "$HOME", "${HOME}" and
 * %USERPROFILE% stand for the home folder, quotes around a pasted path go). Its own
 * extension must be a registered notation's, matched without regard to letter case
 * (a Windows tool may write "Order.BPMN"), or .xml, which needs a target path that
 * names the notation (.bpmn or .dmn): nothing else is ever read, so import_model
 * cannot copy a key, a document or designIQ's own state into a repository.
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
