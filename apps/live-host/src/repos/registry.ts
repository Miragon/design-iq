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
 * stays as it is, and the sync is tried again a minute later.
 */
import type { DatabaseSync } from "node:sqlite";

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

export class RepoRegistry {
  private readonly db: DatabaseSync;
  private readonly source: RepoConnectionSource | undefined;
  private lastSyncAt = 0;
  private inFlight: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  /** a repository renamed on its git host (same providerId, another name): move what
   *  the host keeps under `from` to `to`; a throw keeps the old name for now */
  renamed?: (from: ConnectedRepo, to: string) => Promise<void>;

  constructor(db: DatabaseSync, source: RepoConnectionSource | undefined, staticRepo: string | undefined) {
    this.db = db;
    this.source = source;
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
   * (/setup/installed, webhooks) pass force=false and reuse a sync from the last
   * 10s — so they can't amplify into provider API floods. A logged-in user's
   * explicit "refresh" passes force=true to bypass that window (still
   * single-flighted), so a just-added repo shows up immediately.
   */
  requestSync(force = false): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (!force && Date.now() - this.lastSyncAt < 10_000) return Promise.resolve();
    this.inFlight = this.sync()
      .then(() => {
        this.lastSyncAt = Date.now();
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  /** Re-enumerate the connected-repo set from the source. No-op without one. */
  async sync(): Promise<void> {
    if (!this.source?.canEnumerate) return;
    const snapshot = await this.source.listConnectedRepos();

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
    // renamed, transferred or moved: a listed repository whose rename-stable id a row
    // of another name has, that name no longer listed (review M9)
    const listed = new Set(snapshot.repos.map((r) => r.fullName.toLowerCase()));
    let waiting = false;
    for (const r of [...chosen.values()]) {
      const rows = this.list();
      if (r.providerId === undefined || rows.some((row) => row.fullName === r.fullName)) continue;
      const from = rows.find(
        (row) =>
          row.providerId === r.providerId &&
          row.installationId !== null &&
          connectionOf(row.installationId) === connectionOf(r.connectionRef) &&
          // the old name is no longer listed, or only its case changed
          (!listed.has(row.fullName.toLowerCase()) || row.fullName.toLowerCase() === r.fullName.toLowerCase()),
      );
      if (!from) continue;
      try {
        await this.renamed?.(from, r.fullName);
        this.db.prepare("UPDATE repos SET full_name = ? WHERE full_name = ?").run(r.fullName, from.fullName);
        console.log(`repo renamed: ${from.fullName} → ${r.fullName} (the same repository on its git host)`);
      } catch (e) {
        // the old name stays connected as it is, the new one waits with it
        chosen.delete(r.fullName.toLowerCase());
        seen.add(`${from.fullName.toLowerCase()}|${connectionOf(from.installationId)}`);
        waiting = true;
        console.log(`repo renamed: ${from.fullName} → ${r.fullName} waits: ${(e as Error).message.split("\n")[0]}`);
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
        this.db.prepare("DELETE FROM repos WHERE full_name = ?").run(existing.fullName);
        console.log(`repo disconnected: ${existing.fullName}${uninstalled ? " (connection uninstalled)" : ""}`);
      }
    }
    console.log(`registry sync: ${this.list().length} connected repo(s)`);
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
