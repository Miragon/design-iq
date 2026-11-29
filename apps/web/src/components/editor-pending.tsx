/**
 * The editor routes' pending view (router.tsx). The editor comes with its own
 * chunk, fetched when a link to an editor is followed (or hovered); until it
 * is there the router kept the page the person left, unchanged, so a click or
 * an Enter on a slow line seemed to do nothing for seconds. Past EDITOR_PENDING_MS
 * the page shows this instead: the same spinner the editor shows while it
 * loads its model, so the two read as one wait.
 */
import { Loader2 } from "lucide-react";

/** how long a navigation to an editor may wait for its chunk before the page says it is loading */
export const EDITOR_PENDING_MS = 200;
/** once shown, how long the pending view stays at least: no flash before the editor */
export const EDITOR_PENDING_MIN_MS = 300;

export function EditorPending() {
  return (
    <div role="status" aria-busy="true" className="flex items-center justify-center py-24">
      <Loader2 className="text-muted-foreground size-6 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <span className="sr-only">Opening the editor</span>
    </div>
  );
}
