/**
 * "Release → PR" dialog — pick exactly the changed files to ship. The
 * workspace is SHARED per repo, so the pool (GET /changes) may contain
 * colleagues' in-progress edits: nothing beyond `preselect` is checked by
 * default, and files somebody currently has open carry a warning badge. A
 * MOVED or RENAMED model (#182, #208) is a delete + add pair that ships
 * whole, so it is selected whole too (moveUnits — the same rule the server
 * applies). A rename rewrote the links of its callers; shipping it without
 * them would leave those links pointing nowhere on the default branch, so
 * the dialog names them and offers to add them. A file
 * in CONFLICT (#185: changed on the default branch while the workspace held
 * unreleased edits of it) cannot be picked — releasing it would silently
 * revert that change — until it is resolved right here: keep this version
 * (the release then deliberately replaces main's) or take main's (discards
 * the file's edits, confirmed first).
 * A changed model the platform validator finds problems in carries them as a
 * badge (review M20: edits in the editor are never gated): the dialog warns,
 * it never refuses, and the pull request lists the same findings.
 * A pool that failed to load says why, with Try again, never "No changes"
 * (review M70), and so does one that failed to load again: the pool the
 * cache kept from before stays in view under the reason, an empty one does
 * not, and nothing is released from it until it loads. A release the Live
 * Host refused is worded by its code, the files it names listed (review
 * L86); on a host without a git connection the dialog says up front that it
 * opens no pull request (review L95).
 * Mounted on open, so state resets by unmounting (create-dialog convention).
 */
import { moveUnits } from "@designiq/contracts/live-host";
import { Badge } from "@designiq/ui-kit/components/badge";
import { Button } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { Link2, TriangleAlert } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { dialogPanel, fieldClass, ModalDialog } from "@/components/dialog-shell";
import { LoadErrorCard } from "@/components/load-error";
import { problemCounts } from "@/components/problems-indicator";
import { ApiError, type ChangedFileWire } from "@/lib/api";
import { loadErrorText } from "@/lib/load-error";
import { useChanges, useConfig, useReferences, useReleaseFiles, useRepos, useResolveConflict } from "@/lib/queries";

const fileName = (path: string): string => path.split("/").pop() ?? path;

/** a rename (not a plain move): the file name changed along the way */
const isRename = (file: ChangedFileWire): boolean =>
  file.renamedFrom !== undefined && fileName(file.renamedFrom) !== fileName(file.path);

/** `renamedAway`: this deleted file is the old name of a renamed one */
function statusBadge(file: ChangedFileWire, moved: boolean, renamedAway = false) {
  if (isRename(file)) return <Badge variant="secondary">renamed</Badge>;
  if (renamedAway) return <Badge variant="secondary">old name</Badge>;
  if (moved) return <Badge variant="secondary">{file.status === "deleted" ? "moved away" : "moved here"}</Badge>;
  if (file.status === "deleted") return <Badge variant="destructive">deleted</Badge>;
  if (file.status === "added") return <Badge variant="success">new</Badge>;
  return <Badge variant="outline">modified</Badge>;
}

/** what the validator finds in a changed model: the counts, the findings in the title */
function problemsBadge(file: ChangedFileWire) {
  const problems = file.problems;
  if (!problems || problems.errors + problems.warnings === 0) return null;
  const listed = problems.findings.map((f) => `${f.severity === "ERROR" ? "Error" : "Warning"}: ${f.message}`);
  const more = problems.errors + problems.warnings - problems.findings.length;
  return (
    <Badge
      variant={problems.errors > 0 ? "destructive" : "warning"}
      title={[...listed, ...(more > 0 ? [`and ${more} more`] : [])].join("\n")}
    >
      {problemCounts(problems)}
    </Badge>
  );
}

