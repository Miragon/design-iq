/**
 * The upgrade takes the credentials an earlier version stored out of live.db, and out of
 * the bytes of the file too (review of L80): SQLite leaves a deleted or rewritten row in
 * the space it freed, in a page another table reuses and in the WAL, where a file copy (a
 * volume snapshot taken while the Live Host runs) finds it though no query does. Each test
 * builds a live.db the way an earlier version left it, with the churn of a host that ran
 * for a while, boots on it as server.ts does and reads the files byte by byte.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { migrateLiveDb, PENDING_KEY } from "../src/adapters/sqlite/migrate.ts";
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

const moduleUrl = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);

/**
 * the boot of this version on `path`, in server.ts's order, until migrateLiveDb has run; `freeBytes` stands for
 * the room left on live.db's volume
 */
function boot(path: string, during?: (sql: string, db: DatabaseSync) => void, freeBytes?: (dir: string) => number) {
  const db = openLiveDb(path);
  const tokens = new TokenService(async () => ({ token: "ghs_fresh", expiresAt: Date.now() + hour }), { db });
  const sessions = new SessionStore(db);
  // what the boot runs on live.db, watched: `during` sees each statement first
  const watched = new Proxy(db, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (key === "exec") {
        return (sql: string) => {
          during?.(sql, target);
          return target.exec(sql);
        };
      }
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  const result = migrateLiveDb(watched, [sessions, tokens], { freeBytes });
  return { db, sessions, tokens, result };
}

const note = (db: DatabaseSync): unknown => db.prepare("SELECT value FROM meta WHERE key = ?").get(PENDING_KEY);

test("a first start killed before it rewrote live.db: the next start rewrites it, though nothing is left to take out", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const { signedIn, token } = earlierHost(path);

    // the upgrade's first start dies as the rewrite begins (a kill, the OOM killer, a host
    // that loses power after the commit): what the steps committed stays
    const killed = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { openLiveDb } = await import(${moduleUrl("../src/adapters/sqlite/open.ts")});
         const { SessionStore } = await import(${moduleUrl("../src/adapters/sqlite/sessions.ts")});
         const { migrateLiveDb } = await import(${moduleUrl("../src/adapters/sqlite/migrate.ts")});
         const { TokenService } = await import(${moduleUrl("../src/repos/token-minter.ts")});
         const db = openLiveDb(${JSON.stringify(path)});
         const tokens = new TokenService(async () => ({ token: "x", expiresAt: Date.now() }), { db });
         const sessions = new SessionStore(db);
         const dying = new Proxy(db, {
           get: (target, key) =>
             key === "exec"
               ? (sql) => (sql === "VACUUM" ? process.kill(process.pid, "SIGKILL") : target.exec(sql))
               : typeof target[key] === "function" ? target[key].bind(target) : target[key],
         });
         migrateLiveDb(dying, [sessions, tokens]);
         console.log("not killed");`,
      ],
      { encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(killed.signal, "SIGKILL", `${killed.stdout}${killed.stderr}`);
    const left = fileBytes(path);
    assert.ok(
      signedIn.some((id) => left.includes(id)),
      "the killed start took the ids out of the table, not out of the file",
    );

    const next = boot(path);
    assert.deepEqual(next.result.takenOut, [], "its steps find nothing left in the tables");
    const after = fileBytes(path);
    assert.deepEqual(
      signedIn.filter((id) => after.includes(id)),
      [],
      "no session id in live.db or live.db-wal",
    );
    assert.ok(!after.includes(token), "no installation token either");
    for (const id of signedIn) assert.equal(next.sessions.get(id)?.user.login, "petra", "nobody was signed out");
    assert.equal(note(next.db), undefined, "done: the next start rewrites nothing");
    next.tokens.stop();
    next.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a rewrite that fails (a full disk) is tried again at every start until one succeeds", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const { signedIn } = earlierHost(path);
    const warned: string[] = [];
    const noted: boolean[] = [];
    const warn = console.warn;
    console.warn = (line: string) => void warned.push(line);
    try {
      const full = () => {
        throw new Error("database or disk is full");
      };
      for (let start = 0; start < 2; start++) {
        const failed = boot(path, (sql) => sql === "VACUUM" && full());
        noted.push(note(failed.db) !== undefined);
        failed.tokens.stop();
        failed.db.close();
      }
    } finally {
      console.warn = warn;
    }
    assert.equal(warned.length, 2);
    assert.match(warned[0]!, /could not be rewritten \(database or disk is full\).*the next start rewrites it again/);
    assert.ok(signedIn.some((id) => fileBytes(path).includes(id)));

    const next = boot(path);
    assert.deepEqual(
      signedIn.filter((id) => fileBytes(path).includes(id)),
      [],
      "rewritten at the start that could",
    );
    assert.deepEqual(noted, [true, true], "until then live.db kept the note");
    assert.equal(note(next.db), undefined);
    for (const id of signedIn) assert.equal(next.sessions.get(id)?.user.login, "petra");
    next.tokens.stop();
    next.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** live.db's WAL, as the volume counts it */
const walBytes = (path: string): number => (existsSync(`${path}-wal`) ? statSync(`${path}-wal`).size : 0);

test("a volume with less room left than the rewrite takes is not rewritten: the start says what it needs, the next with room rewrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const { signedIn } = earlierHost(path);
    const size = statSync(path).size;
    const run: string[] = [];
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (line: string) => void warned.push(line);
    let short: ReturnType<typeof boot>;
    try {
      // half of live.db's size left on the volume: the rewrite's copy of the pages in the WAL would fill it
      short = boot(
        path,
        (sql) => void run.push(sql),
        () => Math.floor(size / 2),
      );
    } finally {
      console.warn = warn;
    }
    assert.ok(!run.includes("VACUUM"), "no rewrite started");
    assert.equal(warned.length, 1);
    assert.match(
      warned[0]!,
      /could not be rewritten \(the rewrite needs \d+ bytes \(\d+ MB\) free beside live\.db in .+, \d+ bytes \(\d+ MB\) are; free that much or grow the volume\).*the next start rewrites it again/,
    );
    assert.ok(Number(/needs (\d+) bytes/.exec(warned[0]!)?.[1]) > size, "it needs more than live.db's size");
    assert.notEqual(note(short.db), undefined, "live.db keeps the note");
    for (const id of signedIn) assert.equal(short.sessions.get(id)?.user.login, "petra", "nobody was signed out");
    short.tokens.stop();
    short.db.close();

    const next = boot(path);
    assert.deepEqual(
      signedIn.filter((id) => fileBytes(path).includes(id)),
      [],
      "rewritten at the start that had the room",
    );
    assert.equal(note(next.db), undefined);
    next.tokens.stop();
    next.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a rewrite that fails part way into a full disk gives back the room it took in the WAL", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-scrub-"));
  try {
    const path = join(dir, "live.db");
    const { signedIn } = earlierHost(path);
    let atStart = -1;
    let atFailure = -1;
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (line: string) => void warned.push(line);
    let failed: ReturnType<typeof boot>;
    try {
      failed = boot(path, (sql, db) => {
        if (sql !== "VACUUM") return;
        atStart = walBytes(path);
        // what a VACUUM that runs into a full disk leaves: part of its copy of the pages in the WAL, never committed
        db.exec("PRAGMA cache_size = 50");
        db.exec("BEGIN");
        db.exec("CREATE TABLE copy (b BLOB)");
        const page = db.prepare("INSERT INTO copy VALUES (?)");
        for (let i = 0; i < 2000; i++) page.run(randomBytes(1000));
        db.exec("ROLLBACK");
        db.exec("PRAGMA cache_size = -2000");
        atFailure = walBytes(path);
        throw new Error("database or disk is full");
      });
    } finally {
      console.warn = warn;
    }
    assert.equal(atStart, 0, "the steps' pages were in live.db before the rewrite began: nothing committed in the WAL");
    assert.ok(atFailure > 1_000_000, `the failed rewrite took room in the WAL: ${atFailure} bytes`);
    // only recording the schema wrote to it since
    assert.ok(walBytes(path) < 64 * 1024, `and gave it back: the WAL has ${walBytes(path)} bytes`);
    assert.equal(warned.length, 1);
    assert.match(warned[0]!, /could not be rewritten \(database or disk is full\)/);
    assert.notEqual(note(failed.db), undefined, "live.db keeps the note");
    failed.tokens.stop();
    failed.db.close();

    const next = boot(path);
    assert.deepEqual(
      signedIn.filter((id) => fileBytes(path).includes(id)),
      [],
      "rewritten at the next start",
    );
    next.tokens.stop();
    next.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
