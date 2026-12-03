/**
 * The last answer the provider gave to "may this person write to this repository",
 * per (user, repo), in live.db (repos/access.ts AccessAnswers). Read only when the
 * provider cannot answer (an outage, a rate limit) and no fresher answer is in
 * memory: after a restart during a GitHub outage nobody could open a model, the
 * in-memory cache being gone (review H20, M22; ADR 0002, blocker T).
 *
 *   access_answers (user, repo) → ok, at
 *
 * `user` is the person's key (domain/person-key.ts): `<provider>:<login>` (lowercased)
 * as for favorites (a `%` or `#` in it escaped), followed by the GitLab identity the
 * session carried where it has one, so an answer about one GitLab user id never stands
 * in for another. `repo` compares case-insensitively. Deleting one person's rows, their
 * 5.18.0 rows too: tools/forget-user.ts.
 */
import type { DatabaseSync, StatementSync } from "node:sqlite";

import type { AccessAnswers } from "../../repos/access.ts";

export class SqliteAccessAnswers implements AccessAnswers {
  private readonly getState: StatementSync;
  private readonly setState: StatementSync;

  constructor(db: DatabaseSync) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS access_answers (user TEXT NOT NULL, repo TEXT NOT NULL COLLATE NOCASE, " +
        "ok INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, repo))",
    );
    this.getState = db.prepare("SELECT ok, at FROM access_answers WHERE user = ? AND repo = ?");
    this.setState = db.prepare(
      "INSERT INTO access_answers (user, repo, ok, at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user, repo) DO UPDATE SET ok = excluded.ok, at = excluded.at",
    );
  }

  get(user: string, repo: string): { ok: boolean; at: number } | undefined {
    const row = this.getState.get(user, repo) as { ok: number; at: number } | undefined;
    return row ? { ok: row.ok === 1, at: row.at } : undefined;
  }

  set(user: string, repo: string, ok: boolean, at: number): void {
    this.setState.run(user, repo, ok ? 1 : 0, at);
  }
}
