/**
 * The presence hub: the rooms' canvas presence as the designIQ API hands it
 * to other extensions (api/design-iq-api.d.ts, the rules named there). Pure,
 * no vscode API, so the unit tests (src/test/unit/presence-hub.test.ts) drive
 * it against scripted sessions.
 *
 * Per room it keeps the handles other extensions took and what each of them
 * published (its record), which of them holds the room's ONE canvas field of
 * this window (the holder), and the room's current live session. Records
 * belong to the room, not to a session: the file system attaches each new
 * session of the room (a sign-in, a sign-out, a reopen) and the holder's
 * record goes to it at once, and detaches a session it drops. The hub writes
 * the holder's canvas, and every withdrawal, into the attached session's
 * local awareness whether it is connected or not; the provider sends the
 * local state again at every sync, so a publish made offline or while the
 * room was refused arrives then, and nothing withdrawn meanwhile reappears.
 * Only where the room has no session does a publish wait here.
 *
 * Peers are read from the session's awareness itself, the states as the room
 * sent them, through one "change" subscription per room (while someone
 * listens), and closed by sanitizePeer (@designiq/live-client/presence) alone:
 * the session's onAwarenessStates filters by rules of its own first (a user
 * without a string name and colour is gone there, a malformed canvas made
 * empty), which the API's closed shape does not follow. They are delivered
 * only while the session is connected and not refused (the
 * file system attaches a session once it synced; a refusal ends at a sync).
 * Every client id of this window's sessions is left out for good, those of
 * sessions that were replaced, or never attached, included.
 *
 * The hub never opens a session, never announces the person (setUser) and
 * never writes the document: its only write is setCanvasPresence.
 */
import { type CanvasPresence, PRESENCE_CURSOR_INTERVAL_MS } from "@designiq/contracts/live";
import { normalizeCanvas, type Peer, sanitizePeer } from "@designiq/live-client/presence";

import type {
  DisposableLike,
  DocumentPresence,
  Peer as ApiPeer,
  PeerOptions,
  PublishedCanvas,
} from "../api/design-iq-api.d.ts";

/**
 * What the hub reads of a session's awareness (a y-protocols Awareness fits as
 * it is): the room's states as they arrived, peer input, untrusted.
 */
export interface PresenceAwareness {
  /** the client id this session speaks for in its room */
  readonly clientID: number;
  /** every client's state by client id, this session's own included */
  getStates(): ReadonlyMap<number, unknown>;
  /** "change": a client's state came, changed or went */
  on(event: "change", cb: () => void): void;
  off(event: "change", cb: () => void): void;
}

/**
 * What the hub needs of a live session (a LiveSession of @designiq/live-client
 * fits as it is). Every `on…` returns its unsubscribe.
 */
export interface PresenceSession {
  /** the room's awareness; null: the session has none, and no peer ever arrives */
  readonly awareness: PresenceAwareness | null;
  /** writes this window's canvas into the session's local awareness state */
  setCanvasPresence(presence: CanvasPresence | null): void;
  /** whether the socket is up; calls back at once */
  onOnline(cb: (online: boolean) => void): () => void;
  /** every (re)sync, which also ends a refusal */
  onSynced(cb: () => void): () => void;
  /** the host refused the session's sign-in or its room; the session may be kept for the next sign-in */
  onSignInRefused(cb: (reason: string) => void): () => void;
}

