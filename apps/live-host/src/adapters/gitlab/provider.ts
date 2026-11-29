/**
 * The GitLab release half: the push URL carrying the platform's token, and a merge
 * request instead of a pull request (same PullRequestRef: its web URL and iid).
 */
import type { GitProvider, PullRequestRef } from "../../ports/git-provider.ts";
import { encodedPath, gitlabJson } from "./api.ts";

export function createGitLabProvider(cfg: { baseUrl: string }): GitProvider {
  const base = cfg.baseUrl.replace(/\/$/, "");
  return {
    id: "gitlab",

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
            description: args.body,
            remove_source_branch: true,
          }),
        },
      );
      return { url: mr.web_url, number: mr.iid };
    },
  };
}
