/**
 * The editor of ONE model node (EmbeddedEditor), handed to the board at once. The board has no
 * loading look and no retry, so the node does both itself:
 * - Its file: it opens the model's own live room (EditorContext.linkedFiles, the shell's one
 *   linked socket) once the shell lists the path, since a room of a path that is no model would
 *   start a new, empty file. A node whose file the list lacks has the list loaded anew once
 *   first, since the shell is told of no model created elsewhere (ModelPaths.recheck); one whose
 *   file is not there then says so and is asked for again when the list changes; one whose model
 *   moved follows it (a moved notice of its room, or a list the shell loaded anew for it:
 *   ModelPaths.relocation). What its session holds then goes with it: the node that opens the
 *   new path carries into its room what that room lacks (CarriedEdits), an edit made just
 *   before the move and still on its way, which the old room never got. So does a node the
 *   board moves to the new path itself (the Live Host rewrote the board while this one's
 *   sockets were down, so no notice came): the board destroys it with no relocate before.
 * - Its editor: the PRODUCT editor of the notation (product-mount.ts), unmodified, into a child of
 *   the node's element, once the room has synced: a live session's text arrives after it opened,
 *   and an editor mounted before would import nothing.
 * - ready: the first import the editor drew (SyncOptions.onImported), and one task more for the
 *   first fit the Miragon editors schedule then.
 * - Keys and presence: only while the node is armed and its board on screen. Every product editor
 *   binds its chrome keys on the document and asks EditorContext.visibility whether its canvas is
 *   on screen: here that is "armed", so of all the editors on a board only the armed one acts. The
 *   person is announced in the model's room (LinkedFiles.present) only while they edit it there,
 *   and not while the shell shows the board's source instead.
 * - Undo: the model's own, across a peer's change as on its page (SyncOptions.undo, review M71),
 *   told about as the shell tells it (EditorContext.undoNotices) under the model's own noun. The
 *   board's history keys stay off an armed node, whose body takes the keys (`nokey`).
 * - Its room closed: a restart closes every room over the open socket before it ends it, and the
 *   session rejoins on the next one, so the node says it loads and turns ready again at the next
 *   sync, its editor and what it holds kept. It fails only on a close nothing brings back (a
 *   history the room refuses, the size limit, a file that is gone) or a room that is not taken
 *   back while the socket stays up (watchClosedRoom). It failed at every close before, and
 *   stayed failed after each deploy until the page was reloaded.
 * - Its room refused: a socket refused at the connection cap, or a sign-in a later one lifts
 *   (the person's session ended, the person's connection cap), is waited out, before the first
 *   sync as after it; the shell says why (lib/linked-files.ts). A file that is gone says so in
 *   place, takes no input and follows where the model went; any other refusal fails the node.
 *   A refusal at a rejoin after the first sync said nothing before: the node read Live, and
 *   what was typed in it went nowhere.
 * - The end: the editor first, then the session it was bound to, one task after destroy(): what
 *   the editor committed last is still on its way to the room then. What is still on its way
 *   when the node goes (a session that syncs, an editor that loads) is closed when it arrives,
 *   and `closed` says when nothing of the node is bound any more.
 * Node-loadable: the shell's parts and the product editor are injected.
 */
import {
  DOC_TOO_LARGE,
  HISTORY_RENEWED,
  isGoneRefusal,
  isUnreadableRefusal,
  SESSION_EXPIRED,
  STALE_HISTORY,
  TOO_MANY_CONNECTIONS,
} from "@designiq/contracts/live";
import { type CarriedState, carriedState, carryInto, type LiveSession, SyncTimeoutError } from "@designiq/live-client";
import { byExtension } from "@designiq/notations";
import type { EmbeddedEditor, EmbeddedEditorContext } from "@miragon/board-renderer";

import { watchClosedRoom } from "../../lib/connection-state.ts";
import type { EditorContext, LayerVisibility, LinkedFiles, MountedEditor } from "../registry.ts";
import { modelStateLine } from "./model-state.ts";
import type { ModelTexts } from "./model-texts.ts";
import type { ModelPaths } from "./models.ts";
import { modelPresence } from "./presence.ts";
import type { ProductMount } from "./product-mount.ts";
import { releaseDiagramJs } from "./release.ts";

/** a linked model that does not sync within this time counts as failed: its node says so. Not
 *  while the Live Host refuses its socket at the connection cap: the provider keeps trying, and the
 *  shell says why (lib/linked-files.ts refused) */
