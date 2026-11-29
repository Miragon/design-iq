/**
 * "New folder" dialog: creates a folder under the repo's models root, inside
 * the folder currently shown in the table. A DialogShell (the app's one modal
 * dialog). Server errors (409 exists, 400 invalid name) surface inline. Git
 * keeps no empty folder, so the host puts a `.gitkeep` into the new one
 * (scaffold.ts createFolder): it ships with the next release, and Load latest
 * names it among what it would discard. Mounted on open, so state resets by
 * unmounting.
 */
import { useState } from "react";

import { DialogShell, fieldClass } from "@/components/dialog-shell";
import { useCreateFolder } from "@/lib/queries";

/** mirror of the backend's segment rule: inline feedback, the server re-checks */
export const FOLDER_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** whether `name` is a folder name the host takes (scaffold.ts folderSegments) */
export const validFolderName = (name: string): boolean =>
  FOLDER_SEGMENT.test(name) && name !== "node_modules" && name.length <= 64;

/** the hint under a folder name field the host would refuse */
export const FOLDER_NAME_HINT = 'Use letters, digits, "-", "_" or "." (not leading), no spaces or slashes.';

export function CreateFolderDialog({
  repo,
  parent,
  onClose,
  onCreated,
}: {
  repo: string;
  /** processes-root-relative folder the table currently shows ("" = root) */
  parent: string;
  onClose: () => void;
  onCreated: (path: string) => void;
}) {
  const [name, setName] = useState("");
  const create = useCreateFolder(repo);
  const trimmed = name.trim();
  const valid = validFolderName(trimmed);

  return (
    <DialogShell
      title="New folder"
      blurb={
        <>
          {parent ? (
            <>
              Created inside <code className="bg-muted rounded-sm px-1">{parent}/</code>.
            </>
          ) : (
            "Created at the root of the models folder."
          )}{" "}
          Git keeps no empty folder, so it holds a <code className="bg-muted rounded-sm px-1">.gitkeep</code> file,
          which ships with your next release.
        </>
      }
      pending={create.isPending}
      error={create.error}
      submitLabel="Create folder"
      pendingLabel="Creating…"
      submitDisabled={!valid}
      // no close while the create runs (DialogShell): an unmounted dialog would
      // drop the mutation's onSuccess (cache seeding + the caller's toast)
      onClose={onClose}
      onSubmit={() => create.mutate(parent ? `${parent}/${trimmed}` : trimmed, { onSuccess: (r) => onCreated(r.path) })}
    >
      <label className="mt-3 block text-xs font-medium" htmlFor="folder-name">
        Name
      </label>
      <input
        id="folder-name"
        className={fieldClass}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. sales"
        data-autofocus
        required
      />
      {trimmed.length > 0 && !valid && <p className="text-muted-foreground mt-1.5 text-xs">{FOLDER_NAME_HINT}</p>}
    </DialogShell>
  );
}
