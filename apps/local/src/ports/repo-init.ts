/**
 * The write of init_content_repo (docs/local-designiq-design.md#content-contract):
 * a root designiq.yml created with O_EXCL, never over an existing contract file,
 * and the write path's lock and temporary-file patterns in .gitignore. The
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
}

export interface RepoInit {
  /** write `<dir>/designiq.yml` naming `models` (already checked by modelsFolderOf) */
  create(dir: string, models: string): InitOutcome;
}
