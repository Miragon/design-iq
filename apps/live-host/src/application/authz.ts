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
 * To a fraction of a millisecond they still differ: when the hidden repository's check
 * reaches the provider, its answer wakes the event loop during the wait, and when a
 * timer fires depends on the loop's wakes (a probe measured about 0.4 ms in the
 * median); on REST, from the cache too, the log line only that refusal writes shows a
 * little.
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

/** what a refusal waits for before it answers: until `deadline` (refusalDeadline), never
 *  sooner. Node truncates a timer's delay to whole milliseconds (below 1 it counts as 1)
 *  and counts it from a clock of whole milliseconds, so a timer fires up to about 2 ms
 *  before performance.now() says it is due: what an early timer left is waited for
 *  again, until the deadline has passed. Resolves, never rejects */
export async function refusalWait(deadline: number): Promise<void> {
  for (let left = deadline - performance.now(); left > 0; left = deadline - performance.now()) {
    await new Promise((resolve) => setTimeout(resolve, left));
  }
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
      // limit) and no fresh one known: the log keeps which
      const refusal =
        (deps.access.known?.(session, repo) ?? true)
          ? `@${session.user.login} has no access to ${repo.fullName}`
          : `@${session.user.login}'s access to ${repo.fullName} could not be checked (the provider gave no answer)`;
      await refusalWait(refuseAt);
      console.log(`${refusal}: answered as a repository not connected`);
      throw new AppError("repo/not-connected", notConnectedMessage(fullName), { status: 404, expose: true });
    }
    throw new AppError("repo/no-write-access", noWriteAccessMessage(session.user.login, repo.fullName), {
      status: 403,
      expose: true,
    });
  }
  return repo;
}
