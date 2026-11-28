/**
 * A consistent copy of live.db while the Live Host runs: one VACUUM INTO, a single
 * read under WAL that blocks no writer. Run it inside the container (the image has
 * no sqlite3):
 *
 *   docker compose exec live-host node apps/live-host/src/tools/backup.ts [target.db]
 *
 * Without a target it writes /data/backups/live-<UTC timestamp>.db. Archive the
 * workspaces next to it (docs/on-prem/README.md, "Data & backup"): they hold the
 * models created, moved and deleted since the last release.
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { openLiveDb } from "../adapters/sqlite/open.ts";

const dataDir = process.env.LIVE_DATA_DIR ?? resolve(import.meta.dirname, "..", "..", "..", "..", ".live");
const source = join(dataDir, "live.db");
if (!existsSync(source)) {
  console.error(`no live.db in ${dataDir} (LIVE_DATA_DIR)`);
  process.exit(1);
}
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = resolve(process.argv[2] ?? join(dataDir, "backups", `live-${stamp}.db`));
if (existsSync(target)) {
  console.error(`${target} exists: VACUUM INTO never overwrites`);
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
const db = openLiveDb(source);
db.prepare("VACUUM INTO ?").run(target);
db.close();
console.log(`live.db copied to ${target}`);
