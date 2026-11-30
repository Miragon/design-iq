/**
 * openLiveSession — the ONE place a designIQ client opens a collaborative session
 * against the Live Host. Previously this Hocuspocus wiring existed three times
 * (web editor, VS Code extension, headless guest test) with drift between them.
 *
 * Socket policy: a session of openLiveSession owns its socket, one
 * HocuspocusProviderWebsocket per session (the VS Code extension opens one per
 * document, the web editor one per page); its destroy() tears down provider
 * AND socket. A client that holds many rooms at once (a board shows the
 * repository's models in place) opens them through openLiveSessionGroup
 * instead: one socket for all of them, each room a session of its own whose
 * destroy() closes that document alone; the group's destroy() ends the rest
 * and the socket.
 */
import {
  AWARENESS_CANVAS_KEY,
  AWARENESS_USER_KEY,
  type CanvasPresence,
  CONNECTION_CAP_CLOSE,
  CONTENT_KEY,
  HISTORY_RENEWED,
  type MovedNotice,
  parseMovedNotice,
  parseStoreNotice,
  parseUpstreamNotice,
  type PresenceUser,
  roomName,
  STALE_HISTORY,
  type StoreNotice,
  type UpstreamNotice,
} from "@designiq/contracts/live";
import { HocuspocusProvider, HocuspocusProviderWebsocket, WebSocketStatus } from "@hocuspocus/provider";
import type * as Y from "yjs";

import { sanitizeCanvas, sanitizeUser } from "./presence.ts";

// what a consumer hands the canvas sync bridges from this session (its awareness)
export type { FitInsets, PeerAwareness, SyncOptions, UndoOptions } from "./model-sync.ts";

// re-exported so session consumers don't need a second import for the contract
export {
  type CanvasPresence,
  CONTENT_KEY,
  type MovedNotice,
  type PresenceUser,
  roomName,
  type StoreNotice,
  type UpstreamNotice,
};

export interface LiveSessionOptions {
  /** WebSocket URL of the Live Host */
  url: string;
  /** room name — build it with roomName(repoFullName, repoRelativePath) */
  room: string;
  /** the credential, or a getter called at every sign-in (a reconnect, reauthenticate)
   *  with the room it signs in to: a client whose person signs in again hands the new
   *  one to the session it has, and a page asks for a single-use ticket of the room
   *  (POST /api/ws-ticket) instead of holding a credential. A getter's promise that
   *  rejects is a refused sign-in; a page's resolves to "" instead, which the Live Host
   *  answers like an ended session */
  token: string | ((room: string) => string | Promise<string>);
  /** Node consumers pass the `ws` implementation; browsers omit it */
  WebSocketPolyfill?: unknown;
  /** where the device says that its network went or came back (followNetwork):
   *  absent, the browser's window where there is one; null, nowhere */
  network?: NetworkEvents | null;
  onAuthenticationFailed?: (reason: string) => void;
}

/** what a session hears of the device's network: a browser window's offline and online */
export interface NetworkEvents {
  addEventListener(type: "offline" | "online", listener: () => void): void;
  removeEventListener(type: "offline" | "online", listener: () => void): void;
}

/** the provider's awareness handle (y-protocols Awareness | null) */
export type LiveAwareness = HocuspocusProvider["awareness"];

/** one REMOTE client's awareness state */
export interface AwarenessPeer {
  clientId: number;
  user?: PresenceUser;
  canvas?: CanvasPresence;
}

// awareness payloads are PEER INPUT — the sanitizers live in ./presence.ts
// (dependency-free: the Live Host reads room presence through them too) and
// are re-exported here for the session consumers and the tests
export { type CarriedState, carriedState, carryInto, type CarryOutcome } from "./carry.ts";
export { sanitizeCanvas, sanitizeUser } from "./presence.ts";

/** whenSynced's wait ran out (no sync and no refusal within its time): the provider
 *  keeps trying, so it may sync later. Told apart from a refusal (`auth failed: …`),
 *  which no wait ends */
export class SyncTimeoutError extends Error {
  constructor() {
    super("Live Host sync timeout");
    this.name = "SyncTimeoutError";
  }
}

