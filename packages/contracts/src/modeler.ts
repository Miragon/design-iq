/**
 * A designIQ modeler's id and history (designIQ local, ADR 0010;
 * docs/local-designiq-design.md#open-hint): the rules the server that mints an id
 * and keeps a modeler's record, and the widget that finds the id again in its open
 * result, must share. Zero imports and browser-safe: designIQ local's writer (in both
 * of the host's server processes) and the widget's reader import it.
 *
 * - The modeler id names one modeler, the view an open call mounts: `mdl-` and ten
 *   upper-case base32 characters (A to Z, 2 to 7), 50 random bits. One letter case,
 *   so its record's file name is one name on APFS and NTFS too. It is no key and no
 *   nonce: it grants nothing (every app-only call needs the widget key first), and
 *   it shows in transcripts.
 * - The open result names it three times: on the text's last line ("Modeler id:
 *   <id>. <note>", MODELER_LINE), in structuredContent (`modelerId`) and in `_meta`
 *   (MODELER_META). On a chat reload Claude is expected (from reports, not yet probed
 *   in Claude Desktop) to replay the stored result and only its content text
 *   reliably, so the widget reads the text first (modelerIdOf); an open called again
 *   names a new id.
 * - The open result names its folder on a line of its own, "Folder: <root>"
 *   (folderLineText), and in structuredContent (`root`). A modeler whose result
 *   names no record it can follow reads the model from that folder (folderOf).
 * - A modeler keeps repo-relative paths only, "/"-separated and short enough to
 *   quote (keepablePath), and its history moves as a browser's Back without
 *   Forward (nextHistory).
 */

/** the id's shape as a regular expression source, without anchors */
export const MODELER_ID_SOURCE = "mdl-[A-Z2-7]{10}";

const MODELER_ID = new RegExp(`^${MODELER_ID_SOURCE}$`);

/** whether `v` is a modeler id: `mdl-` and ten upper-case base32 characters (A to Z, 2 to 7) */
export const isModelerId = (v: unknown): v is string => typeof v === "string" && MODELER_ID.test(v);

/**
 * The open result's line that names the modeler: at the start of a line, the label, the id
 * and a full stop that ends it, so an id-shaped token in a path (one line with the rest of
 * "Opened <path>") never counts. A line starts at the start of the text or after "\n" or
 * "\r", never after U+2028 or U+2029 (which a JS `^` with the m flag takes for one): the
 * server puts "\n" before its line, and JSON escapes "\n" and "\r", so no string inside a
 * JSON-shaped text (wrapped, prefixed or cut short) starts one. Global: read it with
 * matchAll, which copies it, never with test or exec, which move its lastIndex.
 */
export const MODELER_LINE = /(?<![^\r\n])Modeler id: (mdl-[A-Z2-7]{10})\.(?=\s|$)/g;

/** the open result's last line: the id and a note for Claude */
export const modelerLine = (id: string, note: string): string => `Modeler id: ${id}. ${note}`;

/** what designIQ local's folder line says after the root of a folder it chose by rule e, the only recent one */
export const FOLDER_CHOSEN_NOTE = " (the only recent designIQ folder, as none was named; pass `root` for another)";

/**
 * The line that names the folder a result of designIQ local acted on, the open result's too:
 * "Folder: <root>", the root as one line (`oneLine` of designIQ local: as it is, or a JSON
 * string when it holds a control character or a line or paragraph separator), and
 * FOLDER_CHOSEN_NOTE when rule e chose it. The server writes it after "\n".
 */
export const folderLineText = (root: string, chosen = false): string =>
  `Folder: ${root}${chosen ? FOLDER_CHOSEN_NOTE : ""}`;

/**
 * A folder line, anchored as MODELER_LINE: only at the start of the text or after "\n" or
 * "\r", never after U+2028 or U+2029, and up to the line's end. Global: read it with matchAll.
 */
export const FOLDER_LINE = /(?<![^\r\n])Folder: ([^\r\n]*)/g;

/** an absolute path: POSIX ("/…"), a Windows drive ("C:\\…", "C:/…") or a UNC path ("\\\\server\\…") */
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\])/;

/**
 * The folder an open result's text names: the root of its last folder line (folderLineText),
 * without FOLDER_CHOSEN_NOTE, a JSON string read as oneLine wrote it, and only an absolute
 * path. The last line, since the server puts its own after the hint, whose words may quote a
 * client's name; a last line whose root is no absolute path names none. A modeler whose open
 * result names no record of its own reads from it, so whichever of the host's two server
 * processes answers its first read finds the folder Claude opened the model in.
 */
export function folderOf(text: string): string | undefined {
  let line: string | undefined;
  for (const match of text.matchAll(FOLDER_LINE)) line = match[1];
  if (line === undefined) return undefined;
  const written = line.endsWith(FOLDER_CHOSEN_NOTE) ? line.slice(0, -FOLDER_CHOSEN_NOTE.length) : line;
  let root: unknown = written;
  if (written.startsWith('"')) {
    try {
      root = JSON.parse(written);
    } catch {
      return undefined;
    }
  }
  return typeof root === "string" && ABSOLUTE.test(root) ? root : undefined;
}

