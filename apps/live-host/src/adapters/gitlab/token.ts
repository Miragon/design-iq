/**
 * The platform's GitLab token (GITLAB_TOKEN): whether GitLab takes it, and when it
 * expires. Every request of the connector tells its watch how GitLab answered
 * (api.ts): a 401 is GitLab refusing the token itself, never a person, so the
 * connector reads it as "cannot answer" (source.ts), and this module says so once, at
 * ERROR, naming GITLAB_TOKEN. GitLab's `GET /personal_access_tokens/self` (any
 * personal, group or project access token) confirms it and names the token's expiry:
 * read at boot and once a day, a token that expires within 14 days is a WARN line
 * each time, and the startup report shows the date. A boot while GitLab did not answer
 * (it takes minutes to start after a site restart) leaves the token unknown until
 * GitLab answers a request: then it is asked again, and the log names the expiry.
 *
 * Without this, an expired token looked like every person losing their access: each
 * permission check took GitLab's 401 for a definite no, every live connection ended
 * and every overview was empty, all at INFO.
 */
import { describeError } from "../../domain/error-detail.ts";
import { type GitLabApi, GitLabHttpError, gitlabJson, gitlabReason, type GitLabWatch } from "./api.ts";

/** a token that expires within this many days is warned about */
export const EXPIRY_WARNING_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;

/** what GitLab says of its token */
export interface GitLabTokenInfo {
  /** the token's name in GitLab */
  name: string | null;
  /** the day it expires (YYYY-MM-DD), null: never */
  expiresAt: string | null;
  /** its user: a group or project access token's bot, or the bot user of a personal one */
  userId: number | null;
  scopes: string[];
}

export type GitLabTokenState =
  /** not asked yet */
  | { state: "unchecked" }
  /** GitLab takes it */
  | { state: "ok"; info: GitLabTokenInfo; at: number }
  /** GitLab refused it (401): expired or revoked */
  | { state: "refused"; reason: string; since: number }
  /** GitLab could not be asked (no answer, or no such endpoint): nothing is known */
  | { state: "unknown"; reason: string; since: number };

export interface GitLabToken {
  /** what the connector's requests report to (GitLabApi.watch) */
  readonly watch: GitLabWatch;
  state(): GitLabTokenState;
  /** ask GitLab about its token now; a check in flight is shared */
  check(): Promise<GitLabTokenState>;
  /** check again every `everyMs` (a day), the first time `everyMs` from now (the start
   *  checked already); returns the stop */
  keepChecking(everyMs?: number): () => void;
  /** the expiry warning, while the token expires within EXPIRY_WARNING_DAYS */
  expiryWarning(): string | undefined;
  /** what a person is told while the token is refused (undefined: nothing to tell) */
  problem(): string | undefined;
}

export interface GitLabTokenOptions {
  now?: () => number;
  /** how long after a check a 401 asks GitLab again (the refusal holds meanwhile) */
  recheckMs?: number;
}

/** the whole days from `now` to the start of `day` (UTC), rounded up */
export function daysUntil(day: string, now: number): number {
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : Math.ceil((at - now) / DAY_MS) || 0;
}

