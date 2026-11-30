/**
 * The shell's side of EditorContext.linkedFiles (notations/registry.ts):
 * other files of the repository that a mounted editor shows in place (a
 * board shows its models), each a live session of its own on that file's
 * room.
 *
 * - One more socket for all of them (openLiveSessionGroup), opened with the
 *   first: the Live Host counts sockets per address (LIVE_MAX_WS_PER_IP),
 *   and a board of twenty models must not open twenty.
 * - Only the repository's listed models. A board file arrives through a
 *   pull request like any other, and the room of a path that is no model
 *   would become a new file once something writes into it. A structured
 *   document (a board) is never shown inside another one.
 * - The person is in a linked room's roster only while `present` says so
 *   (they edit that model on the board), announced as in the editor's own
 *   room: the same user object.
 * - A linked file that moves (its room's notice) makes the shell load its
 *   model list again (onMoved): the board opens the model at its new path,
 *   which open() takes only once the list has it.
 * - What the linked files hold that the Live Host has not confirmed, and
 *   whether their socket dropped after it was up or the Live Host refuses it
 *   at its connection cap (state, onState): the editor's unload guard and
 *   route blocker count a board's models too, and it reads Reconnecting while
 *   their socket is down, Too many connections while it is refused. Two
 *   sockets reconnect apart, each on its own backoff: the editor's own room
 *   may be live again while the edits made in a model on the board still wait
 *   for theirs.
 * - A linked file whose sign-in or load the Live Host refused (state's
 *   `refusal`): the editor says why, as for its own room (refusalText). A
 *   session the person's connection cap refused signs in again every
 *   CAP_RETRY_MS (a connection closed elsewhere lets it in): the cap refuses a
 *   sign-in, not the socket, so the provider has nothing to retry on its own.
 * - close(): the editor is closing. open() refuses from then on, or a late
 *   open would leave a second socket nobody ends. The socket itself ends
 *   only once the editor let go of its sessions (MountedEditor.unmounted): a
 *   board destroys its embedded editors a microtask or more after its own
 *   destroy(), and ending the sessions first would pull the documents out
 *   from under editors still bound to them (an armed editor's last commit
 *   would be lost).
 *
 * Pure: the socket group and the model list are parameters
 * (test/linked-files.test.ts).
 */
import { type MovedNotice, type PresenceUser, TOO_MANY_CONNECTIONS } from "@designiq/contracts/live";
import type { LiveSessionGroup } from "@designiq/live-client";
import { byExtension } from "@designiq/notations";

import type { LinkedFiles } from "@/notations/registry";

export interface LinkedFilesOptions {
  /** the repository's model paths as the shell has them; undefined while the list loads */
  listed(): ReadonlySet<string> | undefined;
  /** the live room of a repository path (@designiq/contracts/live roomName) */
  room(path: string): string;
  /** the one socket of every linked file */
  openGroup(): LiveSessionGroup;
  /** the person, as the editor's own room announces them */
  user: PresenceUser;
  /** a linked file was renamed or moved (its room's notice): the shell's
   *  model list is stale until it loads again, and open() refuses the new
   *  path until then. Absent: nobody is told */
  onMoved?(notice: MovedNotice): void;
  /** how long a linked file the person's connection cap refused waits before it signs
   *  in again (tests); CAP_RETRY_MS by default */
  capRetryMs?: number;
}

/** how often a linked file refused at the person's connection cap signs in again */
export const CAP_RETRY_MS = 15_000;

/** a linked file the Live Host refused (LinkedState.refusal) */
export interface LinkedRefusal {
  /** its repo-relative path */
  readonly path: string;
  /** the reason the host gave (SESSION_EXPIRED, TOO_MANY_CONNECTIONS, a gone file's, …) */
  readonly reason: string;
  /** its changes the host has not confirmed */
  readonly unsynced: number;
}

/** what the linked files hold (ShellLinkedFiles.state) */
export interface LinkedState {
  /** the changes made in them that the host has not confirmed yet */
  readonly unsynced: number;
  /** their socket dropped after it was up, while a file is open: the provider
   *  reconnects, and the changes made meanwhile wait in the tab */
  readonly offline: boolean;
  /** the Live Host refused their socket at its connection cap (the person's
   *  or the address's connections), and an open file has not synced since: the
   *  provider (or CAP_RETRY_MS) keeps trying, a connection closed elsewhere lets it in */
  readonly refused: boolean;
  /** the first open file whose sign-in or load the Live Host refused, while it has not
   *  synced since; absent when none is */
  readonly refusal?: LinkedRefusal;
}

