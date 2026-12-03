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

/** ten connected repositories of installation 3 that petra could write an hour ago
 *  (live.db's access_answers), and the gate the REST and MCP routes share */
async function gatedHost(source: ReturnType<typeof src>) {
  const { AccessCache } = await import("../src/repos/access.ts");
  const { authorizeRepo } = await import("../src/application/authz.ts");
  const names = Array.from({ length: 10 }, (_, i) => `initech/models-${i}`);
  const repos = names.map((fullName) => ({
    fullName,
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: 3,
    suspended: false,
  }));
  const stored = new Map(names.map((name) => [`oidc:petra|${name}`, { ok: true, at: Date.now() - 60 * 60_000 }]));
  const access = new AccessCache(source, {
    get: (user, repo) => stored.get(`${user}|${repo}`),
    set: (user, repo, ok, at) => void stored.set(`${user}|${repo}`, { ok, at }),
  });
  const deps = {
    registry: { get: (name: string) => repos.find((r) => r.fullName === name), list: () => repos },
    access,
  };
  const session = (id: string, login: string) => ({
    id,
    user: { login, name: login, avatarUrl: null, provider: "oidc" },
    createdAt: Date.now(),
  });
  const petra = session("s-petra", "petra");
  /** one gated request, and an overview, which reads every repository 8 at a time */
  const gated = async (): Promise<void> => {
    assert.equal((await authorizeRepo(deps, petra, names[0]!)).fullName, names[0]);
    for (let i = 0; i < repos.length; i += 8) {
      await Promise.all(repos.slice(i, i + 8).map((repo) => access.canWrite(petra, repo)));
    }
  };
  return { names, repos, stored, access, petra, session, gated };
}

/** the requests the stub got since the last reset, "METHOD /path" */
async function stubRequests(): Promise<string[]> {
  return (await (await fetch(`${STUB_URL}/_control/requests`)).json()) as string[];
}

test("while GitHub refuses the app's key, no installation token is minted within a minute of its last refusal: people keep their stored answers, overviews do not ask GitHub about every repository each, and the log names the key once and the refusal once per connection (review of wave A, review of the access cache)", async (t) => {
  const { createGitHubAppWatch, watchedMint } = await import("../src/adapters/github/app-watch.ts");
  const logs: string[] = [];
  const errors: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args: unknown[]) => void errors.push(args.join(" ")));
  await control({ setInstallation: { id: 3, repos: ["initech/models-0"], account: "initech" } });
  await control({ appKeyRefused: true, resetRequests: true });
  t.after(() => control({ appKeyRefused: false, removeInstallation: 3 }));
  let clock = Date.now();
  const watch = createGitHubAppWatch({ now: () => clock });
  // wired as server.ts wires them: the mints and the source report to one watch
  const source = src({ tokens: new TokenService(watchedMint(localMintFn(creds), watch)), watch });
  const host = await gatedHost(source);
  const mints = async (): Promise<number> =>
    (await stubRequests()).filter((r) => r === "POST /app/installations/3/access_tokens").length;
  const checks = async (): Promise<number> =>
    (await stubRequests()).filter((r) => r.includes("/collaborators/")).length;
  /** the repositories the access cache's lines name as errored, one entry per line */
  const errored = (): string[] =>
    logs.flatMap((line) => /^app-side access check (\S+) for @petra errored/.exec(line)?.[1] ?? []);

  // the web app's lists poll gated routes: twenty requests within the minute
  for (let i = 0; i < 20; i++) await host.gated();
  assert.equal(await mints(), 1, "one mint met the refusal; the rest waited for the minute");
  assert.equal(await checks(), 0);
  assert.equal(watch.state().state, "refused");
  // the mint's 401 is no person's no: the stored answers stand in, none is overwritten
  assert.equal(await host.access.canWrite(host.session("s2", "petra"), host.repos[0]!), true);
  assert.equal(
    await host.access.revoked(host.session("s3", "petra"), host.repos[0]!),
    false,
    "an open connection stays",
  );
  assert.ok(host.stored.get(`oidc:petra|${host.names[0]}`)!.ok, "no denial is stored over the answer");
  // someone with no known answer is not let in, and not told no for good either
  assert.equal(await host.access.canWrite(host.session("s4", "max"), host.repos[0]!), false);
  assert.equal(await host.access.revoked(host.session("s5", "max"), host.repos[0]!), false);
  assert.deepEqual(errored(), [host.names[0]], "one line for the connection, not one per check or repository");
  const named = errors.filter((line) => line.includes("GITHUB_APP_PRIVATE_KEY"));
  assert.equal(named.length, 1, errors.join("\n"));
  assert.match(named[0]!, /^GitHub refused the GitHub App's key \(401: A JSON web token could not be decoded\)/);
  assert.match(watch.problem() ?? "", /GitHub refused the GitHub App's key/);

  // the listing of the app's installations meets the same refusal: told to the watch, no second line
  await assert.rejects(() => source.listConnectedRepos(), /401/);
  assert.equal(errors.filter((line) => line.includes("GITHUB_APP_PRIVATE_KEY")).length, 1);

  // the minute over, GitHub is asked again: a refusal that sticks keeps no mint from it for longer
  clock += 60_000;
  await host.gated();
  assert.equal(await mints(), 2);
  assert.equal(errored().length, 1, "the same refusal: nothing more in the log");

  // GitHub takes the key again: the next mint after the minute is answered, and so are the checks
  await control({ appKeyRefused: false });
  clock += 60_000;
  await host.gated();
  assert.equal(watch.state().state, "ok");
  assert.equal(watch.problem(), undefined);
  assert.ok(logs.includes("GitHub takes the GitHub App's key again"), logs.join("\n"));
  assert.ok((await checks()) > 0, "permission checks are sent again");
  assert.ok(host.stored.get(`oidc:petra|${host.names[0]}`)!.at > Date.now() - 60_000, "a fresh answer is stored");
});

