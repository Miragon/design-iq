/**
 * The ONE repo authorization gate for the request-scoped transports (REST +
 * MCP): registry lookup, then the per-(user,repo) write check — ADR 0001's
 * provider-native authz. Both routers used to carry a private copy of this
 * rule ("the tool-level mirror of api.ts repoOf"); 24 call sites now share
 * this audited one, so a change to the security boundary happens exactly once.
 *
 * Deliberately NOT the WebSocket entrance (collab.ts): its lookup is the
 * room-based splitRoom (longest registry prefix, canonical casing, suspension)
 * — only the denial WORDING is shared there. A LIVE_AUTH=none host needs no
 * branch here either: its injected `access` allows everything (auth/none.ts).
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
 * Every gated request asks for the person's access to every connected repository
 * together (readEveryAccess: cached per session, 5 minutes, as the overview reads
 * it), and both refusals wait for all of it. A request that is let in waits for its
 * own repository's answer only; the rest fills the cache meanwhile. A provider that
 * cannot answer caches nothing: while GitLab refuses the platform's token, its adapter
 * sends no check within the minute after a refusal (adapters/gitlab/token.ts); while
 * GitHub refuses the app's key, no installation token is minted within the minute
 * after a refusal, and within 30 s after GitHub gave no answer no check is sent
 * (adapters/github/app-watch.ts). Else each gated request sent the provider one check
 * per connected repository.
 */
import { AppError } from "@designiq/http-kit";

import type { Session } from "../adapters/sqlite/sessions.ts";
import { mapBounded } from "../domain/map-bounded.ts";
import type { ConnectedRepo } from "../repos/registry.ts";

/** how many access checks readEveryAccess runs at once (the overview's bound) */
const ACCESS_CONCURRENCY = 8;

/**
 * The person's access to every connected repository, read together: resolves once
 * each is known (from the cache, or from the provider), never rejects. A refusal that
 * hides a connected repository awaits it, and so does the refusal of a name that is
 * not connected, so neither answers sooner than the other.
 */
export function readEveryAccess(
  deps: {
    registry: { list(): readonly ConnectedRepo[] };
    access: { canWrite(session: Session, repo: ConnectedRepo): Promise<boolean> };
  },
  session: Session,
): Promise<void> {
  return mapBounded(deps.registry.list(), ACCESS_CONCURRENCY, (repo) =>
    deps.access.canWrite(session, repo).catch(() => false),
  ).then(
    () => undefined,
    () => undefined,
  );
}

export interface AuthzDeps {
  registry: { get(fullName: string): ConnectedRepo | undefined; list(): readonly ConnectedRepo[] };
  access: {
    canWrite(session: Session, repo: ConnectedRepo): Promise<boolean>;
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
  // asked on every request, awaited by both refusals only (the module comment)
  const everyAccess = readEveryAccess(deps, session);
  const repo = deps.registry.get(fullName);
  if (!repo) {
    await everyAccess;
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
      await everyAccess;
      console.log(`@${session.user.login} has no access to ${repo.fullName}: answered as a repository not connected`);
      throw new AppError("repo/not-connected", notConnectedMessage(fullName), { status: 404, expose: true });
    }
    throw new AppError("repo/no-write-access", noWriteAccessMessage(session.user.login, repo.fullName), {
      status: 403,
      expose: true,
    });
  }
  return repo;
}
