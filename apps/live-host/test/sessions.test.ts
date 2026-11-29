/**
 * SessionStore (identity-only, ADR 0001 completed by ADR 0007): a session is
 * id + identity + age, nothing secret. A pre-0007 live.db — rows with the
 * stored-grant columns — is migrated in place: the credentials are dropped
 * from disk, the sessions themselves survive the upgrade.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { clearCookie, COOKIE, cookieName, sessionCookie, SessionStore } from "../src/adapters/sqlite/sessions.ts";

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
  assert.equal(store.get("legacy-1")?.user.login, "petra", "reads work before the migration (explicit columns)");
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

test("sweep: sessions past their working day are deleted, also those nobody looks up again (review L39)", () => {
  const db = new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const old = store.create(user);
  const fresh = store.create({ ...user, login: "max" });
  db.prepare("UPDATE sessions SET created_at = ? WHERE id = ?").run(Date.now() - 13 * 3_600_000, old.id);
  assert.equal(store.sweep(), 1);
  assert.deepEqual(
    (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((r) => r.id),
    [fresh.id],
    "the expired login and name are gone from live.db; a session of today stays",
  );
  assert.equal(store.sweep(), 0);
});
