/**
 * "Rename…" and "Delete…" of a folder row (review L98): a folder holds
 * models, and a typo in its name stayed until someone cleaned up in git. Both
 * are DialogShells (the app's one modal dialog) that say what happens before
 * it happens. A rename moves everything in the folder along: the models keep
 * their ids, so their links keep resolving, and the boards that show one, or
 * an image in it, by its path follow. A delete takes everything in the
 * folder: it names the models and the other files that go (a board's
 * images), what links to them from outside, the boards whose images go
 * missing, the unreleased changes that are lost, and offers to close their
 * todos, as the model delete does. A model in the folder open in a live
 * session blocks both (the host refuses too, and nothing changes then), so
 * the dialog says which one instead of failing on submit. What the delete
 * breaks describes its dialog, which opens on Cancel; the name field's hint
 * says why a name is refused (FolderNameHint).
 */
import type { DeleteFolderResult, RenameFolderResult } from "@designiq/contracts/live-host";
import { hasTodos } from "@designiq/notations";
import { CircleAlert, Files, ImageIcon, ImageOff, Link2, Link2Off, ListTodo, PencilLine } from "lucide-react";
import { useId, useState } from "react";

import { folderNameField, FolderNameHint, validFolderName } from "@/components/create-folder-dialog";
import { Consequence, DialogShell, fieldClass } from "@/components/dialog-shell";
import { isReferenceable, type ModelTarget } from "@/lib/model-target";
import { useDeleteFolder, useFolderUsage, useReferences, useRenameFolder, useTodos } from "@/lib/queries";
import { todoCount } from "@/lib/todo-jobs";

/** a folder row as its dialogs see it */
export interface FolderTarget {
  /** processes-root-relative path */
  path: string;
  /** its last segment */
  name: string;
  /** the models in it, its subfolders' too */
  models: ModelTarget[];
  /** the other files in it, its subfolders' too (an image a board shows, a decision's
   *  tests): processes-root-relative, as the folder listing names them */
  otherFiles: string[];
}

const fileName = (path: string): string => path.split("/").pop() ?? path;
const ids = (models: ModelTarget[]): string => models.map((m) => m.id).join(", ");
/** the file names of `paths`, the first three of a longer list and how many more */
function fileNames(paths: readonly string[]): string {
  const names = paths.slice(0, 3).map(fileName).join(", ");
  return paths.length > 3 ? `${names} and ${paths.length - 3} more` : names;
}

/** the models a person has open: they block a rename or a delete of the folder */
/**
 * The models a person has open in the folder: the rename or delete waits until they are
 * closed. Who has them open is named where the Live Host says (FolderUsageWire.openBy,
 * acceptance: a person cannot close a colleague's editor, but can ask them to)
 */
function OpenModels({
  open,
  action,
  openBy = [],
}: {
  open: ModelTarget[];
  action: string;
  openBy?: Array<{ path: string; people: string[] }>;
}) {
  if (open.length === 0) return null;
  const people = [...new Set(openBy.filter((o) => open.some((m) => m.path === o.path)).flatMap((o) => o.people))];
  return (
    <Consequence icon={CircleAlert} tone="danger">
      {open.length === 1 ? `'${open[0]?.id}' is` : `${ids(open)} are`} open in a live editing session
      {people.length > 0 ? ` by ${people.join(", ")}` : ""}: {people.length > 0 ? "ask them to close" : "close"}{" "}
      {open.length === 1 ? "it" : "them"} before {action} the folder.
    </Consequence>
  );
}

