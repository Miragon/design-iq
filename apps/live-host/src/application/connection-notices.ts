/**
 * What a signed-in person is told about the host's git connections (GET /api/me, the
 * start page's notices), and when.
 *
 * A refused GITLAB_TOKEN or GitHub App key is told at once: it lasts until an
 * administrator sets a new one. A connection whose listing fails (GitHub or GitLab not
 * answering, a rate limit, a certificate not trusted) is told only once a listing made
 * CONNECTION_GRACE_MS or more after it began to fail failed too (listingDegraded), as
 * /healthz counts it (server.ts connectionHealth): every signed-in person reads the
 * notice, and a blip or a short rate limit that the next listing mends should not tell
 * a whole team that designIQ cannot reach their git host. Counted to the last listing,
 * not to now: a failure that ended after the last listing but before the grace would
 * otherwise be told until the next one. The registry tries a failed listing again after
 * 30 s, at doubling intervals, and once more when a failure's grace ends
 * (repos/registry.ts keepFresh).
 */

/** how long a connection's listing fails before /healthz says connectionsDegraded and
 *  the start page tells people */
export const CONNECTION_GRACE_MS = 5 * 60_000;

/** a connection the last sync could not list (repos/registry.ts syncHealth) */
export interface ListingProblem {
  /** the source's id ("gitlab", "github-app") */
  source: string;
  /** since when its listing fails */
  since: number;
}

/** whether a listing problem counts (/healthz connectionsDegraded, the start page's
 *  notice): the last listing, at `checkedAt`, still failed CONNECTION_GRACE_MS or more
 *  after the failure began */
export function listingDegraded(problem: ListingProblem, checkedAt: number, graceMs = CONNECTION_GRACE_MS): boolean {
  return checkedAt - problem.since >= graceMs;
}

export function connectionNotices(state: {
  problems: readonly ListingProblem[];
  /** when the last listing ended (repos/registry.ts syncHealth().at), which found `problems` */
  checkedAt: number;
  /** what the GitLab token's watch tells (adapters/gitlab/token.ts), if anything */
  tokenProblem?: string;
  /** what the GitHub App key's watch tells (adapters/github/app-watch.ts), if anything */
  keyProblem?: string;
  graceMs?: number;
}): string[] {
  const graceMs = state.graceMs ?? CONNECTION_GRACE_MS;
  const notices = [state.tokenProblem, state.keyProblem].filter((n): n is string => n !== undefined);
  for (const p of state.problems) {
    // the GitLab's own listing (alone, or a composed source's), else the primary's: GitHub
    const gitlab = p.source === "gitlab";
    // a refused token or key says it better
    if (gitlab ? state.tokenProblem : state.keyProblem) continue;
    // not yet: the next listing may mend it
    if (!listingDegraded(p, state.checkedAt, graceMs)) continue;
    notices.push(
      `designIQ cannot reach ${gitlab ? "GitLab" : "GitHub"} right now: repositories added there do not show up ` +
        "yet, and releases and todos may fail. Your administrator sees why in the host's log.",
    );
  }
  return notices;
}
