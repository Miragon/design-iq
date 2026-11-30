/**
 * A consistent copy of live.db while the Live Host runs: one VACUUM INTO, a single
 * read under WAL that blocks no writer. Run it inside the container (the image has
 * no sqlite3):
 *
 *   docker compose exec live-host node apps/live-host/src/tools/backup.ts [target.db]
 *
 * Without a target it writes /data/backups/live-<UTC timestamp>.db. Archive the
 * workspaces BEFORE it (docs/on-prem/README.md, "Data & backup"): they hold the
 * models created, moved and deleted since the last release, and a copy taken
 * after the archive holds no lineage older than its archived file (an older one
 * would be written over the newer file after a restore).
 *
 * The copy is self-contained (no -wal file of its own). Restoring it, with the
 * host stopped: check the backup files against the checksums written with them
 * (a file cut short on its way still copies, and tar unpacks an archive cut off
 * between two files without an error), read every one into /data (the copy next
 * to live.db, the archive unpacked beside the workspaces), then remove the current
 * live.db-wal and live.db-shm, then move the copy into place as live.db and the
 * workspaces of the same run (or an empty folder: each repository is cloned
 * afresh). A backup that cannot be read or differs from its checksums then stops
 * the restore before anything of the current state is gone, and an old -wal left
 * next to the copy would be replayed into it. A volume snapshot is the other way
 * round: restored exactly as taken, its -wal included, which SQLite replays.
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { openLiveDb } from "../adapters/sqlite/open.ts";

// the copy holds what live.db holds: for this user only, as the Live Host writes it
process.umask(0o077);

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