export interface LiveSession {
  readonly doc: Y.Doc;
  /** the ONE Y.Text carrying the document content (CONTENT_KEY) of a text
   *  room. A structured room (a board) keeps its content in the doc's element
   *  and meta maps (./structured.ts): there this is an empty Y.Text that the
   *  Live Host never persists, so nothing may bind it */
  readonly content: Y.Text;
  readonly awareness: LiveAwareness;
  /** event form — fires on every (re)sync; returns the unsubscribe */
  onSynced(cb: () => void): () => void;
  /** fires whenever the ws connection closes (the provider auto-reconnects
   *  and re-authenticates on its own); returns the unsubscribe */
  onDisconnect(cb: () => void): () => void;
  /** fires when the server closes THIS document over a still-open socket
   *  (doc-level CLOSE message, e.g. after rejecting an oversized update) —
   *  the provider does NOT re-sync after it; the reason is the host's (e.g.
   *  STALE_HISTORY); returns the unsubscribe.
   *  Plain ws drops never reach this callback (they auto-reconnect and
   *  re-sync — that's onDisconnect's lane), even though the provider
   *  re-emits them on the same underlying "close" event. */
  onDocClose(cb: (reason: string) => void): () => void;
  /** fires when the Live Host refused the socket at its connection cap
   *  (CONNECTION_CAP_CLOSE) with the reason it gave; the provider keeps
   *  retrying, so a later onSynced means the cap made room. Returns the
   *  unsubscribe */
  onRefused(cb: (reason: string) => void): () => void;
  /** fires when the Live Host refused this session's sign-in or the load of its room, with
   *  the reason it gave (SESSION_EXPIRED, TOO_MANY_CONNECTIONS, a file that is gone, a right
   *  taken away), before the first sync or at a rejoin after it. The session stays: a later
   *  sign-in (reauthenticate, a reconnect) that passes ends the refusal, and the next
   *  onSynced says so. What is typed meanwhile waits in the session, so a consumer of a
   *  session opened without onAuthenticationFailed (a group's) learns of it here. Returns the
   *  unsubscribe */
  onSignInRefused(cb: (reason: string) => void): () => void;
  /** fires when the Live Host ended the socket for a message past its size limit
   *  (close 1009): the session stops reconnecting, since every reconnect would send
   *  the same update again (the document holds it). Returns the unsubscribe */
  onTooLarge(cb: () => void): () => void;
  /** whether the socket is up (false while it is down: the provider reconnects
   *  and re-syncs on its own); calls back immediately, returns the unsubscribe */
  onOnline(cb: (online: boolean) => void): () => void;
  /** how many of this session's changes the host has not confirmed yet (0: every
   *  change this client made is in the room); calls back immediately, returns the
   *  unsubscribe. Only this client's own changes count: a rejoin the host refuses,
   *  with nothing changed since the host confirmed the last one, reads 0. A change
   *  the host confirmed within STORE_WINDOW_MS before the socket dropped counts
   *  again until the rejoin's sync: the host holds it in memory until its
   *  debounced store, and one that died meanwhile (a crash, an OOM kill) lost it */
  onUnsynced(cb: (count: number) => void): () => void;
  /** sign in to the room again with the token as it is now (the getter's new value),
   *  over the socket as it is: for a session the host refused (an ended session,
   *  SESSION_EXPIRED) while its socket stayed up. The next sync turns it live and
   *  carries what was changed meanwhile. Nothing happens while the socket is down
   *  (its reconnect signs in with the new token anyway) or the room is not refused */
  reauthenticate(): void;
  /** the socket is down and waits for the provider's next attempt, whose wait
   *  grows to 30 s while the host is away: try now (someone knows the host is
   *  back, the page asked it). Nothing happens while the socket is up or an
   *  attempt is under way, nor once the session or its socket ended. A session
   *  of a group shares its socket with the others: they try with it */
  reconnect(): void;
  /** fires when the document's file was renamed (#208): the Live Host closes
   *  this room right after — reopen the document at `notice.to` (its history
   *  moved along). Returns the unsubscribe. */
  onMoved(cb: (notice: MovedNotice) => void): () => void;
  /** fires when the Live Host could not store the room's latest changes, and
   *  again once a store worked (`notice.stored`): an unsynced count of 0 says
   *  the room has every change, not that the host stored it. A session that
   *  lost its connection hears it anew after it rejoins. Returns the
   *  unsubscribe. */
  onStoreState(cb: (notice: StoreNotice) => void): () => void;
  /** fires when the default branch has a newer version of the room's file, which waits
   *  until nobody has the file open (`notice.waiting`), and again once it is taken in.
   *  A session that joins while it waits hears it at its join. Returns the unsubscribe */
  onUpstream(cb: (notice: UpstreamNotice) => void): () => void;
  /** promise form: resolves on first sync, rejects on auth failure (at once while the
   *  host refuses the session) or with a SyncTimeoutError once `timeoutMs` passed */
  whenSynced(timeoutMs?: number): Promise<void>;
  /** announce who this client is in the room's roster; null takes the
   *  announcement back (a client that holds the room without being in it: a
   *  board that shows a model nobody edits there right now). A canvas whose
   *  session announces no user never repairs a broken merge (model-sync) */
  setUser(user: PresenceUser | null): void;
  /** publish the local canvas presence (cursor + selection, model coords) —
   *  its own awareness field, never colliding with y-monaco's "selection" */
  setCanvasPresence(presence: CanvasPresence | null): void;
  /** presence roster (awareness "user" fields); calls back immediately, returns the unsubscribe */
  onPresence(cb: (users: PresenceUser[]) => void): () => void;
  /** REMOTE awareness states (self excluded), clientId-keyed — the surface
   *  cursors/selections render from; calls back immediately, returns the
   *  unsubscribe */
  onAwarenessStates(cb: (peers: AwarenessPeer[]) => void): () => void;
  /** tears down the provider, and the socket with it where the session owns
   *  it (openLiveSession); a session of a group leaves the socket to the
   *  others. Safe to call twice */
  destroy(): void;
}

