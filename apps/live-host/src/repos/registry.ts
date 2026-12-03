/**
 * Connected-repository registry (docs/multi-repo-architecture.md, B).
 *
 * The set of connected repos is DERIVED, not configured:
 *   primary source  — a RepoConnectionSource (GitHub: the central App's
 *                     installations), kept fresh by webhooks + /setup/installed
 *                     + requestSync()
 *   fallback source — the host's own repo (GITHUB_REPO) when no source
 *                     credentials are available yet (single-repo mode)
 *
 * Persisted in SQLite so the overview works across restarts even when the
 * provider is briefly unreachable. Deletions only happen for connections that
 * were FULLY enumerated — a transient listing failure never disconnects a repo.
 *
 * A repository is known by its full name, and by the provider's rename-stable id
 * (providerId) once a sync saw it: a listed repository whose id a row of another
 * name carries was renamed, transferred or moved (review M9). The row takes the
 * new name once `renamed` (application/repo-renamed.ts) moved everything the host
 * keeps under the old one; while that waits (a model of it is open) the old row
 * stays as it is, and the sync is tried again a minute later. A name that carries
 * another id than its row's is another repository: what the host keeps under it goes
 * where the old id is listed now, or aside (`replaced`), before the name is
 * connected anew. The id of a repository a sync disconnects is remembered
 * (repos_gone), so one that comes back under another name is a rename too.
 *
 * A sync runs at boot, on an authenticated webhook (one that falls into the
 * coalescing window, or comes while a sync lists, gets one trailing sync after it),
 * on a person's Refresh, and every 10 minutes as a safety net (keepFresh); a sync
 * that failed is tried again after 30 s, then at doubling intervals up to the 10
 * minutes. Its outcome (syncHealth) is what /healthz and the startup report say: a
 * connection that could not be listed is an ERROR line once, when it starts failing.
 */
import type { DatabaseSync } from "node:sqlite";

import { describeError } from "../domain/error-detail.ts";
import type { RepoConnectionSource } from "../ports/connection-source.ts";

export interface ConnectedRepo {
  /** provider-unique full path ("owner/name"; GitLab: "group/sub/project") */
  fullName: string;
  defaultBranch: string;
  private: boolean;
  avatarUrl: string | null;
  /** null for the static fallback entry (host repo without source credentials) */
  installationId: number | null;
  suspended: boolean;
  /** the provider's rename-stable repository id (GitHub: numeric) — null
   *  until a sync saw it (the static fallback entry, older rows) */
  providerId?: number | null;
  /** the provider's last push to any branch (epoch ms) — null when unknown */
  pushedAt?: number | null;
}

/** an ISO timestamp as epoch ms — null when absent or unparsable */
const epochMs = (iso: string | null | undefined): number | null => {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
};

/**
 * The static fallback repository a host registers, or none. It is a single-tenant and
 * local-dev convenience: GITHUB_REPO when the operator names one; else the default
 * only where nothing else names repositories (no App to enumerate) or where its
 * content is served in place (a dev checkout, LIVE_HOST_CONTENT_DIR). An App host in
 * the image used to register Miragon/design-iq as well, a repository nobody there
 * can open. In a cell the tenant's installation alone defines the set.
 */
export function staticRepoFor(host: {
  /** GITHUB_REPO; empty counts as unset */
  githubRepo: string | undefined;
  defaultRepo: string;
  cell: boolean;
  appEnumerates: boolean;
  contentInPlace: boolean;
}): string | undefined {
  if (host.cell) return undefined;
  if (host.githubRepo) return host.githubRepo;
  return !host.appEnumerates || host.contentInPlace ? host.defaultRepo : undefined;
}

/** how long a rename that waits for its open models waits before the next sync tries it */
const RENAME_RETRY_MS = 60_000;
/** the safety-net sync's interval, and the longest wait between tries after a failure */
export const SAFETY_SYNC_MS = 10 * 60_000;
/** the first wait after a failed sync */
const FIRST_RETRY_MS = 30_000;
/** how long after a sync a person's Refresh reuses it (http/api.ts): any signed-in
 *  person may ask for one, and each lists every connection again */