export function RenameFolderDialog({
  repo,
  folder,
  onClose,
  onRenamed,
}: {
  repo: string;
  folder: FolderTarget;
  onClose: () => void;
  onRenamed: (result: RenameFolderResult) => void;
}) {
  const [name, setName] = useState(folder.name);
  const rename = useRenameFolder(repo);
  const usage = useFolderUsage(repo, folder.path);
  const trimmed = name.trim();
  const valid = validFolderName(trimmed);
  const invalid = trimmed.length > 0 && !valid;
  const hintId = useId();
  const parent = folder.path.includes("/") ? folder.path.slice(0, folder.path.lastIndexOf("/") + 1) : "";
  const open = folder.models.filter((m) => m.liveSessions > 0);
  const others = folder.otherFiles;
  const imageBoards = usage.data?.imageBoards ?? [];

  return (
    <DialogShell
      title={
        <>
          Rename folder <span className="font-mono">{folder.path}</span>
        </>
      }
      blurb="Everything in it moves along. The rename ships with your next release."
      pending={rename.isPending}
      error={rename.error}
      submitLabel="Rename"
      pendingLabel="Renaming…"
      submitDisabled={!valid || trimmed === folder.name || open.length > 0}
      onClose={onClose}
      onSubmit={() => rename.mutate({ path: folder.path, name: trimmed }, { onSuccess: onRenamed })}
    >
      <label className="mt-3 block text-xs font-medium" htmlFor="folder-rename-name">
        Name
      </label>
      <input
        id="folder-rename-name"
        className={fieldClass}
        value={name}
        onChange={(e) => setName(e.target.value)}
        data-autofocus
        required
        {...folderNameField(hintId, invalid)}
      />
      <FolderNameHint id={hintId} invalid={invalid} />
      {!invalid && (
        <p className="text-muted-foreground mt-1.5 text-xs">
          Becomes{" "}
          <code className="bg-muted rounded-sm px-1">
            {parent}
            {trimmed || folder.name}/
          </code>
        </p>
      )}
      <ul className="mt-3 space-y-1.5" aria-label="What the rename does">
        <OpenModels open={open} action="renaming" openBy={usage.data?.openBy} />
        {folder.models.length > 0 && (
          <Consequence icon={Link2}>
            {folder.models.length === 1
              ? "Its model keeps its id"
              : `Its ${folder.models.length} models keep their ids`}
            , so links to {folder.models.length === 1 ? "it" : "them"} keep working; a board that shows one follows the
            new path.
          </Consequence>
        )}
        {others.length > 0 && (
          <Consequence icon={Files}>
            {others.length === 1 ? "Its other file, " : `Its ${others.length} other files, `}
            <span className="font-mono">{fileNames(others)}</span>, {others.length === 1 ? "moves" : "move"} along.
          </Consequence>
        )}
        {imageBoards.length > 0 && (
          <Consequence icon={ImageIcon}>
            The images on <span className="font-mono">{fileNames(imageBoards)}</span> follow the new path.
          </Consequence>
        )}
      </ul>
    </DialogShell>
  );
}

