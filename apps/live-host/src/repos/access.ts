/**
 * Per-(user,repo) authorization with a short-lived cache
 * (docs/multi-repo-architecture.md, E; auth model: docs/adr/0001 + 0007).
 *
 * Login only authenticates; whether a session may touch a repo is decided
 * here, per request / per ws room join — cached for 5 minutes per (session,
 * repo) so neither the HTTP API nor onAuthenticate hammers the provider.
 *
 * ONE authorization path (ADR 0001; the user-token fallback retired by ADR
 * 0007): the connection source answers app-side with the PLATFORM installation
 * token (collaborators/permission). No user token, no refresh, works even
 * after the person's IdP session would have expired. A repository the source
 * cannot answer for (no installation — the static fallback repo) is writable
 * by nobody.
 *
 * Two failure modes are kept apart:
 *   - the provider SAYS no   → deny, cache the denial
 *   - the check ERRORS       → fall back to the last known answer, never cache
 *     (a provider blip must not lock users out for 5 min): this session's, else
 *     the person's last one in live.db (AccessAnswers) if at most a day old, so
 *     a restart during a provider outage does not lock everyone out. A provider
 *     that refuses the platform's own credential, or gives no answer at all, is
 *     logged once per repository until it answers again, not once per check
 *
 * Concurrent checks for the same (session, repo) share ONE provider round
 * trip: the overview checks its repos in parallel (#212), and a room join may
 * ask for the same key meanwhile.
 *
 * Whether a person without the write right can still READ the repository at the
 * provider is kept beside the answer (knowsOf): who can read it knows it exists and
 * hears why they cannot open it, everyone else is told nothing more than of a
 * repository that is not connected (application/authz.ts, finding 17).
 *
 * An open room connection asks again while it stays open (application/live-grants.ts):
 * `revoked` is true only on a definite no, never because the provider could not
 * answer, so an outage never ends a writer's connection. Whoever must re-check
 * after an invalidation hears of it (`onInvalidate`).
 */
import type { Session } from "../adapters/sqlite/sessions.ts";
import { describeError } from "../domain/error-detail.ts";
import {
  DefiniteDenial,
  permissionGrantsWrite,
  PlatformCredentialRefused,
  ProviderUnreachable,
  type RepoConnectionSource,
  type RepoPermission,
} from "../ports/connection-source.ts";
import type { ConnectedRepo } from "./registry.ts";

const TTL_MS = 5 * 60_000;
/** how old a stored answer may be to stand in for a provider that cannot answer */
export const ANSWER_MAX_AGE_MS = 24 * 60 * 60_000;

/** the provider's last answer per person and repository, kept across restarts */
export interface AccessAnswers {
  get(user: string, repo: string): { ok: boolean; at: number } | undefined;
  set(user: string, repo: string, ok: boolean, at: number): void;
}

/** a person across sessions and restarts: `<provider>:<login>`, lowercased */
const personOf = (session: Session): string => `${session.user.provider}:${session.user.login}`.toLowerCase();

export class AccessCache {
  private readonly source?: RepoConnectionSource;
  private readonly answers?: AccessAnswers;
  /** `sees`: the provider said the person can read the repository (write or not) */
  private readonly cache = new Map<string, { ok: boolean; at: number; sees?: boolean }>();
  /** invalidate() drops the entries it covers — a round trip that straddled it
   *  answers its callers but must not repopulate the cache with a
   *  pre-invalidation answer; everyone else's still lands */
  private readonly inflight = new Map<string, Promise<boolean | undefined>>();
  /** called after every invalidate(), with its session id (absent: all of them) */
  private readonly invalidated = new Set<(sessionId?: string) => void>();
  /** the repositories whose check has logged the provider refusing the platform's
   *  credential, or giving no answer, since it last answered for them: every check
   *  meets it until a new credential is set or the provider is back (each gated
   *  request asks for every repository, application/authz.ts), and the adapter told it
   *  already, so a line per check filled the log. Per repository: another provider's
   *  answers (GitHub's beside a GitLab) end no refusal */
  private readonly refusalLogged = new Set<string>();

  constructor(source?: RepoConnectionSource, answers?: AccessAnswers) {
    this.source = source;
    this.answers = answers;
  }

  async canWrite(session: Session, repo: ConnectedRepo): Promise<boolean> {
    return (await this.answer(session, repo)) ?? false;
  }

  /**
   * Whether the person may learn that the repository is connected: they can write
   * it, or the provider's last answer said they can read it. A denial that says no
   * more (no installation, the installation gone, a provider that could not answer
   * and a stored answer standing in) shows nothing.
   */
  async knowsOf(session: Session, repo: ConnectedRepo): Promise<boolean> {
    if (await this.canWrite(session, repo)) return true;
    return this.cache.get(this.keyOf(session, repo))?.sees === true;
  }

  private keyOf(session: Session, repo: ConnectedRepo): string {
    return `${session.id}:${repo.fullName.toLowerCase()}`;
  }

  /**
   * Whether the provider took the write right away for good: it says no, the
   * repository has no installation any more, or the last answer it gave was no.
   * False while it cannot answer and nothing known says no, where canWrite
   * denies: an open connection is ended on a definite no only.
   */
  async revoked(session: Session, repo: ConnectedRepo): Promise<boolean> {
    return (await this.answer(session, repo)) === false;
  }