/**
 * y-protocols takes a client in only on a newer awareness clock. When a link
 * drops, the provider removes every peer and the server removes this client,
 * and both keep the clocks; on reconnect each side repeats the same clocks
 * and is ignored, so the two count each other as gone until each renews its
 * state (every 15 s). A writer counted as gone does not repair a broken merge
 * (model-sync rule 4, #296), and the roster shows the peers gone meanwhile.
 * Forgetting the dropped peers' clocks takes in the room's snapshot on
 * reconnect; a newer own clock on every (re)sync makes the room take this
 * client in again. A peer that left meanwhile is not in the snapshot and
 * stays gone.
 */
function keepPresenceAcrossReconnects(provider: HocuspocusProvider): void {
  provider.on("close", () => {
    const awareness = provider.awareness;
    if (!awareness) return;
    for (const clientId of [...awareness.meta.keys()]) {
      if (clientId !== awareness.clientID && !awareness.getStates().has(clientId)) awareness.meta.delete(clientId);
    }
  });
  provider.on("synced", () => {
    const awareness = provider.awareness;
    const own = awareness?.getLocalState();
    if (awareness && own) awareness.setLocalState(own);
  });
}

/** the clients an awareness "update" names (y-protocols) */
interface AwarenessChanges {
  added: number[];
  updated: number[];
  removed: number[];
}

/**
 * Only this client speaks for its own client id. A Live Host drops a replay of
 * it from another person's connection (live-host awareness-claims.ts); a room
 * that relays one anyway (an older Live Host: Hocuspocus 4.9 alone ties a
 * client to the connection that last sent its state) sends it to every
 * connection, this one included, and y-protocols takes a newer state for its
 * own id as its own. This client then showed the replayed state as its own
 * and, with its next renewal 15 to 18 s later, sent it under its own login: its
 * `you` in get_presence carried a selection it never made. A replay without a
 * state took it out of the room until that renewal. Whatever an update from the
 * room does to this client's own id is undone at once: it sends its own state
 * again (null where it holds none), under a newer clock, so every peer takes
 * that and the room ties the id to this connection again. The room's echo of
 * this client's own update carries no newer clock and changes nothing, so the
 * two never answer each other. Its limit, which only the room's check covers: a
 * replay at a clock of 2^53 or more cannot be outbid, as adding 1 to it gives
 * the same number.
 */