export const LINK_TIMEOUT_MS = 20_000;

export interface OpenModelDeps {
  /** the BOARD's context: its repository, the shell's notices, its layer's visibility, the model list */
  readonly ctx: Pick<
    EditorContext,
    "repo" | "onSyncError" | "onActionFailed" | "models" | "visibility" | "undoNotices"
  >;
  readonly linkedFiles: LinkedFiles;
  readonly product: ProductMount;
  readonly paths: ModelPaths;
  readonly texts: ModelTexts;
  /** the board's log for what no person needs to read (an editor call that threw) */
  readonly log?: (line: string) => void;
  /** how long a room closed over a socket that stays up may wait to be taken back (tests) */
  readonly closedRoomWaitMs?: number;
  /** what the board's nodes held when they went, for the node opened next with their id (one per
   *  board: createBoardHost). Absent: a node's session ends with it, what it held included */
  readonly carried?: CarriedEdits;
}

/**
 * A board's nodes follow a renamed or moved model to its new path: the board destroys the node at
 * the old path and opens one with the same id at the new one, after the node relocated (the Live
 * Host's notice, a list loaded anew) or when the Live Host rewrote the board while this board's
 * sockets were down (no notice came then). The Live Host closes the old room right after its
 * notice, so an edit made in the node just before (still on its way, or made while the notice
 * travelled, or while the sockets were down) never reached the room whose state became the new
 * one's: it went with the old node's session, and the leave guard stopped asking.
 *
 * A node that goes while its session holds changes the room has not confirmed keeps that session
 * open here instead of ending it: the shell still counts what it holds (the leave guard asks), and
 * it sends them once its room is back and ends then. The node opened next with the same id takes
 * its state and carries into its own room what that room lacks once it synced (carryInto of
 * @designiq/live-client, which refuses a foreign history), as the shell's own editor does for its
 * document (lib/carry-over.ts); the kept session ends then. Two nodes of one model each keep theirs.
 * The rest end with the board's linked socket.
 */
export interface CarriedEdits {
  /** the session of the node `nodeId` that went holding changes its room has not confirmed */
  keep(nodeId: string, session: LiveSession): void;
  /** the states of what was kept for `nodeId`, once: their sessions end */
  take(nodeId: string): CarriedState[];
}

export function carriedEdits(): CarriedEdits {
  const kept = new Map<string, Array<{ session: LiveSession; off: () => void }>>();
  const drop = (nodeId: string, entry: { session: LiveSession; off: () => void }): void => {
    const rest = (kept.get(nodeId) ?? []).filter((one) => one !== entry);
    if (rest.length > 0) kept.set(nodeId, rest);
    else kept.delete(nodeId);
  };
  return {
    keep(nodeId, session) {
      const entry = { session, off: () => undefined as void };
      kept.set(nodeId, [...(kept.get(nodeId) ?? []), entry]);
      // its room came back and confirmed them: nothing is left to carry
      entry.off = session.onUnsynced((count) => {
        if (count > 0) return;
        entry.off();
        drop(nodeId, entry);
        session.destroy();
      });
    },
    take(nodeId) {
      const entries = kept.get(nodeId) ?? [];
      kept.delete(nodeId);
      return entries.map(({ session, off }) => {
        off();
        const state = carriedState(session.doc);
        session.destroy();
        return state;
      });
    },
  };
}

/** the wait for the first sync ended in a refusal no later sign-in lifts */
class RoomRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(refusalLine(reason));
    this.reason = reason;
  }
}