export interface ShellLinkedFiles {
  /** what the mounted editor gets (EditorContext.linkedFiles) */
  readonly files: LinkedFiles;
  /** what the linked files open now hold */
  state(): LinkedState;
  /** called back whenever state() may have changed; returns the unsubscribe */
  onState(listener: () => void): () => void;
  /** every linked file the host refused signs in again with the token as it is
   *  now (a new sign-in: LiveSessionGroup.reauthenticate) */
  reauthenticate(): void;
  /** their socket is down: it tries again now instead of after its backoff
   *  (LiveSessionGroup.reconnect); nothing while no linked file was opened */
  reconnect(): void;
  /** the editor is closing: open() refuses from now on, and the socket ends
   *  once `released` settled (MountedEditor.unmounted), at once without it */
  close(released?: Promise<unknown>): void;
}

/** why `path` is no linked file, undefined when it may be one */
export function linkedFileRefusal(path: string, listed: ReadonlySet<string> | undefined): string | undefined {
  const notation = byExtension(path);
  if (notation?.docShape === "structured") return `a ${notation.noun.singular} is not shown inside another model`;
  if (!listed?.has(path)) return `${path} is not a model of this repository`;
  return undefined;
}

export function linkedFiles(options: LinkedFilesOptions): ShellLinkedFiles {
  let group: LiveSessionGroup | undefined;
  let closed = false;
  /** each open session's changes the host has not confirmed, whether its socket is up,
   *  whether the host refused it at its connection cap since it last synced, and the reason
   *  of a sign-in the host refused since */
  const held = new Set<{ path: string; unsynced: number; online: boolean; refused: boolean; refusal?: string }>();
  /** the next sign-in of the files refused at the person's connection cap */
  let capRetry: ReturnType<typeof setTimeout> | undefined;
  const retryAtCap = (): void => {
    if (capRetry !== undefined || closed) return;
    if (![...held].some((entry) => entry.refusal === TOO_MANY_CONNECTIONS)) return;
    capRetry = setTimeout(() => {
      capRetry = undefined;
      group?.reauthenticate();
    }, options.capRetryMs ?? CAP_RETRY_MS);
  };
  /** the socket was up once: a socket still connecting for the first time has dropped nothing */
  let wasUp = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    files: {
      open(path) {
        if (closed) throw new Error("the editor was closed");
        const refusal = linkedFileRefusal(path, options.listed());
        if (refusal !== undefined) throw new Error(refusal);
        group ??= options.openGroup();
        const session = group.open(options.room(path));
        // the board follows the notice itself (it relocates the node); the list has to catch up
        const { onMoved } = options;
        if (onMoved) session.onMoved((notice) => onMoved(notice));
        const entry: { path: string; unsynced: number; online: boolean; refused: boolean; refusal?: string } = {
          path,
          unsynced: 0,
          online: false,
          refused: false,
        };
        held.add(entry);
        const offUnsynced = session.onUnsynced((count) => {
          entry.unsynced = count;
          notify();
        });
        const offOnline = session.onOnline((up) => {
          entry.online = up;
          if (up) wasUp = true;
          notify();
        });
        const offRefused = session.onRefused(() => {
          entry.refused = true;
          notify();
        });
        // a sign-in or a load refused (a session that ended, the person's connection cap,
        // a file that is gone, a right taken away): until a later sign-in passes
        const offSignIn = session.onSignInRefused((reason) => {
          entry.refusal = reason;
          notify();
          retryAtCap();
        });
        const offSynced = session.onSynced(() => {
          if (!entry.refused && entry.refusal === undefined) return;
          entry.refused = false;
          delete entry.refusal;
          notify();
        });
        // whoever opened it destroys it: from then on it holds nothing here
        let open = true;
        return {
          ...session,
          destroy() {
            if (open) {
              open = false;
              offUnsynced();
              offOnline();
              offRefused();
              offSignIn();
              offSynced();
              held.delete(entry);
              notify();
            }
            session.destroy();
          },
        };
      },
      present: (session, present) => session.setUser(present ? options.user : null),
    },
    state() {
      let unsynced = 0;
      let offline = false;
      let refused = false;
      let refusal: LinkedRefusal | undefined;
      for (const entry of held) {
        unsynced += entry.unsynced;
        if (wasUp && !entry.online) offline = true;
        // the person's cap refuses the sign-in, the address's the socket: both are retried
        if (entry.refused || entry.refusal === TOO_MANY_CONNECTIONS) refused = true;
        if (entry.refusal !== undefined) {
          refusal ??= { path: entry.path, reason: entry.refusal, unsynced: entry.unsynced };
        }
      }
      return { unsynced, offline, refused, ...(refusal ? { refusal } : {}) };
    },
    onState(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reauthenticate() {
      group?.reauthenticate();
    },
    reconnect() {
      group?.reconnect();
    },
    close(released) {
      closed = true;
      clearTimeout(capRetry);
      capRetry = undefined;
      const ending = group;
      group = undefined;
      if (!ending) return;
      const end = (): void => {
        try {
          ending.destroy();
        } catch (err) {
          // a provider that failed its teardown: the group still closed the socket
          console.error("closing the linked files failed", err);
        }
      };
      if (released) void released.then(end, end);
      else end();
    },
  };
}