function keepOwnPresence(provider: HocuspocusProvider): void {
  const awareness = provider.awareness;
  if (!awareness) return;
  /** the state this client last gave itself (setLocalState, a page hide, the provider's teardown) */
  let own = awareness.getLocalState();
  awareness.on("update", ({ added, updated, removed }: AwarenessChanges, origin: unknown) => {
    const self = awareness.clientID;
    if (!added.includes(self) && !updated.includes(self) && !removed.includes(self)) return;
    // the provider applies what the room sends with itself as the origin
    if (origin !== provider) {
      own = awareness.getLocalState();
      return;
    }
    awareness.setLocalState(own);
  });
}

/** the WebSocket close code for a message past the receiver's size limit */
const MESSAGE_TOO_BIG = 1009;

/**
 * How long the Live Host may hold a change it confirmed in memory only: it
 * confirms a change once applied, and stores the document debounced
 * (Hocuspocus: 2 s after the last change, at the latest 10 s after the first
 * one not stored), then writes it. A host that dies meanwhile without its
 * graceful shutdown (an OOM kill, kill -9, a lost machine) comes back without
 * those changes, and the tab is the only one that has them.
 */
export const STORE_WINDOW_MS = 15_000;

type ListenedSocket = new (...args: never[]) => { addEventListener?: (type: "error", listener: () => void) => void };

/**
 * Every socket of a Node polyfill keeps one error listener of its own. The provider takes
 * its listeners off a socket before it closes it, and `ws` reports closing a socket that
 * still connects as an error event ("WebSocket was closed before the connection was
 * established"). An error event no listener hears is thrown, so a session destroyed while
 * it (re)connects raised an uncaughtException in the VS Code extension host. A browser
 * WebSocket throws nothing over an unheard error. While the provider's own listeners are
 * on, they hear every error as before.
 */
const errorsHeard = (Polyfill: unknown): unknown => {
  if (typeof Polyfill !== "function") return Polyfill;
  const Base = Polyfill as ListenedSocket;
  return class extends Base {
    constructor(...args: never[]) {
      super(...args);
      this.addEventListener?.("error", () => {});
    }
  };
};

/**
 * A socket that is down tries again now instead of after the provider's
 * backoff (LiveSession.reconnect). Between two attempts it reads Disconnected;
 * connect() then starts the attempts over, the first at once. An attempt under
 * way is left to finish, and a socket that was told to stop (destroyed, or
 * ended for a message past the host's limit) stays down.
 */
const reconnectNow = (socket: HocuspocusProviderWebsocket): void => {
  if (socket.status === WebSocketStatus.Disconnected && socket.shouldConnect) void socket.connect();
};

/** the close a session gives its socket when the device lost its network (followNetwork) */
export const NETWORK_GONE = { code: 4499, reason: "the device is offline" } as const;

/** the browser's window, where there is one: Node and the VS Code extension host hear no network events */
function browserNetwork(): NetworkEvents | undefined {
  const scope = globalThis as { window?: unknown; addEventListener?: unknown };
  return typeof scope.window === "object" && typeof scope.addEventListener === "function"
    ? (scope as unknown as NetworkEvents)
    : undefined;
}

/**
 * The device's own word on its network. A socket whose network is gone stays
 * open in the browser until its messages time out, half a minute later: the
 * editor said Live meanwhile, and its peers saw the person. On "offline" the
 * socket closes now, the way a dropped connection closes it (the session reads
 * Disconnected, the peers drop out of this tab's view, the changes wait in the
 * tab), and tries nothing until "online", which reconnects at once instead of
 * after the provider's backoff. Where the close still reaches the Live Host,
 * the person leaves the room there too; where it cannot, the host's heartbeat
 * ends the socket within seconds (its ws-heartbeat). A socket that was told to stop
 * (destroyed, ended for a message past the host's limit) is left alone.
 * Returns the unsubscribe.
 */
