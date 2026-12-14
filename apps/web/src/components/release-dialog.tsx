/**
 * The release dialog: pick exactly the changed files to ship as one pull
 * request, or merge request on a GitLab (lib/git-host.ts words it). The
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
 * A file an open release ships already is "in review" with a link to its
 * request, and the dialog says that releasing it again opens a second one
 * with the same change; a decision whose test cases fail says how many
 * (acceptance). A conflict row shows what differs between main's version and
 * this workspace's, and says who has the file open; the person's own editor
 * does not hold back taking main's version: it opens main's version then.
 * Mounted on open, so state resets by unmounting (create-dialog convention).
 */
import { moveUnits } from "@designiq/contracts/live-host";
import { lineChanges } from "@designiq/live-client/text";
import { Badge, badgeVariants } from "@designiq/ui-kit/components/badge";
import { Button, focusRing } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { FlaskConical, GitPullRequest, Link2, TriangleAlert } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { dialogPanel, fieldClass, ModalDialog } from "@/components/dialog-shell";
import { LoadErrorCard } from "@/components/load-error";
import { problemCounts } from "@/components/problems-indicator";
import { ApiError, type ChangedFileWire } from "@/lib/api";
import type { RequestWords } from "@/lib/git-host";
import { loadErrorText } from "@/lib/load-error";
import {
  useChanges,
  useConfig,
  useConflictVersions,
  useReferences,
  useReleaseFiles,
  useRepos,
  useRequestWords,
  useResolveConflict,
} from "@/lib/queries";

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

/**
 * why the engine does not evaluate a decision (@designiq/decisions/feel-size): a text too long, a name too long, or
 * texts that together cost one scenario more FEEL than it evaluates. The wire says how many cases do not run, not
 * which of the three: the PR's Validation section and its Decision impact say which
 */
const NOT_RUN_WHY = "a FEEL text or a name in it is too long, or its FEEL costs one scenario too much";

/** a decision whose test cases fail: how many, said beside the file (acceptance: the dialog said nothing); or whose
 *  cases the engine does not run (NOT_RUN_WHY) */
function testsBadge(file: ChangedFileWire) {
  const tests = file.decisionTests;
  if (tests?.notRun) {
    const cases = tests.notRun === 1 ? "1 test case does" : `${tests.notRun} test cases do`;
    return (
      <Badge
        variant="destructive"
        title={`The decision's ${cases} not run: the engine does not evaluate the decision, as ${NOT_RUN_WHY}. Edits are saved without this check: you can release anyway.`}
      >
        <FlaskConical aria-hidden="true" />
        tests not run
      </Badge>
    );
  }
  if (!tests || tests.failed === 0) return null;
  return (
    <Badge
      variant="destructive"
      title={`${tests.failed} of the decision's ${tests.cases} test cases fail. Edits are saved without this check: you can release anyway.`}
    >
      <FlaskConical aria-hidden="true" />
      {tests.failed} {tests.failed === 1 ? "test" : "tests"} failing
    </Badge>
  );
}

/** a file an open release ships already: in review, a link to its request */
function reviewBadge(file: ChangedFileWire, words: RequestWords) {
  const review = file.inReview;
  if (!review) return null;
  return (
    <a
      href={review.url}
      target="_blank"
      rel="noreferrer"
      className={cn(badgeVariants({ variant: "outline" }), "text-link hover:underline", focusRing)}
      title={
        review.edited
          ? `Shipped in ${words.noun} ${words.ref(review.number)}, not merged yet. Edited since: those edits are in no release yet.`
          : `Shipped in ${words.noun} ${words.ref(review.number)}, not merged yet. Releasing it again opens a second ${words.noun} with the same change.`
      }
      onClick={(e) => e.stopPropagation()}
    >
      <GitPullRequest aria-hidden="true" />
      in review {words.ref(review.number)}
      {review.edited ? ", edited since" : ""}
    </a>
  );
}

