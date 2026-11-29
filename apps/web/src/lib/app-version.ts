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

/**
 * How long a reload waits for the changes the mounted editors hold to reach the
 * Live Host before it asks. Right after a deploy the tab is mostly still
 * reconnecting: the host answers the version check before the socket is back,
 * which the reload hurries (UnconfirmedChanges.reconnect); a reconnect, its
 * sign-in and the sync take a second or two, and a host that is still warming
 * up gets the provider's next attempts.
 */
export const RELOAD_WAIT_MS = 20_000;

/** whether nothing is unconfirmed any more within `withinMs`: true as soon as it is */
function savedWithin(changes: Pick<UnconfirmedChanges, "state" | "subscribe">, withinMs: number): Promise<boolean> {
  if (changes.state() === "none") return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (saved: boolean): void => {
      clearTimeout(timer);
      off();
      resolve(saved);
    };
    const off = changes.subscribe(() => {
      if (changes.state() === "none") finish(true);
    });
    const timer = setTimeout(() => finish(changes.state() === "none"), withinMs);
  });
}

/**
 * Reload the page for the build the host serves, once every change the
 * mounted editors hold reached the Live Host (lib/unconfirmed-changes): the
 * ones on their way, and the ones held while the socket is down, which is what
 * a tab has right after a deploy (the version check is plain HTTP and answers
 * before the socket is back). The reload hurries the reconnect meanwhile.
 * What is still not saved at the end is the person's call (`confirm`): Stay
 * keeps the page, Reload anyway drops the changes, and the browser does not ask
 * a second time. Resolves to whether the page reloads.
 */
export async function reloadWhenSaved(deps: {
  changes: Pick<UnconfirmedChanges, "state" | "subscribe" | "reconnect" | "abandon">;
  /** says the reload waits for the changes */
  waiting(): void;
  /** asks whether to reload with changes that are not saved: true reloads */
  confirm(): Promise<boolean>;
  reload(): void;
  waitMs?: number;
}): Promise<boolean> {
  if (deps.changes.state() !== "none") {
    deps.waiting();
    deps.changes.reconnect();
    if (!(await savedWithin(deps.changes, deps.waitMs ?? RELOAD_WAIT_MS))) {
      if (!(await deps.confirm())) return false;
      // the person chose to drop them: the browser's own question would be a second one
      deps.changes.abandon();
    }
  }
  deps.reload();
  return true;
}