test("while GitHub gives no answer, no permission check is sent within 30 s of the last one it left unanswered: people keep their stored answers and the log names the outage once per connection (review of wave A, review of the access cache)", async (t) => {
  const { createGitHubAppWatch, watchedMint } = await import("../src/adapters/github/app-watch.ts");
  const logs: string[] = [];
  const warns: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  t.mock.method(console, "warn", (...args: unknown[]) => void warns.push(args.join(" ")));
  await control({ setInstallation: { id: 3, repos: ["initech/models-0"], account: "initech" } });
  await control({ failPermission: 502, resetRequests: true });
  t.after(() => control({ failPermission: null, removeInstallation: 3 }));
  let clock = Date.now();
  const watch = createGitHubAppWatch({ now: () => clock });
  const source = src({ tokens: new TokenService(watchedMint(localMintFn(creds), watch)), watch });
  const host = await gatedHost(source);
  const checks = async (): Promise<number> =>
    (await stubRequests()).filter((r) => r.includes("/collaborators/")).length;
  const errored = (): string[] =>
    logs.flatMap((line) => /^app-side access check (\S+) for @petra errored/.exec(line)?.[1] ?? []);

  for (let i = 0; i < 20; i++) await host.gated();
  // the first request's reads run 8 at a time: those meet the 502s, the rest wait for the 30 s
  assert.ok((await checks()) <= 8, `${await checks()} permission checks for 20 gated requests`);
  assert.ok(watch.unreachable());
  assert.equal(await host.access.canWrite(host.session("s2", "petra"), host.repos[0]!), true, "the stored answer");
  assert.equal(errored().length, 1, "one line for the connection, not one per check or repository");
  assert.equal(warns.filter((line) => line.startsWith("GitHub did not answer")).length, 1, warns.join("\n"));
  assert.equal(watch.state().state, "ok", "GitHub took the key: the mint went through");

  // 30 s later GitHub is asked again
  clock += 30_000;
  const before = await checks();
  await host.gated();
  assert.ok((await checks()) > before, "asked again after the 30 s");
  assert.equal(errored().length, 1, "the same outage: nothing more in the log");

  // GitHub answers again: the pause ends, the checks are answered and stored
  await control({ failPermission: null });
  clock += 30_000;
  await host.gated();
  assert.equal(watch.unreachable(), false);
  assert.ok(logs.includes("GitHub answers again"), logs.join("\n"));
  assert.ok(host.stored.get(`oidc:petra|${host.names[0]}`)!.at > Date.now() - 60_000, "a fresh answer is stored");
});

