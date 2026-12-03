/**
 * The GitHub App's connection to GitHub: whether GitHub takes the app's key, and
 * whether GitHub answers at all, the GitHub side of what adapters/gitlab/token.ts
 * does for GITLAB_TOKEN.
 *
 * A request signed with the app's key (an app JWT: the listing of the app's
 * installations, the mint of an installation token) that GitHub answers 401 is
 * GitHub refusing the app itself: its private key was revoked or replaced,
 * GITHUB_APP_ID names another app, or the host's clock is off by more than a
 * minute. That says nothing about any person, so a permission check that meets it
 * cannot answer (repos/access.ts then keeps the last known answer), and this
 * module says so once, at ERROR, naming the settings. A request with an
 * installation token that GitHub answers proves nothing about the key (the token
 * outlives a revoked key by up to an hour): only a request signed with the key
 * ends a refusal.
 *
 * Without this, a refused key looked like every person losing their access (each
 * permission check took the mint's 401 for a definite no, and stored it), and
 * while GitHub did not answer, each request that asks about every connected
 * repository (the overview: application/overview.ts) asked GitHub once per
 * repository and wrote a line per check.
 *
 * Two pauses keep the checks from asking GitHub over and over (a third, while GitHub
 * asks to slow down, is rate-limit.ts's):
 *   refusing     within the minute after GitHub last refused the key, no
 *                installation token is minted (watchedMint): each mint would meet
 *                the same 401. The first after the minute is sent
 *   unreachable  within 30 s after GitHub last gave no answer (no connection, a
 *                time-out, a 5xx) and none since, no permission check is sent
 *                (app-source.ts). Any answer ends it
 */
import { GitHubHttpError } from "@designiq/github-app";

import { describeError } from "../../domain/error-detail.ts";
import { PlatformCredentialRefused, ProviderUnreachable } from "../../ports/connection-source.ts";
import type { MintFn } from "../../repos/token-minter.ts";

export type GitHubAppKeyState =
  /** no request signed with the key has been answered yet */
  | { state: "unchecked" }
  /** GitHub took the key */
  | { state: "ok"; at: number }
  /** GitHub refused the key (401) */
  | { state: "refused"; reason: string; since: number };

export interface GitHubAppWatch {
  /** GitHub answered a request signed with the app's key with 401 */
  keyRefused(reason: string): void;
  /** GitHub took a request signed with the app's key */
  keyTaken(): void;
  /** GitHub gave no answer: no connection, a time-out, a 5xx */
  unanswered(reason: string): void;
  /** GitHub answered a request (any status but a 5xx) */
  answered(): void;
  /** whether GitHub refused the key within the last minute and took it in no
   *  request since: a mint would only meet the same 401 */
  refusing(): boolean;
  /** whether GitHub gave no answer within the last 30 s and answered nothing since */
  unreachable(): boolean;
  state(): GitHubAppKeyState;
  /** what a person is told while the key is refused (undefined: nothing to tell) */
  problem(): string | undefined;
}

export interface GitHubAppWatchOptions {
  now?: () => number;
  /** how long after GitHub refused the key no mint is sent */
  recheckMs?: number;
  /** how long after GitHub gave no answer no permission check is sent */
  outageMs?: number;
}

/** a permission check GitHub could not answer because it refused the app's key */
export class GitHubAppKeyRefused extends PlatformCredentialRefused {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GitHubAppKeyRefused";
  }
}

/** a permission check GitHub gave no answer to, or one not sent while it gives none */
export class GitHubUnreachable extends ProviderUnreachable {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GitHubUnreachable";
  }
}