export const REFRESH_SYNC_MS = 60_000;
/** how long after a failure reaches keepFresh's grace its listing is tried (a timer may
 *  fire a little early): what the grace tells then rests on a listing made after it */
const GRACE_SLACK_MS = 1_000;

/** a connection the last sync could not list: whose, why, and since when */
export interface SyncProblem {
  /** the connection source's id ("gitlab", "github-app") */
  source: string;
  reason: string;
  since: number;
}

export interface SyncHealth {
  /** when the last sync ended (epoch ms), 0: none has */
  at: number;
  /** the connections it could not list; empty: it listed every one */
  problems: SyncProblem[];
}

export interface RegistryOptions {
  /** how long after a sync an unforced request reuses it (default 10 s) */
  coalesceMs?: number;
}

export class RepoRegistry {
  private readonly db: DatabaseSync;
  private readonly source: RepoConnectionSource | undefined;
  private lastSyncAt = 0;
  private inFlight: Promise<void> | null = null;
  /** the one sync owed to the events that came while a sync listed or in its window */
  private trailing: Promise<void> | undefined;
  private readonly coalesceMs: number;
  private health: SyncHealth = { at: 0, problems: [] };
  private retry: ReturnType<typeof setTimeout> | undefined;
  /** the names whose old repository waits to be set aside (fetchRefused), lower case */
  private readonly asideWaits = new Set<string>();
  /** a repository renamed on its git host (same providerId, another name): move what
   *  the host keeps under `from` to `to`; a throw keeps the old name for now */
  renamed?: (from: ConnectedRepo, to: string) => Promise<void>;
  /** a name that carries another repository on its git host now: move what the host
   *  keeps under `old` out of its way, to the name `aside` no repository has; a throw
   *  keeps it (and the name's new repository out) for now */
  replaced?: (old: ConnectedRepo, aside: string) => Promise<void>;

  constructor(
    db: DatabaseSync,
    source: RepoConnectionSource | undefined,
    staticRepo: string | undefined,
    opts: RegistryOptions = {},
  ) {
    this.db = db;
    this.source = source;
    this.coalesceMs = opts.coalesceMs ?? 10_000;
    db.exec(`CREATE TABLE IF NOT EXISTS repos (
      full_name TEXT PRIMARY KEY,
      default_branch TEXT NOT NULL,
      private INTEGER NOT NULL DEFAULT 1,
      avatar_url TEXT,
      installation_id INTEGER,
      suspended INTEGER NOT NULL DEFAULT 0
    )`);
    // additive columns (#213) — a database from an older image gains them in
    // place; the older image keeps working on it (it names its columns)
    const cols = new Set((db.prepare("PRAGMA table_info(repos)").all() as Array<{ name: string }>).map((c) => c.name));
    if (!cols.has("provider_id")) db.exec("ALTER TABLE repos ADD COLUMN provider_id INTEGER");
    if (!cols.has("pushed_at")) db.exec("ALTER TABLE repos ADD COLUMN pushed_at INTEGER");
    // the rename-stable ids of the repositories a sync disconnected (schema 3): one that
    // comes back under another name takes its checkout and lineages along (review M9)
    db.exec(`CREATE TABLE IF NOT EXISTS repos_gone (
      full_name TEXT PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      installation_id INTEGER,
      at INTEGER NOT NULL
    )`);
    // a static entry an earlier boot registered under another name (GITHUB_REPO
    // changed, or the default an App host used to register) is no repository of
    // this host any more: no sync prunes it, since only a static row has no
    // installation, so it would stay listed and denied forever
    const stale = db
      .prepare("SELECT full_name FROM repos WHERE installation_id IS NULL AND full_name IS NOT ?")
      .all(staticRepo ?? null) as Array<{ full_name: string }>;
    for (const { full_name } of stale) {
      db.prepare("DELETE FROM repos WHERE full_name = ?").run(full_name);
      console.log(`repo disconnected: ${full_name} (static entry, no longer configured)`);
    }
    if (staticRepo) {
      // fallback entry so a credential-less instance keeps serving its own repo
      this.db
        .prepare(
          "INSERT INTO repos (full_name, default_branch, installation_id) VALUES (?, ?, NULL) ON CONFLICT(full_name) DO NOTHING",
        )
        .run(staticRepo, process.env.BASE_BRANCH ?? "main");
    }
  }

