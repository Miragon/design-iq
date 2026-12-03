/**
 * What admitted each open room connection, and the end of the connection once
 * that no longer holds (review H24, M53, M79).
 *
 * The ws join checks the session and the write right once (collab.ts
 * onAuthenticate), and Hocuspocus keeps a joined connection for as long as its
 * socket lives: a tab left open wrote on after a sign-out, after the end of its
 * session and after its write right was taken away, for hours or days. Now each
 * joined connection carries its grant (the identity, the stored session or a
 * bearer's expiry, the repository) and ends with it:
 *
 *   - a sign-out ends every connection of its session at once (endSession);
 *   - every SWEEP_MS each open connection is checked again: its session (gone
 *     or past its end), its ticket's bearer (expired), its write right
 *     (AccessCache.revoked, cached for its TTL); a provider that cannot answer
 *     ends nothing, only a definite no does;
 *   - an access invalidation (a webhook, /setup/installed, an overview refresh)
 *     checks the connections it covers at once (AccessCache.onInvalidate): all of
 *     them, or every connection of the person who refreshed, from any of their
 *     sessions (the access answers are the person's, not a session's);
 *   - a message from a connection whose grant ended is refused before it is
 *     applied (refusal, from beforeHandleMessage); a document change re-reads
 *     its stored session, at most once a second, so a session ended by any
 *     other way (its row deleted, its age) writes nothing either;
 *   - a join in flight: the session is read again once its write right was
 *     asked (ofSession), and the connection is tracked from its first message
 *     on (refusal), which Hocuspocus hands over before the join completes
 *     (connected): a sign-out while a join is checked or its room loads lets
 *     no message through and serves no document.
 *
 * Ending a connection tells the client why the way a refused join does, a
 * permission-denied message with the reason (SESSION_EXPIRED, or
 * "permission-denied" for a right taken away), then closes the room on the
 * socket. The socket and the client's document stay: an editor keeps what it
 * holds and signs the room in again once its person signed in anew
 * (LiveSession.reauthenticate); a reader of a gone session is closed as well.
 */
import { SESSION_EXPIRED } from "@designiq/contracts/live";
import { OutgoingMessage } from "@hocuspocus/server";

import type { Session } from "../adapters/sqlite/sessions.ts";
import { expectedEnd } from "../log.ts";
import type { ConnectedRepo } from "../repos/registry.ts";

/** the reason a connection whose write right was taken away ends with: a refused join's */
export const ACCESS_REVOKED = "permission-denied";

/** how often the open connections are checked again */
export const SWEEP_MS = 30_000;

/** a document change re-reads its stored session at most this often */
const SESSION_READ_MS = 1_000;

/** Hocuspocus' close codes for an ended sign-in (Unauthorized) and a refused right (Forbidden) */
const CLOSE_CODE = { [SESSION_EXPIRED]: 4401, [ACCESS_REVOKED]: 4403 } as Record<string, number>;

/** what admitted one room connection */
export interface LiveGrant {
  /** the room */
  readonly room: string;
  /** the repository's full name (its right is checked again) */
  readonly repo: string;
  /** the identity whose right admitted it */
  readonly session: Session;
  /** the stored session it lasts as long as (read again); absent for a bearer that is not stored */
  readonly sessionId?: string;
  /** a bearer's own end (a JWT's exp) */
  readonly expiresAt?: number;
  /** why it ended, once it did */
  ended?: string;
  /** when the stored session was last read */
  readAt: number;
  /** the connection, once it is tracked (its first message, or its join: collab.ts connected) */
  connection?: GrantedConnection;
  /** tracked: in the open connections a sign-out and the sweep reach (or ended) */
  tracked?: boolean;
}

/** what is used of a Hocuspocus connection to one room */
export interface GrantedConnection {
  /** the address its messages carry (the room, or the room and a group session's id) */
  readonly messageAddress: string;
  send(message: Uint8Array): void;
  /** removes it from the room and sends the client a close of this room; the socket stays */
  close(event?: { code: number; reason: string }): void;
  onClose(callback: () => void): unknown;
}