export function ReleaseDialog({
  repo,
  preselect = [],
  onClose,
  onReplaced,
}: {
  repo: string;
  /** repo-relative paths to check initially (e.g. the file open in the editor) */
  preselect?: string[];
  onClose: () => void;
  /** a file took main's version over this person's own open editor of it: the editor opens it anew */
  onReplaced?: (path: string) => void;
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
  const words = useRequestWords(repo);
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
  // ... the decisions whose test cases fail, and the files an open release ships as they are
  const failingTests = pool.filter((c) => files.includes(c.path) && (c.decisionTests?.failed ?? 0) > 0);
  const unrunTests = pool.filter((c) => files.includes(c.path) && (c.decisionTests?.notRun ?? 0) > 0);
  const shippedAlready = pool.filter((c) => files.includes(c.path) && c.inReview && !c.inReview.edited);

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
          Release as a {words.noun}
        </h2>
        <p className="text-muted-foreground mt-1.5 text-xs">
          Ship exactly the files you pick as one {words.noun}. The workspace is shared: files marked{" "}
          <Badge variant="warning">active</Badge> are open in a live session and may be mid-edit.
        </p>

        {!releases && (
          <p role="status" className="bg-muted mt-3 rounded-md px-3 py-2 text-sm">
            Releases are off on this Live Host: it has no git connection (a GitHub App or a GitLab) to open pull or
            merge requests with. The changes below stay in the shared workspace; ask your administrator to connect one.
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
                  repo={repo}
                  file={c}
                  badge={statusBadge(c, units.has(c.path), oldNames.has(c.path))}
                  branch={branch}
                  confirming={discarding === c.path}
                  pending={resolve.isPending}
                  onKeep={() => resolve.mutate({ path: c.path, keep: "workspace" })}
                  onDiscard={() => setDiscarding(c.path)}
                  onConfirm={() =>
                    resolve.mutate(
                      { path: c.path, keep: "main" },
                      {
                        onSettled: () => setDiscarding(null),
                        // the person's own editor of the file was closed with it: it opens main's version
                        onSuccess: () => onReplaced?.(c.path),
                      },
                    )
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
                  {reviewBadge(c, words)}
                  {problemsBadge(c)}
                  {testsBadge(c)}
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
              editor are saved without this check: you can release anyway, and the {words.noun} lists the findings for
              the review.
            </p>
          </div>
        )}

        {failingTests.length > 0 && (
          <div className="mt-3 flex items-start gap-2 text-xs" role="status">
            <FlaskConical className="text-destructive mt-px size-3.5 shrink-0" />
            <p className="min-w-0 flex-1">
              Decision test cases fail for{" "}
              <span className="font-mono">{failingTests.map((c) => fileName(c.path)).join(", ")}</span>. You can release
              anyway: the {words.noun} names the failing cases for the review.
            </p>
          </div>
        )}

        {unrunTests.length > 0 && (
          <div className="mt-3 flex items-start gap-2 text-xs" role="status">
            <FlaskConical className="text-destructive mt-px size-3.5 shrink-0" />
            <p className="min-w-0 flex-1">
              Decision test cases do not run for{" "}
              <span className="font-mono">{unrunTests.map((c) => fileName(c.path)).join(", ")}</span>: the engine does
              not evaluate a decision where {NOT_RUN_WHY}. You can release anyway: the {words.noun} says which.
            </p>
          </div>
        )}

        {shippedAlready.length > 0 && (
          <div className="mt-3 flex items-start gap-2 text-xs" role="status">
            <GitPullRequest className="text-link mt-px size-3.5 shrink-0" />
            <p className="min-w-0 flex-1">
              <span className="font-mono">{shippedAlready.map((c) => fileName(c.path)).join(", ")}</span>{" "}
              {shippedAlready.length === 1 ? "is" : "are"} in review already, as{" "}
              {shippedAlready.length === 1 ? "it" : "they"} {shippedAlready.length === 1 ? "is" : "are"} here. Releasing
              again opens a second {words.noun} with the same change.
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
              Title <span className="text-muted-foreground font-normal">(optional, the {words.short} title)</span>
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
            {release.isPending
              ? `Opening the ${words.noun}…`
              : `Release ${files.length} file${files.length === 1 ? "" : "s"} as ${words.aShort}`}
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

/** the most changed runs of lines the conflict row shows, and lines per run */
const DIFF_RUNS = 6;
const DIFF_LINES = 8;

/**
 * What differs between main's version of a conflicting file and this
 * workspace's, line by line (acceptance: without it, the choice was between
 * reverting main's change and losing one's own, blind). Main's lines are
 * marked with a minus, this workspace's with a plus; long runs are cut.
 */
function ConflictDiff({ main, workspace, branch }: { main: string | null; workspace: string | null; branch: string }) {
  if (main === null || workspace === null) {
    return <p>{main === null ? `${branch} deleted the file.` : "This workspace deleted the file."}</p>;
  }
  const changes = lineChanges(main, workspace);
  if (!changes) return <p>The two versions differ in too many lines to show here.</p>;
  if (changes.length === 0) return <p>The two versions read the same.</p>;
  const line = (sign: "-" | "+", text: string, key: string) => (
    <div
      key={key}
      className={cn("px-1.5 break-all whitespace-pre-wrap", sign === "-" ? "bg-destructive-soft" : "bg-success-soft")}
    >
      <span aria-hidden="true">{sign === "-" ? "−" : "+"} </span>
      <span className="sr-only">{sign === "-" ? `on ${branch}: ` : "here: "}</span>
      {text.trim() === "" ? " " : text.trim()}
    </div>
  );
  return (
    <div className="mt-1.5">
      <p>
        <span aria-hidden="true">− </span>on {branch} <span aria-hidden="true">· + </span>in this workspace
      </p>
      <div className="bg-background mt-1 max-h-48 overflow-auto rounded-sm border font-mono text-[11px] leading-5">
        {changes.slice(0, DIFF_RUNS).map((change, i) => (
          <div key={i} className="border-b py-0.5 last:border-b-0">
            <div className="text-muted-foreground px-1.5">line {change.line}</div>
            {change.removed.slice(0, DIFF_LINES).map((text, j) => line("-", text, `r${j}`))}
            {change.added.slice(0, DIFF_LINES).map((text, j) => line("+", text, `a${j}`))}
          </div>
        ))}
      </div>
      {changes.length > DIFF_RUNS && <p className="mt-1">and {changes.length - DIFF_RUNS} more changes</p>}
    </div>
  );
}

/** a pool row in conflict: not selectable, resolvable in place */
function ConflictRow({
  repo,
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
  repo: string;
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
  const [showDiff, setShowDiff] = useState(false);
  const diffId = useId();
  // who has it open, and both versions: read once the row shows
  const versions = useConflictVersions(repo, file.path, true);
  const open = file.liveSessions > 0;
  const onlyYou = versions.data?.openOnlyByYou === true;
  const people = versions.data?.openBy ?? [];
  // main's version can be taken while nobody else has the file open: their editors would write it back
  const blocked = open && !onlyYou;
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
        {testsBadge(file)}
        <Badge variant="destructive">conflict</Badge>
        {open && <Badge variant="warning">{file.liveSessions} active</Badge>}
      </div>
      <div className="text-muted-foreground mt-1.5 pl-6.5 text-xs">
        {confirming ? (
          <>
            <p>
              Discard this workspace's edits to the file and use the version on {branch}?
              {onlyYou ? " Your editor of it opens that version then." : ""}
            </p>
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
              Changed on {branch} while this workspace had unreleased edits: releasing it now would revert that change.
            </p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className={action} onClick={onKeep} disabled={pending}>
                Keep this version
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={action}
                onClick={onDiscard}
                disabled={pending || blocked || (open && versions.isLoading)}
                aria-describedby={blocked ? `${diffId}-why` : undefined}
              >
                Use {branch}'s version
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={action}
                aria-expanded={showDiff}
                aria-controls={diffId}
                onClick={() => setShowDiff((shown) => !shown)}
              >
                {showDiff ? "Hide what differs" : "Show what differs"}
              </Button>
            </div>
            {blocked && (
              <p id={`${diffId}-why`} className="mt-1.5">
                {people.length > 0 ? `Open in a live session by ${people.join(", ")}` : "Open in a live session"}:{" "}
                {branch}'s version can be taken once they close it, or keep this version.
              </p>
            )}
            {open && onlyYou && (
              <p className="mt-1.5">Open only in your editor: using {branch}'s version opens it there.</p>
            )}
            {showDiff && (
              <div id={diffId}>
                {versions.isError ? (
                  <p className="mt-1.5">The two versions could not be loaded: {versions.error.message}</p>
                ) : versions.data ? (
                  <ConflictDiff main={versions.data.main} workspace={versions.data.workspace} branch={branch} />
                ) : (
                  <p className="mt-1.5">Loading the two versions…</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