  get appConfigured(): boolean {
    return this.source?.canEnumerate ?? false;
  }

  list(): ConnectedRepo[] {
    const rows = this.db.prepare("SELECT * FROM repos ORDER BY full_name").all() as Array<{
      full_name: string;
      default_branch: string;
      private: number;
      avatar_url: string | null;
      installation_id: number | null;
      suspended: number;
      provider_id: number | null;
      pushed_at: number | null;
    }>;
    return rows.map((r) => ({
      fullName: r.full_name,
      defaultBranch: r.default_branch,
      private: r.private === 1,
      avatarUrl: r.avatar_url,
      installationId: r.installation_id,
      suspended: r.suspended === 1,
      providerId: r.provider_id,
      pushedAt: r.pushed_at,
    }));
  }

  get(fullName: string): ConnectedRepo | undefined {
    return this.list().find((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
  }

  /**
   * Coalesced sync: at most one enumeration in flight. Unauthenticated triggers
   * (/setup/installed) pass force=false and reuse a sync from the last 10s, so
   * they can't amplify into provider API floods. A logged-in user's explicit
   * "refresh" passes force=true to bypass that window (still single-flighted), so
   * a just-added repo shows up immediately. An authenticated event (a webhook)
   * passes `trailing`: one that the window or a sync in flight would swallow gets a
   * sync after it instead, one for every event that came meanwhile, so a project
   * created seconds after another is not missed (the in-flight listing may have
   * started before it existed). `withinMs`: the window an unforced request reuses a
   * sync in, instead of coalesceMs (a person's Refresh: REFRESH_SYNC_MS).
   */
  requestSync(force = false, trailing = false, withinMs = this.coalesceMs): Promise<void> {
    if (this.inFlight) {
      if (!trailing) return this.inFlight;
      const running = this.inFlight;
      this.trailing ??= running
        .catch(() => undefined)
        .then(() => {
          this.trailing = undefined;
          return this.requestSync(true);
        });
      return this.trailing;
    }
    const wait = withinMs - (Date.now() - this.lastSyncAt);
    if (!force && wait > 0) {
      if (!trailing) return Promise.resolve();
      this.trailing ??= new Promise<void>((resolve) => setTimeout(resolve, wait).unref?.()).then(() => {
        this.trailing = undefined;
        return this.requestSync(true);
      });
      return this.trailing;
    }
    this.inFlight = this.sync().finally(() => {
      // a failed sync counts too: a failing provider is not asked again at once
      this.lastSyncAt = Date.now();
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** what the last sync listed: when, and the connections it could not list */
  syncHealth(): SyncHealth {
    return { at: this.health.at, problems: this.health.problems.map((p) => ({ ...p })) };
  }

  /**
   * The safety net under the webhooks: a sync every `everyMs` (10 minutes), and after
   * one that failed, or could not list a connection, another after 30 s, then at
   * doubling intervals up to `everyMs`. A host without webhooks (or whose secret is
   * wrong) learns of projects added and removed with it. `graceMs`: how long a listing
   * fails before /healthz and the start page tell it (application/connection-notices.ts),
   * which count the listings that still failed once it was over: one is tried when it
   * is, so they tell what a listing then says, not one made before GitHub recovered.
   * Returns the stop.
   */
  keepFresh(everyMs = SAFETY_SYNC_MS, firstRetryMs = FIRST_RETRY_MS, graceMs?: number): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry = firstRetryMs;
    let stopped = false;
    let dueAt = 0;
    const schedule = (ms: number) => {
      if (stopped) return;
      clearTimeout(timer);
      dueAt = Date.now() + ms;
      timer = setTimeout(run, ms);
      timer.unref?.();
    };
    // a sync of another trigger (a webhook) that starts failing: the first retry comes
    // after firstRetryMs, not at the end of the safety net's 10 minutes
    this.failing = () => {
      if (dueAt - Date.now() > retry) schedule(retry);
    };
    const next = () => {
      if (this.health.problems.length === 0) {
        retry = firstRetryMs;
        schedule(everyMs);
      } else {
        // the next failure whose grace ends before the next try: a listing just after it
        const now = Date.now();
        const graceEnds =
          graceMs === undefined
            ? []
            : this.health.problems.map((p) => p.since + graceMs + GRACE_SLACK_MS - now).filter((ms) => ms > 0);
        const wait = Math.min(retry, ...graceEnds);
        const names = this.health.problems.map((p) => p.source).join(", ");
        console.log(`registry sync: ${names} still cannot be listed, next try in ${Math.round(wait / 1000)} s`);
        schedule(wait);
        if (wait === retry) retry = Math.min(retry * 2, everyMs);
      }
    };
    const run = () => {
      this.requestSync(true).then(next, next);
    };
    next();
    return () => {
      stopped = true;
      this.failing = undefined;
      clearTimeout(timer);
    };
  }

  /** keepFresh's: a sync started failing */
  private failing: (() => void) | undefined;

  /** a sync's outcome: an ERROR line when a connection starts failing (or fails anew,
   *  for another reason), one line when it lists again */
  private noteSync(problems: Array<{ source: string; reason: string }>): void {
    const now = Date.now();
    const before = new Map(this.health.problems.map((p) => [p.source, p]));
    const next = problems.map((p) => {
      const was = before.get(p.source);
      if (!was || was.reason !== p.reason) {
        console.error(
          `registry sync: the repositories of ${p.source} could not be listed (${p.reason}). Its connected ` +
            "repositories stay as they were; it is tried again after 30 s, then at growing intervals",
        );
      }
      return { source: p.source, reason: p.reason, since: was?.since ?? now };
    });
    for (const was of before.values()) {
      if (!next.some((p) => p.source === was.source)) console.log(`registry sync: ${was.source} lists again`);
    }
    const startsFailing = next.some((p) => !before.has(p.source));
    this.health = { at: now, problems: next };
    if (startsFailing) this.failing?.();
  }

  /** Re-enumerate the connected-repo set from the source. No-op without one. */
  async sync(): Promise<void> {
    if (!this.source?.canEnumerate) return;
    let snapshot: Awaited<ReturnType<RepoConnectionSource["listConnectedRepos"]>>;
    try {
      snapshot = await this.source.listConnectedRepos();
    } catch (e) {
      this.noteSync([{ source: this.source.id, reason: describeError(e) }]);
      throw e;
    }
    this.noteSync(snapshot.failed ?? []);

    for (const ref of snapshot.suspendedRefs) {
      this.db.prepare("UPDATE repos SET suspended = 1 WHERE installation_id = ?").run(ref);
    }
    // A name two connections list (github.com/acme/models and a GitLab's acme/models)
    // shares one row, one checkout and one set of rooms: it stays with the connection
    // that has it, else the first that lists it, and never moves to another connection,
    // also not while its own fails to list (review: tokens and access followed the move)
    const had = new Map(this.list().map((r) => [r.fullName.toLowerCase(), r.installationId]));
    const chosen = new Map<string, (typeof snapshot.repos)[number]>();
    for (const r of snapshot.repos) {
      const name = r.fullName.toLowerCase();
      const owner = had.get(name);
      const taken = chosen.get(name);
      const ownersOwn = owner !== undefined && connectionOf(owner) === connectionOf(r.connectionRef);
      if (taken || (owner !== undefined && owner !== null && !ownersOwn)) {
        this.collision(r.fullName);
        if (taken && ownersOwn && connectionOf(taken.connectionRef) !== connectionOf(r.connectionRef))
          chosen.set(name, r);
        continue;
      }
      chosen.set(name, r);
    }
    const seen = new Set<string>();
    let waiting = false;
    this.asideWaits.clear();
    /** a move of what the host keeps under a name that has to wait (a model of it is
     *  open): the name stays as it is, connected, and so do the names it waits with */
    const wait = (from: { fullName: string; installationId: number | null }, names: string[], e: unknown) => {
      for (const name of names) chosen.delete(name.toLowerCase());
      seen.add(`${from.fullName.toLowerCase()}|${connectionOf(from.installationId)}`);
      waiting = true;
      return (e as Error).message.split("\n")[0];
    };
    // the rename-stable id each listed name carries now, per connection
    const key = (fullName: string, ref: number | null) => `${fullName.toLowerCase()}|${connectionOf(ref)}`;
    const listedId = new Map<string, number>();
    for (const r of chosen.values())
      if (r.providerId !== undefined) listedId.set(key(r.fullName, r.connectionRef), r.providerId);
    const carrying = (providerId: number, ref: number | null, besides: string) =>
      [...chosen.values()].find(
        (r) =>
          r.providerId === providerId &&
          connectionOf(r.connectionRef) === connectionOf(ref) &&
          r.fullName.toLowerCase() !== besides.toLowerCase(),
      );

    // 1. a name that carries another repository now (review M9): the old one was
    // renamed away and a new one made under its name, or deleted and made anew. What
    // the host keeps under the name (the checkout with its unreleased work, the rooms'
    // lineages) is the old repository's: it follows the old one's id where a listed
    // name carries it, else it is set aside under a name of its own (reported at every
    // boot). Never does a row take another id and keep its checkout and lineages
    for (const row of this.list()) {
      if (row.installationId === null || row.providerId === null || row.providerId === undefined) continue;
      const now = listedId.get(key(row.fullName, row.installationId));
      if (now === undefined || now === row.providerId) continue;
      const target = carrying(row.providerId, row.installationId, row.fullName);
      const free =
        target && !this.list().some((other) => other.fullName.toLowerCase() === target.fullName.toLowerCase());
      try {
        if (target && free) {
          await this.renamed?.(row, target.fullName);
          this.db.prepare("UPDATE repos SET full_name = ? WHERE full_name = ?").run(target.fullName, row.fullName);
          console.log(
            `repo renamed: ${row.fullName} → ${target.fullName} (the same repository on its git host; ` +
              `${row.fullName} names another one now)`,
          );
        } else {
          await this.setAside(row, now);
          this.db.prepare("DELETE FROM repos WHERE full_name = ?").run(row.fullName);
        }
      } catch (e) {
        // meanwhile the name is another repository's on its git host: nothing of it is
        // fetched into the old one's checkout, nor released from it there (fetchRefused)
        this.asideWaits.add(row.fullName.toLowerCase());
        const why = wait(row, [row.fullName, ...(target && free ? [target.fullName] : [])], e);
        console.log(`repo ${row.fullName} names another repository now; what is kept of the old one waits: ${why}`);
      }
    }
    // ... and a disconnected repository's data under a name another repository has now
    for (const gone of this.goneRows()) {
      const now = listedId.get(key(gone.fullName, gone.installationId));
      if (now === undefined || this.list().some((row) => row.fullName.toLowerCase() === gone.fullName.toLowerCase()))
        continue;
      if (now === gone.providerId) {
        // connected again under its name: its checkout and rows are where they were
        this.forgetGone(gone.fullName);
        continue;
      }
      try {
        await this.setAside(gone, now);
        this.forgetGone(gone.fullName);
      } catch (e) {
        const why = wait(gone, [gone.fullName], e);
        console.log(`repo ${gone.fullName} names another repository now; what is kept of the old one waits: ${why}`);
      }
    }

    // 2. renamed, transferred or moved: a listed repository whose rename-stable id a
    // row of another name has (that name no longer carries it), or a repository that
    // was disconnected before it came back under its new name (repos_gone, review M9)
    for (const r of [...chosen.values()]) {
      const rows = this.list();
      if (r.providerId === undefined || rows.some((row) => row.fullName === r.fullName)) continue;
      const sameConnection = (ref: number | null) =>
        ref !== null && connectionOf(ref) === connectionOf(r.connectionRef);
      const row = rows.find(
        (row) =>
          row.providerId === r.providerId &&
          sameConnection(row.installationId) &&
          // the old name carries another repository now or none, or only its case changed
          (listedId.get(key(row.fullName, row.installationId)) !== r.providerId ||
            row.fullName.toLowerCase() === r.fullName.toLowerCase()),
      );
      const gone = row
        ? undefined
        : this.goneRows().find(
            (g) =>
              g.providerId === r.providerId &&
              sameConnection(g.installationId) &&
              !rows.some((other) => other.fullName.toLowerCase() === g.fullName.toLowerCase()),
          );
      const from: ConnectedRepo | undefined =
        row ??
        (gone && { ...gone, defaultBranch: r.defaultBranch, private: r.private, avatarUrl: null, suspended: false });
      if (!from) continue;
      if (gone && from.fullName === r.fullName) {
        this.forgetGone(from.fullName); // back under its own name: nothing moves
        continue;
      }
      try {
        await this.renamed?.(from, r.fullName);
        if (gone) this.forgetGone(from.fullName);
        else this.db.prepare("UPDATE repos SET full_name = ? WHERE full_name = ?").run(r.fullName, from.fullName);
        console.log(`repo renamed: ${from.fullName} → ${r.fullName} (the same repository on its git host)`);
      } catch (e) {
        // the old name stays as it is, the new one waits with it
        const why = wait(from, [r.fullName], e);
        console.log(`repo renamed: ${from.fullName} → ${r.fullName} waits: ${why}`);
      }
    }
    if (waiting && !this.retry) {
      this.retry = setTimeout(() => {
        this.retry = undefined;
        this.requestSync(true).catch((e: unknown) => console.log(`registry sync failed: ${(e as Error).message}`));
      }, RENAME_RETRY_MS);
      this.retry.unref?.();
    }
    for (const r of chosen.values()) {
      seen.add(`${r.fullName.toLowerCase()}|${connectionOf(r.connectionRef)}`);
      this.db
        .prepare(
          `INSERT INTO repos (full_name, default_branch, private, avatar_url, installation_id, suspended, provider_id, pushed_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(full_name) DO UPDATE SET
          default_branch = excluded.default_branch, private = excluded.private,
          avatar_url = excluded.avatar_url, installation_id = excluded.installation_id, suspended = 0,
          provider_id = COALESCE(excluded.provider_id, repos.provider_id), pushed_at = excluded.pushed_at`,
        )
        .run(
          r.fullName,
          r.defaultBranch,
          r.private ? 1 : 0,
          r.avatarUrl,
          r.connectionRef,
          r.providerId ?? null,
          epochMs(r.pushedAt),
        );
    }
    // prune in exactly two cases, keep everything else:
    //   1. the connection was FULLY enumerated and no longer contains the repo
    //   2. the connection does not exist upstream at all anymore (uninstalled) —
    //      previously these repos stayed connected forever
    // a connection that exists but failed to list (known, not enumerated) is a
    // transient error and never prunes
    for (const existing of this.list()) {
      if (existing.installationId === null) continue; // static fallback stays
      const uninstalled = !snapshot.knownRefs.has(existing.installationId);
      const removedFromConnection =
        !existing.suspended &&
        snapshot.enumeratedRefs.has(existing.installationId) &&
        !seen.has(`${existing.fullName.toLowerCase()}|${connectionOf(existing.installationId)}`);
      if (uninstalled || removedFromConnection) {
        // its id is remembered: should it come back under another name (a transfer to
        // a connection that lists it only later), its checkout and lineages follow it
        if (existing.providerId !== null && existing.providerId !== undefined) {
          this.db
            .prepare(
              `INSERT INTO repos_gone (full_name, provider_id, installation_id, at) VALUES (?, ?, ?, ?)
              ON CONFLICT(full_name) DO UPDATE SET provider_id = excluded.provider_id,
                installation_id = excluded.installation_id, at = excluded.at`,
            )
            .run(existing.fullName, existing.providerId, existing.installationId, Date.now());
        }
        this.db.prepare("DELETE FROM repos WHERE full_name = ?").run(existing.fullName);
        console.log(`repo disconnected: ${existing.fullName}${uninstalled ? " (connection uninstalled)" : ""}`);
      }
    }
    console.log(`registry sync: ${this.list().length} connected repo(s)`);
  }

  /** the disconnected repositories whose rename-stable id is remembered, newest first */
  private goneRows(): Array<{ fullName: string; providerId: number; installationId: number | null }> {
    const rows = this.db
      .prepare("SELECT full_name, provider_id, installation_id FROM repos_gone ORDER BY at DESC")
      .all() as Array<{ full_name: string; provider_id: number; installation_id: number | null }>;
    return rows.map((r) => ({ fullName: r.full_name, providerId: r.provider_id, installationId: r.installation_id }));
  }

  private forgetGone(fullName: string): void {
    this.db.prepare("DELETE FROM repos_gone WHERE full_name = ?").run(fullName);
  }

  /** what the host keeps under `old`'s name moves to a name of its own (replaced), since
   *  the name carries another repository (`now`) on its git host; a throw keeps it */
  private async setAside(
    old: { fullName: string; providerId?: number | null; installationId: number | null },
    now: number,
  ): Promise<void> {
    const aside = `${old.fullName}.replaced-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await this.replaced?.(
      {
        fullName: old.fullName,
        defaultBranch: "",
        private: true,
        avatarUrl: null,
        installationId: old.installationId,
        suspended: false,
        providerId: old.providerId ?? null,
      },
      aside,
    );
    console.log(
      `WARN: ${old.fullName} names another repository on its git host now (id ${now}, was ${old.providerId}): ` +
        `what designIQ kept of the old one (its checkout, its models' unreleased edits) is kept as ${aside}, ` +
        "listed at every boot",
    );
  }

  /**
   * Why the default branch of `fullName` must not be fetched now, or undefined: its
   * name carries another repository on its git host, and what the host keeps of the
   * old one waits to be moved out of its way (a model of it is open). A fetch would
   * bring the other repository's history into the old one's checkout, and a release
   * would push the old one's unreleased work to the other repository.
   */
  fetchRefused(fullName: string): string | undefined {
    if (!this.asideWaits.has(fullName.toLowerCase())) return undefined;
    return (
      `${fullName} names another repository on its git host now: nothing is fetched from it or released to it ` +
      "until the open models of the one designIQ has are closed and it is moved out of the way"
    );
  }

  /** names listed by two connections, logged once each */
  private readonly collisions = new Set<string>();
  private collision(fullName: string): void {
    if (this.collisions.has(fullName.toLowerCase())) return;
    this.collisions.add(fullName.toLowerCase());
    console.log(
      `registry: ${fullName} is listed by two git connections; it stays with the one that has it (rename one of them)`,
    );
  }

  /** Clone/fetch credential for a repo's server-side git operations. */
  async tokenFor(repo: ConnectedRepo): Promise<string | undefined> {
    return this.source?.cloneToken(repo.installationId);
  }
}

/** the git connection a reference belongs to: every GitHub installation is GitHub's
 *  (a repository may move between installations), every negative one its own */
function connectionOf(ref: number | null): string {
  return ref === null || ref >= 0 ? "github" : `ref:${ref}`;
}
