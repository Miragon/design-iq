/**
 * designIQ local's rules for the widgets (ADR 0010, docs/local-designiq-design.md
 * "Widget changes"): the widget core of the Live Host's seven widgets, in one
 * widget of every notation a modeler opens (mcp-app-local.html, local-main.ts),
 * served by a stdio server on the folder the user has open instead of the Live
 * Host. The boot payload says which (WidgetBootWire.local); everything the
 * flag changes is decided here or in the modules it names, so the Live Host's
 * path stays as it was, but for the one rule of a quoted path (quotablePath),
 * which every text both servers' widgets hand to the model follows.
 *
 *  - widgetPlan: no live upgrade and no Todos card (the local server has no
 *    mint_ws_ticket and no tracker), the change probe instead
 *    (core/change-probe.ts), the menu's Open…, New <noun>… and Back
 *    (core/switch.ts, models-panel.ts, core/models-actions.ts), and the
 *    empty card over a model that holds create_model's starter alone
 *    (LifecycleDeps.emptyCard).
 *  - acceptToolInput: a local open tool takes {path, root?}; the root id the
 *    widget then names comes from the server (the first read, the open
 *    result's `_meta`: openedRepo), never from the model's arguments. A
 *    first read without Claude's root names the folder the open result
 *    names (openedFolder) when no record decides (core/restore.ts).
 *  - localAskText: "Ask the assistant" names the path (in backticks, only
 *    when it can be quoted as it is, quotablePath), a one-line error without
 *    the parser's message and the tools that answer without file text,
 *    because the model must never read the file itself. The Live Host's
 *    twin, liveHostAskText, quotes the path and the error by the same rules
 *    and asks the model to fix the file. sendAsk sends either and says where
 *    the request is (core/feedback.ts askToast), never that it was sent.
 *  - the state cards' copy (core/feedback.ts stateCopy, noInputStatus): no
 *    designIQ app and no connector to point to; the assistant opens the
 *    model again.
 *
 * DOM-free and alias-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetBootWire } from "@designiq/contracts/live-host";
import { folderOf, OPEN_RESULT_REPO_META } from "@designiq/contracts/modeler";
import type { App } from "@modelcontextprotocol/ext-apps";

import { type AskOutcome, askToast } from "./feedback.ts";
import type { ModelInput, StateKind, ToastSpec } from "./lifecycle.ts";

/** what the composition (core/widget.ts) mounts for this boot */
export interface WidgetPlan {
  /** attempt the live Yjs upgrade (mint_ws_ticket + tryLive) */
  live: boolean;
  /** the Todos card and its canvas badges */
  todos: boolean;
  /** poll model_version while visible and reload a clean canvas that changed */
  probe: boolean;
  /** the menu's Open…, New <noun>… and Back, the tree and the name form (models-panel.ts, core/models-actions.ts) */
  models: boolean;
  /** the empty card (LifecycleDeps.emptyCard) */
  empty: boolean;
}

export function widgetPlan(boot: Pick<WidgetBootWire, "local">): WidgetPlan {
  const local = boot.local === true;
  return { live: !local, todos: !local, probe: local, models: local, empty: local };
}

/** the key of the open result's `_meta` that names the root id (designIQ local): the server writes the same constant */
export { OPEN_RESULT_REPO_META };

/** the root id an open result names in its `_meta`, if the host passed it on */
export function openedRepo(result: { _meta?: unknown; isError?: boolean } | undefined): string | undefined {
  if (!result || result.isError) return undefined;
  const meta = result._meta;
  if (meta === null || typeof meta !== "object") return undefined;
  const repo = (meta as Record<string, unknown>)[OPEN_RESULT_REPO_META];
  return typeof repo === "string" && repo !== "" ? repo : undefined;
}

/**
 * The folder an open result names (its absolute root): `structuredContent.root`, else the
 * last Folder line of its text (folderOf), which a replay keeps when it keeps only the text.
 * A modeler that no record decides reads from it (core/restore.ts planOpen): the open's
 * process may be the only one that knows the folder Claude opened it in.
 */
export function openedFolder(
  result: { content?: unknown; structuredContent?: unknown; isError?: boolean } | undefined,
): string | undefined {
  if (!result || result.isError) return undefined;
  const structured = result.structuredContent;
  const root =
    structured !== null && typeof structured === "object" ? (structured as Record<string, unknown>).root : undefined;
  if (typeof root === "string" && root !== "") return root;
  return folderOf(textOf(result.content));
}