/** GitHub's error body in a line: its `message`, else the text */
function githubReason(body: string): string {
  try {
    const message = (JSON.parse(body) as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim().slice(0, 300);
  } catch {
    /* not JSON: the text itself */
  }
  return body.trim().slice(0, 300) || "no reason given";
}

/** whether an error is a request that got no answer: no connection, a time-out (fetch's
 *  TypeError, an AbortSignal's TimeoutError), or a 5xx */
export function noAnswer(e: unknown): boolean {
  if (e instanceof GitHubHttpError) return e.status >= 500;
  if (e instanceof TypeError) return true;
  const name = (e as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** what a request signed with the app's key tells the watch: `e` undefined, it was taken */
export function tellKeyRequest(watch: GitHubAppWatch | undefined, e?: unknown): void {
  if (!watch) return;
  if (e === undefined) {
    watch.keyTaken();
    watch.answered();
  } else if (e instanceof GitHubHttpError && e.status === 401) {
    watch.answered();
    watch.keyRefused(githubReason(e.body));
  } else if (noAnswer(e)) {
    watch.unanswered(e instanceof GitHubHttpError ? `${e.status}: ${githubReason(e.body)}` : describeError(e));
  } else if (e instanceof GitHubHttpError && e.status > 0) {
    // GitHub answered with a no about the installation (404: it is gone): it took the key
    watch.keyTaken();
    watch.answered();
  }
}

export function createGitHubAppWatch(opts: GitHubAppWatchOptions = {}): GitHubAppWatch {
  const now = opts.now ?? Date.now;
  const recheckMs = opts.recheckMs ?? 60_000;
  const outageMs = opts.outageMs ?? 30_000;
  let current: GitHubAppKeyState = { state: "unchecked" };
  /** when GitHub last refused the key; 0: it took the key since */
  let lastRefusal = 0;
  /** when GitHub last gave no answer; 0: it answered since */
  let lastNoAnswer = 0;

  return {
    keyRefused(reason) {
      lastRefusal = now();
      if (current.state === "refused") return;
      current = { state: "refused", reason, since: now() };
      console.error(
        `GitHub refused the GitHub App's key (401: ${reason}): its private key was revoked or replaced, ` +
          "GITHUB_APP_ID names another app, or this host's clock is off by more than a minute. Until " +
          "GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY (or GITHUB_APP_PRIVATE_KEY_FILE, GITHUB_APP_PRIVATE_KEY_B64) " +
          "name the app and one of its current keys, and the Live Host is restarted, designIQ cannot ask GitHub who " +
          "may write: people keep the access they last had (for up to a day) and open connections stay, while " +
          "repository syncs, releases, todos and fetches from GitHub fail",
      );
    },
    keyTaken() {
      lastRefusal = 0;
      if (current.state === "refused") console.log("GitHub takes the GitHub App's key again");
      current = { state: "ok", at: now() };
    },
    unanswered(reason) {
      const first = lastNoAnswer === 0;
      lastNoAnswer = now();
      if (!first) return;
      console.warn(
        `GitHub did not answer (${reason}): for ${Math.round(outageMs / 1000)} s after each request it leaves ` +
          "unanswered, no permission check is sent, and people keep the access they last had",
      );
    },
    answered() {
      if (lastNoAnswer !== 0) console.log("GitHub answers again");
      lastNoAnswer = 0;
    },
    refusing() {
      return current.state === "refused" && lastRefusal !== 0 && now() - lastRefusal < recheckMs;
    },
    unreachable() {
      return lastNoAnswer !== 0 && now() - lastNoAnswer < outageMs;
    },
    state: () => current,
    problem() {
      return current.state === "refused"
        ? "designIQ's connection to GitHub is broken: GitHub refused the GitHub App's key (it was revoked or " +
            "replaced). You keep the access you had, while releases, todos and new repositories wait until your " +
            "administrator sets the app's current key."
        : undefined;
    },
  };
}

/**
 * The installation-token mint (repos/token-minter.ts MintFn) told to the watch: every
 * mint is a request signed with the app's key. Within the minute after GitHub refused
 * the key, no mint is sent: it throws GitHubAppKeyRefused at once, as the token
 * service's proactive refresh, a clone, a release and each permission check would all
 * meet the same 401. A token minted before keeps serving until it expires.
 */
export function watchedMint(mint: MintFn, watch: GitHubAppWatch): MintFn {
  return async (installationId) => {
    if (watch.refusing()) {
      throw new GitHubAppKeyRefused("GitHub refused the GitHub App's key within the last minute, not asked again yet");
    }
    try {
      const minted = await mint(installationId);
      tellKeyRequest(watch);
      return minted;
    } catch (e) {
      tellKeyRequest(watch, e);
      throw e;
    }
  };
}
