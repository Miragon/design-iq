/**
 * Concurrent WebSocket connection ceiling (DoS guard). The Hocuspocus upgrade path had
 * no cap, so an anonymous flood could exhaust fds/memory. A GLOBAL cap bounds the host.
 *
 * Below it, a connection counts against its network address only until it signs in,
 * then against its user. Counting signed-in connections per address put every user
 * behind one reverse proxy, one office NAT or one VDI farm into a single bucket of 40
 * (a browser tab with a board holds two): from about the twentieth person on, nobody
 * else could join. The per-address cap still stops one client from holding the
 * host's slots with sockets that never sign in. Those have a budget of their own
 * (`pending`, host-wide), so addresses that change (a /64 of IPv6) cannot fill the
 * host's slots either, and the upgrade gate ends a socket that has not signed in
 * within its deadline (http/ws-gate.ts): a client answers pings, so idle is no sign.
 *
 * Each admitted connection gets an id. The upgrade handler hands it to Hocuspocus in
 * the CONNECTION_HEADER request header (overwriting whatever a client sent), so the
 * authentication hook can sign that very connection in.
 */

/** the request header carrying a connection's id from the upgrade to onAuthenticate */
export const CONNECTION_HEADER = "x-designiq-connection";

export interface ConnectionLimits {
  /** every connection the host holds (LIVE_MAX_WS) */
  total: number;
  /** connections from one network address that have not signed in (LIVE_MAX_WS_PER_IP) */
  perAddress: number;
  /** connections of one signed-in user (LIVE_MAX_WS_PER_USER) */
  perUser: number;
  /** connections, host-wide, that have not signed in yet (LIVE_MAX_WS_PENDING); absent: `total` */
  pending?: number;
}

/** admitted (`evict`: a connection that waited to sign in and makes room for this one, to
 *  end now), or which cap refused it */
export type Admission = { id: string; evict?: string } | { refused: "total" | "address" | "pending" };

/** how long a connection waits before a newcomer may push it out of a full pending budget:
 *  a real client signs in within milliseconds */
export const EVICTABLE_AFTER_MS = 1000;

interface Held {
  address: string;
  /** when it was admitted */
  at: number;
  /** the user it signed in as; undefined = it still counts against its address */
  user?: string;
}

export class ConnectionLimiter {
  private readonly limits: ConnectionLimits;
  private readonly held = new Map<string, Held>();
  private readonly perAddress = new Map<string, number>();
  private readonly perUser = new Map<string, number>();
  /** admitted, not signed in */
  private unsigned = 0;
  private next = 0;
  private readonly now: () => number;

  constructor(limits: ConnectionLimits, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
  }

  /**
   * Admit a connection from `address`, or say which cap it hit. A full pending budget
   * does not refuse: a few addresses that park sockets which never sign in would
   * otherwise keep everyone else out (review of M39). The newcomer takes the place of
   * the oldest waiting connection of the address that holds the most waiting ones, if
   * that one has waited a moment; the caller ends it (`evict`).
   */
  admit(address: string): Admission {
    if ((this.perAddress.get(address) ?? 0) >= this.limits.perAddress) return { refused: "address" };
    const pendingFull = this.unsigned >= (this.limits.pending ?? this.limits.total);
    const evict = pendingFull ? this.oldestWaitingOfBusiestAddress() : undefined;
    if (evict === undefined) {
      if (this.held.size >= this.limits.total) return { refused: "total" };
      if (pendingFull) return { refused: "pending" };
    } else this.release(evict);
    const id = String(++this.next);
    this.held.set(id, { address, at: this.now() });
    bump(this.perAddress, address, 1);
    this.unsigned++;
    return evict !== undefined ? { id, evict } : { id };
  }

  /** the connection to push out of a full pending budget, or undefined when none waited long enough */
  private oldestWaitingOfBusiestAddress(): string | undefined {
    let busiest: string | undefined;
    for (const [address, count] of this.perAddress) {
      if (busiest === undefined || count > (this.perAddress.get(busiest) ?? 0)) busiest = address;
    }
    for (const [id, conn] of this.held) {
      // held keeps admission order: the first match is the oldest
      if (conn.user === undefined && conn.address === busiest) {
        return this.now() - conn.at >= EVICTABLE_AFTER_MS ? id : undefined;
      }
    }
    return undefined;
  }

  /**
   * The connection signed in as `user`: it leaves its address's bucket for the user's.
   * False when the user already holds perUser connections (the connection then keeps
   * counting against its address until it closes). An unknown id (no header, a
   * connection already gone) and a second sign-in on the same connection (one socket
   * carries several rooms) pass.
   */
  signIn(id: string | null | undefined, user: string): boolean {
    const conn = id ? this.held.get(id) : undefined;
    if (!conn || conn.user !== undefined) return true;
    if ((this.perUser.get(user) ?? 0) >= this.limits.perUser) return false;
    bump(this.perAddress, conn.address, -1);
    bump(this.perUser, user, 1);
    conn.user = user;
    this.unsigned--;
    return true;
  }

  /** whether the connection signed in (an id no longer held counts as signed in: nothing to end) */
  signedIn(id: string): boolean {
    const conn = this.held.get(id);
    return !conn || conn.user !== undefined;
  }

  /** the connection closed; releasing an id twice, or one never admitted, is a no-op */
  release(id: string): void {
    const conn = this.held.get(id);
    if (!conn) return;
    this.held.delete(id);
    if (conn.user === undefined) {
      bump(this.perAddress, conn.address, -1);
      this.unsigned--;
    } else bump(this.perUser, conn.user, -1);
  }

  get active(): number {
    return this.held.size;
  }

  /** connections that have not signed in */
  get pending(): number {
    return this.unsigned;
  }

  /** connections counted against `address` (not signed in) */
  fromAddress(address: string): number {
    return this.perAddress.get(address) ?? 0;
  }

  /** connections counted against `user` (signed in) */
  ofUser(user: string): number {
    return this.perUser.get(user) ?? 0;
  }
}

/** add `by` to a counter, pruning it at zero (no leak) */
function bump(counts: Map<string, number>, key: string, by: number): void {
  const n = (counts.get(key) ?? 0) + by;
  if (n <= 0) counts.delete(key);
  else counts.set(key, n);
}
