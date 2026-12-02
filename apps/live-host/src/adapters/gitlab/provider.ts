/**
 * The GitLab release half: the push URL carrying the platform's token, a merge
 * request instead of a pull request (same PullRequestRef: its web URL and iid), and
 * the person's private commit email as the release commit's author. The merge
 * request's description runs no quick action (quick-actions.ts): it quotes test case
 * names, model names and paths, and GitLab would run a line of them as the token's bot.
 *
 * GitLab learns of a pushed branch asynchronously (its PostReceive job refreshes the
 * project's branch cache): a merge request opened right after a push, while another
 * push to the project is being processed, can be refused with "source_branch does not
 * exist". That one refusal is asked again a few times, waiting a little longer each
 * time; every other is the release's answer.
 */
import { describeError } from "../../domain/error-detail.ts";
import { GitHostError, type GitProvider, type PullRequestRef } from "../../ports/git-provider.ts";
import { encodedPath, type GitLabApi, GitLabHttpError, gitlabJson, gitlabReason, type GitLabWatch } from "./api.ts";
import { escapeQuickActions } from "./quick-actions.ts";

export { gitlabReason };

/** a GitLab failure as a GitHostError: its answer, or none at all (the network) */
export function gitlabHostError(e: unknown): GitHostError {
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
  /** hears how GitLab took the token (token.ts) */
  watch?: GitLabWatch;
  /** the waits before each new try of a merge request GitLab refused because it did not
   *  see the pushed branch yet (default 0.5, 1, 2 and 4 s) */
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

const RETRY_DELAYS_MS = [500, 1000, 2000, 4000];

/** GitLab refused a merge request because it does not see its pushed branch yet */
export const branchNotSeenYet = (e: unknown): boolean =>
  e instanceof GitLabHttpError &&
  (e.status === 400 || e.status === 422) &&
  gitlabReason(e.body).includes("source_branch does not exist");

/** how many earlier open releases are read for the files they ship */
const EARLIER_RELEASES = 20;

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
  const api = (token: string): GitLabApi => ({ baseUrl: base, token, watch: cfg.watch });
  const delays = cfg.retryDelaysMs ?? RETRY_DELAYS_MS;
  const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /** the token's user (its bot), per token: whose merge requests are releases */
  const tokenUsers = new Map<string, Promise<number | undefined>>();
  const tokenUser = (token: string): Promise<number | undefined> => {
    let user = tokenUsers.get(token);
    if (!user) {
      user = gitlabJson<{ id?: number }>(api(token), "/user").then(
        (u) => u.id,
        () => {
          tokenUsers.delete(token);
          return undefined;
        },
      );
      tokenUsers.set(token, user);
    }
    return user;
  };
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
     * keeps the one it was installed with after a move to another URL. A person known
     * by their user id (`account`) is named by that id, no user looked up by a name:
     * a username someone else took since would credit them. By a username, a user
     * GitLab does not know gets an address that names nobody, never a guess.
     */
    async commitEmail(token, login, account) {
      const hostname = (webUrl: string | undefined): string =>
        cfg.commitEmailHostname ?? derived(`users.noreply.${hostOf(webUrl) ?? new URL(base).hostname}`);
      if (account) return `${account.id}-${account.username}@${hostname(account.webUrl)}`;
      const users = await gitlabJson<Array<{ id: number; username: string; web_url?: string }>>(
        api(token),
        `/users?username=${encodeURIComponent(login)}`,
      ).catch((e: unknown) => {
        throw gitlabHostError(e);
      });
      const user = users.find((u) => u.username.toLowerCase() === login.toLowerCase());
      return user ? `${user.id}-${user.username}@${hostname(user.web_url)}` : `${login}@${hostname(undefined)}`;
    },

    pushUrl(token, repo) {
      // GitLab takes any user name with a token as the password; `oauth2` is the documented one
      const url = new URL(`${base}/${repo}.git`);
      url.username = "oauth2";
      url.password = token;
      return url.toString();
    },

    async createPullRequest(token, repo, args): Promise<PullRequestRef> {
      const open = () =>
        gitlabJson<{ web_url: string; iid: number }>(api(token), `/projects/${encodedPath(repo)}/merge_requests`, {
          method: "POST",
          body: JSON.stringify({
            source_branch: args.branch,
            target_branch: args.base,
            title: args.title,
            description: escapeQuickActions(args.body),
            remove_source_branch: true,
          }),
        });
      for (let attempt = 0; ; attempt++) {
        try {
          const mr = await open();
          return { url: mr.web_url, number: mr.iid };
        } catch (e) {
          // GitLab did not see the branch pushed a moment ago yet: ask again shortly
          if (attempt < delays.length && branchNotSeenYet(e)) {
            console.log(
              `${repo}: GitLab does not see ${args.branch} yet, opening its merge request again in ${delays[attempt]} ms`,
            );
            await sleep(delays[attempt]!);
            continue;
          }
          throw gitlabHostError(e);
        }
      }
    },

    async findPullRequest(token, repo, branch) {
      const open = await gitlabJson<Array<{ web_url: string; iid: number }>>(
        api(token),
        `/projects/${encodedPath(repo)}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&per_page=1`,
      ).catch((e: unknown) => {
        throw gitlabHostError(e);
      });
      const [mr] = open;
      return mr ? { url: mr.web_url, number: mr.iid } : undefined;
    },

    async openReleases(token, repo) {
      const author = await tokenUser(token);
      if (author === undefined) return [];
      const project = `/projects/${encodedPath(repo)}`;
      const open = await gitlabJson<
        Array<{ web_url: string; iid: number; source_branch: string; target_branch: string }>
      >(
        api(token),
        `${project}/merge_requests?state=opened&author_id=${author}&order_by=created_at&sort=desc&per_page=${EARLIER_RELEASES}`,
      ).catch((e: unknown) => {
        throw gitlabHostError(e);
      });
      const releases = open.filter((mr) => mr.source_branch.startsWith("release/"));
      return Promise.all(
        releases.map(async (mr) => {
          // its branch compared with its target, straight from the repository: a merge
          // request's own diff is computed after it is opened, and one opened a second ago
          // has none yet
          const compared = await gitlabJson<{
            diffs?: Array<{ old_path: string; new_path: string; renamed_file?: boolean; deleted_file?: boolean }>;
          }>(
            api(token),
            `${project}/repository/compare?from=${encodeURIComponent(mr.target_branch)}&to=${encodeURIComponent(mr.source_branch)}`,
          ).catch((e: unknown) => {
            throw gitlabHostError(e);
          });
          const files = (compared.diffs ?? []).flatMap((d) =>
            d.renamed_file ? [d.old_path, d.new_path] : [d.deleted_file ? d.old_path : d.new_path],
          );
          return { url: mr.web_url, number: mr.iid, reference: `!${mr.iid}`, branch: mr.source_branch, files };
        }),
      );
    },

    async closeRequest(token, repo, number, note) {
      const path = `/projects/${encodedPath(repo)}/merge_requests/${number}`;
      try {
        // another release closed it a moment ago, or someone merged it: nothing to say
        const mr = await gitlabJson<{ state: string }>(api(token), path);
        if (mr.state !== "opened") return false;
        await gitlabJson(api(token), `${path}/notes`, {
          method: "POST",
          // a note runs quick actions too
          body: JSON.stringify({ body: escapeQuickActions(note) }),
        });
        await gitlabJson(api(token), path, { method: "PUT", body: JSON.stringify({ state_event: "close" }) });
        return true;
      } catch (e) {
        throw gitlabHostError(e);
      }
    },
  };
}
