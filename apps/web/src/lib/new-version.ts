/**
 * The page's side of lib/app-version.ts: the one notice that offers the reload
 * (review M67, L56). It shows when the Live Host serves another build than
 * this tab runs, and when a chunk of the app could not load (an editor, a
 * panel, the diagram diff), worded by whether the host serves another build
 * now. One notice, whoever asks: a second ask rewords it.
 *
 * Its Reload (reloadApp, also the diagram diff's own) waits until the changes
 * the editors hold reached the Live Host, those held while the socket is down
 * too, whose reconnect it hurries (reloadWhenSaved). Right after a deploy that
 * is the usual case: the host answers the version check while the editor
 * still reconnects. What cannot get there in time is the person's call:
 * ReloadGuard (components/reload-guard.tsx) asks with the app's own dialog,
 * Stay or Reload anyway. The notice says whether the reload has changes to
 * wait for, and follows them while it shows.
 */
import { api } from "@designiq/api-client";
import type { VersionWire } from "@designiq/contracts/live-host";
import { toast } from "sonner";

import { ownBuild, RELOAD_WAIT_MS, reloadWhenSaved, type VersionWatch, watchVersion } from "@/lib/app-version";
import { editorChanges } from "@/lib/unconfirmed-changes";

const NOTICE = "designiq-new-version";

/** how long the page waits to learn that the person stayed (the browser asked) */
const STAYED_MS = 2000;

/** the page's way to reload, and how long a reload waits for the changes (a test
 *  stands in for both: jsdom reloads nothing, and a test waits no 20 s) */
export const reloading = {
  reload: (): void => window.location.reload(),
  waitMs: RELOAD_WAIT_MS,
};

let watch: VersionWatch | undefined;
/** the notice as last offered: it comes back when the person chose to stay */
let offered: (() => void) | undefined;
/** the offer showing now: its description as shown, and as it would read now. None
 *  while the reload waits, after the person dismissed it, and before the first */
let showing: { shown: string; now: () => string } | undefined;

/** the reload's question (ReloadGuard): the answer it waits for, while it is asked */
let asking: ((reload: boolean) => void) | undefined;
const askingListeners = new Set<() => void>();
const ask = (answer: ((reload: boolean) => void) | undefined): void => {
  asking = answer;
  for (const listener of [...askingListeners]) listener();
};

/** the reload's question for ReloadGuard: changes still not saved when the wait was over */
export const reloadQuestion = {
  subscribe(listener: () => void): () => void {
    askingListeners.add(listener);
    return () => void askingListeners.delete(listener);
  },
  /** the answer it waits for (true: reload anyway); undefined while nothing is asked */
  current: (): ((reload: boolean) => void) | undefined => asking,
};

let reloadingNow: Promise<boolean> | undefined;

/**
 * Reload for the build the host serves, once the changes the editors hold
 * reached the Live Host, asking first about what cannot get there. Resolves
 * to whether the page reloads; a second call meanwhile joins the first.
 */
export function reloadApp(): Promise<boolean> {
  reloadingNow ??= reloadWhenSaved({
    changes: editorChanges,
    waiting: () => {
      showing = undefined;
      toast.loading("Reloading once your changes are saved", {
        id: NOTICE,
        description: undefined,
        action: undefined,
        duration: Infinity,
      });
    },
    confirm: () =>
      new Promise<boolean>((resolve) =>
        ask((reload) => {
          ask(undefined);
          resolve(reload);
        }),
      ),
    reload: () => {
      reloading.reload();
      // the browser asked about changes only this tab holds, and the person
      // stayed: the page is still here, and so is the offer
      window.setTimeout(() => offered?.(), STAYED_MS);
    },
    waitMs: reloading.waitMs,
  })
    .then((reloaded) => {
      // Stay: the offer comes back in the wait's place
      if (!reloaded) (offered ?? (() => toast.dismiss(NOTICE)))();
      return reloaded;
    })
    .finally(() => {
      reloadingNow = undefined;
    });
  return reloadingNow;
}

function offer(title: string, description: () => string, tone: "info" | "warning"): void {
  offered = () => {
    const shown = description();
    showing = { shown, now: description };
    toast[tone](title, {
      id: NOTICE,
      description: shown,
      duration: Infinity,
      action: {
        label: "Reload",
        onClick: (event) => {
          // sonner takes a toast away once its action ran: this one turns into the
          // wait for the changes, and comes back when the person stays
          event.preventDefault();
          void reloadApp();
        },
      },
      onDismiss: () => {
        showing = undefined;
      },
    });
  };
  offered();
}

/** what the reload does about the changes the editors hold, as the notice says it */
const updatedText = (): string =>
  editorChanges.state() === "held"
    ? "Reload to use it. Some of your changes have not reached the Live Host yet: the reload waits for them."
    : "Reload to use it. Your changes are saved first.";

const updated = (): void => offer("A new version of designIQ is available", updatedText, "info");

/** watch for another build of the app (main.tsx, in a production build) */
export function startVersionWatch(): void {
  const own = ownBuild(document);
  if (own === undefined || watch) return;
  watch = watchVersion({
    own,
    fetchVersion: () => api<VersionWire>("/api/version"),
    onOther: updated,
    host: {
      document,
      window,
      setInterval: (run, ms) => window.setInterval(run, ms),
      clearInterval: (handle) => window.clearInterval(handle as number),
    },
  });
  // a chunk Vite loads failed (a lazy route, an engine, a panel): ask now, the
  // part that asked for it says what is missing (chunkFailed)
  window.addEventListener("vite:preloadError", () => void watch?.check());
  // the offer says whether the reload has changes to wait for: it follows them
  // (a socket back up, a socket gone down) while it shows
  editorChanges.subscribe(() => {
    if (showing && showing.now() !== showing.shown) offered?.();
  });
}

/**
 * A part of the app could not load its chunk (`isChunkLoadError`): say so,
 * with the reload that brings it. `part` names it ("The Wardley Map editor"),
 * `meanwhile` what works without it.
 */
export function chunkFailed(part: string, meanwhile = ""): void {
  void (async () => {
    const other = (await watch?.check()) ?? false;
    if (other) {
      offer(
        "designIQ was updated since this tab opened",
        () => `${part} is not in this tab's version. Reload to use the new one. ${meanwhile}`.trim(),
        "warning",
      );
    } else {
      offer(
        `${part} could not load`,
        () => `Check your connection and reload the page. ${meanwhile}`.trim(),
        "warning",
      );
    }
  })();
}