export function DeleteFolderDialog({
  repo,
  folder,
  onClose,
  onDeleted,
}: {
  repo: string;
  folder: FolderTarget;
  onClose: () => void;
  onDeleted: (result: DeleteFolderResult) => void;
}) {
  const remove = useDeleteFolder(repo);
  const usage = useFolderUsage(repo, folder.path);
  const breaksId = useId();
  const { models, otherFiles } = folder;
  const imageBoards = usage.data?.imageBoards ?? [];
  const referenced = models.filter((m) => isReferenceable(m.notation)).map((m) => m.path);
  const references = useReferences(repo, referenced, referenced.length > 0);
  // links from models that go along are no loss
  const doomed = new Set(models.map((m) => m.path));
  const dangling = [
    ...new Set(
      (references.data ?? []).flatMap((r) => r.referencedBy.filter((by) => !doomed.has(by.path)).map((by) => by.path)),
    ),
  ];
  const withTodos = new Set(models.filter((m) => hasTodos(m.notation)).map((m) => `${m.notation}:${m.id}`));
  const todos = useTodos(repo, undefined, withTodos.size > 0);
  const orphaned = (todos.data ?? []).filter(
    (t) => t.anchor && withTodos.has(`${t.anchor.notation}:${t.anchor.model}`),
  ).length;
  const [closeTodos, setCloseTodos] = useState(false);
  const open = models.filter((m) => m.liveSessions > 0);
  const dirty = models.filter((m) => m.dirty);

  return (
    <DialogShell
      title={
        <>
          Delete folder <span className="font-mono">{folder.path}</span>?
        </>
      }
      blurb="It goes with everything in it. The deletion ships with your next release; what was never released is gone for good."
      pending={remove.isPending}
      error={remove.error}
      submitLabel="Delete folder"
      pendingLabel="Deleting…"
      submitDisabled={open.length > 0}
      destructive
      wide={models.length > 0 || otherFiles.length > 0}
      // what the delete breaks describes the dialog: it opens on Cancel, whose name says nothing of it
      describedBy={breaksId}
      onSubmit={() =>
        remove.mutate(
          { path: folder.path, ...(closeTodos && orphaned > 0 ? { closeTodos } : {}) },
          { onSuccess: onDeleted },
        )
      }
      onClose={onClose}
    >
      {models.length > 0 && (
        <ul
          className="bg-muted/40 mt-3 max-h-48 min-h-0 overflow-y-auto rounded-md border px-3 py-2 text-xs"
          aria-label="Models that are deleted"
        >
          {models.map((m) => (
            <li key={m.path} className="min-w-0 truncate py-0.5 font-mono" title={m.path}>
              {m.path}
            </li>
          ))}
        </ul>
      )}
      {otherFiles.length > 0 && (
        <ul
          className="bg-muted/40 mt-3 max-h-32 min-h-0 overflow-y-auto rounded-md border px-3 py-2 text-xs"
          aria-label="Other files that are deleted"
        >
          {otherFiles.map((file) => (
            <li key={file} className="min-w-0 truncate py-0.5 font-mono" title={file}>
              {file}
            </li>
          ))}
        </ul>
      )}
      {models.length === 0 && otherFiles.length === 0 && (
        <p className="text-muted-foreground mt-3 text-sm">It is empty.</p>
      )}
      <ul id={breaksId} className="mt-3 space-y-1.5" aria-label="What the deletion breaks">
        <OpenModels open={open} action="deleting" openBy={usage.data?.openBy} />
        {usage.isLoading && otherFiles.length > 0 && (
          <Consequence icon={ImageOff}>Checking which boards show an image from it…</Consequence>
        )}
        {imageBoards.length > 0 && (
          <Consequence icon={ImageOff} tone="warning">
            {imageBoards.length === 1 ? "The board " : `${imageBoards.length} boards, `}
            <span className="font-mono">{fileNames(imageBoards)}</span>
            {imageBoards.length === 1 ? ", shows" : ", show"} an image from it, which will be missing there.
          </Consequence>
        )}
        {references.isLoading ? (
          <Consequence icon={Link2Off}>Checking which models link to it…</Consequence>
        ) : (
          dangling.length > 0 && (
            <Consequence icon={Link2Off} tone="warning">
              {dangling.length === 1 ? "The link in " : `The links in ${dangling.length} models, `}
              <span className="font-mono">{dangling.map(fileName).join(", ")}</span>, will point nowhere; the validator
              warns about it.
            </Consequence>
          )
        )}
        {dirty.length > 0 && (
          <Consequence icon={PencilLine} tone="warning">
            Unreleased changes to {ids(dirty)} are lost.
          </Consequence>
        )}
        {orphaned > 0 && (
          <Consequence icon={ListTodo} tone="warning">
            {todoCount(orphaned).replace("todo", "open todo")} would lose the models they are filed on.
            <label className="mt-1.5 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="accent-primary mt-px size-3.5 shrink-0"
                checked={closeTodos}
                onChange={(e) => setCloseTodos(e.target.checked)}
              />
              <span>
                Close {orphaned === 1 ? "it" : "them"} in the tracker too
                <span className="text-muted-foreground">
                  {" "}
                  once the released deletion is merged, at once for a model never released; unticked, they stay open
                </span>
              </span>
            </label>
          </Consequence>
        )}
      </ul>
    </DialogShell>
  );
}
