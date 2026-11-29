/**
 * RepoConnectionSource (GitHub App source) — the platform-credentialed seam.
 * Runs the REAL createGitHubAppSource against the offline stub provider, so the
 * cell tenant-filter (ADR 0002) and webhook verification are exercised end to
 * end without GitHub. A throwaway RSA key signs the app JWT (the stub does not
 * verify it, but node:crypto must sign with a valid key).
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { AppCredentials } from "../src/adapters/github/app-auth.ts";
import { createGitHubAppSource, effectivePermission } from "../src/adapters/github/app-source.ts";
import { RepoRegistry, staticRepoFor } from "../src/repos/registry.ts";
import { localMintFn, TokenService } from "../src/repos/token-minter.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const STUB_PORT = Number(process.env.CS_STUB_PORT ?? 8521);
const STUB_URL = `http://localhost:${STUB_PORT}`;
const WEBHOOK_SECRET = "stub-webhook-secret";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" }) as string;
const creds: AppCredentials = { appId: "4711", privateKey: pem, apiUrl: STUB_URL };
/** local minter using the app JWT against the stub */
const tokens = () => new TokenService(localMintFn(creds));
/** default source args (LOCAL mode) */
const src = (over: Record<string, unknown> = {}) =>
  createGitHubAppSource({ apiUrl: STUB_URL, tokens: tokens(), creds, baseUrl: STUB_URL, ...over });

let stub: ChildProcess;
async function control(body: unknown): Promise<void> {
  const res = await fetch(`${STUB_URL}/_control`, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`_control failed: ${res.status}`);
}

