/**
 * docs/on-prem/README.md, "Data & backup": each backup method has its own restore,
 * and both are run here as documented against a live.db in WAL mode, opened the way
 * the Live Host opens it (adapters/sqlite/open.ts). A volume snapshot holds the
 * latest stores in its -wal file, so it comes back exactly as taken; a copy made with
 * tools/backup.ts is self-contained, so the old -wal goes before it takes live.db's
 * place (review of T5, finding 1: one paragraph for both deleted the snapshot's -wal),
 * and only once the backup was read and checked against its checksums: a missing
 * backup, or one cut short on its way, leaves the current state as it is. The backup
 * itself archives the workspaces before it copies live.db, so no lineage in the copy
 * is older than its archived file.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { openLiveDb } from "../src/adapters/sqlite/open.ts";

const here = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(join(here, "..", "..", "..", "docs", "on-prem", "README.md"), "utf8");
const ROOM = "acme/models/processes/notes.md";
const bytes = (text: string) => new TextEncoder().encode(text);
const textOf = (state: Uint8Array | undefined) => (state ? new TextDecoder().decode(state) : undefined);

/** the docs' paragraph (with its code block) that starts with `start`, up to the next bold lead */
function section(start: string): string {
  const at = readme.indexOf(start);
  assert.ok(at >= 0, `docs/on-prem/README.md has a paragraph "${start}"`);
  const end = readme.indexOf("\n**", at + start.length);
  return readme.slice(at, end < 0 ? undefined : end);
}

/** a live.db as the host leaves it: `older` folded into live.db, `newer` only in its -wal */
function liveDb(dir: string, older: string, newer: string) {
  const db = openLiveDb(join(dir, "live.db"));
  const lineage = new LineageStore(db, "acme/models");
  lineage.save(ROOM, bytes(older));
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  lineage.save(ROOM, bytes(newer));
  return { db, lineage };
}

const stored = (dir: string) => {
  const db = openLiveDb(join(dir, "live.db"));
  try {
    return textOf(new LineageStore(db, "acme/models").load(ROOM));
  } finally {
    db.close();
  }
};

test("a volume snapshot is restored exactly as taken, its -wal file included", () => {
  const text = section("**From a volume snapshot:**");
  assert.match(text, /`live\.db-wal`/, "it names the -wal file among what comes back");
  assert.match(text, /Delete none of them/);
  const removing = text
    .split(/\.\s+/)
    .filter((sentence) => /\b(remove|delete|rm)\b/i.test(sentence) && sentence.includes("-wal"))
    .filter((sentence) => !/\bnone\b/i.test(sentence));
  assert.deepEqual(removing, [], "and never says to remove it");

  // why: the snapshot of a running host holds its latest stores in -wal alone
  const live = mkdtempSync(join(tmpdir(), "designiq-live-"));
  const { db } = liveDb(live, "edit A", "edit C, the last store before the snapshot");
  const snapshot = mkdtempSync(join(tmpdir(), "designiq-snapshot-"));
  for (const file of ["live.db", "live.db-wal", "live.db-shm"]) copyFileSync(join(live, file), join(snapshot, file));
  const stripped = mkdtempSync(join(tmpdir(), "designiq-stripped-"));
  copyFileSync(join(live, "live.db"), join(stripped, "live.db"));
  db.close();
  assert.equal(stored(snapshot), "edit C, the last store before the snapshot", "as taken: SQLite replays the -wal");
  assert.equal(stored(stripped), "edit A", "without its -wal the snapshot loses the last stores");
});

/** the documented `docker compose exec live-host …` backup lines, in their order */
function backupLines(): string[] {
  const block = /\*\*A copy from inside the container\*\*[\s\S]*?```bash\n([\s\S]*?)```/.exec(readme)?.[1];
  assert.ok(block, "the docs show the backup commands");
  return block
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("docker compose exec live-host "))
    .map((line) => line.slice("docker compose exec live-host ".length));
}