/** the timers the hub runs (the unit tests pass a scripted one) */
export interface PresenceClock {
  /** monotonic milliseconds from any start, never wall time: a system clock that is set back
   *  (a time sync, a resumed VM) must not stretch a wait */
  now(): number;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

const SYSTEM_CLOCK: PresenceClock = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export interface PresenceHubOptions {
  /** designiq.presence.shareSelection as it is at the start (default true) */
  sharing?: boolean;
  /** where a listener that threw, or a session that refused a write, is told */
  log?: (message: string, err: unknown) => void;
  clock?: PresenceClock;
}

/** one handle: an editor's part in its room */
interface HandleState {
  room: Room;
  /** what it published, normalized; null: nothing ("not here") */
  canvas: CanvasPresence | null;
  /** JSON of canvas: an identical publish changes nothing */
  key: string;
  /** when it took the room's field most recently (0: not since its last withdrawal) */
  tookAt: number;
  /** when it published most recently */
  publishedAt: number;
  subs: Set<Subscription>;
  disposed: boolean;
}

interface Subscription {
  room: Room;
  listener: (peers: ApiPeer[]) => void;
  cursors: boolean;
  /** what it was delivered last: the peers without cursors, and with them */
  structKey?: string;
  fullKey?: string;
  /** when it was delivered last */
  at: number;
  /** a cursor-only delivery waiting for its turn */
  timer?: unknown;
  disposed: boolean;
}

/** the peers as a room delivers them now, computed once per change */
interface PeersNow {
  peers: Peer[];
  structKey: string;
  fullKey: string;
}

interface Room {
  name: string;
  handles: Set<HandleState>;
  /** the handle whose record is the room's field */
  holder?: HandleState;
  session?: PresenceSession;
  /** the session's subscriptions but its awareness states */
  sessionOff: Array<() => void>;
  /** the awareness subscription, held while someone listens */
  statesOff?: () => void;
  /** the room's states as the awareness holds them, read at each change */
  states: ReadonlyArray<readonly [number, unknown]>;
  /** whether the session's socket is up */
  online: boolean;
  /** the host refused the session; its next sync ends that */
  refused: boolean;
  /** what was written into the session last (null also when nothing was), from which handle, when */
  wire: CanvasPresence | null;
  wireFrom?: HandleState;
  wireAt: number;
  /** a cursor-only write waiting for its turn */
  sendTimer?: unknown;
  /** S2: a delivery round runs, and something changed meanwhile */
  delivering: boolean;
  dirty: boolean;
  now?: PeersNow;
}

const INERT: DisposableLike = Object.freeze({ dispose: () => undefined });

const selectionKey = (canvas: CanvasPresence | null | undefined): string => JSON.stringify(canvas?.selection ?? []);

const copyCanvas = (canvas: CanvasPresence, cursor: boolean): CanvasPresence => ({
  cursor: cursor && canvas.cursor ? { x: canvas.cursor.x, y: canvas.cursor.y } : null,
  selection: [...canvas.selection],
});

/** a listener's own deep copy of a peer; without cursors unless it asked for them */
const copyPeer = (peer: Peer, cursors: boolean): ApiPeer => {
  const user = { ...peer.user };
  return peer.canvas
    ? { clientId: peer.clientId, user, canvas: copyCanvas(peer.canvas, cursors) }
    : { clientId: peer.clientId, user };
};

export class PresenceHub {
  private readonly rooms = new Map<string, Room>();
  /** every client id of this window's sessions: never a peer */
  private readonly ownClients = new Set<number>();
  private readonly log: (message: string, err: unknown) => void;
  private readonly clock: PresenceClock;
  private sharing: boolean;
  private deactivated = false;
  /** orders publishes and takes */
  private seq = 0;

  constructor(options: PresenceHubOptions = {}) {
    this.sharing = options.sharing ?? true;
    this.log = options.log ?? ((message, err) => console.warn(`[designiq] ${message}`, err));
    this.clock = options.clock ?? SYSTEM_CLOCK;
  }

  /**
   * A new handle on the room, or undefined once the hub was deactivated. A
   * pure lookup: it opens nothing and announces no one.
   */
  handle(room: string): DocumentPresence | undefined {
    if (this.deactivated) return undefined;
    const r = this.roomOf(room);
    const h: HandleState = {
      room: r,
      canvas: null,
      key: "null",
      tookAt: 0,
      publishedAt: 0,
      subs: new Set(),
      disposed: false,
    };
    r.handles.add(h);
    return {
      publish: (canvas: PublishedCanvas | null) => this.guard("publish", () => this.publish(h, canvas)),
      onPeers: (listener: (peers: ApiPeer[]) => void, options?: PeerOptions) => {
        let sub: DisposableLike = INERT;
        this.guard("onPeers", () => {
          sub = this.subscribe(h, listener, options);
        });
        return sub;
      },
      dispose: () => this.guard("dispose", () => this.disposeHandle(h)),
    } satisfies DocumentPresence;
  }

