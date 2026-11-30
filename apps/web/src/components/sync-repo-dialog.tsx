/**
 * "Load latest from <default branch>" confirmation: shown whenever the reset
 * would discard anything, with every file it would overwrite or remove, as the
 * host reported it a moment ago (GET …/sync); the reset refuses a longer list
 * than this one. What it discards stays in the workspace's git under
 * refs/designiq/discarded/, where an administrator can bring a file back.
 *
 * A destructive DialogShell (the app's one modal dialog): it opens on Cancel,
 * and the red button acts only once the person ticked that they discard
 * these files, everyone's changes in them. Mounted on open, so state resets
 * by unmounting; the reset itself (mutation, toast) is owned by the parent
 * (routes/repo.tsx).
 */
import { Badge } from "@designiq/ui-kit/components/badge";
import { useId, useState } from "react";

import { DialogShell } from "@/components/dialog-shell";

export function SyncRepoDialog({
  branch,
  discard,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  /** the default branch the workspace is reset onto */
  branch: string;
  /** every repo-relative path the reset would overwrite or remove */
  discard: string[];
  pending: boolean;
  error: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const checkId = useId();
  // what the reset does is the dialog's description: it opens on Cancel, whose name says nothing of it
  const consequenceId = useId();
  const files = discard.length === 1 ? "this file" : `these ${discard.length} files`;

  return (
    <DialogShell
      title={`Load latest from ${branch}?`}
      destructive
      pending={pending}
      error={error}
      submitLabel="Discard & load latest"
      pendingLabel="Loading…"
      submitDisabled={!confirmed}
      describedBy={consequenceId}
      onClose={onClose}
      onSubmit={onConfirm}
    >
      <p id={consequenceId} className="text-muted-foreground mt-2 text-sm">
        This resets the workspace to <code className="bg-muted rounded-sm px-1">{branch}</code> and{" "}
        <strong className="text-foreground">discards the unreleased changes</strong> in {files}, everyone&apos;s:
      </p>
      <ul className="mt-2 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto" aria-label="Files whose changes are lost">
        {discard.map((path) => (
          <li key={path} className="max-w-full">
            <Badge variant="warning" className="max-w-full" title={path}>
              <span className="truncate">{path}</span>
            </Badge>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-2 text-xs">
        Release them first if you want to keep them. The Live Host keeps a copy of what it discards in the
        workspace&apos;s git history, where your administrator can bring a file back.
      </p>
      <label htmlFor={checkId} className="mt-3 flex items-start gap-2 text-sm">
        <input
          id={checkId}
          type="checkbox"
          className="accent-destructive mt-0.5 size-4 shrink-0"
          checked={confirmed}
          disabled={pending}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        <span>Discard the unreleased changes in {files}</span>
      </label>
    </DialogShell>
  );
}
