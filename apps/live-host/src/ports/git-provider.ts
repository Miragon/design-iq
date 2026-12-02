/**
 * Git-provider abstraction — the RELEASE half of the provider seam: what the
 * Live Host does on a git host with the PLATFORM's credential (the App's
 * installation token) once a release is due: the authenticated push URL and
 * PR/MR creation. The release flow never mentions a concrete provider.
 *
 * There is no user-credentialed half any more (ADR 0007): people authenticate
 * at the IdP, and whether an identity may write a repository is answered
 * app-side by the sibling seam — src/ports/connection-source.ts
 * (RepoConnectionSource.checkUserPermission, ADR 0001). A GitLab port
 * implements BOTH interfaces; an early GitLab draft of the old user-OAuth
 * shape exists in git history (`08b6c20` era).
 *
 * Multi-repo (docs/multi-repo-architecture.md): the provider represents the
 * CONNECTION to a git host, not a repository — every repo-scoped capability
 * takes the target repo's full path per call (GitHub "owner/name", GitLab
 * "group/sub/project" — multi-segment paths are supported end to end).
 */

export interface GitUser {
  /** provider-unique login, e.g. "dominikhorn93" */
  login: string;
  name: string;
  avatarUrl: string | null;
  /** where the identity came from: "oidc" (the IdP login / a bearer JWT) or
   * "local" (a LIVE_AUTH=none host's principal) */
  provider: string;
  /** the person's GitLab username (LIVE_OIDC_GITLAB_LOGIN_CLAIM); null: that claim is
   *  configured and the person has none, so no GitLab identity at all (never `login`, a
   *  GitHub name anyone may pick); absent: no such claim configured, `login` is GitLab's */
  gitlabLogin?: string | null;
  /** the person's GitLab user id (LIVE_OIDC_GITLAB_ID_CLAIM): the GitLab user they are,
   *  by an id a rename does not change; null: that claim is configured and the person has
   *  none (or one that is no user id), so no GitLab identity at all, never `login`; absent:
   *  no such claim configured. Never set beside `gitlabLogin` */
  gitlabId?: number | null;
}

/**
 * The person as a repository's git host knows them (`hostId`: the GitProvider's id),
 * whom what designIQ writes there names: a release's request (`by @…`), a todo's
 * attribution, the note a close leaves. A GitLab with its own login claim knows them
 * by their GitLab username (`gitlabLogin`): there the designIQ login would mention
 * whoever has that name. One that knows them by their user id (`gitlabId`) names them
 * by the username only the GitLab can tell (currentHostLogin): here, "unknown".
 * Everywhere else it is the login.
 */
export function hostLogin(
  user: Pick<GitUser, "login" | "gitlabLogin" | "gitlabId">,
  hostId: string | undefined,
): string {
  if (hostId !== "gitlab") return user.login;
  if (user.gitlabId !== undefined) return "unknown";
  return user.gitlabLogin !== undefined ? (user.gitlabLogin ?? "unknown") : user.login;
}

/**
 * hostLogin, with the username a GitLab gives the person's user id NOW (`usernameOf`):
 * a rename in GitLab is followed, so a text never mentions the name someone else may
 * have taken since. A GitLab that cannot tell it (no such user, no answer) leaves
 * hostLogin's "unknown". Without a user id, hostLogin as it is.
 */
export async function currentHostLogin(
  user: Pick<GitUser, "login" | "gitlabLogin" | "gitlabId">,
  provider: Pick<GitProvider, "id" | "usernameOf"> | undefined,
): Promise<string> {
  if (provider?.id === "gitlab" && typeof user.gitlabId === "number" && provider.usernameOf) {
    const username = await provider.usernameOf(user.gitlabId).catch(() => undefined);
    if (username) return username;
  }
  return hostLogin(user, provider?.id);
}

export interface PullRequestRef {
  url: string;
  number: number;
}

/**
 * The git host refused a request of the release, or did not answer (review M69):
 * what a person reads to know what to do. `status` 0 = no answer (the network);
 * `retryAfterMs` = a rate limit, and how long the host asked to wait.
 */
export class GitHostError extends Error {
  /** "GitHub", "GitLab" */
  readonly host: string;
  readonly status: number;
  readonly retryAfterMs: number | undefined;
  /** the host's own words, short (its message, the field errors it names) */
  readonly reason: string;
  constructor(host: string, status: number, reason: string, retryAfterMs?: number, cause?: unknown) {
    super(
      `${host} ${status === 0 ? "did not answer" : `answered ${status}`}: ${reason}`,
      cause ? { cause } : undefined,
    );
    this.name = "GitHostError";
    this.host = host;
    this.status = status;
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface GitProvider {
  /** provider id ("github", "gitlab") */
  readonly id: string;

  /** The username the host's user `id` has now (GitUser.gitlabId), read with the
   * platform's own credential: what designIQ writes names the person by it
   * (currentHostLogin), so a rename on the host is followed. undefined: the host knows no
   * such user. Optional: a host that knows people by their login only has none. */
  usernameOf?(id: number): Promise<string | undefined>;

  /** The address a release commit names the releasing person by: one the git host
   * attributes to that person's account (their avatar, a link to their profile)
   * and that exposes no address they did not make public. `login` is their name on
   * this host. Absent: GitHub's noreply form, `<login>@users.noreply.<id>.com`. */
  commitEmail?(token: string, login: string): Promise<string>;

  /** HTTPS remote URL for the given repo carrying the credential (`git push`). */
  pushUrl(token: string, repo: string): string;

  /** Open a pull/merge request on the given repo with the given credential —
   * the App's installation token, so the PR is bot-authored with the human as
   * git author (ADR 0001). */
  createPullRequest(
    token: string,
    repo: string,
    args: {
      branch: string;
      base: string;
      title: string;
      body: string;
    },
  ): Promise<PullRequestRef>;

  /** The OPEN pull/merge request from `branch`, if there is one: a release whose
   *  request was opened while its answer got lost finds it here instead of opening
   *  a second one (review M69). Optional: without it, a failed request is a failure. */
  findPullRequest?(token: string, repo: string, branch: string): Promise<PullRequestRef | undefined>;

  /** The open requests of earlier releases on `repo` (opened with this credential from a
   *  `release/` branch), newest first, each with its reference as the host writes it
   *  (GitLab `!12`) and the paths its branch changes (both of a rename): a release that
   *  ships the same files names them, and closes each it supersedes. Two releases opened
   *  at the same moment do not see each other. Optional: without it, none is named or
   *  closed. */
  openReleases?(token: string, repo: string): Promise<Array<EarlierRelease>>;

  /** Close the request `number` with `note` (the host's own text: it runs no command)
   *  if it is still open; false: it was not open any more. Optional, with openReleases. */
  closeRequest?(token: string, repo: string, number: number, note: string): Promise<boolean>;
}

/** an earlier release's request that is still open (GitProvider.openReleases) */
export interface EarlierRelease extends PullRequestRef {
  /** how the host refers to it in a text (GitLab `!12`) */
  reference: string;
  branch: string;
  /** the paths it changes, both of a rename */
  files: string[];
}
