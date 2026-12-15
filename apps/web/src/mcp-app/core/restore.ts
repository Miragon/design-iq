/**
 * What a designIQ local modeler opens (docs/local-designiq-design.md "Widget
 * changes" 10): the model Claude opened in it, or, when its open result
 * names a modeler id designIQ keeps a record of on this computer, the model
 * that modeler showed last, read from the record's folder. On a chat reload
 * Claude is expected to replay the stored result without calling the tool
 * again (not probed in Claude Desktop yet), so the modeler mounted anew finds
 * the same id and shows what the user left it on; an open called again names
 * a new id, and the modeler shows what Claude opened, as before.
 *
 * planOpen is the rule, pure:
 *  - a known record: the first read names the record's root exactly
 *    (`exactRoot`, no repo), so the process that answers it adopts that
 *    folder whichever of the host's two processes it is, and nothing is
 *    bound: a bind before the read would make the read name a root id that
 *    process may never have used. Exactly, as without a record: the state
 *    call found its designiq.yml, and a folder that lost it since is
 *    refused, never searched upward to a parent folder's model of the same
 *    path. When the record shows what Claude opened, the tool input loads
 *    (a DMN scenario stays); otherwise the record's model, with the tool
 *    input as the fallback when its read or import fails.
 *  - no record (unknown, ids that disagree, a state call that failed or ran
 *    out of time, no id): the tool input, read from the folder the open
 *    result names (`structuredContent.root`, else its text's Folder line).
 *    The folder, because the host's other server process may answer the
 *    read: one that never used the folder Claude opened the model in would
 *    detect one of its own, or none. It is read exactly (`exactRoot`): the
 *    server reads that folder while it holds a designiq.yml and refuses it
 *    otherwise, never searching upward as for `root`, so a folder renamed,
 *    moved or without its designiq.yml (a record of it is unknown too) opens
 *    no parent folder's or other folder's model of the same name. It takes
 *    the place of Claude's own `root`: it is the folder the open call
 *    resolved that root to. No root id is bound beside it: the read's landing
 *    adopts the one its own process names that folder by, and a bind of the
 *    result's `_meta` one would only make Try again on a refused read name an
 *    id the view's process never used, a card of another kind that stays once
 *    the folder is back. A result that names no folder leaves the input as
 *    delivered and binds the `_meta` root id (lifecycle.bindRepo), its only
 *    word on the folder. A state call that failed or ran out of time says
 *    nothing about the record, so the landings still go to the id
 *    (ModelerMemory.follow) and the record follows the canvas.
 *
 * createRestore runs it on the lifecycle for the open gate
 * (core/open-gate.ts): the state call raced against STATE_TIMEOUT_MS, the
 * load, the restore toast and the fallback when the record's model cannot be
 * read, the input that joins an open that loaded nothing (planned with the
 * open's result and answer), and the result that comes after an input opened
 * alone: it waits until no load runs (the user's Try again or own switch,
 * lifecycle.settled), then restores only a clean canvas (no draft beside it
 * either) the user has not moved in this mount, and otherwise only adopts
 * the id, when the canvas reads from the record's folder, and writes the
 * model it shows, after the models the user left in this mount, which go
 * ahead of the record's (core/modeler-memory.ts). Such a result that no
 * record decides reads the lone input again from the folder it names, with
 * the plan planOpen makes without a record, when that input loaded nothing
 * (its read failed: several recent folders, say) or landed from another
 * folder (the view's process detected one of its own; the `_meta` root id
 * tells, and without one the view's process names the root id of the
 * result's folder, RestoreDeps.folderId, so a canvas already read from that
 * folder is not read again): only over a clean canvas the user has not
 * moved. Claude's own root too, as at the open: the folder the result names
 * is the one the open call resolved that root to, and a lone read by it
 * climbs to a parent folder's designiq.yml once that folder lost its own. A
 * load the user started (Try again on the card) is waited for first, and
 * decides by its outcome (lifecycle.settled). A result that names no folder
 * binds its `_meta` root id instead, as planOpen does; one that names a
 * folder binds none. Once the user moved in this mount, or with a draft
 * beside the model shown, it binds nothing either, as a result with a
 * record: the bind would read that model again by a root id the view's
 * process may never have used.
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetModelerStateWire } from "@designiq/contracts/live-host";

import { type DocRef, type LifecycleState, LoadError, type ModelInput, type ToastSpec } from "./lifecycle.ts";
import type { KnownModeler, ModelerMemory } from "./modeler-memory.ts";
import { type Opening, type OpenResult, realTimers, type Timers } from "./open-gate.ts";
import { fileOf } from "./switch.ts";

/** how long a modeler waits for the record of its id before it opens what Claude opened (and the SDK's timeout) */
export const STATE_TIMEOUT_MS = 5000;

