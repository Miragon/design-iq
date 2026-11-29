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
 * GitHub App from it, or take it out of GITLAB_GROUPS) and let the registry sync. It
 * removes one repository at a time and nothing of another: it refuses a name that holds
 * a connected repository (a GitLab group, grp/sub of grp/sub/project) or another
 * repository's checkout, and one that lies inside either (a path in a repository).
 */
import { existsSync, readdirSync } from "node:fs";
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
const refuse = (why: string): never => {
  db.close();
  console.error(why);
  process.exit(1);
};
/** whether `inner` lies below `outer` (by path segment, in any case) */
const below = (inner: string, outer: string): boolean => inner.toLowerCase().startsWith(`${outer.toLowerCase()}/`);
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const connected = tables.has("repos")
  ? (db.prepare("SELECT full_name FROM repos").all() as Array<{ full_name: string }>).map((r) => r.full_name)
  : [];
for (const other of connected) {
  if (same(other, repo)) refuse(`${repo} is still connected: disconnect it first, then run this again`);
  if (below(other, repo)) {
    refuse(`${repo} holds the connected repository ${other}: name the one repository to remove, not its group`);
  }
  if (below(repo, other)) refuse(`${repo} lies inside the connected repository ${other}: name a repository`);
}
// the checkouts under <data dir>/workspaces: a folder with a .git is one, and no other
// checkout is ever removed along with this one's folder
const workspaces = join(dataDir, "workspaces");
const checkouts: string[] = [];
const walk = (folder: string, names: string[]): void => {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return;
  }
  if (names.length > 0 && entries.some((e) => e.name === ".git")) checkouts.push(names.join("/"));
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name !== ".git" && entry.name !== ".partial")
      walk(join(folder, entry.name), [...names, entry.name]);
  }
};
walk(workspaces, []);
const others = checkouts.filter((other) => below(other, repo));
if (others.length > 0) {
  refuse(`${repo} holds the checkouts of other repositories (${others.join(", ")}): name one repository at a time`);
}
const around = checkouts.find((other) => below(repo, other));
if (around !== undefined) refuse(`${repo} lies inside the checkout of ${around}: name a repository`);
// the rooms under the repository: LIKE with the prefix escaped, so a "_" or "%" matches
// only itself, and none of a connected repository (the refusals above already keep those out)
const prefix = `${repo.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;
const rooms = tables.has("documents")
  ? (db.prepare("SELECT name FROM documents WHERE name LIKE ? ESCAPE '\\'").all(prefix) as Array<{ name: string }>)
      .map((r) => r.name)
      .filter((room) => !connected.some((other) => below(room, other)))
  : [];
const counts: Array<[string, string, unknown[]]> = [
  ...["favorites", "repo_visits", "repo_activity", "access_answers", "todo_jobs"].map(
    (table): [string, string, unknown[]] => [table, "repo = ? COLLATE NOCASE", [repo]],
  ),
  // the id a sync remembered of it: a repository that comes back with it would look for this data
  ["repos_gone", "full_name = ? COLLATE NOCASE", [repo]],
];
const checkout = join(workspaces, ...repo.split("/"));
const found: string[] = rooms.length > 0 ? [`${rooms.length} documents`] : [];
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
const drop = db.prepare("DELETE FROM documents WHERE name = ?");
for (const room of rooms) drop.run(room);
for (const [table, where, args] of counts) {
  if (tables.has(table)) db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(...(args as string[]));
}
db.exec("COMMIT");
db.close();
await rm(checkout, { recursive: true, force: true });
console.log(`removed of ${repo}: ${found.join(", ")}`);
