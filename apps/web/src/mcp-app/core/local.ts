/**
 * designIQ local's rules for the widgets (ADR 0010, docs/local-designiq-design.md
 * "Widget changes"): the same seven widgets, served by a stdio server on the
 * folder the user has open instead of the Live Host. The boot payload says
 * which (WidgetBootWire.local); everything the flag changes is decided here or
 * in the modules it names, so the Live Host's path stays as it was.
 *
 *  - widgetPlan: no live upgrade and no Todos card (the local server has no
 *    mint_ws_ticket and no tracker), the change probe instead
 *    (core/change-probe.ts), the menu's Open… and New <noun>…
 *    (core/switch.ts, models-panel.ts), and the empty card over a model
 *    that holds create_model's starter alone (LifecycleDeps.emptyCard).
 *  - acceptToolInput: a local open tool takes {path, root?}; the root id the
 *    widget then names comes from the server (the first read, the open
 *    result's `_meta`: openedRepo), never from the model's arguments.
 *  - localAskText: "Ask the assistant" names the path, a one-line error
 *    without the parser's message and the tools that answer without file
 *    text, because the model must never read the file itself.
 *  - the state cards' copy (core/feedback.ts stateCopy, noInputStatus): no
 *    designIQ app and no connector to point to; the assistant opens the
 *    model again.
 *
 * DOM-free and alias-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetBootWire } from "@designiq/contracts/live-host";

import type { ModelInput, StateKind } from "./lifecycle.ts";

/** what the composition (core/widget.ts) mounts for this boot */
export interface WidgetPlan {
  /** attempt the live Yjs upgrade (mint_ws_ticket + tryLive) */
  live: boolean;
  /** the Todos card and its canvas badges */
  todos: boolean;
  /** poll model_version while visible and reload a clean canvas that changed */
  probe: boolean;
  /** the menu's Open… and New <noun>…, the tree and the name form (models-panel.ts) */
  models: boolean;
  /** the empty card (LifecycleDeps.emptyCard) */
  empty: boolean;
}

export function widgetPlan(boot: Pick<WidgetBootWire, "local">): WidgetPlan {
  const local = boot.local === true;
  return { live: !local, todos: !local, probe: local, models: local, empty: local };
}

/** the key of the open result's `_meta` that names the root id (designIQ local) */
export const OPEN_RESULT_REPO_META = "designiq/repo";

/** the root id an open result names in its `_meta`, if the host passed it on */
export function openedRepo(result: { _meta?: unknown; isError?: boolean } | undefined): string | undefined {
  if (!result || result.isError) return undefined;
  const meta = result._meta;
  if (meta === null || typeof meta !== "object") return undefined;
  const repo = (meta as Record<string, unknown>)[OPEN_RESULT_REPO_META];
  return typeof repo === "string" && repo !== "" ? repo : undefined;
}

/**
 * The reason designIQ local refused the open call (its result's text), when the
 * host passed the failed result on; undefined for an open that went through.
 */
export function refusedOpen(result: { isError?: boolean; content?: unknown } | undefined): string | undefined {
  if (!result?.isError) return undefined;
  const blocks = Array.isArray(result.content) ? (result.content as unknown[]) : [];
  const text = blocks
    .flatMap((b) => {
      const block = b as { type?: unknown; text?: unknown } | null;
      return block?.type === "text" && typeof block.text === "string" ? [block.text] : [];
    })
    .join("\n")
    .trim();
  return text || "The open call was refused.";
}

export type ToolInputVerdict = { input: ModelInput } | { status: string; card: StateKind };

/**
 * The tool input a widget opens with, or the dead end it shows instead. The
 * Live Host's open tools name the repository (its one required argument);
 * designIQ local's name a path and maybe the root, and the repository is the
 * server's to name: a `repo` or `id` the model added is dropped.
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
  if (typeof root === "string" && root !== "") input.root = root;
  return { input };
}

/** the longest path an assistant prompt repeats, in characters (code points) */
const PATH_MAX = 300;

/**
 * A path as one bounded line of a prompt or a toast: every control, format
 * (bidi overrides and isolates, zero-width characters), surrogate, private-use
 * or unassigned character and every line or paragraph separator a space, so
 * what the user reads or approves is what the model reads. A longer path is
 * cut between two characters, never inside one, and ends in "…".
 */
export function promptPath(path: string): string {
  const chars = [...path.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")];
  return chars.length > PATH_MAX ? `${chars.slice(0, PATH_MAX - 1).join("")}…` : chars.join("");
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

/** "Ask the assistant" in local mode: the path, the sanitized error, and the
 *  designIQ tools that show what is wrong without the file's text */
export function localAskText(noun: string, path: string, error: string): string {
  const where = promptPath(path);
  return (
    `The ${noun} ${where} could not be displayed in the designIQ modeler widget: ${errorSummary(error)}. ` +
    `Use the designIQ tools validate (path "${where}") for its findings and get_outline for its structure. ` +
    "Do not read or print the file itself."
  );
}