/** the text blocks of a result's content, one after the other */
function textOf(content: unknown): string {
  const blocks = Array.isArray(content) ? (content as unknown[]) : [];
  return blocks
    .flatMap((b) => {
      const block = b as { type?: unknown; text?: unknown } | null;
      return block?.type === "text" && typeof block.text === "string" ? [block.text] : [];
    })
    .join("\n");
}

/**
 * The reason designIQ local refused the open call (its result's text), when the
 * host passed the failed result on; undefined for an open that went through.
 */
export function refusedOpen(result: { isError?: boolean; content?: unknown } | undefined): string | undefined {
  if (!result?.isError) return undefined;
  return textOf(result.content).trim() || "The open call was refused.";
}

export type ToolInputVerdict = { input: ModelInput } | { status: string; card: StateKind };

/**
 * The tool input a widget opens with, or the dead end it shows instead. The
 * Live Host's open tools name the repository (its one required argument);
 * designIQ local's name a path and maybe the root, and the repository is the
 * server's to name: a `repo`, `id` or `exactRoot` the model added is dropped.
 */
export function acceptToolInput(args: Record<string, unknown>, local: boolean): ToolInputVerdict {
  if (!local) {
    if (!args.repo) return { status: "Missing tool input (repo)", card: "no-repo" };
    return { input: args as ModelInput };
  }
  const { path, root } = args;
  if (typeof path !== "string" || path === "") return { status: "Missing tool input (path)", card: "no-input" };
  const input: ModelInput = { ...args, path };
  delete input.repo;
  delete input.id;
  delete input.root;
  delete input.exactRoot;
  if (typeof root === "string" && root !== "") input.root = root;
  return { input };
}

// ── a path in a message ─────────────────────────────────────────────────────

/** the longest path a message quotes, in UTF-16 code units: the message stays far below what a chat client takes
 *  (Claude Desktop: 8,000 characters) */
export const QUOTED_PATH_MAX = 1000;

/** the longest path a toast shows, in characters (code points) */
const PATH_MAX = 300;

/** a character a quoted path never holds as it is: a control, format (a bidi override or isolate, a zero-width
 *  character, a joiner), surrogate, private-use or unassigned one, a line or paragraph separator, one a reader does
 *  not see (Default_Ignorable_Code_Point: a variation selector, a Hangul filler, the combining grapheme joiner, a
 *  Mongolian or Khmer one), or a backtick, which would end the quote. Tested on one code point at a time. */
const UNQUOTABLE = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}`]/u;
/** what a ZWNJ or a ZWJ joins inside a word (Persian, Sinhala, Malayalam): a letter or a mark */
const LETTER = /[\p{L}\p{M}]/u;
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
/** an emoji skin tone, which may stand between a pictograph and the ZWJ after it */
const SKIN_TONE = /[\u{1F3FB}-\u{1F3FF}]/u;
/** what a keycap sequence starts with ("1" U+FE0F U+20E3) */
const KEYCAP_BASE = /[0-9#*]/;
const ZWNJ = "\u200C";
const ZWJ = "\u200D";
const VS15 = "\uFE0E";
const VS16 = "\uFE0F";
const KEYCAP = "\u20E3";

/**
 * For each code point of a path, whether a quoted path may hold it as it is:
 * any but UNQUOTABLE's, and among those a ZWNJ or a ZWJ alone between two
 * letters or marks, a ZWJ between two pictographs (a VS16 or a skin tone may
 * stand before it), and a VS15 or a VS16 right after a pictograph or a keycap
 * base that U+20E3 follows. A loop over code points, never a backtracking
 * expression: a path is as long as the disk allows.
 */
function quoteMarks(chars: readonly string[]): boolean[] {
  const plain = (i: number): boolean => i >= 0 && i < chars.length && !UNQUOTABLE.test(chars[i]!);
  const letter = (i: number): boolean => plain(i) && LETTER.test(chars[i]!);
  const pictograph = (i: number): boolean => plain(i) && PICTOGRAPHIC.test(chars[i]!);
  return chars.map((c, i) => {
    if (!UNQUOTABLE.test(c)) return true;
    if ((c === ZWNJ || c === ZWJ) && letter(i - 1) && letter(i + 1)) return true;
    if (c === ZWJ && pictograph(i + 1)) {
      let at = i - 1;
      if (chars[at] === VS16) at--;
      if (SKIN_TONE.test(chars[at] ?? "")) at--;
      return pictograph(at);
    }
    if (c === VS15 || c === VS16)
      return pictograph(i - 1) || (KEYCAP_BASE.test(chars[i - 1] ?? "") && chars[i + 1] === KEYCAP);
    return false;
  });
}

/**
 * Whether a message may quote `path` as it is, the one rule of every quoted
 * path ("Ask the assistant"'s localAskText, the reports the model hears): not
 * empty, at most QUOTED_PATH_MAX long, and every character one quoteMarks
 * takes. The user approves exactly the text the model reads, and a quoted path
 * names the file: a path with a hidden character is not quoted at all, since
 * a cleaned one would name no file.
 */
export function quotablePath(path: string): boolean {
  if (path === "" || path.length > QUOTED_PATH_MAX) return false;
  return quoteMarks([...path]).every(Boolean);
}

/**
 * A path as one bounded line of a toast, for the eye: each character a quoted
 * path may not hold as it is a space (a backtick, which the reader sees,
 * stays), so a hidden character never shows as nothing; a joiner or a selector
 * where it belongs stays. A longer path is cut between two characters, never
 * inside one, and ends in "…".
 */
export function promptPath(path: string): string {
  const chars = [...path];
  const marks = quoteMarks(chars);
  const shown = chars.map((c, i) => (marks[i] || c === "`" ? c : " "));
  return shown.length > PATH_MAX ? `${shown.slice(0, PATH_MAX - 1).join("")}…` : shown.join("");
}

