/**
 * Delete one person's rows from live.db (a data-subject request): their sessions,
 * favorites, recently opened repositories and the provider's last answers about
 * their access. The key is `<provider>:<login>` in
 * lower case, as the Live Host stores it, e.g. `oidc:petra`. An access answer's key
 * also names the GitLab identity the session carried (domain/person-key.ts), so the
 * answers of every GitLab user id or username that login had go too, and those stored
 * by 5.18.0 under the login as it was. Run it inside the
 * container (the image has no sqlite3):
 *
 *   docker compose exec live-host node apps/live-host/src/tools/forget-user.ts oidc:petra
 *
 * The person's edits stay: they are part of the models, attributed in git.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { openLiveDb } from "../adapters/sqlite/open.ts";
import { personPrefix } from "../domain/person-key.ts";

const key = process.argv[2]?.trim().toLowerCase();
if (!key || !/^[a-z0-9_-]+:.+$/.test(key)) {
  console.error("usage: forget-user.ts <provider>:<login>   e.g. oidc:petra");
  process.exit(1);
}
const dataDir = process.env.LIVE_DATA_DIR ?? resolve(import.meta.dirname, "..", "..", "..", "..", ".live");
const path = join(dataDir, "live.db");
if (!existsSync(path)) {
  console.error(`no live.db in ${dataDir} (LIVE_DATA_DIR)`);
  process.exit(1);
}
const db = openLiveDb(path);
const tables = new Set(
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
    (t) => t.name,
  ),
);
const deleted: Record<string, number> = {};
for (const table of ["favorites", "repo_visits"]) {
  if (tables.has(table)) deleted[table] = Number(db.prepare(`DELETE FROM ${table} WHERE user = ?`).run(key).changes);
}
if (tables.has("access_answers")) {
  // the person's key, alone or followed by a GitLab identity: `<prefix>#gitlab-…`. The
  // prefix holds no `#` (person-key.ts), so no other login's key starts with it, nor a
  // row 5.18.0 stored for another login that only begins like theirs (`petra#ext#@…`).
  // And the key as 5.18.0 stored it, the login unescaped: the same for most logins, but
  // one with a `#` or `%` (an Entra guest's UPN, `…#ext#@…`) is another row
  const prefix = personPrefix(key);
  deleted.access_answers = Number(
    db
      .prepare("DELETE FROM access_answers WHERE user IN (?, ?) OR instr(user, ?) = 1")
      .run(prefix, key, `${prefix}#gitlab-`).changes,
  );
}
if (tables.has("sessions")) {
  deleted.sessions = Number(
    db
      .prepare(
        "DELETE FROM sessions WHERE lower(json_extract(user, '$.provider') || ':' || json_extract(user, '$.login')) = ?",
      )
      .run(key).changes,
  );
}
db.close();
console.log(
  `forgot ${key}: ${Object.entries(deleted)
    .map(([table, n]) => `${n} ${table}`)
    .join(", ")}`,
);