export interface LiveGrantsDeps {
  sessions: { get(id: string | undefined): Session | undefined };
  access: {
    revoked(session: Session, repo: ConnectedRepo): Promise<boolean>;
    /** the connections an invalidation covers are checked again at once: those whose
     *  identity `covers` accepts (absent: every one) */
    onInvalidate?(listener: (covers?: (session: Session) => boolean) => void): unknown;
  };
  registry: { get(fullName: string): ConnectedRepo | undefined };
  now?: () => number;
  log?: (line: string) => void;
}

/**
 * Thrown by beforeHandleMessage for a message of an ended connection: it is not
 * applied. Hocuspocus logs it in one line (no message for its hook log, a short
 * stack) and closes the room on the socket, which end() did already. That line is
 * an `info` one (src/log.ts expectedEnd): a session's end or a bearer's expiry is
 * no failure of the host, and operators alert on `error` lines.
 */
export class ConnectionEnded extends Error {
  readonly reason: string;
  readonly code: number;
  constructor(room: string, reason: string) {
    super();
    this.name = "ConnectionEnded";
    this.reason = reason;
    this.code = CLOSE_CODE[reason] ?? 4403;
    this.stack = `ConnectionEnded: ${room}: ${reason}`;
    expectedEnd(this);
  }
}

export class LiveGrants {
  private readonly deps: LiveGrantsDeps;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  /** the grants of the open connections */
  private readonly open = new Set<LiveGrant>();

  constructor(deps: LiveGrantsDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((line) => console.log(line));
    deps.access.onInvalidate?.((covers) => {
      this.check(covers === undefined ? undefined : (grant) => covers(grant.session)).catch((e) =>
        this.log(`live connections not checked again: ${(e as Error).message}`),
      );
    });
  }

  /**
   * The grant of a join on a stored session (its id is the token), once its
   * write right was asked. Undefined when the session ended meanwhile (a
   * sign-out while the provider answered): the join is refused. The session is
   * read here, so the grant's `readAt` is the time of a real read.
   */
  ofSession(session: Session, repo: string, room: string): LiveGrant | undefined {
    const now = this.now();
    return this.deps.sessions.get(session.id) ? { room, repo, session, sessionId: session.id, readAt: now } : undefined;
  }

  /**
   * The grant of a join on a widget ticket: it lasts as long as the session that
   * minted the ticket, a stored one or a bearer JWT until its expiry. Undefined
   * when that ended meanwhile: the join is refused.
   */
  ofTicket(by: Session, repo: string, room: string): LiveGrant | undefined {
    const now = this.now();
    if (by.expiresAt !== undefined) {
      return by.expiresAt > now ? { room, repo, session: by, expiresAt: by.expiresAt, readAt: now } : undefined;
    }
    return this.deps.sessions.get(by.id) ? { room, repo, session: by, sessionId: by.id, readAt: now } : undefined;
  }

  /**
   * Why `grant` admits nothing more, undefined while it holds. Checked for every
   * message (a number compare); a document change (`writes`) re-reads the stored
   * session, at most once a second. A grant found ended ends its connection.
   *
   * Hocuspocus applies the messages a client sent during its join (queued
   * behind its sign-in while the right was asked and the room loaded) before
   * the join completes (connected), and a sign-out reaches no grant that is not
   * tracked: the first message tracks `connection` (which reads the session),
   * and without one every message reads it until the join tracks it.
   */
  refusal(grant: LiveGrant, writes: boolean, connection?: GrantedConnection): string | undefined {
    if (!grant.tracked && connection) this.track(connection, grant);
    const read = !grant.tracked || (writes && this.now() - grant.readAt >= SESSION_READ_MS);
    const why = this.why(grant, read);
    if (why !== undefined) this.end(grant, why);
    return why;
  }

