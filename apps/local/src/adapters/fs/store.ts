/**
 * The content store on disk (ports/content-store.ts): the write path of
 * docs/local-designiq-design.md#write-path, normative for every writer of a model
 * (widget saves, the text lane, the op lane, create_model).
 *
 * A save, in order:
 *   1. the size cap (sizeRefusal), before anything else
 *   2. the server's own checks of the target: the path gate (path-gate.ts), then
 *      that the bytes on disk are kept (bytes.ts). On Windows a read another
 *      program refuses (a holder that denies reading) is tried again after the
 *      rename's delays, then refused as content/busy
 *   3. a Wardley map's text becomes patchDSL(disk, parseDSL(text)), so the lines
 *      nobody edited stay as they are (the canvas exports canonical DSL); a text
 *      notation's text without CRLF or a BOM gets the file's own (keepEndings, D8:
 *      the modelers export LF; a JSON notation's gets no BOM back, JSON with one
 *      does not parse), a structured one's (the board) is written as given
 *   4. the content checks of @designiq/content-core (contentGate): a structured
 *      notation's strict read whatever `lint` says, then the validator, whose
 *      ERRORs refuse unless `lint` is "warn" ("block" is the default: AI edits;
 *      the widgets save with "warn"). They run where the store's gate runs them:
 *      on this thread by default, in a worker thread when the server hands the
 *      store that one (FileStoreOptions.gate, src/server.ts; G9), and before the
 *      file's lock: there they may wait for other work first, and a lock held
 *      meanwhile would hold off every other save of the file and, past the
 *      lock's wait, refuse it as content/locked
 *   5. inside the file's lock (lock.ts): the bytes on disk read again (as in 2).
 *      When they changed since 2, a save whose baseVersion is not theirs is a
 *      conflict, and one whose baseVersion they are (the file changed back) goes
 *      through 3 and 4 again on them, inside the lock. Then compare-and-set: the
 *      disk's version against the caller's baseVersion
 *   6. replaceFile with fsync, the exact mode and a second hash of the target right
 *      before the rename; the new version is the hash of the text written, never
 *      re-read after the rename. On Windows a rename another program refuses (an
 *      editor, a virus scan or a sync client holding the file) is tried again for
 *      about 1.6 s, the second hash before each try (a hash the holder refuses is a
 *      refused try too), then refused as content/busy
 * The gate runs before the compare-and-set, as on the Live Host, so a stale save
 * of a text the gate refuses gets the refusal. Against an editor, which takes no
 * lock, the window is the gap between the second hash and the rename.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { baseVersionOf, contentGate, type RefContext, sizeRefusal } from "@designiq/content-core";
import { isBusyError, ReplaceBusyError, replaceFile, WINDOWS_RENAME_DELAYS_MS } from "@designiq/content-core/replace";
import type { ContentConflictWire } from "@designiq/contracts/live-host";
import { byExtension, byId, modelStem } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { scanModels } from "@designiq/notations/content";
import { parseDSL, patchDSL } from "@miragon/wardley-dsl";

import { keepEndings } from "../../domain/line-endings.ts";
import { Refusal } from "../../domain/refusal.ts";
import type {
  CheckOutcome,
  ContentRepo,
  ContentStore,
  CreateOptions,
  CreateOutcome,
  Lint,
  ModelListing,
  SaveOutcome,
  SaveRequest,
  StoredText,
} from "../../ports/content-store.ts";
import { bytesKeptRefusal } from "./bytes.ts";
import { openContentRepo } from "./content-repo.ts";
import { createExclusive } from "./create-file.ts";
import { type LockOptions, withFileLock } from "./lock.ts";
import { createRefusal, type GatedFile, gatePath } from "./path-gate.ts";

/** the Live Host's default document cap (LIVE_MAX_DOC_BYTES) */
export const MAX_DOC_BYTES = 8_000_000;

/**
 * The content checks of a save (step 4): content-core's contentGate with the
 * path's codec, its refs read only if the checks ask for them. On this thread by
 * default; designIQ local's server hands the store a change worker's of its own
 * (@designiq/model-engines/node WorkerRunner.contentGate, a thread beside the
 * attempts' so a save never waits behind one), which answers the same.
 */
export type SaveGate = (
  text: string,
  request: { path: string; lint: Lint; refs: () => Promise<RefContext> },
) => ReturnType<typeof contentGate>;

/** what the content checks answer when the text passes */
type GatePassed = Extract<Awaited<ReturnType<SaveGate>>, { ok: true }>;

/** contentGate on this thread */
const inlineGate: SaveGate = (text, request) => contentGate(text, { ...request, codec: docCodecForPath(request.path) });