export function createGitLabToken(
  api: Pick<GitLabApi, "baseUrl" | "token">,
  opts: GitLabTokenOptions = {},
): GitLabToken {
  const now = opts.now ?? Date.now;
  const recheckMs = opts.recheckMs ?? 60_000;
  let current: GitLabTokenState = { state: "unchecked" };
  let inFlight: Promise<GitLabTokenState> | undefined;
  let lastCheck = 0;
  /** the last check failed for a reason that passes (no answer, a 5xx, a rate limit):
   *  the next request GitLab answers asks again. A GitLab without the endpoint (404) is
   *  not asked on every request */
  let askAgain = false;
  /** when GitLab last refused the token (a request's 401, or its own word); 0: it took
   *  a request since. A refusal that sticks (a GitLab without the endpoint that ends it)
   *  keeps no request from GitLab for longer than recheckMs */
  let lastRefusal = 0;
  const base = api.baseUrl.replace(/\/$/, "");

  function refusedNow(reason: string): void {
    lastRefusal = now();
    if (current.state === "refused") return;
    current = { state: "refused", reason, since: now() };
    console.error(
      `GITLAB_TOKEN was refused by ${base} (401: ${reason}): it expired or was revoked. Until a new token is set ` +
        "(GITLAB_TOKEN or GITLAB_TOKEN_FILE, then a restart), designIQ cannot ask GitLab who may write: people keep " +
        "the access they last had (for up to a day) and open connections stay, while repository syncs, releases, " +
        "todos and fetches from GitLab fail",
    );
  }

  async function ask(): Promise<GitLabTokenState> {
    lastCheck = now();
    try {
      const self = await gitlabJson<{
        name?: string | null;
        expires_at?: string | null;
        user_id?: number | null;
        scopes?: string[];
        active?: boolean;
        revoked?: boolean;
      }>(api, "/personal_access_tokens/self");
      if (self.revoked === true || self.active === false) {
        refusedNow(self.revoked ? "the token is revoked" : "the token is not active");
        return current;
      }
      const was = current.state;
      const expiresAt = self.expires_at ?? null;
      current = {
        state: "ok",
        info: { name: self.name ?? null, expiresAt, userId: self.user_id ?? null, scopes: self.scopes ?? [] },
        at: now(),
      };
      if (was === "refused") console.log(`GitLab takes GITLAB_TOKEN again (${base})`);
      // not known at boot (GitLab did not answer then): the banner missed what the log says now
      if (was === "unknown") {
        console.log(
          `GitLab takes GITLAB_TOKEN (${base}): it ${expiresAt ? `expires on ${expiresAt}` : "does not expire"}`,
        );
      }
      askAgain = false;
      const warning = expiryWarning();
      // the log writes a console.warn line at its warn level
      if (warning) console.warn(warning);
      return current;
    } catch (e) {
      if (e instanceof GitLabHttpError && e.status === 401) {
        refusedNow(gitlabReason(e.body));
        return current;
      }
      // no answer, or a GitLab without the endpoint (before 15.5): a refusal stays
      // what it was, since only GitLab taking the token again ends it
      const reason = e instanceof GitLabHttpError ? `${e.status}: ${gitlabReason(e.body)}` : describeError(e);
      askAgain = !(e instanceof GitLabHttpError) || e.status >= 500 || e.rateLimited;
      if (current.state !== "refused") current = { state: "unknown", reason, since: now() };
      console.log(`GitLab's token could not be checked (${reason})`);
      return current;
    }
  }

  function check(): Promise<GitLabTokenState> {
    inFlight ??= ask().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  }

  function expiryWarning(): string | undefined {
    if (current.state !== "ok" || !current.info.expiresAt) return undefined;
    const days = daysUntil(current.info.expiresAt, now());
    if (days > EXPIRY_WARNING_DAYS) return undefined;
    return (
      `GITLAB_TOKEN expires on ${current.info.expiresAt} (${days <= 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}): ` +
      "create a new one (scope api, role Developer) and set it before then, or designIQ loses its access to GitLab " +
      "that day"
    );
  }

  /** the check askSoon put off to the end of the minute */
  let later: ReturnType<typeof setTimeout> | undefined;
  /** ask GitLab whether it takes the token, at most once a minute (recheckMs): an ask
   *  within the minute is put off to its end, never dropped. Without that, the request
   *  that first got an answer after a boot whose check met no GitLab (30 s later, the
   *  registry's retry) asked nothing, and nothing asked again until the daily check */
  function askSoon(): void {
    const wait = lastCheck + recheckMs - now();
    if (wait <= 0) {
      void check();
      return;
    }
    later ??= setTimeout(() => {
      later = undefined;
      if (current.state !== "ok") void check();
    }, wait);
    later.unref?.();
  }

  const watch: GitLabWatch = {
    refused(_path, body) {
      // the refusal holds at once; GitLab is asked to confirm it, at most once a minute
      refusedNow(gitlabReason(body));
      if (now() - lastCheck >= recheckMs) void check();
    },
    answered() {
      lastRefusal = 0;
      // a request it took while it counts as refused: ask whether it works again; while
      // nothing is known (a boot GitLab did not answer): ask now that it answers
      const ask =
        current.state === "refused" || current.state === "unchecked" || (current.state === "unknown" && askAgain);
      if (ask) askSoon();
    },
    refusing() {
      // within the minute after a refusal: the permission checks every gated request
      // asks for every connected repository (application/authz.ts) are not sent, each
      // would meet the same 401. The first after it is, and asks GitLab about its token
      return current.state === "refused" && now() - lastRefusal < recheckMs;
    },
  };

  return {
    watch,
    state: () => current,
    check,
    keepChecking(everyMs = DAY_MS) {
      const timer = setInterval(() => void check(), everyMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },
    expiryWarning,
    problem() {
      return current.state === "refused"
        ? "designIQ's connection to GitLab is broken: GitLab refused its access token (it expired or was revoked). " +
            "You keep the access you had, while releases, todos and new repositories wait until your administrator " +
            "sets a new token."
        : undefined;
    },
  };
}