  /** a session of this window opened (openLiveSession): its client is never a peer */
  registerClient(clientId: number): void {
    if (!Number.isFinite(clientId) || this.ownClients.has(clientId)) return;
    this.ownClients.add(clientId);
    for (const r of this.rooms.values()) this.notify(r);
  }

  /**
   * The room's live session is now `session` (the file system holds it as the
   * room's): the holder's record goes to it at once. The session the room had
   * before is left as it is, being torn down.
   */
  attach(room: string, session: PresenceSession): void {
    if (this.deactivated) return;
    const r = this.roomOf(room);
    if (r.session === session) return;
    this.release(r);
    const own = session.awareness?.clientID;
    if (typeof own === "number") this.registerClient(own);
    // the file system holds a session as the room's once it synced; a dropped
    // socket rejoins with the room's states as they are then
    r.session = session;
    r.refused = false;
    r.online = false;
    r.wire = null; // a session is attached once, when it is new: its field holds nothing yet
    const current = () => r.session === session;
    r.sessionOff = [
      session.onOnline((online) => {
        if (!current()) return;
        r.online = online;
        this.notify(r);
      }),
      session.onSynced(() => {
        if (!current()) return;
        r.refused = false;
        this.notify(r);
      }),
      session.onSignInRefused(() => {
        if (!current()) return;
        r.refused = true;
        this.notify(r);
      }),
    ];
    if (this.listened(r)) this.follow(r);
    this.send(r);
    this.notify(r);
  }

  /**
   * The room has no session any more (it is torn down, or forgotten): its
   * handles deliver [] and their records wait for the next one. With
   * `session`, only when that is still the room's.
   */
  detach(room: string, session?: PresenceSession): void {
    const r = this.rooms.get(room);
    if (!r?.session || (session !== undefined && r.session !== session)) return;
    this.release(r);
    this.notify(r);
    this.forget(r);
  }

  /** the room's file was renamed or moved: every handle on it loses its publish, as with publish(null) */
  moved(room: string): void {
    const r = this.rooms.get(room);
    if (!r) return;
    for (const h of r.handles) this.clear(h);
    r.holder = undefined;
    this.send(r);
  }

  /** designiq.presence.shareSelection changed: off, every room sees null; on, the holders' records go out */
  setSharing(on: boolean): void {
    if (this.deactivated || this.sharing === on) return;
    this.sharing = on;
    for (const r of this.rooms.values()) this.send(r);
  }

  /**
   * The extension deactivates: every publish is withdrawn from the sessions
   * still attached, every listener is called once with [], and every handle
   * call is a no-op from now on.
   */
  deactivate(): void {
    if (this.deactivated) return;
    this.deactivated = true;
    const subs: Subscription[] = [];
    for (const r of this.rooms.values()) {
      for (const h of r.handles) {
        this.clear(h);
        h.disposed = true;
        for (const sub of h.subs) {
          this.end(sub);
          subs.push(sub);
        }
        h.subs.clear();
      }
      r.holder = undefined;
      this.send(r);
      this.release(r);
    }
    this.rooms.clear();
    for (const sub of subs) this.call(sub, []);
  }

  // ── handles ────────────────────────────────────────────────────────────────

  private publish(h: HandleState, raw: PublishedCanvas | null): void {
    if (this.deactivated || h.disposed) return;
    const canvas = normalizeCanvas(raw);
    const key = JSON.stringify(canvas);
    if (key === h.key) return; // an identical publish changes nothing
    // null counts as an empty selection
    const selectionChanged = selectionKey(h.canvas) !== selectionKey(canvas);
    h.canvas = canvas;
    h.key = key;
    h.publishedAt = ++this.seq;
    const r = h.room;
    if (canvas === null) {
      h.tookAt = 0;
      if (r.holder === h) r.holder = this.successor(r);
    } else if (selectionChanged || r.holder === undefined) {
      // a cursor-only publish never takes the field from another handle
      h.tookAt = ++this.seq;
      r.holder = h;
    }
    this.send(r);
  }

  /** a handle's record is gone ("not here") */
  private clear(h: HandleState): void {
    h.canvas = null;
    h.key = "null";
    h.tookAt = 0;
  }