export function ReleaseDialog({
  repo,
  preselect = [],
  onClose,
}: {
  repo: string;
  /** repo-relative paths to check initially (e.g. the file open in the editor) */
  preselect?: string[];
  onClose: () => void;
}) {
  const changes = useChanges(repo, true);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(preselect));
  const [title, setTitle] = useState("");
  const release = useReleaseFiles(repo);
  const resolve = useResolveConflict(repo);
  // the conflict row whose "take main's version" awaits its confirmation
  const [discarding, setDiscarding] = useState<string | null>(null);
  const repos = useRepos();
  const branch = repos.data?.find((r) => r.fullName === repo)?.defaultBranch ?? "main";
  // a host without a git connection opens no pull request: said before a file is picked
  const releases = useConfig().data?.releases !== false;

  const titleId = useId();
  // no close while the release runs — an unmounted dialog would drop the
  // mutation's onSuccess (toast + refetch), same as the create dialogs
  const close = () => {
    if (!release.isPending) onClose();
  };

  const pool = useMemo(() => changes.data ?? [], [changes.data]);
  // the pool shown may be the one an earlier load left in the cache: when
  // loading it again failed, it is not offered as the current one
  const loadFailed = changes.isError;
  const retryChanges = () => void changes.refetch();
  const units = useMemo(() => moveUnits(pool), [pool]);
  const oldNames = new Set(pool.filter(isRename).map((c) => c.renamedFrom));
  const unitOf = (path: string) => units.get(path) ?? [path];
  // a move counts as selected when either half is (a preselected moved file
  // brings its other half along)
  const isSelected = (path: string) => unitOf(path).some((p) => selected.has(p));
  // only files that are actually in the pool count — a preselected path that
  // is not dirty (or healed meanwhile) silently drops out, and so does one in
  // conflict (the server would refuse it)
  const files = pool.filter((c) => !c.conflict && isSelected(c.path)).map((c) => c.path);

  // a selected RENAME whose callers (their links now name the new id) stay
  // behind: on the default branch those links would point nowhere
  const renamed = pool.filter((c) => isRename(c) && isSelected(c.path)).map((c) => c.path);
  const references = useReferences(repo, renamed, renamed.length > 0);
  const changed = new Set(pool.filter((c) => !c.conflict).map((c) => c.path));
  const callersLeft = [
    ...new Set(
      (references.data ?? [])
        .flatMap((r) => r.referencedBy.map((by) => by.path))
        .filter((path) => changed.has(path) && !isSelected(path)),
    ),
  ];
  const addCallers = () => setSelected((prev) => new Set([...prev, ...callersLeft]));
  // the selected models the validator finds errors in: said, never refused
  const withErrors = pool.filter((c) => files.includes(c.path) && (c.problems?.errors ?? 0) > 0);

  const toggle = (path: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      const unit = unitOf(path);
      const on = unit.some((p) => next.has(p));
      for (const p of unit) {
        if (on) next.delete(p);
        else next.add(p);
      }
      return next;
    });

  // the PR toast is HOOK-level in useReleaseFiles (it must survive an unmount
  // mid-release) — this callback only closes the dialog
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0 || release.isPending || loadFailed) return;
    release.mutate({ files, ...(title.trim() ? { title: title.trim() } : {}) }, { onSuccess: () => onClose() });
  };

  return (
    <ModalDialog labelledBy={titleId} onDismiss={close}>
      <form className={cn(dialogPanel, "flex max-h-[85vh] max-w-lg flex-col")} onSubmit={submit}>
        <h2 id={titleId} className="text-base font-semibold">
          Release → PR
        </h2>
        <p className="text-muted-foreground mt-1.5 text-xs">
          Ship exactly the files you pick as one pull request. The workspace is shared — files marked{" "}
          <Badge variant="warning">active</Badge> are open in a live session and may be mid-edit.
        </p>

        {!releases && (
          <p role="status" className="bg-muted mt-3 rounded-md px-3 py-2 text-sm">
            Releases are off on this Live Host: it has no git connection (a GitHub App or a GitLab) to open pull
            requests with. The changes below stay in the shared workspace; ask your administrator to connect one.
          </p>
        )}

        {loadFailed && pool.length > 0 && (
          <LoadErrorCard
            compact
            className="mt-3"
            text={{
              title: "The changes could not be loaded again",
              ...(changes.error.message ? { reason: changes.error.message } : {}),
              hint: "The list below is what was loaded last and may be out of date. Release waits until it loads.",
            }}
            onRetry={retryChanges}
            retrying={changes.isFetching}
          />
        )}

        {changes.isLoading ? (
          <p className="text-muted-foreground mt-4 text-sm">Loading changes…</p>
        ) : loadFailed && pool.length === 0 ? (
          // a pool that failed to load is no empty pool, nor is an empty one
          // from before that failed to load again
          <LoadErrorCard
            className="mt-4"
            text={loadErrorText(changes.error, { what: "The changes", repo })}
            onRetry={retryChanges}
            retrying={changes.isFetching}
          />
        ) : pool.length === 0 ? (
          <p className="text-muted-foreground mt-4 text-sm">
            No changes to release — the workspace matches the default branch.
          </p>
        ) : (
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-md border">
            {pool.map((c) =>
              c.conflict ? (
                <ConflictRow
                  key={c.path}
                  file={c}
                  badge={statusBadge(c, units.has(c.path), oldNames.has(c.path))}
                  branch={branch}
                  confirming={discarding === c.path}
                  pending={resolve.isPending}
                  onKeep={() => resolve.mutate({ path: c.path, keep: "workspace" })}
                  onDiscard={() => setDiscarding(c.path)}
                  onConfirm={() =>
                    resolve.mutate({ path: c.path, keep: "main" }, { onSettled: () => setDiscarding(null) })
                  }
                  onCancel={() => setDiscarding(null)}
                />
              ) : (
                <label
                  key={c.path}
                  className="hover:bg-accent flex cursor-pointer items-center gap-2.5 border-b px-3 py-2 text-sm last:border-b-0"
                >
                  <input
                    type="checkbox"
                    className="accent-primary size-4 shrink-0"
                    checked={isSelected(c.path)}
                    onChange={() => toggle(c.path)}
                  />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs" title={c.path}>
                    {c.path}
                  </span>
                  {statusBadge(c, units.has(c.path), oldNames.has(c.path))}
                  {problemsBadge(c)}
                  {c.liveSessions > 0 && <Badge variant="warning">{c.liveSessions} active</Badge>}
                </label>
              ),
            )}
          </div>
        )}

        {withErrors.length > 0 && (
          <div className="mt-3 flex items-start gap-2 text-xs" role="status">
            <TriangleAlert className="text-warning mt-px size-3.5 shrink-0" />
            <p className="min-w-0 flex-1">
              The validator finds errors in{" "}
              <span className="font-mono">{withErrors.map((c) => fileName(c.path)).join(", ")}</span>. Edits in the
              editor are saved without this check: you can release anyway, and the pull request lists the findings for
              the review.
            </p>
          </div>
        )}

        {callersLeft.length > 0 && (
          <div className="mt-3 flex items-start gap-2 text-xs" role="status">
            <Link2 className="text-warning mt-px size-3.5 shrink-0" />
            <p className="min-w-0 flex-1">
              <span className="font-mono">{callersLeft.map(fileName).join(", ")}</span>{" "}
              {callersLeft.length === 1 ? "links" : "link"} to the renamed model under its new name — release{" "}
              {callersLeft.length === 1 ? "it" : "them"} too, or the link points nowhere on {branch}.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 px-2.5 text-xs"
              onClick={addCallers}
            >
              Add to release
            </Button>
          </div>
        )}

        {pool.length > 0 && (
          <>
            <label className="mt-3 block text-xs font-medium" htmlFor="release-title">
              Title <span className="text-muted-foreground font-normal">(optional — becomes the PR title)</span>
            </label>
            <input
              id="release-title"
              className={fieldClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q3 credit policy update"
            />
          </>
        )}

        {release.error && <ReleaseRefusal error={release.error} branch={branch} />}
        {resolve.error && (
          <p role="alert" className="text-destructive mt-3 text-sm">
            {resolve.error.message}
          </p>
        )}
        <div className="mt-6 flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={release.isPending}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!releases || release.isPending || loadFailed || files.length === 0}>
            {release.isPending ? "Creating PR…" : `Release ${files.length} file${files.length === 1 ? "" : "s"} → PR`}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}

/** the files a refusal names (`details.files`), where the Live Host sent them */
const refusedFiles = (error: Error): string[] => {
  const files = error instanceof ApiError ? error.details?.files : undefined;
  return Array.isArray(files) ? files.filter((f): f is string => typeof f === "string") : [];
};

/**
 * A release the Live Host refused (review L86): its two gates against a silent
 * revert are worded here by their code, the files listed one per line; any
 * other refusal shows the host's own sentence.
 */
export function ReleaseRefusal({ error, branch }: { error: Error; branch: string }) {
  const code = error instanceof ApiError ? error.code : undefined;
  const files = refusedFiles(error);
  const lead =
    code === "release/conflict"
      ? `${files.length === 1 ? "This file" : "These files"} changed on ${branch} while this workspace held ` +
        "unreleased edits of them. Releasing them now would silently revert those changes: resolve each conflict " +
        "in the list above first, then release again."
      : code === "release/upstream-changed"
        ? `${files.length === 1 ? "This file" : "These files"} changed on ${branch} since this workspace last ` +
          "caught up. Releasing them now would silently revert those changes. The workspace takes them in on its " +
          "own once none of them is open in an editor; release again then."
        : undefined;
  return (
    <div role="alert" className="text-destructive mt-3 text-sm">
      <p>{lead ?? error.message}</p>
      {lead && files.length > 0 && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5 font-mono text-xs" aria-label="Files">
          {files.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** a pool row in conflict: not selectable, resolvable in place */
function ConflictRow({
  file,
  badge,
  branch,
  confirming,
  pending,
  onKeep,
  onDiscard,
  onConfirm,
  onCancel,
}: {
  file: ChangedFileWire;
  badge: React.ReactNode;
  branch: string;
  confirming: boolean;
  pending: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const action = "h-7 px-2.5 text-xs";
  return (
    <div className="border-b px-3 py-2 text-sm last:border-b-0">
      <div className="flex items-center gap-2.5">
        <input
          type="checkbox"
          className="size-4 shrink-0"
          checked={false}
          disabled
          aria-label={`${file.path} cannot be released until the conflict is resolved`}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={file.path}>
          {file.path}
        </span>
        {badge}
        {problemsBadge(file)}
        <Badge variant="destructive">conflict</Badge>
        {file.liveSessions > 0 && <Badge variant="warning">{file.liveSessions} active</Badge>}
      </div>
      <div className="text-muted-foreground mt-1.5 pl-6.5 text-xs">
        {confirming ? (
          <>
            <p>Discard this workspace's edits to the file and use the version on {branch}?</p>
            <div className="mt-1.5 flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className={action}
                onClick={onConfirm}
                disabled={pending}
              >
                {pending ? "Discarding…" : "Discard edits"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={action}
                onClick={onCancel}
                disabled={pending}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <p>
              Changed on {branch} while this workspace had unreleased edits — releasing it now would revert that change.
            </p>
            <div className="mt-1.5 flex gap-2">
              <Button type="button" variant="outline" size="sm" className={action} onClick={onKeep} disabled={pending}>
                Keep this version
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={action}
                onClick={onDiscard}
                disabled={pending || file.liveSessions > 0}
                title={file.liveSessions > 0 ? "Open in a live session — close it first" : undefined}
              >
                Use {branch}'s version
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
