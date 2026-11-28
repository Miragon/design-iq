/**
 * "Load latest from <default branch>" confirmation: shown whenever the reset
 * would discard anything, with every file it would overwrite or remove, as the
 * host reported it a moment ago (GET …/sync); the reset refuses a longer list
 * than this one. What it discards stays in the workspace's git under
 * refs/designiq/discarded/, where an administrator can bring a file back.
 * Mounted on open, so state resets by unmounting; the reset itself (mutation,
 * toast) is owned by the parent (routes/repo.tsx).
 */
import { Badge } from "@designiq/ui-kit/components/badge";
import { Button } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { useEffect } from "react";

import { dialogBackdrop, dialogPanel } from "@/components/dialog-shell";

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
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, pending]);

  return (
    <div className={dialogBackdrop} onClick={() => !pending && onClose()}>
      <div className={cn(dialogPanel, "max-w-md")} onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold">Load latest from {branch}?</h2>
        <p className="text-muted-foreground mt-2 text-sm">
          This resets the workspace to <code className="bg-muted rounded-sm px-1">{branch}</code> and{" "}
          <strong className="text-foreground">discards the unreleased changes</strong> in{" "}
          {discard.length === 1 ? "this file" : `these ${discard.length} files`}, everyone's:
        </p>
        <div className="mt-2 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
          {discard.map((path) => (
            <Badge key={path} variant="warning" className="max-w-full" title={path}>
              <span className="truncate">{path}</span>
            </Badge>
          ))}
        </div>
        <p className="text-muted-foreground mt-2 text-xs">
          Release them first if you want to keep them. The Live Host keeps a copy of what it discards in the
          workspace&apos;s git history, where your administrator can bring a file back.
        </p>
        {error && <p className="text-destructive mt-3 text-sm">{error.message}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={onConfirm} disabled={pending}>
            {pending ? "Loading…" : "Discard & load latest"}
          </Button>
        </div>
      </div>
    </div>
  );
}
