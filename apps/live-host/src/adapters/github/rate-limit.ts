/**
 * GitHub's "slow down", read alike by every caller of its REST API: the issue tracker
 * (issues.ts), the release half (provider.ts) and the permission checks (app-source.ts).
 *
 * GitHub says it three ways: a `retry-after` header (seconds), an exhausted primary
 * quota (`x-ratelimit-remaining: 0`, until `x-ratelimit-reset`), or a secondary rate
 * limit, which may come as a 403 or a 429 with neither header and only its message
 * ("You have exceeded a secondary rate limit"). A 429 is one whatever it carries.
 *
 * The permission checks also pause while GitHub asks them to wait (RateLimitPause): a
 * check sent during a rate limit only prolongs it, and every overview asks about
 * every connected repository at once. A 403 that is a rate limit is no
 * person's no: the access cache keeps the last known answer meanwhile (repos/access.ts).
 */
import { ProviderUnreachable } from "../../ports/connection-source.ts";

/** how long GitHub asks a client to wait after a secondary limit that names no wait */
export const DEFAULT_WAIT_MS = 60_000;
/** the longest wait a header may ask for: the primary quota resets within the hour */
const MAX_NAMED_WAIT_MS = 60 * 60_000;
/** the longest wait the doubling after a limit that names none reaches */
const MAX_DOUBLED_WAIT_MS = 15 * 60_000;

/** GitHub's "slow down": a 403/429 carrying retry-after, an exhausted primary
 *  quota, the secondary-rate-limit message, or any 429: the wait it asks for, else
 *  undefined (a real refusal). */
export function rateLimitWait(
  res: Pick<Response, "status" | "headers">,
  text: string,
  now = Date.now(),
): number | undefined {
  if (res.status !== 403 && res.status !== 429) return undefined;
  const retryAfter = Number(res.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    return Number.isFinite(reset) && reset > now ? reset - now : DEFAULT_WAIT_MS;
  }
  // secondary limits without headers: GitHub asks for at least a minute
  return res.status === 429 || /rate limit/i.test(text) ? DEFAULT_WAIT_MS : undefined;
}

/** whether GitHub named the wait in a header (else rateLimitWait's minute is a guess) */
export function namedWait(res: Pick<Response, "headers">): boolean {
  const retryAfter = Number(res.headers.get("retry-after"));
  return (Number.isFinite(retryAfter) && retryAfter > 0) || res.headers.get("x-ratelimit-remaining") === "0";
}

/** a permission check GitHub refused for a rate limit, or one not sent while it asks to wait */
export class GitHubRateLimited extends ProviderUnreachable {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GitHubRateLimited";
  }
}

/**
 * The pause of one kind of request per GitHub App installation (its token's limits are
 * its own): within the wait GitHub asked for after a rate limit, no such request is
 * sent. The wait is the one GitHub named (retry-after, else until x-ratelimit-reset),
 * else a minute, doubled each time the first request after a pause meets a limit again
 * (GitHub's advice), up to 15 minutes. Requests that were on their way when the pause
 * began change nothing, whatever GitHub answers them: the same limit heard again, or an
 * answer that GitHub had accepted before it began to refuse, which ends no pause. Logged
 * once when a pause begins (WARN) and once when GitHub answers again, never per request.
 */
export interface RateLimitPause {
  /** how long requests of `installation` still wait, in ms; 0: none */
  waiting(installation: number): number;
  /** GitHub refused a request of `installation`, sent at `sentAt`, for a rate limit:
   *  `waitMs` as rateLimitWait read it, `named` whether a header named it */
  limited(installation: number, waitMs: number, sentAt: number, named: boolean, reason: string): void;
  /** GitHub answered a request of `installation`, sent at `sentAt`, not with a rate
   *  limit: a pause is over, unless the request was sent before it began */
  answered(installation: number, sentAt: number): void;
}

export function createRateLimitPause(opts: { what: string; now?: () => number }): RateLimitPause {
  const now = opts.now ?? Date.now;
  /** per installation: when the pause began, until when, and how often it was renewed */
  const pauses = new Map<number, { since: number; until: number; renewals: number }>();

  return {
    waiting(installation) {
      const pause = pauses.get(installation);
      return pause ? Math.max(0, pause.until - now()) : 0;
    },
    limited(installation, waitMs, sentAt, named, reason) {
      const current = pauses.get(installation);
      // on its way when the pause began: the same limit, already heard
      if (current && sentAt < current.since) return;
      const renewals = current ? current.renewals + 1 : 0;
      const wait = named ? Math.min(waitMs, MAX_NAMED_WAIT_MS) : Math.min(waitMs * 2 ** renewals, MAX_DOUBLED_WAIT_MS);
      const at = now();
      pauses.set(installation, { since: at, until: at + wait, renewals });
      console.warn(
        `GitHub rate-limited the ${opts.what} of installation ${installation} (${reason}): ` +
          `${current ? "again after its pause, so " : ""}none is sent for ${Math.round(wait / 1000)} s, ` +
          "and people keep the access they last had",
      );
    },
    answered(installation, sentAt) {
      const pause = pauses.get(installation);
      // on its way when the pause began: GitHub took it before it began to refuse, which
      // says nothing about the limit (a straggler ended the pause and reset its doubling)
      if (!pause || sentAt < pause.since) return;
      pauses.delete(installation);
      console.log(`GitHub answers the ${opts.what} of installation ${installation} again`);
    },
  };
}