test("a burst of GitHub's secondary rate limit (403 with neither header, only its message): nobody who could write loses it, no no is stored, permission checks pause for the wait and resume, logged once per pause", async (t) => {
  const logs: string[] = [];
  const warns: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  t.mock.method(console, "warn", (...args: unknown[]) => void warns.push(args.join(" ")));
  // the access cache's five minutes and the pause read one clock the test moves
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await control({ setInstallation: { id: 3, repos: ["initech/models-0"], account: "initech" } });
  await control({ limitPermission: null, resetRequests: true });
  t.after(() => control({ limitPermission: null, removeInstallation: 3 }));
  const host = await gatedHost(src());
  const checks = async (): Promise<number> =>
    (await stubRequests()).filter((r) => r.includes("/collaborators/")).length;
  const limited = (): string[] => warns.filter((line) => line.startsWith("GitHub rate-limited the permission checks"));
  const errored = (): string[] =>
    logs.flatMap((line) => /^app-side access check (\S+) for @\S+ errored/.exec(line)?.[1] ?? []);
  const max = host.session("s-max", "max");
  const nora = host.session("s-nora", "nora");
  const models = host.repos[0]!;

  // before the burst: max's answer is in memory, older than its five minutes by the time it starts
  assert.equal(await host.access.canWrite(max, models), true);
  t.mock.timers.tick(6 * 60_000);
  const before = await checks();

  // the burst: every check answered 403 "You have exceeded a secondary rate limit", no header
  await control({ limitPermission: { count: 1000 } });
  for (let i = 0; i < 20; i++) await host.gated();
  assert.equal((await checks()) - before, 1, "one check met the limit; the rest waited for its minute");
  assert.equal(await host.access.canWrite(host.session("s-petra-mcp", "petra"), models), true, "petra's stored answer");
  assert.equal(await host.access.canWrite(max, models), true, "max's last answer in memory");
  assert.equal(await host.access.revoked(max, models), false, "an open connection stays");
  // someone with no known answer is not let in, and not told no for good either
  assert.equal(await host.access.canWrite(nora, models), false);
  assert.equal(await host.access.revoked(nora, models), false);
  for (const name of host.names) assert.equal(host.stored.get(`oidc:petra|${name}`)?.ok, true, `${name}: no no stored`);
  assert.equal(host.stored.get(`oidc:nora|${models.fullName}`), undefined, "nothing stored for nora");
  assert.equal((await checks()) - before, 1);
  assert.equal(limited().length, 1, warns.join("\n"));
  assert.match(
    limited()[0]!,
    /installation 3 \(403: You have exceeded a secondary rate limit.*\): none is sent for 60 s/,
  );
  assert.equal(errored().length, 1, "one line for the pause, not one per check or repository");

  // within the minute nothing is sent; after it the next check goes out, meets the limit
  // again and the pause doubles, as GitHub asks
  t.mock.timers.tick(59_000);
  await host.gated();
  assert.equal((await checks()) - before, 1, "still within the minute");
  t.mock.timers.tick(1_000);
  await host.gated();
  assert.equal((await checks()) - before, 2, "asked again after the minute");
  assert.equal(limited().length, 2);
  assert.match(limited()[1]!, /again after its pause, so none is sent for 120 s/);

  // GitHub answers again: the pause ends after its wait, the checks are answered and stored
  await control({ limitPermission: null });
  t.mock.timers.tick(119_000);
  await host.gated();
  assert.equal((await checks()) - before, 2, "still within the doubled pause");
  t.mock.timers.tick(1_000);
  await host.gated();
  assert.ok((await checks()) - before > 2, "asked again");
  assert.ok(logs.includes("GitHub answers the permission checks of installation 3 again"), logs.join("\n"));
  assert.equal(await host.access.canWrite(nora, models), true, "nora is let in once GitHub answers");
  assert.ok(host.stored.get(`oidc:petra|${models.fullName}`)!.at >= Date.now() - 1_000, "a fresh answer is stored");
  assert.equal(errored().length, 1, "the same limit: nothing more in the access log");
});

test("a rate limit that names its wait pauses for that wait; a 429 without anything is a rate limit too (60 s); another installation's checks go on", async (t) => {
  t.mock.method(console, "log", () => {});
  const warns: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => void warns.push(args.join(" ")));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.after(() => control({ limitPermission: null }));
  const source = src();
  const checks = async (): Promise<number> =>
    (await stubRequests()).filter((r) => r.includes("/collaborators/")).length;
  const rateLimited = (p: Promise<unknown>) => assert.rejects(p, { name: "GitHubRateLimited" });

  await control({
    limitPermission: { count: 1, headers: { "retry-after": "5" }, message: "slow down" },
    resetRequests: true,
  });
  await rateLimited(source.checkUserPermission!(1, "carol", "acme/processes"));
  assert.match(warns.at(-1)!, /installation 1 \(403: slow down\): none is sent for 5 s/);
  await rateLimited(source.checkUserPermission!(1, "carol", "acme/processes"));
  assert.equal(await checks(), 1, "not sent within the 5 s");
  // installation 2 has limits of its own
  assert.equal(await source.checkUserPermission!(2, "carol", "globex/ops"), "write");
  t.mock.timers.tick(5_000);
  assert.equal(await source.checkUserPermission!(1, "carol", "acme/processes"), "write", "answered after the 5 s");

  await control({ limitPermission: { count: 1, status: 429, message: "" }, resetRequests: true });
  await rateLimited(source.checkUserPermission!(1, "carol", "acme/processes"));
  assert.match(warns.at(-1)!, /installation 1 \(429: no reason given\): none is sent for 60 s/);
  t.mock.timers.tick(59_000);
  await rateLimited(source.checkUserPermission!(1, "carol", "acme/processes"));
  assert.equal(await checks(), 1);
  t.mock.timers.tick(1_000);
  assert.equal(await source.checkUserPermission!(1, "carol", "acme/processes"), "write");

  // a 403 that is no rate limit stays a no for good
  await control({ limitPermission: { count: 1, message: "Resource not accessible by integration" } });
  await assert.rejects(source.checkUserPermission!(1, "carol", "acme/processes"), { name: "DefiniteDenial" });
});
