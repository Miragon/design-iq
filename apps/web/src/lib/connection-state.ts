/**
 * The live editor's connection state (components/live-editor.tsx), as plain
 * functions the editor runs and test/connection-state.test.ts pins:
 *
 * - shownStatus: the room's own state, and Reconnecting while the socket of
 *   the rooms a board shows in place has dropped, or Too many connections
 *   while the Live Host refuses it at its connection cap (lib/linked-files.ts);
 * - editorHolds: what the editor holds that the Live Host has not confirmed,
 *   for the unload guard, the route blocker and the sign-out
 *   (lib/unconfirmed-changes.ts);
 * - watchClosedRoom: a room the host closed over a socket that stays up asks
 *   for a reload only once the socket outlived the close by `waitMs`;
 * - refusalText: the words for a room the host refused, linkedRefusalText for
 *   a model a board shows (lib/linked-files.ts).
 */
import { isGoneRefusal, isUnreadableRefusal, SESSION_EXPIRED, TOO_MANY_CONNECTIONS } from "@designiq/contracts/live";

import type { Unconfirmed } from "./unconfirmed-changes.ts";

/** "busy": the Live Host refused the connection at its connection cap and the
 *  client keeps retrying; "reconnecting": the room was live, the connection
 *  dropped; the provider rejoins on its own, the changes stay in the tab meanwhile */
export type EditorStatus = "connecting" | "slow" | "busy" | "reconnecting" | "live" | "error";

/** the status the toolbar shows: a live room reads Reconnecting while the
 *  socket of its linked rooms (a board's models) is down after it was up, and
 *  busy while the Live Host refuses that socket at its connection cap (the
 *  provider keeps trying, as for the room's own socket) */
export function shownStatus(own: EditorStatus, linkedOffline: boolean, linkedRefused = false): EditorStatus {
  if (own !== "live") return own;
  if (linkedRefused) return "busy";
  return linkedOffline ? "reconnecting" : own;
}

export interface EditorSyncState {
  /** the room synced and the editor attached: before that nothing was typed into it */
  attached: boolean;
  /** the status the toolbar shows (shownStatus) */
  status: EditorStatus;
  /** the room's own changes the host has not confirmed */
  unsynced: number;
  /** the linked rooms' changes the host has not confirmed (a board's models) */
  linkedUnsynced: number;
  /** the room has every change, but the host could not store them anywhere but in
   *  its memory (its store notice): a host restart would lose them, this tab keeps them */
  inMemoryOnly?: boolean;
}

/**
 * What leaving the editor now would lose. Never attached: nothing. Else the
 * changes the host has not confirmed: on their way over a live socket
 * ("sending", the host answers in a moment), or held in the tab in every other
 * state, Reconnecting and the refusals and closes behind Offline included. The
 * counts decide, whatever the status: the live client counts a change made
 * while the socket is down from the moment it is made, and one the host
 * confirmed shortly before the socket dropped until the rejoin's sync (the host
 * may have died before it stored it: LiveSession.onUnsynced). So a host restart
 * or a network blip with nothing typed holds nothing, and leaving then is not
 * asked about. Held as well: changes the host confirmed but keeps in its memory
 * alone, because its store failed (`inMemoryOnly`).
 */
export function editorHolds(state: EditorSyncState): Unconfirmed {
  if (!state.attached) return "none";
  if (state.inMemoryOnly) return "held";
  if (state.unsynced + state.linkedUnsynced === 0) return "none";
  return state.status === "live" ? "sending" : "held";
}

/** how long a closed room may wait for its socket to drop before the editor asks for a reload */
export const CLOSED_ROOM_WAIT_MS = 30_000;

export interface ClosedRoomWatch {
  /** the host closed the room over the socket (a doc-level close that is no refusal) */
  closed(): void;
  /** the socket's state (LiveSession.onOnline) */
  online(up: boolean): void;
  /** a (re)sync: the room is back */
  synced(): void;
  dispose(): void;
}

/**
 * A host that restarts closes every room over the open sockets, flushes its
 * documents, then ends the sockets; each client reconnects, and the next sync
 * takes the room back in. So a close that ends in a dropped socket is a
 * restart: a rejoin follows. Only a close the socket outlives by `waitMs`, its
 * room never taken back, is `stranded`.
 */
export function watchClosedRoom(options: { stranded: () => void; waitMs?: number }): ClosedRoomWatch {
  let up = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    closed() {
      disarm();
      timer = setTimeout(() => {
        timer = undefined;
        // the socket dropped meanwhile and came back: the rejoin's sync, or the next close, decides
        if (up) options.stranded();
      }, options.waitMs ?? CLOSED_ROOM_WAIT_MS);
    },
    online(next) {
      up = next;
      if (!next) disarm();
    },
    synced: disarm,
    dispose: disarm,
  };
}

/**
 * the banner for a room the host refused with `reason`. An ended session with
 * changes held says what the root layout's banner says (routes/root.tsx
 * SessionEnded), which shows with it: signing in in this tab would leave the
 * page and drop them, so the sign-in goes to a new tab, and coming back here
 * sends them
 */
export function refusalText(reason: string, unsynced: number): string {
  if (reason === SESSION_EXPIRED) {
    return unsynced > 0
      ? "Your session ended. Sign in again in a new tab, then come back to this one. Your latest changes are not " +
          "saved yet: they stay in this tab and sync once you are back; if you leave this page first, copy them " +
          "from the source view."
      : "Your session ended. Sign in again to keep editing.";
  }
  if (reason === TOO_MANY_CONNECTIONS) {
    return "You have too many live connections open. Close designIQ in other tabs or windows, then reload this page.";
  }
  // renamed, moved or deleted while this tab was away (no moved notice reached it):
  // no sign-in brings it back
  if (isGoneRefusal(reason)) {
    return (
      `${reason}. ` +
      (unsynced > 0
        ? "What you changed here since is not saved: copy it from the source view before you leave."
        : "If it was renamed or moved, the repository page lists it under its new path.")
    );
  }
  // a board on disk its reader would not write back whole is refused as well: say why, not "denied"
  if (isUnreadableRefusal(reason)) return reason;
  // the Live Host's word for any other refusal (no write access to the repository, a
  // repository it does not serve): said in a sentence, never the bare code
  if (reason === "permission-denied" || reason === "") {
    return (
      "The Live Host does not let you edit this model: you may have lost write access to the repository, or it is " +
      "no longer connected. Reload the page; if this stays, ask the repository's owner."
    );
  }
  return `This model could not be opened: ${reason}`;
}

/**
 * the banner for a model a board shows (lib/linked-files.ts LinkedRefusal) whose
 * room the host refused: its sign-in at a rejoin is refused as the editor's own
 * room's is, and the board said nothing of it (its node read Live, the edits made
 * in it went nowhere). An ended session reads as for the editor's own room; the
 * person's connection cap is retried (linked-files.ts CAP_RETRY_MS)
 */
export function linkedRefusalText(refusal: { path: string; reason: string; unsynced: number }): string {
  const { path, reason, unsynced } = refusal;
  if (reason === SESSION_EXPIRED) return refusalText(reason, unsynced);
  if (reason === TOO_MANY_CONNECTIONS) {
    return (
      "You have too many live connections open, so the models on this board cannot connect. designIQ keeps " +
      "trying: close designIQ in other tabs or windows to free a connection."
    );
  }
  if (isGoneRefusal(reason)) {
    return `${reason}.` + (unsynced > 0 ? " What was changed in it on this board since is not saved." : "");
  }
  if (isUnreadableRefusal(reason)) return reason;
  return `Access denied to ${path}: ${reason}`;
}
