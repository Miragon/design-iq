/**
 * The upgrade takes the credentials an earlier version stored out of live.db, and out of
 * the bytes of the file too (review of L80): SQLite leaves a deleted or rewritten row in
 * the space it freed, in a page another table reuses and in the WAL, where a file copy (a
 * volume snapshot taken while the Live Host runs) finds it though no query does. Each test
 * builds a live.db the way an earlier version left it, with the churn of a host that ran
 * for a while, boots on it as server.ts does and reads the files byte by byte.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { migrateLiveDb } from "../src/adapters/sqlite/migrate.ts";
import { openLiveDb } from "../src/adapters/sqlite/open.ts";
import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { TokenService } from "../src/repos/token-minter.ts";

const user = JSON.stringify({ login: "petra", name: "Petra Muster", avatarUrl: null, provider: "oidc" });
const hour = 60 * 60_000;

/** live.db and its WAL as a file copy takes them */
const fileBytes = (path: string): string =>
  [path, `${path}-wal`]
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file).toString("latin1"))
    .join("");

/**
 * live.db of a host that ran on the layout before: session ids as they are, people
 * signing in and out, documents written and compacted (the pages a logout freed are
 * reused by them), and the installation token in cleartext. Closed, as a stopped
 * container leaves it. Returns the ids still signed in and the token.
 */
function earlierHost(path: string): { signedIn: string[]; token: string } {
  const db = openLiveDb(path);
  db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, user TEXT NOT NULL, created_at INTEGER NOT NULL)");
  db.exec("CREATE TABLE documents (name TEXT PRIMARY KEY, state BLOB, seed INTEGER NOT NULL DEFAULT 0)");
  db.exec(
    "CREATE TABLE installation_tokens (installation_id INTEGER PRIMARY KEY, token TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  );
  const signIn = db.prepare("INSERT INTO sessions VALUES (?, ?, ?)");
  const signOut = db.prepare("DELETE FROM sessions WHERE id = ?");
  const write = db.prepare("INSERT OR REPLACE INTO documents (name, state) VALUES (?, ?)");
  const signedIn = new Set<string>();
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let day = 0; day < 40; day++) {
    for (let i = 0; i < 15; i++) {
      const id = randomBytes(24).toString("base64url"); // what SessionStore.create minted
      signIn.run(id, user, Date.now());
      signedIn.add(id);
    }
    for (const id of [...signedIn])
      if (next() < 0.3) {
        signOut.run(id);
        signedIn.delete(id);
      }
    for (let i = 0; i < 5; i++) write.run(`doc-${day}-${i}`, randomBytes(300));
    if (day % 7 === 0) db.exec("DELETE FROM documents WHERE rowid % 3 = 0");
  }
  const token = `ghs_${randomBytes(27).toString("base64url")}`;
  db.prepare("INSERT INTO installation_tokens VALUES (?, ?, ?)").run(5, token, Date.now() + hour);
  db.close();
  return { signedIn: [...signedIn], token };
}

test("after the upgrade boot, no byte of live.db or its WAL holds a session id or the cleartext token", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const { signedIn, token } = earlierHost(path);
    assert.ok(signedIn.length > 20);
    const before = fileBytes(path);
    assert.ok(signedIn.every((id) => before.includes(id)) && before.includes(token), "the layout of before");

    // the boot of this version, in server.ts's order: the stores, the boot gates, then the migration
    const db = openLiveDb(path);
    const tokens = new TokenService(async () => ({ token: "ghs_fresh", expiresAt: Date.now() + hour }), { db });
    const sessions = new SessionStore(db);
    // nothing irreversible before the boot gates: a refused boot leaves live.db as it was
    assert.ok(db.prepare("SELECT token FROM installation_tokens").get(), "the stores' constructors delete nothing");
    assert.deepEqual(migrateLiveDb(db, [sessions, tokens]).takenOut, [
      "the session ids and grants an earlier version stored",
      "the installation tokens an earlier version stored in cleartext",
    ]);

    // a copy taken while the host runs
    const running = fileBytes(path);
    assert.deepEqual(
      signedIn.filter((id) => running.includes(id)),
      [],
      "no session id in live.db or live.db-wal",
    );
    assert.ok(!running.includes(token), "no installation token in live.db or live.db-wal");
    // nobody was signed out by it
    for (const id of signedIn) assert.equal(sessions.get(id)?.user.login, "petra");
    tokens.stop();
    db.close();

    const stopped = fileBytes(path);
    assert.deepEqual(
      signedIn.filter((id) => stopped.includes(id)),
      [],
      "nor once the host stopped",
    );
    assert.ok(!stopped.includes(token));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a host nobody was signed in to loses the cleartext token's bytes with the token cache's cleanup", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const { token } = earlierHost(path);
    const earlier = openLiveDb(path);
    earlier.exec("DELETE FROM sessions");
    earlier.close();
    assert.ok(fileBytes(path).includes(token));

    const db = openLiveDb(path);
    const tokens = new TokenService(async () => ({ token: "ghs_fresh", expiresAt: Date.now() + hour }), { db });
    migrateLiveDb(db, [new SessionStore(db), tokens]);
    tokens.stop();
    assert.ok(!fileBytes(path).includes(token), "no installation token in live.db or live.db-wal");
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a boot with nothing to take out leaves live.db as it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const db = openLiveDb(path);
    const sessions = new SessionStore(db);
    const s = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
    sessions.delete(s.id);
    const pages = () => (db.prepare("PRAGMA freelist_count").get() as { freelist_count: number }).freelist_count;
    db.exec("CREATE TABLE filler (b BLOB)");
    db.prepare("INSERT INTO filler VALUES (?)").run(randomBytes(64 * 1024));
    db.exec("DROP TABLE filler");
    const free = pages();
    assert.ok(free > 0);
    const tokens = new TokenService(async () => ({ token: "ghs_fresh", expiresAt: Date.now() + hour }), { db });
    assert.deepEqual(migrateLiveDb(db, [sessions, tokens]).takenOut, []);
    tokens.stop();
    // recording the schema may take a free page for its row; a VACUUM would have taken all
    assert.ok(pages() > 0 && pages() >= free - 2, "no VACUUM: the free pages are still there");
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