/** one documented backup line, run as `docker compose exec live-host` runs it, its /data a test's folder */
function backupLine(data: string, line: string) {
  execFileSync("sh", ["-euc", line.replace(/\/data\b/g, data).replace(/^node apps\/live-host\//, "node ")], {
    cwd: join(here, ".."),
    env: { ...process.env, LIVE_DATA_DIR: data },
    stdio: "pipe",
  });
}

/** the documented backup of `data`, all of it but the line that clears the folder: data/backups */
function documentedBackup(data: string): string {
  for (const line of backupLines().filter((l) => !l.startsWith("rm "))) backupLine(data, line);
  return join(data, "backups");
}

/** where each entry of a tar archive starts, in bytes (its 512-byte header) */
function tarEntries(archive: string): Array<{ name: string; at: number }> {
  const tar = readFileSync(archive);
  const out: Array<{ name: string; at: number }> = [];
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(header.subarray(124, 136).toString("utf8").replace(/\0.*$/s, "").trim() || "0", 8);
    out.push({ name, at });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** the documented restore script, its /data and /restore pointing at a test's folders */
function restoreScript(data: string, backups: string): string {
  const text = section("**From a copy made with `backup.ts`:**");
  const script = /sh -euc '\n([\s\S]*?)\n'/.exec(text)?.[1];
  assert.ok(script, "the restore runs in the image as one sh script");
  return script.replace(/\/(data|restore)\b/g, (_, dir) => (dir === "data" ? data : backups));
}

/** a volume as the host leaves it while it runs, with notes.md in live.db and in its file */
function runningHost(text: string) {
  const data = mkdtempSync(join(tmpdir(), "designiq-data-"));
  const { db, lineage } = liveDb(data, "edit A", text);
  const models = join(data, "workspaces", "acme", "models", "processes");
  mkdirSync(models, { recursive: true });
  writeFileSync(join(models, "notes.md"), text);
  return { data, db, lineage, models };
}

/** the volume of a host stopped without folding its -wal into live.db */
function stoppedCopy(data: string): string {
  assert.ok(existsSync(join(data, "live.db-wal")));
  const stopped = mkdtempSync(join(tmpdir(), "designiq-stopped-"));
  execFileSync("cp", ["-a", `${data}/.`, stopped]);
  return stopped;
}

test("the documented backup archives the workspaces first and copies live.db second", () => {
  const lines = backupLines();
  const tar = lines.findIndex((line) => line.startsWith("tar "));
  const copy = lines.findIndex((line) => line.includes("tools/backup.ts"));
  assert.ok(tar >= 0 && copy >= 0, "both steps are there");
  assert.ok(tar < copy, "the archive before the copy: no lineage in the copy is older than its archived file");

  // run as documented, with an edit stored between the two steps
  const { data, db, lineage, models } = runningHost("edit B, before the backup");
  const backups = join(data, "backups");
  for (const line of lines.slice(0, copy)) backupLine(data, line);
  lineage.save(ROOM, bytes("edit C, stored between the archive and the copy"));
  writeFileSync(join(models, "notes.md"), "edit C, stored between the archive and the copy");
  backupLine(data, lines[copy] ?? "");
  db.close();

  const restored = mkdtempSync(join(tmpdir(), "designiq-restored-"));
  copyFileSync(join(backups, "live.db"), join(restored, "live.db"));
  execFileSync("tar", ["-C", restored, "-xf", join(backups, "workspaces.tar")]);
  assert.equal(stored(restored), "edit C, stored between the archive and the copy", "the copy is the newer side");
  assert.equal(
    readFileSync(join(restored, "workspaces", "acme", "models", "processes", "notes.md"), "utf8"),
    "edit B, before the backup",
    "the archived file is older: the lineage goes on from the copy and writes it over the older file",
  );
});

test("the backup is its owner's alone: backup.ts writes the copy 600, the documented folders are 700 (finding 28)", () => {
  const { data, db } = runningHost("edit B, in the backup");
  const backups = documentedBackup(data);
  db.close();
  // whatever umask `docker compose exec` runs with: the copy of live.db is no other account's
  assert.equal(statSync(join(backups, "live.db")).mode & 0o077, 0, "backup.ts writes its copy for its user only");
  assert.equal(statSync(backups).mode & 0o077, 0, "the documented /data/backups is 700");
  // and on the Docker host the copy lands in a ./backups only its owner can enter
  const block = /\*\*A copy from inside the container\*\*[\s\S]*?```bash\n([\s\S]*?)```/.exec(readme)?.[1] ?? "";
  const lines = block.split("\n").map((line) => line.trim());
  const cp = lines.findIndex((line) => line.startsWith("docker compose cp "));
  const chmod = lines.findIndex((line) => /chmod 700 backups/.test(line));
  assert.ok(chmod >= 0 && chmod < cp, "./backups is made 700 before the copy lands in it");
});

test("a backup.ts copy is restored by the documented commands: the backup read first, then the old -wal goes", () => {
  // the volume while the host runs, and a backup made as the docs make it
  const { data, db, lineage, models } = runningHost("edit B, in the backup");
  const backups = documentedBackup(data);
  // after the backup: more stores (in -wal) and files, then the host stops
  // without folding its -wal into live.db
  lineage.save(ROOM, bytes("edit D, after the backup"));
  writeFileSync(join(models, "notes.md"), "edit D, after the backup");
  writeFileSync(join(models, "created-after.md"), "created after the backup");
  const stopped = stoppedCopy(data);
  const missed = stoppedCopy(data);
  const unarchived = stoppedCopy(data);
  db.close();

  execFileSync("sh", ["-euc", restoreScript(stopped, backups)]);
  assert.equal(stored(stopped), "edit B, in the backup", "live.db is the copy, no old -wal replayed into it");
  const restored = join(stopped, "workspaces", "acme", "models", "processes");
  assert.equal(readFileSync(join(restored, "notes.md"), "utf8"), "edit B, in the backup");
  assert.equal(existsSync(join(restored, "created-after.md")), false, "the workspaces are the archive's");
  assert.equal(existsSync(join(stopped, "restoring")), false, "nothing left beside them");

  // run where the backup folder is empty (another directory, a moved folder):
  // it stops before anything of the current state is removed
  const empty = mkdtempSync(join(tmpdir(), "designiq-nobackups-"));
  assert.throws(() => execFileSync("sh", ["-euc", restoreScript(missed, empty)], { stdio: "pipe" }));
  assert.equal(stored(missed), "edit D, after the backup", "the current live.db keeps its -wal");
  assert.equal(
    readFileSync(join(missed, "workspaces", "acme", "models", "processes", "notes.md"), "utf8"),
    "edit D, after the backup",
  );
  // and with a copy and its checksums but no archive, too
  copyFileSync(join(backups, "live.db"), join(empty, "live.db"));
  copyFileSync(join(backups, "SHA256SUMS"), join(empty, "SHA256SUMS"));
  assert.throws(() => execFileSync("sh", ["-euc", restoreScript(unarchived, empty)], { stdio: "pipe" }));
  assert.equal(stored(unarchived), "edit D, after the backup");
});

test("a backup cut short stops the restore before anything of the current state is removed", () => {
  const { data, db, lineage, models } = runningHost("edit B, in the backup");
  for (let i = 0; i < 20; i++) writeFileSync(join(models, `m${i}.md`), `model ${i}\n`.repeat(100));
  const backups = documentedBackup(data);
  lineage.save(ROOM, bytes("edit D, after the backup"));
  writeFileSync(join(models, "notes.md"), "edit D, after the backup");
  const files = readdirSync(models).sort();

  // a copy cut short on its way (an interrupted `docker compose cp`, a full disk):
  // GNU tar unpacks an archive cut between two files without an error, and a
  // live.db cut short copies like a whole one
  const archive = join(backups, "workspaces.tar");
  const entries = tarEntries(archive).filter((e) => e.name.endsWith(".md"));
  const cut = entries[Math.floor(entries.length / 2)]?.at;
  assert.ok(cut !== undefined && cut > 0, "the archive holds the models");
  const damages: Record<string, (folder: string) => void> = {
    "an archive cut between two files": (folder) => truncateSync(join(folder, "workspaces.tar"), cut),
    "a live.db cut short": (folder) =>
      truncateSync(join(folder, "live.db"), Math.floor(statSync(join(folder, "live.db")).size / 2)),
    "an empty live.db": (folder) => truncateSync(join(folder, "live.db"), 0),
  };
  for (const [label, damage] of Object.entries(damages)) {
    const stopped = stoppedCopy(data);
    const damaged = mkdtempSync(join(tmpdir(), "designiq-damaged-"));
    execFileSync("cp", ["-a", `${backups}/.`, damaged]);
    damage(damaged);
    assert.throws(() => execFileSync("sh", ["-euc", restoreScript(stopped, damaged)], { stdio: "pipe" }), label);
    assert.equal(stored(stopped), "edit D, after the backup", `${label}: the current live.db keeps its -wal`);
    const current = join(stopped, "workspaces", "acme", "models", "processes");
    assert.deepEqual(readdirSync(current).sort(), files, `${label}: the workspaces stay as they are`);
    assert.equal(readFileSync(join(current, "notes.md"), "utf8"), "edit D, after the backup");
  }
  db.close();
});

test("a backup.ts copy restored without the archive: the tar line left out, the workspaces go", () => {
  const { data, db, lineage, models } = runningHost("edit B, in the backup");
  const backups = documentedBackup(data);
  // the archive of that run is lost: its checksum is not asked for
  unlinkSync(join(backups, "workspaces.tar"));
  lineage.save(ROOM, bytes("edit D, after the backup"));
  writeFileSync(join(models, "notes.md"), "edit D, after the backup");
  const stopped = stoppedCopy(data);
  db.close();

  const script = restoreScript(stopped, backups);
  const withoutArchive = script
    .split("\n")
    .filter((line) => !line.trim().startsWith("tar "))
    .join("\n");
  assert.notEqual(withoutArchive, script, "the script has one tar line to leave out");
  execFileSync("sh", ["-euc", withoutArchive]);
  assert.equal(stored(stopped), "edit B, in the backup");
  assert.deepEqual(readdirSync(join(stopped, "workspaces")), [], "no newer file left for the older lineage");
});

test("the documented backup works on a fresh installation, before any repository was cloned", () => {
  const data = mkdtempSync(join(tmpdir(), "designiq-fresh-"));
  const db = openLiveDb(join(data, "live.db"));
  new LineageStore(db, "acme/models");
  const backups = documentedBackup(data);
  db.close();
  for (const file of ["live.db", "workspaces.tar", "SHA256SUMS"]) assert.ok(existsSync(join(backups, file)), file);
  const restored = mkdtempSync(join(tmpdir(), "designiq-restored-"));
  execFileSync("tar", ["-C", restored, "-xf", join(backups, "workspaces.tar")]);
  assert.deepEqual(readdirSync(join(restored, "workspaces")), []);
});

test("the archive keeps git's lock files out (restored, one stops every git command), a model's own *.lock in", () => {
  const { data, db } = runningHost("edit B, in the backup");
  const checkout = join(data, "workspaces", "acme", "models");
  mkdirSync(join(checkout, ".git", "refs", "heads"), { recursive: true });
  writeFileSync(join(checkout, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(checkout, ".git", "index.lock"), "");
  writeFileSync(join(checkout, ".git", "refs", "heads", "main.lock"), "");
  writeFileSync(join(checkout, "yarn.lock"), "a file of the repository\n");
  const backups = documentedBackup(data);
  db.close();
  const names = tarEntries(join(backups, "workspaces.tar")).map((e) => e.name);
  assert.ok(names.includes("workspaces/acme/models/.git/HEAD"));
  assert.ok(names.includes("workspaces/acme/models/yarn.lock"), "a file of the repository is no lock of git's");
  assert.deepEqual(
    names.filter((name) => name.includes(".git/") && name.endsWith(".lock")),
    [],
  );
});