  /** the answer, or undefined: the provider could not answer and nothing is known */
  private async answer(session: Session, repo: ConnectedRepo): Promise<boolean | undefined> {
    const key = this.keyOf(session, repo);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.ok;

    if (!this.source?.checkUserPermission || repo.installationId === null) {
      // nothing can vouch for this identity on this repository — closed. Cached
      // like a denial: the answer only changes with the registry (whose syncs
      // invalidate this cache).
      console.log(`access check ${repo.fullName} for @${session.user.login}: no app installation to ask — denied`);
      this.cache.set(key, { ok: false, at: Date.now() });
      return false;
    }
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const perm = this.source.checkUserPermission(repo.installationId, session.user.login, repo.fullName, session.user);
    const check = this.settle(perm, session, repo, hit, (ok, sees) => {
      if (this.inflight.get(key) === check) this.cache.set(key, { ok, at: Date.now(), ...(sees ? { sees } : {}) });
    }).finally(() => {
      if (this.inflight.get(key) === check) this.inflight.delete(key);
    });
    this.inflight.set(key, check);
    return check;
  }

  private async settle(
    pending: Promise<RepoPermission>,
    session: Session,
    repo: ConnectedRepo,
    hit: { ok: boolean } | undefined,
    remember: (ok: boolean, sees?: boolean) => void,
  ): Promise<boolean | undefined> {
    try {
      const permission = await pending;
      // the provider answers for the repository: a refusal of its credential is over
      this.refusalLogged.delete(repo.fullName.toLowerCase());
      const ok = permissionGrantsWrite(permission);
      remember(ok, permission !== "none");
      try {
        this.answers?.set(personOf(session), repo.fullName, ok, Date.now());
      } catch (e) {
        console.log(`access answer for ${repo.fullName} not stored: ${(e as Error).message}`);
      }
      return ok;
    } catch (e) {
      // the provider said no for good (the installation is gone): neither this session's
      // last answer nor the stored one may stand in, and the no is what is kept
      if (e instanceof DefiniteDenial) {
        this.refusalLogged.delete(repo.fullName.toLowerCase());
        console.log(`app-side access check ${repo.fullName} for @${session.user.login}: ${e.message} — denied`);
        remember(false);
        try {
          this.answers?.set(personOf(session), repo.fullName, false, Date.now());
        } catch {
          /* the denial holds in memory */
        }
        return false;
      }
      const stored = hit ? undefined : this.storedAnswer(session, repo);
      // the platform's credential refused, or the provider not answering: a repository's
      // first check says so, its later ones say nothing until the provider answers again
      // (refusalLogged)
      const refused = e instanceof PlatformCredentialRefused || e instanceof ProviderUnreachable;
      const repoKey = repo.fullName.toLowerCase();
      if (!refused || !this.refusalLogged.has(repoKey)) {
        if (refused) this.refusalLogged.add(repoKey);
        console.log(
          `app-side access check ${repo.fullName} for @${session.user.login} errored ` +
            `(${describeError(e)}) — ${
              hit
                ? "reusing last known answer"
                : stored
                  ? `reusing the stored answer from ${new Date(stored.at).toISOString()}`
                  : "no known answer, not cached: a join is denied, an open connection stays"
            }${refused ? `; further checks of ${repo.fullName} are not logged until the provider answers again` : ""}`,
        );
      }
      if (!hit && stored) return stored.ok;
      return hit?.ok;
    }
  }

  /** the person's stored answer, if young enough to stand in */
  private storedAnswer(session: Session, repo: ConnectedRepo): { ok: boolean; at: number } | undefined {
    try {
      const stored = this.answers?.get(personOf(session), repo.fullName);
      return stored && Date.now() - stored.at <= ANSWER_MAX_AGE_MS ? stored : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Forget the answers of sessions that have ended (review L43): an answer not asked
   * for in `maxAgeMs` (a session's lifetime, 12 h) belongs to a session no request can
   * come from any more, so it can never stand in again; the map would otherwise grow by
   * a key per session and repository for good. server.ts runs it every hour. Returns
   * how many went.
   */
  sweep(maxAgeMs = 12 * 60 * 60_000, now = Date.now()): number {
    let swept = 0;
    for (const [key, answer] of this.cache) {
      if (now - answer.at > maxAgeMs) {
        this.cache.delete(key);
        swept++;
      }
    }
    return swept;
  }

  /**
   * Forget cached answers — all of them (e.g. after an installation webhook
   * changed the world), or only one session's (its explicit overview refresh:
   * the person asked for THEIR fresh state, which must not make every other
   * session's next overview pay the provider round trips again, #212).
   */
  invalidate(sessionId?: string): void {
    if (sessionId === undefined) {
      this.cache.clear();
      this.inflight.clear();
    } else {
      const prefix = `${sessionId}:`;
      for (const map of [this.cache, this.inflight]) {
        for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key);
      }
    }
    for (const listener of [...this.invalidated]) listener(sessionId);
  }

  /** `listener` runs after every invalidate() (the open connections it covers are
   *  checked again: live-grants.ts); returns the unsubscribe */
  onInvalidate(listener: (sessionId?: string) => void): () => void {
    this.invalidated.add(listener);
    return () => void this.invalidated.delete(listener);
  }
}
