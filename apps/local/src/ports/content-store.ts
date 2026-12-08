/**
 * The storage port of designIQ local's use-cases (ADR 0010,
 * docs/local-designiq-design.md#write-path): a content repository's model files
 * and a decision's test file, read and written through ONE path gate, a lock per
 * file, compare-and-set on the version token and the save gate. The file-system
 * adapter (adapters/fs/store.ts) implements it; the use-cases (application/) get it
 * injected.
 *
 * Errors: an expected refusal (a path the gate refuses, a missing file, a file
 * being saved by another process, a file whose bytes a save would change) is a
 * thrown Refusal (domain/refusal.ts), whose message holds the server's own words
 * and the caller's path only. A save gate refusal is DATA (`refused`), because
 * its message is the validator's and may quote the file: the use-case decides who
 * may read it. Anything else thrown is an unexpected error.
 */
import type { RefContext, SaveRefusal } from "@designiq/content-core";
import type { ContentConflictWire, PutContentResultWire } from "@designiq/contracts/live-host";
import type { Finding } from "@miragon/design-iq-validator";

export type Lint = "block" | "warn";

/** a content repository: the folder holding designiq.yml and the models folder it names */
export interface ContentRepo {
  /** canonical absolute path of the folder holding designiq.yml */
  readonly root: string;
  /** repo-relative models folder ("." = the root), as designiq.yml names it */
  readonly models: string;
  /** the contract file's name: designiq.yml, or the legacy bpmiq.yml */
  readonly configFile: string;
}

/** a file's text and its version token (baseVersionOf of that text) */
export interface StoredText {
  /** repo-relative, "/"-separated, as the caller named it */
  readonly path: string;
  readonly content: string;
  readonly baseVersion: string;
}

export interface ListedModel {
  readonly path: string;
  /** the notation's registry id */
  readonly notation: string;
  /** the file stem */
  readonly id: string;
}

export interface ModelListing {
  /** every model of the models folder, sorted by path, one per notation and stem */
  readonly models: readonly ListedModel[];
  /** files a model listed first shadows (same notation and stem) */
  readonly duplicates: ReadonlyArray<{
    readonly path: string;
    readonly notation: string;
    readonly id: string;
    readonly kept: string;
  }>;
  /** why the models folder is not read (it leaves the repository through a symlink) */
  readonly refused?: string;
}

export interface SaveRequest {
  /** the complete new text */
  readonly content: string;
  /** the version the text was derived from (StoredText.baseVersion) */
  readonly baseVersion: string;
  /** "block" (the default): validator ERRORs refuse; "warn": they are reported */
  readonly lint?: Lint;
  /** a Wardley map only: "patch" (the default) stores patchDSL(disk, parseDSL(content)), so the
   *  lines nobody edited stay as they are; "as-is" stores the content unchanged */
  readonly wardley?: "patch" | "as-is";
}

export type SaveOutcome =
  | {
      readonly ok: true;
      /** the Live Host's save answer: path, the new token, the validator's messages (raw) */
      readonly result: PutContentResultWire;
      /** the text the save replaced */
      readonly previous: string;
      /** the text the file holds now */
      readonly next: string;
      /** the validator's findings of `next`, structured */
      readonly findings: readonly Finding[];
    }
  | { readonly ok: false; readonly conflict: ContentConflictWire }
  | { readonly ok: false; readonly refused: SaveRefusal; readonly findings?: readonly Finding[] };

export interface CreateOptions {
  /** "block" (the default): validator ERRORs refuse; "warn": they are reported */
  readonly lint?: Lint;
}

export type CreateOutcome =
  | { readonly ok: true; readonly file: StoredText; readonly findings: readonly Finding[] }
  | { readonly ok: false; readonly refused: SaveRefusal; readonly findings?: readonly Finding[] };

export type CheckOutcome =
  | {
      readonly ok: true;
      readonly warnings: string[];
      readonly errors?: string[];
      readonly findings: readonly Finding[];
    }
  | { readonly ok: false; readonly refused: SaveRefusal; readonly findings?: readonly Finding[] };

export interface ContentStore {
  /** the size cap of a model file in UTF-8 bytes: no save or create takes a larger text */
  readonly maxBytes: number;
  /** the content repository at `root` (a folder detection found): refuses one without a usable
   *  designiq.yml or whose models folder leaves the repository */
  open(root: string): ContentRepo;
  /** the model files of the models folder (registered notation extensions only) */
  list(repo: ContentRepo): Promise<ModelListing>;
  /** a model file's text and token */
  read(repo: ContentRepo, path: string): Promise<StoredText>;
  /**
   * a model file's token; null when there is no such file. `create`: the look at a path that is to be
   * created, which refuses a name a create refuses (path/not-portable) before the disk is asked about it
   */
  version(repo: ContentRepo, path: string, options?: { create?: boolean }): Promise<string | null>;
  /** a gated compare-and-set write of an existing model file */
  save(repo: ContentRepo, path: string, request: SaveRequest): Promise<SaveOutcome>;
  /** what save would answer for this text, without the compare-and-set and without writing */
  check(
    repo: ContentRepo,
    path: string,
    request: Pick<SaveRequest, "content" | "lint" | "wardley">,
  ): Promise<CheckOutcome>;
  /**
   * A new model file (O_EXCL, never over an existing one, and never with the notation and the file stem of
   * another model file of the models folder: `path/same-name`, whose facts name the `other` path), through
   * the save gate with lint "block" unless
   * `options.lint` is "warn" (import_model: a file with validator ERRORs lands and they are reported); a
   * structured notation's strict read refuses whatever `lint` says
   */
  create(repo: ContentRepo, path: string, content: string, options?: CreateOptions): Promise<CreateOutcome>;
  /** a decision's test file (`<stem>.tests.yaml` beside its .dmn): undefined when there is none */
  readTests(repo: ContentRepo, path: string): Promise<StoredText | undefined>;
  /** the first test file of a decision (O_EXCL) */
  createTests(repo: ContentRepo, path: string, text: string): Promise<StoredText>;
  /** compare-and-set write of an existing test file */
  replaceTests(
    repo: ContentRepo,
    path: string,
    text: string,
    baseVersion: string,
  ): Promise<
    { readonly ok: true; readonly baseVersion: string } | { readonly ok: false; readonly conflict: ContentConflictWire }
  >;
  /** the reference context of the validator's checks: the listed models and the models folder */
  refContext(repo: ContentRepo): Promise<RefContext>;
}
