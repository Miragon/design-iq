/**
 * What the canvas tells the person about their undo across a peer's change
 * (review M71, @designiq/live-client SyncOptions.undo): an import of a peer's
 * change erases the modeler's own undo history, and the binding keeps the
 * person's earlier edits as one step the undo key takes back. The person is
 * told once, whose change it was and what the key does now; a quiet minute
 * later they are told again, never a toast per peer edit in a busy workshop.
 * An AI client's change is named after the agent (the binding names it); a
 * change nobody can be named for is said without a name.
 * An undo the text cannot take is said with its reason. DOM-free: the toasts
 * come in (sonner's `toast`), so node --test runs it.
 */
import type { UndoOptions } from "@designiq/live-client";

/** the toast calls the notices make (sonner's `toast`) */
export interface NoticeToasts {
  (title: string, options: { id: string; description: string; duration: number }): unknown;
  warning(title: string, options: { id: string; duration: number }): unknown;
}

/** a reset is said again only after this long without one */
export const RESET_QUIET_MS = 60_000;

/**
 * "Bea", "Bea and Carl", "Bea, Carl and Dora"; undefined when nobody can be
 * named (a client without a name, a writer that left): the notice then names
 * nobody rather than "a colleague", who may have been an AI client
 */
export function whoChanged(by: readonly string[]): string | undefined {
  if (by.length === 0) return undefined;
  if (by.length === 1) return by[0];
  return `${by.slice(0, -1).join(", ")} and ${by.at(-1)}`;
}

export function undoNotices(
  toasts: NoticeToasts,
  /** what the model is called ("process", "Wardley Map", "document") */
  noun: string,
  now: () => number = Date.now,
): Required<Pick<UndoOptions, "onReset" | "onRefused">> {
  let lastReset = -Infinity;
  return {
    onReset(by) {
      const at = now();
      const quiet = at - lastReset >= RESET_QUIET_MS;
      lastReset = at;
      if (!quiet) return;
      const who = whoChanged(by);
      toasts(who ? `${who} changed this ${noun}` : `This ${noun} was changed`, {
        id: "undo-history",
        description:
          "Undo takes back your edits from before that change in one step, where they did not change the same part.",
        duration: 8000,
      });
    },
    onRefused(message) {
      toasts.warning(message, { id: "undo-refused", duration: 8000 });
    },
  };
}