  /** who holds the field after its holder withdrew: the non-null handle that took it most
   *  recently, else the one that published most recently, else nobody */
  private successor(r: Room): HandleState | undefined {
    let took: HandleState | undefined;
    let published: HandleState | undefined;
    for (const h of r.handles) {
      if (h.canvas === null) continue;
      if (h.tookAt > 0 && (!took || h.tookAt > took.tookAt)) took = h;
      if (!published || h.publishedAt > published.publishedAt) published = h;
    }
    return took ?? published;
  }

  private disposeHandle(h: HandleState): void {
    if (this.deactivated || h.disposed) return;
    const r = h.room;
    if (h.canvas !== null) {
      this.clear(h);
      if (r.holder === h) r.holder = this.successor(r);
      this.send(r);
    }
    h.disposed = true;
    for (const sub of [...h.subs]) this.unsubscribe(h, sub);
    r.handles.delete(h);
    this.forget(r);
  }

  // ── the room's field on the wire ───────────────────────────────────────────

  /**
   * Brings the session's canvas field to the holder's record (null while
   * sharing is off). A change of selection or holder, or a withdrawal, goes at
   * once; a cursor-only change of the same holder at most once per
   * PRESENCE_CURSOR_INTERVAL_MS, its last state at the trailing edge.
   */
  private send(r: Room): void {
    const session = r.session;
    if (!session) return;
    const holder = this.sharing ? r.holder : undefined;
    const canvas = holder?.canvas ?? null;
    if (JSON.stringify(r.wire) === JSON.stringify(canvas)) {
      this.stopSend(r);
      return;
    }
    const cursorOnly =
      r.wire !== null && canvas !== null && holder === r.wireFrom && selectionKey(r.wire) === selectionKey(canvas);
    if (cursorOnly) {
      const due = r.wireAt + PRESENCE_CURSOR_INTERVAL_MS - this.clock.now();
      if (due > 0) {
        r.sendTimer ??= this.clock.setTimeout(() => {
          r.sendTimer = undefined;
          this.send(r);
        }, due);
        return;
      }
    }
    this.stopSend(r);
    r.wire = canvas;
    r.wireFrom = holder;
    r.wireAt = this.clock.now();
    try {
      session.setCanvasPresence(canvas && copyCanvas(canvas, true));
    } catch (err) {
      this.log("the live session refused the canvas presence", err);
    }
  }

  private stopSend(r: Room): void {
    if (r.sendTimer === undefined) return;
    this.clock.clearTimeout(r.sendTimer);
    r.sendTimer = undefined;
  }

  // ── rooms and sessions ─────────────────────────────────────────────────────

  private roomOf(name: string): Room {
    let r = this.rooms.get(name);
    if (!r) {
      r = {
        name,
        handles: new Set(),
        sessionOff: [],
        states: [],
        online: false,
        refused: false,
        wire: null,
        wireAt: Number.NEGATIVE_INFINITY,
        delivering: false,
        dirty: false,
      };
      this.rooms.set(name, r);
    }
    return r;
  }

  /** a room with neither handles nor a session is not kept */
  private forget(r: Room): void {
    if (r.handles.size === 0 && !r.session && this.rooms.get(r.name) === r) this.rooms.delete(r.name);
  }

  /** ends the room's subscriptions to its session; the session is left as it is */
  private release(r: Room): void {
    for (const off of r.sessionOff) off();
    r.sessionOff = [];
    r.statesOff?.();
    r.statesOff = undefined;
    r.session = undefined;
    r.states = [];
    r.online = false;
    r.refused = false;
    r.wire = null;
    r.wireFrom = undefined;
    r.wireAt = Number.NEGATIVE_INFINITY;
    this.stopSend(r);
  }

  private listened(r: Room): boolean {
    for (const h of r.handles) if (h.subs.size > 0) return true;
    return false;
  }

  /** the room's one awareness subscription; reads the states at once */
  private follow(r: Room): void {
    const session = r.session;
    const awareness = session?.awareness;
    if (!session || !awareness || r.statesOff) return;
    const read = (): void => {
      if (r.session !== session) return;
      // a copy: the awareness changes its map in place
      r.states = [...awareness.getStates()];
      this.notify(r);
    };
    awareness.on("change", read);
    r.statesOff = () => awareness.off("change", read);
    read();
  }

  private unfollow(r: Room): void {
    if (this.listened(r)) return;
    r.statesOff?.();
    r.statesOff = undefined;
    r.states = [];
  }