export interface FileStoreOptions {
  /** the size cap of a save, in UTF-8 bytes */
  readonly maxBytes?: number;
  /** where the content checks run: contentGate on this thread by default */
  readonly gate?: SaveGate;
  /** the lock's timings (tests) */
  readonly lock?: LockOptions;
  /** process.platform by default; on "win32" a rename another program refuses is retried, a lock create Windows
   *  refuses counts as held, and a new file takes Windows' EISDIR and held temp file in its stride (tests inject it) */
  readonly platform?: string;
}

/** the target changed between the compare-and-set and the rename */
class Changed extends Error {
  readonly current: string;
  constructor(current: string) {
    super("the file changed before the rename");
    this.current = current;
  }
}

/**
 * content/busy: another program holds the file on Windows past the wait, against its
 * replacement or against reading it; the facts are the path, the tries, the last
 * errno and the time waited
 */
function busyRefusal(path: string, attempts: number, errno: string, waitedMs: number): Refusal {
  return new Refusal(
    "content/busy",
    `${path} is open in another program, which keeps Windows from replacing it; close it or wait a moment, then ` +
      "save again.",
    undefined,
    { path, attempts, errno, waitedMs },
  );
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const CONFLICT_MESSAGE =
  "the document changed since your last read; re-derive your edit against currentContent and retry";

function conflictOf(path: string, current: string): ContentConflictWire {
  return {
    error: CONFLICT_MESSAGE,
    code: "content/conflict",
    path,
    currentContent: current,
    currentXml: current,
    baseVersion: baseVersionOf(current),
  };
}

export class FileContentStore implements ContentStore {
  readonly #maxBytes: number;

  /** the size cap (MAX_DOC_BYTES unless the options name another) */
  get maxBytes(): number {
    return this.#maxBytes;
  }
  readonly #lock: LockOptions;
  readonly #platform: string;
  readonly #saveGate: SaveGate;

  constructor(options: FileStoreOptions = {}) {
    this.#maxBytes = options.maxBytes ?? MAX_DOC_BYTES;
    this.#saveGate = options.gate ?? inlineGate;
    this.#platform = options.platform ?? process.platform;
    this.#lock = { platform: this.#platform, ...options.lock };
  }

  open(root: string): ContentRepo {
    return openContentRepo(root);
  }

  async list(repo: ContentRepo): Promise<ModelListing> {
    return scanModels(repo.root, { models: repo.models, processes: repo.models });
  }

  async read(repo: ContentRepo, path: string): Promise<StoredText> {
    const file = gatePath(repo, path, { intent: "read" });
    const content = readFileSync(file.real, "utf8");
    return { path, content, baseVersion: baseVersionOf(content) };
  }

  async version(repo: ContentRepo, path: string, options: { create?: boolean } = {}): Promise<string | null> {
    try {
      const file = gatePath(repo, path, { intent: "read", portable: options.create === true });
      return baseVersionOf(readFileSync(file.real, "utf8"));
    } catch (e) {
      if (e instanceof Refusal && e.code === "path/not-found") return null;
      throw e;
    }
  }

  async save(repo: ContentRepo, path: string, request: SaveRequest): Promise<SaveOutcome> {
    const tooLarge = sizeRefusal(request.content, this.#maxBytes);
    if (tooLarge) return { ok: false, refused: tooLarge };
    const file = gatePath(repo, path, { intent: "write", platform: this.#platform });
    // the content checks before the lock: they may wait for the worker that runs them (src/server.ts), and a lock
    // held meanwhile would hold off every other save of the file and refuse it as content/locked past its wait
    const disk = await this.#keptText(file);
    const checked = await this.#checked(repo, file, path, disk, request);
    if (!checked.ok) return checked.refusal;
    return this.#locked(file, async () => {
      const now = await this.#keptText(file);
      const current = baseVersionOf(now);
      let gate = checked.gate;
      if (now !== disk) {
        // changed since the checks: a stale save is a conflict as ever, and one whose base the file changed back
        // to is made and checked again on what is there now
        if (current !== request.baseVersion) return { ok: false, conflict: conflictOf(path, now) };
        const again = await this.#checked(repo, file, path, now, request);
        if (!again.ok) return again.refusal;
        gate = again.gate;
      }
      if (current !== request.baseVersion) return { ok: false, conflict: conflictOf(path, now) };
      const next = gate.canonical;
      try {
        await this.#replace(file, next, current);
      } catch (e) {
        if (e instanceof Changed) return { ok: false, conflict: conflictOf(path, e.current) };
        throw e;
      }
      return {
        ok: true,
        result: {
          path,
          baseVersion: baseVersionOf(next),
          warnings: gate.warnings,
          ...(gate.errors.length > 0 ? { errors: gate.errors } : {}),
        },
        previous: now,
        next,
        findings: gate.findings,
      };
    });
  }

  async check(
    repo: ContentRepo,
    path: string,
    request: { content: string; lint?: Lint; wardley?: "patch" | "as-is" },
  ): Promise<CheckOutcome> {
    const tooLarge = sizeRefusal(request.content, this.#maxBytes);
    if (tooLarge) return { ok: false, refused: tooLarge };
    const file = gatePath(repo, path, { intent: "write", platform: this.#platform });
    const disk = await this.#keptText(file);
    const text = this.#incoming(file, path, disk, request);
    const gate = await this.#gate(repo, path, text, request.lint ?? "block");
    if (!gate.ok) {
      const { findings, ...refused } = gate;
      return { ok: false, refused, ...(findings ? { findings } : {}) };
    }
    return {
      ok: true,
      warnings: gate.warnings,
      ...(gate.errors.length > 0 ? { errors: gate.errors } : {}),
      findings: gate.findings,
    };
  }

  async create(repo: ContentRepo, path: string, content: string, options: CreateOptions = {}): Promise<CreateOutcome> {
    const tooLarge = sizeRefusal(content, this.#maxBytes);
    if (tooLarge) return { ok: false, refused: tooLarge };
    const file = gatePath(repo, path, { intent: "create", platform: this.#platform });
    // stems are unique per notation: a second file with this one would shadow a model or be shadowed itself
    const other = await this.#sameName(repo, path);
    if (other !== undefined) {
      throw new Refusal(
        "path/same-name",
        `Refused: ${path} would have the notation and the file name of ${other}, and list_models keeps only one ` +
          "of the two. Pass another path.",
        undefined,
        { path, other },
      );
    }
    const gate = await this.#gate(repo, path, content, options.lint ?? "block");
    if (!gate.ok) {
      const { findings, ...refused } = gate;
      return { ok: false, refused, ...(findings ? { findings } : {}) };
    }
    this.#createFile(repo, file, gate.canonical, path);
    return {
      ok: true,
      file: { path, content: gate.canonical, baseVersion: baseVersionOf(gate.canonical) },
      findings: gate.findings,
    };
  }

  async readTests(repo: ContentRepo, path: string): Promise<StoredText | undefined> {
    let file: GatedFile;
    try {
      file = gatePath(repo, path, { intent: "read", kind: "tests" });
    } catch (e) {
      // "no tests yet" is a normal state
      if (e instanceof Refusal && e.code === "path/not-found") return undefined;
      throw e;
    }
    const raw = readFileSync(file.real, "utf8");
    return { path, content: raw, baseVersion: baseVersionOf(raw) };
  }

  async createTests(repo: ContentRepo, path: string, text: string): Promise<StoredText> {
    const tooLarge = sizeRefusal(text, this.#maxBytes);
    if (tooLarge) throw new Refusal(tooLarge.code, `${path}: ${tooLarge.message}`);
    const file = gatePath(repo, path, { intent: "create", kind: "tests", platform: this.#platform });
    this.#createFile(repo, file, text, path);
    return { path, content: text, baseVersion: baseVersionOf(text) };
  }

  async replaceTests(
    repo: ContentRepo,
    path: string,
    text: string,
    baseVersion: string,
  ): Promise<{ ok: true; baseVersion: string } | { ok: false; conflict: ContentConflictWire }> {
    const tooLarge = sizeRefusal(text, this.#maxBytes);
    if (tooLarge) throw new Refusal(tooLarge.code, `${path}: ${tooLarge.message}`);
    const file = gatePath(repo, path, { intent: "write", kind: "tests", platform: this.#platform });
    return this.#locked(file, async () => {
      const disk = await this.#keptText(file);
      const current = baseVersionOf(disk);
      if (current !== baseVersion) return { ok: false, conflict: conflictOf(path, disk) };
      try {
        await this.#replace(file, text, current);
      } catch (e) {
        if (e instanceof Changed) return { ok: false, conflict: conflictOf(path, e.current) };
        throw e;
      }
      return { ok: true, baseVersion: baseVersionOf(text) };
    });
  }

  async refContext(repo: ContentRepo): Promise<RefContext> {
    return { models: (await this.list(repo)).models, modelsFolder: repo.models };
  }

  // ── internals ──

  /** `fn` holding the lock of the gated file's real file */
  #locked<T>(file: GatedFile, fn: () => Promise<T>): Promise<T> {
    return withFileLock(file.real, file.path, fn, this.#lock);
  }

  /** the file's text, refused when its bytes would not survive a save */
  async #keptText(file: GatedFile): Promise<string> {
    const bytes = await this.#readWaiting(file);
    const refused = bytesKeptRefusal(file.path, bytes);
    if (refused) throw refused;
    return bytes.toString("utf8");
  }

  /**
   * The file's bytes. On Windows a read another program refuses (it opened the file
   * without sharing reading: EBUSY, EPERM or EACCES) is tried again after each of
   * WINDOWS_RENAME_DELAYS_MS, then refused as content/busy; elsewhere an error is
   * thrown as it is.
   */
  async #readWaiting(file: GatedFile): Promise<Buffer> {
    const delays = this.#platform === "win32" ? WINDOWS_RENAME_DELAYS_MS : [];
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      try {
        return readFileSync(file.real);
      } catch (e) {
        if (delays.length === 0 || !isBusyError(e)) throw e;
        const delay = delays[attempt];
        if (delay === undefined) {
          throw busyRefusal(file.path, attempt + 1, String((e as NodeJS.ErrnoException).code), waited);
        }
        await sleep(delay);
        waited += delay;
      }
    }
  }

  /** the text a save writes: a Wardley map patched over the disk's lines, a text notation's in the disk's line ending
   *  and BOM (a JSON notation's without the BOM) */
  #incoming(
    file: GatedFile,
    path: string,
    disk: string,
    request: { content: string; wardley?: "patch" | "as-is" },
  ): string {
    const text =
      file.notation === "wardley" && request.wardley !== "as-is"
        ? patchDSL(disk, parseDSL(request.content))
        : request.content;
    if (docCodecForPath(path) !== undefined) return text;
    // a JSON notation's file keeps its line ending, not a BOM: JSON with one does not parse
    return keepEndings(disk, text, { bom: byId(file.notation ?? "")?.mediaKind !== "json" });
  }

  #gate(repo: ContentRepo, path: string, text: string, lint: Lint) {
    return this.#saveGate(text, { path, lint, refs: () => this.refContext(repo) });
  }

  /** the text a save of `request` writes over `disk` and its content checks (steps 3 and 4): passed, or the
   *  refusal the save answers */
  async #checked(
    repo: ContentRepo,
    file: GatedFile,
    path: string,
    disk: string,
    request: SaveRequest,
  ): Promise<{ ok: true; gate: GatePassed } | { ok: false; refusal: SaveOutcome }> {
    const text = this.#incoming(file, path, disk, request);
    const patchedTooLarge = text === request.content ? undefined : sizeRefusal(text, this.#maxBytes);
    if (patchedTooLarge) return { ok: false, refusal: { ok: false, refused: patchedTooLarge } };
    const gate = await this.#gate(repo, path, text, request.lint ?? "block");
    if (!gate.ok) {
      const { findings, ...refused } = gate;
      return { ok: false, refusal: { ok: false, refused, ...(findings ? { findings } : {}) } };
    }
    return { ok: true, gate };
  }

  /**
   * The rename, after a second hash of the target: unchanged since the compare-and-set,
   * or Changed. On Windows a rename another program refuses is tried again, the hash
   * before each try, and refused as content/busy when it keeps refusing.
   */
  async #replace(file: GatedFile, next: string, current: string): Promise<void> {
    try {
      await replaceFile(file.real, next, {
        fsync: true,
        exactMode: true,
        beforeRename: () => {
          const now = readFileSync(file.real, "utf8");
          if (baseVersionOf(now) !== current) throw new Changed(now);
        },
        ...(this.#platform === "win32" ? { renameRetry: { delaysMs: WINDOWS_RENAME_DELAYS_MS } } : {}),
      });
    } catch (e) {
      if (!(e instanceof ReplaceBusyError)) throw e;
      throw busyRefusal(file.path, e.attempts, e.errno, e.waitedMs);
    }
  }

  /** the listed model (else a shadowed one) of `path`'s notation whose file stem `path` has, if any */
  async #sameName(repo: ContentRepo, path: string): Promise<string | undefined> {
    const notation = byExtension(path)?.id;
    const id = modelStem(path);
    const listing = await this.list(repo);
    return [...listing.models, ...listing.duplicates].find((m) => m.notation === notation && m.id === id)?.path;
  }

  /**
   * a new file: its folders, then the file itself, whole or not at all and never over an existing one; a folder
   * the system keeps this user out of (EACCES, EPERM: on Windows its ACL, which the gate cannot look at) is
   * refused by its repo path, as the gate refuses one
   */
  #createFile(repo: ContentRepo, file: GatedFile, text: string, path: string): void {
    let created: boolean;
    try {
      mkdirSync(dirname(file.abs), { recursive: true });
      created = createExclusive(file.abs, text, 0o644, { platform: this.#platform });
    } catch (e) {
      throw createRefusal(repo, file.abs, path, e, this.#platform) ?? e;
    }
    if (!created)
      throw new Refusal("path/exists", `Refused: ${path} exists already; it is never replaced by a create.`);
  }
}