before(async () => {
  stub = spawn(process.execPath, [join(HERE, "stub-provider.ts")], {
    env: { ...process.env, STUB_PORT: String(STUB_PORT) },
    stdio: "ignore",
  });
  // wait for readiness
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${STUB_URL}/_control`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  // two tenants: installation 1 (acme) and installation 2 (globex)
  await control({ setInstallation: { id: 1, repos: ["acme/processes"], account: "acme" } });
  await control({ setInstallation: { id: 2, repos: ["globex/ops", "globex/hr"], account: "globex" } });
});

after(() => {
  stub?.kill();
});

test("multi-tenant mode enumerates ALL installations", async () => {
  const source = src({ appSlug: "designiq-live-host" });
  const snap = await source.listConnectedRepos();
  const names = snap.repos.map((r) => r.fullName).sort();
  assert.deepEqual(names, ["acme/processes", "globex/hr", "globex/ops"]);
  assert.deepEqual([...snap.knownRefs].sort(), [1, 2]);
  assert.deepEqual([...snap.enumeratedRefs].sort(), [1, 2]);
});

test("registry sync stores every GitHub repository's numeric id and last push (#213)", async () => {
  const db = new DatabaseSync(":memory:");
  // a database from an older image: the repos table without the new columns
  db.exec(`CREATE TABLE repos (
    full_name TEXT PRIMARY KEY, default_branch TEXT NOT NULL, private INTEGER NOT NULL DEFAULT 1,
    avatar_url TEXT, installation_id INTEGER, suspended INTEGER NOT NULL DEFAULT 0)`);
  db.prepare(
    "INSERT INTO repos (full_name, default_branch, installation_id) VALUES ('acme/processes', 'main', 1)",
  ).run();
  const registry = new RepoRegistry(db, src(), undefined);
  assert.equal(registry.get("acme/processes")?.providerId, null, "an older row has no id until the next sync");
  await registry.sync();
  const rows = registry.list();
  assert.deepEqual(rows.map((r) => r.fullName).sort(), ["acme/processes", "globex/hr", "globex/ops"]);
  for (const r of rows) {
    assert.equal(typeof r.providerId, "number", `${r.fullName} carries its provider id`);
    assert.equal(r.pushedAt, Date.parse("2026-10-01T12:00:00Z"));
  }
  assert.notEqual(rows[0]?.providerId, rows[1]?.providerId);
});

test("a static entry no longer configured leaves the registry; an App's rows stay", () => {
  const db = new DatabaseSync(":memory:");
  new RepoRegistry(db, undefined, "acme/old-content");
  db.prepare(
    "INSERT INTO repos (full_name, default_branch, installation_id) VALUES ('acme/processes', 'main', 1)",
  ).run();
  // GITHUB_REPO changed: the old static row goes, the new one comes, the App's stays
  const renamed = new RepoRegistry(db, undefined, "acme/new-content");
  assert.deepEqual(
    renamed.list().map((r) => [r.fullName, r.installationId]),
    [
      ["acme/new-content", null],
      ["acme/processes", 1],
    ],
  );
  // an App host without GITHUB_REPO carries no static entry at all
  const appOnly = new RepoRegistry(db, src(), undefined);
  assert.deepEqual(
    appOnly.list().map((r) => r.fullName),
    ["acme/processes"],
  );
});

test("staticRepoFor: GITHUB_REPO when set, the default only without an App or with its content here, never in a cell", () => {
  const host = {
    githubRepo: undefined,
    defaultRepo: "Miragon/design-iq",
    cell: false,
    appEnumerates: true,
    contentInPlace: false,
  };
  assert.equal(staticRepoFor(host), undefined, "an App host in the image: the installations name the repos");
  assert.equal(staticRepoFor({ ...host, githubRepo: "acme/content" }), "acme/content");
  assert.equal(staticRepoFor({ ...host, githubRepo: "" }), undefined, "an empty GITHUB_REPO counts as unset");
  assert.equal(staticRepoFor({ ...host, appEnumerates: false }), "Miragon/design-iq", "single-repo mode");
  assert.equal(staticRepoFor({ ...host, contentInPlace: true }), "Miragon/design-iq", "a dev checkout served in place");
  assert.equal(staticRepoFor({ ...host, cell: true, githubRepo: "acme/content", appEnumerates: false }), undefined);
});

test("cell mode (tenantInstallationId) sees ONLY that tenant's repos", async () => {
  const source = src({ appSlug: "designiq-live-host", tenantInstallationId: 2 });
  const snap = await source.listConnectedRepos();
  assert.deepEqual(snap.repos.map((r) => r.fullName).sort(), ["globex/hr", "globex/ops"]);
  assert.deepEqual([...snap.knownRefs], [2], "cell must not even know other installations exist");
  assert.ok(snap.repos.every((r) => r.connectionRef === 2));
});

test("cell mode with an unknown installation fails loudly (not silently empty)", async () => {
  const source = src({ tenantInstallationId: 999 });
  await assert.rejects(() => source.listConnectedRepos(), /installation 999 → 404/);
});

test("a custom repository role counts with its base permission, a built-in role by its name", async () => {
  const source = src();
  try {
    // an organization's own role on top of write (GitHub Enterprise Cloud): it used to
    // read as "none", so every writer with one was locked out
    await control({ permission: "write", roleName: "content-editor" });
    assert.equal(await source.checkUserPermission?.(1, "carol", "acme/processes"), "write");
    await control({ permission: "read", roleName: "auditor" });
    assert.equal(await source.checkUserPermission?.(1, "carol", "acme/processes"), "read");
    await control({ permission: "write", roleName: "maintain" });
    assert.equal(await source.checkUserPermission?.(1, "carol", "acme/processes"), "maintain");
  } finally {
    await control({ permission: "write", roleName: null });
  }
});

test("effectivePermission: built-in roles by name, triage as read, custom roles by base, nothing else", () => {
  assert.equal(effectivePermission({ permission: "admin", role_name: "admin" }), "admin");
  assert.equal(effectivePermission({ permission: "write", role_name: "maintain" }), "maintain");
  assert.equal(effectivePermission({ permission: "read", role_name: "triage" }), "read");
  assert.equal(effectivePermission({ permission: "write", role_name: "Content-Editor" }), "write");
  assert.equal(effectivePermission({ permission: "none", role_name: "custom" }), "none");
  assert.equal(effectivePermission({ permission: "write" }), "write");
  assert.equal(effectivePermission({ permission: "superuser" }), "none");
  assert.equal(effectivePermission({}), "none");
});

test("cloneToken is installation-scoped", async () => {
  const source = src({ tenantInstallationId: 2 });
  const token = await source.cloneToken(2);
  assert.equal(token, "stub-installation-token-2");
  assert.equal(await source.cloneToken(null), undefined);
});

test("webhook verification: valid HMAC authentic, bad signature rejected, no secret => undefined", () => {
  const withSecret = src({ webhookSecret: WEBHOOK_SECRET });
  const body = Buffer.from(JSON.stringify({ action: "created" }));
  const good = `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex")}`;

  const ok = withSecret.verifyWebhook({ "x-hub-signature-256": good, "x-github-event": "installation" }, body);
  assert.equal(ok?.authentic, true);
  assert.equal(ok?.membershipChanged, true);

  const bad = withSecret.verifyWebhook(
    { "x-hub-signature-256": "sha256=deadbeef", "x-github-event": "installation" },
    body,
  );
  assert.equal(bad?.authentic, false);

  const nonMembership = withSecret.verifyWebhook({ "x-hub-signature-256": good, "x-github-event": "push" }, body);
  assert.equal(nonMembership?.membershipChanged, false);

  // a repository renamed, transferred or given another default branch resyncs (review M9)
  const renamed = withSecret.verifyWebhook({ "x-hub-signature-256": good, "x-github-event": "repository" }, body);
  assert.equal(renamed?.membershipChanged, true);

  const noSecret = src();
  assert.equal(noSecret.verifyWebhook({ "x-github-event": "installation" }, body), undefined);
});
