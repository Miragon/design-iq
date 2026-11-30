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
 *
 * An operator sizes the caps from what the limiter counts (`counts()`, in /healthz behind
 * the health secret): how many are open, the most at once, the most one address had
 * waiting at once (an office NAT's reconnect burst), and the refusals per cap. A refusal
 * is a WARN line naming the setting (CapWarnings), once per cap and address or user a
 * minute: before, it was an INFO line among a stranger's, and an alert on WARN never saw
 * people turned away (acceptance finding 38).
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

/** a cap a connection can meet: the host's, an address's before sign-in, the waiting
 *  budget, a user's after sign-in */
export type Cap = "total" | "address" | "pending" | "user";

/** the setting behind each cap, for the lines and the health detail that name it */
export const CAP_SETTINGS: Record<Cap, string> = {
  total: "LIVE_MAX_WS",
  address: "LIVE_MAX_WS_PER_IP",
  pending: "LIVE_MAX_WS_PENDING",
  user: "LIVE_MAX_WS_PER_USER",
};

/** admitted (`evict`: a connection that waited to sign in and makes room for this one, to
 *  end now), or which cap refused it */
export type Admission = { id: string; evict?: string } | { refused: Exclude<Cap, "user"> };

/** what the limiter counts, for an operator (/healthz behind the health secret) */
export interface ConnectionCounts {
  open: number;
  signedIn: number;
  waitingToSignIn: number;
  /** the most connections open at once since the start */
  peakOpen: number;
  /** the most connections one address had waiting to sign in at once since the start:
   *  near LIVE_MAX_WS_PER_IP, an office behind one NAT or proxy address meets the cap
   *  when everyone reconnects at once (a proxy restart) */
  peakWaitingFromOneAddress: number;
  /** each cap, by its setting */
  limits: Record<string, number>;
  /** connections refused since the start, by the setting of the cap they met */
  refused: Record<string, number>;
}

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
  private readonly onRefused: ((cap: Cap, who: string) => void) | undefined;
  private readonly refusals: Record<Cap, number> = { total: 0, address: 0, pending: 0, user: 0 };
  private peakOpen = 0;
  private peakWaitingFromOneAddress = 0;

  /** `onRefused`: told of every refusal, with the address (or, for `user`, the login) it
   *  was for; server.ts makes it a WARN line (CapWarnings) */
  constructor(limits: ConnectionLimits, now: () => number = Date.now, onRefused?: (cap: Cap, who: string) => void) {
    this.limits = limits;
    this.now = now;
    this.onRefused = onRefused;
  }

  /** count a refusal and tell it; the answer for admit() */
  private refuse(cap: Exclude<Cap, "user">, address: string): { refused: Exclude<Cap, "user"> } {
    this.refusals[cap]++;
    this.onRefused?.(cap, address);
    return { refused: cap };
  }

  /**
   * Admit a connection from `address`, or say which cap it hit. A full pending budget
   * does not refuse: a few addresses that park sockets which never sign in would
   * otherwise keep everyone else out (review of M39). The newcomer takes the place of
   * the oldest waiting connection of the address that holds the most waiting ones, if
   * that one has waited a moment; the caller ends it (`evict`).
   */
  admit(address: string): Admission {
    if ((this.perAddress.get(address) ?? 0) >= this.limits.perAddress) return this.refuse("address", address);
    const pendingFull = this.unsigned >= (this.limits.pending ?? this.limits.total);
    const evict = pendingFull ? this.oldestWaitingOfBusiestAddress() : undefined;
    if (evict === undefined) {
      if (this.held.size >= this.limits.total) return this.refuse("total", address);
      if (pendingFull) return this.refuse("pending", address);
    } else this.release(evict);
    const id = String(++this.next);
    this.held.set(id, { address, at: this.now() });
    bump(this.perAddress, address, 1);
    this.unsigned++;
    this.peakOpen = Math.max(this.peakOpen, this.held.size);
    this.peakWaitingFromOneAddress = Math.max(this.peakWaitingFromOneAddress, this.perAddress.get(address) ?? 0);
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
    if ((this.perUser.get(user) ?? 0) >= this.limits.perUser) {
      this.refusals.user++;
      this.onRefused?.("user", user);
      return false;
    }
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

  /** what an operator sizes the caps by (/healthz behind the health secret) */
  counts(): ConnectionCounts {
    const limits: Record<string, number> = {
      [CAP_SETTINGS.total]: this.limits.total,
      [CAP_SETTINGS.address]: this.limits.perAddress,
      [CAP_SETTINGS.pending]: this.limits.pending ?? this.limits.total,
      [CAP_SETTINGS.user]: this.limits.perUser,
    };
    const refused: Record<string, number> = {};
    for (const cap of Object.keys(CAP_SETTINGS) as Cap[]) refused[CAP_SETTINGS[cap]] = this.refusals[cap];
    return {
      open: this.held.size,
      signedIn: this.held.size - this.unsigned,
      waitingToSignIn: this.unsigned,
      peakOpen: this.peakOpen,
      peakWaitingFromOneAddress: this.peakWaitingFromOneAddress,
      limits,
      refused,
    };
  }
}

/**
 * A connection refused at a cap is a WARN line that names the setting and its value, so
 * an operator who alerts on WARN learns that people are turned away and what to raise.
 * Once per cap and address (or user, for the per-user cap; once per cap for the host-wide
 * ones) within `windowMs`: a client retries a refused connection every few seconds, and a
 * stranger can cause these. The next line of the same key, after the window, counts the
 * refusals that were not warned of. The keys of a window that is over are forgotten, so
 * the map holds only the window's. Pure: the clock is a parameter.
 */
export class CapWarnings {
  private readonly limits: Record<Cap, number>;
  private readonly write: (line: string) => void;
  private readonly windowMs: number;
  private readonly now: () => number;
  /** per key: when it was last warned of, and the refusals since that were not */
  private readonly warned = new Map<string, { at: number; quiet: number }>();

  constructor(
    limits: ConnectionLimits,
    write: (line: string) => void,
    opts: { windowMs?: number; now?: () => number } = {},
  ) {
    this.limits = {
      total: limits.total,
      address: limits.perAddress,
      pending: limits.pending ?? limits.total,
      user: limits.perUser,
    };
    this.write = write;
    this.windowMs = opts.windowMs ?? 60_000;
    this.now = opts.now ?? Date.now;
  }

  refused(cap: Cap, who: string): void {
    const now = this.now();
    const key = cap === "address" || cap === "user" ? `${cap} ${who}` : cap;
    const last = this.warned.get(key);
    if (last && now - last.at < this.windowMs) {
      last.quiet++;
      return;
    }
    if (this.warned.size >= 256) this.forgetOld(now);
    this.warned.set(key, { at: now, quiet: 0 });
    const quiet = last && last.quiet > 0 ? ` (${last.quiet} more refused since the last warning)` : "";
    this.write(`${capRefusalLine(cap, who, this.limits[cap])}${quiet}`);
  }

  private forgetOld(now: number): void {
    for (const [key, { at }] of this.warned) if (now - at >= this.windowMs) this.warned.delete(key);
  }
}

/** what a refusal at `cap` means, and what to raise */
export function capRefusalLine(cap: Cap, who: string, limit: number): string {
  const setting = `${CAP_SETTINGS[cap]}=${limit}`;
  switch (cap) {
    case "address":
      return (
        `connection refused at ${setting}: address ${who} is at its cap (its connections that have not signed ` +
        "in, every one under LIVE_AUTH=none). The client retries; behind one NAT or proxy address, set it to " +
        "the peak number of sockets of everyone " +
        "behind it (docs/on-prem/README.md, Connection limits behind a proxy). Not warned again for this " +
        "address within a minute"
      );
    case "user":
      return (
        `connection refused at ${setting}: @${who} has ${limit} live connections; the editor asks them to ` +
        "close other tabs. Not warned again for this person within a minute"
      );
    case "pending":
      return (
        `connection refused at ${setting}: ${limit} connections wait to sign in, host-wide (from ${who}). ` +
        "The client retries. Not warned again within a minute"
      );
    case "total":
      return (
        `connection refused at ${setting}: the Live Host holds ${limit} connections (from ${who}). ` +
        "The client retries; raise it with the memory to match (docs/on-prem/README.md, Sizing). " +
        "Not warned again within a minute"
      );
  }
}

/** add `by` to a counter, pruning it at zero (no leak) */
function bump(counts: Map<string, number>, key: string, by: number): void {
  const n = (counts.get(key) ?? 0) + by;
  if (n <= 0) counts.delete(key);
  else counts.set(key, n);
}
