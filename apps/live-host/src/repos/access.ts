/**
 * Per-(person,repo) authorization with a short-lived cache
 * (docs/multi-repo-architecture.md, E; auth model: docs/adr/0001 + 0007).
 *
 * Login only authenticates; whether a session may touch a repo is decided
 * here, per request / per ws room join, cached for 5 minutes per (person,
 * repo) so neither the HTTP API nor onAuthenticate hammers the provider. A
 * provider's answer that the person cannot even read the repository is kept for
 * an hour (NONE_TTL_MS): the overview asks about every connected repository, and
 * a GitHub App installed on all of an organization's repositories made most of
 * its checks ones whose answer is that no, sent anew every 5 minutes per person
 * until the installation's hourly quota ran out. A no kept longer grants nothing:
 * a person given access sees the repository within the hour, at once after a
 * Refresh of their overview (mayRefresh, at most every REFRESH_EVERY_MS), or after
 * a webhook that changed the connection (invalidate()). A
 * person is everything the provider is asked with (domain/person-key.ts: the
 * provider and login, and the GitLab identity a session carries), never a
 * session: a person's browser, editor and AI clients (each a session, and an AI
 * client may get a new one with each token it refreshes) share one answer, so
 * the provider is asked once per person and repository, not once per session.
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
 *     (a provider blip must not lock users out for 5 min): the person's last one
 *     in memory, else in live.db (AccessAnswers) if at most a day old, so a
 *     restart during a provider outage does not lock everyone out. A provider
 *     that refuses the platform's own credential, gives no answer at all or asks
 *     to slow down (a GitHub rate limit) is logged once per connection until it
 *     answers again, not once per check or repository: the adapter has told why
 *
 * Concurrent checks for the same (person, repo) share ONE provider round
 * trip: the overview checks its repos in parallel (#212), and a room join or
 * another session of the person may ask for the same key meanwhile.
 *
 * Whether a person without the write right can still READ the repository at the
 * provider is kept beside the answer (knowsOf): who can read it knows it exists and
 * hears why they cannot open it, everyone else is told nothing more than of a
 * repository that is not connected (application/authz.ts, finding 17).
 *
 * An open room connection asks again while it stays open (application/live-grants.ts):
 * `revoked` is true only on a definite no, never because the provider could not
 * answer, so an outage never ends a writer's connection. Whoever must re-check
 * after an invalidation hears of it (`onInvalidate`), with which sessions it covers.
 *
 * How long the checks of each connection take is measured here (domain/check-latency.ts):
 * a refusal waits as long as the slowest connection's checks take (checkTime,
 * application/authz.ts refusalWait), so its time does not tell which repositories are
 * connected.
 */
import type { Session } from "../adapters/sqlite/sessions.ts";
import { CheckLatency } from "../domain/check-latency.ts";
import { describeError } from "../domain/error-detail.ts";
import { personKey } from "../domain/person-key.ts";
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
/** how long the provider's answer that the person cannot even read the repository is
 *  kept (the module comment) */
export const NONE_TTL_MS = 60 * 60_000;
/** how often a person's Refresh drops their answers (mayRefresh): each drop makes their
 *  overview ask about every connected repository again */
export const REFRESH_EVERY_MS = TTL_MS;
/** how old a stored answer may be to stand in for a provider that cannot answer */
export const ANSWER_MAX_AGE_MS = 24 * 60 * 60_000;
/** how long a refusal waits for a connection whose checks were never timed since the
 *  start (checkTime): longer than a permission check with a token's mint takes */
export const UNMEASURED_CHECK_MS = 1_000;
/** the longest a refusal waits (checkTime): a provider's time-out and a token's mint */
export const MAX_CHECK_MS = 30_000;

/** the provider's last answer per person (domain/person-key.ts) and repository, kept across restarts */
export interface AccessAnswers {
  get(user: string, repo: string): { ok: boolean; at: number } | undefined;
  set(user: string, repo: string, ok: boolean, at: number): void;
}

/** which sessions an invalidation covers (absent: every one) */
export type InvalidationCovers = (session: Pick<Session, "user">) => boolean;

/** one cached answer, kept `ttl` ms; `sees`: the provider said the person can read the repository (write or not) */
interface Answer {
  ok: boolean;
  at: number;
  ttl: number;
  sees?: boolean;
}