function followNetwork(socket: HocuspocusProviderWebsocket, network: NetworkEvents | null | undefined): () => void {
  const events = network === undefined ? browserNetwork() : network;
  if (!events) return () => {};
  let closedForNetwork = false;
  const offline = (): void => {
    if (!socket.shouldConnect) return;
    closedForNetwork = true;
    socket.disconnect();
    // the browser reports the close only once it gave up on the socket: the
    // session closes now, as the provider's own message timeout does
    if (socket.status !== WebSocketStatus.Disconnected) {
      (socket as unknown as { emit(event: "close", data: { event: typeof NETWORK_GONE }): void }).emit("close", {
        event: NETWORK_GONE,
      });
    }
  };
  const online = (): void => {
    if (!closedForNetwork) return reconnectNow(socket);
    closedForNetwork = false;
    void socket.connect();
  };
  events.addEventListener("offline", offline);
  events.addEventListener("online", online);
  return () => {
    events.removeEventListener("offline", offline);
    events.removeEventListener("online", online);
  };
}

const openSocket = (opts: Pick<LiveSessionOptions, "url" | "WebSocketPolyfill">): HocuspocusProviderWebsocket =>
  new HocuspocusProviderWebsocket({
    url: opts.url,
    // only forward the polyfill when given — an explicit `undefined` would
    // override the provider's own browser-WebSocket default
    ...(opts.WebSocketPolyfill !== undefined ? { WebSocketPolyfill: errorsHeard(opts.WebSocketPolyfill) } : {}),
  });

export function openLiveSession(opts: LiveSessionOptions): LiveSession {
  const socket = openSocket(opts);
  const unfollow = followNetwork(socket, opts.network);
  // the session owns its socket: destroy() tears down both
  return sessionOn(socket, opts, () => {
    unfollow();
    socket.destroy();
  });
}

/** what every session of a group shares */
export type LiveSessionGroupOptions = Pick<LiveSessionOptions, "url" | "token" | "WebSocketPolyfill" | "network">;

/**
 * Several sessions of ONE client over ONE socket: Hocuspocus carries any
 * number of documents on a connection, each authenticated on its own. For a
 * client that holds many rooms at once (a board shows the repository's
 * models in place, one live document each): the Live Host counts sockets per
 * address (LIVE_MAX_WS_PER_IP), and one per room would run into that cap.
 * Two sessions of the SAME room are fine (two nodes of a board on one model):
 * each is a client of the room of its own, with its own doc and awareness.
 */
export interface LiveSessionGroup {
  /** a session on `room` over the group's socket; its destroy() closes that
   *  document alone and leaves the socket to the others. Throws once the
   *  group was destroyed */
  open(room: string, options?: Pick<LiveSessionOptions, "onAuthenticationFailed">): LiveSession;
  /** every open session the host refused signs in again (LiveSession.reauthenticate) */
  reauthenticate(): void;
  /** the socket is down: it tries again now (LiveSession.reconnect) */
  reconnect(): void;
  /** tears down every session still open AND the socket. Safe to call twice */
  destroy(): void;
}

export function openLiveSessionGroup(opts: LiveSessionGroupOptions): LiveSessionGroup {
  const socket = openSocket(opts);
  const unfollow = followNetwork(socket, opts.network);
  const open = new Set<LiveSession>();
  let destroyed = false;
  return {
    open(room, options = {}) {
      if (destroyed) throw new Error("the session group was destroyed");
      // Hocuspocus 4 keys a socket's providers by document name and refuses a
      // second one of the same name. With a session id each provider has a
      // key of its own (documentName\0sessionId), which the server reads
      // since 4.x and hands its hooks as the plain document name
      const session = sessionOn(socket, { ...opts, room, ...options }, (gone) => gone && open.delete(gone), {
        sessionAwareness: true,
      });
      open.add(session);
      return session;
    },
    reauthenticate() {
      for (const session of open) session.reauthenticate();
    },
    reconnect() {
      if (!destroyed) reconnectNow(socket);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      // one session whose teardown throws must not keep the socket open
      let failure: unknown;
      for (const session of [...open]) {
        try {
          session.destroy();
        } catch (err) {
          failure ??= err;
        }
      }
      unfollow();
      socket.destroy();
      if (failure !== undefined) throw failure;
    },
  };
}

