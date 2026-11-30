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
 */
import { AppError } from "@designiq/http-kit";

import type { Session } from "../adapters/sqlite/sessions.ts";
import type { ConnectedRepo } from "../repos/registry.ts";

export interface AuthzDeps {
  registry: { get(fullName: string): ConnectedRepo | undefined };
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
  const repo = deps.registry.get(fullName);
  if (!repo) {
    throw new AppError("repo/not-connected", notConnectedMessage(fullName), { status: 404, expose: true });
  }
  if (!(await deps.access.canWrite(session, repo))) {
    if (!(await deps.access.knowsOf?.(session, repo))) {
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
