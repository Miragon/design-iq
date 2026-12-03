/**
 * A person across sessions and restarts, as the access answers know them (repos/access.ts,
 * live.db's access_answers): one key for every session of the same identity, a browser's,
 * an editor's and each AI client's, made of everything a connection source asks the git
 * host with (RepoConnectionSource.checkUserPermission):
 *
 *   <provider>:<login>                     the identity, lower case (as favorites key a person)
 *   #gitlab-id=<id>, #gitlab-id=none       the GitLab user id the session carries
 *                                          (LIVE_OIDC_GITLAB_ID_CLAIM; none: the claim is
 *                                          configured and the person has no id)
 *   #gitlab-login=<name>, #gitlab-login    the GitLab username (LIVE_OIDC_GITLAB_LOGIN_CLAIM;
 *                                          bare: configured, and the person has none)
 *
 * On the GitLab id route the login is designIQ's own (an oid, a sub) and the GitLab user
 * id decides who may write (#481): a login whose id changed is another person to GitLab,
 * so no answer about the old id stands in for the new one, in memory or in live.db. A
 * `%` or `#` in a login or GitLab username is written as `%25` or `%23`: every `#` in a
 * key starts one of the parts above, so no login can spell another person's key. A
 * session without a GitLab claim whose login has neither keeps the bare
 * `<provider>:<login>` of 5.18.0, so the answers stored before stay valid; those of a
 * login with one (an Entra guest's UPN, `…#ext#@…`) stop matching, and stand in for
 * nothing more. `forget-user.ts` deletes a person's rows of every GitLab identity by the
 * prefix `personPrefix(<provider>:<login>)#gitlab-`, and the 5.18.0 key of the login as it was.
 */
import type { GitUser } from "../ports/git-provider.ts";

/** `%` and `#` written as `%25` and `%23`: no `#` is left that a part did not put there */
const escapeKey = (text: string): string => text.replace(/[%#]/g, (c) => (c === "%" ? "%25" : "%23"));

/** the `<provider>:<login>` part of a person's key: the identity, lower case, escaped */
export const personPrefix = (providerLogin: string): string => escapeKey(providerLogin.toLowerCase());

/** the key of the person a session is (the module comment) */
export function personKey(user: Pick<GitUser, "provider" | "login" | "gitlabId" | "gitlabLogin">): string {
  let key = personPrefix(`${user.provider}:${user.login}`);
  if (user.gitlabId !== undefined) key += `#gitlab-id=${user.gitlabId === null ? "none" : String(user.gitlabId)}`;
  if (user.gitlabLogin !== undefined) {
    key += user.gitlabLogin === null ? "#gitlab-login" : `#gitlab-login=${escapeKey(user.gitlabLogin.toLowerCase())}`;
  }
  return key;
}
