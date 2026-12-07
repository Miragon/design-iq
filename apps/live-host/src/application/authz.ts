/**
 * The ONE repo authorization gate for the request-scoped transports (REST +
 * MCP): registry lookup, then the per-(user,repo) write check — ADR 0001's
 * provider-native authz. Both routers used to carry a private copy of this
 * rule ("the tool-level mirror of api.ts repoOf"); 24 call sites now share
 * this audited one, so a change to the security boundary happens exactly once.
 *
 * Deliberately NOT the WebSocket entrance (collab.ts): its lookup is the
 * room-based splitRoom (longest registry prefix, canonical casing, suspension):
 * only the denial WORDING and the refusal's wait (refusalWait) are shared there.
 * A LIVE_AUTH=none host needs no branch here either: its injected `access` allows
 * everything (auth/none.ts).
 *
 * A person with no access to a connected repository gets exactly the answer of a
 * repository that is not connected (404 repo/not-connected, the same text with
 * the name as they wrote it): a 403 told every signed-in person which private
 * repositories are connected (finding 17). Who can read it at the provider knows it
 * exists and keeps the 403 that says why it does not open. The log keeps the
 * difference. The WebSocket refuses both with the same permission-denied.
 *
 * Nor does the time an answer takes tell them apart (review of finding 17): the
 * no-access answer waits for the provider, the unknown name used to answer at once.
 * A refusal of either kind answers no sooner than the slowest connection's access
 * checks lately took (refusalDeadline, repos/access.ts checkTime), read and counted
 * from the request's start: the hidden repository's own check fits in that time on any
 * connection, and the unknown name asks the provider nothing. So neither the
 * repository's connection (GitHub beside a slower GitLab) nor what was cached tells
 * them apart, nor another request of the same person running at the same time: the
 * wait reads no cache, and what it reads, it reads before the request asks anything.
 * Nor, to a fraction of a millisecond, how the event loop ran meanwhile: when a timer
 * fires depends on the loop's wakes, and the provider's answer wakes it during a hidden
 * repository's wait and never during an unknown name's (a probe measured about 0.4 ms in
 * the median). So a timer brings the wait to its last REFUSAL_TAIL_MS only, and turns of
 * the event loop end it: the answer comes in the first turn at or past the deadline
 * (refusalWait), and from there both kinds run the same code. What still differs is how
 * warm the host runs it: when the hidden repository's check comes in within the last few
 * milliseconds before the deadline, the host has just run the provider's answer, and it
 * answers some 20 to 35 µs sooner than after an unknown name's sleep (measured over
 * loopback: there a probe told the two apart; with the check in earlier or from the
 * cache, it mostly could not).
 * A request that is let in asks for its own repository only and waits for nothing
 * more. Refusals used to read the person's access to every connected repository and
 * wait for it: each sent the provider up to one check per connected repository, and
 * with connections of different latency the time still told the hidden repository's
 * connection.
 */
import { AppError } from "@designiq/http-kit";

import type { Session } from "../adapters/sqlite/sessions.ts";
import { MAX_CHECK_MS } from "../repos/access.ts";
import type { ConnectedRepo } from "../repos/registry.ts";

/** the access a refusal reads: the write check, whether an answer was known
 *  (repos/access.ts AccessCache.known; absent: always), and how long the slowest
 *  connection's checks take (AccessCache.checkTime; absent: a refusal waits for none) */
export interface RefusalAccess {
  canWrite(session: Session, repo: ConnectedRepo): Promise<boolean>;
  known?(session: Session, repo: ConnectedRepo): boolean;
  checkTime?(repos: readonly ConnectedRepo[]): number;
}

/**
 * When a refusal of a request that begins now may answer, the same for a name that is
 * not connected and a connected repository the person may not learn of (the module
 * comment): now (performance.now()) plus the time the slowest connection of the
 * registry's checks take. Read at the request's start, before it asks anything: read
 * once the hidden repository's own check was in, it counted the connection that check
 * had just timed, which an unknown name's refusal had not (a connection not timed since
 * the start counts as UNMEASURED_CHECK_MS, its check far less). A check time past
 * MAX_CHECK_MS, or one that is not a number, waits MAX_CHECK_MS: never for good, and
 * never not at all.
 */
export function refusalDeadline(deps: {
  registry: { list(): readonly ConnectedRepo[] };
  access: RefusalAccess;
}): number {
  const checkTime = deps.access.checkTime?.(deps.registry.list()) ?? 0;
  return performance.now() + (Number.isNaN(checkTime) ? MAX_CHECK_MS : Math.min(Math.max(checkTime, 0), MAX_CHECK_MS));
}