/** the open result's `_meta` key that names the modeler id */
export const MODELER_META = "designiq/modeler";
/** the open result's `_meta` key that names the root id of the folder it opened in */
export const OPEN_RESULT_REPO_META = "designiq/repo";

/** the longest path a modeler keeps, in UTF-16 code units: the longest a message quotes (QUOTED_PATH_MAX of the widget) */
export const MODELER_PATH_MAX = 1000;
/** how many earlier models a modeler's Back holds */
export const BACK_MAX = 20;
/** how many models a modeler remembers it showed, for Recent */
export const VISITS_MAX = 20;

/** a control character (C0, DEL, C1) or a line or paragraph separator, which a JS `^` with the m flag reads as a line break */
const UNKEPT = /[\p{Cc}\u2028\u2029]/u;

/**
 * Whether a modeler keeps `path`: a repo-relative, "/"-separated path of at most
 * MODELER_PATH_MAX units, with no control character, no line or paragraph separator,
 * no backslash, no leading "/", no empty or ".." segment. The servers check a model's
 * path rules besides (the notation's extension, no hidden segment).
 */
export function keepablePath(path: string): boolean {
  if (typeof path !== "string" || path === "" || path.length > MODELER_PATH_MAX) return false;
  if (UNKEPT.test(path) || path.includes("\\") || path.startsWith("/")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "..");
}

/** what an open result names as its modeler: one id, none, or several that disagree */
export interface ModelerIdFound {
  id?: string;
  conflict?: true;
}

/**
 * The modeler id an open result names, wherever the host left it: in each text block
 * (`.modelerId` of a block that is JSON, as the Code tab hands structuredContent on, and
 * every Modeler line of any other), in `structuredContent.modelerId`, in `_meta["designiq/modeler"]`.
 * Only a whole id counts. One distinct id gives it, none gives `{}`, two or more give
 * `{conflict: true}` and nothing is restored. A refused open (`isError`) names none.
 */
export function modelerIdOf(
  result: { content?: unknown; structuredContent?: unknown; _meta?: unknown; isError?: boolean } | undefined,
): ModelerIdFound {
  if (!result || result.isError) return {};
  const found = new Set<string>();
  const take = (value: unknown): void => {
    if (isModelerId(value)) found.add(value);
  };
  const field = (holder: unknown, key: string): unknown =>
    holder !== null && typeof holder === "object" && !Array.isArray(holder)
      ? (holder as Record<string, unknown>)[key]
      : undefined;
  const blocks = Array.isArray(result.content) ? (result.content as unknown[]) : [];
  for (const block of blocks) {
    if (field(block, "type") !== "text") continue;
    const text = field(block, "text");
    if (typeof text !== "string") continue;
    if (text.trimStart().startsWith("{")) {
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined; // a text that only starts like JSON: its lines still count
      }
      if (json !== undefined) {
        // a JSON text holds no Modeler line of the server's: its own lines start with a key or a bracket
        take(field(json, "modelerId"));
        continue;
      }
    }
    for (const match of text.matchAll(MODELER_LINE)) take(match[1]);
  }
  take(field(result.structuredContent, "modelerId"));
  take(field(result._meta, MODELER_META));
  if (found.size === 0) return {};
  if (found.size > 1) return { conflict: true };
  return { id: [...found][0]! };
}

/** how a modeler came to show a model: its first landing, an open (Open…, a switch, New…) or Back */
export type ModelerVia = "shown" | "open" | "back";

/** what a modeler shows, the models its Back returns to (newest first) and the models it showed (newest first) */
export interface ModelerHistory {
  readonly shows: string;
  readonly back: readonly string[];
  readonly visits: readonly { readonly path: string; readonly at: string }[];
}

/**
 * A modeler's history after it moved to `move.path`, as a browser's Back without Forward:
 * - `open` P: the model shown goes first in back (unless it is P), P leaves back; at most BACK_MAX;
 * - `back` P: when back holds P, P and the newer entries leave back; otherwise as `shown`;
 * - `shown` P: P shows and leaves back, nothing is pushed.
 * Every move puts `{path: P, at}` first in visits, once, at most VISITS_MAX. `shows` is never in
 * back. Pure: the history given is not changed.
 */
export function nextHistory(h: ModelerHistory, move: { via: ModelerVia; path: string; at: string }): ModelerHistory {
  const p = move.path;
  let back: string[];
  const at = h.back.indexOf(p);
  if (move.via === "open") {
    back = p === h.shows ? [...h.back] : [h.shows, ...h.back.filter((b) => b !== p)];
  } else if (move.via === "back" && at >= 0) {
    back = h.back.slice(at + 1);
  } else {
    back = h.back.filter((b) => b !== p);
  }
  const visits = [{ path: p, at: move.at }, ...h.visits.filter((v) => v.path !== p)].slice(0, VISITS_MAX);
  return { shows: p, back: back.filter((b) => b !== p).slice(0, BACK_MAX), visits };
}
