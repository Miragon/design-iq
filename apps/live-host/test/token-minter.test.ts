/**
 * TokenService — in-memory caching + SQLite degraded-mode survival (ADR 0002
 * blocker T) + at-rest encryption. Pure unit test, no network. A token is
 * persisted encrypted or not at all (review L60, L80).
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { type MintFn, TokenService } from "../src/repos/token-minter.ts";

const hour = 60 * 60_000;

test("caches in memory: a fresh token is not re-minted within the 5-min margin", async () => {
  let mints = 0;
  const mintFn: MintFn = async () => {
    mints++;
    return { token: `t${mints}`, expiresAt: Date.now() + hour };
  };
  const svc = new TokenService(mintFn);
  assert.equal(await svc.mint(1), "t1");
  assert.equal(await svc.mint(1), "t1");
  assert.equal(mints, 1);
});

test("single-flight: concurrent mints collapse into one upstream call", async () => {
  let mints = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const mintFn: MintFn = async () => {
    mints++;
    await gate;
    return { token: "t", expiresAt: Date.now() + hour };
  };
  const svc = new TokenService(mintFn);
  const calls = [svc.mint(1), svc.mint(1), svc.mint(1)]; // three concurrent room-joins
  release();
  assert.deepEqual(await Promise.all(calls), ["t", "t", "t"]);
  assert.equal(mints, 1, "one upstream mint served all three callers");
});

test("degraded mode: serves a persisted still-valid token when minting fails", async () => {
  const db = new DatabaseSync(":memory:");
  let fail = false;
  const mintFn: MintFn = async () => {
    if (fail) throw new Error("control plane 503");
    return { token: "good", expiresAt: Date.now() + hour };
  };

  const svc1 = new TokenService(mintFn, { db, encryptionKey: "cell-secret" });
  assert.equal(await svc1.mint(7), "good"); // mints + persists

  // a FRESH service (simulating a restarted cell with an empty memory cache)
  // whose minter is now down must still serve the persisted token
  fail = true;
  const svc2 = new TokenService(mintFn, { db, encryptionKey: "cell-secret" });
  assert.equal(await svc2.mint(7), "good", "persisted token served during outage");
});

test("degraded mode does NOT serve an (almost) expired persisted token", async () => {
  const db = new DatabaseSync(":memory:");
  // persist a token that expires in 30s via a service whose mint returns it once
  const nearlyExpired: MintFn = async () => ({ token: "stale", expiresAt: Date.now() + 30_000 });
  await new TokenService(nearlyExpired, { db, encryptionKey: "cell-secret" }).mint(9);

  const down: MintFn = async () => {
    throw new Error("down");
  };
  const svc = new TokenService(down, { db, encryptionKey: "cell-secret" });
  await assert.rejects(() => svc.mint(9), /down/, "must not serve a token with <1min left");
});

test("at-rest encryption: persisted token is not stored in plaintext", async () => {
  const db = new DatabaseSync(":memory:");
  const mintFn: MintFn = async () => ({ token: "secret-token-value", expiresAt: Date.now() + hour });
  const svc = new TokenService(mintFn, { db, encryptionKey: "cell-secret" });
  await svc.mint(3);
  const row = db.prepare("SELECT token FROM installation_tokens WHERE installation_id = 3").get() as { token: string };
  assert.ok(!row.token.includes("secret-token-value"), "token must be encrypted at rest");

  // a service with the SAME key can decrypt and serve it during an outage
  const down: MintFn = async () => {
    throw new Error("down");
  };
  const svc2 = new TokenService(down, { db, encryptionKey: "cell-secret" });
  assert.equal(await svc2.mint(3), "secret-token-value");

  // a service with the WRONG key cannot use the persisted token → must re-mint (and fail)
  const svc3 = new TokenService(down, { db, encryptionKey: "wrong-key" });
  await assert.rejects(() => svc3.mint(3), /down/);
});

test("without a key (an on-prem host mints with its own App key) no token reaches live.db", async () => {
  const db = new DatabaseSync(":memory:");
  const mintFn: MintFn = async () => ({ token: "ghs_onprem", expiresAt: Date.now() + hour });
  const svc = new TokenService(mintFn, { db });
  assert.equal(await svc.mint(5), "ghs_onprem");
  const table = db.prepare("SELECT name FROM sqlite_master WHERE name = 'installation_tokens'").get();
  assert.equal(table, undefined, "no token table at all");
  // and a restart during an outage fails closed rather than reading a copy from disk
  const down: MintFn = async () => {
    throw new Error("github down");
  };
  await assert.rejects(() => new TokenService(down, { db }).mint(5), /github down/);
});

test("without a key, the cleartext tokens an earlier version stored are deleted by the boot's migration, after the gates", async () => {
  const db = new DatabaseSync(":memory:");
  // what live.db of an on-prem host held before: the token as minted
  db.exec(
    "CREATE TABLE installation_tokens (installation_id INTEGER PRIMARY KEY, token TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  );
  db.prepare("INSERT INTO installation_tokens VALUES (?, ?, ?)").run(5, "ghs_cleartext", Date.now() + hour);
  const svc = new TokenService(async () => ({ token: "fresh", expiresAt: Date.now() + hour }), { db });
  // the constructor runs before the boot gates: a refused boot leaves the row where it was
  assert.equal(db.prepare("SELECT count(*) AS n FROM installation_tokens").get()?.n, 1);
  assert.equal(svc.migrate(), "the installation tokens an earlier version stored in cleartext");
  assert.deepEqual(db.prepare("SELECT * FROM installation_tokens").all(), []);
  assert.equal(svc.migrate(), undefined, "a second boot finds nothing");
  // a cell keeps its encrypted copy
  const cell = new DatabaseSync(":memory:");
  const kept = new TokenService(async () => ({ token: "ghs_cell", expiresAt: Date.now() + hour }), {
    db: cell,
    encryptionKey: "cell-secret",
  });
  await kept.mint(5);
  assert.equal(kept.migrate(), undefined);
  assert.equal(cell.prepare("SELECT count(*) AS n FROM installation_tokens").get()?.n, 1);
});
