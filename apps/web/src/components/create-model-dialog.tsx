/**
 * The shared "create a model" dialog form: the process and decision dialogs
 * were 100-line twins differing in copy, the mutation hook and the created
 * payload type. The form is a DialogShell (the app's one modal dialog: focus
 * kept inside, Escape and the backdrop close it, never while the create runs,
 * inline server errors announced) with a live file-stem preview via the
 * backend's slug rule; each kind keeps a thin wrapper that calls ITS hook (a
 * kind-switching hook call inside one component would break the rules of
 * hooks) and types its onCreated payload.
 */
import { processIdFromName } from "@designiq/notations";
import { useState } from "react";

import { DialogShell, fieldClass } from "@/components/dialog-shell";
import { useFolders } from "@/lib/queries";

export interface CreateModelCopy {
  /** "New process" */
  title: string;
  blurb: string;
  /** input id/htmlFor pair, e.g. "process-name" */
  inputId: string;
  placeholder: string;
  /** primary extension of the created file (stem-preview suffix) */
  extension: string;
  /** "Create process" */
  submitLabel: string;
}

/** the slice of a react-query mutation the form needs (structural on purpose) */
export interface CreateMutationLike<TCreated> {
  isPending: boolean;
  error: Error | null;
  mutate: (body: { name: string; folder?: string }, opts: { onSuccess: (created: TCreated) => void }) => void;
}

export function CreateModelForm<TCreated>({
  repo,
  copy,
  folder,
  create,
  onClose,
  onCreated,
}: {
  /** the repository: its models folder is where the preview's path starts */
  repo: string;
  copy: CreateModelCopy;
  /** processes-root-relative folder the table currently shows ("" = root) */
  folder: string;
  create: CreateMutationLike<TCreated>;
  onClose: () => void;
  onCreated: (created: TCreated) => void;
}) {
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const id = processIdFromName(trimmed);
  // the preview's path is repo-relative, as the list's File column shows it (review L97)
  const modelsFolder = useFolders(repo).data?.modelsFolder;
  const base = modelsFolder === undefined || modelsFolder === "." ? "" : `${modelsFolder}/`;

  return (
    <DialogShell
      title={copy.title}
      blurb={copy.blurb}
      pending={create.isPending}
      error={create.error}
      submitLabel={copy.submitLabel}
      pendingLabel="Creating…"
      submitDisabled={id.length === 0}
      // no close while the create runs (DialogShell): an unmounted dialog would
      // drop the mutation's onSuccess (navigation + cache seeding)
      onClose={onClose}
      onSubmit={() => create.mutate({ name: trimmed, ...(folder ? { folder } : {}) }, { onSuccess: onCreated })}
    >
      {/* what is typed becomes the title inside the model; the name the list and
          every link use is made from it (review L97: one word for each) */}
      <label className="mt-3 block text-xs font-medium" htmlFor={copy.inputId}>
        Title
      </label>
      <input
        id={copy.inputId}
        className={fieldClass}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={copy.placeholder}
        data-autofocus
        required
      />
      <p className="text-muted-foreground mt-1.5 text-xs">
        {id.length > 0 ? (
          <>
            Its name, which the list and every link use: <code className="bg-muted rounded-sm px-1">{id}</code>, in{" "}
            <code className="bg-muted rounded-sm px-1">
              {base}
              {folder ? `${folder}/` : ""}
              {id}
              {copy.extension}
            </code>
          </>
        ) : (
          "Its name is made from the title: use at least one letter or digit."
        )}
      </p>
    </DialogShell>
  );
}
