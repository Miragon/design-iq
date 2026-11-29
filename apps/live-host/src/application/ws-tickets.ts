/**
 * Short-lived, single-use WebSocket tickets for the MCP-App modeler widget.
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

/** what a redeemed ticket admits: its user, and the session that minted it */
export type RedeemedTicket = TicketUser & { by?: Session };

export class WsTicketStore {
  private readonly tickets = new Map<string, { user: TicketUser; room: string; expiresAt: number; by?: Session }>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** `by`: the session minting it, which the connection the ticket admits may not outlive */
  issue(user: TicketUser, room: string, by?: Session): string {
    // opportunistic sweep — the map only ever holds seconds' worth of tickets
    for (const [t, v] of this.tickets) if (v.expiresAt <= this.now()) this.tickets.delete(t);
    const ticket = randomBytes(24).toString("base64url");
    this.tickets.set(ticket, { user, room, expiresAt: this.now() + TTL_MS, ...(by ? { by } : {}) });
    return ticket;
  }

  /** single-use: a hit is consumed even when the room does not match — a
   *  replayed or misdirected ticket must die, not survive for a second try */
  redeem(ticket: string, room: string): RedeemedTicket | undefined {
    const hit = this.tickets.get(ticket);
    if (!hit) return undefined;
    this.tickets.delete(ticket);
    if (hit.expiresAt <= this.now()) return undefined;
    if (hit.room !== room) return undefined;
    return hit.by ? { ...hit.user, by: hit.by } : hit.user;
  }
}
