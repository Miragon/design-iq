/**
 * SessionStore (identity-only, ADR 0001 completed by ADR 0007): a session is
 * id + identity + age, nothing secret. A pre-0007 live.db — rows with the
 * stored-grant columns — is migrated in place: the credentials are dropped
 * from disk, the sessions themselves survive the upgrade.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  clearCookie,
  COOKIE,
  cookieName,
  readCookie,
  sessionCookie,
  SessionStore,
} from "../src/adapters/sqlite/sessions.ts";

const user = { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" };
const columns = (db: DatabaseSync): string[] =>
  (db.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).map((c) => c.name).sort();

test("a session is identity-only: created, read back, deleted — no credential anywhere", () => {
  const db = new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const s = store.create(user);
  assert.deepEqual(Object.keys(s).sort(), ["createdAt", "id", "user"]);
  assert.deepEqual(store.get(s.id), s);
  assert.deepEqual(columns(db), ["created_at", "id", "user"]);
  store.delete(s.id);
  assert.equal(store.get(s.id), undefined);
  assert.equal(store.get(undefined), undefined);
});

test("the GitLab user id rides the session as its user's field; a session stored before it reads back as it was", () => {
  const db = new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const withId = store.create({ ...user, login: "11111111-2222-4333-8444-555555555555", gitlabId: 42 });
  assert.equal(store.get(withId.id)?.user.gitlabId, 42);
  const noId = store.create({ ...user, gitlabId: null });
  assert.equal(store.get(noId.id)?.user.gitlabId, null, "configured and missing stays missing, never the login");
  // a row an earlier version wrote (no such field): the same identity, no GitLab id
  const id = "earlier-session-id-000000000000000";
  db.prepare("INSERT INTO sessions (id, user, created_at) VALUES (?, ?, ?)").run(
    createHash("sha256").update(id).digest("hex"),
    JSON.stringify({ ...user, gitlabLogin: "petra.pilot" }),
    Date.now(),
  );
  const earlier = store.get(id);
  assert.deepEqual(earlier?.user, { ...user, gitlabLogin: "petra.pilot" });
  assert.equal("gitlabId" in (earlier?.user ?? {}), false);
});

test("upgrade: a pre-0007 sessions table loses its grant columns in place, its rows stay valid", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user TEXT NOT NULL,
    provider_token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    refresh_token TEXT,
    token_expires_at INTEGER
  )`);
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)").run(
    "legacy-1",
    JSON.stringify(user),
    "gho_secret",
    Date.now(),
    "ghr_refresh",
    null,
  );
  const store = new SessionStore(db, "any-secret");
  assert.deepEqual(columns(db).length, 6, "constructing the store touches nothing — the boot gates run first");
  assert.equal(db.prepare("SELECT id FROM sessions").get()?.id, "legacy-1", "nor the ids it holds");
  store.migrate();
  assert.deepEqual(columns(db), ["created_at", "id", "user"], "the credential columns are gone from disk");
  const s = store.get("legacy-1");
  assert.equal(s?.user.login, "petra", "the person stays signed in across the upgrade");
  assert.ok(store.create(user).id, "new rows insert into the migrated table");
});

test("cookies carry the __Host- prefix over https only (review of M55)", () => {
  assert.equal(cookieName(COOKIE, true), "__Host-designiq_sid");
  assert.equal(cookieName(COOKIE, false), "designiq_sid");
  assert.match(sessionCookie("abc", true), /^__Host-designiq_sid=abc; Path=\/; .*Secure$/);
  assert.doesNotMatch(sessionCookie("abc", true), /Domain=/);
  assert.match(clearCookie(true), /^__Host-designiq_sid=; .*Secure$/);
});

test("over https the cookie of 5.17 or older signs nobody in, and the upgrade notes say so", () => {
  // what 5.17 and older set, over https too: the plain name
  const earlier = "designiq_sid=abc";
  assert.equal(readCookie(earlier, cookieName(COOKIE, true)), undefined, "an https host reads only the prefixed name");
  assert.equal(readCookie(earlier, cookieName(COOKIE, false)), "abc", "a plain http host reads it as before");
  const readme = readFileSync(new URL("../../../docs/on-prem/README.md", import.meta.url), "utf8");
  const start = readme.indexOf("Also coming from 5.17 or older: the first start migrates");
  assert.ok(start >= 0, "docs/on-prem/README.md has the note on schema 2");
  const note = readme.slice(start, readme.indexOf("\n\n", start)).replace(/\s+/g, " ");
  assert.match(note, /`https` signs every browser in once more/);
  assert.match(note, /`__Host-designiq_sid`/);
  assert.doesNotMatch(note, /nobody is signed out/, "the hash alone signs nobody out, the cookie's prefix does");
});

test("sweep: sessions past their working day are deleted, also those nobody looks up again (review L39)", () => {
  const db = new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const old = store.create(user);
  const fresh = store.create({ ...user, login: "max" });
  const hash = (id: string) => createHash("sha256").update(id).digest("hex");
  db.prepare("UPDATE sessions SET created_at = ? WHERE id = ?").run(Date.now() - 13 * 3_600_000, hash(old.id));
  assert.equal(store.sweep(), 1);
  assert.deepEqual(
    (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((r) => r.id),
    [hash(fresh.id)],
    "the expired login and name are gone from live.db; a session of today stays",
  );
  assert.equal(store.sweep(), 0);
});

// ── a copy of live.db signs nobody in (review L80) ─────────────────────────────

test("live.db keeps the hash of a session id, never the id: the stored value is no cookie", () => {
  const db = new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const s = store.create(user);
  const ids = (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((r) => r.id);
  assert.deepEqual(ids, [createHash("sha256").update(s.id).digest("hex")]);
  assert.ok(!ids.includes(s.id));
  // what a copy of the database offers as a cookie or ws token
  assert.equal(store.get(ids[0]), undefined);
  // the id the person holds still works, and logging out removes the row
  assert.equal(store.get(s.id)?.user.login, "petra");
  store.delete(s.id);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get()?.n, 0);
});

test("upgrade: the ids an earlier version stored as they are become their hashes, the people stay signed in", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, user TEXT NOT NULL, created_at INTEGER NOT NULL)");
  const old = "Zx1yQ2w3E4r5T6y7U8i9O0pAsDfGhJkL"; // randomBytes(24).toString("base64url"), as before
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(old, JSON.stringify(user), Date.now());
  const store = new SessionStore(db);
  const fresh = store.create(user);
  store.migrate();
  const ids = (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((r) => r.id).sort();
  const hash = (id: string) => createHash("sha256").update(id).digest("hex");
  assert.deepEqual(ids, [hash(old), hash(fresh.id)].sort(), "every row by its hash, none twice");
  assert.equal(store.get(old)?.user.login, "petra", "the cookie of before still signs in");
  assert.equal(store.get(fresh.id)?.user.login, "petra");
  store.migrate();
  assert.deepEqual(
    (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((r) => r.id).sort(),
    ids,
    "a second boot hashes nothing twice",
  );
});
