/**
 * GitHub implementation of the GitProvider interface (the release half of the
 * provider seam — push URL + PR creation on the App's installation token).
 *
 * Base URLs are configurable so the SAME code serves github.com, GitHub
 * Enterprise, and the test stub (test/stub-provider.ts):
 *   GITHUB_BASE_URL  (default https://github.com)      — push remotes
 *   GITHUB_API_URL   (default https://api.github.com)  — REST
 *
 * The provider represents the GitHub connection; every repo-scoped call takes
 * the target repo ("owner/name") explicitly (multi-repo).
 */
import { withTimeout } from "@designiq/github-app";

import { describeError } from "../../domain/error-detail.ts";
import { GitHostError, type GitProvider, type PullRequestRef } from "../../ports/git-provider.ts";
import { rateLimitWait } from "./rate-limit.ts";

/** GitHub's error body in a line: its message and the field errors it names */
export function githubReason(text: string): string {
  try {
    const body = JSON.parse(text) as { message?: unknown; errors?: Array<{ message?: unknown; code?: unknown }> };
    const details = (body.errors ?? [])
      .map((e) => (typeof e.message === "string" ? e.message : typeof e.code === "string" ? e.code : ""))
      .filter(Boolean);
    const message = typeof body.message === "string" ? body.message : "";
    const reason = [message, ...details].filter(Boolean).join(": ");
    if (reason) return reason.slice(0, 300);
  } catch {
    /* not JSON: the text itself */
  }
  return text.trim().slice(0, 300) || "no reason given";
}

/** a non-2xx answer of GitHub as a GitHostError (a rate limit with its wait) */
async function refusal(res: Response): Promise<GitHostError> {
  const text = await res.text();
  return new GitHostError("GitHub", res.status, githubReason(text), rateLimitWait(res, text));
}

export interface GitHubConfig {
  baseUrl?: string;
  apiUrl?: string;
}

export function createGitHubProvider(cfg: GitHubConfig = {}): GitProvider {
  const base = (cfg.baseUrl ?? "https://github.com").replace(/\/$/, "");
  const api = (cfg.apiUrl ?? "https://api.github.com").replace(/\/$/, "");

  /** one request; no answer at all (the network, a time limit) is a GitHostError with status 0 */
  const rest = async (token: string, path: string, init: RequestInit = {}): Promise<Response> => {
    try {
      return await fetch(`${api}${path}`, {
        ...withTimeout(init),
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "designiq-live-host",
          ...(init.headers ?? {}),
        },
      });
    } catch (e) {
      throw new GitHostError("GitHub", 0, describeError(e), undefined, e);
    }
  };

  return {
    id: "github",

    pushUrl(token, repo) {
      // protocol follows the configured base URL (https for github.com/GHE,
      // http for the local stub)
      const proto = base.startsWith("http://") ? "http" : "https";
      return `${proto}://x-access-token:${token}@${base.replace(/^https?:\/\//, "")}/${repo}.git`;
    },

    async createPullRequest(token, repo, { branch, base: baseBranch, title, body }) {
      const res = await rest(token, `/repos/${repo}/pulls`, {
        method: "POST",
        body: JSON.stringify({ head: branch, base: baseBranch, title, body }),
      });
      if (!res.ok) throw await refusal(res);
      const pr = (await res.json()) as { html_url: string; number: number };
      return { url: pr.html_url, number: pr.number } satisfies PullRequestRef;
    },

    async findPullRequest(token, repo, branch) {
      const owner = repo.split("/")[0] ?? "";
      const head = encodeURIComponent(`${owner}:${branch}`);
      const res = await rest(token, `/repos/${repo}/pulls?state=open&head=${head}&per_page=1`);
      if (!res.ok) throw await refusal(res);
      const [pr] = (await res.json()) as Array<{ html_url: string; number: number }>;
      return pr ? { url: pr.html_url, number: pr.number } : undefined;
    },
  };
}