  // ── peers ──────────────────────────────────────────────────────────────────

  private subscribe(h: HandleState, listener: (peers: ApiPeer[]) => void, options?: PeerOptions): DisposableLike {
    if (this.deactivated || h.disposed || typeof listener !== "function") return INERT;
    const r = h.room;
    this.follow(r);
    const sub: Subscription = {
      room: r,
      listener,
      cursors: options?.cursors === true,
      at: Number.NEGATIVE_INFINITY,
      disposed: false,
    };
    h.subs.add(sub);
    this.notify(r, sub); // S1: once, before onPeers returns
    return {
      dispose: () =>
        this.guard("dispose", () => {
          if (!this.deactivated) this.unsubscribe(h, sub);
        }),
    };
  }

  private unsubscribe(h: HandleState, sub: Subscription): void {
    if (sub.disposed) return;
    this.end(sub);
    h.subs.delete(sub);
    this.unfollow(h.room);
  }

  private end(sub: Subscription): void {
    sub.disposed = true;
    if (sub.timer !== undefined) this.clock.clearTimeout(sub.timer);
    sub.timer = undefined;
  }

  /** the room's peers as delivered now: none unless it has a session (which synced before it
   *  was attached) that is connected and not refused */
  private peersNow(r: Room): PeersNow {
    if (r.now) return r.now;
    const peers: Peer[] = [];
    if (r.session && r.online && !r.refused) {
      for (const [clientId, state] of r.states) {
        if (this.ownClients.has(clientId)) continue;
        const peer = sanitizePeer(clientId, state);
        if (peer) peers.push(peer);
      }
    }
    r.now = {
      peers,
      structKey: JSON.stringify(peers.map((p) => copyPeer(p, false))),
      fullKey: JSON.stringify(peers),
    };
    return r.now;
  }

  /**
   * Something of the room changed: every listener whose value changed is
   * called (S1-S3). Never re-entrant: a change during a delivery round makes
   * the round run once more, with the value current then. `first` is a new
   * subscription, called at once.
   */
  private notify(r: Room, first?: Subscription): void {
    r.now = undefined;
    if (r.delivering) {
      r.dirty = true;
      if (first) this.deliver(first);
      return;
    }
    r.delivering = true;
    try {
      if (first) this.deliver(first);
      else r.dirty = true;
      while (r.dirty) {
        r.dirty = false;
        for (const h of [...r.handles]) for (const sub of [...h.subs]) this.check(sub);
      }
    } finally {
      r.delivering = false;
    }
  }

  private check(sub: Subscription): void {
    if (sub.disposed) return;
    const now = this.peersNow(sub.room);
    if (now.structKey !== sub.structKey) {
      this.deliver(sub);
      return;
    }
    if (!sub.cursors || now.fullKey === sub.fullKey) {
      if (sub.timer !== undefined) this.clock.clearTimeout(sub.timer);
      sub.timer = undefined;
      return;
    }
    // a cursor-only change: at most one per interval, its last state at the trailing edge
    const due = sub.at + PRESENCE_CURSOR_INTERVAL_MS - this.clock.now();
    if (due <= 0) this.deliver(sub);
    else
      sub.timer ??= this.clock.setTimeout(() => {
        sub.timer = undefined;
        if (!sub.disposed) this.notify(sub.room);
      }, due);
  }

  private deliver(sub: Subscription): void {
    if (sub.disposed) return;
    const now = this.peersNow(sub.room);
    if (sub.timer !== undefined) this.clock.clearTimeout(sub.timer);
    sub.timer = undefined;
    sub.structKey = now.structKey;
    sub.fullKey = now.fullKey;
    sub.at = this.clock.now();
    this.call(
      sub,
      now.peers.map((p) => copyPeer(p, sub.cursors)),
    );
  }

  /** S3: a listener that throws is logged and stays subscribed */
  private call(sub: Subscription, peers: ApiPeer[]): void {
    try {
      sub.listener(peers);
    } catch (err) {
      this.log("a presence listener threw", err);
    }
  }

  /** the API's methods never throw */
  private guard(what: string, run: () => void): void {
    try {
      run();
    } catch (err) {
      this.log(`presence ${what} failed`, err);
    }
  }
}
