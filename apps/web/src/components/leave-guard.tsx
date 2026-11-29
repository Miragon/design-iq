/**
 * Leaving an editor inside the app (a breadcrumb, another model, a board's
 * "open model", Back) unmounts it, and its live session with it: what the
 * Live Host has not confirmed is gone, although the tab stays open. The router
 * blocker asks first while a mounted editor holds such changes
 * (lib/unconfirmed-changes.ts): at once for changes only this tab has (the
 * connection is down, the room refused), after a short wait for changes on
 * their way over a live connection, which the host usually confirms before
 * the wait is over. A navigation that keeps the editor (its own ?element, a
 * #section) is never asked about.
 *
 * The question is a modal dialog of the editor's dialogs (ModalDialog,
 * components/dialog-shell.tsx) with the ui-kit's buttons; it opens on Stay.
 * The header's Logout asks the same question (UnsavedChangesDialog).
 */
import { Button } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { useBlocker } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useId } from "react";

import { dialogPanel, ModalDialog } from "@/components/dialog-shell";
import { editorChanges, LEAVE_WAIT_MS } from "@/lib/unconfirmed-changes";

/** a navigation to another page (not the same one with another query or #section) while an editor holds changes */
const leavesUnconfirmed = ({ current, next }: { current: { pathname: string }; next: { pathname: string } }) =>
  current.pathname !== next.pathname && editorChanges.unconfirmedAfter(LEAVE_WAIT_MS);

export function LeaveGuard() {
  // the tab's own close and reload: lib/unconfirmed-changes guardUnload
  const blocker = useBlocker({ shouldBlockFn: leavesUnconfirmed, enableBeforeUnload: false, withResolver: true });
  if (blocker.status !== "blocked") return null;
  return (
    <UnsavedChangesDialog
      title="Leave with unsaved changes?"
      consequence="If you leave now, they may be lost."
      leave="Leave anyway"
      onStay={blocker.reset}
      onLeave={blocker.proceed}
    />
  );
}

/** the question before something drops changes the Live Host has not confirmed:
 *  leaving the editor (LeaveGuard), signing out (the header's Logout) */
export function UnsavedChangesDialog({
  title,
  consequence,
  leave,
  onStay,
  onLeave,
}: {
  title: string;
  /** what going on does to them */
  consequence: string;
  /** the destructive button's label */
  leave: string;
  onStay: () => void;
  onLeave: () => void;
}) {
  const titleId = useId();
  return (
    <ModalDialog labelledBy={titleId} onDismiss={onStay}>
      <div className={cn(dialogPanel, "max-w-md")}>
        <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold">
          <TriangleAlert className="text-warning size-4 shrink-0" aria-hidden="true" />
          {title}
        </h2>
        <p className="text-muted-foreground mt-1.5 text-sm">
          Some of your changes are not saved yet: they have not reached the Live Host, or it could not store them. They
          are kept while this page stays open. {consequence}
        </p>
        <div className="mt-6 flex justify-end gap-2">
          {/* going on destroys the changes: the dialog opens on Stay (guide §8) */}
          <Button type="button" variant="outline" size="sm" onClick={onStay} data-autofocus>
            Stay
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={onLeave}>
            {leave}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
