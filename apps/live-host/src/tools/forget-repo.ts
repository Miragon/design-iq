/**
 * Remove what the Live Host keeps of a repository that is no longer connected
 * (review L39): its model histories in live.db (with the edits nobody released, if
 * any), its rows in the other tables (favorites, recently opened, last activity,
 * access answers, todo jobs) and its checkout under <data dir>/workspaces. The Live
 * Host never does this by itself; its boot log names each such repository and what
 * it holds. Run it inside the container (the image has no sqlite3), first without
 * --yes to see what would go:
 *
 *   docker compose exec live-host node apps/live-host/src/tools/forget-repo.ts acme/old-models
 *   docker compose exec live-host node apps/live-host/src/tools/forget-repo.ts acme/old-models --yes
 *
 * It refuses a repository that is still connected: disconnect it first (uninstall the
 * GitHub App from it, or take it out of GITLAB_GROUPS) and let the registry sync.
 */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { openLiveDb } from "../adapters/sqlite/open.ts";

const repo = process.argv[2]?.trim();
const confirmed = process.argv.includes("--yes");
if (!repo || !/^[\w.-]+(\/[\w.-]+)+$/.test(repo) || repo.split("/").some((part) => /^\.+$/.test(part))) {
  console.error("usage: forget-repo.ts <owner>/<repository> [--yes]   e.g. acme/old-models");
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
if (tables.has("repos") && db.prepare("SELECT 1 FROM repos WHERE full_name = ? COLLATE NOCASE").get(repo)) {
  db.close();
  console.error(`${repo} is still connected: disconnect it first, then run this again`);
  process.exit(1);
}
// the rooms under the repository: LIKE with the prefix escaped, so a "_" or "%" matches only itself
const rooms = `${repo.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;
const counts: Array<[string, string, unknown[]]> = [
  ["documents", "name LIKE ? ESCAPE '\\'", [rooms]],
  ...["favorites", "repo_visits", "repo_activity", "access_answers", "todo_jobs"].map(
    (table): [string, string, unknown[]] => [table, "repo = ? COLLATE NOCASE", [repo]],
  ),
];
const checkout = join(dataDir, "workspaces", ...repo.split("/"));
const found: string[] = [];
for (const [table, where, args] of counts) {
  if (!tables.has(table)) continue;
  const n = Number(
    (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...(args as string[])) as { n: number }).n,
  );
  if (n > 0) found.push(`${n} ${table}`);
}
if (existsSync(checkout)) found.push(`the checkout ${checkout}`);
if (found.length === 0) {
  db.close();
  console.log(`nothing kept of ${repo}`);
  process.exit(0);
}
if (!confirmed) {
  db.close();
  console.log(`would remove of ${repo}: ${found.join(", ")}. Run again with --yes to remove it.`);
  process.exit(0);
}
db.exec("BEGIN");
for (const [table, where, args] of counts) {
  if (tables.has(table)) db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(...(args as string[]));
}
db.exec("COMMIT");
db.close();
await rm(checkout, { recursive: true, force: true });
console.log(`removed of ${repo}: ${found.join(", ")}`);