export interface OpenedModel extends EmbeddedEditor {
  /** settles once the node let go of everything after destroy(): its editor and its session */
  readonly closed: Promise<void>;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** a sign-in refusal a later sign-in lifts: the person's session ended (a new sign-in signs the
 *  board's rooms in again), or the person holds too many connections (lib/linked-files.ts retries) */
const passing = (reason: string): boolean => reason === SESSION_EXPIRED || reason === TOO_MANY_CONNECTIONS;

/** what a node whose room the Live Host refused for good says after its line */
function refusalLine(reason: string): string {
  if (isGoneRefusal(reason)) return `${reason}.`;
  if (isUnreadableRefusal(reason)) return reason;
  return `Access denied: ${reason}`;
}

/** the next answer to the room's sign-in (a sync or a refusal), or the node's end: a wait that
 *  never loops on a refusal it already had */
function nextAnswer(linked: LiveSession, ended: Promise<void>): Promise<void> {
  return new Promise<void>((resolve) => {
    const offs: Array<() => void> = [];
    const done = (): void => {
      for (const off of offs.splice(0)) off();
      resolve();
    };
    offs.push(linked.onSynced(done), linked.onSignInRefused(done));
    void ended.then(done);
  });
}

/** what a close of the room nothing brings back says, or undefined for a close the session
 *  rejoins after (a restart's) */
function finalClose(reason: string): string | undefined {
  if (reason === STALE_HISTORY) return "It was replaced while this board was away. Reload the page.";
  if (reason === HISTORY_RENEWED) {
    return "The Live Host renewed its history while this board was away. Reload the page.";
  }
  if (reason === DOC_TOO_LARGE) return "It reached the Live Host's size limit, so the latest change was not saved.";
  if (isGoneRefusal(reason)) return `${reason}.`;
  return undefined;
}

export function openModel(context: EmbeddedEditorContext, deps: OpenModelDeps): OpenedModel {
  const { element, path } = context;
  const { ctx, linkedFiles, product, paths, texts } = deps;
  const log = deps.log ?? ((line: string) => console.debug("[board]", line));
  const doc = element.ownerDocument;
  // board.css's rules are opt-in by this attribute
  element.dataset.embed = "designiq";
  const host = doc.createElement("div");
  // the product's stylesheets are scoped under its canvas class (bpmn-io-theme.css, vendor-css.ts)
  host.className = `board-model-editor ${product.canvasClassName}`;
  // a view without a focusable canvas of its own (a decision table) still takes the keys when armed
  host.tabIndex = -1;
  element.append(host);
  const state = modelStateLine(element);
  state.show("loading");

  /** destroy() was called */
  let ended = false;
  let session: LiveSession | undefined;
  /** what ends with the session: its listeners and its text in the reference parsing */
  const sessionOffs: Array<() => void> = [];
  let editor: MountedEditor | undefined;
  /** the product editor is on its way: what goes, goes once it is there */
  let mounting = false;
  let closeAfterMount = false;
  /** wakes a start that waits for its session to sync, when that session goes */
  let wake: (() => void) | undefined;
  /** a first import was drawn: an invalid or gone line then stands over the last canvas */
  let drawn = false;
  /** the Live Host said the model moved: the room's close that follows is no failure */
  let moved = false;
  /** where the model went is being looked up (ModelPaths.relocation), once at a time */
  let following = false;
  /** the person is announced in the session's room */
  let announced = false;
  /** the session's changes its room has not confirmed */
  let unsynced = 0;
  /** the Live Host refused the session's room as gone: the node says so until it synced again */
  let refusedGone = false;
  let wantsFocus = false;
  const shown = new Set<() => void>();

  let settle!: () => void;
  let fail!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  // only the board's own registry reads it: a failure that nobody waits for is said in the element
  ready.catch(() => undefined);
  let closedNow!: () => void;
  const closed = new Promise<void>((resolve) => (closedNow = resolve));

  const contained = (what: string, call: () => void): void => {
    try {
      call();
    } catch (error) {
      log(`${path}: ${what} failed: ${messageOf(error)}`);
    }
  };

  // KEYS: what the product editor asks before it takes a key on the document
  const armed = (): boolean => !ended && context.armed() && (ctx.visibility?.visible() ?? true);
  const tellShown = (): void => {
    for (const listener of [...shown]) contained("a visibility listener", listener);
  };
  const visibility: LayerVisibility = {
    visible: armed,
    onChange(listener) {
      shown.add(listener);
      return () => void shown.delete(listener);
    },
  };
  // PRESENCE: announced in the model's room only while the node is armed and its board on screen;
  // a preview is nowhere in it, and is told nothing when the board hides or shows
  const present = (now: boolean): void => {
    const linked = session;
    if (!linked || now === announced) return;
    announced = now;
    contained("the presence", () => {
      if (!now) linked.setCanvasPresence(null);
      linkedFiles.present(linked, now);
    });
  };
  // the board destroys this node and opens one at the new path with the same id: what the
  // session holds that its room has not confirmed goes on there (CarriedEdits, at the end)
  const relocate = (to: string): void => {
    if (ended || to === path) return;
    context.relocate(to);
  };

  /** the editor first (it unbinds), then the session it was bound to; deferred while one mounts */
  const close = (): void => {
    if (mounting) {
      closeAfterMount = true;
      return;
    }
    closeAfterMount = false;
    wake?.();
    const gone = editor;
    editor = undefined;
    if (gone) {
      // its canvas goes with it: a node opened again draws anew
      drawn = false;
      delete element.dataset.modelDrawn;
    }
    const offs = sessionOffs.splice(0);
    const linked = session;
    session = undefined;
    announced = false;
    const end = (): void => {
      if (gone) contained("the editor's destroy()", () => gone.destroy());
      for (const off of offs) contained("a session listener's removal", off);
      // a node that goes holding changes its room has not confirmed (its model moved, the socket
      // is down): its session stays open for them, for the node opened next with its id
      if (linked && ended && unsynced > 0 && deps.carried) {
        const { carried } = deps;
        contained("keeping what the session holds", () => carried.keep(context.nodeId, linked));
      } else if (linked) contained("the session's destroy()", () => linked.destroy());
      if (!ended) return;
      state.remove();
      host.remove();
      delete element.dataset.embed;
      closedNow();
    };
    // the node goes: bpmn-js and dmn-js export a commit a few microtasks after it (what release()
    // committed right before, an open label; a decision-table cell, which commits as it is
    // typed). The export reaches the room only while the editor is bound and its session open,
    // so both go one task later, and the shell ends the linked socket only after `closed`. A
    // relocate calls no release(): an open label there is not committed, and the Live Host
    // closes the room the model left anyway
    if (ended && gone) setTimeout(end, 0);
    else end();
  };
  const failed = (error: unknown): void => {
    if (ended) return;
    state.show("failed", messageOf(error));
    fail(error instanceof Error ? error : new Error(messageOf(error)));
    close();
  };
  /**
   * The Live Host refused the room for good (its reason): a file that is gone (renamed, moved or
   * deleted while this board's sockets were down) says so in place and takes no input, and the
   * node follows where the model went; what its session holds stays with it until then (a node
   * that relocates carries it on). Any other refusal fails the node.
   */
  const refusedForGood = (linked: LiveSession, reason: string): void => {
    if (ended || session !== linked || moved) return;
    if (!isGoneRefusal(reason)) return failed(new Error(refusalLine(reason)));
    host.inert = true;
    // nothing was drawn, nothing could be typed: the session has nothing to keep, and the node
    // opens anew once the list has the path again. Else the session stays with its canvas, and
    // a list older than the refusal gives it no input back
    if (!drawn && !mounting && !editor) close();
    else refusedGone = true;
    state.show("gone");
    void follow();
  };

  /** the model's text holds what its canvas cannot show (review H17): its canvas saves nothing meanwhile */
  let lossy: string | null = null;
  const childContext = (linked: LiveSession): EditorContext => {
    const { fitInsets } = product;
    // a new binding starts from a text it has not judged yet
    lossy = null;
    return {
      ytext: linked.content,
      doc: linked.doc,
      repo: ctx.repo,
      docPath: path,
      onSyncError: (message) => ctx.onSyncError(`${path}: ${message}`),
      // the first import failed: the node keeps its place and says so (the shell would show the text)
      onImportFailed: (message) => {
        // a node that goes, or failed while its editor mounted, keeps what it says
        if (ended || closeAfterMount) return;
        state.show("invalid", message);
        fail(new Error(message));
      },
      sync: {
        awareness: linked.awareness,
        onUnrenderable: (message) => {
          if (ended || closeAfterMount) return;
          if (message !== null) state.show("invalid", message);
          else if (state.current() === "invalid") state.show(drawn ? "ready" : "loading");
        },
        // told before onImported of the same import, which keeps saying it
        onLossy: (message) => {
          if (ended || closeAfterMount) return;
          lossy = message;
          if (message !== null) state.show("invalid", message);
          else if (state.current() === "invalid") state.show(drawn ? "ready" : "loading");
        },
        onImported: () => {
          // an editor that draws inside its mount, after its room was closed, is destroyed once
          // it is there: the node says it failed, not that it is ready
          if (ended || closeAfterMount) return;
          if (state.current() !== "gone") {
            if (lossy === null) state.show("ready");
            else state.show("invalid", lossy);
          }
          if (drawn) return;
          drawn = true;
          element.dataset.modelDrawn = "true";
          // the first fit a Miragon editor schedules after its import (setTimeout 0, diagramView) is part of it
          setTimeout(settle, 0);
        },
        // bpmn-js and the DRD fit edge to edge without it, under their own palette
        ...(fitInsets ? { fitInsets: () => fitInsets(host) } : {}),
        // the undo keys in the node reach back across a peer's change, as on the model's page,
        // and the toasts say whose change it was in this model (review M71)
        ...(ctx.undoNotices ? { undo: ctx.undoNotices(byExtension(path)?.noun.singular ?? "model") } : {}),
      },
      onBadgeClick: () => undefined,
      onSelectionChanged: () => undefined,
      visibility,
      presence: modelPresence(linked, armed),
      ...(ctx.onActionFailed ? { onActionFailed: ctx.onActionFailed } : {}),
      ...(ctx.models ? { models: ctx.models } : {}),
    };
  };

  /** the shell's list (again): opens a node whose file it lists, follows or marks one it lacks */
  const onList = (): void => {
    if (ended) return;
    const listed = paths.listed(path);
    if (listed === false) {
      // a change of a canvas whose file is gone could not be written
      host.inert = true;
      void follow();
      return;
    }
    // a list that still has a file the Live Host refused as gone is older than the refusal
    if (listed !== true || refusedGone) return;
    host.inert = false;
    // a node whose file could not be opened is asked for again when the list has its path
    if (!session && !mounting) void start();
    else if (state.current() === "gone") state.show(drawn ? "ready" : "loading");
  };

  /** the node's file is not listed: created after the list loaded (a list loaded anew has it),
   *  the node opens it; moved (a notice, or a list loaded anew confirms it), the node follows;
   *  deleted, or not confirmed, it keeps its place and says so */
  const follow = async (): Promise<void> => {
    if (ended || following) return;
    if (paths.movedTo(path) === undefined) {
      const load = paths.recheck(path, context.nodeId);
      if (!load) return void state.show("gone");
      following = true;
      state.show("loading");
      await load;
      following = false;
      // the list loaded anew: opened, followed where it names the model elsewhere, or gone
      return onList();
    }
    following = true;
    state.show("loading");
    const to = await paths.relocation(path, context.nodeId).catch(() => undefined);
    following = false;
    if (ended) return;
    if (to !== undefined) return relocate(to);
    if (paths.listed(path) === false) state.show("gone");
    else onList();
  };

  const start = async (): Promise<void> => {
    if (ended || session || mounting) return;
    const listed = paths.listed(path);
    if (listed !== true) {
      // a room of a path that is no model would be a new, empty file: opened only once listed
      if (listed === false) void follow();
      return;
    }
    let linked: LiveSession;
    try {
      linked = linkedFiles.open(path);
    } catch (error) {
      // where the Live Host said the model moved, and the shell's list does not have it yet (the
      // shell opens listed models only): the node waits for the list, which asks again
      if (ctx.models?.paths()?.has(path) === false) state.show("loading");
      else failed(error);
      return;
    }
    session = linked;
    refusedGone = false;
    // a room closed over a socket that stays up, never taken back: the node fails
    const closedRoom = watchClosedRoom({
      stranded: () => {
        if (session === linked)
          failed(new Error("The Live Host closed it and has not taken it back. Reload the page."));
      },
      ...(deps.closedRoomWaitMs !== undefined ? { waitMs: deps.closedRoomWaitMs } : {}),
    });
    /** the room was closed for a restart: the next sync takes it back */
    let rejoining = false;
    /** the Live Host refused the socket at its connection cap, and the room has not synced since */
    let refusedAtCap = false;
    /** the Live Host refused the room's sign-in or load (its reason), and it has not synced since */
    let signInRefusal: string | undefined;
    /** the room synced once: the editor is (being) mounted */
    let syncedOnce = false;
    unsynced = 0;
    sessionOffs.push(
      // renamed or moved while the board has it open: the Live Host says where it went, then closes the room
      linked.onMoved((notice) => {
        if (ended || session !== linked) return;
        moved = true;
        paths.moved(path, notice.to);
        relocate(notice.to);
      }),
      linked.onDocClose((reason) => {
        if (moved || session !== linked) return;
        const final = finalClose(reason);
        if (final !== undefined) return failed(new Error(final));
        // a restart: the session rejoins on the next socket, the editor and its changes stay
        rejoining = true;
        if (state.current() === "ready") state.show("loading");
        closedRoom.closed();
      }),
      linked.onOnline((online) => closedRoom.online(online)),
      linked.onRefused(() => (refusedAtCap = true)),
      linked.onSignInRefused((reason) => {
        refusedAtCap = false;
        signInRefusal = reason;
        // before the first sync the wait below answers it
        if (syncedOnce && !passing(reason)) refusedForGood(linked, reason);
      }),
      linked.onUnsynced((count) => (unsynced = count)),
      linked.onSynced(() => {
        refusedAtCap = false;
        signInRefusal = undefined;
        if (refusedGone && session === linked) {
          refusedGone = false;
          host.inert = false;
          if (state.current() === "gone") state.show(drawn ? "ready" : "loading");
        }
        closedRoom.synced();
        if (!rejoining) return;
        rejoining = false;
        if (state.current() === "loading" && drawn) state.show("ready");
      }),
      () => closedRoom.dispose(),
    );
    state.show(drawn ? "ready" : "loading");
    try {
      const woken = new Promise<void>((resolve) => (wake = resolve));
      for (;;) {
        try {
          await Promise.race([linked.whenSynced(LINK_TIMEOUT_MS), woken]);
          break;
        } catch (error) {
          if (ended || session !== linked) throw error;
          // refused at its sign-in, which whenSynced answers at once from then on: one a later
          // sign-in lifts waits for that sign-in's answer, never in a loop of rejections (it
          // looped in microtasks, and the tab froze); any other refusal is final
          if (signInRefusal !== undefined) {
            if (!passing(signInRefusal)) throw new RoomRefused(signInRefusal);
            await nextAnswer(linked, woken);
            continue;
          }
          // a wait that ran out while the Live Host refuses the socket at its connection cap is
          // no failure: the provider keeps trying, and a connection closed elsewhere lets this
          // one in (it failed after the wait before, and stayed failed once one was free)
          if (error instanceof SyncTimeoutError && refusedAtCap) continue;
          throw error;
        }
      }
    } catch (error) {
      if (session !== linked) return;
      if (error instanceof RoomRefused) refusedForGood(linked, error.reason);
      else failed(error);
      return;
    } finally {
      wake = undefined;
    }
    if (ended || session !== linked) return;
    syncedOnce = true;
    // opened where a model moved to: what the node held at its old path and this room lacks
    for (const state of deps.carried?.take(context.nodeId) ?? []) {
      if (carryInto(linked.doc, state) === "diverged") {
        ctx.onSyncError(
          `${path}: the edits made on the board just before the model moved could not be carried over, ` +
            "as its history changed meanwhile. Check the model and make them again if they are missing.",
        );
      }
    }
    present(armed());
    sessionOffs.push(texts.add(path, linked.content));
    mounting = true;
    let mounted: MountedEditor | undefined;
    let failure: unknown;
    try {
      mounted = await product.mount(host, childContext(linked));
    } catch (error) {
      failure = error ?? new Error("the editor could not be mounted");
    } finally {
      mounting = false;
    }
    editor = mounted;
    if (ended || closeAfterMount) return close();
    if (failure !== undefined) return failed(failure);
    if (wantsFocus && context.armed()) contained("the editor's focus()", () => editor?.focus?.());
  };

  // moved while this board did not have it open, or not rewritten: followed; deleted: kept in place
  const offModels = paths.onChange(onList);
  const offArmed = context.onArmedChange(() => {
    present(armed());
    tellShown();
  });
  // the shell shows the board's source instead, or the board again
  const offShown = ctx.visibility?.onChange(() => {
    present(armed());
    tellShown();
  });
  // not inside the board's open(): a node whose model moved relocates, which the board takes as a
  // write of its own
  queueMicrotask(() => void start());

  return {
    ready,
    closed,
    // before a disarm (still armed, in the layer), and before destroy() of a node that goes armed
    release() {
      if (editor) releaseDiagramJs(element);
    },
    // after the move into the layer, and for a node that is armed from its first moment
    focus() {
      wantsFocus = true;
      if (editor) contained("the editor's focus()", () => editor?.focus?.());
      if (!element.contains(doc.activeElement)) host.focus({ preventScroll: true });
    },
    destroy() {
      if (ended) return;
      ended = true;
      offModels();
      offArmed();
      offShown?.();
      shown.clear();
      close();
    },
  };
}
