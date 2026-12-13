/**
 * What a designIQ local modeler remembers of where it is (docs/local-designiq-design.md
 * "Widget changes" 10 and 11): the model Claude opened in it, what it shows,
 * the models it showed before (the record's `back`, which the menu's Back
 * walks), and, when the open result named a modeler id the server
 * keeps a record of, every landing written there (widget_modeler_moved), so
 * a modeler mounted again after a chat reload shows what this one showed
 * last (core/restore.ts).
 *
 * The write rules: the first landing of a mount writes `shown` (it is no
 * navigation: a restore, or the model Claude opened); a later landing writes
 * only when its path changed, as the move its load came by: the user's own
 * load says so as it starts (`navigated`: `back` for the menu's Back, else
 * `open` for Open…, New…, a switch, the origin line), whatever an earlier
 * load expected, so a model opened while Back's read runs is written as the
 * open it is; a load the user did not start lands as expected (`expect`) or
 * else as an `open`. A Back whose load failed takes its word back. An id a
 * late result adopted after the mount landed is owed one write: the next
 * landing goes out whatever its path (a restore whose read failed lands
 * again on the model shown before, which the record does not name). When
 * the user moved in this mount before the record came, the models the
 * mount showed go out first, oldest first, as the opens they were, so the
 * record keeps this mount's steps ahead of its own and Back walks them as
 * it would without a record.
 * Reload, Try again, the change probe and a bindRepo reload land on the same
 * path and write nothing. Writes go out one at a time and a failed one is
 * dropped: the record is a convenience, never a reason to fail. A refusal
 * that says the record is not this modeler's (designIQ local's
 * `modeler/unknown` or `modeler/other-folder`, recognised by its words, since
 * an app-only result carries no code) drops the id for this mount.
 *
 * An id whose record could not be asked for (the state call failed or ran
 * out of time) is followed without a record: the canvas shows what Claude
 * opened, and its landings are written all the same, so a record that
 * still names an earlier mount's model learns what this one shows.
 *
 * Without an id the mirror still moves, by the same nextHistory the server
 * runs (@designiq/contracts/modeler), so the origin line and Back work the
 * same in a modeler designIQ keeps no record of.
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetModelerMovedArgs, WidgetModelerStateWire } from "@designiq/contracts/live-host";
import { type ModelerHistory, type ModelerVia, nextHistory } from "@designiq/contracts/modeler";

import type { DocRef } from "./lifecycle.ts";

/** a record the server keeps: what `widget_modeler_state` answers for a known modeler */
export type KnownModeler = Extract<WidgetModelerStateWire, { known: true }>;

/**
 * The words of designIQ local's refusals of a move that say the record is not
 * this modeler's (apps/local app-tools.ts: `modeler/unknown`, its record gone
 * or never kept here, and `modeler/other-folder`): the id is dropped for this
 * mount. Any other failure (no connection, a key rotated, a file gone) keeps it.
 */
export const DROPS_THE_ID: readonly string[] = [
  "this computer knows no modeler with that id.",
  "this modeler shows models of another folder.",
];

export interface ModelerMemoryDeps {
  /** the registry notation of a model path a move names: the widget's own,
   *  or on designIQ local's one widget the path's own (a late record replays
   *  paths of other notations) */
  notationOf: (path: string) => string;
  /** widget_modeler_moved (bridge.ts widgetModelerMoved) */
  moved(args: Omit<WidgetModelerMovedArgs, "widgetKey">): Promise<WidgetModelerStateWire>;
  /** when a move happened (the mirror's visits) */
  now?: () => Date;
}

export interface ModelerMemory {
  /** the modeler id whose record the landings are written to, while the server keeps it */
  id(): string | undefined;
  /** the server keeps `record` of `id`: landings are written there from now on, and the mirror is the record's */
  adopt(id: string, record: KnownModeler): void;
  /** a late result's record while a load is in flight or failed (no document): adopted at the next landing that
   *  reads from the record's folder, and that landing is written */
  adoptOnLanding(id: string, record: KnownModeler): void;
  /** no record: the path Claude opened in this modeler (the tool input's) */
  openedWith(path: string): void;
  /** the open result names `id`, but its record could not be asked for (the state call failed or ran out of time):
   *  the canvas shows what Claude opened, as without a record, and its landings are written to `id` all the same,
   *  so the record follows the canvas; the server's refusal drops an id that is not this modeler's */
  follow(id: string): void;
  /** the next landing on another path came this way (the origin line's open, a late result's restore); undefined
   *  takes back the word of a load that failed (Back's), so the next landing (Try again) is an `open` again */
  expect(via: ModelerVia | undefined): void;
  /** the lifecycle landed on `doc` (LifecycleDeps.onLanded) */
  landed(doc: DocRef): void;
  /** record that the modeler shows `doc` now, which came `via` (a late result adopts the id over the user's move) */
  moveTo(doc: DocRef, via: ModelerVia): void;
  /** the user started a load in this mount (a switch, New…, the origin line: `open`; the menu's Back: `back`):
   *  its landing is written as `via`, whatever an earlier load expected, and a late result restores nothing over it */
  navigated(via?: "open" | "back"): void;
  hasNavigated(): boolean;
  /** how many loads the user started in this mount: Back gives up once another one started while it saved or
   *  checked the models before (core/models-actions.ts) */
  navigations(): number;
  /** the model Claude opened in this modeler: the record's, else the tool input's */
  opened(): string | undefined;
  /** what the modeler shows, the models it showed before and its visits, as far as this mount knows */
  history(): ModelerHistory | undefined;
  /** the models it showed before, newest first (the record's `back`) */
  back(): readonly string[];
  /** stop writing for this mount */
  drop(): void;
  /** the id, the record, the opened model or the history changed */
  onChange(cb: () => void): () => void;
  /** every write sent so far has settled */
  settled(): Promise<void>;
}