/**
 * The last part of a refusal's wait, in turns of the event loop instead of a timer
 * (refusalWait). A timer set for the deadline less this fires up to about 2 ms sooner
 * than asked (Node truncates its delay to whole milliseconds and counts it from a clock
 * of whole milliseconds) or later under load, so the turns take up to about twice this
 * long; as long as the timer is not later than this, the answer's time is the deadline's
 * and not the timer's. The turns keep the event loop busy while any refusal is in its
 * tail, with the loop's I/O between them: a refusal costs about 3 ms of CPU instead of
 * 0.2, and from about 330 refusals a second on, the host's main thread is one busy core.
 */
export const REFUSAL_TAIL_MS = 2;

/** the refusals in their last REFUSAL_TAIL_MS, and whether a turn of the event loop is asked
 *  for. A turn asked for and never run (a test that mocks setImmediate and drops it) leaves
 *  every later refusal of the process waiting */
const inTail: Array<{ deadline: number; answer: () => void }> = [];
let turnAsked = false;

/**
 * One turn of the event loop: every refusal whose deadline has passed answers, the others
 * keep their place, and another turn is asked for while any waits. One pass: after the
 * loop stalled under many refusals, one turn may answer tens of thousands, and taking
 * each out of the list on its own took seconds.
 */
function tailTurn(): void {
  const now = performance.now();
  let kept = 0;
  for (const refusal of inTail) {
    if (refusal.deadline <= now) refusal.answer();
    else inTail[kept++] = refusal;
  }
  inTail.length = kept;
  turnAsked = kept > 0;
  if (turnAsked) setImmediate(tailTurn);
}

/**
 * What a refusal waits for before it answers: until `deadline` (refusalDeadline), never
 * sooner, and in the first turn of the event loop at or past it. A timer brings it to
 * its last REFUSAL_TAIL_MS; turns of the event loop (setImmediate) end it, one chain of
 * turns for every refusal in its tail at once, with the loop's I/O between them. One
 * timer to the deadline answered up to about 2 ms sooner, and how much sooner depended
 * on the loop's wakes, which a hidden repository's check adds. A deadline that has
 * passed waits for nothing. Resolves, never rejects.
 */
export function refusalWait(deadline: number): Promise<void> {
  return new Promise((answer) => {
    const left = deadline - performance.now();
    if (!(left > 0)) return answer();
    const toTail = (): void => {
      inTail.push({ deadline, answer });
      if (!turnAsked) {
        turnAsked = true;
        setImmediate(tailTurn);
      }
    };
    if (left > REFUSAL_TAIL_MS) setTimeout(toTail, left - REFUSAL_TAIL_MS);
    else toTail();
  });
}

export interface AuthzDeps {
  registry: { get(fullName: string): ConnectedRepo | undefined; list(): readonly ConnectedRepo[] };
  access: RefusalAccess & {
    /** whether a person without the write right may learn the repository is
     *  connected (repos/access.ts); absent: nobody without it does */
    knowsOf?(session: Session, repo: ConnectedRepo): Promise<boolean>;
  };
}

export const notConnectedMessage = (fullName: string): string => `not a connected repository: ${fullName}`;
export const noWriteAccessMessage = (login: string, fullName: string): string =>
  `@${login}: no write access to ${fullName}`;

/** resolve + authorize a repo; throws typed errors the transports map
 *  (REST: status + message body, MCP: safe() surfaces the message) */
export async function authorizeRepo(deps: AuthzDeps, session: Session, fullName: string): Promise<ConnectedRepo> {
  // when a refusal may answer, read before anything is asked (refusalDeadline)
  const refuseAt = refusalDeadline(deps);
  const repo = deps.registry.get(fullName);
  if (!repo) {
    await refusalWait(refuseAt);
    throw new AppError("repo/not-connected", notConnectedMessage(fullName), { status: 404, expose: true });
  }
  // the write right and whether the person may know the repository, asked together: a
  // provider that cannot answer (GitLab refusing the platform's token, an outage) caches
  // no answer, and asked one after the other it took a second round trip that an unknown
  // name's refusal never waits for
  const [writes, knows] = await Promise.all([
    deps.access.canWrite(session, repo),
    deps.access.knowsOf?.(session, repo) ?? false,
  ]);
  if (!writes) {
    if (!knows) {
      // the provider's no, or no answer while it could not give one (an outage, a rate
      // limit) and no fresh one known: the log keeps which. Written before the wait, so
      // the time it takes is inside the wait: after it, only this refusal would answer
      // later by that time
      const refusal =
        (deps.access.known?.(session, repo) ?? true)
          ? `@${session.user.login} has no access to ${repo.fullName}`
          : `@${session.user.login}'s access to ${repo.fullName} could not be checked (the provider gave no answer)`;
      console.log(`${refusal}: answered as a repository not connected`);
      await refusalWait(refuseAt);
      throw new AppError("repo/not-connected", notConnectedMessage(fullName), { status: 404, expose: true });
    }
    throw new AppError("repo/no-write-access", noWriteAccessMessage(session.user.login, repo.fullName), {
      status: 403,
      expose: true,
    });
  }
  return repo;
}
