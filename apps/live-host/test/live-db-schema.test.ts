/**
 * live.db's schema version (adapters/sqlite/schema.ts, review M32, L35): the
 * migrations record it in PRAGMA user_version, with the oldest schema a Live Host
 * must know to run on the file. A host that knows less refuses to start, naming both
 * numbers, and writes nothing; a live.db an additive migration of a newer host left
 * stays readable (the rollback within 5.x keeps working).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { openLiveDb } from "../src/adapters/sqlite/open.ts";
import { checkSchema, recordSchema, SCHEMA_VERSION, schemaOf, SchemaTooNew } from "../src/adapters/sqlite/schema.ts";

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
  recordSchema(db, 4, 2);
  assert.throws(
    () => checkSchema(db, "5.17.1"),
    (e: unknown) =>
      e instanceof SchemaTooNew &&
      e.message.startsWith(
        "live.db is at schema 4 and needs a Live Host that knows schema 2 or newer; this one (5.17.1) knows schema 1.",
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
    /live\.db is at schema 7 and needs a Live Host that knows schema 5 or newer; this one \(\d+\.\d+\.\d+\) knows schema 1/,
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
