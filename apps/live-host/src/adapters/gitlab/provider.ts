/**
 * The GitLab release half: the push URL carrying the platform's token, a merge
 * request instead of a pull request (same PullRequestRef: its web URL and iid), and
 * the person's private commit email as the release commit's author. The merge
 * request's description runs no quick action (quick-actions.ts): it quotes test case
 * names, model names and paths, and GitLab would run a line of them as the token's bot.
 */
import { describeError } from "../../domain/error-detail.ts";
import { GitHostError, type GitProvider, type PullRequestRef } from "../../ports/git-provider.ts";
import { encodedPath, GitLabHttpError, gitlabJson } from "./api.ts";
import { escapeQuickActions } from "./quick-actions.ts";

/** GitLab's error body in a line: `message` (a string, a list, or field → list) or `error` */
export function gitlabReason(text: string): string {
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: unknown };
    const flat = (v: unknown): string[] =>
      typeof v === "string"
        ? [v]
        : Array.isArray(v)
          ? v.flatMap(flat)
          : v && typeof v === "object"
            ? Object.entries(v).flatMap(([k, inner]) => flat(inner).map((m) => `${k} ${m}`))
            : [];
    const reason = [...flat(body.message), ...flat(body.error)].join("; ");
    if (reason) return reason.slice(0, 300);
  } catch {
    /* not JSON: the text itself */
  }
  return text.trim().slice(0, 300) || "no reason given";
}

/** a GitLab failure as a GitHostError: its answer, or none at all (the network) */
function hostError(e: unknown): GitHostError {
  if (e instanceof GitLabHttpError) {
    return new GitHostError(
      "GitLab",
      e.status,
      gitlabReason(e.body),
      e.rateLimited ? (e.retryAfterMs ?? 60_000) : undefined,
      e,
    );
  }
  return new GitHostError("GitLab", 0, describeError(e), undefined, e);
}

export interface GitLabProviderConfig {
  baseUrl: string;
  /** the hostname of the GitLab's private commit emails when it is not GitLab's default,
   *  `users.noreply.<host>` (GITLAB_COMMIT_EMAIL_HOSTNAME): an administrator changed it,
   *  or the GitLab moved to another URL and kept the one it was installed with */
  commitEmailHostname?: string;
}

/** the host of a GitLab URL, as GitLab names itself (`gitlab.host`: no port) */
function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

export function createGitLabProvider(cfg: GitLabProviderConfig): GitProvider {
  const base = cfg.baseUrl.replace(/\/$/, "");
  /** the derived hostnames already named in the log */
  const named = new Set<string>();
  /** GitLab keeps the hostname it was installed with (it stores its default once), so
   *  one that moved to another URL, or whose administrator changed it, is told apart
   *  from the default only by comparing: the log names the one in use, once */
  const derived = (hostname: string): string => {
    if (!named.has(hostname)) {
      named.add(hostname);
      console.info(
        `GitLab release commits are authored by private commit emails at ${hostname}; ` +
          "set GITLAB_COMMIT_EMAIL_HOSTNAME when the GitLab's custom hostname for private commit emails " +
          "(Admin area, Settings > Preferences > Email) is another",
      );
    }
    return hostname;
  };
  return {
    id: "gitlab",

    /**
     * GitLab's private commit email, `<user id>-<username>@<hostname>`
     * (Gitlab::PrivateCommitEmail): GitLab attributes a commit carrying it to that
     * user by the id, whatever their own commit email setting, and it names no
     * address of theirs. The hostname is GitLab's default, `users.noreply.<host>` with
     * the host GitLab names itself by (its users' web URLs), unless configured: GitLab
     * keeps the one it was installed with after a move to another URL. A user GitLab
     * does not know gets an address that names nobody, never a guess.
     */
    async commitEmail(token, login) {
      const users = await gitlabJson<Array<{ id: number; username: string; web_url?: string }>>(
        { baseUrl: base, token },
        `/users?username=${encodeURIComponent(login)}`,
      );
      const user = users.find((u) => u.username.toLowerCase() === login.toLowerCase());
      const hostname =
        cfg.commitEmailHostname ?? derived(`users.noreply.${hostOf(user?.web_url) ?? new URL(base).hostname}`);
      return user ? `${user.id}-${user.username}@${hostname}` : `${login}@${hostname}`;
    },

    pushUrl(token, repo) {
      // GitLab takes any user name with a token as the password; `oauth2` is the documented one
      const url = new URL(`${base}/${repo}.git`);
      url.username = "oauth2";
      url.password = token;
      return url.toString();
    },

    async createPullRequest(token, repo, args): Promise<PullRequestRef> {
      const mr = await gitlabJson<{ web_url: string; iid: number }>(
        { baseUrl: base, token },
        `/projects/${encodedPath(repo)}/merge_requests`,
        {
          method: "POST",
          body: JSON.stringify({
            source_branch: args.branch,
            target_branch: args.base,
            title: args.title,
            description: escapeQuickActions(args.body),
            remove_source_branch: true,
          }),
        },
      ).catch((e: unknown) => {
        throw hostError(e);
      });
      return { url: mr.web_url, number: mr.iid };
    },

    async findPullRequest(token, repo, branch) {
      const open = await gitlabJson<Array<{ web_url: string; iid: number }>>(
        { baseUrl: base, token },
        `/projects/${encodedPath(repo)}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&per_page=1`,
      ).catch((e: unknown) => {
        throw hostError(e);
      });
      const [mr] = open;
      return mr ? { url: mr.web_url, number: mr.iid } : undefined;
    },
  };
}