export class AccessCache {
  private readonly source?: RepoConnectionSource;
  private readonly answers?: AccessAnswers;
  /** per person (domain/person-key.ts), per repository (lower case) */
  private readonly cache = new Map<string, Map<string, Answer>>();
  /** invalidate() drops the entries it covers — a round trip that straddled it
   *  answers its callers but must not repopulate the cache with a
   *  pre-invalidation answer; everyone else's still lands */
  private readonly inflight = new Map<string, Map<string, Promise<boolean | undefined>>>();
  /** called after every invalidate(), with the sessions it covers (absent: all of them) */
  private readonly invalidated = new Set<(covers?: InvalidationCovers) => void>();
  /** the connections (installation ids, the GitLab's reference) whose check has logged
   *  the provider refusing the platform's credential, giving no answer or asking to
   *  slow down, since it last answered for one of their repositories: every check meets
   *  it until a new credential is set or the provider is back (each overview asks for
   *  every repository), and the adapter told it already, so a line per check, or per
   *  repository with each rate limit's pause, filled the log. Per connection: another
   *  provider's answers (GitHub's beside a GitLab) end no refusal */
  private readonly refusalLogged = new Set<number>();
  /** how long each connection's checks take (checkTime) */
  private readonly latency = new CheckLatency();
  /** per person: when their Refresh last dropped their answers (mayRefresh) */
  private readonly refreshedAt = new Map<string, number>();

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
    return this.cache.get(personKey(session.user))?.get(repo.fullName.toLowerCase())?.sees === true;
  }

  /**
   * Whether an answer about the person's write right on the repository is at hand: a
   * fresh one is cached, or nobody can vouch for the repository (no installation, no
   * source to ask). After canWrite said no, false tells that the provider could not
   * answer and no fresh answer was known (application/authz.ts words its log so).
   */
  known(session: Pick<Session, "user">, repo: ConnectedRepo): boolean {
    if (!this.source?.checkUserPermission || repo.installationId === null) return true;
    const hit = this.cache.get(personKey(session.user))?.get(repo.fullName.toLowerCase());
    return hit !== undefined && Date.now() - hit.at < hit.ttl;
  }

  /**
   * How long a refusal waits (application/authz.ts refusalWait): the slowest check of
   * the connections these repositories belong to took lately (domain/check-latency.ts),
   * UNMEASURED_CHECK_MS for one never timed, at most MAX_CHECK_MS; 0 when none of them
   * can be checked. A hidden repository's own check rarely takes longer, whichever
   * connection it is on, so the refusal of a name that is not connected, which asks
   * the provider nothing, takes as long.
   */
  checkTime(repos: readonly ConnectedRepo[]): number {
    if (!this.source?.checkUserPermission) return 0;
    const connections = new Set<number>();
    for (const repo of repos) if (repo.installationId !== null) connections.add(repo.installationId);
    let longest = 0;
    for (const connection of connections) {
      longest = Math.max(longest, this.latency.slowest(connection) ?? UNMEASURED_CHECK_MS);
    }
    return Math.min(longest, MAX_CHECK_MS);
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

  /** the person's answers (created on first use) */
  private answersOf(person: string): Map<string, Answer> {
    let answers = this.cache.get(person);
    if (!answers) this.cache.set(person, (answers = new Map()));
    return answers;
  }

  /** the answer, or undefined: the provider could not answer and nothing is known */
  private async answer(session: Session, repo: ConnectedRepo): Promise<boolean | undefined> {
    const person = personKey(session.user);
    const repoKey = repo.fullName.toLowerCase();
    const hit = this.cache.get(person)?.get(repoKey);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.ok;

    if (!this.source?.checkUserPermission || repo.installationId === null) {
      // nothing can vouch for this identity on this repository — closed. Cached
      // like a denial: the answer only changes with the registry (whose syncs
      // invalidate this cache).
      console.log(`access check ${repo.fullName} for @${session.user.login}: no app installation to ask — denied`);
      this.answersOf(person).set(repoKey, { ok: false, at: Date.now(), ttl: TTL_MS });
      return false;
    }
    const pending = this.inflight.get(person)?.get(repoKey);
    if (pending) return pending;
    const connection = repo.installationId;
    const sent = performance.now();
    const perm = this.source.checkUserPermission(connection, session.user.login, repo.fullName, session.user);
    const check = this.settle(perm, session, person, repo, hit, (ok, sees) => {
      if (this.inflight.get(person)?.get(repoKey) === check) {
        // a provider's no that the person cannot even read it is kept longer (NONE_TTL_MS)
        const ttl = sees === false ? NONE_TTL_MS : TTL_MS;
        this.answersOf(person).set(repoKey, { ok, at: Date.now(), ttl, ...(sees ? { sees } : {}) });
      }
    }).finally(() => {
      this.latency.record(connection, performance.now() - sent, Date.now());
      const flights = this.inflight.get(person);
      if (flights?.get(repoKey) !== check) return;
      flights.delete(repoKey);
      if (flights.size === 0) this.inflight.delete(person);
    });
    let flights = this.inflight.get(person);
    if (!flights) this.inflight.set(person, (flights = new Map()));
    flights.set(repoKey, check);
    return check;
  }

  private async settle(
    pending: Promise<RepoPermission>,
    session: Session,
    person: string,
    repo: ConnectedRepo,
    hit: { ok: boolean } | undefined,
    remember: (ok: boolean, sees?: boolean) => void,
  ): Promise<boolean | undefined> {
    const connection = repo.installationId ?? 0;
    try {
      const permission = await pending;
      // the provider answers for the connection: a refusal of its credential is over
      this.refusalLogged.delete(connection);
      const ok = permissionGrantsWrite(permission);
      remember(ok, permission !== "none");
      try {
        this.answers?.set(person, repo.fullName, ok, Date.now());
      } catch (e) {
        console.log(`access answer for ${repo.fullName} not stored: ${(e as Error).message}`);
      }
      return ok;
    } catch (e) {
      // the provider said no for good (the installation is gone): neither the person's
      // last answer in memory nor the stored one may stand in, and the no is what is kept
      if (e instanceof DefiniteDenial) {
        this.refusalLogged.delete(connection);
        console.log(`app-side access check ${repo.fullName} for @${session.user.login}: ${e.message} — denied`);
        remember(false);
        try {
          this.answers?.set(person, repo.fullName, false, Date.now());
        } catch {
          /* the denial holds in memory */
        }
        return false;
      }
      const stored = hit ? undefined : this.storedAnswer(person, repo);
      // the platform's credential refused, the provider not answering or asking to slow
      // down: a connection's first check says so, its later ones say nothing until the
      // provider answers again (refusalLogged)
      const refused = e instanceof PlatformCredentialRefused || e instanceof ProviderUnreachable;
      if (!refused || !this.refusalLogged.has(connection)) {
        if (refused) this.refusalLogged.add(connection);
        console.log(
          `app-side access check ${repo.fullName} for @${session.user.login} errored ` +
            `(${describeError(e)}) — ${
              hit
                ? "reusing last known answer"
                : stored
                  ? `reusing the stored answer from ${new Date(stored.at).toISOString()}`
                  : "no known answer, not cached: a join is denied, an open connection stays"
            }${refused ? "; further checks of its connection's repositories are not logged until the provider answers again" : ""}`,
        );
      }
      if (!hit && stored) return stored.ok;
      return hit?.ok;
    }
  }

  /** the person's stored answer, if young enough to stand in */
  private storedAnswer(person: string, repo: ConnectedRepo): { ok: boolean; at: number } | undefined {
    try {
      const stored = this.answers?.get(person, repo.fullName);
      return stored && Date.now() - stored.at <= ANSWER_MAX_AGE_MS ? stored : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Forget the answers nobody asked for in `maxAgeMs` (a session's lifetime, 12 h;
   * review L43): no live session of the person asked for them, and the map would
   * otherwise grow by a key per person and repository for good. One that is kept may
   * still stand in while the provider cannot answer, as the stored answer does.
   * server.ts runs it every hour. Returns how many went.
   */
  sweep(maxAgeMs = 12 * 60 * 60_000, now = Date.now()): number {
    for (const [person, at] of this.refreshedAt) if (now - at >= REFRESH_EVERY_MS) this.refreshedAt.delete(person);
    let swept = 0;
    for (const [person, answers] of this.cache) {
      for (const [repo, answer] of answers) {
        if (now - answer.at > maxAgeMs) {
          answers.delete(repo);
          swept++;
        }
      }
      if (answers.size === 0) this.cache.delete(person);
    }
    return swept;
  }

  /**
   * Forget cached answers — all of them (e.g. after an installation webhook
   * changed the world), or only those of the person `session` is (their explicit
   * overview refresh: the person asked for THEIR fresh state, which must not make
   * every other person's next overview pay the provider round trips again, #212).
   * Every session of that person asks again, and the open connections of each are
   * checked again (onInvalidate).
   */
  invalidate(session?: Pick<Session, "user">): void {
    if (session === undefined) {
      this.cache.clear();
      this.inflight.clear();
      for (const listener of [...this.invalidated]) listener();
      return;
    }
    const person = personKey(session.user);
    this.cache.delete(person);
    this.inflight.delete(person);
    const covers: InvalidationCovers = (other) => personKey(other.user) === person;
    for (const listener of [...this.invalidated]) listener(covers);
  }

  /**
   * Whether the person's explicit Refresh of their overview (GET /api/repos?refresh)
   * may drop their answers now (invalidate(session)), which it may once per
   * REFRESH_EVERY_MS; a yes counts as their Refresh. Each drop makes their overview
   * ask the provider about every connected repository again, so a Refresh in a loop
   * used up the installation's quota for everyone; within the interval every answer
   * of theirs is younger than their last Refresh anyway.
   */
  mayRefresh(session: Pick<Session, "user">, now = Date.now()): boolean {
    const person = personKey(session.user);
    const last = this.refreshedAt.get(person);
    if (last !== undefined && now - last < REFRESH_EVERY_MS) return false;
    this.refreshedAt.set(person, now);
    return true;
  }

  /** `listener` runs after every invalidate(), with the sessions it covers (absent:
   *  every one); the open connections it covers are checked again (live-grants.ts).
   *  Returns the unsubscribe */
  onInvalidate(listener: (covers?: InvalidationCovers) => void): () => void {
    this.invalidated.add(listener);
    return () => void this.invalidated.delete(listener);
  }
}