/** a token getter as the provider calls it: without arguments, always a promise */
const tokenOf =
  (getter: (room: string) => string | Promise<string>, room: string): (() => Promise<string>) =>
  async () =>
    getter(room);

/**
 * One document on `socket`; `release` runs after the provider is gone (the
 * socket's teardown for a session that owns it, a group's bookkeeping else),
 * with the session, or with none where the socket refused the provider.
 * `sessionAwareness` is for the sessions of a group only: the shell's own
 * session keeps the plain name, which every Live Host version reads.
 */
function sessionOn(
  socket: HocuspocusProviderWebsocket,
  opts: LiveSessionOptions,
  release: (session?: LiveSession) => void,
  shared: { sessionAwareness?: boolean } = {},
): LiveSession {
  let authFailure: string | null = null;
  /** a reauthenticate() whose answer has not come yet: a second one would sign in twice */
  let signingIn = false;
  let closed = false;
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: opts.room,
    // the provider awaits what a getter answers; the room is this session's
    token: typeof opts.token === "function" ? tokenOf(opts.token, opts.room) : opts.token,
    sessionAwareness: shared.sessionAwareness === true,
    onAuthenticationFailed: ({ reason }) => {
      authFailure = reason;
      signingIn = false;
      opts.onAuthenticationFailed?.(reason);
    },
    // a later sign-in (reauthenticate, a reconnect) took: the refusal is over
    onAuthenticated: () => {
      authFailure = null;
      signingIn = false;
    },
  });
  try {
    provider.attach();
  } catch (err) {
    // the socket refused the provider (Hocuspocus: one of that name is on it
    // already). Its awareness renewal timer must not outlive it, and its
    // teardown must not take the other provider's entry along with its own
    const key = provider.effectiveName;
    const holder = socket.configuration.providerMap.get(key);
    provider.destroy();
    if (holder !== undefined && holder !== provider) socket.configuration.providerMap.set(key, holder);
    release();
    throw err;
  }
  keepPresenceAcrossReconnects(provider);
  keepOwnPresence(provider);
  // a message past the host's size limit: ws ends the whole socket (1009), and a
  // reconnect would send the same update again, about once a second for good, taking
  // the socket's other rooms (a board's models) down each time. Stop here
  const tooLarge = ({ event }: { event?: { code?: number } }) => {
    if (event?.code === MESSAGE_TOO_BIG) socket.disconnect();
  };
  provider.on("close", tooLarge);

  // the host refused this session's history (STALE_HISTORY, or HISTORY_RENEWED: the
  // history the room had before the host renewed it; a doc-level CLOSE while the
  // socket stays up): whatever it sends for the room again is refused
  // again, so detached, it sends nothing more: no edit that goes nowhere, no
  // awareness that piles up on the host until it drops the whole socket, no
  // rejoin with the refused history. Every other close (a host restart, a room
  // retired by a rename) keeps the provider, which rejoins on the next socket
  provider.on("close", ({ event }: { event?: { reason?: string } }) => {
    const refused = event?.reason === STALE_HISTORY || event?.reason === HISTORY_RENEWED;
    if (socket.status === WebSocketStatus.Connected && refused) provider.detach();
  });

  // what this client changed and the host has not confirmed yet. The provider counts
  // from 1 again on every (re)connect, before it sends a single change (startSync),
  // and a refused rejoin never takes that 1 back: an editor would say forever that
  // changes are not saved, and ask before every reload. A change counts from the
  // moment it is made until the host has confirmed every change sent (the
  // provider's count back at 0); without one nothing is unconfirmed. The provider
  // counts a change before this listener sees it (its own listener is the first)
  let edited = false;
  /** when the host last confirmed every change this client had made */
  let confirmedAt = Number.NEGATIVE_INFINITY;
  const unconfirmedListeners = new Set<(count: number) => void>();
  const unconfirmed = (): number => (edited ? Math.max(provider.unsyncedChanges, 1) : 0);
  const reportUnconfirmed = (): void => {
    const count = unconfirmed();
    for (const cb of [...unconfirmedListeners]) cb(count);
  };
  const onLocalUpdate = (_update: Uint8Array, origin: unknown): void => {
    if (origin === provider) return; // the host's, applied by the provider
    edited = true;
    reportUnconfirmed();
  };
  provider.document.on("update", onLocalUpdate);
  provider.on("unsyncedChanges", ({ number }: { number: number }) => {
    if (number === 0 && edited) {
      edited = false;
      confirmedAt = Date.now();
    }
    reportUnconfirmed();
  });
  // the socket dropped before the host could have stored what it confirmed last
  // (STORE_WINDOW_MS): the host may be gone with it, so those changes are the
  // tab's until the rejoin's sync confirms them again. Long after the last
  // confirmation, or with nothing changed, a dropped socket holds nothing
  provider.on("status", ({ status }: { status: WebSocketStatus }) => {
    if (status !== WebSocketStatus.Disconnected || edited) return;
    if (Date.now() - confirmedAt >= STORE_WINDOW_MS) return;
    edited = true;
    reportUnconfirmed();
  });

  const session: LiveSession = {
    doc: provider.document,
    content: provider.document.getText(CONTENT_KEY),
    awareness: provider.awareness,

    onSynced(cb: () => void): () => void {
      provider.on("synced", cb);
      return () => provider.off("synced", cb);
    },

    onDisconnect(cb: () => void): () => void {
      provider.on("disconnect", cb);
      return () => provider.off("disconnect", cb);
    },

    onDocClose(cb: (reason: string) => void): () => void {
      // the provider re-emits EVERY ws-level close on "close" too (forwardClose
      // in @hocuspocus/provider 4.x) — after those the socket auto-reconnects
      // and re-syncs, so surfacing them as a dead document is wrong. Gate on
      // the socket status AT the event: a doc-level CLOSE is a received message
      // (socket still Connected), a forwarded ws close runs after the socket's
      // own handler already flipped it to Disconnected. A close right after the
      // host refused this session's sign-in (its session ended, its right was
      // taken away: it ends an open room so) is that refusal, which
      // onAuthenticationFailed told; reauthenticate() signs the room in again
      const docClosed = ({ event }: { event?: { reason?: string } }) => {
        if (socket.status === WebSocketStatus.Connected && authFailure === null) cb(event?.reason ?? "");
      };
      provider.on("close", docClosed);
      return () => provider.off("close", docClosed);
    },

    onRefused(cb: (reason: string) => void): () => void {
      const refused = ({ event }: { event?: { code?: number; reason?: string } }) => {
        if (event?.code === CONNECTION_CAP_CLOSE) cb(event.reason || "the Live Host is at its connection limit");
      };
      provider.on("close", refused);
      return () => provider.off("close", refused);
    },

    onSignInRefused(cb: (reason: string) => void): () => void {
      const refused = ({ reason }: { reason: string }) => cb(reason);
      provider.on("authenticationFailed", refused);
      return () => provider.off("authenticationFailed", refused);
    },

    onTooLarge(cb: () => void): () => void {
      const closed = ({ event }: { event?: { code?: number } }) => {
        if (event?.code === MESSAGE_TOO_BIG) cb();
      };
      provider.on("close", closed);
      return () => provider.off("close", closed);
    },

    onOnline(cb: (online: boolean) => void): () => void {
      const onStatus = ({ status }: { status: WebSocketStatus }) => cb(status === WebSocketStatus.Connected);
      provider.on("status", onStatus);
      cb(socket.status === WebSocketStatus.Connected);
      return () => provider.off("status", onStatus);
    },

    onUnsynced(cb: (count: number) => void): () => void {
      unconfirmedListeners.add(cb);
      cb(unconfirmed());
      return () => unconfirmedListeners.delete(cb);
    },

    reauthenticate(): void {
      if (closed || signingIn || authFailure === null || socket.status !== WebSocketStatus.Connected) return;
      signingIn = true;
      // as the provider signs in on a new socket: the token, then the sync (the host
      // holds the sync until the sign-in passed); a refusal arrives as before
      void provider.sendToken().then(() => provider.startSync());
    },

    reconnect(): void {
      if (!closed) reconnectNow(socket);
    },

    onMoved(cb: (notice: MovedNotice) => void): () => void {
      const onStateless = ({ payload }: { payload: string }) => {
        const notice = parseMovedNotice(payload);
        if (notice) cb(notice);
      };
      provider.on("stateless", onStateless);
      return () => provider.off("stateless", onStateless);
    },

    onStoreState(cb: (notice: StoreNotice) => void): () => void {
      const onStateless = ({ payload }: { payload: string }) => {
        const notice = parseStoreNotice(payload);
        if (notice) cb(notice);
      };
      provider.on("stateless", onStateless);
      return () => provider.off("stateless", onStateless);
    },

    onUpstream(cb: (notice: UpstreamNotice) => void): () => void {
      const onStateless = ({ payload }: { payload: string }) => {
        const notice = parseUpstreamNotice(payload);
        if (notice) cb(notice);
      };
      provider.on("stateless", onStateless);
      return () => provider.off("stateless", onStateless);
    },

    whenSynced(timeoutMs = 10_000): Promise<void> {
      if (authFailure !== null) return Promise.reject(new Error(`auth failed: ${authFailure}`));
      if (provider.synced) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const settle = (finish: () => void) => {
          clearTimeout(timer);
          provider.off("synced", onSync);
          provider.off("authenticationFailed", onAuthFailed);
          finish();
        };
        const onSync = () => settle(resolve);
        const onAuthFailed = ({ reason }: { reason: string }) =>
          settle(() => reject(new Error(`auth failed: ${reason}`)));
        const timer = setTimeout(() => settle(() => reject(new SyncTimeoutError())), timeoutMs);
        provider.on("synced", onSync);
        provider.on("authenticationFailed", onAuthFailed);
      });
    },

    setUser(user: PresenceUser | null): void {
      provider.setAwarenessField(AWARENESS_USER_KEY, user);
    },

    setCanvasPresence(presence: CanvasPresence | null): void {
      provider.setAwarenessField(AWARENESS_CANVAS_KEY, presence);
    },

    onPresence(cb: (users: PresenceUser[]) => void): () => void {
      // diff-gated: awareness "change" fires for EVERY field write — with live
      // cursors that is ~30/s per moving pointer, and an un-gated callback
      // would re-render a React consumer at that cadence for an unchanged
      // roster. Only a genuine roster change reaches the callback.
      let lastKey: string | undefined;
      const render = () => {
        const states = [...(provider.awareness?.getStates().values() ?? [])];
        const users = states
          .map((s) => sanitizeUser((s as { user?: unknown }).user))
          .filter((u): u is PresenceUser => u !== undefined);
        const key = JSON.stringify(users);
        if (key === lastKey) return;
        lastKey = key;
        cb(users);
      };
      provider.awareness?.on("change", render);
      render();
      return () => provider.awareness?.off("change", render);
    },

    onAwarenessStates(cb: (peers: AwarenessPeer[]) => void): () => void {
      // diff-gated like onPresence: our OWN cursor publishes fire "change"
      // too, but self is excluded from the output — without the gate every
      // local pointer move would re-run every consumer for identical data
      let lastKey: string | undefined;
      const render = () => {
        const awareness = provider.awareness;
        if (!awareness) return; // no awareness handle — nothing will ever fire
        const peers: AwarenessPeer[] = [];
        awareness.getStates().forEach((state, clientId) => {
          if (clientId === awareness.clientID) return; // self renders live, not via echo
          const s = state as { user?: unknown; canvas?: unknown };
          const user = sanitizeUser(s.user);
          const canvas = sanitizeCanvas(s.canvas);
          peers.push({ clientId, ...(user ? { user } : {}), ...(canvas ? { canvas } : {}) });
        });
        const key = JSON.stringify(peers);
        if (key === lastKey) return;
        lastKey = key;
        cb(peers);
      };
      provider.awareness?.on("change", render);
      render();
      return () => provider.awareness?.off("change", render);
    },

    destroy(): void {
      if (closed) return;
      closed = true;
      // the document may outlive the session (an editor still bound to it): it reports nothing any more
      provider.document.off("update", onLocalUpdate);
      unconfirmedListeners.clear();
      try {
        provider.destroy();
      } finally {
        release(session);
      }
    },
  };
  return session;
}