/** what the gate and the result tell the plan */
export interface OpenFacts {
  input?: ModelInput;
  modeler?: string;
  conflict?: true;
  /** the root id of the result's `_meta` */
  repo?: string;
  /** the folder the result names (OpenResult.folder) */
  folder?: string;
}

/** what a modeler loads, and what it falls back to */
export interface OpenPlan {
  load?: ModelInput;
  /** loaded instead when `load` fails (its read or its import) */
  fallback?: ModelInput;
  /** the root id bound after the load starts (lifecycle.bindRepo): the result's `_meta` one, only when the result
   *  names no folder */
  bind?: string;
  /** the model Claude opened in this modeler */
  opened?: string;
  /** the record the plan follows */
  record?: KnownModeler;
}

/** the tool input read from a folder exactly (the record's, or the one the open result names): in place of
 *  Claude's own root, which that folder is the resolution of, and never with a root id or an id of its own */
function fromFolder(input: ModelInput, folder: string): ModelInput {
  const next: ModelInput = { ...input, exactRoot: folder };
  delete next.root;
  delete next.repo;
  delete next.id;
  return next;
}

/** the record that decides, if any: known, for this id, and no conflict */
function recordFor(facts: OpenFacts, state: WidgetModelerStateWire | undefined): KnownModeler | undefined {
  if (facts.conflict || facts.modeler === undefined || !state?.known) return undefined;
  return state.modeler === facts.modeler ? state : undefined;
}

export function planOpen(facts: OpenFacts, state: WidgetModelerStateWire | undefined): OpenPlan {
  const record = recordFor(facts, state);
  if (record) {
    // the record's folder exactly: widget_modeler_state found its designiq.yml, and one gone since is refused
    const exactRoot = record.root;
    const opened = facts.input ? fromFolder(facts.input, exactRoot) : { path: record.opened, exactRoot };
    if (record.shows === record.opened) return { load: opened, opened: record.opened, record };
    return { load: { path: record.shows, exactRoot }, fallback: opened, opened: record.opened, record };
  }
  if (!facts.input) return {};
  // the folder the result names, which the process that answers may never have used, read exactly; its landing
  // adopts the root id that process names it by, so the `_meta` one is bound only where no folder is named
  const load = facts.folder !== undefined ? fromFolder(facts.input, facts.folder) : facts.input;
  return {
    load,
    ...(facts.repo !== undefined && facts.folder === undefined ? { bind: facts.repo } : {}),
    ...(facts.input.path !== undefined ? { opened: facts.input.path } : {}),
  };
}

/** the toast when the record's model cannot be read or opened: the modeler shows what Claude opened instead
 *  (`opened`), or, when that load failed too, nothing it could name (the failed load's card says why) */
export function restoreFailed(shows: string, opened?: string): ToastSpec {
  const why = "This modeler showed it last, but it cannot be opened now.";
  return {
    tone: "warning",
    title: `Could not reopen ${fileOf(shows)}`,
    detail: opened === undefined ? why : `${why} It shows ${fileOf(opened)}, the model Claude opened here.`,
    key: "restore",
  };
}

/** the lifecycle as the restore sees it */
export interface RestoreLifecycle {
  /** rejects with a LoadError */
  load(input: ModelInput): Promise<void>;
  bindRepo(repo: string): Promise<void>;
  document(): DocRef | undefined;
  state(): LifecycleState;
  /** resolves once no load runs (the user's Try again, say): a late result decides after it */
  settled(): Promise<void>;
}

export interface RestoreDeps {
  lifecycle: RestoreLifecycle;
  /** widget_modeler_state (bridge.ts widgetModelerState), which names no notation */
  state(modeler: string): Promise<WidgetModelerStateWire>;
  /** the root id the view's process names `folder` by (model_version with `exactRoot`, asked for `path`), to tell
   *  whether a canvas a late result finds was read from the folder the result names when the result carries no
   *  `_meta` root id; a rejection (the folder is gone, no answer) counts as another folder */
  folderId?(folder: string, path: string): Promise<string | undefined>;
  memory: ModelerMemory;
  toast(t: ToastSpec): void;
  /** a load that did not land (shell.ts showLoadFailure) */
  loadFailed(err: unknown): void;
  /** why a draft the notation's extras hold beside the canvas (the DMN Checks card's unsaved test case,
   *  SwitchHost.draft) keeps the canvas; undefined when there is none */
  draft?(): string | undefined;
  timers?: Timers;
  timeoutMs?: number;
}

export interface Restore {
  /** the gate opens: what it holds (core/open-gate.ts onOpen); settles once the first load did */
  open(opening: Opening): Promise<void>;
  /** the first input after an open that had none (onJoin) */
  join(input: ModelInput): void;
  /** the first result after an open that had none (onLate) */
  late(result: OpenResult): Promise<void>;
}

