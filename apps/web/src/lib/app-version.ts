/**
 * Which build of the web app this tab runs, and whether the Live Host now
 * serves another one (review M67, L56).
 *
 * A deploy replaces every hashed file of the app. A tab opened before it keeps
 * running its own build: it reconnects, edits on, and only learns of the new
 * one when a chunk it has not loaded yet (another notation's editor, a panel,
 * the history diff) is no longer there. So the tab asks the host which build it
 * serves (GET /api/version, the entry script its page loads) when it starts,
 * when it comes back into view or online, every few minutes meanwhile, and at
 * once when a chunk failed to load, and compares it with the entry of the page
 * it runs itself. Another one: the tab offers a reload (lib/new-version.ts).
 *
 * Pure: no React, no window of its own (test/app-version.test.ts).
 */
import type { VersionWire } from "@designiq/contracts/live-host";

import type { UnconfirmedChanges } from "./unconfirmed-changes.ts";

/** how often a tab in view asks while nothing else made it ask */
export const VERSION_POLL_MS = 5 * 60_000;

/**
 * The build of the page this tab runs: the `src` of its entry script, as the
 * page names it (`/assets/index-<hash>.js`), the very attribute the host reads
 * from the page it serves (apps/live-host/src/http/static.ts entryScript).
 */
export function ownBuild(doc: Pick<Document, "querySelector">): string | undefined {
  return doc.querySelector('script[type="module"][src]')?.getAttribute("src") ?? undefined;
}

/**
 * Whether `error` is a chunk of the app that could not load: the dynamic
 * import of a module that is gone (a deploy since this tab opened) or did not
 * arrive (the network), or a stylesheet Vite preloads with one. The browsers
 * word it differently; none of them gives it a type of its own.
 */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return [
    "Failed to fetch dynamically imported module", // Chromium
    "error loading dynamically imported module", // Firefox
    "Importing a module script failed", // Safari
    "Unable to preload CSS", // Vite's preload of a chunk's stylesheet
  ].some((words) => message.includes(words));
}

/** what the watch needs of the page it runs in */
export interface VersionWatchHost {
  /** the page, told when it comes back into view */
  document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  /** the window, told when it gets the focus back or goes online */
  window: Pick<Window, "addEventListener" | "removeEventListener">;
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface VersionWatch {
  /** ask now (a chunk failed to load); resolves to whether another build was found */
  check(): Promise<boolean>;
  /** stop asking */
  stop(): void;
}

/**
 * Ask the host which build it serves whenever that may have changed, and call
 * `onOther` once with the first build that is not `own`. A failed ask (the
 * host restarting, offline) says nothing: the next one asks again.
 */
export function watchVersion(opts: {
  own: string;
  fetchVersion: () => Promise<VersionWire>;
  onOther: (build: string) => void;
  host: VersionWatchHost;
  pollMs?: number;
}): VersionWatch {
  const { own, fetchVersion, onOther, host } = opts;
  let found: string | undefined;
  let stopped = false;
  let asking: Promise<boolean> | undefined;
  const check = (): Promise<boolean> => {
    if (found !== undefined) return Promise.resolve(true);
    if (stopped) return Promise.resolve(false);
    // asks that meet (focus and visibility arrive together) share one request
    asking ??= fetchVersion()
      .then(({ web }) => {
        if (stopped || found !== undefined || web === null || web === own) return found !== undefined;
        found = web;
        stop();
        onOther(web);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        asking = undefined;
      });
    return asking;
  };
  const inView = (): void => {
    if (host.document.visibilityState === "visible") void check();
  };
  const ask = (): void => void check();
  host.document.addEventListener("visibilitychange", inView);
  host.window.addEventListener("focus", ask);
  host.window.addEventListener("online", ask);
  const timer = host.setInterval(inView, opts.pollMs ?? VERSION_POLL_MS);
  function stop(): void {
    if (stopped) return;
    stopped = true;
    host.document.removeEventListener("visibilitychange", inView);
    host.window.removeEventListener("focus", ask);
    host.window.removeEventListener("online", ask);
    host.clearInterval(timer);
  }
  void check();
  return { check, stop };
}

/** how long a reload waits for changes on their way to the Live Host */
export const RELOAD_WAIT_MS = 5000;

/**
 * Reload the page for the build the host serves, once the mounted editors'
 * changes on their way reached the Live Host (lib/unconfirmed-changes). What
 * only this tab holds (the socket is down) is no reason to wait: the reload
 * goes ahead and the browser asks first (guardUnload), as on any reload.
 */
export async function reloadWhenSaved(deps: {
  changes: Pick<UnconfirmedChanges, "state" | "unconfirmedAfter">;
  /** says the reload waits for the changes */
  waiting(): void;
  reload(): void;
  waitMs?: number;
}): Promise<void> {
  if (deps.changes.state() === "sending") {
    deps.waiting();
    await deps.changes.unconfirmedAfter(deps.waitMs ?? RELOAD_WAIT_MS);
  }
  deps.reload();
}