export function modelerMemory(deps: ModelerMemoryDeps): ModelerMemory {
  const now = deps.now ?? (() => new Date());
  let id: string | undefined;
  let opened: string | undefined;
  let mirror: ModelerHistory | undefined;
  let intent: ModelerVia | undefined;
  let first = true;
  let shown: string | undefined;
  /** an id adopted after this mount landed: the record does not know yet what the canvas shows */
  let owed = false;
  /** a late result's record, adopted at the next landing from its folder */
  let waiting: { id: string; record: KnownModeler } | undefined;
  /** a late record adopted after the user moved in this mount: the models this mount showed, oldest first, written
   *  as the opens they were ahead of the next move, so the record keeps them before its own */
  let replay: string[] = [];
  let navigations = 0;
  let queue: Promise<void> = Promise.resolve();
  let writing = 0;
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const cb of [...listeners]) cb();
  };

  function write(args: Omit<WidgetModelerMovedArgs, "widgetKey">): void {
    writing++;
    queue = queue.then(async () => {
      try {
        // dropped meanwhile: the record is not this modeler's
        if (id !== args.modeler) return;
        const answer = await deps.moved(args);
        // the newest write's answer is the record: its `back` is the one a remount follows, and Back's
        if (writing === 1 && answer.known && mirror && answer.shows === mirror.shows && id === args.modeler) {
          const back = [...answer.back];
          const same = back.length === mirror.back.length && back.every((path, i) => path === mirror!.back[i]);
          mirror = { ...mirror, back };
          if (!same) changed();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (id === args.modeler && DROPS_THE_ID.some((words) => message.includes(words))) {
          id = undefined;
          changed();
        }
      } finally {
        writing--;
      }
    });
  }

  /** one move of the mirror, written to the record while there is one */
  function step(repo: string, path: string, via: ModelerVia, at: string): void {
    mirror = mirror ? nextHistory(mirror, { via, path, at }) : { shows: path, back: [], visits: [{ path, at }] };
    if (id !== undefined) write({ modeler: id, notation: deps.notationOf(path), repo, path, via });
  }

  function moveTo(doc: DocRef, via: ModelerVia): void {
    const at = now().toISOString();
    // the models this mount showed before a late record came (the one the canvas shows is this move's own)
    const before = replay.at(-1) === doc.path ? replay.slice(0, -1) : replay;
    replay = [];
    for (const path of before) if (path !== mirror?.shows) step(doc.repo, path, "open", at);
    step(doc.repo, doc.path, via, at);
    shown = doc.path;
    owed = false;
    changed();
  }

  function adopt(next: string, record: KnownModeler): void {
    waiting = undefined;
    id = next;
    opened = record.opened;
    // the user moved before the record came: what this mount showed goes ahead of the record's own (moveTo), as
    // a modeler without a record keeps it; a mount that only showed what it opened has nothing to add
    replay = !first && navigations > 0 && mirror ? [...mirror.back].reverse().concat(mirror.shows) : [];
    mirror = { shows: record.shows, back: [...record.back], visits: mirror?.visits ?? [] };
    // a late result: the next landing is written, on the path shown before too
    owed = !first;
    changed();
  }

  return {
    id: () => id,
    adopt,
    adoptOnLanding(next, record) {
      waiting = { id: next, record };
    },
    openedWith(path) {
      if (opened === path) return;
      opened = path;
      changed();
    },
    follow(next) {
      waiting = undefined;
      if (id === next) return;
      id = next;
      changed();
    },
    expect(via) {
      intent = via;
    },
    landed(doc) {
      // the load a late result waited for (the user's own switch, say) reads from the record's folder
      if (waiting && doc.repo === waiting.record.repo) adopt(waiting.id, waiting.record);
      const via = first ? "shown" : doc.path !== shown || owed ? (intent ?? "open") : undefined;
      first = false;
      // a landing on the same path (Reload, the change probe, a bindRepo reload) is no move
      if (via === undefined) return;
      intent = undefined;
      moveTo(doc, via);
    },
    moveTo,
    navigated(via = "open") {
      navigations++;
      // the newest load the user started says how it came: Back's word, the origin line's or one left over (a
      // restore whose read failed) is no longer the move
      intent = via;
    },
    hasNavigated: () => navigations > 0,
    navigations: () => navigations,
    opened: () => opened,
    history: () => mirror,
    back: () => mirror?.back ?? [],
    drop() {
      waiting = undefined;
      replay = [];
      if (id === undefined) return;
      id = undefined;
      changed();
    },
    onChange(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    settled: async () => {
      let seen: Promise<void> | undefined;
      while (seen !== queue) {
        seen = queue;
        await seen;
      }
    },
  };
}