/** a canvas a restore may replace: nothing unsaved, in flight, waiting for a decision or read-only, and no
 *  draft beside it (a load would drop it, as a switch would: core/switch.ts holds a switch for it) */
const clean = (s: LifecycleState, draft: string | undefined): boolean =>
  draft === undefined && !s.dirty && !s.saving && !s.paused && !s.failed && !s.inactive;

export function createRestore(deps: RestoreDeps): Restore {
  const timers = deps.timers ?? realTimers;
  const timeoutMs = deps.timeoutMs ?? STATE_TIMEOUT_MS;
  const { lifecycle, memory } = deps;
  let input: ModelInput | undefined;
  let result: OpenResult | undefined;
  /** what the open's state call answered: undefined without an id, or when it failed or ran out of time */
  let answer: WidgetModelerStateWire | undefined;
  let planned = false;
  let loaded = false;
  let opening: Promise<void> = Promise.resolve();

  /** the record of `modeler`, or undefined when the call failed or took longer than the timeout */
  function stateOf(modeler: string): Promise<WidgetModelerStateWire | undefined> {
    return new Promise((resolve) => {
      const timer = timers.setTimeout(() => resolve(undefined), timeoutMs);
      deps.state(modeler).then(
        (state) => {
          timers.clearTimeout(timer);
          resolve(state);
        },
        () => {
          timers.clearTimeout(timer);
          resolve(undefined);
        },
      );
    });
  }

  /** load what the plan says; its fallback when that load failed (a read, or an import of a file changed outside) */
  async function run(plan: OpenPlan): Promise<void> {
    const load = plan.load;
    if (!load) return;
    loaded = true;
    try {
      const landing = lifecycle.load(load);
      // started while the read is in flight, as before: the landing compares the roots
      if (plan.bind !== undefined) lifecycle.bindRepo(plan.bind).catch(deps.loadFailed);
      await landing;
    } catch (err) {
      const fallback = plan.fallback;
      // a model that reads but no longer imports falls back too: its card would offer only a retry of the same file
      if (!(err instanceof LoadError && fallback)) return deps.loadFailed(err);
      let failed: { err: unknown } | undefined;
      try {
        await lifecycle.load(fallback);
      } catch (again) {
        failed = { err: again };
      }
      // said once the fallback settled: it names the model shown only when the canvas shows it
      const shown = lifecycle.document()?.path;
      deps.toast(restoreFailed(load.path ?? "", shown !== undefined && shown === fallback.path ? shown : undefined));
      if (failed) deps.loadFailed(failed.err);
    }
  }

  /** what the record or the input say Claude opened here; `unanswered`: the state call of `modeler` failed or ran
   *  out of time, which is no unknown record, so the landings follow the id (ModelerMemory.follow) */
  function remember(plan: OpenPlan, modeler: string | undefined, unanswered = false): void {
    if (plan.record && modeler !== undefined) return memory.adopt(modeler, plan.record);
    if (plan.opened !== undefined) memory.openedWith(plan.opened);
    if (unanswered && modeler !== undefined) memory.follow(modeler);
  }

  /** the root id the view's process names `folder` by, undefined when it refuses the folder or gives no answer */
  function folderIdOf(folder: string, path: string): Promise<string | undefined> {
    return deps.folderId ? deps.folderId(folder, path).catch(() => undefined) : Promise.resolve(undefined);
  }

  /**
   * A late result's read of a lone input that loaded nothing (its read failed: with several recent folders the
   * process that answered it found none of its own) or landed from another folder than the one the result names
   * (the view's process detected one of its own): the input from that folder, as a plan without a record reads it.
   * The `_meta` root id names the result's folder; without one the view's process names it (folderId), and a folder
   * it refuses or no answer counts as another. Claude's own root is no exception: the folder the result names is
   * the one the open resolved that root to (planOpen reads it in that root's place too), and a lone read by it may
   * have climbed to a parent folder's model. Only over a canvas that holds no work and that the user has not moved;
   * undefined otherwise. The caller waited for a load in flight (lifecycle.settled), so the canvas is that load's
   * outcome. A load that started while the check took its round trip (a Reload, the change probe's, a Try again) is
   * waited for too, and the check holds for what it landed on, the same model or nothing; a move, an edit or another
   * model meanwhile keeps the canvas.
   */
  async function reread(r: OpenResult): Promise<OpenPlan | undefined> {
    if (!input || r.folder === undefined) return undefined;
    const free = (): boolean => !memory.hasNavigated() && clean(lifecycle.state(), deps.draft?.());
    if (!free()) return undefined;
    const doc = lifecycle.document();
    if (doc !== undefined) {
      const id = r.repo ?? (await folderIdOf(r.folder, doc.path));
      if (id === doc.repo) return undefined;
      // a load that started while the check ran (a Reload, say) first: dropping the reread for it would keep the
      // other folder's model for good, since its Reload, Try again and autosave name that folder's root id
      await lifecycle.settled();
      // the user moved or edited meanwhile, or the canvas shows another model now: their canvas stays
      const now = lifecycle.document();
      if (!free() || (now !== undefined && (now.repo !== doc.repo || now.path !== doc.path))) return undefined;
    }
    return planOpen({ input, folder: r.folder }, undefined);
  }

  return {
    open(o) {
      input ??= o.input;
      result = o.result;
      opening = (async () => {
        const modeler = result?.conflict ? undefined : result?.modeler;
        const state = modeler !== undefined ? await stateOf(modeler) : undefined;
        answer = state;
        // an input that joined while the state call ran counts
        const plan = planOpen({ ...(input ? { input } : {}), ...result }, state);
        planned = true;
        remember(plan, modeler, state === undefined);
        await run(plan);
      })();
      return opening;
    },
    join(next) {
      if (!planned) {
        input ??= next;
        return;
      }
      // the open loaded something (the record's model): the input changes nothing
      if (loaded) return;
      input = next;
      // the open's result and answer, now with the input: no record decided (it would have loaded), so the input
      // reads from the folder the result names
      const plan = planOpen({ input: next, ...result }, answer);
      remember(plan, undefined);
      opening = run(plan);
    },
    async late(r) {
      // the open's load first: what the canvas shows and whether it is clean are its outcome
      await opening;
      const modeler = r.conflict ? undefined : r.modeler;
      // as planOpen: only a result that names no folder binds its `_meta` root id
      const bind = (): void => {
        if (r.repo !== undefined && r.folder === undefined) lifecycle.bindRepo(r.repo).catch(deps.loadFailed);
      };
      /** no record decides (no id, ids that disagree, no answer, known false): a lone input that loaded nothing or
       *  landed from another folder is read again from the folder the result names (reread); else the root id of a
       *  result that names no folder is bound, unless the user moved or a draft sits beside the model shown */
      const unrecorded = async (state: WidgetModelerStateWire | undefined): Promise<void> => {
        // no answer is no unknown record: the landings go to the id (follow), and the record learns what the canvas
        // shows, the model read again or the one it shows already
        const unanswered = modeler !== undefined && state === undefined;
        // a load the user started (Try again) first: what the canvas shows is its outcome, and no root id is bound
        // into its input while it reads
        await lifecycle.settled();
        const plan = await reread(r);
        if (plan) {
          remember(plan, modeler, unanswered);
          opening = run(plan);
          return opening;
        }
        if (unanswered) {
          memory.follow(modeler);
          const doc = lifecycle.document();
          if (doc) memory.moveTo(doc, "shown");
        }
        // the user moved, or a draft sits beside the model shown: reread left the canvas as it is, and so does the
        // bind, as on the record path. It would read the model shown again by a root id the view's process may never
        // have used (a card over the user's choice), and its load would drop the draft
        if (memory.hasNavigated() || (deps.draft?.() !== undefined && lifecycle.document() !== undefined)) return;
        bind();
      };
      if (modeler === undefined) return unrecorded(undefined);
      const state = await stateOf(modeler);
      const record = recordFor({ modeler }, state);
      if (!record) return unrecorded(state);
      // a load the user started (Try again, a switch) first: the restore decides on what it landed, never reads
      // over it, and a Try again that landed on the record's model from its folder is written, not read again
      await lifecycle.settled();
      const doc = lifecycle.document();
      if (clean(lifecycle.state(), deps.draft?.()) && !memory.hasNavigated()) {
        memory.adopt(modeler, record);
        // the canvas shows the record's model already, from its folder: nothing loads, but the record learns the
        // modeler shows it (a first word, so modeler_state no longer says it may not show in this client)
        if (doc?.repo === record.repo && doc.path === record.shows) return memory.moveTo(doc, "shown");
        memory.expect("shown");
        await run(planOpen({ ...(input ? { input } : {}), modeler }, record));
        return;
      }
      // the user moved, or the canvas holds work: the record follows the canvas, from the record's folder only;
      // the user's own switch landed (settled above), and one that failed leaves no document: the id is adopted at
      // the next landing from the record's folder. No root id is bound, as for a result without a record that names
      // a folder: the record names the folder, a bind would read the user's model again from a root id this process
      // may never have used (item 2), and a canvas that holds work is never read over
      if (!doc) return memory.adoptOnLanding(modeler, record);
      if (doc.repo !== record.repo) return;
      memory.adopt(modeler, record);
      memory.moveTo(doc, "open");
    },
  };
}
