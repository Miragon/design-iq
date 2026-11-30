/**
 * Short-lived, single-use WebSocket tickets: the MCP-App modeler widget's, and
 * the web app's (finding 1).
 *
 * The web app's page holds no credential either: its session cookie is HttpOnly
 * and /api/me no longer hands the session id to page script. Each time one of its
 * live connections signs in to a room (a reconnect, a sign-in after the session
 * ended), it asks POST /api/ws-ticket for a ticket of that room with its cookie.
 * Such a ticket is not CHECKED: the join asks the write right then, exactly as a
 * join on the session id would (collab.ts), so the mint needs no repository
 * lookup and a refusal carries the join's own reason (permission-denied, an ended
 * session's SESSION_EXPIRED). No ticket is a REST bearer: the REST routes know
 * sessions and JWTs only (http/api.ts sessionOf).
 *
 * The widget iframe holds NO credential (bridge tool calls ride the host's
 * authenticated backend; the OAuth token never reaches the iframe), so it
 * cannot pass the ws onAuthenticate gate (session id). The
 * mint_ws_ticket tool closes that gap: an ALREADY-AUTHENTICATED caller whose
 * per-repo write access was just checked (requireRepo) mints a ticket bound
 * to exactly one room, redeemable exactly once, for a few seconds.
 *
 * This is deliberately NOT the broker session-mint ADR 0005 rejected: no
 * static secret, no identity assertion — the ticket DERIVES from a live
 * authenticated session and carries less authority than it (one room, one
 * use, ~1 minute). Authorization ran at mint time; the redeem window is far
 * shorter than the AccessCache TTL, so no re-check on redeem.
 *
 * In-memory on purpose: the Live Host is one process (ADR 0002 — a cell), and
 * a lost ticket on restart costs one retry.
 *
 * Bounded, and a mint costs the same however many tickets are open: any signed-in
 * person may mint a page's ticket, so a client looping on POST /api/ws-ticket must
 * not fill the store, nor make each mint walk it (the review of finding 1 slowed
 * every request of the host that way). Each minting session keeps at most
 * MAX_OPEN_PER_MINTER open tickets, its oldest giving way, which leaves a board
 * that signs in all its models at once (each one its own ticket) far below the
 * cap. A mint sweeps only the expired head of the map: every ticket lives the same
 * TTL, so insertion order is expiry order.
 *
 * The connection a ticket admits lasts no longer than what minted it: the ticket
 * keeps the minting session (`by`), and the connection ends with it, a sign-out
 * or the end of a stored session, a bearer JWT's expiry
 * (application/live-grants.ts). The widget then mints a new one.
 */
import { randomBytes } from "node:crypto";

import type { Session } from "../adapters/sqlite/sessions.ts";

/** what onAuthenticate returns as `user` — mirrors Session["user"] */
export interface TicketUser {
  login: string;
  name: string;
  avatarUrl: string | null;
  provider: string;
}

const TTL_MS = 60_000;

/** the open tickets one minting session may hold: far more than one page signs in
 *  at once (a board's models, a reconnect of every tab), far fewer than a flood */
export const MAX_OPEN_PER_MINTER = 256;

/** what a redeemed ticket admits: its user, the session that minted it, and whether
 *  the write right on its room was checked at the mint (false: the join checks it) */
export type RedeemedTicket = TicketUser & { by?: Session; checked: boolean };

export class WsTicketStore {
  private readonly tickets = new Map<
    string,
    { user: TicketUser; room: string; expiresAt: number; by?: Session; checked: boolean; minter: string }
  >();
  /** each minter's open tickets, oldest first */
  private readonly byMinter = new Map<string, Set<string>>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** the tickets the store holds, expired ones not swept yet included */
  get size(): number {
    return this.tickets.size;
  }

  /** `by`: the session minting it, which the connection the ticket admits may not outlive.
   *  `checked`: its write right on the room was checked just now (the widget's mint);
   *  false for a page's ticket, whose join checks it */
  issue(user: TicketUser, room: string, by?: Session, opts: { checked?: boolean } = {}): string {
    const now = this.now();
    // the expired head only: insertion order is expiry order (one TTL for all)
    for (const [t, v] of this.tickets) {
      if (v.expiresAt > now) break;
      this.drop(t, v.minter);
    }
    const minter = by ? `session:${by.id}` : `user:${user.provider}:${user.login}`;
    const ticket = randomBytes(24).toString("base64url");
    this.tickets.set(ticket, {
      user,
      room,
      expiresAt: now + TTL_MS,
      ...(by ? { by } : {}),
      checked: opts.checked ?? true,
      minter,
    });
    let open = this.byMinter.get(minter);
    if (!open) this.byMinter.set(minter, (open = new Set()));
    open.add(ticket);
    // past the cap, the minter's oldest open ticket gives way
    if (open.size > MAX_OPEN_PER_MINTER) {
      const oldest = open.values().next().value as string;
      this.drop(oldest, minter);
    }
    return ticket;
  }

  /** single-use: a hit is consumed even when the room does not match — a
   *  replayed or misdirected ticket must die, not survive for a second try */
  redeem(ticket: string, room: string): RedeemedTicket | undefined {
    const hit = this.tickets.get(ticket);
    if (!hit) return undefined;
    this.drop(ticket, hit.minter);
    if (hit.expiresAt <= this.now()) return undefined;
    if (hit.room !== room) return undefined;
    return { ...hit.user, ...(hit.by ? { by: hit.by } : {}), checked: hit.checked };
  }

  private drop(ticket: string, minter: string): void {
    this.tickets.delete(ticket);
    const open = this.byMinter.get(minter);
    if (!open) return;
    open.delete(ticket);
    if (open.size === 0) this.byMinter.delete(minter);
  }
}
