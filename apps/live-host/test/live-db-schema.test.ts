/**
 * live.db's schema version (adapters/sqlite/schema.ts, review M32, L35): the
 * migrations record it in PRAGMA user_version, with the oldest schema a Live Host
 * must know to run on the file. A host that knows less refuses to start, naming both
 * numbers, and writes nothing; a live.db an additive migration of a newer host left
 * stays readable (the rollback within 5.x keeps working).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { migrateLiveDb } from "../src/adapters/sqlite/migrate.ts";
import { openLiveDb } from "../src/adapters/sqlite/open.ts";
import {
  checkSchema,
  READABLE_FROM,
  recordSchema,
  SCHEMA_VERSION,
  schemaOf,
  SchemaTooNew,
} from "../src/adapters/sqlite/schema.ts";
import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { TokenService } from "../src/repos/token-minter.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");

test("a fresh or older live.db is migrated to this schema and records it", () => {
  const db = new DatabaseSync(":memory:");
  assert.deepEqual(checkSchema(db), { version: 0, readableFrom: 0 });
  assert.deepEqual(recordSchema(db), { from: 0, to: SCHEMA_VERSION });
  assert.deepEqual(schemaOf(db), { version: SCHEMA_VERSION, readableFrom: 1 });
  assert.deepEqual(recordSchema(db), { from: SCHEMA_VERSION, to: SCHEMA_VERSION }, "a second boot changes nothing");
});

test("a newer host's additive migration: still readable, its numbers stay", () => {
  const db = new DatabaseSync(":memory:");
  recordSchema(db, 3, 1); // a later Live Host: schema 3, readable from 1
  assert.deepEqual(checkSchema(db), { version: 3, readableFrom: 1 });
  assert.deepEqual(recordSchema(db), { from: 3, to: 3 });
  assert.deepEqual(schemaOf(db), { version: 3, readableFrom: 1 }, "the older host does not take the number back");
});

test("a live.db a newer host migrated past this one: refused by number, nothing written", () => {
  const db = new DatabaseSync(":memory:");
  recordSchema(db, SCHEMA_VERSION + 2, SCHEMA_VERSION + 1);
  assert.throws(
    () => checkSchema(db, "5.17.1"),
    (e: unknown) =>
      e instanceof SchemaTooNew &&
      e.message.startsWith(
        `live.db is at schema ${SCHEMA_VERSION + 2} and needs a Live Host that knows schema ${SCHEMA_VERSION + 1} or newer; ` +
          `this one (5.17.1) knows schema ${SCHEMA_VERSION}.`,
      ),
  );
});

test("the real server refuses to start on it before it writes anything", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "designiq-schema-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const file = join(dataDir, "live.db");
  const db = openLiveDb(file);
  recordSchema(db, 7, 5);
  db.close();
  const before = readFileSync(file);
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      LIVE_DATA_DIR: dataDir,
      PORT: "0",
      LIVE_AUTH: "none",
      GITHUB_REPO: "acme/models",
      GITHUB_APP_ID: "",
      TOKEN_MINT_URL: "",
      TENANT_INSTALLATION_ID: "",
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
    },
  });
  assert.equal(boot.status, 1, `${boot.stdout}\n${boot.stderr}`);
  assert.match(
    boot.stderr,
    new RegExp(
      `live\\.db is at schema 7 and needs a Live Host that knows schema 5 or newer; this one \\(\\d+\\.\\d+\\.\\d+\\) knows schema ${SCHEMA_VERSION}`,
    ),
  );
  assert.deepEqual(readFileSync(file), before, "live.db is as the newer host left it");
  const reopened = new DatabaseSync(file);
  const tables = (
    reopened.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
  )
    .map((row) => row.name)
    .sort();
  reopened.close();
  assert.deepEqual(tables, ["meta"], "no table of this host was created in it");
});

test("schema 2 (no credential at rest): a schema-1 live.db is upgraded, and a schema-1 host still runs on it", () => {
  assert.ok(SCHEMA_VERSION >= 2);
  assert.equal(READABLE_FROM, 1, "the step is readable by the release before it");
  const db = new DatabaseSync(":memory:");
  // live.db as a schema-1 host left it: a session id as it is, a cleartext installation token
  db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, user TEXT NOT NULL, created_at INTEGER NOT NULL)");
  db.exec(
    "CREATE TABLE installation_tokens (installation_id INTEGER PRIMARY KEY, token TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  );
  const id = "Zx1yQ2w3E4r5T6y7U8i9O0pAsDfGhJkL";
  const user = { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" };
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(id, JSON.stringify(user), Date.now());
  db.prepare("INSERT INTO installation_tokens VALUES (?, ?, ?)").run(5, "ghs_cleartext", Date.now() + 3_600_000);
  recordSchema(db, 1, 1);

  // this host's boot: the stores, the gates, then the migration
  const sessions = new SessionStore(db);
  const tokens = new TokenService(async () => ({ token: "ghs_fresh", expiresAt: Date.now() + 3_600_000 }), { db });
  assert.deepEqual(checkSchema(db), { version: 1, readableFrom: 1 });
  const upgraded = migrateLiveDb(db, [sessions, tokens]);
  assert.deepEqual([upgraded.from, upgraded.to], [1, SCHEMA_VERSION]);
  assert.deepEqual(schemaOf(db), { version: SCHEMA_VERSION, readableFrom: 1 });
  const hash = createHash("sha256").update(id).digest("hex");
  assert.deepEqual(
    (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((row) => row.id),
    [hash],
    "the id is kept as its hash",
  );
  assert.deepEqual(db.prepare("SELECT * FROM installation_tokens").all(), [], "no cleartext token");
  assert.equal(sessions.get(id)?.user.login, "petra", "nobody is signed out by the upgrade");

  // a schema-1 host (the release before) on it: it starts, and its own lookup of the
  // cookie finds nothing, so the person signs in again (docs/on-prem/README.md)
  assert.deepEqual(checkSchema(db, "5.17.1", 1), { version: SCHEMA_VERSION, readableFrom: 1 });
  assert.equal(db.prepare("SELECT user FROM sessions WHERE id = ?").get(id), undefined);
  assert.deepEqual(recordSchema(db, 1, 1), { from: SCHEMA_VERSION, to: SCHEMA_VERSION }, "it keeps the numbers");
  // what it then stores as it is (a sign-in, a token) the next boot of this host takes out again
  const older = "Ab1cD2eF3gH4iJ5kL6mN7oP8qR9sT0uV";
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(older, JSON.stringify(user), Date.now());
  db.prepare("INSERT INTO installation_tokens VALUES (?, ?, ?)").run(5, "ghs_again", Date.now() + 3_600_000);
  const again = migrateLiveDb(db, [sessions, tokens]);
  assert.deepEqual([again.from, again.to, again.takenOut.length], [SCHEMA_VERSION, SCHEMA_VERSION, 2]);
  assert.equal(sessions.get(older)?.user.login, "petra");
  assert.deepEqual(db.prepare("SELECT * FROM installation_tokens").all(), []);
});

test("schema 3 (documents.written, review L30): added in place, and a schema-2 host still runs on it", () => {
  assert.equal(SCHEMA_VERSION, 3);
  const db = new DatabaseSync(":memory:");
  // documents as a schema-2 host left them
  db.exec("CREATE TABLE documents (name TEXT PRIMARY KEY, state BLOB, seed INTEGER NOT NULL DEFAULT 0)");
  db.prepare("INSERT INTO documents (name, state, seed) VALUES ('acme/m/processes/a.bpmn', x'01', 0)").run();
  recordSchema(db, 2, 1);
  const lineage = new LineageStore(db, "Miragon/design-iq");
  assert.deepEqual(migrateLiveDb(db, []).to, 3);
  assert.equal(lineage.written("acme/m/processes/a.bpmn"), undefined, "an older row knows no hash");
  lineage.markWritten("acme/m/processes/a.bpmn", "abc");
  assert.equal(lineage.written("acme/m/processes/a.bpmn"), "abc");
  // a schema-2 host: it names its columns, and starts on the file
  assert.deepEqual(checkSchema(db, "5.17.1", 2), { version: 3, readableFrom: 1 });
  db.prepare(
    "INSERT INTO documents (name, state, seed) VALUES (?, ?, 0) ON CONFLICT(name) DO UPDATE SET state = excluded.state, seed = 0",
  ).run("acme/m/processes/a.bpmn", Buffer.from([2]));
  assert.equal(lineage.written("acme/m/processes/a.bpmn"), "abc", "its store leaves the column as it is");
});
