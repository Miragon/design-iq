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

/** what a redeemed ticket admits: its user, the session that minted it, and whether
 *  the write right on its room was checked at the mint (false: the join checks it) */
export type RedeemedTicket = TicketUser & { by?: Session; checked: boolean };

export class WsTicketStore {
  private readonly tickets = new Map<
    string,
    { user: TicketUser; room: string; expiresAt: number; by?: Session; checked: boolean }
  >();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** `by`: the session minting it, which the connection the ticket admits may not outlive.
   *  `checked`: its write right on the room was checked just now (the widget's mint);
   *  false for a page's ticket, whose join checks it */
  issue(user: TicketUser, room: string, by?: Session, opts: { checked?: boolean } = {}): string {
    // opportunistic sweep — the map only ever holds seconds' worth of tickets
    for (const [t, v] of this.tickets) if (v.expiresAt <= this.now()) this.tickets.delete(t);
    const ticket = randomBytes(24).toString("base64url");
    this.tickets.set(ticket, {
      user,
      room,
      expiresAt: this.now() + TTL_MS,
      ...(by ? { by } : {}),
      checked: opts.checked ?? true,
    });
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
    return { ...hit.user, ...(hit.by ? { by: hit.by } : {}), checked: hit.checked };
  }
}