/**
 * The error as one line without a word of the parser's message, which
 * quotes the file: only the line and column it names survive, as numbers.
 */
export function errorSummary(message: string): string {
  const line = /\bline\b\D{0,3}(\d{1,9})/i.exec(message)?.[1];
  const column = /\bcol(?:umn)?\b\D{0,3}(\d{1,9})/i.exec(message)?.[1];
  if (line && column) return `the modeler could not read it near line ${line}, column ${column}`;
  if (line) return `the modeler could not read it near line ${line}`;
  return "the modeler could not read it";
}

/**
 * "Ask the assistant to fix it" on either server: `text` (localAskText,
 * liveHostAskText) as one user message, then the toast that says where the
 * request is (askToast). Resolves once the toast is shown.
 */
export async function sendAsk(app: App, text: string, local: boolean, toast: (t: ToastSpec) => void): Promise<void> {
  let outcome: AskOutcome;
  try {
    const result = await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
    outcome = result.isError ? "not-taken" : "in-chat";
  } catch {
    outcome = "no-answer";
  }
  toast(askToast(outcome, local));
}

/** "Ask the assistant" in local mode: the path, the sanitized error, and the
 *  designIQ tools that show what is wrong without the file's text. The path
 *  goes between backticks, as in the reports the model hears, since quotablePath
 *  refuses the backtick and so nothing in a name ends the quote (a double quote may
 *  stand in one). A path a message may not quote as it is, or none, is not
 *  written at all: the text says so and that list_models finds it. */
export function localAskText(noun: string, path: string | undefined, error: string): string {
  const tools = "for its findings and get_outline for its structure. Do not read or print the file itself.";
  if (path === undefined || !quotablePath(path)) {
    return (
      `The ${noun} in the designIQ modeler widget could not be displayed: ${errorSummary(error)}. ` +
      `Its exact path cannot be quoted here; list_models finds it. Use the designIQ tools validate ${tools}`
    );
  }
  return (
    `The ${noun} \`${path}\` could not be displayed in the designIQ modeler widget: ${errorSummary(error)}. ` +
    `Use the designIQ tools validate (path \`${path}\`) ${tools}`
  );
}

/** the model a Live Host widget names in "Ask the assistant": the document it read, else its tool input */
export interface AskTarget {
  repo?: string;
  path?: string;
  id?: string;
}

/** "Ask the assistant" on the Live Host, by the rules of localAskText: the
 *  path between backticks by quotablePath, with the repository beside it (an
 *  input that names the model by its id alone: the id, by the same rule), or
 *  no path; the error as errorSummary's one line, never the parser's message,
 *  which quotes the file. The Live Host's model may read and save the file, so
 *  the text asks it to fix the file and names the tools that read and check
 *  it. */
export function liveHostAskText(noun: string, model: AskTarget, error: string): string {
  const repo = model.repo ?? "this repository";
  const fix =
    "Please fix the file so it opens again: get_model_content reads it and validate_model names what is wrong.";
  const failed = `could not be displayed in the designIQ modeler widget: ${errorSummary(error)}.`;
  if (model.path !== undefined && quotablePath(model.path)) {
    return `The ${noun} \`${model.path}\` in ${repo} ${failed} ${fix}`;
  }
  if (model.path === undefined && model.id !== undefined && quotablePath(model.id)) {
    return `The ${noun} with the id \`${model.id}\` in ${repo} ${failed} ${fix}`;
  }
  return `The ${noun} in ${repo} ${failed} Its exact path cannot be quoted here; list_models finds it. ${fix}`;
}
