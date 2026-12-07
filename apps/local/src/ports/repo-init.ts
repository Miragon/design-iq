/**
 * The write of init_content_repo (docs/local-designiq-design.md#content-contract):
 * a root designiq.yml created with O_EXCL, never over an existing contract file,
 * and the write path's lock and temporary-file patterns in .gitignore. For the
 * designIQ workspace only, the folder itself is created first (its last segment, in
 * a parent that exists as the disk spells it). The
 * file-system adapter (adapters/fs/repo-init.ts) implements it; the confirmation
 * (elicitation or `confirmed`) and the folder rules are the caller's.
 *
 * Errors: an expected refusal (a contract file exists, the models folder is a file
 * or leaves the repository) is a thrown Refusal; anything else is unexpected.
 */
export interface InitOutcome {
  /** the canonical folder the contract file was written to */
  readonly root: string;
  /** "designiq.yml" */
  readonly configFile: string;
  /** the models folder it names */
  readonly models: string;
  /** the models folder exists already */
  readonly modelsExists: boolean;
  /** what happened to .gitignore */
  readonly gitignore: "created" | "updated" | "unchanged" | "skipped";
  /** the folder itself was created by this call (createFolder) */
  readonly createdFolder: boolean;
}

export interface RepoInitOptions {
  /** create `dir` when it is missing: its last segment only, in a parent that exists and is canonical */
  readonly createFolder?: boolean;
}

export interface RepoInit {
  /** write `<dir>/designiq.yml` naming `models` (already checked by modelsFolderOf) */
  create(dir: string, models: string, options?: RepoInitOptions): InitOutcome;
}
