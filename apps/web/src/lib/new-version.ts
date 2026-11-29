/**
 * The page's side of lib/app-version.ts: the one notice that offers the reload
 * (review M67, L56). It shows when the Live Host serves another build than
 * this tab runs, and when a chunk of the app could not load (an editor, a
 * panel, the diagram diff), worded by whether the host serves another build
 * now. One notice, whoever asks: a second ask rewords it. Its Reload waits for
 * the changes on their way to the Live Host first (reloadWhenSaved).
 */
import { api } from "@designiq/api-client";
import type { VersionWire } from "@designiq/contracts/live-host";
import { toast } from "sonner";

import { ownBuild, reloadWhenSaved, type VersionWatch, watchVersion } from "@/lib/app-version";
import { editorChanges } from "@/lib/unconfirmed-changes";

const NOTICE = "designiq-new-version";

/** how long the page waits to learn that the person stayed (the browser asked) */
const STAYED_MS = 2000;

let watch: VersionWatch | undefined;
/** the notice as last offered: it comes back when the person chose to stay */
let offered: (() => void) | undefined;

const reload = (): void => {
  void reloadWhenSaved({
    changes: editorChanges,
    waiting: () =>
      toast.loading("Reloading once your changes are saved", {
        id: NOTICE,
        description: undefined,
        action: undefined,
        duration: Infinity,
      }),
    reload: () => {
      window.location.reload();
      // the browser asked about changes only this tab holds, and the person
      // stayed: the page is still here, and so is the offer
      window.setTimeout(() => offered?.(), STAYED_MS);
    },
  });
};

function offer(title: string, description: string, tone: "info" | "warning"): void {
  offered = () =>
    toast[tone](title, {
      id: NOTICE,
      description,
      duration: Infinity,
      action: { label: "Reload", onClick: reload },
    });
  offered();
}

const updated = (): void =>
  offer("A new version of designIQ is available", "Reload to use it. Your changes are saved first.", "info");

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
        `${part} is not in this tab's version. Reload to use the new one. ${meanwhile}`.trim(),
        "warning",
      );
    } else {
      offer(`${part} could not load`, `Check your connection and reload the page. ${meanwhile}`.trim(), "warning");
    }
  })();
}