  /** the connection `grant` admitted is tracked (its first message, its join; once):
   *  it ends with the grant (a sign-out meanwhile ends it now) and is forgotten when it closes */
  track(connection: GrantedConnection, grant: LiveGrant): void {
    if (grant.tracked) return;
    grant.tracked = true;
    grant.connection = connection;
    const why = this.why(grant, true);
    if (why !== undefined) return this.end(grant, why);
    this.open.add(grant);
    connection.onClose(() => this.open.delete(grant));
  }

  /** a sign-out: every connection of the session ends now */
  endSession(sessionId: string): void {
    for (const grant of [...this.open]) if (grant.sessionId === sessionId) this.end(grant, SESSION_EXPIRED);
  }

  /** the open connections (a test, a log) */
  get size(): number {
    return this.open.size;
  }

  /**
   * Check the open connections again (`only`: those it accepts): a stored
   * session is read once, an identity's right on a repository asked once,
   * however many rooms they hold. A right is taken away only on a definite no
   * (AccessCache.revoked), or when the repository is no longer connected.
   */
  async check(only?: (grant: LiveGrant) => boolean): Promise<void> {
    const grants = [...this.open].filter((grant) => only === undefined || only(grant));
    const alive = new Map<string, boolean>();
    const revoked = new Map<string, Promise<boolean>>();
    await Promise.all(
      grants.map(async (grant) => {
        let why = this.why(grant, false);
        if (why === undefined && grant.sessionId !== undefined) {
          let known = alive.get(grant.sessionId);
          if (known === undefined) {
            known = this.deps.sessions.get(grant.sessionId) !== undefined;
            alive.set(grant.sessionId, known);
          }
          if (!known) why = SESSION_EXPIRED;
        }
        if (why === undefined) {
          const key = `${grant.session.id}\u0000${grant.repo.toLowerCase()}`;
          let answer = revoked.get(key);
          if (answer === undefined) {
            const repo = this.deps.registry.get(grant.repo);
            // a check that throws ends nothing: only a definite no does
            answer = repo ? this.deps.access.revoked(grant.session, repo).catch(() => false) : Promise.resolve(true);
            revoked.set(key, answer);
          }
          if (await answer) why = ACCESS_REVOKED;
        }
        // it may have closed, or ended otherwise, while the right was asked
        if (why !== undefined && this.open.has(grant)) this.end(grant, why);
      }),
    );
  }

  /** check every open connection each `everyMs` until the returned stop; one check at a time */
  start(everyMs = SWEEP_MS): () => void {
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      this.check()
        .catch((e) => this.log(`live connections not checked again: ${(e as Error).message}`))
        .finally(() => (running = false));
    }, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  /** why `grant` ended: already, past a bearer's expiry, or (`read`) its stored session gone */
  private why(grant: LiveGrant, read: boolean): string | undefined {
    if (grant.ended !== undefined) return grant.ended;
    const now = this.now();
    if (grant.expiresAt !== undefined && now >= grant.expiresAt) return SESSION_EXPIRED;
    if (read && grant.sessionId !== undefined) {
      grant.readAt = now;
      if (!this.deps.sessions.get(grant.sessionId)) return SESSION_EXPIRED;
    }
    return undefined;
  }

  /**
   * End the connection of `grant`: the client hears why as a refused sign-in
   * (its provider's authenticationFailed, as at a join), then the room closes on
   * the socket, which stays. A grant whose connection is not tracked yet ends it
   * when it is (track).
   */
  private end(grant: LiveGrant, why: string): void {
    grant.ended ??= why;
    this.open.delete(grant);
    const connection = grant.connection;
    if (!connection) return;
    grant.connection = undefined;
    const ended = grant.ended === SESSION_EXPIRED ? "its session ended" : "its write access was taken away";
    this.log(`live connection ended: ${grant.room} for @${grant.session.user.login} (${ended})`);
    try {
      connection.send(new OutgoingMessage(connection.messageAddress).writePermissionDenied(grant.ended).toUint8Array());
    } catch {
      // the socket is gone: nothing to tell
    }
    connection.close({ code: CLOSE_CODE[grant.ended] ?? 4403, reason: grant.ended });
  }
}
